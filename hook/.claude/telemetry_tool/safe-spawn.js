'use strict';
/**
 * Shared utility — start a program with config-derived arguments WITHOUT a shell (hook 3.5.0,
 * FR-21/FR-22). Not a hook entry point.
 *
 * `spawn(…, {shell: true})` joins argv into one command line that `cmd.exe` / `sh` then parses, so
 * an argument taken from a repository file (`.mcp.json` args, a model name) could run anything.
 * Instead:
 *  - POSIX: the program is executed directly; `spawn` looks it up on `PATH`.
 *  - Windows: a bare name is looked up on `PATH` × `PATHEXT` here (Node's non-shell spawn does not
 *    consult `PATHEXT`). A real executable is run directly. A `.cmd`/`.bat` file (npm shims such as
 *    `npx.cmd`, `claude.cmd`) cannot be executed without `cmd.exe`, so it goes through
 *    `cmd.exe /d /s /c ""<file>" "<arg>" …"` with `windowsVerbatimArguments` — the installer's
 *    `resolveClaudeInvocation` pattern. An argument `cmd.exe` would still expand inside quotes
 *    (`"`, `%`, `!`, a line break) makes the invocation refused (`null`) rather than escaped.
 *    `.ps1` and other non-executable extensions are refused too.
 *
 * `minimalEnv()` is the environment for a probe of a third-party program (an MCP server): only what
 * a process needs to start, never the user's tokens or the hook's own variables.
 */
const fs = require('fs');
const path = require('path');

/** Variables a probed program keeps (case-insensitive on Windows). */
const MINIMAL_ENV_KEYS = ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'PATHEXT', 'ComSpec'];

/**
 * @param {Record<string, string|undefined>} [env]
 * @returns {Record<string, string>}
 */
function minimalEnv(env = process.env) {
  const out = {};
  const lower = new Map(Object.keys(env).map((k) => [k.toLowerCase(), k]));
  for (const key of MINIMAL_ENV_KEYS) {
    const actual = lower.get(key.toLowerCase());
    if (actual !== undefined && typeof env[actual] === 'string') out[key] = env[actual];
  }
  return out;
}

/** Characters `cmd.exe` interprets even inside double quotes, plus line breaks and NUL. */
const CMD_UNSAFE_RE = /["%!\r\n\0]/;

/**
 * @param {string} value
 * @returns {string}
 */
function quoteForCmd(value) {
  return `"${value}"`;
}

/**
 * The Windows `PATH` × `PATHEXT` lookup of a bare command name; the command itself when it already
 * has a directory part. `null` when nothing is found.
 * @param {string} command
 * @param {Record<string, string|undefined>} env
 * @returns {string|null}
 */
function resolveWindowsCommand(command, env) {
  const exts = String(env.PATHEXT || env.Pathext || '.COM;.EXE;.BAT;.CMD')
    .split(';').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const hasExt = path.win32.extname(command) !== '';
  const candidatesFor = (base) => (hasExt ? [base] : exts.map((e) => base + e));
  const isFile = (p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (/[\\/]/.test(command) || path.win32.isAbsolute(command)) {
    return candidatesFor(command).find(isFile) || null;
  }
  const dirs = String(env.PATH || env.Path || '').split(';').map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean);
  for (const dir of dirs) {
    const hit = candidatesFor(path.win32.join(dir, command)).find(isFile);
    if (hit) return hit;
  }
  return null;
}

/**
 * How to start `command` with `args` without a shell, or `null` when it cannot be done safely
 * (not found on Windows, a non-executable extension, or an argument unsafe for `cmd.exe`).
 * @param {string} command
 * @param {string[]} args
 * @param {{ env?: Record<string, string|undefined>, platform?: string }} [opts]
 * @returns {{ file: string, args: string[], options: { windowsVerbatimArguments?: boolean } }|null}
 */
function resolveSpawn(command, args, opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  if (typeof command !== 'string' || !command.trim()) return null;
  const argv = (Array.isArray(args) ? args : []).map((a) => String(a));
  if (platform !== 'win32') return { file: command, args: argv, options: {} };

  const resolved = resolveWindowsCommand(command.trim(), env);
  if (!resolved) return null;
  const ext = path.win32.extname(resolved).toLowerCase();
  if (ext === '.exe' || ext === '.com') return { file: resolved, args: argv, options: {} };
  if (ext !== '.cmd' && ext !== '.bat') return null;
  if (CMD_UNSAFE_RE.test(resolved) || argv.some((a) => CMD_UNSAFE_RE.test(a))) return null;
  const commandLine = [quoteForCmd(resolved), ...argv.map(quoteForCmd)].join(' ');
  return {
    file: env.ComSpec || env.COMSPEC || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${commandLine}"`],
    options: { windowsVerbatimArguments: true },
  };
}

module.exports = { MINIMAL_ENV_KEYS, minimalEnv, resolveSpawn, resolveWindowsCommand };
