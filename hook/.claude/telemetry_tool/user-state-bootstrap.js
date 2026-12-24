#!/usr/bin/env node
'use strict';
/**
 * Claude Code Hook helper + CLI — the per-OS-user state bootstrap (hook 4.0.0, FR-10 / FR-15).
 *
 * The ONLY writer of the per-user state under `~/.artisyn/otel/`: `port.json`, `token`, this repo's
 * `repos.json` entry and `bin/`, plus (through `user-otel-settings.js`) the user-level OTEL keys,
 * `forward.json` and the DD-21 entry, and (hook 4.1.0, through `claimReceiverReplace` /
 * `recordReceiverReplaceResult`, called by `otel-register.js`) `receiver-replace.json`. Whatever
 * exists is reused; nothing is rewritten except a `bin/` that is older than this hook and, in
 * installer mode only, the re-pins below.
 *
 * Receiver replacement (hook 4.1.0, FR-8): a hook that finds the shared receiver running an older
 * version stops it and starts its own copy. `decideReceiverReplace` (pure) gates that per OS user:
 * at most one attempt per `RECEIVER_REPLACE_THROTTLE_MS`, and none after
 * `RECEIVER_REPLACE_MAX_FAILURES` failed attempts for the same `(receiverVersion, hookVersion)`.
 * The state file's read-decide-write runs under `.bootstrap.lock`.
 *
 * Read deny rules (hook 4.1.0, FR-6) — a per-project step, outside the lock, that runs whatever the
 * per-user steps did: the rules of `denyRuleStrings` (the receiver's registry, the installed root's
 * `.artisyn/config/log-hub.local.json`, both personal access token files) are merged into `permissions.deny` of
 * `.claude/settings.local.json` in the installed root and, in session mode, in the launch dir when
 * it lies inside the root or is a linked worktree of it (`denyRuleTargetDirs`). Merge only
 * (`mergeDenyReadRules`, pure): user rules and keys kept, nothing duplicated, a bad file left
 * byte-for-byte with one warning, no backup. Never `.claude/settings.json`, `.gitignore` or
 * `info/exclude`.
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
 *             notes?: string[] (installer mode: what the user settings step did, for the installer to print),
 *             denyRulesWritten: string[] (the `settings.local.json` files the deny-rule step changed) }
 *   `created` / `upgraded` name the pieces: `port.json`, `token`, `repos`, `bin`, `user-settings`,
 *   `forward.json`, `dd21`.
 *
 * CLI: `node user-state-bootstrap.js --installer` reads the plan
 * `{cwd, traces, otelPortPin?, otelExisting?, signals?}` as JSON on stdin and prints the result
 * JSON on stdout. Exit 0 = it ran (even with warnings); non-zero = it crashed.
 *
 * Lock: `~/.artisyn/otel/.bootstrap.lock` `{pid, startedAt, version}`, created with `wx`; it guards
 * the read-modify-write of `repos.json`, the `bin/` copy, the user settings write and
 * `receiver-replace.json`. A lock whose pid is dead or that is older than `LOCK_STALE_MS` is taken
 * over.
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
const { getGitRoot } = require('./git-context');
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

// Copied into `bin/` in this order: `core.js` first (the shared code both thin receiver entries
// require, hook 5.2.0), then the entries, `version.json` last, so an interrupted copy reads as older.
// A set without `core.js` (a 5.1.x-or-older standalone `bin/`) reads as incomplete.
const BIN_FILES = ['core.js', 'otel-receiver.js', 'otel-ensure-receiver.js', 'version.json'];

const LOGS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/logs$/;

// Replacing an older shared receiver (hook 4.1.0): one attempt per OS user per minute, and no more
// attempts after this many failures for the same (receiverVersion, hookVersion) pair.
const RECEIVER_REPLACE_THROTTLE_MS = 60000;
const RECEIVER_REPLACE_MAX_FAILURES = 3;
// How long a claim / record waits for `.bootstrap.lock`; a lock not taken counts as throttled.
const RECEIVER_REPLACE_LOCK_WAIT_MS = 300;
// Bound of the `failures` map (oldest keys dropped first) — versions only ever move on.
const RECEIVER_REPLACE_MAX_KEYS = 32;

// `Read` deny rules (hook 4.1.0, FR-6). The registry rule is cwd-independent (`~/` is the home dir).
const DENY_REGISTRY_READ_RULE = 'Read(~/.artisyn/otel/registry.json)';
// Where a repo's realtime key lives, relative to its installed root. Twin: `KEY_PATH_SEGMENTS` in
// otel-register.js (not imported: otel-register.js requires this module).
const DENY_KEY_PATH_SEGMENTS = ['.artisyn', 'config', 'log-hub.local.json'];
// The personal access token of the `loghub-api` skill (pat-connect.js): in `.artisyn/config/` of a
// repo, in `~/.artisyn/` outside one.
const PAT_FILE_NAME = 'log-hub-pat.local';
const DENY_HOME_PAT_READ_RULE = `Read(~/.artisyn/${PAT_FILE_NAME})`;
const LOCAL_SETTINGS_SEGMENTS = ['.claude', 'settings.local.json'];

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

/**
 * The `failures` key of one `(receiverVersion, hookVersion)` pair.
 * @param {*} receiverVersion
 * @param {*} hookVersion
 * @returns {string}
 */
function receiverReplaceKey(receiverVersion, hookVersion) {
  return `${String(receiverVersion)}|${String(hookVersion)}`;
}

/**
 * `receiver-replace.json` as read (anything unusable → the empty state):
 * `{lastAttemptAt: number (epoch ms, 0 = never), hookVersion: string, failures: {key: n}}`.
 * Pure.
 * @param {*} raw
 * @returns {{ lastAttemptAt: number, hookVersion: string, failures: Record<string, number> }}
 */
function normalizeReceiverReplaceState(raw) {
  const state = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const failures = {};
  if (state.failures && typeof state.failures === 'object' && !Array.isArray(state.failures)) {
    for (const [key, value] of Object.entries(state.failures)) {
      if (typeof value === 'number' && Number.isInteger(value) && value > 0) failures[key] = value;
    }
  }
  return {
    lastAttemptAt: typeof state.lastAttemptAt === 'number' && Number.isFinite(state.lastAttemptAt) && state.lastAttemptAt > 0
      ? state.lastAttemptAt : 0,
    hookVersion: typeof state.hookVersion === 'string' ? state.hookVersion : '',
    failures,
  };
}

/**
 * Whether this hook replaces the shared receiver now (hook 4.1.0, FR-8). Pure; first match wins:
 *   - either version is not `MAJOR.MINOR.PATCH`, or the receiver is not OLDER than the hook
 *     (same, newer or unknown)                                          → `skip-not-older`
 *   - `failures["<receiverVersion>|<hookVersion>"]` ≥ `RECEIVER_REPLACE_MAX_FAILURES` (3)
 *                                                                       → `skip-backoff`
 *   - the last attempt (any versions) was less than `RECEIVER_REPLACE_THROTTLE_MS` (60 s) ago
 *     (`0 ≤ now − lastAttemptAt < 60000`; a `lastAttemptAt` in the future does not throttle)
 *                                                                       → `skip-throttled`
 *   - otherwise                                                         → `replace`
 * `state` is the raw file content (normalised here, so `null` / garbage is the empty state).
 * @param {{ receiverVersion: *, hookVersion: *, state: *, now: number }} input
 * @returns {{ decision: 'replace'|'skip-not-older'|'skip-throttled'|'skip-backoff' }}
 */
function decideReceiverReplace(input) {
  const receiver = parseVersion(input.receiverVersion);
  const hook = parseVersion(input.hookVersion);
  if (!receiver || !hook || compareVersions(receiver, hook) >= 0) return { decision: 'skip-not-older' };
  const state = normalizeReceiverReplaceState(input.state);
  const failures = state.failures[receiverReplaceKey(input.receiverVersion, input.hookVersion)] || 0;
  if (failures >= RECEIVER_REPLACE_MAX_FAILURES) return { decision: 'skip-backoff' };
  const since = Number(input.now) - state.lastAttemptAt;
  if (state.lastAttemptAt > 0 && since >= 0 && since < RECEIVER_REPLACE_THROTTLE_MS) return { decision: 'skip-throttled' };
  return { decision: 'replace' };
}

/**
 * Claude Code's absolute-path form of `p` for a permission rule: `//` + the POSIX path without its
 * leading `/`; a Windows drive `D:\x\y` becomes `//d/x/y` (lower-case drive, as in the Claude Code
 * docs' example — the PoC showed the case does not matter). `null` for a relative / empty path.
 * @param {*} p
 * @returns {string|null}
 */
function absoluteRulePath(p) {
  if (typeof p !== 'string' || !p) return null;
  const slashed = p.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):\/(.*)$/.exec(slashed);
  if (drive) return `//${drive[1].toLowerCase()}/${drive[2].replace(/\/+/g, '/')}`;
  if (!slashed.startsWith('/')) return null;
  return `//${slashed.replace(/^\/+/, '').replace(/\/+/g, '/')}`;
}

/**
 * The `Read` deny rules for the files that hold or name a Log Hub secret: the shared receiver's
 * registry, the repo's `log-hub.local.json` (`keyPath`, absolute), and the personal access token
 * file in the home directory and next to `keyPath`. A relative / missing `keyPath` yields only the
 * two home rules.
 * Twin: the installer's uninstall rule-shape matcher (`isInstallerDenyRule` in `install.ts`), which
 * removes exactly these four shapes, for any repo path.
 * @param {*} keyPath
 * @returns {string[]}
 */
function denyRuleStrings(keyPath) {
  const abs = absoluteRulePath(keyPath);
  if (!abs) return [DENY_REGISTRY_READ_RULE, DENY_HOME_PAT_READ_RULE];
  return [
    DENY_REGISTRY_READ_RULE,
    `Read(${abs})`,
    DENY_HOME_PAT_READ_RULE,
    `Read(${abs.replace(/[^/]*$/, PAT_FILE_NAME)})`,
  ];
}

/**
 * Add the missing `rules` to `settings.permissions.deny` (appended in order, never duplicated);
 * every other key, the existing rules and their order are kept. A `permissions` that is not an
 * object or a `deny` that is not an array is left alone (`changed: false`, `invalid` names it) —
 * Claude Code would reject such a file, and the user's value is not ours to replace.
 * @param {*} settings - the parsed `settings.local.json` (a plain object)
 * @param {string[]} rules
 * @returns {{ next: Record<string, *>, changed: boolean, invalid?: string }}
 */
function mergeDenyReadRules(settings, rules) {
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const base = isObject(settings) ? settings : {};
  const permissions = base.permissions;
  if (permissions !== undefined && !isObject(permissions)) {
    return { next: base, changed: false, invalid: '"permissions" must be an object' };
  }
  const deny = permissions ? permissions.deny : undefined;
  if (deny !== undefined && !Array.isArray(deny)) {
    return { next: base, changed: false, invalid: '"permissions.deny" must be an array' };
  }
  const current = Array.isArray(deny) ? deny : [];
  const missing = [];
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (typeof rule === 'string' && rule && !current.includes(rule) && !missing.includes(rule)) missing.push(rule);
  }
  if (missing.length === 0) return { next: base, changed: false };
  return {
    next: { ...base, permissions: { ...(permissions || {}), deny: [...current, ...missing] } },
    changed: true,
  };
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
// receiver-replace.json (hook 4.1.0) — called by otel-register.js
// ---------------------------------------------------------------------------

/**
 * Run `fn(file)` on `receiver-replace.json` under `.bootstrap.lock` (short wait). Resolves
 * `{ok: false, reason}` when the lock is not taken or anything throws; never throws.
 * @template T
 * @param {{ homeDir?: string }} stateOpts
 * @param {(file: string) => T} fn
 * @returns {{ ok: true, value: T } | { ok: false, reason: string }}
 */
function withReceiverReplaceState(stateOpts, fn) {
  try {
    const lock = acquireLock(otelStateDir(stateOpts.homeDir), Date.now() + RECEIVER_REPLACE_LOCK_WAIT_MS);
    if (!lock.ok) return { ok: false, reason: lock.reason };
    try {
      return { ok: true, value: fn(stateFilePath('receiverReplace', stateOpts)) };
    } finally {
      lock.release();
    }
  } catch (err) {
    return { ok: false, reason: errorText(err) };
  }
}

/**
 * Claim the per-user slot of one receiver replacement: read `receiver-replace.json`, decide with
 * `decideReceiverReplace` and, on `replace`, record `lastAttemptAt` / `hookVersion` — all under
 * `.bootstrap.lock`. A lock that cannot be taken, a write that fails or any error counts as
 * `skip-throttled` (no replacement without a recorded attempt). Never throws.
 * @param {{ receiverVersion: *, hookVersion: *, now?: number, homeDir?: string }} opts
 * @returns {{ decision: 'replace'|'skip-not-older'|'skip-throttled'|'skip-backoff', reason?: string }}
 */
function claimReceiverReplace(opts) {
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const versions = { receiverVersion: opts.receiverVersion, hookVersion: opts.hookVersion, now };
  // Nothing to claim (and no lock to take) when the receiver is not older.
  if (decideReceiverReplace({ ...versions, state: null }).decision === 'skip-not-older') return { decision: 'skip-not-older' };
  const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
  const run = withReceiverReplaceState(stateOpts, (file) => {
    const raw = readJsonObject(file);
    const { decision } = decideReceiverReplace({ ...versions, state: raw });
    if (decision !== 'replace') return { decision };
    const state = normalizeReceiverReplaceState(raw);
    const next = { ...(raw || {}), lastAttemptAt: now, hookVersion: String(opts.hookVersion), failures: state.failures };
    if (!atomicWriteJson(file, next)) return { decision: 'skip-throttled', reason: `could not write ${file}` };
    return { decision: 'replace' };
  });
  return run.ok ? run.value : { decision: 'skip-throttled', reason: run.reason };
}

/**
 * Record the outcome of a replacement claimed with `claimReceiverReplace`: a failure adds one to
 * `failures["<receiverVersion>|<hookVersion>"]` (the back-off after `RECEIVER_REPLACE_MAX_FAILURES`),
 * a success clears that key. Under `.bootstrap.lock`; never throws.
 * @param {{ receiverVersion: *, hookVersion: *, success: boolean, homeDir?: string }} opts
 * @returns {boolean} whether the file was written
 */
function recordReceiverReplaceResult(opts) {
  const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
  const key = receiverReplaceKey(opts.receiverVersion, opts.hookVersion);
  const run = withReceiverReplaceState(stateOpts, (file) => {
    const raw = readJsonObject(file);
    const state = normalizeReceiverReplaceState(raw);
    const failures = { ...state.failures };
    if (opts.success) {
      if (!(key in failures)) return false;
      delete failures[key];
    } else {
      // Re-inserted last, so the bound below drops the oldest keys first.
      const count = (failures[key] || 0) + 1;
      delete failures[key];
      failures[key] = count;
      const keys = Object.keys(failures);
      for (let i = 0; i < keys.length - RECEIVER_REPLACE_MAX_KEYS; i++) delete failures[keys[i]];
    }
    return atomicWriteJson(file, { ...(raw || {}), lastAttemptAt: state.lastAttemptAt, hookVersion: state.hookVersion, failures });
  });
  return run.ok && run.value === true;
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
// `Read` deny rules in `.claude/settings.local.json` (hook 4.1.0, FR-6)
// ---------------------------------------------------------------------------

/** `path.relative`-based containment; case-insensitive on Windows. */
function relationOf(parent, child) {
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const rel = path.relative(norm(parent), norm(child));
  if (rel === '') return 'same';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return 'outside';
  return 'inside';
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The project dirs whose `.claude/settings.local.json` gets the deny rules: the installed root
 * always; in session mode also the launch dir (`CLAUDE_PROJECT_DIR`, else the hook's cwd) when it
 * differs from the root and lies inside it or is a linked worktree of the same repo (same git
 * common dir) — Claude Code on Windows applies only the launch dir's local settings (PoC
 * 2026-12-10). Any other launch dir gets nothing, so no `.claude/` is created in a foreign tree.
 * @param {{ root: string, installer: boolean, cwd: string, env: Record<string, string|undefined> }} input
 * @returns {string[]}
 */
function denyRuleTargetDirs(input) {
  const dirs = [path.resolve(input.root)];
  if (input.installer) return dirs;
  const projectDir = typeof input.env.CLAUDE_PROJECT_DIR === 'string' ? input.env.CLAUDE_PROJECT_DIR.trim() : '';
  const launch = path.resolve(projectDir || input.cwd);
  const relation = relationOf(input.root, launch);
  if (relation === 'same' || !isDirectory(launch)) return dirs;
  if (relation === 'inside' || relationOf(input.root, getGitRoot(launch)) === 'same') dirs.push(launch);
  return dirs;
}

/**
 * Merge `rules` into one `settings.local.json`. A missing file is created (with its `.claude/`); an
 * unreadable / unparsable / wrongly-shaped file is left byte-for-byte. No backup file: the change
 * is an additive merge of a few strings, and a backup would litter subdirectory / worktree launch
 * dirs with files no uninstall removes. Throws on an I/O failure of the write.
 * @param {string} file
 * @param {string[]} rules
 * @returns {{ status: 'written'|'unchanged'|'invalid', reason?: string }}
 */
function ensureDenyRulesInFile(file, rules) {
  const read = readUserSettings(file);
  if (!read.valid) return { status: 'invalid', reason: read.raw === null ? 'it could not be read' : 'it is not a valid JSON object' };
  const merged = mergeDenyReadRules(read.existing, rules);
  if (merged.invalid) return { status: 'invalid', reason: merged.invalid };
  if (!merged.changed) return { status: 'unchanged' };
  atomicWriteFile(file, JSON.stringify(merged.next, null, 2) + '\n');
  return { status: 'written' };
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
 *   settingsSkippedReason?: 'foreign'|'managed'|'invalid-json'|'already-set', notes?: string[],
 *   denyRulesWritten: string[] }>}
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
  const result = { ok: false, port: null, created: [], upgraded: [], warnings: [], settingsWritten: false, denyRulesWritten: [] };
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
  } finally {
    // Runs whatever the per-user steps did (an early return, a failure or a used-up budget): it is
    // per-project, outside `.bootstrap.lock`, and costs a few `stat`s and at most two small writes.
    ensureDenyRules({ cwd, env, installer, sessionId, result, warn });
  }
  result.ok = result.port !== null && !failed;
  return result;
}

/**
 * The deny-rule step (FR-6): the rules of `denyRuleStrings` into
 * `.claude/settings.local.json` of each `denyRuleTargetDirs` dir — never `.claude/settings.json`,
 * never `.gitignore` / `info/exclude`. Fail-soft: a bad file or a failed write is one warning
 * (non-failure: it does not change `result.ok`). Never throws.
 * @param {{ cwd: string, env: Record<string, string|undefined>, installer: boolean,
 *   sessionId: string|null, result: { denyRulesWritten?: string[] },
 *   warn: (step: string, message: string, opts?: { failure?: boolean }) => void }} ctx
 */
function ensureDenyRules(ctx) {
  const { cwd, env, installer, sessionId, result, warn } = ctx;
  try {
    const root = resolveInstalledRoot(cwd, { env });
    const rules = denyRuleStrings(path.resolve(root, ...DENY_KEY_PATH_SEGMENTS));
    const written = [];
    for (const dir of denyRuleTargetDirs({ root, installer, cwd, env })) {
      const file = path.join(dir, ...LOCAL_SETTINGS_SEGMENTS);
      try {
        const outcome = ensureDenyRulesInFile(file, rules);
        if (outcome.status === 'written') {
          written.push(file);
        } else if (outcome.status === 'invalid') {
          warn('deny-rules', `${file} was left unchanged because ${outcome.reason}, so the Read deny rules for the `
            + 'Log Hub key and token files were not added — fix: correct the file (or delete it), the next session adds them', { failure: false });
        }
      } catch (err) {
        warn('deny-rules', `could not write the Read deny rules to ${file} (${errorText(err)}) — fix: make the file `
          + 'writable, the next session retries', { failure: false });
      }
    }
    result.denyRulesWritten = written;
    if (!installer && written.length > 0) {
      try {
        hookLog(HOOK_FILE, sessionId, 'result', `deny rules: added Read deny rules for the Log Hub key and token files to ${written.join(', ')}`, cwd);
      } catch {
        // logging never fails the bootstrap
      }
    }
  } catch (err) {
    warn('deny-rules', `unexpected error: ${errorText(err)}`, { failure: false });
  }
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

/**
 * The CLI start. The hook build ships this module inside core.js (other modules require it), so
 * the shipped user-state-bootstrap.js is a generated thin entry that calls this exported main().
 */
function main() {
  exitIfSelfCheck(HOOK_FILE);
  runCli(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      process.stderr.write(`user-state-bootstrap: ${err && err.stack ? err.stack : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}

if (require.main === module) main();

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
  RECEIVER_REPLACE_THROTTLE_MS,
  RECEIVER_REPLACE_MAX_FAILURES,
  chooseOtelPort,
  binUpgradeDecision,
  parseVersion,
  isLockStale,
  acquireLock,
  DENY_REGISTRY_READ_RULE,
  PAT_FILE_NAME,
  decideReceiverReplace,
  claimReceiverReplace,
  recordReceiverReplaceResult,
  denyRuleStrings,
  mergeDenyReadRules,
  bootstrapUserState,
  main,
};
