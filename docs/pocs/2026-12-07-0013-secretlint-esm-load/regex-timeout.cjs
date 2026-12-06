// Question 2: can a catastrophic user regex (team secret pattern) be cut off at a time limit
// in-process, with node:vm `timeout`, without a worker or a native RE2 binary?
'use strict';
const vm = require('node:vm');

function runWithLimit(source, flags, text, ms) {
  const ctx = vm.createContext({ source, flags, text, out: null });
  const t0 = process.hrtime.bigint();
  try {
    vm.runInContext(
      'const re = new RegExp(source, flags); const r = []; let m; while ((m = re.exec(text)) !== null) { r.push([m.index, m[0].length]); if (m[0].length === 0) re.lastIndex++; } out = r;',
      ctx,
      { timeout: ms },
    );
    return { ok: true, hits: ctx.out.length, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
  } catch (e) {
    return { ok: false, error: e.code || e.message, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
  }
}

const big = 'x'.repeat(2_000_000) + ' acme_' + 'k'.repeat(32) + ' ';
const evil = 'a'.repeat(40) + '!';

const cases = [
  ['benign team pattern on 2 MB', 'acme_[a-z]{32}', 'g', big, 50],
  ['catastrophic (a+)+$ on 41 chars', '(a+)+$', 'g', evil, 50],
  ['catastrophic (a|aa)*b on 41 chars', '(a|aa)*b', 'g', evil, 50],
];
for (const [name, src, flags, text, ms] of cases) {
  console.log(name.padEnd(36), JSON.stringify(runWithLimit(src, flags, text, ms)));
}

// Overhead of a fresh context per call (one per transcript per pattern).
const N = 200;
const t0 = process.hrtime.bigint();
for (let i = 0; i < N; i++) runWithLimit('acme_[a-z]{32}', 'g', 'short text acme_' + 'k'.repeat(32), 50);
console.log('context+run overhead per call ms', (Number(process.hrtime.bigint() - t0) / 1e6 / N).toFixed(3));
