/**
 * installer.ts — running the hooks installer CLI the way a user does, for the S-INST scenarios
 * (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §5).
 *
 * The CLI is the stand's own `GET /static/artisyn-hooks-installer.tgz` — the npm tarball
 * `npx <server>/static/artisyn-hooks-installer.tgz install` runs — unpacked into a throwaway dir
 * and started with `node package/dist/index.js`. Every run gets:
 *  - a fake HOME (the installer reads `~/.claude/settings.json` for collision/duplicate warnings);
 *  - a PATH with every directory holding a real `claude` removed and, optionally, a fake `claude`
 *    in front (`writeFakeClaude` of hook-process.ts records its argv in `calls.log`);
 *  - `CLAUDECODE` / `CLAUDE_CODE_ENTRYPOINT` blanked, so the «running inside Claude Code» notice
 *    does not depend on who launched the suite;
 *  - stdin as a pipe (never a TTY): the installer's TTY-only connection check, confirmation
 *    prompt and `claude -p` smoke test never run; without a terminal it asks nothing (hook 5.2.3+).
 */
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { expect, test } from '@playwright/test';
import { authedRequest, fakeHomeEnv, untar, type TempDirs } from './hook-process';
import { scaled } from '../../timeout-scale';

export interface InstallerCli {
  /** `<dir>/package/dist/index.js`. */
  entry: string;
  /** `package/package.json` of the tarball. */
  version: string;
}

/** Downloads the installer tarball from the stand and unpacks it into a fresh temp dir. */
export async function unpackInstaller(standUrl: string, dirs: TempDirs): Promise<InstallerCli> {
  const res = await fetch(`${standUrl}/static/artisyn-hooks-installer.tgz`);
  if (res.status !== 200) throw new Error(`GET /static/artisyn-hooks-installer.tgz → ${res.status}`);
  const dir = dirs.make('installer');
  const root = path.resolve(dir);
  for (const [name, data] of untar(zlib.gunzipSync(Buffer.from(await res.arrayBuffer())))) {
    const dest = path.resolve(root, name);
    if (!dest.startsWith(root + path.sep)) throw new Error(`installer tarball entry escapes: ${name}`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package', 'package.json'), 'utf8')) as { version: string };
  return { entry: path.join(dir, 'package', 'dist', 'index.js'), version: pkg.version };
}

function pathKey(): string {
  return Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
}

/** PATH without any directory that holds a `claude` / `claude.<ext>`, optionally with `front` first. */
export function pathWithoutClaude(front?: string): Record<string, string> {
  const dirs = (process.env[pathKey()] ?? '').split(path.delimiter).filter((dir) => {
    if (!dir) return false;
    try {
      return !fs.readdirSync(dir).some((e) => /^claude(\.\w+)?$/i.test(e));
    } catch {
      return true;
    }
  });
  return { [pathKey()]: [...(front ? [front] : []), ...dirs].join(path.delimiter) };
}

export interface InstallerRun {
  code: number | null;
  stdout: string;
  stderr: string;
  /** stdout + stderr, for «the output contains». */
  output: string;
}

export interface InstallerRunOptions {
  home: string;
  /** Directory of a fake `claude` to put first on PATH; none → no `claude` on PATH at all. */
  fakeClaudeDir?: string;
  /** Written to stdin, which is then closed. */
  stdin?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** `node <entry> ...args` in `cwd`. */
export function runInstaller(cli: InstallerCli, cwd: string, args: string[], opts: InstallerRunOptions): Promise<InstallerRun> {
  const { home, fakeClaudeDir, stdin = '', env = {} } = opts;
  const timeoutMs = scaled(opts.timeoutMs ?? 90_000);
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    ...fakeHomeEnv(home),
    ...pathWithoutClaude(fakeClaudeDir),
    CLAUDECODE: '',
    CLAUDE_CODE_ENTRYPOINT: '',
  };
  // The installer reads the archive from ARTISYN_HOOKS_ARCHIVE_PATH when it is set at all (even
  // empty), so one inherited from the launching shell is removed rather than blanked.
  delete childEnv.ARTISYN_HOOKS_ARCHIVE_PATH;
  // The admin-managed Claude Code settings of the machine running the suite (a managed-settings
  // file, an OS policy, DD-12) would turn every install into a "managed" one: by default the
  // installer reads a managed-settings dir that does not exist (no file, no OS-policy read). A
  // scenario that tests managed OTEL passes its own dir through `env`.
  childEnv.ARTISYN_MANAGED_SETTINGS_DIR = path.join(home, '.no-managed-settings');
  Object.assign(childEnv, env);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli.entry, ...args], {
      cwd,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`installer ${args.join(' ')} did not exit within ${timeoutMs} ms\n${stdout}\n${stderr}`));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, output: `${stdout}\n${stderr}` });
    });
    child.stdin.end(stdin);
  });
}

function tarHeader(name: string, size: number): Buffer {
  const buf = Buffer.alloc(512, 0);
  const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, '0')}\0`;
  Buffer.from(name, 'utf8').copy(buf, 0, 0, 100);
  Buffer.from(octal(0o644, 8)).copy(buf, 100);
  Buffer.from(octal(0, 8)).copy(buf, 108);
  Buffer.from(octal(0, 8)).copy(buf, 116);
  Buffer.from(octal(size, 12)).copy(buf, 124);
  Buffer.from(octal(0, 12)).copy(buf, 136);
  buf[156] = 0x30;
  Buffer.from('ustar\0').copy(buf, 257);
  Buffer.from('00').copy(buf, 263);
  buf.fill(0x20, 148, 156);
  let sum = 0;
  for (const b of buf) sum += b;
  Buffer.from(`${sum.toString(8).padStart(6, '0')}\0 `).copy(buf, 148);
  return buf;
}

/**
 * The plugin archive (`hooks.tar.gz`) bundled in the unpacked installer, with the entries of
 * `replace` overwritten, written to a new file — for ARTISYN_HOOKS_ARCHIVE_PATH.
 */
export function patchedPluginArchive(cli: InstallerCli, dirs: TempDirs, replace: Record<string, string>): string {
  const entries = untar(zlib.gunzipSync(fs.readFileSync(path.join(path.dirname(cli.entry), 'hooks.tar.gz'))));
  for (const [name, content] of Object.entries(replace)) {
    if (!entries.has(name)) throw new Error(`the plugin archive has no ${name}`);
    entries.set(name, Buffer.from(content, 'utf8'));
  }
  const parts: Buffer[] = [];
  for (const [name, data] of entries) {
    parts.push(tarHeader(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  const file = path.join(dirs.make('archive'), 'hooks.tar.gz');
  fs.writeFileSync(file, zlib.gzipSync(Buffer.concat(parts)));
  return file;
}

/** Parsed JSON file. */
export function readJson<T = Record<string, unknown>>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

/**
 * The cwd-independent `Read` deny rule for the shared receiver's registry that the hook's
 * self-bootstrap writes into `.claude/settings.local.json` (hook 4.1.0, FR-6).
 */
export const DENY_REGISTRY_RULE = 'Read(~/.artisyn/otel/registry.json)';

/**
 * The `Read` deny rule for an absolute file, in Claude Code's absolute-path form: `//` + the path
 * with `/` separators, a Windows drive `D:\x` as `//d/x` (hook 4.1.0, FR-6; PoC
 * docs/pocs/2026-12-10-1357-cc-read-deny-paths).
 */
export function denyRuleFor(file: string): string {
  const slashed = file.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):\/(.*)$/.exec(slashed);
  return `Read(//${drive ? `${drive[1].toLowerCase()}/${drive[2]}` : slashed.replace(/^\/+/, '')})`;
}

/**
 * The deny rules of an installed root, in the order the hook writes them: the registry, the root's
 * `log-hub.local.json`, the personal access token file in the home directory and in the root.
 */
export function denyRulesOf(installedRoot: string): string[] {
  const config = path.join(installedRoot, '.artisyn', 'config');
  return [
    DENY_REGISTRY_RULE,
    denyRuleFor(path.join(config, 'log-hub.local.json')),
    'Read(~/.artisyn/log-hub-pat.local)',
    denyRuleFor(path.join(config, 'log-hub-pat.local')),
  ];
}

/** Every regular file under `root` except `.git/`, as `relative/posix/path → sha256`. */
export function treeHashes(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        out.set(path.relative(root, full).split(path.sep).join('/'), createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
      }
    }
  };
  walk(root);
  return out;
}

/** Every regular file under `root` (except `.git/`) whose content contains `needle`. */
export function filesContaining(root: string, needle: string): string[] {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && fs.readFileSync(full).includes(needle)) {
        hits.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  };
  walk(root);
  return hits;
}

/** argv lists the fake `claude` recorded, in call order. */
export function fakeClaudeCalls(callsLog: string): string[][] {
  try {
    return fs
      .readFileSync(callsLog, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as string[]);
  } catch {
    return [];
  }
}

/** The settings the S-INST scenarios start from (design §S-INST-01, «Данные/окружение»). */
export const USER_SETTINGS = {
  permissions: { allow: ['Bash(git status)'] },
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-own-guard.sh' }] }] },
  customKey: { a: [1, 2] },
};

/** Writes `<repo>/.claude/settings.json`. */
export function writeClaudeSettings(repo: string, settings: object): string {
  const file = path.join(repo, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  return file;
}

/** `<home>/.artisyn/otel/<name>`, the per-user shared-receiver state (DD-4). */
export const stateFile = (home: string, name: string) => path.join(home, '.artisyn', 'otel', name);
export const sharedPortOf = (home: string) => readJson<{ port: number }>(stateFile(home, 'port.json')).port;

/** Stops the shared receiver of `home` (an authenticated shutdown, DD-9) when one answers. */
export async function shutdownSharedReceiver(home: string): Promise<void> {
  const port = sharedPortOf(home);
  const token = fs.readFileSync(stateFile(home, 'token'), 'utf8');
  try {
    await authedRequest(port, '/artisyn/shutdown', {}, { token, home });
  } catch {
    // Nothing listens (it never started or already exited).
  }
}

/**
 * Stops the shared receiver and waits until its heartbeat is gone. The shutdown request is sent
 * again on every poll: a receiver that has just been spawned may write its heartbeat a moment
 * before it answers on the port, and `shutdownSharedReceiver` swallows the refused connection.
 */
export async function stopSharedReceiver(home: string): Promise<void> {
  const uploadDir = path.join(home, '.artisyn', 'upload');
  const heartbeat = path.join(uploadDir, 'heartbeat.json');
  const stoppedByShutdown = await pollUntil(async () => {
    if (fs.existsSync(heartbeat)) await shutdownSharedReceiver(home);
    return !fs.existsSync(heartbeat);
  }, 5_000);
  if (stoppedByShutdown) return;

  // The shutdown did not reach the heartbeat's owner. Known shape: a queue-only receiver (DD-8 —
  // the shared port was busy, so it serves the upload queue without a listener) while the port
  // answers for someone else. Record what the state looked like, then stop that pid directly.
  const before = receiverDiagnostics(home);
  const pid = heartbeatOwnerPid(uploadDir);
  const killed = pid !== null && (await killAndWait(pid));
  if (killed && pid !== null) removeIfOwnedBy(uploadDir, pid);
  const gone = await pollUntil(() => !fs.existsSync(heartbeat), 5_000);
  const report = `${before}\n\n== fallback: kill pid=${pid ?? 'none'} → ${killed ? 'exited' : 'still alive / not found'}; heartbeat ${gone ? 'gone' : 'still there'}`;
  attachDiagnostics('stop-shared-receiver.txt', report);
  console.log(`[stopSharedReceiver] the shutdown via the shared port did not remove the heartbeat\n${report}`);
  expect(gone, `the shared receiver of ${home} did not stop:\n${report}`).toBe(true);
}

/** Polls `check` every 500 ms until it returns true or `timeoutMs` passes. */
async function pollUntil(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + scaled(timeoutMs);
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
}

const pidOf = (file: string): number | null => {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof v === 'object' && v !== null && 'pid' in v && typeof v.pid === 'number' ? v.pid : null;
  } catch {
    return null;
  }
};

/** The pid named by `heartbeat.json`, else by `uploader.lock`; never this test process. */
function heartbeatOwnerPid(uploadDir: string): number | null {
  const pid = pidOf(path.join(uploadDir, 'heartbeat.json')) ?? pidOf(path.join(uploadDir, 'uploader.lock'));
  return pid === null || pid === process.pid ? null : pid;
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** SIGTERM, then SIGKILL after 3 s; true once `pid` is gone. */
async function killAndWait(pid: number): Promise<boolean> {
  try {
    process.kill(pid);
  } catch {
    return !isAlive(pid);
  }
  if (await pollUntil(() => !isAlive(pid), 3_000)) return true;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // already gone
  }
  return pollUntil(() => !isAlive(pid), 2_000);
}

/** A killed receiver runs no exit handler: drop its heartbeat and lock, each only while it names `pid`. */
function removeIfOwnedBy(uploadDir: string, pid: number): void {
  for (const name of ['heartbeat.json', 'uploader.lock']) {
    const file = path.join(uploadDir, name);
    if (pidOf(file) === pid) fs.rmSync(file, { force: true });
  }
}

const readOr = (file: string, fallback: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
};

/** The shared-receiver state of `home`: upload heartbeat / lock, port.json, pid liveness and the receiver.log tail. */
export function receiverDiagnostics(home: string): string {
  const uploadDir = path.join(home, '.artisyn', 'upload');
  const parts: string[] = [];
  for (const file of [path.join(uploadDir, 'heartbeat.json'), path.join(uploadDir, 'uploader.lock'), stateFile(home, 'port.json')]) {
    parts.push(`== ${path.basename(file)}\n${readOr(file, '(missing)').trim()}`);
  }
  const pid = heartbeatOwnerPid(uploadDir);
  if (pid !== null) parts.push(`== pid ${pid} alive: ${isAlive(pid)}`);
  const log = readOr(stateFile(home, 'receiver.log'), '(missing)').split(/\r?\n/);
  parts.push(`== receiver.log (last 60 lines)\n${log.slice(-60).join('\n')}`);
  return parts.join('\n\n');
}

/** Attaches `body` to the running test; a no-op outside a test. */
function attachDiagnostics(name: string, body: string): void {
  try {
    void test.info().attach(name, { body, contentType: 'text/plain' });
  } catch {
    // not inside a test
  }
}

/** Best effort: kill the receiver holding `<home>/.artisyn/upload/uploader.lock` (one a hook run spawned). */
export function killUploaderOf(home: string | undefined): void {
  if (!home) return;
  try {
    const lock: unknown = JSON.parse(fs.readFileSync(path.join(home, '.artisyn', 'upload', 'uploader.lock'), 'utf8'));
    if (typeof lock === 'object' && lock !== null && 'pid' in lock && typeof lock.pid === 'number' && lock.pid !== process.pid) process.kill(lock.pid);
  } catch {
    // no lock, or the process is already gone
  }
}
