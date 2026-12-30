'use strict';
/**
 * `unbundled` runs server/dist instead; `browser` replaces the load with a walk through the client.
 * Starts a copy of the bundled server (root `dist/`) under probe.js in cluster mode with two workers,
 * runs the repository's perf scenarios against it and prints what the probe saw.
 * Usage: node run.js <empty work dir> [bundle|unbundled|browser], with DATABASE_URL of a server; uses its own database
 * poc_bundle_probe, which is created and dropped here.
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../../..');
const { Client } = require(path.join(root, 'server/node_modules/pg'));
const MODE = process.argv[3] ?? 'bundle';
const DB = `poc_bundle_probe_${MODE}`;
const PORT = { bundle: '3407', unbundled: '3408', browser: '3409' }[MODE];
const workDir = path.resolve(process.argv[2]);
const app = path.join(workDir, 'dist');
const out = path.join(workDir, 'probe.jsonl');
const dbUrl = process.env.DATABASE_URL.replace(/\/[^/]+$/, `/${DB}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function admin(sql) {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(sql).finally(() => db.end());
}

async function main() {
  fs.mkdirSync(workDir, { recursive: true });
  if (fs.readdirSync(workDir).length > 0) throw new Error('the work dir must be empty');
  const entry = MODE === 'unbundled' ? path.join(root, 'server/dist/main.js') : 'index.js';
  fs.cpSync(path.join(root, 'dist'), app, { recursive: true, filter: (f) => !/[\\/](\.env|logs|upload-queue|export-import)$/.test(f) });
  // The Docker image copies it next to the bundle; the local build does not.
  fs.copyFileSync(path.join(root, 'server/node_modules/connect-pg-simple/table.sql'), path.join(app, 'table.sql'));
  await admin(`CREATE DATABASE ${DB}`);
  const log = fs.openSync(path.join(workDir, 'server.log'), 'w');
  const server = spawn(process.execPath, ['--require', path.join(__dirname, 'probe.js'), entry], {
    cwd: app,
    stdio: ['ignore', log, log],
    env: { ...process.env, DATABASE_URL: dbUrl, SKIP_ENV_LOCAL: '1', UPLOAD_QUEUE_DIR: path.join(workDir, 'upload-queue'), EXPORT_IMPORT_DIR: path.join(workDir, 'export-import'), AUTH_MODE: 'none', COOKIE_SECURE: 'false', PORT, CLUSTER_MODE: 'primary', LOGHUB_WORKERS: '2', PROBE_OUT: out },
  });
  try {
    for (let i = 0; !(await fetch(`http://localhost:${PORT}/health`).then((r) => r.ok, () => false)); i++) {
      if (i > 240) throw new Error('the server did not start');
      await sleep(250);
    }
    const probeRes = await fetch(`http://localhost:${PORT}/api/v1/auth/config?x=1`);
    console.log('route header:', probeRes.headers.get('x-loghub-route'));
    if (MODE === 'browser') return await require('./browser')(`http://localhost:${PORT}`, path.join(root, 'node_modules/@playwright/test'));
    const perf = spawnSync(process.execPath, ['perf-tests/dist/run.js'], {
      cwd: path.join(root, 'server'),
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      env: { ...process.env, DATABASE_URL: dbUrl, PERF_BASE_URL: `http://localhost:${PORT}`, PERF_ITERATIONS: '5', PERF_WARMUP: '1', PERF_OUTPUT_DIR: path.join(workDir, 'perf') },
    });
    fs.writeFileSync(path.join(workDir, 'perf.log'), perf.stdout + perf.stderr);
    await sleep(8000);
  } finally {
    server.kill();
    await sleep(3000);
    await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`run error: ${err.stack}\n`);
    process.exit(1);
  },
);
