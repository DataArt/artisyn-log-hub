import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  classifyProbe,
  isManaged,
  serverActions,
  tryUpdatePlan,
  type HttpAnswer,
  type PortContainer,
  type TryUpdatePlan,
  type ProbeResult,
  type ServerActions,
} from './decisions.ts';
import { run } from './exec.ts';
import { isLocalUrl, REMOTE_CAPABILITY, type RemoteAuth } from './remote-auth.ts';

/** The kit's container name and default install folder (`install.sh` / `install.ps1`). */
export const APP_CONTAINER = 'artisyn-log-hub';
export const DEFAULT_URL = 'http://localhost:5003';
const PROBE_TIMEOUT_MS = 3_000;
const WORKING_DIR_LABEL = 'com.docker.compose.project.working_dir';

export function defaultInstallDir(): string {
  return path.join(os.homedir(), 'artisyn-log-hub');
}

/** The `logHub.url` setting, without trailing slashes (the default when no window picked another). */
export function settingsUrl(): string {
  const value = vscode.workspace.getConfiguration('logHub').get<string>('url');
  const url = typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULT_URL;
  return url.replace(/\/+$/, '');
}

/** This window's active Log Hub, set by `ServerList` (`servers.ts`); `null` before it starts. */
let activeServerUrl: string | null = null;

export function setActiveServerUrl(url: string | null): void {
  activeServerUrl = url === null ? null : url.replace(/\/+$/, '');
}

/** The Log Hub this window works with: the active one of `ServerList`, else the `logHub.url` setting. */
export function configuredUrl(): string {
  return activeServerUrl ?? settingsUrl();
}

export interface DockerInfo {
  /** Server (daemon) version; `null` when Docker is missing or its daemon is not running. */
  engine: string | null;
  /** Compose v2 version; `null` when `docker compose` is not available. */
  compose: string | null;
}

export interface Detection {
  url: string;
  probe: ProbeResult;
  docker: DockerInfo;
  installDir: string;
  managed: boolean;
  actions: ServerActions;
  /** FR-5a: whether (and how) a Log Hub the extension did not install can be tried for an update; `null` when not applicable. */
  tryUpdate: TryUpdatePlan | null;
  /**
   * FR-12: the email this VS Code is signed in as with its token (a Log Hub on another machine, or
   * one in a sign-in auth mode); `null` when it works through identify or is not signed in. When
   * set, `probe.supported` is `true` and there are no kit actions (nothing to install or update).
   */
  signedInAs: string | null;
  /** When this detection finished (ISO 8601). */
  at: string;
}

async function get(url: string): Promise<HttpAnswer | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
      redirect: 'manual',
    });
    return { status: res.status, body: await res.text() };
  } catch {
    return null;
  }
}

/** FR-1: `auth/config` says whether a Log Hub answers, `/health/version` which version it runs. */
async function probe(url: string): Promise<ProbeResult> {
  const authConfig = await get(`${url}/api/v1/auth/config`);
  const version = authConfig === null ? null : await get(`${url}/health/version`);
  return classifyProbe({ authConfig, version });
}

async function docker(): Promise<DockerInfo> {
  const [engine, compose] = await Promise.all([
    run('docker', ['version', '--format', '{{.Server.Version}}']),
    run('docker', ['compose', 'version', '--short']),
  ]);
  const engineVersion = engine.ok ? engine.stdout.trim() : '';
  const composeVersion = compose.ok ? compose.stdout.trim() : '';
  return {
    engine: engineVersion !== '' ? engineVersion : null,
    compose: composeVersion !== '' ? composeVersion : null,
  };
}

/** The running state and Compose working folder of the kit's app container. */
async function appContainer(): Promise<{ running: boolean; workingDir: string | null }> {
  const result = await run('docker', [
    'inspect',
    '--format',
    `{{.State.Running}}|{{index .Config.Labels "${WORKING_DIR_LABEL}"}}`,
    APP_CONTAINER,
  ]);
  if (!result.ok) return { running: false, workingDir: null };
  const line = result.stdout.trim();
  const sep = line.indexOf('|');
  if (sep < 0) return { running: false, workingDir: null };
  const dir = line.slice(sep + 1).trim();
  return {
    running: line.slice(0, sep) === 'true',
    workingDir: dir === '' || dir === '<no value>' ? null : dir,
  };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function label(labels: Record<string, unknown>, key: string): string | null {
  const value = labels[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** The container publishing the port of a local `url`, with its Compose labels; `null` when none. */
async function portContainer(url: string): Promise<{ container: PortContainer; projectServices: string[] } | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) return null;
  const port = parsed.port !== '' ? parsed.port : parsed.protocol === 'https:' ? '443' : '80';
  const ps = await run('docker', ['ps', '--filter', `publish=${port}`, '--format', '{{.ID}}']);
  const id = ps.ok ? ps.stdout.trim().split(/\r?\n/)[0]?.trim() : '';
  if (!id) return null;
  const inspect = await run('docker', ['inspect', '--format', '{{json .Config.Image}}|{{json .Config.Labels}}', id]);
  if (!inspect.ok) return null;
  const line = inspect.stdout.trim();
  const sep = line.indexOf('|');
  if (sep < 0) return null;
  let image: unknown;
  let rawLabels: unknown;
  try {
    image = JSON.parse(line.slice(0, sep));
    rawLabels = JSON.parse(line.slice(sep + 1));
  } catch {
    return null;
  }
  if (typeof image !== 'string') return null;
  const labels = typeof rawLabels === 'object' && rawLabels !== null ? Object.fromEntries(Object.entries(rawLabels)) : {};
  const project = label(labels, 'com.docker.compose.project');
  const configFiles = (label(labels, 'com.docker.compose.project.config_files') ?? '')
    .split(',')
    .map((f) => f.trim())
    .filter((f) => f !== '');
  let projectServices: string[] = [];
  if (project !== null) {
    const services = await run('docker', ['ps', '-a', '--filter', `label=com.docker.compose.project=${project}`, '--format', '{{.Label "com.docker.compose.service"}}']);
    if (services.ok) projectServices = services.stdout.split(/\r?\n/).map((x) => x.trim()).filter((x) => x !== '');
  }
  return {
    container: {
      image,
      project,
      workingDir: label(labels, WORKING_DIR_LABEL),
      configFiles,
      service: label(labels, 'com.docker.compose.service'),
    },
    projectServices,
  };
}

/** FR-5a: the Try update plan of a found Log Hub the extension did not install. */
async function tryUpdateOf(url: string): Promise<TryUpdatePlan> {
  const found = await portContainer(url);
  if (found === null) return tryUpdatePlan({ container: null, composeTexts: [], projectServices: [] });
  const composeTexts = await Promise.all(
    found.container.configFiles.map((file) => readFile(file, 'utf8').catch(() => null)),
  );
  return tryUpdatePlan({ container: found.container, composeTexts, projectServices: found.projectServices });
}

const NOT_DOCKER: TryUpdatePlan = { kind: 'no', reason: 'not-docker' };

/**
 * FR-12: whether this VS Code is signed in to a found Log Hub it cannot identify with (another
 * machine, or a sign-in auth mode): its stored token is checked with `GET /api/v1/auth/me` on every
 * detection. A refused token (revoked in My API Keys, expired, user disabled) is forgotten; no
 * answer keeps it (the server may be restarting). Returns the signed-in email or `null`.
 */
async function signedIn(url: string, probeResult: ProbeResult, remote: RemoteAuth, log: vscode.OutputChannel): Promise<string | null> {
  if (probeResult.state !== 'found') return null;
  if (isLocalUrl(url) && probeResult.authMode === 'none') return null;
  const credential = await remote.load(url);
  if (credential === null || !probeResult.capabilities.includes(REMOTE_CAPABILITY)) return null;
  try {
    const res = await fetch(`${url}/api/v1/auth/me`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${credential.token}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS * 2),
      redirect: 'manual',
    });
    if (res.status === 401 || res.status === 403) {
      log.appendLine(`Log Hub at ${url} refused the VS Code sign-in (HTTP ${res.status}); signed out`);
      await remote.forget(url);
      void vscode.window.showWarningMessage(
        `Log Hub: the sign-in to ${new URL(url).host} is no longer valid (revoked or expired). Sign in again in Servers.`,
      );
      return null;
    }
    if (!res.ok) return credential.email;
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
      const email: unknown = Object.fromEntries(Object.entries(body)).email;
      if (typeof email === 'string' && email !== '') return email;
    }
    return credential.email;
  } catch {
    return credential.email;
  }
}

async function detect(url: string, remote: RemoteAuth, log: vscode.OutputChannel): Promise<Detection> {
  const installDir = defaultInstallDir();
  const [rawProbe, dockerInfo] = await Promise.all([probe(url), docker()]);
  const signedInAs = await signedIn(url, rawProbe, remote, log);
  // Signed in with a token: the extension can work with it (`supported` is "usable", not "Mode 1").
  const probeResult: ProbeResult =
    signedInAs !== null && rawProbe.state === 'found' ? { ...rawProbe, supported: true } : rawProbe;
  if (signedInAs !== null) {
    return {
      url,
      probe: probeResult,
      docker: dockerInfo,
      installDir,
      managed: false,
      actions: { install: false, update: false, stop: false, note: null },
      tryUpdate: null,
      signedInAs,
      at: new Date().toISOString(),
    };
  }
  let managed = false;
  // The kit's container answers only for a Log Hub on this computer.
  if (probeResult.state === 'found' && dockerInfo.engine !== null && isLocalUrl(url)) {
    const container = await appContainer();
    managed = isManaged({
      installDir,
      composeFileExists: existsSync(path.join(installDir, 'docker-compose.yml')),
      containerRunning: container.running,
      containerWorkingDir: container.workingDir,
      windows: process.platform === 'win32',
    });
  }
  const actions = serverActions({
    probe: probeResult.state,
    authMode: probeResult.state === 'found' ? probeResult.authMode : null,
    managed,
    dockerEngine: dockerInfo.engine !== null,
    dockerCompose: dockerInfo.compose !== null,
  });
  const tryUpdate =
    actions.note === 'not-managed'
      ? dockerInfo.engine !== null && dockerInfo.compose !== null
        ? await tryUpdateOf(url)
        : NOT_DOCKER
      : null;
  return {
    url,
    probe: probeResult,
    docker: dockerInfo,
    installDir,
    managed,
    actions,
    tryUpdate,
    signedInAs: null,
    at: new Date().toISOString(),
  };
}

/**
 * Runs detection on demand — on activation, on window focus and on user actions; there is no
 * timer (the "no tight polling" rule). Concurrent requests share one run.
 */
export class Detector implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<Detection>();
  readonly onDidChange = this.changed.event;
  private running: Promise<Detection> | null = null;
  private last: Detection | null = null;
  private queued: Promise<Detection> | null = null;
  private readonly log: vscode.OutputChannel;
  private readonly remote: RemoteAuth;

  constructor(log: vscode.OutputChannel, remote: RemoteAuth) {
    this.log = log;
    this.remote = remote;
  }

  get current(): Detection | null {
    return this.last;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  /**
   * Detects again. A call while a detection runs is answered by one more detection after it, not
   * by the running one: what asked may have changed the URL or the sign-in that one started with
   * (signing in stores the token, then switches `logHub.url`, each asking for a refresh).
   */
  refresh(): Promise<Detection> {
    if (this.running) {
      this.queued ??= this.running.then(
        () => this.refresh(),
        () => this.refresh(),
      );
      return this.queued;
    }
    const url = configuredUrl();
    this.running = detect(url, this.remote, this.log)
      .then((result) => {
        this.last = result;
        this.log.appendLine(`[${result.at}] detect ${url}: ${describe(result)}`);
        this.changed.fire(result);
        return result;
      })
      .finally(() => {
        this.running = null;
        this.queued = null;
      });
    return this.running;
  }

  dispose(): void {
    this.changed.dispose();
  }
}

function describe(d: Detection): string {
  const p = d.probe;
  const server =
    p.state === 'found'
      ? `found ${p.version ?? 'version unknown'} (auth ${p.authMode}${d.managed ? ', managed' : ''}${d.signedInAs !== null ? `, signed in as ${d.signedInAs}` : ''})`
      : p.state;
  const tryUpdate = d.tryUpdate === null ? '' : d.tryUpdate.kind === 'ok' ? `; try update via ${d.tryUpdate.file} (${d.tryUpdate.service})` : `; no try update (${d.tryUpdate.reason})`;
  return `${server}${tryUpdate}; docker ${d.docker.engine ?? 'missing'}, compose ${d.docker.compose ?? 'missing'}`;
}
