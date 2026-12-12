'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/okf-snapshot.md against the hook's OKF snapshot
 * builder (`buildOkfSnapshot`) and snapshot id (`computeOkfSnapshotId`).
 *
 * Each row's `kind` ("detect" | "compare" | "order" | "meta" | "id") picks one of the input shapes the doc
 * describes (see its "Examples" prose). This file only materialises the virtual file tree under a
 * fresh `<tmp>/repo` (a `../` key lands beside it, outside the repository), runs `git init` there
 * unless the row says `"git": false`, and dispatches; the doc is the only place the numbers live.
 *
 * External KB roots (hook 5.0.0+): kinds `walk`, `key`, `external` and `stub`, and the rows of
 * `okf-access-extraction.json` that give `externalSnapshots`, which run through an esbuild bundle
 * built with the hook build's options (`loadHookBundle`) so the hook's detection is checked against
 * the server's `ext:` keys.
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const { buildOkfSnapshot, computeOkfSnapshotId, parseOkfFrontMatter } = require('../okf-snapshot');

let dirCounter = 0;

/**
 * Writes `tree` under a fresh `<tmp>/repo` and returns that project root.
 * @param {{ tree: Record<string, string>, mtimeOverride?: Record<string, number> }} spec
 * @param {boolean} git - run `git init` in the project root
 */
function materialise(spec, git) {
  dirCounter += 1;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), `okf-algo-${dirCounter}-`));
  const projectRoot = path.join(base, 'repo');
  fs.mkdirSync(projectRoot, { recursive: true });
  if (git) {
    const init = spawnSync('git', ['init', '-q'], { cwd: projectRoot });
    assert.equal(init.status, 0, 'git init failed');
  }
  for (const [rel, content] of Object.entries(spec.tree)) {
    const filePath = path.join(projectRoot, ...rel.split('/'));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  for (const [rel, mtimeMs] of Object.entries(spec.mtimeOverride || {})) {
    const filePath = path.join(projectRoot, ...rel.split('/'));
    const seconds = mtimeMs / 1000;
    fs.utimesSync(filePath, seconds, seconds);
  }
  return { base, projectRoot };
}

/**
 * Builds the snapshot of one materialised tree. Without git, `GIT_CEILING_DIRECTORIES` stops git
 * from discovering a repository above the temp directory, so the row stays "outside any git
 * repository" even when the system temp folder itself lives inside one.
 */
function snapshotOf(spec, { git = true, config } = {}) {
  const { base, projectRoot } = materialise(spec, git);
  const savedCeiling = process.env.GIT_CEILING_DIRECTORIES;
  if (!git) process.env.GIT_CEILING_DIRECTORIES = base;
  try {
    const snapshot = buildOkfSnapshot({ projectRoot, config });
    assert.ok(snapshot, 'buildOkfSnapshot returned null');
    return snapshot;
  } finally {
    if (!git) {
      if (savedCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = savedCeiling;
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
}

function runDetectRow(input, expected) {
  const snapshot = snapshotOf(input, { git: input.git !== false, config: input.config });
  assert.match(snapshot.okfSnapshotId, /^[0-9a-f]{64}$/);
  assert.deepEqual(
    snapshot.bundles.map((b) => ({ root: b.root, index: b.index, files: b.files.map((f) => f.path) })),
    expected.bundles,
  );
  assert.deepEqual(
    snapshot.bundles.flatMap((b) => b.files.filter((f) => f.ignored).map((f) => f.path)),
    expected.ignored,
  );
  assert.deepEqual(
    snapshot.bundles.filter((b) => b.ignored).map((b) => b.root),
    expected.ignoredBundles,
  );
  // OKF v0.3 DD-H1: the three bundle fields of each listed root, exactly (a key missing from the
  // expectation must be missing from the bundle).
  for (const [root, fields] of Object.entries(expected.bundleFields || {})) {
    const bundle = snapshot.bundles.find((b) => b.root === root);
    assert.ok(bundle, `bundle ${root} not detected`);
    const actual = {};
    for (const key of BUNDLE_FIELD_KEYS) {
      if (bundle[key] !== undefined) actual[key] = bundle[key];
    }
    assert.deepEqual(actual, fields, `bundle fields of ${root}`);
  }
  // OKF v0.3 DD-H3: each listed file's `meta` as a subset; a `null` value means "key absent".
  const filesByPath = new Map(snapshot.bundles.flatMap((b) => b.files.map((f) => [f.path, f])));
  for (const [filePath, meta] of Object.entries(expected.fileMeta || {})) {
    const file = filesByPath.get(filePath);
    assert.ok(file, `file ${filePath} not in the snapshot`);
    assert.ok(file.meta && typeof file.meta === 'object', `file ${filePath} has no meta`);
    for (const [key, value] of Object.entries(meta)) {
      if (value === null) assert.ok(!(key in file.meta), `meta.${key} of ${filePath} should be absent`);
      else assert.deepEqual(file.meta[key], value, `meta.${key} of ${filePath}`);
    }
  }
}

/** The bundle fields a `detect` row's `expected.bundleFields` compares (DD-H1). */
const BUNDLE_FIELD_KEYS = ['okfVersion', 'title', 'description'];

/**
 * `meta` row (DD-H2): `parseOkfFrontMatter(input.head)`; every key of `expected` is compared, so a
 * row pins `fields` exactly and the booleans it lists.
 */
function runMetaRow(input, expected) {
  const parsed = parseOkfFrontMatter(input.head);
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(parsed[key], value, `parseOkfFrontMatter().${key}`);
  }
}

/** `id` row (DD-H4): `computeOkfSnapshotId(input.bundles)` equals `expected.id` / differs from `expected.differsFrom`. */
function runIdRow(input, expected) {
  const id = computeOkfSnapshotId(input.bundles);
  assert.match(id, /^[0-9a-f]{64}$/);
  if (expected.id !== undefined) assert.equal(id, expected.id);
  if (expected.differsFrom !== undefined) assert.notEqual(id, expected.differsFrom);
}

function runCompareRow(input, expected) {
  const before = snapshotOf(input.before);
  const after = snapshotOf(input.after);
  assert.equal(before.okfSnapshotId === after.okfSnapshotId, expected.sameId);
}

function runOrderRow(input, expected) {
  const id = computeOkfSnapshotId(input.bundles);
  const reversed = [...input.bundles]
    .reverse()
    .map((b) => ({ ...b, files: [...b.files].reverse() }));
  assert.equal(id === computeOkfSnapshotId(reversed), expected.sameId);
  assert.equal(id, expected.id);
}

// ---------------------------------------------------------------------------
// External KB roots (rules 11–24; hook 5.0.0+)
// ---------------------------------------------------------------------------

/**
 * The hook code the external rows run, bundled with the hook build's own esbuild options
 * (`@loghub/*` aliases, CJS, node22) into a fresh temp folder with the build's `wasm/` files next
 * to it — the same module graph the shipped `send-logs-hook.js` bundle carries. Built once.
 * @returns {{ external: typeof import('../okf-external'), access: *, shell: typeof import('../shell-parsers') }}
 */
let hookBundle = null;
function loadHookBundle() {
  if (hookBundle) return hookBundle;
  const build = require('../../../scripts/build.js');
  const modulesDir = path.join(build.HOOK_ROOT, 'node_modules');
  const esbuild = require(path.join(modulesDir, 'esbuild'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okf-hook-bundle-'));
  const outfile = path.join(outDir, 'okf-algo-bundle.js');
  esbuild.buildSync({
    stdin: {
      contents:
        "module.exports = { external: require('./okf-external'), access: require('@loghub/okf-access'),"
        + " shell: require('./shell-parsers') };",
      resolveDir: build.SOURCE_DIR,
      sourcefile: 'okf-algo-entry.js',
      loader: 'js',
    },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    mainFields: ['main', 'module'],
    conditions: ['require', 'node'],
    alias: build.packageAliases(),
    nodePaths: [modulesDir],
    logLevel: 'warning',
  });
  // The build copies each grammar from its npm package; `shell-parsers.js` finds them in `wasm/`.
  fs.mkdirSync(path.join(outDir, 'wasm'));
  for (const [pkg, file] of build.WASM_FILES) {
    fs.copyFileSync(path.join(modulesDir, pkg, file), path.join(outDir, 'wasm', file));
  }
  hookBundleDir = outDir;
  hookBundle = require(outfile);
  return hookBundle;
}
let hookBundleDir = null;
after(() => {
  if (hookBundleDir) fs.rmSync(hookBundleDir, { recursive: true, force: true });
});

/** Normalised key of a host path (the temp folders of the materialised rows). */
function hostKey(p) {
  const { access } = loadHookBundle();
  const key = access.normaliseExternalKey(p, { msys: process.platform === 'win32' });
  assert.ok(key, `no key for ${p}`);
  return key;
}

/** Deep-replaces `<base>` in every string of `value` with `baseKey`. */
function withBase(value, baseKey) {
  if (typeof value === 'string') return value.split('<base>').join(baseKey);
  if (Array.isArray(value)) return value.map((v) => withBase(v, baseKey));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [withBase(k, baseKey), withBase(v, baseKey)]));
  }
  return value;
}

/** Writes `tree` (paths relative to a fresh base folder) and returns the base folder. */
function materialiseBase(tree) {
  dirCounter += 1;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), `okf-walk-${dirCounter}-`));
  for (const [rel, content] of Object.entries(tree)) {
    const filePath = path.join(base, ...rel.split('/'));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return base;
}

/**
 * `walk` row (rule 14): `walkUpForOkfRoot(start, { projectRoots, home })`. With `input.folders` the
 * folder results are given (`[okf, git]` per folder key, absent = `[0, 0]`); with `input.tree` a
 * real tree is written under a fresh `<base>` and inspected from disk.
 */
function runWalkRow(input, expected) {
  const { external } = loadHookBundle();
  let base = null;
  let baseKey = '';
  if (input.tree) {
    base = materialiseBase(input.tree);
    baseKey = hostKey(base);
  }
  try {
    // Virtual rows already give keys (`/a/b` must not be read as Git Bash `A:/b` on Windows).
    const keyed = (v) => (base && typeof v === 'string' ? external.keyOf(withBase(v, baseKey)) : v);
    const folders = input.folders || null;
    const result = external.walkUpForOkfRoot(keyed(input.start), {
      projectRoots: (input.projectRoots || []).map(keyed),
      home: input.home ? keyed(input.home) : null,
      ...(folders ? { inspect: (key) => folders[key] || [0, 0] } : {}),
    });
    assert.deepEqual(
      { root: result.root, gitRoot: result.gitRoot, stop: result.stop },
      withBase(expected, baseKey),
    );
  } finally {
    if (base) fs.rmSync(base, { recursive: true, force: true });
  }
}

/** `key` row (rule 13): `normaliseExternalKey(path, { msys })` of each `[path, msys]` case. */
function runKeyRow(input, expected) {
  const { access } = loadHookBundle();
  const keys = input.cases.map(([p, msys]) => access.normaliseExternalKey(p, { msys }));
  assert.deepEqual(keys, expected.keys);
}

/**
 * `external` row (rules 17–19): the tree is written as for `detect` (`../kb/…` lands beside the
 * repository); `kbGit` runs `git init` in the KB folder (its git root = the key); then
 * `buildOkfExternalSnapshot({ key, gitRoot, skipDirs: [project root] })`.
 */
function runExternalRow(input, expected) {
  const { buildOkfExternalSnapshot } = require('../okf-snapshot');
  const { base, projectRoot } = materialise({ tree: input.tree }, true);
  const savedCeiling = process.env.GIT_CEILING_DIRECTORIES;
  try {
    const baseKey = hostKey(base);
    const key = withBase(input.root, baseKey);
    if (input.kbGit) {
      const init = spawnSync('git', ['init', '-q'], { cwd: key });
      assert.equal(init.status, 0, 'git init of the KB failed');
    } else {
      process.env.GIT_CEILING_DIRECTORIES = base;
    }
    const build = (now) => buildOkfExternalSnapshot({
      key,
      gitRoot: input.kbGit ? key : null,
      skipDirs: [hostKey(projectRoot)],
      now,
    });
    const built = build(new Date('2026-12-01T00:00:00.000Z'));
    assert.ok(built.line, `unwalkable: ${built.unwalkable}`);
    const line = built.line;
    const want = withBase(expected, baseKey);
    assert.deepEqual(Object.keys(line), want.fields);
    assert.equal(line.type, 'okf-external-snapshot');
    assert.equal(line.schemaVersion, 1);
    assert.equal(line.key, want.key);
    assert.equal(line.takenAt, '2026-12-01T00:00:00.000Z');
    assert.match(line.okfExternalSnapshotId, /^[0-9a-f]{64}$/);
    assert.deepEqual(
      line.bundles.map((b) => ({ root: b.root, index: b.index, files: b.files.map((f) => f.path) })),
      want.bundles,
    );
    assert.deepEqual(line.bundles.flatMap((b) => b.files.filter((f) => f.ignored).map((f) => f.path)), want.ignored);
    assert.deepEqual(line.bundles.filter((b) => b.ignored).map((b) => b.root), want.ignoredBundles);
    if (want.sameIdLater !== undefined) {
      const later = build(new Date('2026-12-02T00:00:00.000Z')).line;
      assert.notEqual(later.takenAt, line.takenAt);
      assert.equal(later.okfExternalSnapshotId === line.okfExternalSnapshotId, want.sameIdLater);
    }
    if (want.inRepoSameId !== undefined) {
      const repoOnly = Object.fromEntries(Object.entries(input.tree).filter(([rel]) => !rel.startsWith('../')));
      const withKb = buildOkfSnapshot({ projectRoot });
      const without = snapshotOf({ tree: repoOnly });
      assert.equal(withKb.okfSnapshotId === without.okfSnapshotId, want.inRepoSameId);
    }
  } finally {
    if (savedCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = savedCeiling;
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/** `stub` row (rule 21): `buildOkfExternalStub(key, omitted, droppedRoots)`. */
function runStubRow(input, expected) {
  const { buildOkfExternalStub } = require('../okf-snapshot');
  const line = buildOkfExternalStub(input.key, input.omitted, input.droppedRoots);
  assert.deepEqual(Object.keys(line), expected.fields);
  assert.equal(line.key, input.key);
  assert.equal(line.omitted, input.omitted);
  assert.deepEqual(line.bundles, expected.bundles);
  assert.match(line.okfExternalSnapshotId, /^[0-9a-f]{64}$/);
  if (expected.differsWithoutDropped !== undefined) {
    const plain = buildOkfExternalStub(input.key, input.omitted);
    assert.equal(plain.okfExternalSnapshotId !== line.okfExternalSnapshotId, expected.differsWithoutDropped);
  }
}

/** The transcript lines of an `okf-access-extraction` row (that doc's Examples preamble). */
function accessRowTranscript(input) {
  const cwd = input.cwd || '/work/acme-app';
  const lines = [];
  let k = 0;
  for (const call of input.calls) {
    for (let r = 0; r < (call.repeat || 1); r++) {
      k += 1;
      const id = call.id || `t${k}`;
      lines.push(JSON.stringify({
        type: 'assistant',
        cwd,
        message: { role: 'assistant', content: [{ type: 'tool_use', id, name: call.name, input: call.input }] },
      }));
      lines.push(JSON.stringify({
        type: 'user',
        cwd,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: call.result || 'x' }] },
      }));
    }
  }
  return `${lines.join('\n')}\n`;
}

/**
 * An `okf-access-extraction` row with `input.externalSnapshots`, through the hook bundle: the
 * `.md` / folder accesses the hook finds outside the row's roots and under a snapshot root must be
 * exactly the `ext:` keys the server's extraction stores (`expected.rows`).
 */
async function runAccessRowOnHook(row) {
  const { external, access, shell } = loadHookBundle();
  const { input, expected } = row;
  const roots = input.roots || ['/work/acme-app'];
  // A drive-letter world is a Windows machine: there the hook reads Git Bash `/d/…` as `D:/…`.
  const msys = roots.some((r) => /^[A-Za-z]:/.test(r));
  const cmp = (key) => (/^[A-Za-z]:/.test(key) ? key.toLowerCase() : key);
  const candidates = input.externalSnapshots.flatMap((s) => [s.key, ...(s.bundles || []).map((b) => b.root)])
    .map((r) => cmp(r.replace(/\/+$/, '')));
  const under = (key) => candidates.some((c) => key === c || key.startsWith(`${c}/`));
  const parsers = row.noParser === true ? { bash: null, powershell: null } : await shell.loadShellParsers();

  const found = new Set();
  for (const call of external.toolCallsOfTranscript(accessRowTranscript(input))) {
    for (const a of access.extractOkfAccessPaths({ name: call.name, input: call.input }, call.cwd, parsers)) {
      const key = access.normaliseExternalKey(a.absPath, { msys });
      if (key === null) continue;
      if (!a.folder && !/\.md$/i.test(key)) continue;
      if (roots.some((r) => access.resolveRepoPath(key, [r]) !== null)) continue;
      if (under(cmp(key))) found.add(cmp(key));
    }
  }
  const serverKeys = new Set(
    expected.rows
      .map((r) => r.pathKey)
      .filter((k) => k.startsWith('ext:'))
      .map((k) => cmp(k.slice('ext:'.length).replace(/(.)\/$/, '$1'))),
  );
  assert.deepEqual([...found].sort(), [...serverKeys].sort());
}

for (const row of loadExamples('okf-access-extraction').filter((r) => r.input.externalSnapshots)) {
  test(`hook ${row.id} (okf-access-extraction external rows)`, () => runAccessRowOnHook(row));
}

for (const row of loadExamples('okf-snapshot')) {
  test(row.id, () => {
    if (row.kind === 'walk') {
      runWalkRow(row.input, row.expected);
    } else if (row.kind === 'key') {
      runKeyRow(row.input, row.expected);
    } else if (row.kind === 'external') {
      runExternalRow(row.input, row.expected);
    } else if (row.kind === 'stub') {
      runStubRow(row.input, row.expected);
    } else if (row.kind === 'compare') {
      runCompareRow(row.input, row.expected);
    } else if (row.kind === 'order') {
      runOrderRow(row.input, row.expected);
    } else if (row.kind === 'meta') {
      runMetaRow(row.input, row.expected);
    } else if (row.kind === 'id') {
      runIdRow(row.input, row.expected);
    } else {
      assert.equal(row.kind, 'detect', `unknown kind ${row.kind}`);
      runDetectRow(row.input, row.expected);
    }
  });
}
