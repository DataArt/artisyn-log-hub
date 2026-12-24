#!/usr/bin/env node
'use strict';
/**
 * Memory-limited check of very large transcripts against a Log Hub Docker image, and a comparison
 * of the ingest time of two images. Not a health check: a run takes 10 to 40 minutes.
 *
 *   node scripts/load-test/large-transcript.js check  --image <image> [--sizes 50,350,600]
 *   node scripts/load-test/large-transcript.js timing --new <image> --old <image>
 *                                                     [--sizes 1,5,20,50] [--rounds 7]
 *
 * check — for every size, on a new pair of containers (app 448 MB, so one worker; db 512 MB, no
 * swap): upload in 10 MB chunks, ingest, every background job, a later `artisyn` upload (file-stats
 * rebuild), repository recompute, the Logs tab in Chromium, zip export, and an import of that zip
 * into another new pair. HTTP requests go on all the time. It fails when a line is missing or
 * different, a job does not finish, a process of either container was killed or restarted, or the
 * server stopped answering. Peaks are sampled from the cgroup of each container every 0.2 s:
 *   - `peak MB` = anon + shmem + kernel memory that cannot be reclaimed. Page cache is left out: the
 *     kernel gives it back, and it always grows up to the limit.
 *   - `withoutShared` = the same without shmem, which in the db container is mostly the shared buffers
 *     (128 MB by default): PostgreSQL fills them with whatever it reads and never gives them back.
 * timing — ingest time of `upload_queue_measurements` in a warm process, containers without a
 * memory limit, one worker, rounds of the two images in turn.
 *
 * Needs Docker, and for `check` the Chromium of the repository's Playwright. Everything it creates
 * is named `loghub-large-<run>-*` and is removed at the end; `--keep` leaves the last pair running.
 * Results: tmp/load-test/<run>/result.json and the same as text on stdout.
 *
 * Async on purpose, like load-test.js: it samples, polls and uploads at the same time.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');
const { MB, WRITE_CALL_ID, transcriptLines } = require('./transcript-gen');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const APP_MEMORY_MB = 448;
const DB_MEMORY_MB = 512;
const DB_IMAGE = 'postgres:18.7-alpine';
const CHUNK_BYTES = 10 * MB;
const EMAIL = 'load-test@example.com';
const JOB_TIMEOUT_MS = 20 * 60 * 1000;
/** Longest accepted answer of `/health` while the server works. */
const HTTP_LIMIT_MS = 10_000;

const APP_ENV = {
  AUTH_MODE: 'none',
  COOKIE_SECURE: 'false',
  // No request may leave the containers.
  AI_TOOL_VERSION_CHECK_ENABLED: 'false',
  MODEL_PRICING_FETCH_ENABLED: 'false',
  LOG_HUB_RELEASE_CHECK_ENABLED: 'false',
  SECRET_REPO_VISIBILITY_CHECK: 'off',
  // Background jobs look for work every second, so that a run does not wait for their next turn.
  TOOL_USAGE_REBUILD_INTERVAL_MS: '1000',
  LOG_BODY_GZ_INTERVAL_MS: '1000',
  WORKFLOWS_BACKFILL_INTERVAL_MS: '1000',
  SESSION_REEXTRACT_INTERVAL_MS: '1000',
  SECRET_SCAN_INTERVAL_MS: '1000',
  REBUILD_HARD_CAP_MS: '2000',
};

function parseArgs(argv) {
  const args = { mode: argv[2], sizes: null, rounds: 7, keep: false, image: null, new: null, old: null };
  for (let i = 3; i < argv.length; i += 1) {
    const name = argv[i].replace(/^--/, '');
    if (name === 'keep') {
      args.keep = true;
      continue;
    }
    if (!(name in args) || name === 'mode' || argv[i + 1] === undefined) throw new Error(`unknown argument ${argv[i]}`);
    i += 1;
    args[name] = argv[i];
  }
  const valid = args.mode === 'check' ? args.image : args.mode === 'timing' && args.new && args.old;
  if (!valid) throw new Error('usage: large-transcript.js check --image <image> | timing --new <image> --old <image>');
  args.sizes = (args.sizes ?? (args.mode === 'check' ? '50,350,600' : '1,5,20,50')).split(',').map(Number);
  args.rounds = Number(args.rounds);
  return args;
}

const run = new Date().toISOString().replace(/[-:T]/g, '').slice(2, 14);
const outDir = path.join(REPO_ROOT, 'tmp', 'load-test', `large-${run}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text) => process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);
const mb = (bytes) => Math.round(bytes / MB);
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * MB, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

// ---------- transcripts ----------

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
}

/** Hash of the lines that does not depend on the order of object keys (`jsonb` changes it). */
function lineHash() {
  const hash = crypto.createHash('sha256');
  return { add: (line) => hash.update(`${JSON.stringify(sortKeys(line))}\n`), hex: () => hash.digest('hex') };
}

/** Writes a transcript to the run folder; returns its file, size, number of lines and hash. */
function writeTranscript(sessionId, megabytes) {
  const file = path.join(outDir, `${sessionId}.jsonl`);
  const fd = fs.openSync(file, 'w');
  const hash = lineHash();
  let lines = 0;
  let bytes = 0;
  const lastPrompt = `Last prompt of ${sessionId}`;
  const options = {
    sessionId,
    bytes: megabytes * MB,
    bigLineBytes: Math.min(5, megabytes / 10) * MB,
    start: Date.now() - 48 * 60 * 60 * 1000,
    lastPrompt,
  };
  for (const line of transcriptLines(options)) {
    bytes += fs.writeSync(fd, `${JSON.stringify(line)}\n`);
    hash.add(line);
    lines += 1;
  }
  fs.closeSync(fd);
  return { sessionId, file, bytes, lines, hash: hash.hex(), lastPrompt };
}

function artisynLog(sessionId, repoUrl, extra = []) {
  const at = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const rows = [
    { event: 'prompt_start', timestamp: at, session_id: sessionId, prompt: 'Large transcript: first prompt', git: { repo: repoUrl, branch: 'main', root: '/work/proj' } },
    { event: 'prompt_stop', timestamp: new Date().toISOString(), session_id: sessionId },
    ...extra,
  ];
  return Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
}

// ---------- containers ----------

/** Prints the memory of its container every 0.2 s: anon, shmem, kernel that stays, OOM kills. */
const SAMPLER = `while :; do awk '
  FILENAME ~ /memory.stat$/ { v[$1] = $2 }
  FILENAME ~ /memory.events$/ && $1 == "oom_kill" { oom = $2 }
  END { print v["anon"], v["shmem"], v["kernel"] - v["slab_reclaimable"], oom }
' /sys/fs/cgroup/memory.stat /sys/fs/cgroup/memory.events; sleep 0.2; done`;

class Sampler {
  constructor(container) {
    this.peaks = {};
    this.privatePeak = 0;
    this.phase = 'start';
    this.oomKills = 0;
    this.child = spawn('docker', ['exec', container, 'sh', '-c', SAMPLER], { stdio: ['ignore', 'pipe', 'ignore'] });
    let rest = '';
    this.child.stdout.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        const [anon, shmem, kernel, oom] = line.split(' ').map(Number);
        this.oomKills = Math.max(this.oomKills, oom || 0);
        this.privatePeak = Math.max(this.privatePeak, anon + kernel);
        this.peaks[this.phase] = Math.max(this.peaks[this.phase] ?? 0, anon + shmem + kernel);
      }
    });
  }

  stop() {
    this.child.kill();
  }

  /** Peak in MB per phase, over all of them, and the overall one without shared memory. */
  result() {
    const phases = Object.fromEntries(Object.entries(this.peaks).map(([phase, bytes]) => [phase, mb(bytes)]));
    return { ...phases, all: Math.max(...Object.values(phases)), withoutShared: mb(this.privatePeak) };
  }
}

/** One pair of containers with its own network and volumes. */
class Stand {
  constructor(image, name, { limited }) {
    this.image = image;
    this.name = `loghub-large-${run}-${name}`;
    this.limited = limited;
    this.app = `${this.name}-app`;
    this.db = `${this.name}-db`;
    this.volumes = [`${this.name}-pg`, `${this.name}-queue`, `${this.name}-export`];
    this.slowestMs = 0;
    this.httpErrors = [];
  }

  async up() {
    const [pg, queue, exports] = this.volumes;
    const memory = (megabytes) => (this.limited ? ['--memory', `${megabytes}m`, '--memory-swap', `${megabytes}m`] : []);
    docker('network', 'create', this.name);
    for (const volume of this.volumes) docker('volume', 'create', volume);
    docker(
      'run', '-d', '--name', this.db, '--network', this.name, ...memory(DB_MEMORY_MB),
      '-e', 'POSTGRES_PASSWORD=load', '-e', 'POSTGRES_DB=loghub', '-e', 'PGDATA=/var/lib/postgresql/data/pgdata',
      '-v', `${pg}:/var/lib/postgresql/data`, DB_IMAGE,
    );
    await this.until('the database is up', 60_000, () =>
      spawnSync('docker', ['exec', this.db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0);
    const env = {
      ...APP_ENV,
      ...(this.limited ? {} : { LOGHUB_WORKERS: '1' }),
      DATABASE_URL: `postgresql://postgres:load@${this.db}:5432/loghub`,
    };
    docker(
      'run', '-d', '--name', this.app, '--network', this.name, ...memory(APP_MEMORY_MB), '-p', '127.0.0.1::3000',
      ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      '-v', `${queue}:/app/dist/upload-queue`, '-v', `${exports}:/app/dist/export-import`, this.image,
    );
    this.url = `http://${docker('port', this.app, '3000/tcp').split('\n')[0].trim()}`;
    await this.until('the server is up', 180_000, async () => {
      try {
        return (await fetch(`${this.url}/health`)).ok;
      } catch {
        return false;
      }
    });
    await sleep(2000);
    this.processes = this.processList();
    const identify = await fetch(`${this.url}/api/v1/auth/identify`, this.json({ email: EMAIL }));
    check(identify.ok, `identify: ${identify.status}`);
    this.cookie = identify.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
    this.key = (await this.api('/api/v1/api-keys', this.json({ name: 'load-test' }))).key;
    this.samplers = { app: new Sampler(this.app), db: new Sampler(this.db) };
    this.watching = true;
    this.watch = this.watchHttp();
    return this;
  }

  /** The pids of the server: another one after a run means that a process died. */
  processList() {
    return docker('exec', this.app, 'sh', '-c', 'ps -o pid,args | grep "[n]ode" | sort -n');
  }

  async watchHttp() {
    while (this.watching) {
      const asked = Date.now();
      try {
        const res = await fetch(`${this.url}/health`, { signal: AbortSignal.timeout(60_000) });
        await res.arrayBuffer();
        if (!res.ok) this.httpErrors.push(`${this.samplers.app.phase}: status ${res.status}`);
      } catch (err) {
        this.httpErrors.push(`${this.samplers.app.phase}: ${err.message}`);
      }
      this.slowestMs = Math.max(this.slowestMs, Date.now() - asked);
      await sleep(250);
    }
  }

  phase(name) {
    log(`${this.name}: ${name}`);
    this.samplers.app.phase = name;
    this.samplers.db.phase = name;
  }

  json(body) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  }

  async request(url, init = {}) {
    const res = await fetch(`${this.url}${url}`, { ...init, headers: { ...init.headers, cookie: this.cookie } });
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${url}: ${res.status} ${(await res.text()).slice(0, 500)}`);
    return res;
  }

  async api(url, init) {
    return (await this.request(url, init)).json();
  }

  /** Rows of a query, each an array of texts. */
  sql(query) {
    const out = docker('exec', this.db, 'psql', '-U', 'postgres', '-d', 'loghub', '-AtF', '\t', '-v', 'ON_ERROR_STOP=1', '-c', query);
    return out === '' ? [] : out.split('\n').map((line) => line.split('\t'));
  }

  async until(what, timeoutMs, done, intervalMs = 500) {
    const deadline = Date.now() + timeoutMs;
    while (!(await done())) {
      if (Date.now() > deadline) throw new Error(`${this.name}: timeout: ${what}`);
      await sleep(intervalMs);
    }
  }

  async post(query, body) {
    const res = await fetch(`${this.url}/api/v2/logs?${new URLSearchParams(query)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-ndjson', 'X-API-Key': this.key },
      body,
    });
    check(res.status === 201, `upload: ${res.status} ${await res.text()}`);
  }

  async uploadFile({ sessionId, file, bytes }) {
    const totalChunks = Math.ceil(bytes / CHUNK_BYTES);
    const uploadId = crypto.randomUUID();
    const fd = fs.openSync(file, 'r');
    for (let i = 0; i < totalChunks; i += 1) {
      const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, bytes - i * CHUNK_BYTES));
      fs.readSync(fd, chunk, 0, chunk.length, i * CHUNK_BYTES);
      const chunked = { uploadId, chunkIndex: i, totalChunks, ...(i === 0 ? { totalSize: bytes } : {}) };
      await this.post({ sessionId, type: 'claude', ...(totalChunks > 1 ? chunked : {}) }, chunk);
    }
    fs.closeSync(fd);
  }

  /** Waits until the queue is empty; a failed row or a second attempt is an error. */
  async queueDone(intervalMs = 500) {
    await this.until('the queue is empty', JOB_TIMEOUT_MS, () => {
      const rows = this.sql('SELECT status, attempts, error_message FROM upload_queue');
      for (const [status, attempts, message] of rows) {
        check(status !== 'failed' && Number(attempts) === 0, `upload ${status}, attempts ${attempts}: ${message}`);
      }
      return rows.length === 0;
    }, intervalMs);
  }

  /** Writes the log of a container to the run folder and returns it. */
  saveLog(container) {
    const { stdout, stderr } = spawnSync('docker', ['logs', container], { encoding: 'utf8', maxBuffer: 256 * MB });
    fs.writeFileSync(path.join(outDir, `${container}.log`), stdout + stderr);
    return stdout + stderr;
  }

  /** Stops the watching; returns the peaks and fails when a process died or HTTP stopped. */
  async finish() {
    this.watching = false;
    await this.watch;
    for (const sampler of Object.values(this.samplers)) sampler.stop();
    for (const [name, sampler] of Object.entries(this.samplers)) check(sampler.oomKills === 0, `${name}: ${sampler.oomKills} OOM kills`);
    for (const container of [this.app, this.db]) {
      const state = docker('inspect', '-f', '{{.State.Running}} {{.RestartCount}} {{.State.OOMKilled}}', container);
      check(state === 'true 0 false', `${container}: running, restarts, OOM killed: ${state}`);
    }
    check(this.processList() === this.processes, `a server process was replaced:\n${this.processes}\n${this.processList()}`);
    check(!/terminated by signal|crash of another server process/.test(this.saveLog(this.db)), 'a PostgreSQL backend was killed');
    check(!/extraction thread stopped|worker slot \d+ exited/i.test(this.saveLog(this.app)), 'the server log names a stopped thread or worker');
    check(this.httpErrors.length === 0, `requests failed: ${this.httpErrors.slice(0, 5).join('; ')}`);
    check(this.slowestMs < HTTP_LIMIT_MS, `the slowest /health answer took ${this.slowestMs} ms`);
    return { appPeakMb: this.samplers.app.result(), dbPeakMb: this.samplers.db.result(), slowestHealthMs: this.slowestMs };
  }

  down() {
    this.watching = false;
    for (const container of [this.app, this.db]) this.saveLog(container);
    for (const sampler of Object.values(this.samplers ?? {})) sampler.stop();
    spawnSync('docker', ['rm', '-f', '-v', this.app, this.db]);
    spawnSync('docker', ['volume', 'rm', ...this.volumes]);
    spawnSync('docker', ['network', 'rm', this.name]);
  }
}

// ---------- check ----------

const sessionUrl = (repoId, sessionId) => `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}`;

/** Reads the transcript block by block through the API and compares it with the uploaded file. */
async function checkLines(stand, repoId, transcript) {
  const base = `${sessionUrl(repoId, transcript.sessionId)}/logs/parts`;
  const { parts } = await stand.api(base);
  const blocks = parts.find((part) => part.logType === 'claude').blocks;
  const hash = lineHash();
  let lines = 0;
  for (let n = 0; n < blocks.length; n += 1) {
    const rows = await stand.api(`${base}/${encodeURIComponent(transcript.sessionId)}/claude?block=${n}`);
    for (const row of rows) hash.add(row);
    lines += rows.length;
  }
  check(lines === transcript.lines, `${lines} lines stored, ${transcript.lines} uploaded`);
  check(hash.hex() === transcript.hash, 'the stored lines differ from the uploaded ones');
  return blocks.length;
}

/** The figures derived from the transcript; they must not change when it is processed again. */
function derived(stand, sessionId) {
  const [row] = stand.sql(
    `SELECT ss.input_tokens, ss.output_tokens, ss.claude_line_count, ss.commit_count, ss.lines_added, ss.lines_removed,
            (SELECT count(*) FROM session_file_stats f WHERE f.session_id = s.id)
       FROM sessions s JOIN session_stats ss ON ss.session_id = s.id WHERE s.session_id = '${sessionId}'`,
  );
  return row;
}

/** Waits for every automatic job on the bodies of the session. */
async function jobsDone(stand, sessionId) {
  const where = `FROM sessions s WHERE s.session_id = '${sessionId}'`;
  const isTrue = (condition) => () => stand.sql(`SELECT ${condition} ${where}`)[0][0] === 't';
  const jobs = {
    'blocks compressed': 'NOT EXISTS (SELECT 1 FROM logs l JOIN log_blocks b ON b.log_id = l.id WHERE l.session_id = s.id AND b.gz IS NULL)',
    'tool usage rebuilt': 's.tool_usage_version IS NOT NULL',
    'secrets scanned': `(SELECT bool_and(c.log_id IS NOT NULL AND NOT c.pending AND c.scanned_body_rev = l.body_rev)
       FROM logs l LEFT JOIN secret_scan_state c ON c.log_id = l.id WHERE l.session_id = s.id AND l.log_type = 'claude')`,
    'workflows filled in': '(SELECT ss.workflows_version IS NOT NULL FROM session_stats ss WHERE ss.session_id = s.id)',
    'shell figures filled in': 's.okf_extract_version > 1',
  };
  for (const [name, condition] of Object.entries(jobs)) await stand.until(name, JOB_TIMEOUT_MS, isTrue(condition));
}

/** Opens the Logs tab in Chromium and waits until the whole log is there. */
async function openLogsTab(stand, repoId, transcript, blocks) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(() => sessionStorage.setItem('artisyn:newUserNudgeDone', '1'));
    const page = await context.newPage();
    const loaded = new Set();
    const problems = [];
    page.on('crash', () => problems.push('the tab crashed'));
    page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
    page.on('response', (res) => {
      const block = new URL(res.url()).searchParams.get('block');
      if (block === null) return;
      if (res.ok()) loaded.add(block);
      else problems.push(`block ${block}: ${res.status()}`);
    });
    const identified = await context.request.post(`${stand.url}/api/v1/auth/identify`, { data: { email: EMAIL } });
    check(identified.ok(), `identify in the browser: ${identified.status()}`);
    const started = Date.now();
    await page.goto(`${stand.url}/#/repos/${repoId}?session=${encodeURIComponent(transcript.sessionId)}&tab=logs`);
    await page.getByRole('button', { name: 'I understand and accept' }).click();
    const bar = page.getByTestId('session-log-load-bar');
    const turns = page.locator('.divide-y > div > [data-turn-index]');
    const lastTurn = turns.last().filter({ hasText: transcript.lastPrompt });
    const texts = [];
    // The bar of a small log can be gone before it is seen, so the end is the last prompt without a bar.
    while ((await bar.count()) > 0 || (await lastTurn.count()) === 0) {
      if ((await page.getByText('Unexpected Application Error').count()) > 0) problems.push(await page.innerText('body'));
      check(problems.length === 0, problems.join('; '));
      if (Date.now() - started > JOB_TIMEOUT_MS) {
        await page.screenshot({ path: path.join(outDir, `${transcript.sessionId}-timeout.png`) });
        throw new Error(`the Logs tab does not show the last prompt; the bar: ${texts.at(-1)}`);
      }
      const text = (await bar.allInnerTexts()).join(' ').replace(/\s+/g, ' ');
      if (text !== '' && text !== texts.at(-1)) texts.push(text);
      if (texts.length === 5) await page.screenshot({ path: path.join(outDir, `${transcript.sessionId}-loading.png`) });
      await sleep(100);
    }
    const seconds = (Date.now() - started) / 1000;
    await turns.last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(outDir, `${transcript.sessionId}-loaded.png`) });
    check(problems.length === 0, problems.join('; '));
    check(loaded.size === blocks, `the tab read ${loaded.size} of ${blocks} blocks`);
    return { seconds: Math.round(seconds), turns: await turns.count(), firstText: texts[0], lastText: texts.at(-1) };
  } finally {
    await browser.close();
  }
}

async function repoIdOf(stand, repoUrl) {
  const repos = await stand.api('/api/v1/repositories');
  const repo = repos.find((r) => r.repoUrl.replace(/\.git$/, '') === repoUrl);
  check(repo, `no repository ${repoUrl}`);
  return repo.id;
}

async function jobStatus(stand, url) {
  let status;
  await stand.until(url, JOB_TIMEOUT_MS, async () => {
    status = await stand.api(url);
    return status.status === 'done' || status.status === 'error';
  });
  check(status.status === 'done', `${url}: ${status.errorMessage}`);
}

/** Runs `work` as the phase `name`; its seconds go to `result.seconds`. */
async function timed(stand, result, name, work) {
  stand.phase(name);
  const started = Date.now();
  const value = await work();
  result.seconds[name] = Math.round((Date.now() - started) / 100) / 10;
  return value;
}

async function checkSize(image, megabytes, keep) {
  const sessionId = `large-${run}-${megabytes}`;
  const repoUrl = `https://git.loadtest.invalid/${run}/size-${megabytes}`;
  const transcript = writeTranscript(sessionId, megabytes);
  const result = { megabytes, bytes: transcript.bytes, lines: transcript.lines, seconds: {} };
  const zip = path.join(outDir, `${sessionId}.zip`);
  const stand = new Stand(image, String(megabytes), { limited: true });
  let done = false;
  try {
    await stand.up();
    check(stand.processes.split('\n').length === 2, `one primary and one worker expected:\n${stand.processes}`);
    await stand.post({ sessionId, type: 'artisyn' }, artisynLog(sessionId, repoUrl));
    await timed(stand, result, 'upload', () => stand.uploadFile(transcript));
    await timed(stand, result, 'ingest', () => stand.queueDone());
    const [[ingestMs]] = stand.sql(`SELECT duration_ms FROM upload_queue_measurements WHERE session_id = '${sessionId}' AND log_type = 'claude' AND outcome = 'success'`);
    result.ingestMs = Number(ingestMs);
    const repoId = await repoIdOf(stand, repoUrl);

    await timed(stand, result, 'background jobs', () => jobsDone(stand, sessionId));
    result.blocks = await timed(stand, result, 'read blocks', () => checkLines(stand, repoId, transcript));
    const first = derived(stand, sessionId);
    check(Number(first[2]) === transcript.lines, `claude_line_count is ${first[2]}`);

    // The lines of an edit come with an artisyn upload, so the file stats are rebuilt from the transcript.
    await timed(stand, result, 'artisyn upload', async () => {
      const edit = {
        hook_event_name: 'PostToolUse', timestamp: new Date().toISOString(), session_id: sessionId, tool_name: 'Write',
        tool_use_id: WRITE_CALL_ID, edit_result: { added: 5, removed: 0, changeKind: 'added', filePath: 'src/new.ts' },
      };
      await stand.post({ sessionId, type: 'artisyn' }, artisynLog(sessionId, repoUrl, [edit]));
      await stand.queueDone();
      await stand.until('the lines of the edit are counted', JOB_TIMEOUT_MS, () => Number(derived(stand, sessionId)[4]) === Number(first[4]) + 5);
      await jobsDone(stand, sessionId);
    });
    const figures = derived(stand, sessionId);

    await timed(stand, result, 'old figures', async () => {
      const pk = `(SELECT id FROM sessions WHERE session_id = '${sessionId}')`;
      stand.sql(`UPDATE session_stats SET workflows = NULL, workflows_version = NULL WHERE session_id = ${pk}`);
      stand.sql(`UPDATE sessions SET okf_extract_version = 1, tool_usage_version = NULL WHERE session_id = '${sessionId}'`);
      await jobsDone(stand, sessionId);
    });
    await timed(stand, result, 'recompute', () => stand.request(`/api/v1/repositories/${repoId}/recompute-all-sessions`, { method: 'POST' }));
    await jobsDone(stand, sessionId);
    check(String(derived(stand, sessionId)) === String(figures), `figures after the recompute: ${derived(stand, sessionId)}, before: ${figures}`);

    result.logsTab = await timed(stand, result, 'logs tab', () => openLogsTab(stand, repoId, transcript, result.blocks));

    await timed(stand, result, 'export', async () => {
      const base = `/api/v1/repositories/${repoId}/export`;
      const { jobId } = await stand.api(base, stand.json({ scope: 'all' }));
      await jobStatus(stand, `${base}/${jobId}/status`);
      const res = await stand.request(`${base}/${jobId}/download`);
      const fd = fs.openSync(zip, 'w');
      for await (const chunk of res.body) fs.writeSync(fd, chunk);
      fs.closeSync(fd);
    });
    Object.assign(result, await stand.finish());

    const target = new Stand(image, `${megabytes}-import`, { limited: true });
    try {
      await target.up();
      await timed(target, result, 'import', async () => {
        const form = new FormData();
        form.append('file', await fs.openAsBlob(zip, { type: 'application/zip' }), 'export.zip');
        const base = '/api/v1/repositories/bootstrap-import';
        const { uploadToken } = await target.api(`${base}/upload`, { method: 'POST', body: form });
        const { jobId } = await target.api(`${base}/${uploadToken}/confirm`, target.json({}));
        await jobStatus(target, `${base}/${jobId}/status`);
      });
      target.phase('jobs after import');
      await jobsDone(target, sessionId);
      const targetRepoId = await repoIdOf(target, repoUrl);
      await checkLines(target, targetRepoId, transcript);
      // An import takes the edit lines of the artisyn log into account only after a recompute.
      await target.request(`/api/v1/repositories/${targetRepoId}/recompute-all-sessions`, { method: 'POST' });
      check(String(derived(target, sessionId)) === String(figures), `figures after the import: ${derived(target, sessionId)}, before: ${figures}`);
      result.import = await target.finish();
    } finally {
      target.down();
    }
    done = true;
    return result;
  } finally {
    if (!done && stand.samplers) log(`peaks so far: ${JSON.stringify([stand.samplers.app.result(), stand.samplers.db.result()])}`);
    if (keep) log(`left running: ${stand.url} (${stand.app}, ${stand.db})`);
    else stand.down();
    for (const file of [transcript.file, zip]) fs.rmSync(file, { force: true });
  }
}

async function runCheck({ image, sizes, keep }) {
  const results = [];
  for (const [i, size] of sizes.entries()) {
    results.push(await checkSize(image, size, keep && i === sizes.length - 1));
    log(JSON.stringify(results.at(-1)));
  }
  return results;
}

// ---------- timing ----------

/** Milliseconds of the last successful ingest of the session's transcript. */
async function ingestMs(stand, sessionId, count) {
  const query = `SELECT duration_ms FROM upload_queue_measurements WHERE session_id = '${sessionId}' AND log_type = 'claude' AND outcome = 'success' ORDER BY id`;
  let rows = [];
  await stand.until('the ingest is measured', JOB_TIMEOUT_MS, () => {
    rows = stand.sql(query);
    return rows.length === count;
  }, 200);
  return Number(rows[count - 1][0]);
}

async function runTiming({ sizes, rounds, ...images }) {
  const stands = { old: new Stand(images.old, 'old', { limited: false }), new: new Stand(images.new, 'new', { limited: false }) };
  const times = {};
  const more = Array.from({ length: 20 }, (_, i) => JSON.stringify({ type: 'user', uuid: `more-${i}`, message: { role: 'user', content: `more ${i}` } })).join('\n');
  try {
    for (const stand of Object.values(stands)) await stand.up();
    for (const size of sizes) {
      const template = writeTranscript(`timing-${size}-00`, size);
      const text = fs.readFileSync(template.file, 'utf8');
      times[size] = { old: { first: [], again: [] }, new: { first: [], again: [] } };
      // Round 0 warms the process up and is not counted.
      for (let round = 0; round <= rounds; round += 1) {
        for (const [name, stand] of round % 2 === 0 ? Object.entries(stands) : Object.entries(stands).reverse()) {
          const sessionId = `timing-${size}-${String(round).padStart(2, '0')}`;
          const body = text.replaceAll(template.sessionId, sessionId);
          await stand.post({ sessionId, type: 'artisyn' }, artisynLog(sessionId, `https://git.loadtest.invalid/${run}/timing`));
          await stand.queueDone(100);
          for (const [kind, content] of [['first', body], ['again', `${body}${more}\n`]]) {
            fs.writeFileSync(template.file, content);
            await stand.uploadFile({ sessionId, file: template.file, bytes: Buffer.byteLength(content) });
            const ms = await ingestMs(stand, sessionId, kind === 'first' ? 1 : 2);
            if (round > 0) times[size][name][kind].push(ms);
            // The jobs of this upload must not run into the next measurement.
            await jobsQuiet(stand, sessionId);
          }
        }
      }
      fs.rmSync(template.file, { force: true });
      log(`${size} MB: ${JSON.stringify(times[size])}`);
    }
    return sizes.map((size) => {
      const row = { megabytes: size };
      for (const kind of ['first', 'again']) {
        const [before, after] = [median(times[size].old[kind]), median(times[size].new[kind])];
        row[kind] = { oldMs: before, newMs: after, ratio: Math.round((after / before) * 100) / 100 };
      }
      return { ...row, times: times[size] };
    });
  } finally {
    for (const stand of Object.values(stands)) stand.down();
  }
}

/** Waits until the background jobs both versions run after an upload are through. */
async function jobsQuiet(stand, sessionId) {
  const [[hasBlocks]] = stand.sql("SELECT to_regclass('log_blocks') IS NOT NULL");
  const compressed = hasBlocks === 't'
    ? 'NOT EXISTS (SELECT 1 FROM log_blocks b WHERE b.log_id = l.id AND b.gz IS NULL)'
    : 'l.body_gz_rev = l.body_rev';
  await stand.until('the background jobs are done', JOB_TIMEOUT_MS, () =>
    stand.sql(
      `SELECT s.tool_usage_version IS NOT NULL AND ${compressed} AND NOT c.pending AND c.scanned_body_rev = l.body_rev
         FROM sessions s JOIN logs l ON l.session_id = s.id AND l.log_type = 'claude' JOIN secret_scan_state c ON c.log_id = l.id
        WHERE s.session_id = '${sessionId}'`,
    )[0]?.[0] === 't', 200);
}

async function main() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(outDir, { recursive: true });
  const results = args.mode === 'check' ? await runCheck(args) : await runTiming(args);
  const report = { mode: args.mode, image: args.image, old: args.old, new: args.new, appMemoryMb: APP_MEMORY_MB, dbMemoryMb: DB_MEMORY_MB, results };
  const file = path.join(outDir, 'result.json');
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  log(`written: ${file}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`${err.stack}\n${err.stderr ?? ''}\n`);
    process.exit(1);
  },
);
