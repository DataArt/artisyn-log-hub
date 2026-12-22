import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { freeSpaceVerdict, retagImage, type TryUpdatePlan } from './decisions.ts';
import { APP_CONTAINER, DEFAULT_URL, type Detection, type Detector } from './detect.ts';
import { run, runStreaming } from './exec.ts';
import { KitLock } from './lock.ts';
import {
  DOCKER_REQUIRED_NOTE,
  formatBytes,
  KIT_BUSY_ELSEWHERE_NOTE,
  LATEST_UNKNOWN,
  NOT_MANAGED_NOTE,
  SIGN_IN_NOTE,
  tildePath,
} from './messages.ts';
import { connectedProjectNames, connectedProjectsSentence } from './projects.ts';
import { RELEASES_LATEST_DOWNLOAD_URL, type ReleaseChecker } from './release.ts';

/** Why Try update is not offered (FR-5a), in the words the view and the command use. */
export function tryUpdateUnavailable(plan: TryUpdatePlan | null): string {
  if (plan === null || plan.kind === 'ok') return 'Try update is not available for this Log Hub.';
  switch (plan.reason) {
    case 'not-docker':
      return 'it does not run in a Docker container on this machine, so update it the way you installed it.';
    case 'not-compose':
      return 'its container was not started with Docker Compose, so update it the way you installed it.';
    case 'not-log-hub-image':
      return 'the container on its port does not run the Log Hub image, so update it the way you installed it.';
    case 'compose-unreadable':
      return 'its Docker Compose file cannot be read, so update it the way you installed it.';
    case 'image-line':
      return 'its Docker Compose file does not name the Log Hub image on exactly one line, so update it the way you installed it.';
  }
}

/** FR-3a: the resource budget of an extension-installed Log Hub (the kit copies it into a new `.env`). */
export const FRESH_INSTALL_ENV = { LOGHUB_WORKERS: '2', LOGHUB_APP_MEM_LIMIT: '1g' } as const;
const APP_IMAGE_RE = /^\s*image:\s*["']?(ghcr\.io\/dataart\/artisyn-log-hub:[^\s"']+)/m;
const DB_CONTAINER = 'artisyn-log-hub-db';
const HEALTH_POLL_MS = 3_000;
const INSTALL_HEALTH_TIMEOUT_MS = 5 * 60 * 1000;
/** Migrations and backfills run on start, so an update may take a while to answer. */
const UPDATE_HEALTH_TIMEOUT_MS = 10 * 60 * 1000;
const LOCK_WATCH_MS = 5_000;

export type KitOp = 'install' | 'update' | 'stop';
export type KitActivity = { kind: 'idle' } | { kind: 'here'; op: KitOp } | { kind: 'elsewhere' };

/** A failed step: `lastLine` is the line the one failure notification shows. */
class KitFailure extends Error {
  readonly lastLine: string;
  constructor(lastLine: string) {
    super(lastLine);
    this.lastLine = lastLine;
  }
}

/** Remembers the line that best explains a failure: the kit's own `install.sh:` / `install.ps1:` line, else stderr, else stdout. */
export class LastErrorLine {
  private marked = '';
  private stderr = '';
  private stdout = '';

  feed(line: string, stream: 'stdout' | 'stderr'): void {
    const text = line.trim();
    if (text === '') return;
    if (/install\.(sh|ps1):/.test(text)) this.marked = text;
    if (stream === 'stderr') this.stderr = text;
    else this.stdout = text;
  }

  get(fallback: string): string {
    return this.marked || this.stderr || this.stdout || fallback;
  }
}

/** The app image (`ghcr.io/dataart/artisyn-log-hub:<tag>`) a compose file names, or `null`. */
export function appImageOf(composeFile: string): string | null {
  try {
    const m = APP_IMAGE_RE.exec(readFileSync(composeFile, 'utf8'));
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(raw);
    if (!m) continue;
    out[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function versionAnswer(url: string): Promise<string | null> {
  try {
    const res = await fetch(`${url}/health/version`, {
      signal: AbortSignal.timeout(3_000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
    const version = Object.fromEntries(Object.entries(body)).version;
    return typeof version === 'string' && version.trim() !== '' ? version.trim() : null;
  } catch {
    return null;
  }
}

/** Waits until `/health/version` answers (with `expected`, when given); the answered version or `null` on timeout. */
async function waitForVersion(url: string, expected: string | null, timeoutMs: number): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  let last: string | null = null;
  while (Date.now() < deadline) {
    last = await versionAnswer(url);
    if (last !== null && (expected === null || last === expected)) return last;
    await new Promise((res) => setTimeout(res, HEALTH_POLL_MS));
  }
  return null;
}

/**
 * Install, update and stop through the release kit (FR-3 … FR-6b). One kit run at a time across
 * every window (the {@link KitLock}); all output goes to the "Log Hub" Output channel; a failure
 * shows one notification with the last error line and "Show log" and never deletes the install
 * folder.
 */
export class Kit implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly lock: KitLock;
  private readonly storageDir: string;
  private readonly log: vscode.OutputChannel;
  private readonly detector: Detector;
  private readonly releases: ReleaseChecker;
  private op: KitOp | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;

  constructor(storageDir: string, log: vscode.OutputChannel, detector: Detector, releases: ReleaseChecker) {
    this.storageDir = storageDir;
    this.lock = new KitLock(storageDir);
    this.log = log;
    this.detector = detector;
    this.releases = releases;
  }

  /** What the kit is doing: running here, running in another window (watched until it ends), or idle. */
  activity(): KitActivity {
    if (this.op) return { kind: 'here', op: this.op };
    const s = this.lock.state();
    if (s.held && !s.mine) {
      this.watchOtherWindow();
      return { kind: 'elsewhere' };
    }
    return { kind: 'idle' };
  }

  /** While another window holds the lock, check it now and then; re-detect once it is gone. */
  private watchOtherWindow(): void {
    if (this.watch) return;
    this.watch = setInterval(() => {
      const s = this.lock.state();
      if (s.held && !s.mine) return;
      if (this.watch) clearInterval(this.watch);
      this.watch = null;
      this.changed.fire();
      void this.detector.refresh();
    }, LOCK_WATCH_MS);
  }

  // -------------------------------------------------------------------------------------------
  // Install (FR-3 / FR-3a / FR-4)
  // -------------------------------------------------------------------------------------------

  async install(): Promise<void> {
    if (this.refuseWhileBusy()) return;
    const d = await this.detector.refresh();
    if (d.probe.state === 'found') {
      void vscode.window.showInformationMessage(`Log Hub: a Log Hub already answers at ${d.url} — the extension uses it.`);
      return;
    }
    if (d.probe.state === 'foreign') {
      void vscode.window.showWarningMessage(`Log Hub: something other than Log Hub answers at ${d.url}, so nothing was installed.`);
      return;
    }
    if (d.docker.engine === null || d.docker.compose === null) {
      void vscode.window.showWarningMessage(DOCKER_REQUIRED_NOTE);
      return;
    }

    // An install already in the default folder (e.g. stopped) is restarted on its own version;
    // a new one gets the latest release.
    const existingImage = appImageOf(path.join(d.installDir, 'docker-compose.yml'));
    const existingTag = existingImage ? existingImage.slice(existingImage.lastIndexOf(':') + 1) : null;
    const version = existingTag ?? (await this.releases.ensure()).tag ?? 'latest';
    const shownVersion = version === 'latest' ? 'the latest release' : version.replace(/^v/, '');

    const detail = [
      `Folder: ${tildePath(d.installDir)} (the install kit's default folder${existingTag ? '; the install already there is reused' : ''})`,
      `Address: ${DEFAULT_URL} (port 5003, on 127.0.0.1 only)`,
      `Containers: ${APP_CONTAINER} (app) and ${DB_CONTAINER} (PostgreSQL)`,
      `Version: ${shownVersion} — install kit from GitHub Releases, image from ghcr.io`,
      'Sign-in: AUTH_MODE=none — no password, for this machine only',
      `Resources: LOGHUB_WORKERS=${FRESH_INSTALL_ENV.LOGHUB_WORKERS}, app memory limit 1 GiB, PostgreSQL not limited`,
    ].join('\n');
    const choice = await vscode.window.showInformationMessage(
      'Install Log Hub locally with Docker?',
      { modal: true, detail },
      'Install',
    );
    if (choice !== 'Install') return;

    await this.exclusive('install', async (progress) => {
      progress.report({ message: 'running the install kit…' });
      await this.runKit({ INSTALL_DIR: d.installDir, VERSION: version, ...FRESH_INSTALL_ENV });
      progress.report({ message: 'waiting for Log Hub to answer…' });
      const answered = await waitForVersion(DEFAULT_URL, null, INSTALL_HEALTH_TIMEOUT_MS);
      if (answered === null) {
        throw new KitFailure(`Log Hub did not answer at ${DEFAULT_URL}/health/version after the install`);
      }
      this.log.appendLine(`[${new Date().toISOString()}] install: Log Hub ${answered} answers at ${DEFAULT_URL}`);
      void vscode.window.showInformationMessage(`Log Hub ${answered} is installed and running at ${DEFAULT_URL}.`);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Update (FR-6 / FR-6a / FR-6b)
  // -------------------------------------------------------------------------------------------

  async update(): Promise<void> {
    if (this.refuseWhileBusy()) return;
    const d = await this.detector.refresh();
    if (d.probe.state === 'found' && d.probe.supported && !d.managed && d.tryUpdate?.kind === 'ok') {
      await this.tryUpdate();
      return;
    }
    if (!this.mayChange(d)) return;
    const running = d.probe.state === 'found' ? d.probe.version : null;
    await this.releases.ensure();
    const availability = this.releases.availability(running);
    if (availability.latestVersion === null) {
      void vscode.window.showWarningMessage(`Log Hub: ${LATEST_UNKNOWN} — try again later.`);
      return;
    }
    if (!availability.available) {
      void vscode.window.showInformationMessage(
        `Log Hub ${running ?? '(version unknown)'} is running; the latest release is ${availability.latestVersion}. Nothing to update.`,
      );
      return;
    }
    const next = availability.latestVersion;
    const old = running ?? 'unknown';
    const projects = connectedProjectsSentence(await connectedProjectNames(d.url));
    const detail = [
      `Database migrations run when the new version starts and are one-way: after the update you cannot go back to ${old}.`,
      'No backup is made unless you choose Safe update, which first checks free disk space, then writes a pg_dump backup to the install folder and deletes it once the new version is healthy.',
      '',
      `${projects} Log Hub is unavailable while it restarts.`,
    ].join('\n');
    const plain = 'Update';
    const safe = 'Safe update (backup first)';
    const choice = await vscode.window.showWarningMessage(
      `Update Log Hub ${old} → ${next}?`,
      { modal: true, detail },
      plain,
      safe,
    );
    if (choice !== plain && choice !== safe) return;
    const safeUpdate = choice === safe;

    let backup: string | null = null;
    await this.exclusive(
      'update',
      async (progress) => {
        const currentImage = appImageOf(path.join(d.installDir, 'docker-compose.yml'));
        if (safeUpdate) {
          progress.report({ message: 'checking free disk space…' });
          await this.checkFreeSpace(d.installDir, currentImage);
          progress.report({ message: 'backing up the database…' });
          backup = await this.backup(d.installDir, old);
        }
        progress.report({ message: `running the install kit for ${next}…` });
        await this.runKit({ INSTALL_DIR: d.installDir, VERSION: next });
        progress.report({ message: `waiting for Log Hub ${next} to answer…` });
        const answered = await waitForVersion(d.url, next, UPDATE_HEALTH_TIMEOUT_MS);
        if (answered === null) {
          throw new KitFailure(`Log Hub ${next} did not answer at ${d.url}/health/version after the update`);
        }
        this.log.appendLine(`[${new Date().toISOString()}] update: Log Hub ${answered} answers at ${d.url}`);
        let backupNote = '';
        if (backup !== null) {
          await rm(backup, { force: true });
          this.log.appendLine(`Deleted the backup ${backup}: the new version is healthy.`);
          backupNote = ' The backup was deleted.';
          backup = null;
        }
        await this.cleanupImage(d.installDir);
        void vscode.window.showInformationMessage(`Log Hub updated to ${answered}.${backupNote}`);
      },
      () => (backup !== null ? ` The backup is kept at ${backup}.` : ''),
    );
  }

  /** FR-6a: DB size plus the new image (estimated as the current one) must fit on the install's drive. */
  private async checkFreeSpace(installDir: string, currentImage: string | null, compose: string[] = []): Promise<void> {
    const { user, db } = this.dbCredentials(installDir);
    const size = await run(
      'docker',
      ['compose', ...compose, 'exec', '-T', 'db', 'psql', '-U', user, '-d', db, '-tAc', 'SELECT pg_database_size(current_database())'],
      { cwd: installDir, timeoutMs: 60_000 },
    );
    const dbBytes = Number(size.stdout.trim());
    if (!size.ok || !Number.isFinite(dbBytes)) {
      this.log.appendLine(size.stderr.trim());
      throw new KitFailure('could not read the database size for the free-space check');
    }
    let imageBytes = 0;
    if (currentImage !== null) {
      const image = await run('docker', ['image', 'inspect', '--format', '{{.Size}}', currentImage]);
      const parsed = Number(image.stdout.trim());
      if (image.ok && Number.isFinite(parsed)) imageBytes = parsed;
    }
    const fs = await statfs(installDir);
    const freeBytes = fs.bavail * fs.bsize;
    const verdict = freeSpaceVerdict({ dbBytes, imageBytes, freeBytes });
    this.log.appendLine(
      `Free-space check: database ${formatBytes(dbBytes)} + image ${formatBytes(imageBytes)} = ${formatBytes(verdict.neededBytes)} needed, ${formatBytes(freeBytes)} free.`,
    );
    if (!verdict.fits) {
      throw new KitFailure(
        `not enough free disk space for a safe update: ${formatBytes(verdict.shortfallBytes)} short (needs ${formatBytes(verdict.neededBytes)}, ${formatBytes(freeBytes)} free). Nothing was changed.`,
      );
    }
  }

  private dbCredentials(installDir: string): { user: string; db: string } {
    const env = readEnvFile(path.join(installDir, '.env'));
    return { user: env.POSTGRES_USER || 'postgres', db: env.POSTGRES_DB || 'a-log' };
  }

  /** FR-6a: `pg_dump -Fc` into `<install>/backups/<old-version>-<timestamp>.dump`; returns its path. */
  private async backup(installDir: string, oldVersion: string, compose: string[] = []): Promise<string> {
    const { user, db } = this.dbCredentials(installDir);
    const dir = path.join(installDir, 'backups');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${oldVersion.replace(/[^A-Za-z0-9._-]/g, '_')}-${timestamp()}.dump`);
    this.log.appendLine(`Backing up database ${db} to ${file}…`);
    const last = new LastErrorLine();
    const sink = createWriteStream(file);
    const result = await runStreaming('docker', ['compose', ...compose, 'exec', '-T', 'db', 'pg_dump', '-U', user, '-d', db, '-Fc'], {
      cwd: installDir,
      stdoutSink: sink,
      onLine: (line, stream) => {
        last.feed(line, stream);
        this.log.appendLine(line);
      },
    });
    if (result.code !== 0) {
      // Only the incomplete dump this run created is removed.
      await rm(file, { force: true });
      throw new KitFailure(`backup failed — ${last.get(result.startError ?? 'pg_dump exited with an error')}. Nothing was updated.`);
    }
    const { size } = await stat(file);
    this.log.appendLine(`Backup written: ${file} (${formatBytes(size)}).`);
    void vscode.window.showInformationMessage(`Log Hub: backup written to ${file} (${formatBytes(size)}).`);
    return file;
  }

  /**
   * FR-6b: remove the app image the update replaced — the `image:` of `docker-compose.yml.prev` —
   * only when it differs from the new one and no container uses it. A failure is only logged.
   */
  private async cleanupImage(installDir: string): Promise<void> {
    const previous = appImageOf(path.join(installDir, 'docker-compose.yml.prev'));
    const current = appImageOf(path.join(installDir, 'docker-compose.yml'));
    await this.removeImageIfUnused(previous, current);
  }

  /** Removes `previous` only when it differs from `current` and no container uses it; a failure is only logged. */
  private async removeImageIfUnused(previous: string | null, current: string | null): Promise<void> {
    if (previous === null || previous === current) {
      this.log.appendLine('Image cleanup: no previous app image to remove.');
      return;
    }
    const users = await run('docker', ['ps', '-a', '--filter', `ancestor=${previous}`, '--format', '{{.ID}} {{.Names}}']);
    if (!users.ok) {
      this.log.appendLine(`Image cleanup: could not list containers, ${previous} is kept. ${users.stderr.trim()}`);
      return;
    }
    if (users.stdout.trim() !== '') {
      this.log.appendLine(`Image cleanup: ${previous} is still used by ${users.stdout.trim().split(/\r?\n/).join(', ')}, so it is kept.`);
      return;
    }
    const removed = await run('docker', ['image', 'rm', previous], { timeoutMs: 120_000 });
    this.log.appendLine(
      removed.ok
        ? `Image cleanup: removed ${previous}.`
        : `Image cleanup: could not remove ${previous}: ${removed.stderr.trim()}`,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Try update of a Log Hub the extension did not install (FR-5a)
  // -------------------------------------------------------------------------------------------

  /**
   * Sets the app image of a Compose-run Log Hub the extension did not install to the latest
   * release: only its one `image:` line changes (the old file is kept next to it as
   * `<file>.vscode-prev`), then `docker compose pull` / `up -d` of that service. Healthy = the new
   * version answers; otherwise the old file is put back and the service started again on it.
   */
  async tryUpdate(): Promise<void> {
    if (this.refuseWhileBusy()) return;
    const d = await this.detector.refresh();
    const plan = d.tryUpdate;
    if (d.probe.state !== 'found' || plan === null || plan.kind !== 'ok') {
      void vscode.window.showInformationMessage(`Log Hub: ${tryUpdateUnavailable(plan)}`);
      return;
    }
    const running = d.probe.version;
    await this.releases.ensure();
    const availability = this.releases.availability(running);
    if (availability.latestVersion === null) {
      void vscode.window.showWarningMessage(`Log Hub: ${LATEST_UNKNOWN} — try again later.`);
      return;
    }
    if (!availability.available) {
      void vscode.window.showInformationMessage(
        `Log Hub ${running ?? '(version unknown)'} is running; the latest release is ${availability.latestVersion}. Nothing to update.`,
      );
      return;
    }
    const next = availability.latestVersion;
    const old = running ?? 'unknown';
    const projects = connectedProjectsSentence(await connectedProjectNames(d.url));
    const detail = [
      `This Log Hub was not installed by the extension. Try update changes only the image line of the "${plan.service}" service in ${tildePath(plan.file)} to ${plan.imageRepo}:${next} (the old file is kept as ${path.basename(plan.file)}.vscode-prev) and restarts that service. Nothing else in your setup is touched.`,
      `Database migrations run when the new version starts and are one-way: after the update you cannot go back to ${old}.`,
      plan.safeUpdate
        ? 'No backup is made unless you choose Safe update, which first checks free disk space, then writes a pg_dump backup next to the compose file and deletes it once the new version is healthy.'
        : 'No database backup is made: this setup has no "db" service the extension can back up, so back up your database first.',
      '',
      `${projects} Log Hub is unavailable while it restarts.`,
    ].join('\n');
    const plain = 'Try update';
    const safe = 'Safe update (backup first)';
    const choice = plan.safeUpdate
      ? await vscode.window.showWarningMessage(`Try to update Log Hub ${old} → ${next}?`, { modal: true, detail }, plain, safe)
      : await vscode.window.showWarningMessage(`Try to update Log Hub ${old} → ${next}?`, { modal: true, detail }, plain);
    if (choice !== plain && choice !== safe) return;
    const safeUpdate = choice === safe;
    const compose = ['-p', plan.project, ...plan.configFiles.flatMap((file) => ['-f', file])];
    const prev = `${plan.file}.vscode-prev`;

    let backup: string | null = null;
    await this.exclusive(
      'update',
      async (progress) => {
        const original = await readFile(plan.file, 'utf8');
        const retagged = retagImage(original, plan.imageRepo, next);
        if (retagged === null) throw new KitFailure(`${plan.file} changed: no single image line names ${plan.imageRepo} any more. Nothing was changed.`);
        const oldImage = await this.containerImage(plan);
        if (safeUpdate) {
          progress.report({ message: 'checking free disk space…' });
          await this.checkFreeSpace(plan.workingDir, oldImage, compose);
          progress.report({ message: 'backing up the database…' });
          backup = await this.backup(plan.workingDir, old, compose);
        }
        progress.report({ message: `pulling ${plan.imageRepo}:${next}…` });
        await copyFile(plan.file, prev);
        await writeFile(plan.file, retagged, 'utf8');
        this.log.appendLine(`Try update: ${plan.file} now names ${plan.imageRepo}:${next}; the old file is ${prev}.`);
        try {
          await this.compose(plan.workingDir, [...compose, 'pull', plan.service], 'docker compose pull');
          progress.report({ message: `starting Log Hub ${next}…` });
          await this.compose(plan.workingDir, [...compose, 'up', '-d', plan.service], 'docker compose up');
          progress.report({ message: `waiting for Log Hub ${next} to answer…` });
          const answered = await waitForVersion(d.url, next, UPDATE_HEALTH_TIMEOUT_MS);
          if (answered === null) throw new KitFailure(`Log Hub ${next} did not answer at ${d.url}/health/version`);
          this.log.appendLine(`[${new Date().toISOString()}] try update: Log Hub ${answered} answers at ${d.url}`);
        } catch (error) {
          const reason = error instanceof KitFailure ? error.lastLine : error instanceof Error ? error.message : String(error);
          this.log.appendLine(`Try update failed (${reason}); putting ${plan.file} back and starting ${old} again.`);
          await writeFile(plan.file, original, 'utf8');
          await this.compose(plan.workingDir, [...compose, 'up', '-d', plan.service], 'docker compose up (rollback)').catch((e: unknown) => {
            this.log.appendLine(`Rollback start failed: ${e instanceof Error ? e.message : String(e)}`);
          });
          throw new KitFailure(`${reason}. ${tildePath(plan.file)} was put back to ${old}.`);
        }
        let backupNote = '';
        if (backup !== null) {
          await rm(backup, { force: true });
          this.log.appendLine(`Deleted the backup ${backup}: the new version is healthy.`);
          backupNote = ' The backup was deleted.';
          backup = null;
        }
        await this.removeImageIfUnused(oldImage, `${plan.imageRepo}:${next}`);
        void vscode.window.showInformationMessage(`Log Hub updated to ${next}.${backupNote}`);
      },
      () => (backup !== null ? ` The backup is kept at ${backup}.` : ''),
    );
  }

  /** The image the plan's service container runs now (`.Config.Image`), or `null`. */
  private async containerImage(plan: Extract<TryUpdatePlan, { kind: 'ok' }>): Promise<string | null> {
    const ps = await run('docker', [
      'ps', '-a',
      '--filter', `label=com.docker.compose.project=${plan.project}`,
      '--filter', `label=com.docker.compose.service=${plan.service}`,
      '--format', '{{.Image}}',
    ]);
    const image = ps.ok ? ps.stdout.trim().split(/\r?\n/)[0]?.trim() : '';
    return image ? image : null;
  }

  /** `docker compose <args>` in `cwd`, streamed to the Output channel; throws on a non-zero exit. */
  private async compose(cwd: string, args: string[], what: string): Promise<void> {
    this.log.appendLine(`Running docker compose ${args.join(' ')}`);
    const last = new LastErrorLine();
    const result = await runStreaming('docker', ['compose', ...args], {
      cwd,
      onLine: (line, stream) => {
        last.feed(line, stream);
        this.log.appendLine(line);
      },
    });
    if (result.code !== 0) throw new KitFailure(`${what} failed — ${last.get(result.startError ?? `exit code ${String(result.code)}`)}`);
  }

  // -------------------------------------------------------------------------------------------
  // Stop (FR-5)
  // -------------------------------------------------------------------------------------------

  async stop(): Promise<void> {
    if (this.refuseWhileBusy()) return;
    const d = await this.detector.refresh();
    if (!this.mayChange(d)) return;
    const projects = connectedProjectsSentence(await connectedProjectNames(d.url));
    const choice = await vscode.window.showWarningMessage(
      'Stop the local Log Hub?',
      {
        modal: true,
        detail: `${projects} While it is stopped they cannot upload.\n\nIts containers stop and stay stopped; the data in ${tildePath(d.installDir)} is kept.`,
      },
      'Stop',
    );
    if (choice !== 'Stop') return;
    await this.exclusive('stop', async (progress) => {
      progress.report({ message: 'stopping the containers…' });
      const last = new LastErrorLine();
      const result = await runStreaming('docker', ['compose', 'stop'], {
        cwd: d.installDir,
        onLine: (line, stream) => {
          last.feed(line, stream);
          this.log.appendLine(line);
        },
      });
      if (result.code !== 0) throw new KitFailure(last.get(result.startError ?? 'docker compose stop failed'));
      void vscode.window.showInformationMessage('Log Hub is stopped.');
    });
  }

  // -------------------------------------------------------------------------------------------
  // Shared steps
  // -------------------------------------------------------------------------------------------

  private refuseWhileBusy(): boolean {
    const activity = this.activity();
    if (activity.kind === 'idle') return false;
    void vscode.window.showInformationMessage(
      activity.kind === 'elsewhere' ? KIT_BUSY_ELSEWHERE_NOTE : `Log Hub: the ${activity.op} is still running.`,
    );
    return true;
  }

  /** Update and Stop only for a found, Mode 1, managed install (FR-5). */
  private mayChange(d: Detection): boolean {
    if (d.probe.state !== 'found') {
      void vscode.window.showInformationMessage(`Log Hub: no local Log Hub answers at ${d.url}.`);
      return false;
    }
    if (!d.probe.supported) {
      void vscode.window.showInformationMessage(SIGN_IN_NOTE);
      return false;
    }
    if (!d.managed) {
      void vscode.window.showInformationMessage(`Log Hub: ${NOT_MANAGED_NOTE}`);
      return false;
    }
    return true;
  }

  /**
   * Runs one kit operation under the cross-window lock, with a progress notification. A failure
   * gives one error notification with its last line (plus `failureSuffix`) and "Show log".
   */
  private async exclusive(
    op: KitOp,
    body: (progress: vscode.Progress<{ message?: string }>) => Promise<void>,
    failureSuffix: () => string = () => '',
  ): Promise<void> {
    if (!this.lock.tryAcquire()) {
      void vscode.window.showInformationMessage(KIT_BUSY_ELSEWHERE_NOTE);
      this.changed.fire();
      return;
    }
    this.op = op;
    this.changed.fire();
    this.log.appendLine(`[${new Date().toISOString()}] ${op}: started`);
    let failure: string | null;
    try {
      failure = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Log Hub ${op}` },
        async (progress): Promise<string | null> => {
          try {
            await body(progress);
            return null;
          } catch (error) {
            const line =
              error instanceof KitFailure ? error.lastLine : error instanceof Error ? error.message : String(error);
            return line + failureSuffix();
          }
        },
      );
    } finally {
      this.lock.release();
      this.op = null;
      this.changed.fire();
    }
    if (failure !== null) {
      this.log.appendLine(`[${new Date().toISOString()}] ${op}: failed — ${failure}`);
      void vscode.window.showErrorMessage(`Log Hub ${op} failed: ${failure}`, 'Show log').then((pick) => {
        if (pick === 'Show log') this.log.show(true);
      });
    } else {
      this.log.appendLine(`[${new Date().toISOString()}] ${op}: done`);
    }
    void this.detector.refresh();
  }

  /** Downloads the platform's kit script from the latest release into the global storage folder. */
  private async downloadKit(): Promise<{ file: string; args: string[]; program: string }> {
    const windows = process.platform === 'win32';
    const name = windows ? 'install.ps1' : 'install.sh';
    const url = `${RELEASES_LATEST_DOWNLOAD_URL}/${name}`;
    this.log.appendLine(`Downloading ${url}`);
    let body: string;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'follow' });
      if (!res.ok) throw new KitFailure(`could not download the install kit (${url}: HTTP ${res.status})`);
      body = await res.text();
    } catch (error) {
      if (error instanceof KitFailure) throw error;
      throw new KitFailure(`could not download the install kit (${url}): ${error instanceof Error ? error.message : String(error)}`);
    }
    const dir = path.join(this.storageDir, 'kit');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    await writeFile(file, body, 'utf8');
    return windows
      ? {
          file,
          program: 'powershell.exe',
          args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
        }
      : { file, program: 'sh', args: [file] };
  }

  /** Runs the kit non-interactively with `vars`, streaming to the Output channel; throws on a non-zero exit. */
  private async runKit(vars: Record<string, string>): Promise<void> {
    const kit = await this.downloadKit();
    const env: NodeJS.ProcessEnv = { ...process.env };
    // The install's .env alone decides these; a value inherited from VS Code's environment must
    // not reach the kit or docker compose (AUTH_MODE=none comes from the kit's generated .env).
    for (const key of ['AUTH_MODE', 'FORCE', 'VERSION', 'INSTALL_DIR', 'LOGHUB_WORKERS', 'LOGHUB_APP_MEM_LIMIT']) {
      delete env[key];
    }
    Object.assign(env, vars);
    this.log.appendLine(
      `Running ${kit.program} ${kit.args.join(' ')} with ${Object.entries(vars)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')}`,
    );
    const last = new LastErrorLine();
    const cwd = existsSync(vars.INSTALL_DIR ?? '') ? vars.INSTALL_DIR : this.storageDir;
    const result = await runStreaming(kit.program, kit.args, {
      cwd,
      env,
      onLine: (line, stream) => {
        last.feed(line, stream);
        this.log.appendLine(line);
      },
    });
    if (result.code !== 0) {
      throw new KitFailure(last.get(result.startError ?? `the install kit exited with code ${String(result.code)}`));
    }
  }

  dispose(): void {
    if (this.watch) clearInterval(this.watch);
    this.changed.dispose();
  }
}
