#!/usr/bin/env node
'use strict';
/**
 * Claude Code Hook helper + CLI — the per-OS-user state bootstrap (hook 4.0.0, FR-10 / FR-15).
 *
 * The ONLY writer of the per-user state under `~/.artisyn/otel/`: `port.json`, `token`, this repo's
 * `repos.json` entry and `bin/`, plus (through `user-otel-settings.js`) the user-level OTEL keys,
 * `forward.json` and the DD-21 entry. Whatever exists is reused; nothing is rewritten except a
 * `bin/` that is older than this hook and, in installer mode only, the re-pins below.
 *
 * Two modes:
 *  - `session` — from `SessionStart`. Time-budgeted (`budgetMs`, 1000 by default): the port probe
 *    and the lock wait stop at the deadline. Fail-soft: every failed step writes one `warn` (once
 *    per session) naming the fix, and the session goes on in the legacy per-project receiver mode
 *    when `port.json` could not be made.
 *  - `installer` — from the installer, through the CLI below. Unbounded port probe (the installer's
 *    algorithm, with its fallback port). A pin that differs from `port.json` rewrites it, the
 *    user-scope keys Log Hub owns are re-pointed to the shared port, and `proxy` / `keep` /
 *    `replace` and the DD-21 entry are applied with the user's choice.
 *
 * `bootstrapUserState(opts) → Promise<result>`:
 *   opts:   { cwd, mode: 'session'|'installer', budgetMs?, traces?, otelPortPin?, otelExisting?,
 *             signals?, sessionId?, config?, env?, homeDir? }
 *   result: { ok, port, created: string[], upgraded: string[], warnings: {step, message}[],
 *             settingsWritten: boolean, settingsSkippedReason?: 'foreign'|'managed'|'invalid-json'|'already-set',
 *             notes?: string[] (installer mode: what the user settings step did, for the installer to print) }
 *   `created` / `upgraded` name the pieces: `port.json`, `token`, `repos`, `bin`, `user-settings`,
 *   `forward.json`, `dd21`.
 *
 * CLI: `node user-state-bootstrap.js --installer` reads the plan
 * `{cwd, traces, otelPortPin?, otelExisting?, signals?}` as JSON on stdin and prints the result
 * JSON on stdout. Exit 0 = it ran (even with warnings); non-zero = it crashed.
 *
 * Lock: `~/.artisyn/otel/.bootstrap.lock` `{pid, startedAt, version}`, created with `wx`; it guards
 * the read-modify-write of `repos.json`, the `bin/` copy and the user settings write. A lock whose
 * pid is dead or that is older than `LOCK_STALE_MS` is taken over.
 *
 * Twin of the installer's former port allocation (`install.ts` `resolveSharedOtelPort` /
 * `allocateOtelPort`): same range, step, probe count, fallback and two-check probe.
 * CommonJS, Node built-ins only, Node >= 18.19.
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { hookLog, getHookVersion, exitIfSelfCheck } = require('./hook-log');
const { claimSessionWarning } = require('./throttle-state');
const { loadConfig, resolveOtelDir } = require('./env-context');
const { resolveInstalledRoot } = require('./hook-guards');
const {
  otelStateDir,
  stateFilePath,
  readJsonObject,
  atomicWriteJson,
  readPortFile,
  readOrCreateToken,
  repoKey,
} = require('./user-state');
const { applySessionUserSettings, applyInstallerUserSettings, readUserSettings, userSettingsPath } = require('./user-otel-settings');

const HOOK_FILE = 'user-state-bootstrap.js';

// Port allocation — twins of `install.ts` (`OTEL_PORT_MIN/MAX`, `PROBE_STEP`, `OTEL_MAX_PROBES`,
// `OTEL_FALLBACK_PORT_INSTALLER`). PROBE_STEP must stay coprime with OTEL_PORT_RANGE (40536 =
// 2^3 × 3^2 × 563) so the walk visits every port of the range once before repeating.
const OTEL_PORT_MIN = 25000;
const OTEL_PORT_MAX = 65535;
const OTEL_PORT_RANGE = OTEL_PORT_MAX - OTEL_PORT_MIN + 1;
const PROBE_STEP = 7919;
const OTEL_MAX_PROBES = 1000;
const OTEL_FALLBACK_PORT = 25317;

const SESSION_BUDGET_MS = 1000;

// Per-request timeout and attempts of the loopback round-trip probe. Installer mode keeps the
// installer's values; session mode is short so the budget holds.
const INSTALLER_PROBE_TIMEOUT_MS = 2000;
const SESSION_PROBE_TIMEOUT_MS = 250;
const ROUND_TRIP_ATTEMPTS = 3;
const ROUND_TRIP_RETRY_DELAY_MS = 20;

const LOCK_FILE = '.bootstrap.lock';
// A lock older than this is stale whatever its pid says: no bootstrap holds it for long.
const LOCK_STALE_MS = 30000;
const LOCK_POLL_MS = 25;
const INSTALLER_LOCK_WAIT_MS = 10000;
const SESSION_MIN_LOCK_WAIT_MS = 100;

// A `port.json` that the race winner is still writing reads as malformed for a moment.
const PORT_RACE_READ_ATTEMPTS = 10;
const PORT_RACE_READ_DELAY_MS = 10;

// Copied into `bin/` in this order; `version.json` last, so an interrupted copy reads as older.
const BIN_FILES = ['otel-receiver.js', 'otel-ensure-receiver.js', 'version.json'];

const LOGS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/logs$/;

// ---------------------------------------------------------------------------
// Pure decisions
// ---------------------------------------------------------------------------

/**
 * A usable port number (integer 1..65535), else `null`.
 * @param {*} value
 * @returns {number|null}
 */
function validPort(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= OTEL_PORT_MAX ? value : null;
}

/**
 * The port of an Artisyn loopback logs endpoint (`http://127.0.0.1:<n>/v1/logs`, `n` in the
 * allocation range), else `null`.
 * @param {*} value
 * @returns {number|null}
 */
function artisynLogsEndpointPort(value) {
  if (typeof value !== 'string') return null;
  const match = LOGS_ENDPOINT_RE.exec(value.trim());
  if (!match) return null;
  const port = Number(match[1]);
  return port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX ? port : null;
}

/**
 * The port candidate (FR-10.1), first match wins:
 *   0. `pin` — the `--otel-port` override (`otelPortPin`), when it is a usable port: `source: 'pin'`;
 *   1. the port of the user-level `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` when it is an Artisyn loopback
 *      endpoint (port in [25000, 65535]): `source: 'endpoint'`;
 *   2. the `i`-th candidate of the allocation walk:
 *      `25000 + ((origin + shift + i × 7919) mod 40536)`: `source: 'allocate'`.
 * Rules 0 and 1 give one fixed port and are not probed. Pure.
 * @param {{ pin?: *, userLogsEndpoint?: *, origin: number, shift: number, i: number }} input
 * @returns {{ source: 'pin'|'endpoint'|'allocate', port: number }}
 */
function chooseOtelPort(input) {
  const pin = validPort(input.pin);
  if (pin !== null) return { source: 'pin', port: pin };
  const fromEndpoint = artisynLogsEndpointPort(input.userLogsEndpoint);
  if (fromEndpoint !== null) return { source: 'endpoint', port: fromEndpoint };
  const offset = Number(input.origin) + Number(input.shift) + Number(input.i) * PROBE_STEP;
  return { source: 'allocate', port: OTEL_PORT_MIN + (((offset % OTEL_PORT_RANGE) + OTEL_PORT_RANGE) % OTEL_PORT_RANGE) };
}

/**
 * `MAJOR.MINOR.PATCH` (a pre-release / build suffix ignored) → `[major, minor, patch]`, else `null`.
 * @param {*} value
 * @returns {number[]|null}
 */
function parseVersion(value) {
  const match = typeof value === 'string' ? /^(\d+)\.(\d+)\.(\d+)/.exec(value.trim()) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** @param {number[]} a @param {number[]} b @returns {number} */
function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Whether this hook copies its receiver files into `bin/` (FR-10.4). Pure; first match wins:
 *   - the hook's own version is unreadable                          → `keep` (nothing to judge by)
 *   - `bin/version.json` is NEWER than the hook                       → `keep` (never downgrade,
 *     even when a file is missing — the newer hook repairs it)
 *   - `bin/` is incomplete, or its version is missing / unreadable    → `copy`
 *   - `bin/version.json` is OLDER than the hook                       → `copy`
 *   - otherwise (same version, complete)                              → `keep`
 * @param {string|null} binVersion
 * @param {boolean} filesComplete
 * @param {string|null} hookVersion
 * @returns {'copy'|'keep'}
 */
function binUpgradeDecision(binVersion, filesComplete, hookVersion) {
  const hook = parseVersion(hookVersion);
  if (!hook) return 'keep';
  const bin = parseVersion(binVersion);
  if (bin && compareVersions(bin, hook) > 0) return 'keep';
  if (!filesComplete || !bin) return 'copy';
  return compareVersions(bin, hook) < 0 ? 'copy' : 'keep';
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function sleepSync(ms) {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* spin */ }
  }
}

function delay(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function errorText(err) {
  return err && err.message ? err.message : String(err);
}

/** `process.kill(pid, 0)`: `false` only on ESRCH (or a non-positive pid). */
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !(err && err.code === 'ESRCH');
  }
}

/**
 * Write `content` to `file` atomically (sibling tmp + rename). Throws on failure, after removing
 * the tmp file.
 * @param {string} file
 * @param {string|Buffer} content
 */
function atomicWriteFile(file, content) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Port probe (twin of install.ts `isPortUsable`)
// ---------------------------------------------------------------------------

function closeServer(server) {
  return new Promise((resolve) => {
    try {
      server.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

async function probeBind(port) {
  const server = net.createServer();
  try {
    return await new Promise((resolve) => {
      server.on('error', () => resolve(false));
      server.listen({ host: '127.0.0.1', port }, () => resolve(true));
    });
  } catch {
    return false;
  } finally {
    await closeServer(server);
  }
}

function postProbe(port, body, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/probe',
      method: 'POST',
      timeout: timeoutMs,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk.toString(); });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
      res.on('error', () => resolve(null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.write(body);
    req.end();
  });
}

async function probeRoundTrip(port, timing) {
  const token = crypto.randomBytes(8).toString('hex');
  const server = http.createServer((req, res) => {
    let received = '';
    req.on('error', () => { /* the probe below reports it */ });
    req.on('data', (chunk) => { received += chunk.toString(); });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(received);
    });
  });
  try {
    const listening = await new Promise((resolve) => {
      server.on('error', () => resolve(false));
      server.listen({ host: '127.0.0.1', port }, () => resolve(true));
    });
    if (!listening) return false;
    const body = JSON.stringify({ probe: token });
    let reply = null;
    // Retried on a transport failure only: Windows resets the first connection to a port whose
    // previous listener (the bind probe) closed microseconds earlier.
    for (let attempt = 0; attempt < ROUND_TRIP_ATTEMPTS; attempt++) {
      const timeout = timing.deadline === null
        ? timing.requestTimeoutMs
        : Math.min(timing.requestTimeoutMs, timing.deadline - Date.now());
      if (timeout <= 0) break;
      reply = await postProbe(port, body, timeout);
      if (reply) break;
      await delay(ROUND_TRIP_RETRY_DELAY_MS);
    }
    return !!reply && reply.status === 200 && reply.body.includes(token);
  } catch {
    return false;
  } finally {
    await closeServer(server);
  }
}

async function isPortUsable(port, timing) {
  if (validPort(port) === null) return false;
  if (!(await probeBind(port))) return false;
  return probeRoundTrip(port, timing);
}

/**
 * Walk the allocation sequence until a usable port is found, the probe count runs out or (session
 * mode) the deadline passes. Installer mode falls back to `OTEL_FALLBACK_PORT`, as the installer did.
 * @param {{ deadline: number|null, requestTimeoutMs: number, fallback: boolean }} timing
 * @returns {Promise<number|null>}
 */
async function allocatePort(timing) {
  const origin = crypto.randomInt(0, OTEL_PORT_RANGE);
  const shift = crypto.randomInt(1000, 2001);
  for (let i = 0; i < OTEL_MAX_PROBES; i++) {
    if (timing.deadline !== null && Date.now() >= timing.deadline) return null;
    const { port } = chooseOtelPort({ origin, shift, i });
    if (await isPortUsable(port, timing)) return port;
  }
  return timing.fallback ? OTEL_FALLBACK_PORT : null;
}

// ---------------------------------------------------------------------------
// port.json
// ---------------------------------------------------------------------------

/**
 * Create `port.json` exclusively (`wx`). The loser of a race reads the winner's file.
 * @returns {{ port: number, created: boolean }}
 */
function createPortFile(port, stateOpts) {
  const file = stateFilePath('port', stateOpts);
  const body = JSON.stringify({ version: 1, port, allocatedAt: new Date().toISOString() }, null, 2) + '\n';
  try {
    fs.writeFileSync(file, body, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return { port, created: true };
  } catch (err) {
    if (!err || err.code !== 'EEXIST') throw err;
  }
  for (let attempt = 0; attempt < PORT_RACE_READ_ATTEMPTS; attempt++) {
    const winner = readPortFile(stateOpts);
    if (winner) return { port: winner.port, created: false };
    sleepSync(PORT_RACE_READ_DELAY_MS);
  }
  throw new Error(`${file} exists but is not a valid port file`);
}

// ---------------------------------------------------------------------------
// Lock
// ---------------------------------------------------------------------------

/**
 * Whether a lock body names a dead pid or is older than `LOCK_STALE_MS` (an unreadable body: by
 * the file's mtime).
 */
function isLockStale(lock, lockPath, now) {
  if (lock && Number.isInteger(lock.pid) && !isPidAlive(lock.pid)) return true;
  const startedAt = lock && typeof lock.startedAt === 'string' ? Date.parse(lock.startedAt) : NaN;
  if (!Number.isNaN(startedAt)) return now - startedAt > LOCK_STALE_MS;
  try {
    return now - fs.statSync(lockPath).mtimeMs > LOCK_STALE_MS;
  } catch {
    return true;
  }
}

/**
 * Take `~/.artisyn/otel/.bootstrap.lock` before `deadline`. A stale lock is taken over.
 * @returns {{ ok: true, release: () => void } | { ok: false, reason: string }}
 */
function acquireLock(stateDir, deadline) {
  const lockPath = path.join(stateDir, LOCK_FILE);
  const mine = { pid: process.pid, startedAt: new Date().toISOString(), version: getHookVersion() };
  const release = () => {
    try {
      const current = readJsonObject(lockPath);
      if (current && current.pid === mine.pid && current.startedAt === mine.startedAt) fs.unlinkSync(lockPath);
    } catch {
      // best-effort — a leftover lock goes stale
    }
  };
  for (;;) {
    try {
      fs.writeFileSync(lockPath, JSON.stringify(mine), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      return { ok: true, release };
    } catch (err) {
      if (!err || err.code !== 'EEXIST') return { ok: false, reason: `could not create ${lockPath}: ${errorText(err)}` };
    }
    let raw = null;
    try { raw = fs.readFileSync(lockPath, 'utf8'); } catch { /* vanished: retry at once */ }
    if (raw === null) continue;
    let lock = null;
    try { lock = JSON.parse(raw); } catch { /* still being written, or garbage: judged by mtime */ }
    if (isLockStale(lock, lockPath, Date.now())) {
      // Re-read right before removing it, so a lock another process just retook is left alone.
      let again = null;
      try { again = fs.readFileSync(lockPath, 'utf8'); } catch { /* gone */ }
      if (again === raw) {
        try { fs.unlinkSync(lockPath); } catch { /* someone else removed it */ }
      }
      continue;
    }
    if (Date.now() >= deadline) {
      const holder = lock && lock.pid !== undefined ? `pid ${lock.pid}` : 'another process';
      return { ok: false, reason: `${lockPath} is held by ${holder}` };
    }
    sleepSync(LOCK_POLL_MS);
  }
}

// ---------------------------------------------------------------------------
// repos.json
// ---------------------------------------------------------------------------

const REPO_COMPARED_FIELDS = ['hookVersion', 'uploader', 'otelDir', 'traces'];

/**
 * Upsert this repo's entry under the lock (FR-10.3): unknown top-level and entry fields are kept,
 * other entries are never touched, and the file is rewritten only when the entry is missing or a
 * compared field differs. Throws on a write failure.
 * @returns {'created'|'upgraded'|'unchanged'}
 */
function upsertRepoEntry(entry, stateOpts) {
  const file = stateFilePath('repos', stateOpts);
  const parsed = readJsonObject(file) || {};
  const repos = Array.isArray(parsed.repos) ? [...parsed.repos] : [];
  const index = repos.findIndex((r) => r && typeof r === 'object' && r.repoKey === entry.repoKey);
  let outcome;
  if (index >= 0) {
    const previous = repos[index];
    const same = REPO_COMPARED_FIELDS.every((field) =>
      (field === 'traces' ? (previous.traces === true) === entry.traces : previous[field] === entry[field]));
    if (same) return 'unchanged';
    repos[index] = {
      ...previous,
      ...entry,
      installedAt: typeof previous.installedAt === 'string' && previous.installedAt ? previous.installedAt : new Date().toISOString(),
    };
    outcome = 'upgraded';
  } else {
    repos.push({ ...entry, installedAt: new Date().toISOString() });
    outcome = 'created';
  }
  if (!atomicWriteJson(file, { ...parsed, version: 1, repos })) throw new Error(`could not write ${file}`);
  return outcome;
}

// ---------------------------------------------------------------------------
// bin/
// ---------------------------------------------------------------------------

/** @returns {{ version: string|null, complete: boolean }} */
function readBinState(binDir) {
  const complete = BIN_FILES.every((name) => {
    try {
      return fs.statSync(path.join(binDir, name)).isFile();
    } catch {
      return false;
    }
  });
  const parsed = readJsonObject(path.join(binDir, 'version.json'));
  return { version: parsed && typeof parsed.version === 'string' ? parsed.version : null, complete };
}

/**
 * Copy this hook's receiver files into `bin/` when `binUpgradeDecision` says so (checked here,
 * inside the lock). Throws on a copy failure.
 * @returns {'created'|'upgraded'|'unchanged'}
 */
function syncBin(stateOpts, hookVersion) {
  const binDir = stateFilePath('binDir', stateOpts);
  const state = readBinState(binDir);
  if (binUpgradeDecision(state.version, state.complete, hookVersion) !== 'copy') return 'unchanged';
  const existed = state.version !== null || state.complete;
  for (const name of BIN_FILES) {
    atomicWriteFile(path.join(binDir, name), fs.readFileSync(path.join(__dirname, name)));
  }
  return existed ? 'upgraded' : 'created';
}

// ---------------------------------------------------------------------------
// Config reads
// ---------------------------------------------------------------------------

/** `otelReceiverPort` of both repo-local config files (the ports this repo has on record). */
function recordedConfigPorts(root) {
  const ports = [];
  for (const name of ['log-hub.local.json', 'log-hub.json']) {
    const parsed = readJsonObject(path.join(root, '.artisyn', 'config', name));
    const port = parsed ? validPort(parsed.otelReceiverPort) : null;
    if (port !== null) ports.push(port);
  }
  return ports;
}

/** The user-level logs endpoint (`<claudeConfigDir>/settings.json`), or `undefined`. */
function userLogsEndpoint(env) {
  const read = readUserSettings(userSettingsPath(env));
  const userEnv = read.valid && read.existing.env && typeof read.existing.env === 'object' ? read.existing.env : {};
  return userEnv.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;
}

// ---------------------------------------------------------------------------
// The bootstrap
// ---------------------------------------------------------------------------

const STEP_FIXES = {
  'state-dir': 'make the home directory writable, or run the log-hub installer',
  port: 'run the log-hub installer (it allocates the port without a time limit), or pin one with its --otel-port',
  token: 'make ~/.artisyn/otel writable, or run the log-hub installer',
  lock: 'it is retried next session; if no Claude Code session or installer is running, delete ~/.artisyn/otel/.bootstrap.lock',
  repos: 'make ~/.artisyn/otel/repos.json writable, or run the log-hub installer',
  bin: 'make ~/.artisyn/otel/bin writable, or run the log-hub installer',
  'user-settings': 'run the log-hub installer, or add the OTEL keys to the user settings by hand',
};

/**
 * Create every missing piece of the per-user state (see the header). Never throws.
 * @param {{ cwd?: string|null, mode?: 'session'|'installer', budgetMs?: number, traces?: boolean,
 *   otelPortPin?: number, otelExisting?: 'proxy'|'keep'|'replace', signals?: Record<string, *>,
 *   sessionId?: string|null, config?: Record<string, *>, env?: Record<string, string|undefined>,
 *   homeDir?: string }} [opts]
 * @returns {Promise<{ ok: boolean, port: number|null, created: string[], upgraded: string[],
 *   warnings: Array<{step: string, message: string}>, settingsWritten: boolean,
 *   settingsSkippedReason?: 'foreign'|'managed'|'invalid-json'|'already-set', notes?: string[] }>}
 */
async function bootstrapUserState(opts = {}) {
  const mode = opts.mode === 'installer' ? 'installer' : 'session';
  const installer = mode === 'installer';
  const cwd = opts.cwd || process.cwd();
  const env = opts.env || process.env;
  const sessionId = typeof opts.sessionId === 'string' && opts.sessionId ? opts.sessionId : null;
  const start = Date.now();
  const budgetMs = typeof opts.budgetMs === 'number' && opts.budgetMs > 0 ? opts.budgetMs : SESSION_BUDGET_MS;
  const deadline = installer ? null : start + budgetMs;
  const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
  const result = { ok: false, port: null, created: [], upgraded: [], warnings: [], settingsWritten: false };
  let failed = false;

  const warn = (step, message, { failure = true } = {}) => {
    if (failure) failed = true;
    const fix = failure && STEP_FIXES[step] ? ` — fix: ${STEP_FIXES[step]}` : '';
    const full = `${message}${fix}`;
    result.warnings.push({ step, message: full });
    if (installer) return;
    try {
      if (claimSessionWarning(sessionId, `bootstrap-${step}`, cwd)) {
        hookLog(HOOK_FILE, sessionId, 'warn', `user-state bootstrap: ${step}: ${full}`, cwd);
      }
    } catch {
      // logging never fails the bootstrap
    }
  };

  try {
    const hookVersion = getHookVersion();
    const root = resolveInstalledRoot(cwd, { env });
    let config = opts.config;
    if (!config || typeof config !== 'object') {
      try {
        config = loadConfig(cwd, { sessionId });
      } catch {
        config = {};
      }
    }
    const traces = typeof opts.traces === 'boolean' ? opts.traces : config.otelTraces === true;
    const pin = validPort(opts.otelPortPin) !== null ? opts.otelPortPin : validPort(config.otelPortPin);

    // --- The state dir ---
    const stateDir = stateOpts.stateDir || otelStateDir(stateOpts.homeDir);
    try {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    } catch (err) {
      warn('state-dir', `could not create ${stateDir} (${errorText(err)}); this session uses the per-project OTEL receiver`);
      return result;
    }

    // --- port.json (FR-10.1) ---
    const existing = readPortFile(stateOpts);
    const previousPort = existing ? existing.port : null;
    try {
      if (existing) {
        result.port = existing.port;
        if (installer && pin !== null && pin !== existing.port) {
          if (!atomicWriteJson(stateFilePath('port', stateOpts), { version: 1, port: pin, allocatedAt: new Date().toISOString() })) {
            throw new Error(`could not rewrite ${stateFilePath('port', stateOpts)} with the pinned port ${pin}`);
          }
          result.port = pin;
          result.upgraded.push('port.json');
        }
      } else {
        const fixed = chooseOtelPort({ pin, userLogsEndpoint: userLogsEndpoint(env), origin: 0, shift: 0, i: 0 });
        const port = fixed.source !== 'allocate'
          ? fixed.port
          : await allocatePort({
            deadline,
            requestTimeoutMs: installer ? INSTALLER_PROBE_TIMEOUT_MS : SESSION_PROBE_TIMEOUT_MS,
            fallback: installer,
          });
        if (port === null) {
          warn('port', `no usable loopback port found within ${budgetMs} ms; this session uses the per-project OTEL receiver`);
        } else {
          const outcome = createPortFile(port, stateOpts);
          result.port = outcome.port;
          if (outcome.created) result.created.push('port.json');
        }
      }
    } catch (err) {
      warn('port', `could not create ${stateFilePath('port', stateOpts)} (${errorText(err)}); this session uses the per-project OTEL receiver`);
    }

    // --- token (FR-10.2) ---
    const tokenExisted = fs.existsSync(stateFilePath('token', stateOpts));
    const token = readOrCreateToken(stateOpts);
    if (token === null) {
      warn('token', `${stateFilePath('token', stateOpts)} is missing or malformed and could not be created`);
    } else if (!tokenExisted) {
      result.created.push('token');
    }

    // --- repos.json, bin/ and the user settings, under the lock ---
    const lockDeadline = installer
      ? Date.now() + INSTALLER_LOCK_WAIT_MS
      : Math.max(deadline, Date.now() + SESSION_MIN_LOCK_WAIT_MS);
    const lock = acquireLock(stateDir, lockDeadline);
    if (!lock.ok) {
      warn('lock', `${lock.reason}; repos.json, bin/ and the user OTEL settings were not checked`);
    } else {
      try {
        // repos.json (FR-10.3)
        try {
          const otelDir = resolveOtelDir(cwd, config);
          try { fs.mkdirSync(otelDir, { recursive: true }); } catch { /* the receiver reports a missing dir */ }
          const outcome = upsertRepoEntry({
            repoKey: repoKey(root),
            gitRoot: path.resolve(root),
            otelDir,
            uploader: path.join(__dirname, 'send-logs-hook.js'),
            traces,
            hookVersion: hookVersion || '',
          }, stateOpts);
          if (outcome === 'created') result.created.push('repos');
          else if (outcome === 'upgraded') result.upgraded.push('repos');
        } catch (err) {
          warn('repos', `could not update ${stateFilePath('repos', stateOpts)} (${errorText(err)})`);
        }

        // bin/ (FR-10.4)
        try {
          const outcome = syncBin(stateOpts, hookVersion);
          if (outcome === 'created') result.created.push('bin');
          else if (outcome === 'upgraded') result.upgraded.push('bin');
        } catch (err) {
          warn('bin', `could not copy the receiver into ${stateFilePath('binDir', stateOpts)} (${errorText(err)})`);
        }

        // The user-level OTEL settings (FR-10.5)
        if (result.port !== null) {
          const ownedPorts = new Set([result.port, ...recordedConfigPorts(root)]);
          if (previousPort !== null) ownedPorts.add(previousPort);
          const settings = installer
            ? applyInstallerUserSettings({
              port: result.port,
              ownedPorts,
              otelExisting: opts.otelExisting,
              signals: opts.signals,
              env,
              homeDir: stateOpts.homeDir,
            })
            : applySessionUserSettings({ port: result.port, traces, env, homeDir: stateOpts.homeDir, ownedPorts });
          result.settingsWritten = settings.written;
          if (settings.reason) result.settingsSkippedReason = settings.reason;
          result.created.push(...settings.created);
          if (settings.upgraded) result.upgraded.push(...settings.upgraded);
          if (settings.notes) result.notes = settings.notes;
          if (settings.error) {
            warn('user-settings', `could not write the OTEL keys to ${settings.label}: ${settings.error}`);
          } else if (!installer && (settings.reason === 'foreign' || settings.reason === 'invalid-json')) {
            warn('user-settings', settings.message, { failure: false });
          } else if (!installer && settings.written && settings.message) {
            try {
              hookLog(HOOK_FILE, sessionId, 'result', settings.message, cwd);
            } catch {
              // logging never fails the bootstrap
            }
          }
        }
      } finally {
        lock.release();
      }
    }
  } catch (err) {
    warn('bootstrap', `unexpected error: ${errorText(err)}`);
  }
  result.ok = result.port !== null && !failed;
  return result;
}

// ---------------------------------------------------------------------------
// CLI: `--installer`, plan on stdin, result on stdout
// ---------------------------------------------------------------------------

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

async function runCli(argv) {
  if (!argv.includes('--installer')) {
    process.stderr.write('usage: node user-state-bootstrap.js --installer  (plan JSON on stdin, result JSON on stdout)\n');
    return 2;
  }
  const raw = (await readStdin()).trim();
  const plan = raw ? JSON.parse(raw) : {};
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('the plan on stdin must be a JSON object');
  const result = await bootstrapUserState({
    mode: 'installer',
    cwd: typeof plan.cwd === 'string' && plan.cwd ? path.resolve(plan.cwd) : process.cwd(),
    traces: plan.traces === true,
    otelPortPin: validPort(plan.otelPortPin) !== null ? plan.otelPortPin : undefined,
    otelExisting: ['proxy', 'keep', 'replace'].includes(plan.otelExisting) ? plan.otelExisting : undefined,
    signals: plan.signals && typeof plan.signals === 'object' && !Array.isArray(plan.signals) ? plan.signals : undefined,
  });
  process.stdout.write(JSON.stringify(result) + '\n');
  return 0;
}

if (require.main === module) {
  exitIfSelfCheck(HOOK_FILE);
  runCli(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      process.stderr.write(`user-state-bootstrap: ${err && err.stack ? err.stack : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}

module.exports = {
  OTEL_PORT_MIN,
  OTEL_PORT_MAX,
  OTEL_PORT_RANGE,
  PROBE_STEP,
  OTEL_MAX_PROBES,
  OTEL_FALLBACK_PORT,
  SESSION_BUDGET_MS,
  LOCK_FILE,
  LOCK_STALE_MS,
  BIN_FILES,
  chooseOtelPort,
  binUpgradeDecision,
  parseVersion,
  isLockStale,
  bootstrapUserState,
};
