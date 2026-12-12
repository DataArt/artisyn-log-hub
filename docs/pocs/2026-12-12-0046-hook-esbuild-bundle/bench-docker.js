'use strict';
/**
 * PoC startup benchmark inside a container (Node 22 / 24 on Linux): same round-robin method as
 * bench.js, with the hook sources mounted at /src and dist/ at /hook (no node_modules mounted).
 *
 *   docker run --rm -v "<repo>/hook/.claude/telemetry_tool:/src:ro" -v "<poc>/dist:/hook:ro" \
 *     -v "<poc>/bench-docker.js:/bench.js:ro" node:22-alpine node /bench.js 20
 */
const { spawnSync } = require('child_process');

const RUNS = Number(process.argv[2]) || 20;
const VARIANTS = [
  ['node -e 0', ['-e', '0']],
  ['a  lifecycle-hook.js source', ['/src/lifecycle-hook.js', '--self-check']],
  ['b  lifecycle-hook.js bundled', ['/hook/lifecycle-hook.js', '--self-check']],
  ['c  lifecycle-hook.js bundled + OKF runtime', ['/hook/lifecycle-hook-okf.js', '--self-check']],
  ['a2 send-logs-hook.js source', ['/src/send-logs-hook.js', '--self-check']],
  ['b2 send-logs-hook.js bundled', ['/hook/send-logs-hook.js', '--self-check']],
  ['c2 send-logs-hook.js bundled + OKF runtime', ['/hook/send-logs-hook-okf.js', '--self-check']],
  ['d  okf-demo.js (WASM init + work)', ['/hook/okf-demo.js', '--quiet']],
  ['d0 okf-demo.js, V8 default tiering', ['/hook/okf-demo.js', '--quiet'], { POC_WASM_DEFAULT: '1' }],
];

function once(args, env) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...(env || {}) } });
  if (r.status !== 0) throw new Error(`node ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
  return Number(process.hrtime.bigint() - t0) / 1e6;
}

function pct(s, p) {
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

try {
  const times = VARIANTS.map(() => []);
  for (let round = -3; round < RUNS; round += 1) {
    VARIANTS.forEach(([, args, env], i) => {
      const ms = once(args, env);
      if (round >= 0) times[i].push(ms);
    });
  }
  process.stdout.write(`node ${process.version}, ${process.platform}, ${RUNS} runs per variant\n`);
  VARIANTS.forEach(([label], i) => {
    const s = [...times[i]].sort((x, y) => x - y);
    process.stdout.write(`${label.padEnd(46)} median ${pct(s, 50).toFixed(1)} ms  p90 ${pct(s, 90).toFixed(1)} ms\n`);
  });
  process.exit(0);
} catch (err) {
  process.stderr.write(`bench error: ${err.message}\n`);
  process.exit(1);
}
