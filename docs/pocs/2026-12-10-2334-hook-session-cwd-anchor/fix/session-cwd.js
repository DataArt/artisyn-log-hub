'use strict';
/**
 * PoC of the fix (not production code): ONE session anchor for every hook entry point.
 *
 * The hook entry point replaces the payload `cwd` with `resolveSessionCwd(payloadCwd).cwd` before
 * anything else runs. Every downstream call (`getGitRoot`, `getGitContext`, `getWorkDirPath`,
 * `hookLog`, the OTEL register, the upload job, the transcript slug lookup) then keeps working
 * unchanged, because the value it gets is always inside the install repo.
 *
 *  - The payload cwd is kept when it is inside the install repo (same git root, a linked worktree of
 *    it, or a non-git folder under it) — today's behaviour, byte for byte.
 *  - Otherwise (the session `cd`ed into a sibling repo) the launch directory is used instead:
 *    `CLAUDE_PROJECT_DIR`, else the install root. Git still runs in the launch directory, so a
 *    session launched in a linked worktree keeps that worktree's `worktreeRoot` and branch.
 *  - Everything the session does is uploaded to, and shown under, the launch repo — working in
 *    another repo from it is the user's choice and fully normal. Nothing about the other repo is sent.
 */
const fs = require('fs');
const path = require('path');
const { getGitRoot } = require('./git-context');
const { resolveInstalledRoot } = require('./hook-guards');

/** Case-folded, resolved path for comparisons (Windows paths are case-insensitive). */
function norm(p) {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function isInside(child, root) {
  const c = norm(child);
  const r = norm(root);
  return c === r || c.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

/** Copy of session-files.js `isLinkedWorktreeOf` (not exported there): fs reads only. */
function isLinkedWorktreeOf(dir, gitRoot) {
  let current = path.resolve(dir);
  for (;;) {
    const dotGit = path.join(current, '.git');
    let stat = null;
    try { stat = fs.statSync(dotGit); } catch { /* not here */ }
    if (stat) {
      if (!stat.isFile()) return false;
      const match = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (!match) return false;
      return isInside(path.resolve(current, match[1].trim()), path.join(gitRoot, '.git'));
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** Whether `dir` is inside any git checkout (fs walk up to a `.git` entry; no git spawn). */
function isInGitCheckout(dir) {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/**
 * @param {string|null} payloadCwd
 * @param {{ env?: Record<string, string|undefined>, scriptDir?: string }} [opts]
 * @returns {{ cwd: string, payloadCwd: string, launchDir: string, installRoot: string,
 *   cwdGitRoot: string, moved: boolean }}
 */
function resolveSessionCwd(payloadCwd, opts = {}) {
  const env = opts.env || process.env;
  const cwd = path.resolve(payloadCwd || process.cwd());
  const projectDir = typeof env.CLAUDE_PROJECT_DIR === 'string' ? env.CLAUDE_PROJECT_DIR.trim() : '';
  // The anchor is evaluated against the LAUNCH directory, never the current cwd, so it does not
  // change when the session moves (also with ARTISYN_PROJECT_ROOT set and cwd leaving it).
  const installRoot = resolveInstalledRoot(projectDir || cwd, { env, scriptDir: opts.scriptDir });
  const launchDir = projectDir ? path.resolve(projectDir) : installRoot;
  const cwdGitRoot = getGitRoot(cwd);
  const inside = norm(cwdGitRoot) === norm(installRoot)
    || isLinkedWorktreeOf(cwd, installRoot)
    || (!isInGitCheckout(cwd) && isInside(cwd, installRoot));
  return { cwd: inside ? cwd : launchDir, payloadCwd: cwd, launchDir, installRoot, cwdGitRoot, moved: !inside };
}

module.exports = { resolveSessionCwd };
