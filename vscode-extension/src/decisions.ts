/**
 * Every decision the Log Hub VS Code extension makes, as pure functions of plain data.
 *
 * This module imports nothing (no `vscode`, no Node APIs), so `node --test` runs it directly and
 * the rows of `docs/algorithm-examples/vscode-extension-decisions.json` pin every rule. The rules
 * are written down in `docs/knowledgebase/algorithms/vscode-extension-decisions.md`; change the doc,
 * the rows and this file together. Erasable TypeScript only (Node runs it through type stripping).
 */

/** The `/health/version` capability that says the server can be framed and honours the identity hint. */
export const EMBED_CAPABILITY = 'vscode-embed-1';
/** The `/health/version` capability of a Log Hub that VS Code can sign in to from another machine (FR-12). */
export const REMOTE_CAPABILITY = 'vscode-remote-1';
/** The server's client has `#/embed/sessions` (the Sessions view's web list). */
export const SESSIONS_CAPABILITY = 'vscode-sessions-1';

/**
 * The VS Code API versions and the capability each adds. A server announces its version as
 * `vscodeApi` in `/health/version`; an older one (without the field) gets the highest version all
 * of whose capabilities it lists. The extension is updated far more often than servers, so it
 * keeps working with every version down to 0. Kept in step with the server's
 * `VSCODE_API_VERSION` and docs/knowledgebase/vscode-extension-api-contract.md by
 * `node scripts/check-vscode-api.js`.
 */
export const API_LEVELS: readonly { level: number; capability: string }[] = [
  { level: 1, capability: EMBED_CAPABILITY },
  { level: 2, capability: REMOTE_CAPABILITY },
  { level: 3, capability: SESSIONS_CAPABILITY },
];

/** The highest VS Code API version this extension knows. */
export const EXTENSION_API_VERSION = 3;

/**
 * A server's VS Code API version: its `vscodeApi` when that is a non-negative integer, else the
 * highest level whose capabilities (and those of every level below) it lists; 0 for none.
 */
export function serverApiVersion(vscodeApi: unknown, capabilities: readonly string[]): number {
  if (typeof vscodeApi === 'number' && Number.isInteger(vscodeApi) && vscodeApi >= 0) return vscodeApi;
  let level = 0;
  for (const l of API_LEVELS) {
    if (!capabilities.includes(l.capability)) break;
    level = l.level;
  }
  return level;
}

/** A cached `releases/latest` answer is reused for this long. */
export const RELEASE_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------------------------
// Probe classification (FR-1 / FR-2)
// ---------------------------------------------------------------------------------------------

/** One HTTP answer as the host saw it; `null` in its place means nothing answered (refused, timed out). */
export interface HttpAnswer {
  status: number;
  body: string;
}

export interface ProbeInput {
  /** `GET <url>/api/v1/auth/config`. */
  authConfig: HttpAnswer | null;
  /** `GET <url>/health/version`. */
  version: HttpAnswer | null;
}

export type ProbeResult =
  | { state: 'not-found' }
  | { state: 'foreign' }
  | {
      state: 'found';
      authMode: string;
      /** `true` only for `AUTH_MODE=none`, the one mode the extension works with. */
      supported: boolean;
      version: string | null;
      capabilities: string[];
      embed: boolean;
      /** The server's VS Code API version ({@link serverApiVersion}). */
      apiVersion: number;
    };

function isOk(answer: HttpAnswer): boolean {
  return answer.status >= 200 && answer.status <= 299;
}

function parseObject(body: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * Nothing answers `auth/config` → not found. An answer that is not a 2xx JSON object with a
 * non-empty string `mode` → the port is used by something else. Otherwise a Log Hub; its version
 * and capabilities come from `/health/version` when that answers with a 2xx JSON object.
 */
export function classifyProbe(input: ProbeInput): ProbeResult {
  if (input.authConfig === null) return { state: 'not-found' };
  const config = isOk(input.authConfig) ? parseObject(input.authConfig.body) : null;
  const authMode = config ? nonEmptyString(config.mode) : null;
  if (authMode === null) return { state: 'foreign' };

  const info = input.version && isOk(input.version) ? parseObject(input.version.body) : null;
  const version = info ? nonEmptyString(info.version) : null;
  const rawCaps = info ? info.capabilities : undefined;
  const capabilities = Array.isArray(rawCaps)
    ? rawCaps.filter((c): c is string => typeof c === 'string')
    : [];
  return {
    state: 'found',
    authMode,
    supported: authMode === 'none',
    version,
    capabilities,
    embed: capabilities.includes(EMBED_CAPABILITY),
    apiVersion: serverApiVersion(info ? info.vscodeApi : undefined, capabilities),
  };
}

// ---------------------------------------------------------------------------------------------
// Managed check (FR-5)
// ---------------------------------------------------------------------------------------------

export interface ManagedInput {
  /** The kit's default install folder (`<home>/artisyn-log-hub`). */
  installDir: string;
  /** Whether `<installDir>/docker-compose.yml` exists. */
  composeFileExists: boolean;
  /** Whether the `artisyn-log-hub` container is running. */
  containerRunning: boolean;
  /** Its `com.docker.compose.project.working_dir` label; `null` without a container or label. */
  containerWorkingDir: string | null;
  /** Windows paths compare case-insensitively and with either slash. */
  windows: boolean;
}

function normalizeDir(dir: string, windows: boolean): string {
  let out = dir.trim();
  if (windows) out = out.replace(/\\/g, '/').toLowerCase();
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

/** Managed = the compose file is in the default folder AND the running container was started from it. */
export function isManaged(input: ManagedInput): boolean {
  if (!input.composeFileExists || !input.containerRunning) return false;
  if (input.containerWorkingDir === null || input.containerWorkingDir.trim() === '') return false;
  return (
    normalizeDir(input.containerWorkingDir, input.windows) ===
    normalizeDir(input.installDir, input.windows)
  );
}

// ---------------------------------------------------------------------------------------------
// Server actions (FR-2 / FR-3 / FR-4 / FR-5)
// ---------------------------------------------------------------------------------------------

export type ServerNote = 'docker-required' | 'port-in-use' | 'sign-in' | 'not-managed';

export interface ServerActionsInput {
  probe: 'not-found' | 'foreign' | 'found';
  /** The `auth/config` mode when found, else `null`. */
  authMode: string | null;
  managed: boolean;
  dockerEngine: boolean;
  dockerCompose: boolean;
}

export interface ServerActions {
  install: boolean;
  /** Update may run on this install (whether a newer release exists is `updateAvailability`'s job). */
  update: boolean;
  stop: boolean;
  note: ServerNote | null;
}

/**
 * Install is offered only when nothing answers and Docker with Compose is there; something else
 * on the port blocks it; a found Log Hub in another auth mode gets only the sign-in notice; a
 * found Mode 1 Log Hub can be updated and stopped only when it is managed.
 */
export function serverActions(input: ServerActionsInput): ServerActions {
  const none: ServerActions = { install: false, update: false, stop: false, note: null };
  if (input.probe === 'foreign') return { ...none, note: 'port-in-use' };
  if (input.probe === 'not-found') {
    return input.dockerEngine && input.dockerCompose
      ? { ...none, install: true }
      : { ...none, note: 'docker-required' };
  }
  if (input.authMode !== 'none') return { ...none, note: 'sign-in' };
  if (!input.managed) return { ...none, note: 'not-managed' };
  return { ...none, update: true, stop: true };
}

// ---------------------------------------------------------------------------------------------
// Try update of a Log Hub the extension did not install (FR-5a)
// ---------------------------------------------------------------------------------------------

/** The image repository of the Log Hub app (the kit's `ghcr.io/dataart/artisyn-log-hub`, any registry). */
const APP_IMAGE_NAME = 'artisyn-log-hub';

/** The container that publishes the detected port, as `docker inspect` reports it. */
export interface PortContainer {
  /** `.Config.Image`, e.g. `ghcr.io/dataart/artisyn-log-hub:1.6.10`. */
  image: string;
  /** Compose labels; `null` when the container was not started by Compose. */
  project: string | null;
  workingDir: string | null;
  /** `com.docker.compose.project.config_files`, split on commas. */
  configFiles: string[];
  service: string | null;
}

export interface TryUpdateInput {
  /** `null` when no container publishes the port (a dev server, a non-Docker install). */
  container: PortContainer | null;
  /** The text of each of `container.configFiles`, in that order; `null` for a file that cannot be read. */
  composeTexts: (string | null)[];
  /** Services of the same Compose project (from container labels). */
  projectServices: string[];
}

export type TryUpdateNo = 'not-docker' | 'not-compose' | 'not-log-hub-image' | 'compose-unreadable' | 'image-line';

export type TryUpdatePlan =
  | {
      kind: 'ok';
      project: string;
      service: string;
      workingDir: string;
      configFiles: string[];
      /** The compose file holding the one `image:` line of the app. */
      file: string;
      /** The image repository without tag or digest. */
      imageRepo: string;
      /** A `db` service in the same project: Safe update (pg_dump) is offered. */
      safeUpdate: boolean;
    }
  | { kind: 'no'; reason: TryUpdateNo };

/** `ghcr.io/x/artisyn-log-hub:1.2.3@sha256:…` → `ghcr.io/x/artisyn-log-hub`. */
export function imageRepoOf(image: string): string {
  let ref = image.trim();
  const at = ref.indexOf('@');
  if (at >= 0) ref = ref.slice(0, at);
  const slash = ref.lastIndexOf('/');
  const colon = ref.lastIndexOf(':');
  return colon > slash ? ref.slice(0, colon) : ref;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `image: <repo>[:tag][@digest]`, optionally quoted, optionally with a trailing comment. */
function imageLineRe(repo: string): RegExp {
  return new RegExp(`^(\\s*image:\\s*)(["']?)${escapeRegExp(repo)}(?::[^\\s"'@#]+)?(?:@sha256:[0-9a-f]+)?\\2(\\s*(?:#.*)?)$`);
}

function imageLineCount(text: string, repo: string): number {
  const re = imageLineRe(repo);
  return text.split(/\r?\n/).filter((line) => re.test(line)).length;
}

/**
 * A Log Hub the extension did not install can be tried for an update only when the container on
 * its port was started by Compose from a Log Hub app image, and exactly one `image:` line across
 * the project's compose files names that image literally (no variable, no build).
 */
export function tryUpdatePlan(input: TryUpdateInput): TryUpdatePlan {
  const c = input.container;
  if (c === null) return { kind: 'no', reason: 'not-docker' };
  if (c.project === null || c.workingDir === null || c.service === null || c.configFiles.length === 0) {
    return { kind: 'no', reason: 'not-compose' };
  }
  const imageRepo = imageRepoOf(c.image);
  const name = imageRepo.slice(imageRepo.lastIndexOf('/') + 1);
  if (name !== APP_IMAGE_NAME) return { kind: 'no', reason: 'not-log-hub-image' };
  if (input.composeTexts.length !== c.configFiles.length || input.composeTexts.some((t) => t === null)) {
    return { kind: 'no', reason: 'compose-unreadable' };
  }
  const counts = input.composeTexts.map((t) => imageLineCount(t ?? '', imageRepo));
  const total = counts.reduce((a, b) => a + b, 0);
  if (total !== 1) return { kind: 'no', reason: 'image-line' };
  return {
    kind: 'ok',
    project: c.project,
    service: c.service,
    workingDir: c.workingDir,
    configFiles: c.configFiles,
    file: c.configFiles[counts.indexOf(1)],
    imageRepo,
    safeUpdate: input.projectServices.includes('db'),
  };
}

/**
 * The compose text with its one app `image:` line set to `<repo>:<tag>` (indent, quotes, trailing
 * comment and line endings kept); `null` unless exactly one line names the image.
 */
export function retagImage(text: string, imageRepo: string, tag: string): string | null {
  const re = imageLineRe(imageRepo);
  const lines = text.split('\n');
  const hits = lines.map((l, i) => (re.test(l.replace(/\r$/, '')) ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) return null;
  const i = hits[0];
  const cr = lines[i].endsWith('\r') ? '\r' : '';
  lines[i] = lines[i].replace(/\r$/, '').replace(re, (_m, head: string, quote: string, tail: string) => `${head}${quote}${imageRepo}:${tag}${quote}${tail}`) + cr;
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Update eligibility (FR-6)
// ---------------------------------------------------------------------------------------------

const STRICT_SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function semverParts(version: string): number[] | null {
  const m = STRICT_SEMVER.exec(version);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** -1 / 0 / 1 for two strict `x.y.z` versions; `null` when either is not one. */
export function compareStrictSemver(a: string, b: string): number | null {
  const pa = semverParts(a);
  const pb = semverParts(b);
  if (pa === null || pb === null) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export interface UpdateInput {
  /** `/health/version` → `version` of the running server, or `null`. */
  running: string | null;
  /** `releases/latest` → `tag_name` (e.g. `v5.6.0`), or `null` when unknown. */
  latestTag: string | null;
}

export interface UpdateAvailability {
  available: boolean;
  /** The latest release as `x.y.z`, or `null` when unknown or not a strict release tag. */
  latestVersion: string | null;
}

/**
 * The latest tag counts only as `v?x.y.z`. An update is available only when the running version
 * is itself a strict `x.y.z` (never `dev` / `local*`) and lower than the latest.
 */
export function updateAvailability(input: UpdateInput): UpdateAvailability {
  const tag = input.latestTag === null ? null : input.latestTag.trim().replace(/^v/, '');
  const latestVersion = tag !== null && STRICT_SEMVER.test(tag) ? tag : null;
  if (latestVersion === null || input.running === null) return { available: false, latestVersion };
  const cmp = compareStrictSemver(input.running.trim(), latestVersion);
  return { available: cmp === -1, latestVersion };
}

// ---------------------------------------------------------------------------------------------
// Release cache freshness
// ---------------------------------------------------------------------------------------------

export interface ReleaseCache {
  tag: string | null;
  /** ISO 8601 time of the check. */
  checkedAt: string;
}

/** Fresh while `0 <= now - checkedAt < 24 h`; no cache, an unparseable time or a future time is stale. */
export function isReleaseCacheFresh(cache: ReleaseCache | null, now: string): boolean {
  if (cache === null) return false;
  const checked = Date.parse(cache.checkedAt);
  const current = Date.parse(now);
  if (Number.isNaN(checked) || Number.isNaN(current)) return false;
  const age = current - checked;
  return age >= 0 && age < RELEASE_CACHE_MAX_AGE_MS;
}

// ---------------------------------------------------------------------------------------------
// Free-space verdict (FR-6a)
// ---------------------------------------------------------------------------------------------

export interface FreeSpaceInput {
  dbBytes: number;
  imageBytes: number;
  freeBytes: number;
}

export interface FreeSpaceVerdict {
  fits: boolean;
  neededBytes: number;
  shortfallBytes: number;
}

/** Needed = DB size + new image size (estimated as the current one); it fits when needed <= free. */
export function freeSpaceVerdict(input: FreeSpaceInput): FreeSpaceVerdict {
  const neededBytes = input.dbBytes + input.imageBytes;
  const shortfallBytes = Math.max(0, neededBytes - input.freeBytes);
  return { fits: shortfallBytes === 0, neededBytes, shortfallBytes };
}

// ---------------------------------------------------------------------------------------------
// Folder connection state (FR-8 / FR-9 / FR-6c)
// ---------------------------------------------------------------------------------------------

export type FolderState = 'connected' | 'older-hook' | 'other-server' | 'not-connected';

export interface FolderInput {
  /** Parsed `.artisyn/config/log-hub.local.json`, or `null` when absent / unreadable. */
  localConfig: unknown;
  /** Parsed `.artisyn/config/log-hub.json`, or `null` when absent / unreadable. */
  sharedConfig: unknown;
  /** The extension's Log Hub URL. */
  url: string;
  /** `version` of the installed `log-hub-hooks` plugin, or `null`. */
  installedHookVersion: string | null;
  /** `version` from the server's `/static/installer-version.json`, or `null`. */
  serverHookVersion: string | null;
}

export interface FolderConnection {
  state: FolderState;
  /** The folder's effective `serverUrl`, or `null` when it has none. */
  serverUrl: string | null;
}

function configServerUrl(config: unknown): string | null {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return null;
  const value: unknown = Object.fromEntries(Object.entries(config)).serverUrl;
  return nonEmptyString(value);
}

function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * The effective `serverUrl` is the local file's when it has one, else the shared file's (the
 * hook's own merge: the local file wins). It equals the extension's URL, trailing slashes
 * ignored → connected, or older hook when both hook versions are strict `x.y.z` and the installed
 * one is lower. Another URL → other server. No URL → not connected.
 */
export function folderConnection(input: FolderInput): FolderConnection {
  const serverUrl = configServerUrl(input.localConfig) ?? configServerUrl(input.sharedConfig);
  if (serverUrl === null) return { state: 'not-connected', serverUrl: null };
  if (stripTrailingSlashes(serverUrl) !== stripTrailingSlashes(input.url)) {
    return { state: 'other-server', serverUrl };
  }
  const older =
    input.installedHookVersion !== null &&
    input.serverHookVersion !== null &&
    compareStrictSemver(input.installedHookVersion.trim(), input.serverHookVersion.trim()) === -1;
  return { state: older ? 'older-hook' : 'connected', serverUrl };
}

// ---------------------------------------------------------------------------------------------
// "View Claude Sessions" target (FR-11)
// ---------------------------------------------------------------------------------------------

export interface SessionsTargetInput {
  /** `repoId` of the node last reported by the Live frame's `selection` message. */
  selectedRepoId: number | null;
  /** Whether the current workspace folder is connected to this Log Hub. */
  folderConnected: boolean;
  /** The lookup route's `repoId` for the current folder; `null` when unknown or on a 404. */
  folderRepoId: number | null;
}

function isRepoId(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value > 0;
}

// ---------------------------------------------------------------------------------------------
// The native Live tree: this window's repositories only (FR-11)
// ---------------------------------------------------------------------------------------------

/** The fields of a `GET /api/v1/otel/live` node the tree needs. */
export interface LiveTreeNode {
  key: string;
  type: string;
  parentKey: string | null;
  repoId: number | null;
}

export interface WindowLiveTree {
  /** Top-level keys: the repository nodes of this window's repositories, in the server's order. */
  roots: string[];
  /** Children keys per key, in the server's order. */
  children: Record<string, string[]>;
}

/**
 * The server lists the whole tree (home → teams → repositories → sessions → agents) in display
 * order. The window's tree keeps only the repository nodes whose `repoId` is one of `repoIds` (the
 * window's connected folders) and everything below them; the home and team levels go, so the
 * repositories are the roots. A repository that is under two teams appears once (first wins).
 */
export function windowLiveTree(nodes: LiveTreeNode[], repoIds: number[]): WindowLiveTree {
  const wanted = new Set(repoIds.filter(isRepoId));
  const byParent = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.parentKey === null) continue;
    const list = byParent.get(n.parentKey) ?? [];
    list.push(n.key);
    byParent.set(n.parentKey, list);
  }
  const roots: string[] = [];
  const seenRepos = new Set<number>();
  const children: Record<string, string[]> = {};
  const walk = (key: string): void => {
    const kids = byParent.get(key) ?? [];
    children[key] = kids;
    for (const k of kids) walk(k);
  };
  for (const n of nodes) {
    if (n.type !== 'repo' || n.repoId === null || !wanted.has(n.repoId) || seenRepos.has(n.repoId)) continue;
    seenRepos.add(n.repoId);
    roots.push(n.key);
    walk(n.key);
  }
  return { roots, children };
}

/** Selected node's repository, else the connected folder's repository, else `/main`. */
export function viewSessionsTarget(input: SessionsTargetInput): string {
  if (isRepoId(input.selectedRepoId)) return `/repos/${input.selectedRepoId}`;
  if (input.folderConnected && isRepoId(input.folderRepoId)) return `/repos/${input.folderRepoId}`;
  return '/main';
}

// ---------------------------------------------------------------------------------------------
// FR-0 email
// ---------------------------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(value: string | null): boolean {
  return value !== null && EMAIL_RE.test(value.trim());
}

export interface EmailPrefillInput {
  /** The email already stored in `globalState`. */
  stored: string | null;
  /** The label of a silent Microsoft account session (it may not be an email). */
  accountLabel: string | null;
  /** `git config user.email`. */
  gitEmail: string | null;
}

/** The stored email, else the Microsoft account label when it is an email, else the git email, else ''. */
export function emailPrefill(input: EmailPrefillInput): string {
  for (const candidate of [input.stored, input.accountLabel, input.gitEmail]) {
    if (candidate !== null && isEmail(candidate)) return candidate.trim();
  }
  return '';
}

// ---------------------------------------------------------------------------------------------
// The Log Hubs a window can work with: the known list and the active one
// ---------------------------------------------------------------------------------------------

/** `http(s)://host[:port]` of a URL (no path, no trailing slash); `null` when it is not one. */
export function serverOrigin(url: string): string | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? `${u.protocol}//${u.host}` : null;
  } catch {
    return null;
  }
}

/** Where a window's active Log Hub comes from. */
export type ActiveSource = 'pinned' | 'project' | 'settings';

export interface ActiveServerInput {
  /** The Log Hub this workspace was switched to by hand, or `null`. */
  pinned: string | null;
  /** The effective `serverUrl` of each open folder's hook, in folder order (`null`: none). */
  projectServers: (string | null)[];
  /** The `logHub.url` setting (or its default). */
  settings: string;
}

/**
 * A window's active Log Hub: the one switched to by hand in this workspace, else the one the first
 * open folder's hook uploads to (opening a repository picks its own Log Hub), else the setting.
 * Each is taken as its origin; a value that is not an http(s) URL is skipped.
 */
export function activeServer(input: ActiveServerInput): { url: string; source: ActiveSource } {
  const pinned = input.pinned === null ? null : serverOrigin(input.pinned);
  if (pinned !== null) return { url: pinned, source: 'pinned' };
  for (const u of input.projectServers) {
    const project = u === null ? null : serverOrigin(u);
    if (project !== null) return { url: project, source: 'project' };
  }
  return { url: serverOrigin(input.settings) ?? stripTrailingSlashes(input.settings), source: 'settings' };
}

/** The Servers list: the local Log Hub first, then the added ones, then the active one; origins, each once. */
export function knownServers(local: string, added: string[], active: string): string[] {
  const list = [local, ...added, active].map((u) => serverOrigin(u)).filter((u): u is string => u !== null);
  return [...new Set(list)];
}
