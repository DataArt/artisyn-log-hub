'use strict';
/**
 * Cost of the probe. Three servers run side by side, each with its own database: without the probe,
 * PROBE_CPU=thread and PROBE_CPU=hooks. The same requests go to them in turn, one at a time.
 * Usage: node overhead.js <work dir>, with DATABASE_URL of a server; databases poc_ovh_* must exist.
 */
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');

const server = path.resolve(__dirname, '../../../server');
const { makeHeavyClaudeNdjson, makeArtisynNdjson } = require(path.join(server, 'perf-tests/dist/data.js'));
const { Client } = require(path.join(server, 'node_modules/pg'));
const workDir = path.resolve(process.argv[2]);
const MODES = ['off', 'thread', 'hooks'];
const ROUNDS = 300;
const UPLOADS = 8;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

async function startStand(mode, index) {
  const port = 3401 + index;
  const dbUrl = process.env.DATABASE_URL.replace(/\/[^/]+$/, `/poc_ovh_${mode}`);
  const out = path.join(workDir, `ovh-${mode}.jsonl`);
  fs.rmSync(out, { force: true });
  const log = fs.openSync(path.join(workDir, `ovh-${mode}.log`), 'w');
  const args = mode === 'off' ? ['dist/main.js'] : ['--require', path.join(__dirname, 'probe.js'), 'dist/main.js'];
  const app = spawn(process.execPath, args, {
    cwd: server,
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
      SKIP_ENV_LOCAL: '1',
      AUTH_MODE: 'none',
      PORT: String(port),
      UPLOAD_QUEUE_DIR: path.join(workDir, `queue-${mode}`),
      EXPORT_IMPORT_DIR: path.join(workDir, `export-${mode}`),
      ...(mode === 'off' ? {} : { PROBE_OUT: out, PROBE_CPU: mode }),
    },
  });
  const base = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    const up = await fetch(`${base}/health`).then((r) => r.ok, () => false);
    if (up) break;
    if (i > 40) throw new Error(`${mode}: the server did not start`);
    await sleep(500);
  }
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const id = await fetch(`${base}/api/v1/auth/identify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'poc@example.com' }),
  });
  const cookie = id.headers.get('set-cookie').split(';')[0];
  const keyRes = await fetch(`${base}/api/v1/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ name: 'poc' }),
  });
  const key = await keyRes.json();
  return { mode, base, app, db, cookie, key: key.key ?? key.apiKey ?? key.token, reads: {}, uploads: [] };
}

async function upload(stand, sessionId, type, body) {
  const t0 = performance.now();
  const res = await fetch(`${stand.base}/api/v2/logs?sessionId=${sessionId}&type=${type}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-API-Key': stand.key, Authorization: `Bearer ${stand.key}` },
    body,
  });
  if (!res.ok) throw new Error(`upload: ${res.status} ${await res.text()}`);
  for (;;) {
    const { rows } = await stand.db.query(
      `SELECT extract(epoch FROM finished_at - started_at) * 1000 AS ms, status FROM upload_queue_measurements WHERE session_id = $1 AND log_type = $2`,
      [sessionId, type],
    ).catch(() => ({ rows: [] }));
    if (rows.length > 0) return Number(rows[0].ms);
    const left = await stand.db.query(`SELECT 1 FROM upload_queue WHERE session_id = $1 AND status IN ('pending', 'processing')`, [sessionId]);
    if (left.rows.length === 0) return performance.now() - t0;
    await sleep(5);
  }
}

async function main() {
  fs.mkdirSync(workDir, { recursive: true });
  const stands = await Promise.all(MODES.map(startStand));
  try {
    const body = makeHeavyClaudeNdjson({ targetBytes: 5 * 1024 * 1024, withWorkflow: false });
    const repoUrl = 'https://github.com/example/poc-repo';
    for (let i = 0; i < UPLOADS; i++) {
      for (const s of stands) {
        const sessionId = randomUUID();
        await upload(s, sessionId, 'artisyn', makeArtisynNdjson(20, repoUrl));
        s.uploads.push(await upload(s, sessionId, 'claude', body));
        s.sessionId = sessionId;
      }
    }
    for (const s of stands) {
      const repos = await (await fetch(`${s.base}/api/v1/repositories`, { headers: { cookie: s.cookie } })).json();
      s.repoId = repos[0].id;
    }
    const paths = {
      list: (s) => `/api/v1/repositories/${s.repoId}/sessions`,
      spend: (s) => `/api/v1/repositories/${s.repoId}/spend?period=month&offset=0&tz=UTC`,
      logs: (s) => `/api/v1/repositories/${s.repoId}/sessions/${s.sessionId}/logs/parts`,
      me: () => '/api/v1/auth/me',
    };
    for (let i = 0; i < ROUNDS; i++) {
      for (const [name, urlOf] of Object.entries(paths)) {
        for (let k = 0; k < stands.length; k++) {
          const s = stands[(i + k) % stands.length];
          const t0 = performance.now();
          const res = await fetch(s.base + urlOf(s), { headers: { cookie: s.cookie } });
          await res.arrayBuffer();
          if (!res.ok) throw new Error(`${name}: ${res.status}`);
          (s.reads[name] ??= []).push(performance.now() - t0);
        }
      }
    }
    console.table(
      stands.map((s) => ({
        mode: s.mode,
        ...Object.fromEntries(Object.entries(s.reads).map(([n, v]) => [`${n} ms`, +median(v).toFixed(2)])),
        'ingest 5 MB ms': +median(s.uploads).toFixed(0),
        'ingest min-max': `${Math.min(...s.uploads).toFixed(0)}-${Math.max(...s.uploads).toFixed(0)}`,
      })),
    );
    console.log(`stand for the browser probe: session ${stands[0].sessionId}`);
  } finally {
    for (const s of stands) {
      s.app.kill();
      await s.db.end();
    }
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`overhead error: ${err.stack}\n`);
    process.exit(1);
  },
);
