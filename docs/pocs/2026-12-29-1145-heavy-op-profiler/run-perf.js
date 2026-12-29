'use strict';
/**
 * Runs the compiled server under the probe and the repository's perf scenarios against it.
 * Usage: node run-perf.js <off|thread|hooks> <work dir>, with DATABASE_URL of a server; the database poc_profiler
 * must exist, it is written to and cleaned up.
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const mode = process.argv[2];
const workDir = path.resolve(process.argv[3]);
process.env.DATABASE_URL = process.env.DATABASE_URL.replace(/\/[^/]+$/, '/poc_profiler');
const server = path.resolve(__dirname, '../../../server');
const port = '3399';
const out = path.join(workDir, `probe-${mode}.jsonl`);

function wait(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isUp() {
  const res = spawnSync('curl', ['-sf', `http://localhost:${port}/health`], { timeout: 3000 });
  return res.status === 0;
}

fs.mkdirSync(workDir, { recursive: true });
fs.rmSync(out, { force: true });
const env = {
  ...process.env,
  SKIP_ENV_LOCAL: '1',
  AUTH_MODE: 'none',
  PORT: port,
  UPLOAD_QUEUE_DIR: path.join(workDir, 'upload-queue'),
  EXPORT_IMPORT_DIR: path.join(workDir, 'export-import'),
  ...(mode === 'off' ? {} : { PROBE_OUT: out, PROBE_CPU: mode }),
};
const args = mode === 'off' ? ['dist/main.js'] : ['--require', path.join(__dirname, 'probe.js'), 'dist/main.js'];
const log = fs.openSync(path.join(workDir, `server-${mode}.log`), 'w');
const app = spawn(process.execPath, args, { cwd: server, env, stdio: ['ignore', log, log] });
let status = 1;
try {
  let tries = 0;
  while (!isUp()) {
    if (++tries > 60) throw new Error('the server did not start');
    wait(1000);
  }
  const perf = spawnSync(process.execPath, ['perf-tests/dist/run.js'], {
    cwd: server,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: {
      ...process.env,
      PERF_BASE_URL: `http://localhost:${port}`,
      PERF_ITERATIONS: '100',
      PERF_WARMUP: '20',
      PERF_OUTPUT_DIR: path.join(workDir, `perf-${mode}`),
    },
  });
  fs.writeFileSync(path.join(workDir, `perf-${mode}.txt`), perf.stdout + perf.stderr);
  console.log(perf.stdout.slice(-600), perf.stderr.slice(-600));
  wait(6000);
  status = perf.status ?? 1;
} catch (err) {
  process.stderr.write(`run-perf error: ${err.message}\n`);
} finally {
  app.kill();
}
process.exit(status);
