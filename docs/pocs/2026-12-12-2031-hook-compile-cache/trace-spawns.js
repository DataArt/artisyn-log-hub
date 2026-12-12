'use strict';
/**
 * Preload (`node -r ./trace-spawns.js <hook>`): logs every child_process call the hook makes, with
 * its duration and the calling frames, to stderr. Run with `--enable-source-maps` against
 * hook/build/ (which has the maps) to get source file:line in hook/.claude/telemetry_tool/.
 */
const cp = require('child_process');

const t0 = Date.now();
// POC_MEMO_GIT=1 simulates a per-process memo of `git rev-parse --git-common-dir` per cwd (what a
// memoised resolveRootFromCommonDir in git-context.js would do): a repeat call returns the first
// result without spawning git.
const memo = new Map();
const memoOn = process.env.POC_MEMO_GIT === '1';
for (const name of ['spawnSync', 'execFileSync', 'execSync', 'spawn', 'execFile']) {
  const orig = cp[name];
  cp[name] = function traced(...args) {
    const key = memoOn && name === 'execFileSync' && args[0] === 'git' && String(args[1]) === 'rev-parse,--git-common-dir'
      ? String(args[2] && args[2].cwd) : null;
    if (key !== null && memo.has(key)) return memo.get(key);
    const start = Date.now();
    const result = orig.apply(this, args);
    if (key !== null) memo.set(key, result);
    const frames = new Error().stack.split('\n').slice(2, 6)
      .filter((l) => !l.includes('node:'))
      .map((l) => l.trim().replace(/^.*[\\/]telemetry_tool[\\/]/, '  '))
      .join('\n');
    process.stderr.write(`[spawn] +${start - t0}ms ${name} ${args[0]} ${JSON.stringify(args[1] || '')} took ${Date.now() - start}ms\n${frames}\n`);
    return result;
  };
}
process.on('exit', () => process.stderr.write(`[spawn] exit at +${Date.now() - t0}ms\n`));
