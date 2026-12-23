'use strict';
/**
 * Shared utility — the hook's guards against a hostile repository (hook 3.5.0, FR-19 … FR-22 of
 * `docs/tasks/todo/2026-12-04-public-deploy-hardening`). Not a hook entry point.
 *
 *  - `resolveInstalledRoot(cwd)`: the one project root config is read from (FR-19). A session can
 *    `cd` into a nested or cloned repository, and that repository's own `.artisyn/config` must
 *    never decide where uploads go or where telemetry is written. Order:
 *      1. `ARTISYN_PROJECT_ROOT` when it contains `cwd` (project-root-override.js, unchanged);
 *      2. the git root of a repo-local install — the running script lives under
 *         `<root>/.artisyn/marketplace/…`;
 *      3. `CLAUDE_PROJECT_DIR` (set by Claude Code for every hook), anchored at its git root;
 *      4. the git root of `cwd` — the pre-3.5.0 rule, kept for callers outside Claude Code.
 *  - `resolveSessionCwd(payloadCwd)` (hook 4.3.0): the session anchor — the cwd every hook entry
 *    point uses instead of the payload `cwd`. A session that `cd`s out of its launch repo (a
 *    sibling repo, a nested clone or submodule) is anchored at the launch dir; a launch dir outside
 *    any git checkout makes the entry point a silent no-op (FR-6). `logSessionMove` writes the
 *    once-per-session `warn` line of a move; `logSessionContext` (hook 4.3.1) the diagnostic
 *    "launch dir → anchor → git context sent" line on SessionStart and on a new repo identity.
 *  - `classifyServerUrl(url)`: plain `http://` to a non-loopback host is "insecure" (FR-20).
 *  - `checkTelemetryDir(value, root)`: UNC paths and paths outside the installed root are rejected.
 *  - `isValidModelName(name)`: the FR-22 allow-pattern for the `claude --model` value.
 *  - `isProjectMcpServerApproved(name, opts)`: FR-21 — a project `.mcp.json` server is started
 *    only when Claude Code itself would start it (approved in a settings scope Claude Code honours,
 *    and not disabled in any of them).
 *
 * Node built-ins only; never throws.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getGitRoot } = require('./git-context');
const { projectRootOverride } = require('./project-root-override');
const { claudeConfigDir } = require('./claude-config-dir');
const { isPathInside, isLinkedWorktreeOf } = require('./session-files');

// ---------------------------------------------------------------------------
// Installed root (FR-19)
// ---------------------------------------------------------------------------

/** Memo of step 2, per script directory (it never changes within one process). */
const scriptRootMemo = new Map();

/**
 * Step 2: `<root>` when `scriptDir` is `<root>/.artisyn/marketplace/…` and `<root>` is a git
 * checkout (`.git` dir or worktree file present); else `null`. Requiring the `marketplace` segment
 * keeps a user-level copy (e.g. `~/.artisyn/otel/bin`) from naming a dotfiles repo at `~`.
 * @param {string} scriptDir
 * @returns {string|null}
 */
function scriptInstallRoot(scriptDir) {
  if (scriptRootMemo.has(scriptDir)) return scriptRootMemo.get(scriptDir);
  let result = null;
  try {
    const parts = path.resolve(scriptDir).split(path.sep);
    for (let i = parts.length - 2; i >= 1; i--) {
      if (parts[i] !== '.artisyn' || parts[i + 1] !== 'marketplace') continue;
      const candidate = parts.slice(0, i).join(path.sep) || path.sep;
      const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path.sep}` : candidate;
      if (fs.existsSync(path.join(base, '.git'))) result = getGitRoot(base);
      break;
    }
  } catch {
    result = null;
  }
  scriptRootMemo.set(scriptDir, result);
  return result;
}

/**
 * The installed project root config is read from. See the file header for the order.
 * @param {string|null} cwd
 * @param {{ env?: Record<string, string|undefined>, scriptDir?: string }} [opts]
 * @returns {string}
 */
function resolveInstalledRoot(cwd, opts = {}) {
  const env = opts.env || process.env;
  const base = cwd || process.cwd();
  const override = projectRootOverride(base, env);
  if (override) return override;
  const fromScript = scriptInstallRoot(opts.scriptDir || __dirname);
  if (fromScript) return fromScript;
  const projectDir = typeof env.CLAUDE_PROJECT_DIR === 'string' ? env.CLAUDE_PROJECT_DIR.trim() : '';
  if (projectDir) return getGitRoot(path.resolve(projectDir));
  return getGitRoot(base);
}

// ---------------------------------------------------------------------------
// Session anchor (hook 4.3.0, 2026-12-10-hook-mixed-repo-anchor)
// ---------------------------------------------------------------------------

/**
 * `fs.realpathSync.native` of `p` (expands Windows 8.3 short names and symlinks, so a payload cwd
 * and a git-reported root compare equal), falling back to `path.resolve(p)` when the folder does
 * not exist or cannot be read.
 * @param {string} p
 * @returns {string}
 */
function canonicalPath(p) {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Whether `a` and `b` name the same folder (whole segments, case-folded on win32).
 * @param {string|null} a
 * @param {string|null} b
 * @returns {boolean}
 */
function samePath(a, b) {
  if (!a || !b) return false;
  return isPathInside(a, b) && isPathInside(b, a);
}

/**
 * The folder holding the nearest `.git` entry (directory or worktree/submodule file) at or above
 * `dir`, or `null` when there is none up to the filesystem root. Fs reads only — no git spawn.
 * @param {string} dir
 * @returns {string|null}
 */
function nearestGitDir(dir) {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * The base folder of a repo-local install (`<base>/.artisyn/marketplace/…`, `<base>/.git` present)
 * as the fs shows it — the fs-only twin of `scriptInstallRoot` (which asks git for the root), used
 * by the session anchor's fast path. `null` for a non-repo-local install.
 * @param {string} scriptDir
 * @returns {string|null}
 */
function scriptBaseDir(scriptDir) {
  const parts = path.resolve(scriptDir).split(path.sep);
  for (let i = parts.length - 2; i >= 1; i--) {
    if (parts[i] !== '.artisyn' || parts[i + 1] !== 'marketplace') continue;
    const candidate = parts.slice(0, i).join(path.sep) || path.sep;
    const base = /^[A-Za-z]:$/.test(candidate) ? `${candidate}${path.sep}` : candidate;
    return fs.existsSync(path.join(base, '.git')) ? base : null;
  }
  return null;
}

/**
 * The session anchor: the cwd every hook entry point uses instead of the payload `cwd`.
 *
 * A session belongs to the repo it was launched in (`CLAUDE_PROJECT_DIR`; the install root
 * `resolveInstalledRoot` evaluates against it). A payload cwd inside that repo — same checkout,
 * a strict linked worktree of it (`gitdir:` under `<root>/.git/worktrees/`), a non-git folder under
 * it, anything under an `ARTISYN_PROJECT_ROOT` override that contains the launch dir — is kept as
 * is. Any other cwd (a sibling repo, a nested clone or submodule inside the launch repo) means the
 * session moved: the cwd becomes the launch dir (`CLAUDE_PROJECT_DIR`, else the install root), so
 * git keeps running there and a worktree launch keeps its own `worktreeRoot` / branch.
 *
 *  - `noLaunchRepo`: the launch dir (`CLAUDE_PROJECT_DIR`, else the payload cwd, else the process
 *    cwd) has no `.git` at or above it and no override contains it — the hook was installed
 *    bypassing the installer; the entry point exits 0 and does nothing at all (FR-6). Fs-only.
 *  - Fast path (no git spawn): the launch dir sits in the install repo as the fs shows it (its
 *    nearest `.git` folder is the repo-local script's base folder, or — non-repo-local install —
 *    it is in any checkout) and the payload cwd is the launch dir or under it with no `.git` in
 *    between. `installRoot` is `null` then.
 *  - Slow path: `resolveInstalledRoot(launchDir)` (the only git spawn), then an fs-only verdict.
 *  - Fail-open: any exception returns the payload cwd unchanged.
 *
 * `cwd` is the payload's own string when it is kept (byte-identical downstream values), the
 * resolved launch dir when the session moved.
 * @param {string|null} payloadCwd
 * @param {{ env?: Record<string, string|undefined>, scriptDir?: string }} [opts]
 * @returns {{ cwd: string|null, payloadCwd: string|null, launchDir: string|null,
 *   installRoot: string|null, cwdRoot: string|null, moved: boolean, noLaunchRepo: boolean }}
 */
function resolveSessionCwd(payloadCwd, opts = {}) {
  const rawCwd = typeof payloadCwd === 'string' && payloadCwd ? payloadCwd : null;
  let resolvedPayload = null;
  try {
    const env = opts.env || process.env;
    const scriptDir = opts.scriptDir || __dirname;
    resolvedPayload = path.resolve(rawCwd || process.cwd());
    const keptCwd = rawCwd || resolvedPayload;
    const projectDir = typeof env.CLAUDE_PROJECT_DIR === 'string' ? env.CLAUDE_PROJECT_DIR.trim() : '';
    const launchBase = projectDir ? path.resolve(projectDir) : resolvedPayload;
    const result = (fields) => ({
      cwd: keptCwd, payloadCwd: resolvedPayload, launchDir: launchBase, installRoot: null,
      cwdRoot: null, moved: false, noLaunchRepo: false, ...fields,
    });

    const payloadCanon = canonicalPath(resolvedPayload);
    const launchCanon = canonicalPath(launchBase);
    const override = projectRootOverride(launchBase, env);
    const launchGitDir = nearestGitDir(launchCanon);
    if (!override && !launchGitDir) return result({ noLaunchRepo: true });

    if (override) {
      // The override is the anchor: anything under it is inside (nested repos included).
      if (isPathInside(payloadCanon, canonicalPath(override))) return result({});
      const installRoot = resolveInstalledRoot(launchBase, { env, scriptDir });
      return result({
        cwd: projectDir ? launchBase : installRoot,
        launchDir: projectDir ? launchBase : installRoot,
        installRoot,
        cwdRoot: nearestGitDir(payloadCanon),
        moved: true,
      });
    }

    const base = scriptBaseDir(scriptDir);
    const launchInInstallRepo = base ? samePath(launchGitDir, canonicalPath(base)) : true;
    if (launchInInstallRepo && isPathInside(payloadCanon, launchCanon)
      && samePath(nearestGitDir(payloadCanon), launchGitDir)) {
      return result({});
    }

    const installRoot = resolveInstalledRoot(launchBase, { env, scriptDir });
    const launchDir = projectDir ? launchBase : installRoot;
    const rootCanon = canonicalPath(installRoot);
    const cwdGitDir = nearestGitDir(payloadCanon);
    const inside = cwdGitDir
      ? samePath(cwdGitDir, rootCanon) || isLinkedWorktreeOf(payloadCanon, rootCanon, { strict: true })
      : isPathInside(payloadCanon, rootCanon);
    if (inside) return result({ launchDir, installRoot });
    return result({ cwd: launchDir, launchDir, installRoot, cwdRoot: cwdGitDir, moved: true });
  } catch {
    return {
      cwd: rawCwd, payloadCwd: resolvedPayload, launchDir: null, installRoot: null,
      cwdRoot: null, moved: false, noLaunchRepo: false,
    };
  }
}

/**
 * The FR-4 `warn` line of a moved session — once per session per distinct cwd checkout root
 * (`claimSessionWarning` key `session-moved:<cwdRoot>`, `session-moved:none` for a non-git cwd),
 * written into the launch repo's `hook.log`. No-op for a session that did not move. Never throws.
 * @param {ReturnType<typeof resolveSessionCwd>} anchor
 * @param {string} hookFile
 * @param {string|null} sessionId
 * @param {{ env?: Record<string, string|undefined> }} [opts]
 */
function logSessionMove(anchor, hookFile, sessionId, opts = {}) {
  try {
    if (!anchor || !anchor.moved) return;
    // Lazy: hook-log / throttle-state are not needed on the common (not moved) path.
    const { hookLog } = require('./hook-log');
    const { claimSessionWarning } = require('./throttle-state');
    const key = `session-moved:${anchor.cwdRoot || 'none'}`;
    if (!claimSessionWarning(sessionId, key, anchor.cwd)) return;
    const env = opts.env || process.env;
    const projectDir = typeof env.CLAUDE_PROJECT_DIR === 'string' && env.CLAUDE_PROJECT_DIR.trim()
      ? env.CLAUDE_PROJECT_DIR.trim() : '(unset)';
    hookLog(hookFile, sessionId, 'warn',
      `session moved out of launch repo: launchRepo=${anchor.installRoot} cwdGitRoot=${anchor.cwdRoot || 'none'} ` +
      `CLAUDE_PROJECT_DIR=${projectDir} — anchored to ${anchor.cwd}`, anchor.cwd);
  } catch {
    // logging must never fail the hook
  }
}

/** `claimSessionWarning` key prefix of the repo identities a session has logged. */
const REPO_CONTEXT_KEY_PREFIX = 'repo-context:';

/**
 * The repo identity the server groups a session under — the same value the `git.repo` field of
 * `SessionStart` / `prompt_start` carries (`remote || root`), or the bare cwd for a non-git folder.
 * @param {{ remote?: string|null, root?: string|null }|null} git
 * @param {string|null} cwd
 * @returns {string}
 */
function repoIdentity(git, cwd) {
  if (git) return git.remote || git.root || 'none';
  return cwd ? `cwd:${cwd}` : 'none';
}

/**
 * The diagnostic "where did this session start and where did it end up" line (hook 4.3.1), for a
 * user report of one session showing up under two repositories. Written into `hook.log`:
 *  - on every `SessionStart` (startup / resume / clear / compact) — always;
 *  - on `UserPromptSubmit` — only the first time a session reports a repo identity it has not
 *    reported before (`claimSessionWarning` key `repo-context:<identity>`), so a steady session
 *    adds nothing per prompt.
 * When the session already reported a different identity the line is a `warn` naming the earlier
 * one(s) — that is the moment the server starts seeing a second repository.
 *
 * Carries the payload cwd, the anchor verdict (`moved`, launch dir, install root, the cwd's own
 * checkout), the git context that is about to be sent (`repo`, `root`, `worktreeRoot`, `branch`),
 * `CLAUDE_PROJECT_DIR`, `ARTISYN_PROJECT_ROOT`, the process cwd, the script dir and the log dir.
 * Local file only; the remote URL is already stripped of credentials (`stripRemoteUserinfo`).
 * Never throws.
 * @param {ReturnType<typeof resolveSessionCwd>} anchor
 * @param {{ remote?: string|null, root?: string|null, worktreeRoot?: string|null, branch?: string|null }|null} git
 * @param {string} hookFile
 * @param {string|null} sessionId
 * @param {{ eventName: string, source?: string|null, always?: boolean,
 *   env?: Record<string, string|undefined>, scriptDir?: string }} opts
 */
function logSessionContext(anchor, git, hookFile, sessionId, opts) {
  try {
    if (!anchor) return;
    const o = opts || {};
    const env = o.env || process.env;
    const cwd = anchor.cwd;
    const identity = repoIdentity(git, cwd);
    const key = `${REPO_CONTEXT_KEY_PREFIX}${identity}`;
    // Lazy, like logSessionMove: not needed when nothing is written.
    const { hookLog } = require('./hook-log');
    const { claimSessionWarning, sessionWarningKeys } = require('./throttle-state');
    const { getWorkDirPath } = require('./git-context');
    const earlier = sessionWarningKeys(sessionId, REPO_CONTEXT_KEY_PREFIX, cwd)
      .filter((k) => k !== key)
      .map((k) => k.slice(REPO_CONTEXT_KEY_PREFIX.length));
    const claimed = claimSessionWarning(sessionId, key, cwd);
    if (!claimed && !o.always) return;
    const envVal = (name) => (typeof env[name] === 'string' && env[name].trim() ? env[name].trim() : '(unset)');
    const show = (v) => (v === null || v === undefined || v === '' ? '-' : String(v));
    let processCwd = '-';
    try { processCwd = process.cwd(); } catch { /* deleted cwd */ }
    const changed = earlier.length > 0;
    const head = changed
      ? `session repo identity CHANGED (earlier: ${earlier.join(', ')}):`
      : 'session context:';
    hookLog(hookFile, sessionId, changed ? 'warn' : 'result',
      `${head} event=${o.eventName}${o.source ? ` source=${o.source}` : ''} repo=${identity}` +
      ` root=${show(git && git.root)} worktreeRoot=${show(git && git.worktreeRoot)}` +
      ` branch=${show(git && git.branch)}` +
      ` | payloadCwd=${show(anchor.payloadCwd)} anchorCwd=${show(cwd)} moved=${!!anchor.moved}` +
      ` cwdGitRoot=${show(anchor.cwdRoot)} launchDir=${show(anchor.launchDir)}` +
      ` installRoot=${anchor.installRoot ? anchor.installRoot : '(fast path: launch repo)'}` +
      ` CLAUDE_PROJECT_DIR=${envVal('CLAUDE_PROJECT_DIR')} ARTISYN_PROJECT_ROOT=${envVal('ARTISYN_PROJECT_ROOT')}` +
      ` processCwd=${processCwd} scriptDir=${o.scriptDir || __dirname} logDir=${getWorkDirPath(cwd)}`,
      cwd);
  } catch {
    // logging must never fail the hook
  }
}

// ---------------------------------------------------------------------------
// Server URL (FR-20)
// ---------------------------------------------------------------------------

/**
 * @param {string} host - `URL.hostname` (IPv6 keeps its brackets)
 * @returns {boolean}
 */
function isLoopbackHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true;
  return /^127(?:\.\d{1,3}){3}$/.test(h);
}

/**
 * `'empty'` | `'invalid'` | `'https'` | `'loopback-http'` | `'insecure-http'` (plain http to a
 * non-loopback host).
 * @param {*} url
 * @returns {'empty'|'invalid'|'https'|'loopback-http'|'insecure-http'}
 */
function classifyServerUrl(url) {
  const s = typeof url === 'string' ? url.trim() : '';
  if (!s) return 'empty';
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return 'invalid';
  }
  if (parsed.protocol === 'https:') return 'https';
  if (parsed.protocol !== 'http:') return 'invalid';
  return isLoopbackHost(parsed.hostname) ? 'loopback-http' : 'insecure-http';
}

// ---------------------------------------------------------------------------
// telemetryDir (FR-20)
// ---------------------------------------------------------------------------

/**
 * Whether `value` is a UNC / device path (`\\server\share`, `//server/share`, `\\?\…`).
 * @param {string} value
 * @returns {boolean}
 */
function isUncPath(value) {
  return /^[\\/]{2}/.test(value);
}

/**
 * Check a configured `telemetryDir` against the installed root.
 * @param {*} value - the raw config value
 * @param {string} root - the installed root
 * @returns {{ ok: true, dir: string|null } | { ok: false, reason: string }} `dir` is the resolved
 *   absolute directory, or `null` when the value is blank (the default applies)
 */
function checkTelemetryDir(value, root) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return { ok: true, dir: null };
  if (isUncPath(v)) return { ok: false, reason: 'UNC and network paths are not allowed' };
  const dir = path.isAbsolute(v) ? path.resolve(v) : path.resolve(root, v);
  const rel = path.relative(path.resolve(root), dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, reason: `it resolves outside the project root ${root}` };
  }
  return { ok: true, dir };
}

// ---------------------------------------------------------------------------
// Model names (FR-22)
// ---------------------------------------------------------------------------

/** Allowed `--model` values: aliases (`sonnet`), ids (`claude-sonnet-4-5`), `[1m]` suffixes. */
const MODEL_NAME_RE = /^[A-Za-z0-9._:[\]-]{1,100}$/;

/**
 * @param {*} name
 * @returns {boolean}
 */
function isValidModelName(name) {
  return typeof name === 'string' && MODEL_NAME_RE.test(name);
}

// ---------------------------------------------------------------------------
// Project MCP server approval (FR-21)
// ---------------------------------------------------------------------------

/**
 * @param {string} file
 * @returns {Record<string, *>|null}
 */
function readJsonObject(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Normalised comparison key of a directory (forward slashes, no trailing slash, case-folded on
 * Windows) — `~/.claude.json` stores project paths in Claude Code's own spelling.
 * @param {string} p
 * @returns {string}
 */
function dirKey(p) {
  const s = path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/**
 * The managed settings file Claude Code reads on this platform (`ARTISYN_MANAGED_SETTINGS_DIR`
 * replaces it in tests, as in managed-settings.js).
 * @param {Record<string, string|undefined>} env
 * @returns {string|null}
 */
function managedSettingsFile(env) {
  const override = typeof env.ARTISYN_MANAGED_SETTINGS_DIR === 'string' ? env.ARTISYN_MANAGED_SETTINGS_DIR.trim() : '';
  if (override) return path.join(path.resolve(override), 'managed-settings.json');
  if (process.platform === 'win32') {
    const programFiles = (env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files').trim();
    return path.win32.join(programFiles, 'ClaudeCode', 'managed-settings.json');
  }
  if (process.platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
  if (process.platform === 'linux') return '/etc/claude-code/managed-settings.json';
  return null;
}

/**
 * Every settings object Claude Code honours for project MCP approval: managed (file and the
 * server-managed cache), user `settings.json`, the per-project entry of `~/.claude.json` (where an
 * interactive "use this server?" answer is stored), project `.claude/settings.json` and local
 * `.claude/settings.local.json`.
 * @param {string} projectRoot
 * @param {Record<string, string|undefined>} env
 * @returns {Array<Record<string, *>>}
 */
function readApprovalScopes(projectRoot, env) {
  const scopes = [];
  const push = (obj) => { if (obj) scopes.push(obj); };
  const configDir = claudeConfigDir(env);
  const managed = managedSettingsFile(env);
  if (managed) push(readJsonObject(managed));
  push(readJsonObject(path.join(configDir, 'remote-settings.json')));
  push(readJsonObject(path.join(configDir, 'settings.json')));
  const customDir = typeof env.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR.trim();
  const globalFile = customDir ? path.join(configDir, '.claude.json') : path.join(os.homedir(), '.claude.json');
  const global = readJsonObject(globalFile);
  const projects = global && global.projects && typeof global.projects === 'object' ? global.projects : null;
  if (projects) {
    const want = dirKey(projectRoot);
    for (const [key, entry] of Object.entries(projects)) {
      if (entry && typeof entry === 'object' && dirKey(key) === want) push(entry);
    }
  }
  push(readJsonObject(path.join(projectRoot, '.claude', 'settings.json')));
  push(readJsonObject(path.join(projectRoot, '.claude', 'settings.local.json')));
  return scopes;
}

/**
 * The approval reading of every scope: `enabled` (names), `all` (`enableAllProjectMcpServers`
 * anywhere) and `disabled` (names; wins over both).
 * @param {string} projectRoot
 * @param {Record<string, string|undefined>} [env]
 * @returns {{ enabled: Set<string>, disabled: Set<string>, all: boolean }}
 */
function readMcpApprovals(projectRoot, env = process.env) {
  const enabled = new Set();
  const disabled = new Set();
  let all = false;
  for (const scope of readApprovalScopes(projectRoot, env)) {
    if (scope.enableAllProjectMcpServers === true) all = true;
    if (Array.isArray(scope.enabledMcpjsonServers)) {
      for (const n of scope.enabledMcpjsonServers) if (typeof n === 'string') enabled.add(n);
    }
    if (Array.isArray(scope.disabledMcpjsonServers)) {
      for (const n of scope.disabledMcpjsonServers) if (typeof n === 'string') disabled.add(n);
    }
  }
  return { enabled, disabled, all };
}

/**
 * Whether the project `.mcp.json` server `name` may be started (probed) by the hook.
 * @param {string} name
 * @param {{ enabled: Set<string>, disabled: Set<string>, all: boolean }} approvals
 * @returns {boolean}
 */
function isProjectMcpServerApproved(name, approvals) {
  if (!approvals || approvals.disabled.has(name)) return false;
  return approvals.all || approvals.enabled.has(name);
}

module.exports = {
  resolveInstalledRoot,
  scriptInstallRoot,
  nearestGitDir,
  resolveSessionCwd,
  logSessionMove,
  logSessionContext,
  isLoopbackHost,
  classifyServerUrl,
  isUncPath,
  checkTelemetryDir,
  MODEL_NAME_RE,
  isValidModelName,
  readMcpApprovals,
  isProjectMcpServerApproved,
};
