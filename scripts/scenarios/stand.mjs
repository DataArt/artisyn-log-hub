// Lifecycle of one scenario stand process (impl-plan DD C1-C4).
//
// startStand({ mode }):
//   1. drops expired, labelled scn_* schemas (older than 6 h; labels in tmp/scenarios/schemas.json,
//      since pg_namespace carries no creation time);
//   2. CREATE SCHEMA scn_<mode>_<8 hex> and labels it;
//   3. picks a free port, prepares tmp/scenarios/run-<runId>/<mode>/ (no .env there);
//   4. spawns `node tmp/scenarios/stand/index.js` with the mode env from tests/scenarios/modes.ts —
//      the stand migrates its own schema via initializeDatabase + E2E_DB_SCHEMA;
//   5. waits for GET /health;
//   6. for a `restartOnce` mode (D, impl-plan 2026-11-05 DD 22): stops the process and spawns it
//      again on the same schema and port, then waits for /health again — so the scenarios see a
//      stand that has already started twice (the second strict-managed start must send no email).
//      Mode E (cognito-oauth) restarts too: between the starts the stand demotes the bootstrap
//      admin to `user` and gives it an API key (seedModeEPromotion), so the second start runs the
//      promotion path of the first-admin bootstrap (impl-plan 2026-12-03-cognito-sso-auth, AC12).
// Modes D and E also get a per-run bootstrap admin address, returned as `adminEmail`.
// Mode E runs the mock OIDC provider (tests/scenarios/helpers/mock-oidc.ts) in this process, started
// before the stand and stopped with it; returned as `oidc` ({ url, issuer, clientId, clientSecret }).
// stopStand(stand): killTree, then DROP SCHEMA ... CASCADE and the label is removed.
//
// A scenario that needs its own server starts (tests/scenarios/helpers/own-stand.ts) calls
// startStand({ mode, extraEnv, ownerRunDir }) from its Playwright worker and restartStand(stand,
// { extraEnv }) to start it again on the same schema and port. Such a stand leaves a record under
// `<ownerRunDir>/own-stands/`, so stopStand() of the runner's stand also ends the ones whose worker
// died before it could.
//
// coverage (SCENARIOS_COVERAGE=1, DD L1): the stand runs with NODE_V8_COVERAGE=
// tmp/coverage/scenarios-<runId>/<mode>/v8 and the coverage-flush.cjs preload; stopStand() asks it to
// flush (v8.takeCoverage) before the hard kill, and reportStandCoverage() turns the raw profiles into
// an istanbul coverage-final.json for server/src/** through the bundle's source map (ncc -s).
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { killTree } from '../../.claude/skills/big-prod-e2e-test/scripts/lib/proc.mjs';
import {
  DEFAULT_DATABASE_URL,
  DEFAULT_MAILPIT_SMTP,
  MODES,
  SCENARIO_EMAIL_DOMAIN,
  standEnv,
  standUrl,
} from '../../tests/scenarios/modes.ts';
import { startMockOidc } from '../../tests/scenarios/helpers/mock-oidc.ts';
import { scaled, timeoutScale } from '../../tests/timeout-scale.ts';
import { ROOT, SCENARIOS_TMP, STAND_DIR } from './build-stand.mjs';

export const SCHEMA_LABELS_FILE = path.join(SCENARIOS_TMP, 'schemas.json');
/** Labels of the stands scenarios start for themselves: another process, so a file of its own. */
export const OWN_STAND_LABELS_FILE = path.join(SCENARIOS_TMP, 'schemas-own.json');
export const ORPHAN_SCHEMA_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const HEALTH_TIMEOUT_MS = 120_000;
export const COVERAGE_ROOT = path.join(ROOT, 'tmp', 'coverage');
export const COVERAGE_FLUSH_TIMEOUT_MS = 15_000;
const COVERAGE_PRELOAD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'coverage-flush.cjs');
const PROFILING_PRELOAD = path.join(ROOT, 'server', 'profiling', 'probe.cjs');

const SCHEMA_NAME_RE = /^scn_[abcde]_[0-9a-f]{8}$/;

/** OS variables the stand process inherits; everything app-related comes from standEnv(). */
const PASSTHROUGH_ENV = [
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'LANG', 'TZ',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
];

/** `scn_<mode>_<8 hex>` (DD C3). `randomHex` is injectable for tests. */
export function schemaName(mode, randomHex = () => crypto.randomBytes(4).toString('hex')) {
  if (!MODES[mode]) throw new Error(`Unknown stand mode "${mode}"`);
  const name = `scn_${mode}_${randomHex()}`;
  assertSchemaName(name);
  return name;
}

/** Schema names are interpolated into DDL, so only the exact generated shape is accepted. */
export function assertSchemaName(name) {
  if (!SCHEMA_NAME_RE.test(name)) throw new Error(`Refusing unexpected schema name "${name}"`);
}

/** Copies the OS essentials of `source` (case-insensitive keys, as on Windows). */
export function passthroughEnv(source = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && PASSTHROUGH_ENV.includes(key.toUpperCase())) out[key] = value;
  }
  return out;
}

export function readSchemaLabels(file = SCHEMA_LABELS_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeSchemaLabels(labels, file = SCHEMA_LABELS_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(labels, null, 2)}\n`, 'utf8');
}

function updateLabels(file, mutate) {
  const labels = readSchemaLabels(file);
  mutate(labels);
  writeSchemaLabels(labels, file);
}

/** Labelled schemas whose createdAt is older than maxAgeMs (or unreadable). */
export function selectExpiredSchemas(labels, now = Date.now(), maxAgeMs = ORPHAN_SCHEMA_MAX_AGE_MS) {
  return Object.entries(labels)
    .filter(([name, label]) => {
      if (!SCHEMA_NAME_RE.test(name)) return false;
      const created = Date.parse(label && label.createdAt);
      return !Number.isFinite(created) || now - created > maxAgeMs;
    })
    .map(([name]) => name)
    .sort();
}

/**
 * Drops every expired labelled schema through `query(sql)` and removes its label. Unlabelled
 * scn_* schemas are left alone: their age is unknown and they may belong to a live run.
 * Returns the dropped names.
 */
export async function dropExpiredSchemas({ query, labelsFile = SCHEMA_LABELS_FILE, now = Date.now(), maxAgeMs }) {
  const expired = selectExpiredSchemas(readSchemaLabels(labelsFile), now, maxAgeMs);
  for (const name of expired) {
    await query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
    updateLabels(labelsFile, (labels) => {
      delete labels[name];
    });
  }
  return expired;
}

/** A stand's run dir name under tmp/scenarios: `run-<yyyyMMddHHmmss UTC>-<4 hex>` (startStand's runId). */
const RUN_DIR_RE = /^run-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})-[0-9a-f]{4}$/;

/**
 * Run dirs (stand log, upload queue, export staging) older than `maxAgeMs` — the same age as an
 * orphan schema. Only names of the exact `run-<runId>` shape are ever selected.
 */
export function selectExpiredRunDirs(names, now = Date.now(), maxAgeMs = ORPHAN_SCHEMA_MAX_AGE_MS) {
  return names
    .filter((name) => {
      const m = RUN_DIR_RE.exec(name);
      if (!m) return false;
      const created = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
      return now - created > maxAgeMs;
    })
    .sort();
}

/**
 * Deletes the expired run dirs directly under `root` (tmp/scenarios by default). The stands never
 * deleted their run dir, so they piled up (≈ 16 MB each, 605 of them by 2026-12-08). A dir of a
 * live run is younger than the age limit and stays. Returns the removed names.
 */
export function removeExpiredRunDirs({ root = SCENARIOS_TMP, now = Date.now(), maxAgeMs } = {}) {
  if (!fs.existsSync(root)) return [];
  const expired = selectExpiredRunDirs(fs.readdirSync(root), now, maxAgeMs);
  for (const name of expired) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  return expired;
}

/** Most stand processes `SCENARIOS_STAND_WORKERS` may ask for: the stand's 8-CPU budget. */
export const MAX_STAND_WORKERS = 8;

/**
 * The stand's process count from `SCENARIOS_STAND_WORKERS`: unset or empty → 1 (one process, no
 * cluster); an integer 1…{@link MAX_STAND_WORKERS} → that many cluster workers. Anything else
 * throws, so a typo never silently runs a different stand.
 */
export function standWorkerCount(raw) {
  const value = (raw ?? '').trim();
  if (value === '') return 1;
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(n >= 1 && n <= MAX_STAND_WORKERS)) {
    throw new Error(`SCENARIOS_STAND_WORKERS must be an integer 1..${MAX_STAND_WORKERS}, got "${value}"`);
  }
  return n;
}

/** Where a coverage stand writes: raw V8 profiles in `v8/`, the c8 report next to them (DD L1). */
export function standCoverageDir(runId, mode, root = COVERAGE_ROOT) {
  return path.join(root, `scenarios-${runId}`, mode);
}

/** Below the ephemeral ranges of Windows (49152+), macOS (49152+) and Linux (32768+). */
const RESTART_PORT_MIN = 20_000;
const RESTART_PORT_COUNT = 10_000;

/**
 * A free port for a stand that a scenario restarts: outside the ephemeral ranges, so no outgoing
 * connection of the parallel suite can be given it while the stand is down.
 */
export async function freeRestartPort() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const port = RESTART_PORT_MIN + crypto.randomInt(RESTART_PORT_COUNT);
    if (await canListen(port)) return port;
  }
  throw new Error('No free port for a restartable stand');
}

/** A port the OS reports free right now (listen(0), then close). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function withPool(databaseUrl, fn) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  try {
    return await fn((sql) => pool.query(sql));
  } finally {
    await pool.end();
  }
}

function tail(file, lines = 40) {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return '(no log)';
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(url, child, logFile, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Stand exited (${child.exitCode ?? child.signalCode}) before /health answered.\n${tail(logFile)}`);
    }
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err.message;
    }
    await delay(250);
  }
  throw new Error(`Stand did not answer ${url}/health within ${timeoutMs} ms (${lastError}).\n${tail(logFile)}`);
}

export const HEALTH_PROBE_TIMEOUT_MS = 5000;

/**
 * One-shot liveness check of a running stand (between two Playwright invocations on it): the
 * stand process is still alive and a single GET /health answers 2xx within `timeoutMs`. Unlike
 * the start-up wait it never retries. Returns `{ ok: true }` or `{ ok: false, reason }`.
 */
export async function probeStandHealth(stand, timeoutMs = scaled(HEALTH_PROBE_TIMEOUT_MS)) {
  const child = stand.child;
  if (child && (child.exitCode !== null || child.signalCode !== null)) {
    return { ok: false, reason: `stand process exited (${child.exitCode ?? child.signalCode})` };
  }
  try {
    const res = await fetch(`${stand.url}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) return { ok: true };
    return { ok: false, reason: `/health answered HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, reason: `/health failed: ${err.message}` };
  }
}

/** The per-run strict-managed bootstrap admin of a mode-D stand (ADMIN_CONTACT_EMAIL). */
export function modeDAdminEmail(runId) {
  return modeAdminEmail('d', runId);
}

/**
 * The per-run bootstrap admin (ADMIN_CONTACT_EMAIL) of a mode-D (strict-managed) or mode-E
 * (cognito-oauth) stand; null in the other modes.
 */
export function modeAdminEmail(mode, runId) {
  if (mode !== 'd' && mode !== 'e') return null;
  return `admin-${mode}-${String(runId).toLowerCase()}@${SCENARIO_EMAIL_DOMAIN}`;
}

/** Name of the API key seedModeEPromotion gives the demoted bootstrap admin. */
export const MODE_E_SEED_KEY_NAME = 'scn-bootstrap-seed';

/** The per-run OAuth client of a mode-E stand's mock OIDC provider. */
export function modeECognitoClient(randomHex = (n) => crypto.randomBytes(n).toString('hex')) {
  return { clientId: `scn-client-${randomHex(6)}`, clientSecret: `scn-secret-${randomHex(24)}` };
}

/**
 * SQL that seedModeEPromotion runs on the stand's schema between the two starts of mode E: the
 * account the first start inserted as admin becomes a plain `user` holding one API key, so the
 * second start must promote it and delete the key (AC12). `$1` is the bootstrap email.
 */
export function modeEPromotionSeedSql(schema) {
  assertSchemaName(schema);
  return {
    demote: `UPDATE "${schema}".users SET role = 'user' WHERE lower(email) = $1 RETURNING id`,
    key:
      `INSERT INTO "${schema}".api_keys (user_id, name, slug, key_hash) ` +
      `VALUES ($1, '${MODE_E_SEED_KEY_NAME}', 'scnsed', 'scn-seed-not-a-real-hash')`,
  };
}

/** Mode E between the starts: demote the bootstrap admin and give it an API key (direct SQL). */
async function seedModeEPromotion(databaseUrl, schema, adminEmail) {
  const sql = modeEPromotionSeedSql(schema);
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const demoted = await pool.query(sql.demote, [adminEmail.toLowerCase()]);
    if (demoted.rowCount !== 1) {
      throw new Error(`mode e: the first start did not create the bootstrap admin ${adminEmail} in ${schema}`);
    }
    await pool.query(sql.key, [demoted.rows[0].id]);
  } finally {
    await pool.end();
  }
}

/** Spawns the stand entry with its log appended to `logFile` (`flags` 'w' for the first start). */
async function spawnStand(nodeArgs, { runDir, env, logFile, flags }) {
  const log = fs.openSync(logFile, flags);
  let child;
  try {
    child = spawn(process.execPath, nodeArgs, {
      cwd: runDir,
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', log, log],
    });
  } finally {
    fs.closeSync(log);
  }
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  return child;
}

/** The process env of a stand: its base env with `extraEnv` on top; a null or undefined value unsets. */
export function mergeStandEnv(baseEnv, extraEnv = {}) {
  const env = { ...baseEnv };
  for (const [name, value] of Object.entries(extraEnv)) {
    if (value === undefined || value === null) delete env[name];
    else env[name] = value;
  }
  return env;
}

const OWN_STANDS_DIR = 'own-stands';

/** Starts the stand's process and waits for /health. `flags`: 'w' starts a new log, 'a' appends. */
async function launchStand(stand, flags) {
  const { nodeArgs, baseEnv, extraEnv, healthTimeoutMs } = stand.launch;
  const env = mergeStandEnv(baseEnv, extraEnv);
  // The profiling mode, as the image's launcher (server/profiling/start.sh) turns it on.
  const preload = env.LOGHUB_PROFILING === '1' ? ['--require', PROFILING_PRELOAD] : [];
  stand.child = await spawnStand([...preload, ...nodeArgs], {
    runDir: stand.runDir,
    env,
    logFile: stand.logFile,
    flags,
  });
  stand.pid = stand.child.pid;
  if (stand.recordFile) {
    fs.mkdirSync(path.dirname(stand.recordFile), { recursive: true });
    fs.writeFileSync(stand.recordFile, JSON.stringify({ pid: stand.pid, schema: stand.schema }), 'utf8');
  }
  await waitForHealth(stand.url, stand.child, stand.logFile, healthTimeoutMs);
}

/**
 * Stops the stand's process and starts it again on the same schema, port and run dir. `extraEnv`
 * replaces the env values given before; without it they stay. When the new process does not become
 * healthy this throws with the end of its log, and the schema stays, so the stand can be restarted
 * again with other values.
 */
export async function restartStand(stand, { extraEnv } = {}) {
  if (extraEnv !== undefined) stand.launch.extraEnv = extraEnv;
  if (stand.coverageDir) {
    // Keep the old process's coverage, then clear the flush handshake for the new one.
    await flushStandCoverage(stand);
    fs.rmSync(path.join(stand.coverageDir, 'flush'), { force: true });
    fs.rmSync(path.join(stand.coverageDir, 'flush.done'), { force: true });
  }
  await stopProcess(stand.child);
  await waitPortFree(stand.port);
  fs.appendFileSync(stand.logFile, `\n[stand] restarting mode ${stand.mode} on schema ${stand.schema}\n`, 'utf8');
  await launchStand(stand, 'a');
}

/**
 * Ends the stands that scenarios started for themselves next to `stand` and did not stop, because
 * their Playwright worker was killed. Returns their schemas.
 */
async function stopLeftoverOwnStands(stand) {
  const dir = path.join(stand.runDir, OWN_STANDS_DIR);
  if (!fs.existsSync(dir)) return [];
  const schemas = [];
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const { pid, schema } = JSON.parse(fs.readFileSync(file, 'utf8'));
    killTree(pid);
    await dropSchema(stand.databaseUrl, schema, OWN_STAND_LABELS_FILE);
    fs.rmSync(file, { force: true });
    schemas.push(schema);
  }
  return schemas;
}

/**
 * Starts a stand for `mode`. Returns { mode, url, port, schema, runId, runDir, logFile, pid, child,
 * adminEmail, oidc, mockOidc } (`adminEmail` is null outside modes D and E; `oidc` / `mockOidc` are
 * null outside mode E). `extraEnv` goes on top of the mode's env (null unsets a variable).
 * `ownerRunDir`: the run dir of the runner's stand, for a stand that a scenario starts for itself.
 * `heapMb`: the V8 heap limit of the server process and of its extraction thread. The default is
 * 4 GB (Node's own is far lower on some hosts): the parallel suite holds many sessions in flight;
 * the budget of the whole stand is ~16 GB.
 * On any failure after CREATE SCHEMA the process is killed and the schema dropped before rethrowing.
 */
export async function startStand({
  mode,
  runId = `${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}`,
  databaseUrl = process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
  mailpitSmtp = process.env.MAILPIT_SMTP || DEFAULT_MAILPIT_SMTP,
  coverage = process.env.SCENARIOS_COVERAGE === '1',
  standDir = STAND_DIR,
  // `index.js` of the built (ncc) stand; `main.js` of the warm dev stand's server/dist-scn (--dev).
  entryFile = 'index.js',
  extraEnv = {},
  ownerRunDir = null,
  labelsFile = ownerRunDir ? OWN_STAND_LABELS_FILE : SCHEMA_LABELS_FILE,
  healthTimeoutMs = scaled(HEALTH_TIMEOUT_MS),
  heapMb = 4096,
} = {}) {
  if (!MODES[mode]) throw new Error(`Unknown stand mode "${mode}"`);
  const entry = path.join(standDir, entryFile);
  if (!fs.existsSync(entry)) throw new Error(`${entry} not found — run scripts/scenarios/build-stand.mjs first`);

  const schema = schemaName(mode);
  await withPool(databaseUrl, async (query) => {
    const dropped = await dropExpiredSchemas({ query, labelsFile });
    if (dropped.length) process.stderr.write(`[stand] dropped expired schemas: ${dropped.join(', ')}\n`);
    const removed = removeExpiredRunDirs();
    if (removed.length) process.stderr.write(`[stand] removed ${removed.length} expired run dir(s) under tmp/scenarios\n`);
    await query(`CREATE SCHEMA "${schema}"`);
  });
  updateLabels(labelsFile, (labels) => {
    labels[schema] = { createdAt: new Date().toISOString(), mode, runId };
  });

  let stand = null;
  let mockOidc = null;
  try {
    const port = ownerRunDir ? await freeRestartPort() : await freePort();
    const url = standUrl(port);
    const runDir = path.join(SCENARIOS_TMP, `run-${runId}`, mode);
    fs.mkdirSync(runDir, { recursive: true });
    const adminEmail = modeAdminEmail(mode, runId);
    let oidc = null;
    if (MODES[mode].needsMockOidc) {
      const client = modeECognitoClient();
      mockOidc = await startMockOidc(client);
      oidc = { url: mockOidc.url, issuer: mockOidc.issuer, clientId: client.clientId, clientSecret: client.clientSecret };
    }
    const baseEnv = {
      ...passthroughEnv(),
      ...standEnv({
        mode,
        port,
        databaseUrl,
        schema,
        runDir,
        joinPath: path.join,
        sessionSecret: mode === 'b' || mode === 'd' || mode === 'e' ? crypto.randomBytes(48).toString('hex') : undefined,
        mailpitSmtp,
        adminContactEmail: adminEmail ?? undefined,
        timeoutScale: timeoutScale(),
        cognito: oidc
          ? { issuer: oidc.issuer, domain: oidc.url, clientId: oidc.clientId, clientSecret: oidc.clientSecret }
          : undefined,
      }),
    };
    let coverageDir = null;
    if (coverage) {
      coverageDir = standCoverageDir(runId, mode);
      fs.rmSync(coverageDir, { recursive: true, force: true });
      fs.mkdirSync(path.join(coverageDir, 'v8'), { recursive: true });
      baseEnv.NODE_V8_COVERAGE = path.join(coverageDir, 'v8');
      baseEnv.STAND_COVERAGE_FLUSH_FILE = path.join(coverageDir, 'flush');
    }
    // Opt-in cluster stand (SCENARIOS_STAND_WORKERS > 1): the production cluster mode, so the
    // upload queue, the drains and the requests spread over several processes. Unset or 1 keeps
    // the single process.
    const standWorkers = standWorkerCount(process.env.SCENARIOS_STAND_WORKERS);
    if (standWorkers > 1) {
      baseEnv.CLUSTER_MODE = 'primary';
      baseEnv.LOGHUB_WORKERS = String(standWorkers);
    }
    const heapArgs = [`--max-old-space-size=${heapMb}`];
    const nodeArgs = coverage ? [...heapArgs, '--require', COVERAGE_PRELOAD, entry] : [...heapArgs, entry];

    const logFile = path.join(runDir, 'stand.log');
    stand = {
      mode, url, port, schema, runId, runDir, logFile, pid: null, child: null, databaseUrl, labelsFile, coverageDir, adminEmail,
      oidc, mockOidc,
      // public/static the stand serves: tmp/scenarios/stand/… for the built stand, server/dist-scn/… with --dev.
      staticDir: path.join(standDir, 'public', 'static'),
      entry,
      launch: { nodeArgs, baseEnv, extraEnv, healthTimeoutMs },
      recordFile: ownerRunDir ? path.join(ownerRunDir, OWN_STANDS_DIR, `${schema}.json`) : null,
    };
    await launchStand(stand, 'w');
    if (MODES[mode].restartOnce) {
      // Seed while the first process still holds the port: a DB connection opened after it is freed
      // can be handed that very port as its ephemeral local port by Windows, and its TIME_WAIT then
      // fails the second start with EADDRINUSE. The first process only reads the admin at startup.
      if (mode === 'e') {
        await seedModeEPromotion(databaseUrl, schema, adminEmail);
        fs.appendFileSync(logFile, `\n[stand] restartOnce: demoted ${adminEmail} to user with API key ${MODE_E_SEED_KEY_NAME}\n`, 'utf8');
      }
      await restartStand(stand);
    }
    return stand;
  } catch (err) {
    if (stand?.child) await stopProcess(stand.child);
    if (mockOidc) await mockOidc.stop().catch(() => {});
    await dropSchema(databaseUrl, schema, labelsFile).catch(() => {});
    if (stand?.recordFile) fs.rmSync(stand.recordFile, { force: true });
    throw err;
  }
}

/** Whether `port` can be listened on now, as the stand listens (all interfaces). */
function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, () => srv.close(() => resolve(true)));
  });
}

/** Waits (up to `timeoutMs`) until `port` can be listened on again. */
async function waitPortFree(port, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await canListen(port)) || Date.now() >= deadline) return;
    await delay(100);
  }
}

async function stopProcess(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  killTree(child.pid);
  await Promise.race([exited, delay(10_000)]);
}

/** Kills the stand's process tree, as a crash would end it. The schema stays: restartStand starts it again. */
export async function killStand(stand) {
  if (stand.coverageDir) await flushStandCoverage(stand);
  await stopProcess(stand.child);
}

async function dropSchema(databaseUrl, schema, labelsFile) {
  assertSchemaName(schema);
  await withPool(databaseUrl, (query) => query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
  updateLabels(labelsFile, (labels) => {
    delete labels[schema];
  });
}

/**
 * Asks a coverage stand to write its V8 profile now (coverage-flush.cjs) and waits for the answer.
 * Returns true once the profile is on disk; false when the stand is gone or did not answer in time.
 */
export async function flushStandCoverage(stand, timeoutMs = COVERAGE_FLUSH_TIMEOUT_MS) {
  if (!stand || !stand.coverageDir) return false;
  const child = stand.child;
  if (child && (child.exitCode !== null || child.signalCode !== null)) return false;
  const flushFile = path.join(stand.coverageDir, 'flush');
  const doneFile = `${flushFile}.done`;
  if (fs.existsSync(doneFile)) return true;
  fs.writeFileSync(flushFile, `${new Date().toISOString()}\n`, 'utf8');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(doneFile)) {
      const answer = fs.readFileSync(doneFile, 'utf8').trim();
      if (answer !== 'ok') process.stderr.write(`[stand] coverage flush failed: ${answer}\n`);
      return answer === 'ok';
    }
    await delay(100);
  }
  process.stderr.write(`[stand] coverage flush timed out after ${timeoutMs} ms\n`);
  return false;
}

/** c8 arguments that turn a stand's raw V8 profiles into json + json-summary reports for server/src. */
export function c8ReportArgs(coverageDir) {
  return [
    'report',
    '--temp-directory', path.join(coverageDir, 'v8'),
    '--report-dir', path.join(coverageDir, 'report'),
    '--reporter', 'json',
    '--reporter', 'json-summary',
    '--exclude-after-remap',
    '--include', 'server/src/**',
    '--exclude', '**/*.spec.ts',
    '--exclude', '**/*.e2e-spec.ts',
  ];
}

/**
 * Runs `c8 report` over a stopped coverage stand (cwd = repo root, so the include globs are
 * repo-relative). Returns the path of the coverage-final.json it wrote.
 */
export function reportStandCoverage(coverageDir, { root = ROOT } = {}) {
  const c8Cli = path.join(root, 'node_modules', 'c8', 'bin', 'c8.js');
  if (!fs.existsSync(c8Cli)) throw new Error(`${c8Cli} not found — run npm install in the repo root`);
  const res = spawnSync(process.execPath, [c8Cli, ...c8ReportArgs(coverageDir)], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`c8 report failed (${res.status ?? res.signal}): ${(res.stderr || res.stdout || '').trim()}`);
  }
  return path.join(coverageDir, 'report', 'coverage-final.json');
}

/** Kills the stand's process tree, then drops its schema (DD C3). Safe to call twice. */
export async function stopStand(stand) {
  if (!stand) return;
  if (stand.coverageDir) await flushStandCoverage(stand);
  if (stand.child) await stopProcess(stand.child);
  else killTree(stand.pid);
  if (stand.mockOidc) {
    const mock = stand.mockOidc;
    stand.mockOidc = null;
    await mock.stop().catch(() => {});
  }
  await dropSchema(stand.databaseUrl, stand.schema, stand.labelsFile);
  if (stand.recordFile) fs.rmSync(stand.recordFile, { force: true });
  const leftovers = await stopLeftoverOwnStands(stand);
  if (leftovers.length) process.stderr.write(`[stand] stopped stands a scenario left behind: ${leftovers.join(', ')}\n`);
}
