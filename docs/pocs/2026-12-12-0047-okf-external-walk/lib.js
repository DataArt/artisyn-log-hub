'use strict';
/**
 * Shared helpers of the PoC: the fixture base folder (`<repo>/tmp/okf-external-walk-fixtures/`),
 * safe folder creation inside it, a real-git runner and timing / formatting helpers.
 *
 * Safety (CLAUDE.md "never delete directories outside the repository"): every path the PoC writes
 * must resolve inside the fixture base; anything else throws. Nothing is ever deleted outside it.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const POC_DIR = __dirname;
const REPO_ROOT = path.resolve(POC_DIR, '..', '..', '..');
// Under the repo's gitignored `tmp/`, which the hook's in-repo OKF walk always excludes
// (`OKF_DEFAULT_EXCLUDE` = `tmp/**`). Inside the PoC folder the 21 000 generated `.md` files
// would join this repo's own OKF snapshot and push it over `OKF_SNAPSHOT_MAX_FILES`.
const FIXTURES = path.join(REPO_ROOT, 'tmp', 'okf-external-walk-fixtures');
const MARKER = '.poc-okf-external-walk-fixtures';
const HOOK_TOOL_DIR = path.join(REPO_ROOT, 'hook', '.claude', 'telemetry_tool');

/** @param {string} p @returns {string} the path, after checking it is inside the fixture base */
function insideFixtures(p) {
  const abs = path.resolve(p);
  const rel = path.relative(FIXTURES, abs);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return abs;
  throw new Error(`refusing to write outside the fixture folder: ${abs}`);
}

/** Create the fixture base (with its marker) once; refuse a non-empty base without the marker. */
function ensureFixtureBase() {
  if (fs.existsSync(FIXTURES)) {
    if (!fs.existsSync(path.join(FIXTURES, MARKER)) && fs.readdirSync(FIXTURES).length > 0) {
      throw new Error(`${FIXTURES} exists, is not empty and was not created by this PoC`);
    }
  } else {
    fs.mkdirSync(FIXTURES, { recursive: true });
  }
  fs.writeFileSync(path.join(FIXTURES, MARKER), 'created by docs/pocs/2026-12-12-0047-okf-external-walk\n');
  return FIXTURES;
}

/** @param {string} dir */
function mkdirp(dir) {
  fs.mkdirSync(insideFixtures(dir), { recursive: true });
}

/** @param {string} file @param {string|Buffer} content */
function writeFile(file, content) {
  const abs = insideFixtures(file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

/**
 * Remove one fixture sub-folder (only inside the fixture base, only when the base carries the marker).
 * @param {string} dir
 */
function removeFixtureDir(dir) {
  const abs = insideFixtures(dir);
  if (abs === FIXTURES) throw new Error('refusing to remove the fixture base itself');
  if (!fs.existsSync(path.join(FIXTURES, MARKER))) throw new Error('fixture marker missing');
  fs.rmSync(abs, { recursive: true, force: true });
}

/**
 * Run real git (no shell). Never throws.
 * @param {string[]} args
 * @param {string} cwd
 * @param {{ input?: string, env?: Record<string, string> }} [opts]
 * @returns {{ status: number|null, stdout: string, stderr: string, ms: number }}
 */
function git(args, cwd, opts = {}) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync('git', ['-c', 'user.name=poc', '-c', 'user.email=poc@example.invalid', ...args], {
    cwd,
    input: opts.input,
    encoding: 'utf8',
    env: { ...process.env, ...(opts.env || {}) },
    windowsHide: true,
    maxBuffer: 256 * 1024 * 1024,
  });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', ms };
}

/** @param {string} dir @returns {void} `git init` with `main` as the first branch */
function gitInit(dir) {
  mkdirp(dir);
  const r = git(['init', '-q', '-b', 'main'], dir);
  if (r.status !== 0) throw new Error(`git init failed in ${dir}: ${r.stderr}`);
}

/** @template T @param {() => T} fn @returns {{ value: T, ms: number }} */
function timed(fn) {
  const t0 = process.hrtime.bigint();
  const value = fn();
  return { value, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

/**
 * Replace machine-specific prefixes in printed text: the repo root becomes `<repo>`, the home
 * folder `<home>`. Both `\` and `/` spellings are covered.
 * @param {string} text
 * @returns {string}
 */
function scrub(text) {
  let out = String(text);
  const home = require('os').homedir();
  for (const [real, label] of [[REPO_ROOT, '<repo>'], [home, '<home>']]) {
    const variants = new Set([real.replace(/\\/g, '\\\\'), real, real.replace(/\\/g, '/')]);
    const m = /^([A-Za-z]):[\\/](.*)$/.exec(real);
    if (m) variants.add(`/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`);
    for (const v of variants) {
      out = out.split(v).join(label);
      out = out.split(v.toLowerCase()).join(label);
      out = out.split(v.charAt(0).toLowerCase() + v.slice(1)).join(label);
    }
  }
  return out;
}

/** @param {number} n @returns {string} bytes in KiB / MiB */
function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}

/** @param {string} file @param {*} data write a result JSON under `results/` */
function writeResult(file, data) {
  const dir = path.join(POC_DIR, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), scrub(JSON.stringify(data, null, 2)) + '\n');
}

module.exports = {
  POC_DIR,
  FIXTURES,
  REPO_ROOT,
  HOOK_TOOL_DIR,
  insideFixtures,
  ensureFixtureBase,
  mkdirp,
  writeFile,
  removeFixtureDir,
  git,
  gitInit,
  timed,
  scrub,
  fmtBytes,
  writeResult,
};
