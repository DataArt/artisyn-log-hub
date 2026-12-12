'use strict';
/**
 * PoC startup benchmark (FR-17): wall time of `node <script> --self-check` per variant, measured
 * round-robin (one run of every variant per round) after 3 discarded warm-up rounds.
 *
 *   node bench.js [runs]      default 20 runs per variant (after node build.js)
 */
const path = require('path');
const { spawnSync } = require('child_process');

const POC = __dirname;
const REPO = path.resolve(POC, '..', '..', '..');
const HOOK_DIR = path.join(REPO, 'hook', '.claude', 'telemetry_tool');
const DIST = path.join(POC, 'dist');
const RUNS = Number(process.argv[2]) || 20;

const VARIANTS = [
  ['node -e 0 (Node floor)', ['-e', '0']],
  ['a  lifecycle-hook.js source', [path.join(HOOK_DIR, 'lifecycle-hook.js'), '--self-check']],
  ['b  lifecycle-hook.js bundled', [path.join(DIST, 'lifecycle-hook.js'), '--self-check']],
  ['c  lifecycle-hook.js bundled + OKF runtime (WASM lazy)', [path.join(DIST, 'lifecycle-hook-okf.js'), '--self-check']],
  ['a2 send-logs-hook.js source', [path.join(HOOK_DIR, 'send-logs-hook.js'), '--self-check']],
  ['b2 send-logs-hook.js bundled', [path.join(DIST, 'send-logs-hook.js'), '--self-check']],
  ['c2 send-logs-hook.js bundled + OKF runtime (WASM lazy)', [path.join(DIST, 'send-logs-hook-okf.js'), '--self-check']],
  ['d  okf-demo.js: init runtime + 2 grammars, 3 parses, extraction', [path.join(DIST, 'okf-demo.js'), '--quiet']],
  ['d0 same as d, V8 default WASM tiering (POC_WASM_DEFAULT=1)', [path.join(DIST, 'okf-demo.js'), '--quiet'], { POC_WASM_DEFAULT: '1' }],
];

function once(args, env) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, args, {
    cwd: POC, encoding: 'utf8', timeout: 30000, env: { ...process.env, ...(env || {}) },
  });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (r.status !== 0) throw new Error(`node ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
  return ms;
}

function pct(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

try {
  const times = VARIANTS.map(() => []);
  for (let round = -3; round < RUNS; round += 1) {
    VARIANTS.forEach(([, args, env], i) => {
      const ms = once(args, env);
      if (round >= 0) times[i].push(ms);
    });
  }
  const stats = times.map((t) => {
    const s = [...t].sort((x, y) => x - y);
    return { median: pct(s, 50), p90: pct(s, 90) };
  });
  const ref = { a: stats[1], a2: stats[4] };
  process.stdout.write(`node ${process.version}, ${process.platform}, ${RUNS} runs per variant\n`);
  VARIANTS.forEach(([label], i) => {
    const base = i >= 1 && i <= 3 ? ref.a : i >= 4 && i <= 6 ? ref.a2 : null;
    const rel = base ? `  (${((stats[i].median / base.median - 1) * 100).toFixed(1)} % vs source median)` : '';
    process.stdout.write(`${label.padEnd(66)} median ${stats[i].median.toFixed(1)} ms  p90 ${stats[i].p90.toFixed(1)} ms${rel}\n`);
  });
  process.exit(0);
} catch (err) {
  process.stderr.write(`bench error: ${err.message}\n`);
  process.exit(1);
}
