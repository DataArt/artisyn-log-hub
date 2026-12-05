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
  isLoopbackHost,
  classifyServerUrl,
  isUncPath,
  checkTelemetryDir,
  MODEL_NAME_RE,
  isValidModelName,
  readMcpApprovals,
  isProjectMcpServerApproved,
};
