'use strict';
/**
 * Question 2 — prototype of the FR-2 walk-up ("quick check") and its fixture cases.
 *
 * findExternalRoot(startDir, ctx):
 *   - from `startDir` (the accessed file's folder) step up one folder at a time;
 *   - per folder ONE `readdirSync` (finds `index.md` in any case and a `.git` entry — no git
 *     spawn) and, only when an `index.md` is there, ONE 8192-byte head read tested with the hook's
 *     own `hasOkfFrontMatter`;
 *   - stop BEFORE testing the home folder or a filesystem root (an OKF index there is never
 *     chosen); stop AFTER testing a folder that holds `.git` (the file's git root, inclusive);
 *     stop after `maxLevels` parent steps; stop at a folder that contains a project root (it and
 *     every ancestor contain it, so none of them may be chosen);
 *   - the outermost OKF folder seen is the external root (null when none).
 *   A per-session folder cache (Map) makes a second trigger in a known folder free.
 *
 * Fixture cases are created under `<repo>/tmp/okf-external-walk-fixtures/walk/` (a simulated home folder `home/`).
 *
 * Usage: node walk-up.js
 */
const fs = require('fs');
const path = require('path');
const { FIXTURES, HOOK_TOOL_DIR, ensureFixtureBase, writeFile, gitInit, timed, writeResult } = require('./lib');

const { hasOkfFrontMatter, OKF_FRONT_MATTER_READ_BYTES } = require(path.join(HOOK_TOOL_DIR, 'okf-snapshot.js'));

const OKF_EXTERNAL_WALK_MAX_LEVELS = 8;
const IS_WIN = process.platform === 'win32';

/** @param {string} p @returns {string} comparison form (case-folded on Windows, `/`, no trailing `/`) */
function cmpForm(p) {
  const s = path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return IS_WIN ? s.toLowerCase() : s;
}

/** @param {string} outer @param {string} inner @returns {boolean} `inner` is `outer` or below it */
function containsPath(outer, inner) {
  const o = cmpForm(outer);
  const i = cmpForm(inner);
  return i === o || i.startsWith(`${o}/`);
}

/** @param {string} file @returns {string} the first 8192 bytes */
function readHead(file, stats) {
  stats.headReads++;
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(OKF_FRONT_MATTER_READ_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Look at one folder: is there an OKF index.md, is it a git root. Cached per session.
 * @returns {{ okf: boolean, gitRoot: boolean, missing: boolean }}
 */
function inspectFolder(dir, ctx, stats) {
  const key = cmpForm(dir);
  const hit = ctx.cache.get(key);
  if (hit) {
    stats.cacheHits++;
    return hit;
  }
  let entries;
  stats.readdirs++;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    const r = { okf: false, gitRoot: false, missing: true };
    ctx.cache.set(key, r);
    return r;
  }
  let okf = false;
  let gitRoot = false;
  for (const e of entries) {
    if (e.name === '.git') gitRoot = true; // a folder (repo) or a file (linked worktree / submodule)
    if (e.name.toLowerCase() === 'index.md' && (e.isFile() || e.isSymbolicLink())) {
      try {
        okf = hasOkfFrontMatter(readHead(path.join(dir, e.name), stats));
      } catch {
        okf = false;
      }
    }
  }
  const r = { okf, gitRoot, missing: false };
  ctx.cache.set(key, r);
  return r;
}

/**
 * @param {string} startDir
 * @param {{ projectRoots: string[], home: string, maxLevels?: number, cache: Map<string, *> }} ctx
 * @returns {{ root: string|null, stop: string, visited: string[], okfSeen: string[], stats: * }}
 */
function findExternalRoot(startDir, ctx) {
  const maxLevels = ctx.maxLevels === undefined ? OKF_EXTERNAL_WALK_MAX_LEVELS : ctx.maxLevels;
  const stats = { readdirs: 0, headReads: 0, cacheHits: 0 };
  const visited = [];
  const okfSeen = [];
  let dir = path.resolve(startDir);
  let stop = '';
  for (let level = 0; ; level++) {
    if (cmpForm(dir) === cmpForm(ctx.home)) { stop = 'home'; break; }
    if (path.parse(dir).root === dir) { stop = 'fs-root'; break; }
    if (ctx.projectRoots.some((p) => containsPath(dir, p))) { stop = 'contains-project-root'; break; }
    visited.push(dir);
    const info = inspectFolder(dir, ctx, stats);
    if (info.okf) okfSeen.push(dir);
    if (info.gitRoot) { stop = 'git-root'; break; }
    if (level >= maxLevels) { stop = 'max-levels'; break; }
    dir = path.dirname(dir);
  }
  return { root: okfSeen.length ? okfSeen[okfSeen.length - 1] : null, stop, visited, okfSeen, stats };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const OKF = '---\nokf_version: "0.3"\ntitle: "kb"\n---\n# kb\n';
const NOT_OKF = '---\ntitle: "plain index"\n---\n# plain\n';
const DOC = '# doc\n';

function buildFixtures(W) {
  const H = path.join(W, 'home');
  const files = {
    // home folder itself carries an OKF index (FR-2: never chosen)
    'home/index.md': OKF,
    // deep file, only the KB root is OKF; a non-OKF index.md on the way
    'home/notes/kb/index.md': OKF,
    'home/notes/kb/a/index.md': NOT_OKF,
    'home/notes/kb/a/b/c/abc.md': DOC,
    // nested base under the same root
    'home/notes/kb/area/INDEX.md': OKF,
    'home/notes/kb/area/x.md': DOC,
    // sibling git repo: OKF above its git root must not be reached
    'home/outer-okf/index.md': OKF,
    'home/outer-okf/sibling/docs/kb/index.md': OKF,
    'home/outer-okf/sibling/docs/kb/sub/article.md': DOC,
    // git root itself is an OKF bundle root (inclusive stop)
    'home/rootkb/index.md': OKF,
    'home/rootkb/docs/y.md': DOC,
    // plain (non-git) folder with an OKF index
    'home/plain-kb/index.md': OKF,
    'home/plain-kb/topic/z.md': DOC,
    // OKF index whose folder contains the project root
    'home/work/index.md': OKF,
    'home/work/project/README.md': DOC,
    'home/work/kb/index.md': OKF,
    'home/work/kb/w.md': DOC,
    // no OKF index at all
    'home/no-okf/sub/n.md': DOC,
  };
  // deeper than 8 levels below the only OKF index
  files['home/deep/index.md'] = OKF;
  files['home/deep/l1/l2/l3/l4/l5/l6/l7/l8/l9/deep.md'] = DOC;
  for (const [rel, content] of Object.entries(files)) writeFile(path.join(W, ...rel.split('/')), content);
  gitInit(path.join(H, 'outer-okf', 'sibling'));
  gitInit(path.join(H, 'rootkb'));
  gitInit(path.join(H, 'work', 'project'));
  return H;
}

try {
  ensureFixtureBase();
  const W = path.join(FIXTURES, 'walk');
  const H = buildFixtures(W);
  const project = path.join(H, 'work', 'project');
  const cases = [
    ['deep file (abc.md 3 levels below the KB root, non-OKF index on the way)', 'notes/kb/a/b/c', 'notes/kb'],
    ['nested base (x.md in an OKF area under an OKF root)', 'notes/kb/area', 'notes/kb'],
    ['sibling git repo below an OKF folder (stop at git root)', 'outer-okf/sibling/docs/kb/sub', 'outer-okf/sibling/docs/kb'],
    ['OKF index at the git root itself', 'rootkb/docs', 'rootkb'],
    ['plain non-git folder', 'plain-kb/topic', 'plain-kb'],
    ['OKF index whose folder contains the project root', 'work/kb', 'work/kb'],
    ['no OKF index up to home (home index skipped)', 'no-okf/sub', null],
    ['OKF index 10 levels up (over the 8-level cap)', 'deep/l1/l2/l3/l4/l5/l6/l7/l8/l9', null],
  ];
  const ctx = { projectRoots: [project], home: H, cache: new Map() };
  const rel = (p) => (p ? path.relative(H, p).replace(/\\/g, '/') || '.' : null);
  const out = [];
  let ok = true;
  for (const [label, start, expected] of cases) {
    const { value: r, ms } = timed(() => findExternalRoot(path.join(H, ...start.split('/')), ctx));
    const pass = rel(r.root) === expected;
    ok = ok && pass;
    const row = {
      case: label,
      start: `<home>/${start}`,
      root: r.root ? `<home>/${rel(r.root)}` : null,
      expected: expected ? `<home>/${expected}` : null,
      pass,
      stop: r.stop,
      folders: r.visited.length,
      okfSeen: r.okfSeen.map((p) => `<home>/${rel(p)}`),
      readdirs: r.stats.readdirs,
      headReads: r.stats.headReads,
      cacheHits: r.stats.cacheHits,
      ms: +ms.toFixed(3),
    };
    out.push(row);
    process.stdout.write(`${pass ? 'PASS' : 'FAIL'} ${label}\n  root ${row.root} (expected ${row.expected}); stop=${row.stop}; folders ${row.folders}, readdirs ${row.readdirs}, head reads ${row.headReads}, cache hits ${row.cacheHits}, ${row.ms} ms\n`);
  }

  // Second trigger in an already-checked folder (FR-3 cache): no filesystem work.
  const again = timed(() => findExternalRoot(path.join(H, 'notes', 'kb', 'a', 'b', 'c'), ctx));
  process.stdout.write(`second trigger (cached): readdirs ${again.value.stats.readdirs}, head reads ${again.value.stats.headReads}, cache hits ${again.value.stats.cacheHits}, ${again.ms.toFixed(3)} ms\n`);

  // A cold trigger, timed over many repetitions with a fresh cache, vs one `git rev-parse` spawn.
  const N = 200;
  const cold = timed(() => {
    for (let i = 0; i < N; i++) findExternalRoot(path.join(H, 'notes', 'kb', 'a', 'b', 'c'), { ...ctx, cache: new Map() });
  });
  const { git } = require('./lib');
  const rp = git(['rev-parse', '--show-toplevel'], path.join(H, 'outer-okf', 'sibling', 'docs', 'kb', 'sub'));
  const perWalk = cold.ms / N;
  process.stdout.write(`cold walk (5 folders, 2 index heads): ${perWalk.toFixed(3)} ms avg over ${N}; one git rev-parse spawn: ${rp.ms.toFixed(1)} ms\n`);

  writeResult('walk-up.json', { cases: out, cachedSecondTrigger: again.value.stats, coldWalkAvgMs: +perWalk.toFixed(3), gitRevParseSpawnMs: +rp.ms.toFixed(1) });
  process.exit(ok ? 0 : 1);
} catch (err) {
  process.stderr.write(`walk-up: ${err.stack || err.message}\n`);
  process.exit(1);
}
