// S11: a linked git worktree of a test repo. The hook resolves it to the main checkout, so the
// worktree has no per-machine hook config and no OTEL port of its own. Everything lives under the run-dir.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './proc.mjs';
import { LOG_HUB_LOCAL_CONFIG_REL } from './hooks.mjs';

export const WORKTREE_BRANCH = 'big-test-wt';
export const AI_WORK_DIR_REL = path.join('.artisyn', 'ai_work_dir');
// The hook log that names every session the hook handled in that checkout (PoC 2026-10-23).
export const HOOK_LOG_REL = path.join(AI_WORK_DIR_REL, 'hook.log');

function copyFile(src, dest) {
  if (!fs.existsSync(src)) throw new Error(`worktree: ${src} missing in the main checkout`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/** Recursive copy of `src` into `dest`; entries named in `skip` (at any depth) are left out. */
function copyTree(src, dest, skip) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(s, d, skip);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

/**
 * Creates the linked worktree `runPaths.worktreeDir` of `repo`:
 *   1. `git -C <repoDir> worktree add -q -b big-test-wt <worktreeDir>`;
 *   2. copies `.claude/settings.json` and `.claude/settings.local.json` unchanged, so the OTEL
 *      endpoints stay the main checkout's;
 *   3. copies the `.artisyn/` tree without `ai_work_dir` and `log-hub.local.json`: the hook must
 *      take both from the main checkout.
 * Returns { dir }.
 */
export function prepareWorktree(runPaths, repo = 'ts-webapp') {
  const main = runPaths.repoDir(repo);
  const dir = runPaths.worktreeDir;
  if (fs.existsSync(dir)) throw new Error(`worktree dir already exists: ${dir}`);
  run('git', ['-C', main, 'worktree', 'add', '-q', '-b', WORKTREE_BRANCH, dir], { cwd: runPaths.runDir });

  // The checkout has no `.claude/` when the fixture tracks nothing under it (ts-webapp).
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  for (const name of ['settings.json', 'settings.local.json']) {
    copyFile(path.join(main, '.claude', name), path.join(dir, '.claude', name));
  }
  const artisynSrc = path.join(main, '.artisyn');
  if (!fs.existsSync(artisynSrc)) throw new Error(`worktree: ${artisynSrc} missing in the main checkout`);
  copyTree(artisynSrc, path.join(dir, '.artisyn'), new Set([path.basename(AI_WORK_DIR_REL), path.basename(LOG_HUB_LOCAL_CONFIG_REL)]));
  return { dir };
}

/** True iff `<dir>/.artisyn/ai_work_dir/hook.log` mentions session `sid`. */
export function aiWorkDirHasSession(dir, sid) {
  if (!sid) return false;
  try {
    return fs.readFileSync(path.join(dir, HOOK_LOG_REL), 'utf8').includes(sid);
  } catch {
    return false;
  }
}
