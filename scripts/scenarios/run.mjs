#!/usr/bin/env node
// Scenario-suite runner, `npm run test:scenarios` (impl-plan DD C7, C8, C14).
//
//   1. preflight (DD C8; exit 2 with a readable message);
//   2. fingerprint the dev DB (`public` schema of DATABASE_URL: tables + count(*) each) and
//      server/src/public/static (content hash + mtimes) — DD C14;
//   3. build the stand (skipped when its input hash is current, or with --skip-build);
//   4. for each selected mode: startStand → playwright -c playwright.scenarios.config.ts
//      --project mode-<x> [--project corpus on the mode-A stand] (STAND_URL / STAND_MODE / STAND_SCHEMA / STAND_RUN_DIR /
//      STAND_STATIC_DIR / STAND_ADMIN_EMAIL / STAND_OIDC_* in env) → stopStand. Modes D (strict-managed) and E (cognito-oauth) run in one pass; their stand has
//      already restarted once when Playwright starts.
//      Mode B runs in two passes on two fresh stands, because login backoff counts per IP and
//      every scenario comes from 127.0.0.1 (DD C2): `--grep-invert @backoff`, then `--grep @backoff`
//      (the second pass is skipped when no test carries the tag).
//      Mode A (and a corpus-only pass) runs two Playwright invocations on one stand, one after the
//      other: `mode-a` + `corpus` with N workers (SCENARIOS_WORKERS, else 2 when
//      LOG_HUB_TEST_TIMEOUT_SCALE > 1, else 4), then `mode-a-serial` + `corpus-serial` (the
//      `@serial` tests) with 1 worker — even when the first failed, unless the stand is unhealthy
//      (`stand-failed`). Each invocation is a row in the summary; modes B–E use 1 worker;
//   5. step `contract`: `npm run test:contract` in server/ (impl-plan DD C7, F1) — the API <-> DB
//      contract jest project. It builds no stand and needs no Mailpit or browser; it gets the
//      runner's DATABASE_URL and creates/drops its own `contract_<uuid>` schema;
//   6. fingerprint again; any difference fails the run.
//
// Steps: `scenarios`, `corpus` and `contract` (all by default). `corpus` (the session corpus of
// tests/corpus/, impl-plan DD I1–I3) always runs on the mode-A stand: in the same pass as `mode-a`
// when both are selected, otherwise in a pass of its own. `--only contract` skips the stand build.
//
// Usage: node scripts/scenarios/run.mjs [--mode a,b,c,d,e] [--grep <re>] [--skip-build] [--dev] [--only scenarios,corpus,contract]
// Exit codes: 0 all green, 1 a step failed or the dev DB/static changed, 2 usage/preflight error.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { DEFAULT_DATABASE_URL, DEFAULT_MAILPIT_URL, STAND_MODES, parseModes } from '../../tests/scenarios/modes.ts';
import { ROOT, buildStand } from './build-stand.mjs';
import { preflightOrExit, redactUrl } from './preflight.mjs';
import { probeStandHealth, reportStandCoverage, startStand, stopStand } from './stand.mjs';
import {
  DEV_ENTRY,
  DEV_LOG_FILE,
  DEV_OUT_DIR,
  DEV_PART_INPUTS,
  DEV_PARTS,
  DEV_STAND_DIR,
  liveDevStatus,
} from './dev-stand.mjs';

export const USAGE_EXIT_CODE = 2;
export const AVAILABLE_STEPS = ['scenarios', 'corpus', 'contract'];
/** Steps named in DD C7 but not wired yet; asking for one is an error. */
export const PLANNED_STEPS = [];
export const CORPUS_PROJECT = 'corpus';
export const CONFIG_FILE = 'playwright.scenarios.config.ts';
export const STATIC_DIR = path.join(ROOT, 'server', 'src', 'public', 'static');
export const BACKOFF_TAG = '@backoff';

const PLAYWRIGHT_CLI = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
export const SERVER_DIR = path.join(ROOT, 'server');

/** Parses the runner's argv. Throws with a usage message on anything unknown. */
export function parseArgs(argv) {
  const opts = { modes: [...STAND_MODES], grep: null, skipBuild: false, dev: false, sequential: false, only: [...AVAILABLE_STEPS] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const name = arg.startsWith('--') && eq !== -1 ? arg.slice(0, eq) : arg;
    const value = () => {
      const v = eq !== -1 && arg.startsWith('--') ? arg.slice(eq + 1) : argv[++i];
      if (v === undefined || v === '') throw new Error(`${name} requires a value`);
      return v;
    };
    switch (name) {
      case '--mode':
        opts.modes = parseModes(value());
        if (opts.modes.length === 0) throw new Error('--mode selects no mode');
        break;
      case '--grep':
        opts.grep = value();
        break;
      case '--skip-build':
        opts.skipBuild = true;
        break;
      case '--dev':
        opts.dev = true;
        break;
      case '--sequential':
        opts.sequential = true;
        break;
      case '--only':
        opts.only = parseSteps(value());
        break;
      default:
        throw new Error(`Unknown argument "${arg}"`);
    }
  }
  return opts;
}

/** `--only` list → steps; a step that is planned but not wired yet is an error, too (DD C7). */
export function parseSteps(list) {
  const steps = [...new Set(list.split(',').map((s) => s.trim()).filter(Boolean))];
  if (steps.length === 0) throw new Error('--only selects no step');
  for (const s of steps) {
    if (PLANNED_STEPS.includes(s)) throw new Error(`Step "${s}" is not available yet (available: ${AVAILABLE_STEPS.join(', ')})`);
    if (!AVAILABLE_STEPS.includes(s)) throw new Error(`Unknown step "${s}" (available: ${AVAILABLE_STEPS.join(', ')})`);
  }
  return steps;
}

/** Title tag of the tests that run in the 1-worker serial invocation (playwright.scenarios.config.ts). */
export const SERIAL_TAG = '@serial';
export const SERIAL_SUFFIX = '-serial';
/**
 * Mode A only: its @serial tests are two projects, `mode-a-serial` and `mode-a-serial-hook` (the
 * @S-HOOK- ones, more than half of the time). Each runs one test at a time.
 */
export const SERIAL_HOOK_SUFFIX = '-serial-hook';
/** Measured 2026-12-08 on a 32-CPU host: 6 workers on a one-process stand, 3.3 min, all green. */
export const DEFAULT_WORKERS = 6;
/** Worker count when LOG_HUB_TEST_TIMEOUT_SCALE > 1 (a Claude sandbox: slower, shared machine). */
export const SCALED_WORKERS = 2;

/**
 * Worker count of the mode-A / corpus parallel invocation: SCENARIOS_WORKERS (a positive integer)
 * when set, else 2 when LOG_HUB_TEST_TIMEOUT_SCALE parses to a number > 1, else 6. Throws on an
 * invalid SCENARIOS_WORKERS (a usage error). Reads the scale itself, like tests/timeout-scale.ts.
 */
export function resolveWorkers(env = process.env) {
  const raw = (env.SCENARIOS_WORKERS ?? '').trim();
  if (raw !== '') {
    if (!/^[1-9]\d*$/.test(raw)) throw new Error(`SCENARIOS_WORKERS must be a positive integer, got "${env.SCENARIOS_WORKERS}"`);
    return Number(raw);
  }
  const scale = Number((env.LOG_HUB_TEST_TIMEOUT_SCALE ?? '').trim());
  return Number.isFinite(scale) && scale > 1 ? SCALED_WORKERS : DEFAULT_WORKERS;
}

/** `--grep` of the serial half: the tag AND the user grep (lookaheads), or nothing (its projects select only the tag). */
export function serialGrep(grep) {
  return grep ? `(?=.*${SERIAL_TAG}\\b)(?=.*(?:${grep}))` : null;
}

/**
 * The two invocations of a mode-A / corpus pass on one stand: the parallel one (`label`, its
 * projects leave out @serial, `workers` workers, the user grep unchanged), then the serial one
 * (`<label>-serial`, the `-serial` projects, 1 worker). An empty half is skipped; the parallel
 * half can only be empty under a user grep, so it is counted only then.
 */
export function splitInvocations(label, projects, grep, workers) {
  const sGrep = serialGrep(grep);
  return [
    { label, projects, args: grep ? ['--grep', grep] : [], workers, skipWhenEmpty: Boolean(grep) },
    {
      label: `${label}${SERIAL_SUFFIX}`,
      projects: projects.map((p) => `${p}${SERIAL_SUFFIX}`),
      args: sGrep ? ['--grep', sGrep] : [],
      workers: 1,
      skipWhenEmpty: true,
    },
  ];
}

/**
 * Playwright passes for one mode. Each pass gets its own fresh stand and runs its `invocations`
 * on it, in order. `grep` is the user's --grep (or null); the backoff pass must match both it and
 * the tag, hence the lookaheads. With `corpus`, the mode-A pass also runs the corpus projects
 * (DD C7). Mode A is split into a parallel and two serial invocations: the @serial hook tests run on
 * a stand of their own, except on a small machine (SCALED_WORKERS or fewer), where they share the
 * stand and the one worker of the other @serial tests. Mode C has one serial invocation; modes B, D
 * and E run one invocation with 1 worker.
 */
export function modePasses(mode, grep = null, { corpus = false, workers = DEFAULT_WORKERS } = {}) {
  const project = `mode-${mode}`;
  const base = grep ? ['--grep', grep] : [];
  const single = (label, args, extra = {}) => ({ label, invocations: [{ label, projects: [project], args, workers: 1, ...extra }] });
  if (mode === 'a') {
    const [parallel, serial] = splitInvocations(mode, corpus ? [project, CORPUS_PROJECT] : [project], grep, workers);
    const hookProject = `${project}${SERIAL_HOOK_SUFFIX}`;
    const invocations = workers <= SCALED_WORKERS
      ? [parallel, { ...serial, projects: [...serial.projects, hookProject] }]
      : [parallel, serial, { ...serial, label: `${mode}${SERIAL_HOOK_SUFFIX}`, projects: [hookProject] }];
    return [{ label: mode, standPerInvocation: true, invocations }];
  }
  // Mode C has the same parallel + @serial split (audit 2026-12-08: S-AUTH-09 joined the serial set).
  if (mode === 'c') return [{ label: mode, standPerInvocation: true, invocations: splitInvocations(mode, [project], grep, workers) }];
  if (mode !== 'b') return [single(mode, base)];
  const backoffGrep = grep ? `(?=.*${BACKOFF_TAG}\\b)(?=.*(?:${grep}))` : `${BACKOFF_TAG}\\b`;
  return [
    single('b-main', [...base, '--grep-invert', `${BACKOFF_TAG}\\b`]),
    single('b-backoff', ['--grep', backoffGrep], { skipWhenEmpty: true }),
  ];
}

/**
 * Every stand pass of a run as `{ mode, pass }`: the scenario passes of each selected mode, the
 * corpus joined to the mode-A pass — or, when `scenarios` or mode A is not selected, a corpus-only
 * pass on a mode-A stand of its own (same parallel + serial layout).
 */
export function standPasses({ modes, grep = null, only, workers = DEFAULT_WORKERS }) {
  const scenarios = only.includes('scenarios');
  const corpus = only.includes('corpus');
  const out = [];
  if (scenarios) {
    for (const mode of modes) {
      for (const pass of modePasses(mode, grep, { corpus: corpus && mode === 'a', workers })) out.push({ mode, pass });
    }
  }
  if (corpus && !(scenarios && modes.includes('a'))) {
    out.push({ mode: 'a', pass: { label: 'corpus', standPerInvocation: true, invocations: splitInvocations('corpus', [CORPUS_PROJECT], grep, workers) } });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// DD C14 fingerprints

/** `{ tables: [name, count][] }` of the `public` schema; `null` when it has no tables. */
export async function dbFingerprint(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    const tables = [];
    for (const { table_name: name } of rows) {
      const quoted = `"public"."${name.replace(/"/g, '""')}"`;
      const res = await client.query(`SELECT count(*)::bigint AS n FROM ${quoted}`);
      tables.push([name, String(res.rows[0].n)]);
    }
    return { tables };
  } finally {
    await client.end().catch(() => {});
  }
}

/** Content hash and per-file mtimes of every file under `dir` (missing dir → `{ missing: true }`). */
export function dirFingerprint(dir) {
  if (!fs.existsSync(dir)) return { missing: true };
  const files = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(full);
    }
  };
  walk(dir);
  files.sort();
  const hash = crypto.createHash('sha256');
  const mtimes = {};
  for (const file of files) {
    const rel = path.relative(dir, file).split(path.sep).join('/');
    const content = fs.readFileSync(file);
    hash.update(rel).update('\0').update(String(content.length)).update('\0').update(content);
    mtimes[rel] = fs.statSync(file).mtimeMs;
  }
  return { hash: hash.digest('hex'), mtimes };
}

/** Human-readable differences between two fingerprints of the same kind; empty when equal. */
export function diffFingerprints(label, before, after) {
  const a = JSON.stringify(before);
  const b = JSON.stringify(after);
  if (a === b) return [];
  const out = [];
  if (before && after && Array.isArray(before.tables) && Array.isArray(after.tables)) {
    const mb = new Map(before.tables);
    const ma = new Map(after.tables);
    for (const name of new Set([...mb.keys(), ...ma.keys()])) {
      if (mb.get(name) !== ma.get(name)) {
        out.push(`${label}: ${name} ${mb.has(name) ? `rows ${mb.get(name)}` : 'absent'} -> ${ma.has(name) ? `rows ${ma.get(name)}` : 'absent'}`);
      }
    }
  } else if (before && after && before.mtimes && after.mtimes) {
    for (const rel of new Set([...Object.keys(before.mtimes), ...Object.keys(after.mtimes)])) {
      if (before.mtimes[rel] !== after.mtimes[rel]) out.push(`${label}: ${rel} changed (mtime or presence)`);
    }
    if (before.hash !== after.hash && out.length === 0) out.push(`${label}: content hash changed`);
  }
  if (out.length === 0) out.push(`${label}: ${a} -> ${b}`);
  return out;
}

async function takeFingerprints(databaseUrl) {
  return { db: await dbFingerprint(databaseUrl), staticDir: dirFingerprint(STATIC_DIR) };
}

const STATIC_LABEL = 'server/src/public/static';

/**
 * Like `diffFingerprints` for a directory, but ignores mtimes: empty when the same files hold the
 * same bytes. Used around the contract step, which rewrites a static file with identical content.
 */
export function contentDrift(label, before, after) {
  const strip = (fp) => (fp && fp.mtimes ? { hash: fp.hash, files: Object.keys(fp.mtimes).sort() } : fp);
  if (JSON.stringify(strip(before)) === JSON.stringify(strip(after))) return [];
  return diffFingerprints(label, before, after);
}

// ---------------------------------------------------------------------------------------------
// Playwright

/** Playwright CLI args of one invocation (`{ projects, args, workers }`). */
export function playwrightArgs(inv, extra = []) {
  const projects = inv.projects.flatMap((p) => ['--project', p]);
  const workers = inv.workers ? ['--workers', String(inv.workers)] : [];
  return [PLAYWRIGHT_CLI, 'test', '-c', CONFIG_FILE, ...projects, ...inv.args, ...workers, ...extra];
}

/** Number of tests an invocation would run (`playwright test --list`); does not need a stand. */
export function countTests(pass) {
  const res = spawnSync(process.execPath, playwrightArgs(pass, ['--list', '--reporter=json', '--pass-with-no-tests']), {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, STAND_REPORT_LABEL: `${pass.label}-list` },
  });
  if (res.error) throw new Error(`playwright --list failed to run: ${res.error.message}`);
  let report;
  try {
    report = JSON.parse(res.stdout);
  } catch {
    throw new Error(`playwright --list exited ${res.status} without a JSON report:\n${(res.stderr || res.stdout).slice(-2000)}`);
  }
  let count = 0;
  const visit = (suite) => {
    for (const spec of suite.specs || []) count += (spec.tests || []).length;
    for (const child of suite.suites || []) visit(child);
  };
  for (const suite of report.suites || []) visit(suite);
  return count;
}

/** Child processes (Playwright, contract) still running; several when modes run concurrently. */
const activeChildren = new Set();

/**
 * Copies a child's output line by line to `out`, each line prefixed with `[label] `, so the output
 * of passes running at the same time stays readable.
 */
function pipePrefixed(stream, out, label) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) out.write(`[${label}] ${line}\n`);
  });
  stream.on('end', () => {
    if (rest) out.write(`[${label}] ${rest}\n`);
  });
}

function runPlaywright(pass, stand, env, { prefixOutput = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, playwrightArgs(pass), {
      cwd: ROOT,
      stdio: prefixOutput ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        ...env,
        STAND_URL: stand.url,
        STAND_MODE: stand.mode,
        STAND_SCHEMA: stand.schema,
        // The stand's own public/static (differs between the built stand and --dev).
        STAND_STATIC_DIR: stand.staticDir,
        // For a scenario that starts a stand of its own (tests/scenarios/helpers/own-stand.ts): the
        // same server build, and where its coverage goes (empty: not measured).
        STAND_ENTRY: stand.entry,
        STAND_COVERAGE_DIR: stand.coverageDir ?? '',
        STAND_RUN_DIR: stand.runDir,
        // Modes D and E: the bootstrap admin (ADMIN_CONTACT_EMAIL of the stand); empty elsewhere.
        STAND_ADMIN_EMAIL: stand.adminEmail ?? '',
        // Mode E: the stand's mock OIDC provider and its OAuth client; empty elsewhere.
        STAND_OIDC_URL: stand.oidc?.url ?? '',
        STAND_OIDC_ISSUER: stand.oidc?.issuer ?? '',
        STAND_OIDC_CLIENT_ID: stand.oidc?.clientId ?? '',
        STAND_OIDC_CLIENT_SECRET: stand.oidc?.clientSecret ?? '',
        STAND_REPORT_LABEL: pass.label,
      },
    });
    activeChildren.add(child);
    if (prefixOutput) {
      pipePrefixed(child.stdout, process.stdout, pass.label);
      pipePrefixed(child.stderr, process.stderr, pass.label);
    }
    child.on('error', (err) => {
      process.stderr.write(`[scenarios] playwright failed to start: ${err.message}\n`);
      activeChildren.delete(child);
      resolve(1);
    });
    // 'close', not 'exit': with piped output it fires after the last line was copied.
    child.on('close', (code, signal) => {
      activeChildren.delete(child);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

/** The `contract` step: `npm run test:contract` in server/, with the runner's DATABASE_URL. */
export function contractCommand(databaseUrl) {
  return {
    command: 'npm run test:contract',
    cwd: SERVER_DIR,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  };
}

function runContract(databaseUrl) {
  const { command, cwd, env } = contractCommand(databaseUrl);
  process.stderr.write(`\n[scenarios] contract: ${command} (server/)\n`);
  return new Promise((resolve) => {
    // `shell: true` resolves npm / npm.cmd on every platform; the command is a fixed string.
    const child = spawn(command, { cwd, env, stdio: 'inherit', shell: true, windowsHide: true });
    activeChildren.add(child);
    child.on('error', (err) => {
      process.stderr.write(`[scenarios] contract step failed to start: ${err.message}\n`);
      activeChildren.delete(child);
      resolve({ label: 'contract', status: 'failed', code: 1 });
    });
    child.on('exit', (code, signal) => {
      activeChildren.delete(child);
      const exit = code ?? (signal ? 1 : 0);
      resolve({ label: 'contract', status: exit === 0 ? 'passed' : 'failed', code: exit });
    });
  });
}

// ---------------------------------------------------------------------------------------------

/** Stands still running; several when modes run concurrently. */
const activeStands = new Set();

/**
 * The stand passes grouped per mode, in their order: each group runs on its own stands one pass
 * after another (mode B's `b-main` then `b-backoff`), and the groups run at the same time unless
 * the run is `--sequential` (then they are flattened back into one group).
 */
export function passGroups(passes, { sequential = false } = {}) {
  if (sequential) return passes.length ? [passes] : [];
  const byMode = new Map();
  for (const p of passes) {
    if (!byMode.has(p.mode)) byMode.set(p.mode, []);
    byMode.get(p.mode).push(p);
  }
  return [...byMode.values()];
}

// ---------------------------------------------------------------------------------------------
// --dev: the warm stand of dev-stand.mjs instead of the built one (iterations only; the final run
// keeps the built stand)

export const DEV_READY_TIMEOUT_MS = 600_000;
/** How long a part may stay idle after an edit newer than its last build before it counts as "not in its build". */
export const DEV_REBUILD_GRACE_MS = 5_000;

/** Newest mtime (ms) of the files under `paths`, skipping node_modules and test files. */
export function newestMtime(paths) {
  let newest = 0;
  const visit = (p) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) {
        if (name === 'node_modules' || name === '__tests__') continue;
        visit(path.join(p, name));
      }
    } else if (!/\.(spec|test)\.[cm]?[jt]sx?$/.test(p)) {
      newest = Math.max(newest, st.mtimeMs);
    }
  };
  for (const p of paths) visit(p);
  return newest;
}

/**
 * Whether a dev-stand part is usable for a run that started after edits up to `editedAt`:
 * `ready`, and its last build started after that edit — or no rebuild came within the grace
 * period (the edit is not part of that build, e.g. a file no module imports).
 */
export function devPartReady(part, editedAt, now, graceMs = DEV_REBUILD_GRACE_MS) {
  if (!part || part.state !== 'ready') return false;
  const started = part.buildStartedAt ? Date.parse(part.buildStartedAt) : 0;
  return started >= editedAt - 1000 || now - editedAt > graceMs;
}

async function ensureDevStand() {
  let status = liveDevStatus();
  if (!status) {
    fs.mkdirSync(DEV_STAND_DIR, { recursive: true });
    const log = fs.openSync(DEV_LOG_FILE, 'a');
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'scenarios', 'dev-stand.mjs')], {
      cwd: ROOT,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', log, log],
    });
    fs.closeSync(log);
    child.unref();
    process.stderr.write(`[scenarios] dev: started the warm stand supervisor (pid ${child.pid}, log ${DEV_LOG_FILE}); ` +
      'it keeps running — stop it with node scripts/scenarios/dev-stand.mjs --stop\n');
  }
  const editedAt = Object.fromEntries(DEV_PARTS.map((p) => [p, newestMtime(DEV_PART_INPUTS[p])]));
  const deadline = Date.now() + DEV_READY_TIMEOUT_MS;
  let lastNote = '';
  while (Date.now() < deadline) {
    status = liveDevStatus();
    if (status) {
      const failed = DEV_PARTS.filter((p) => status.parts[p]?.state === 'failed');
      if (failed.length) {
        throw new Error(`dev stand part(s) failed: ${failed.map((p) => `${p}: ${status.parts[p].message}`).join('; ')} (see ${DEV_LOG_FILE})`);
      }
      const now = Date.now();
      const waiting = DEV_PARTS.filter((p) => !devPartReady(status.parts[p], editedAt[p], now));
      if (waiting.length === 0) {
        if (status.parts.server.errors) {
          process.stderr.write(`[scenarios] dev: WARNING server has ${status.parts.server.errors} type error(s) — run the typecheck\n`);
        }
        return;
      }
      const note = waiting.map((p) => `${p}=${status.parts[p]?.state}`).join(' ');
      if (note !== lastNote) process.stderr.write(`[scenarios] dev: waiting for ${note}\n`);
      lastNote = note;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`dev stand not ready within ${DEV_READY_TIMEOUT_MS / 1000} s (see ${DEV_LOG_FILE})`);
}

/**
 * Which invocations of a pass run, given `counts[i]` (the --list count of each invocation marked
 * `skipWhenEmpty`; undefined for the others). An empty `skipWhenEmpty` invocation is skipped. When
 * a split pass (two or more invocations) would run nothing at all, its first invocation is a
 * `no-tests` failure instead — like a single Playwright run whose --grep matches nothing.
 * Returns `{ run: inv[], rows: { label, status, code }[] }` (rows only for the ones not run).
 */
export function planInvocations(invocations, counts) {
  const run = [];
  const rows = [];
  invocations.forEach((inv, i) => {
    if (inv.skipWhenEmpty && counts[i] === 0) rows.push({ label: inv.label, status: 'skipped', code: 0 });
    else run.push(inv);
  });
  if (run.length === 0 && invocations.length > 1) rows[0] = { label: invocations[0].label, status: 'no-tests', code: 1 };
  return { run, rows };
}

async function runPass(pass, mode, env, standOptions = {}, { prefixOutput = false } = {}) {
  const counts = pass.invocations.map((inv) => (inv.skipWhenEmpty ? countTests(inv) : undefined));
  const { run, rows } = planInvocations(pass.invocations, counts);
  for (const r of rows) {
    process.stderr.write(r.status === 'skipped'
      ? `[scenarios] ${r.label}: no tests match, skipped\n`
      : `[scenarios] ${r.label}: no tests match in any invocation of pass ${pass.label}\n`);
  }
  const results = [...rows];
  if (run.length === 0) return results;

  // `standPerInvocation`: every invocation gets a stand of its own and they run at the same time —
  // the @serial half is isolated from the parallel one by its own schema instead of by time.
  const invResults = pass.standPerInvocation
    ? (await Promise.all(run.map((inv) => runOnStand(inv.label, [inv], mode, env, standOptions, prefixOutput)))).flat()
    : await runOnStand(pass.label, run, mode, env, standOptions, prefixOutput);
  // Keep the declared order in the summary (skipped rows next to the ones that ran).
  const byLabel = new Map([...results, ...invResults].map((r) => [r.label, r]));
  const ordered = pass.invocations.map((inv) => byLabel.get(inv.label)).filter(Boolean);
  const extra = invResults.filter((r) => !pass.invocations.some((inv) => inv.label === r.label));
  return [...ordered, ...extra];
}

/**
 * Starts one stand, runs `run` on it in order (a stand that is no longer healthy between two
 * invocations stops the rest as `stand-failed`), stops it and reports its coverage once.
 */
async function runOnStand(label, run, mode, env, standOptions, prefixOutput) {
  process.stderr.write(`\n[scenarios] ${label}: starting stand (mode ${mode})\n`);
  let stand;
  try {
    stand = await startStand({ mode, databaseUrl: env.DATABASE_URL, ...standOptions });
  } catch (err) {
    process.stderr.write(`[scenarios] ${label}: stand failed to start: ${err.message}\n`);
    return run.map((inv) => ({ label: inv.label, status: 'stand-failed', code: 1 }));
  }
  activeStands.add(stand);
  process.stderr.write(`[scenarios] ${label}: stand ${stand.url} schema ${stand.schema} log ${stand.logFile}\n`);
  // One invocation at a time on the same stand and schema; a failed invocation does not stop the
  // next one, but a stand that is no longer healthy does (the rest are reported `stand-failed`).
  const invResults = [];
  try {
    for (const [i, inv] of run.entries()) {
      if (i > 0) {
        const health = await probeStandHealth(stand);
        if (!health.ok) {
          process.stderr.write(`[scenarios] ${inv.label}: stand is not healthy (${health.reason}), not run\n`);
          invResults.push({ label: inv.label, status: 'stand-failed', code: 1 });
          continue;
        }
      }
      process.stderr.write(`[scenarios] ${inv.label}: playwright ${inv.projects.join(' + ')}, ${inv.workers ?? 1} worker(s)\n`);
      const code = await runPlaywright(inv, stand, env, { prefixOutput });
      invResults.push({ label: inv.label, status: code === 0 ? 'passed' : 'failed', code });
    }
  } finally {
    await stopStand(stand).catch((err) => {
      process.stderr.write(`[scenarios] ${label}: stopStand failed: ${err.message}\n`);
      invResults.push({ label: `${label}-stop`, status: 'failed', code: 1 });
    });
    activeStands.delete(stand);
  }
  // Coverage is collected over the whole stand lifetime, so it is reported once per stand.
  if (stand.coverageDir) {
    try {
      const report = reportStandCoverage(stand.coverageDir);
      process.stderr.write(`[scenarios] ${label}: stand coverage ${report}\n`);
    } catch (err) {
      process.stderr.write(`[scenarios] ${label}: stand coverage report failed: ${err.message}\n`);
      invResults.push({ label: `${label}-coverage`, status: 'failed', code: 1 });
    }
  }
  return invResults;
}

function installSignalHandlers() {
  let stopping = false;
  const onSignal = (signal) => {
    if (stopping) return;
    stopping = true;
    process.stderr.write(`\n[scenarios] ${signal}: stopping\n`);
    for (const child of activeChildren) child.kill();
    const done = () => process.exit(130);
    Promise.allSettled([...activeStands].map((s) => stopStand(s))).then(done, done);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}

// The database the runner (preflight, fingerprints, stand, contract step) uses. TEST_DATABASE_URL
// wins so a dev container can point tests at a test DB while its live DATABASE_URL stays on the
// dev DB; on the host neither is usually set and the default applies.
export function resolveRunnerDatabaseUrl(env = process.env) {
  return env.TEST_DATABASE_URL || env.DATABASE_URL || DEFAULT_DATABASE_URL;
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  let workers;
  try {
    opts = parseArgs(argv);
    workers = resolveWorkers();
  } catch (err) {
    process.stderr.write(`test:scenarios: ${err.message}\n` +
      'Usage: npm run test:scenarios -- [--mode a,b,c,d,e] [--grep <re>] [--skip-build] [--dev] [--sequential] [--only scenarios,corpus,contract]\n' +
      '       several modes run at the same time, each on its own stand; --sequential runs them one at a time\n' +
      '       env SCENARIOS_WORKERS=<positive integer>: workers of the mode A / corpus parallel invocation\n');
    return USAGE_EXIT_CODE;
  }

  const databaseUrl = resolveRunnerDatabaseUrl();
  const env = { DATABASE_URL: databaseUrl, MAILPIT_URL: process.env.MAILPIT_URL || DEFAULT_MAILPIT_URL };
  const passes = standPasses({ ...opts, workers });
  const withScenarios = passes.length > 0;
  if (passes.some(({ mode }) => mode === 'a')) {
    process.stderr.write(`[scenarios] mode A / corpus parallel invocation: ${workers} worker(s) ` +
      `(SCENARIOS_WORKERS=${process.env.SCENARIOS_WORKERS || 'unset'}, LOG_HUB_TEST_TIMEOUT_SCALE=${process.env.LOG_HUB_TEST_TIMEOUT_SCALE || 'unset'}); ` +
      `${SERIAL_TAG} tests run one at a time on stands of their own\n`);
  }
  // The contract step needs only Postgres: no Mailpit, no browser, no stand.
  await preflightOrExit({
    modes: withScenarios ? [...new Set(passes.map((p) => p.mode))] : [],
    databaseUrl,
    mailpitUrl: env.MAILPIT_URL,
    browser: withScenarios,
  });
  installSignalHandlers();

  const before = await takeFingerprints(databaseUrl);
  process.stderr.write(
    `[scenarios] dev-state fingerprint taken: ${before.db.tables.length} public tables in ${redactUrl(databaseUrl)}, ` +
      `static ${before.staticDir.missing ? 'absent' : `${Object.keys(before.staticDir.mtimes).length} files`}\n`,
  );

  let standOptions = {};
  if (withScenarios && opts.dev) {
    try {
      await ensureDevStand();
    } catch (err) {
      process.stderr.write(`[scenarios] dev stand: ${err.message}\n`);
      return 1;
    }
    if (process.env.SCENARIOS_COVERAGE === '1') {
      process.stderr.write('[scenarios] dev: SCENARIOS_COVERAGE ignored — coverage is measured on the built stand only\n');
    }
    standOptions = { standDir: DEV_OUT_DIR, entryFile: DEV_ENTRY, coverage: false };
  } else if (withScenarios && !opts.skipBuild) {
    try {
      buildStand();
    } catch (err) {
      process.stderr.write(`[scenarios] stand build failed: ${err.message}\n`);
      return 1;
    }
  }

  // Each mode runs on its own stands (own port, schema, run dir and report folder), so the modes
  // run at the same time; within a mode the passes stay in order. `--sequential` keeps one at a
  // time. The summary keeps the declared order either way.
  const groups = passGroups(passes, { sequential: opts.sequential });
  const prefixOutput = groups.length > 1;
  if (prefixOutput) {
    process.stderr.write(`[scenarios] ${groups.length} modes run at the same time (--sequential: one at a time)\n`);
  }
  const groupResults = await Promise.all(groups.map(async (group) => {
    const out = [];
    for (const { mode, pass } of group) out.push(...(await runPass(pass, mode, env, standOptions, { prefixOutput })));
    return out;
  }));
  const results = groupResults.flat();
  const staticDrift = [];
  let staticRef = before.staticDir;
  if (opts.only.includes('contract')) {
    // The contract suite boots AppModule from server/src, whose onApplicationBootstrap() rewrites
    // server/src/public/static/installer-version.json with the same content (exactly like the
    // server `npm run test`). So the stand passes are judged up to here by content AND mtime, and
    // the contract step by content only.
    const mid = dirFingerprint(STATIC_DIR);
    staticDrift.push(...diffFingerprints(STATIC_LABEL, staticRef, mid));
    results.push(await runContract(databaseUrl));
    staticDrift.push(...contentDrift(STATIC_LABEL, mid, dirFingerprint(STATIC_DIR)));
    staticRef = null;
  }

  const after = { db: await dbFingerprint(databaseUrl) };
  if (staticRef) staticDrift.push(...diffFingerprints(STATIC_LABEL, staticRef, dirFingerprint(STATIC_DIR)));
  const drift = [...diffFingerprints('dev DB public schema', before.db, after.db), ...staticDrift];

  process.stderr.write('\n[scenarios] summary\n');
  for (const r of results) process.stderr.write(`  ${r.label.padEnd(14)} ${r.status}\n`);
  if (drift.length) {
    process.stderr.write('[scenarios] FAIL: the run changed state outside the stand (DD C14):\n');
    for (const d of drift) process.stderr.write(`  - ${d}\n`);
  } else {
    process.stderr.write('  dev DB public schema and server/src/public/static unchanged\n');
  }
  return results.some((r) => r.code !== 0) || drift.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`test:scenarios error: ${err.stack || err.message}\n`);
      process.exit(1);
    },
  );
}
