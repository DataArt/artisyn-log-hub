'use strict';
/**
 * Question 1 — cost of a large external OKF KB, measured with the hook's own (unchanged) modules.
 *
 * For each fixture of `gen-fixtures.js` the bundle root (the external root of FR-2) is walked as
 * FR-4 says: `detectOkfBundles` over that root's subtree only, one `git check-ignore --stdin -z`
 * with cwd = that root (paths relative to it), then `buildOkfSnapshot` with a fresh work dir
 * (empty content-hash cache = "cold") and again with the same work dir ("warm" = stat-only).
 * `fs.readFileSync` / `fs.openSync` / `fs.statSync` calls on `.md` files are counted to prove the
 * warm run reads nothing. Body sizes are reported raw, gzip (zlib default level, as the hook's
 * `gzipSync`) and zstd level 3 (the hook's `ZSTD_LEVEL`).
 *
 * The OS page cache is warm in every run (the fixture was just written or read); "cold" means
 * the hook's hash cache is empty, not the disk cache.
 *
 * Usage: node measure-large.js            (run gen-fixtures.js first)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { FIXTURES, HOOK_TOOL_DIR, removeFixtureDir, timed, fmtBytes, writeResult } = require('./lib');

// --- fs call counters (installed before the hook modules are loaded; they call fs.<fn> at run time)
const counts = { read: 0, open: 0, stat: 0 };
const isMd = (p) => typeof p === 'string' && p.toLowerCase().endsWith('.md');
for (const [fn, key] of [['readFileSync', 'read'], ['openSync', 'open'], ['statSync', 'stat']]) {
  const orig = fs[fn];
  fs[fn] = function counted(p, ...rest) {
    if (isMd(p)) counts[key]++;
    return orig.call(fs, p, ...rest);
  };
}
const resetCounts = () => { counts.read = 0; counts.open = 0; counts.stat = 0; };

const okf = require(path.join(HOOK_TOOL_DIR, 'okf-snapshot.js'));
const { gitWithInput } = require(path.join(HOOK_TOOL_DIR, 'git-context.js'));

const HAS_ZSTD = typeof zlib.zstdCompressSync === 'function';
const LOGS_MAX_BODY_MB_PUBLIC = 64;
const OKF_SNAPSHOT_MAX_BYTES = 10 * 1024 * 1024; // server okf-snapshot.ts
const CHUNK_SIZE_BYTES = 900 * 1024; // hook upload-logs.js

/** @param {Buffer} buf */
function sizes(buf) {
  const gz = timed(() => zlib.gzipSync(buf));
  const out = { raw: buf.length, gzip: gz.value.length, gzipMs: +gz.ms.toFixed(1) };
  if (HAS_ZSTD) {
    const zs = timed(() => zlib.zstdCompressSync(buf, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 3 } }));
    out.zstd = zs.value.length;
    out.zstdMs = +zs.ms.toFixed(1);
  }
  return out;
}

/**
 * The FR-4 line for one external root, built from the in-repo snapshot shape: same bundles
 * (paths relative to the external root), plus key / label. Only the size matters here.
 * @param {*} snap @param {string} key
 */
function externalLine(snap, key) {
  return {
    type: 'okf-external-snapshot',
    key,
    label: key,
    okfExternalSnapshotId: snap.okfSnapshotId,
    schemaVersion: 1,
    bundles: snap.bundles,
  };
}

/** @param {string} name @param {string} kbRel */
function measure(name, kbRel) {
  const kbRoot = path.join(FIXTURES, name, ...kbRel.split('/'));
  if (!fs.existsSync(kbRoot)) throw new Error(`${kbRoot} missing — run gen-fixtures.js first`);
  const workDir = path.join(FIXTURES, 'workdirs', name);
  if (fs.existsSync(workDir)) removeFixtureDir(workDir);
  fs.mkdirSync(workDir, { recursive: true });
  const r = { fixture: name, kbRoot: `<fixtures>/${name}/${kbRel}` };

  resetCounts();
  const det = timed(() => okf.detectOkfBundles(kbRoot, okf.OKF_DEFAULT_EXCLUDE));
  const det2 = timed(() => okf.detectOkfBundles(kbRoot, okf.OKF_DEFAULT_EXCLUDE));
  const files = det.value.flatMap((b) => b.files);
  r.bundles = det.value.map((b) => ({ root: b.root, files: b.files.length }));
  r.fileCount = files.length;
  r.detectMs = [+det.ms.toFixed(1), +det2.ms.toFixed(1)];

  const ign = timed(() => gitWithInput(['check-ignore', '--stdin', '-z'], kbRoot, files.join('\0') + '\0', 5000));
  r.checkIgnore = {
    ms: +ign.ms.toFixed(1),
    status: ign.value.status,
    ignored: ign.value.stdout.split('\0').filter(Boolean).length,
  };

  resetCounts();
  const noCache = timed(() => okf.buildOkfSnapshot({ projectRoot: kbRoot }));
  r.buildNoCache = { ms: +noCache.ms.toFixed(1), ...counts };

  resetCounts();
  const cold = timed(() => okf.buildOkfSnapshot({ projectRoot: kbRoot, workDir }));
  r.buildColdCache = { ms: +cold.ms.toFixed(1), ...counts };

  resetCounts();
  const warm = timed(() => okf.buildOkfSnapshot({ projectRoot: kbRoot, workDir }));
  r.buildWarmCache = { ms: +warm.ms.toFixed(1), ...counts };
  r.sameIdColdWarm = cold.value && warm.value && cold.value.okfSnapshotId === warm.value.okfSnapshotId;
  r.hashCacheFileBytes = fs.statSync(path.join(workDir, 'okf-state.json')).size;

  const snap = warm.value;
  const key = `D:/work/${name}/${kbRel}`; // a typical key length; the real one is the absolute root
  const line = Buffer.from(JSON.stringify(externalLine(snap, key)) + '\n');
  r.body = sizes(line);
  const plain = {
    ...snap,
    bundles: snap.bundles.map((b) => ({
      root: b.root, index: b.index, ignored: b.ignored,
      files: b.files.map((f) => ({ path: f.path, ignored: f.ignored, size: f.size, hash: f.hash })),
    })),
  };
  r.bodyWithoutMeta = sizes(Buffer.from(JSON.stringify(externalLine(plain, key)) + '\n'));
  r.bytesPerFile = +(r.body.raw / r.fileCount).toFixed(1);
  r.ignoredFlagsInSnapshot = snap.bundles.reduce((n, b) => n + b.files.filter((f) => f.ignored).length, 0);
  return r;
}

try {
  const results = [
    measure('big-kb-repo', 'docs/kb'),
    measure('many-kb-repo', 'kb'),
  ];
  for (const r of results) {
    process.stdout.write(`\n== ${r.fixture} (${r.kbRoot}) — ${r.fileCount} files in ${r.bundles.length} bundles ${JSON.stringify(r.bundles)}\n`);
    process.stdout.write(`detect walk: ${r.detectMs.join(' ms, ')} ms (1st, 2nd)\n`);
    process.stdout.write(`git check-ignore: ${r.checkIgnore.ms} ms, exit ${r.checkIgnore.status}, ${r.checkIgnore.ignored} ignored\n`);
    for (const k of ['buildNoCache', 'buildColdCache', 'buildWarmCache']) {
      const b = r[k];
      process.stdout.write(`${k}: ${b.ms} ms (md reads ${b.read}, opens ${b.open}, stats ${b.stat})\n`);
    }
    process.stdout.write(`same id cold/warm: ${r.sameIdColdWarm}; okf-state.json with the hash cache: ${fmtBytes(r.hashCacheFileBytes)}\n`);
    for (const k of ['body', 'bodyWithoutMeta']) {
      const s = r[k];
      process.stdout.write(`${k}: raw ${fmtBytes(s.raw)}, gzip ${fmtBytes(s.gzip)} (${s.gzipMs} ms)` +
        (HAS_ZSTD ? `, zstd-3 ${fmtBytes(s.zstd)} (${s.zstdMs} ms)` : ', zstd n/a') +
        ` — ratio gzip ${(s.raw / s.gzip).toFixed(1)}x${HAS_ZSTD ? `, zstd ${(s.raw / s.zstd).toFixed(1)}x` : ''}\n`);
    }
    process.stdout.write(`raw bytes per file: ${r.bytesPerFile}\n`);
  }

  // Budget arithmetic (question 1, last part).
  const many = results[1];
  const perFile = many.body.raw / many.fileCount;
  const budget = {
    nodeVersion: process.version,
    zstdAvailable: HAS_ZSTD,
    filesAt10MiBRaw: Math.floor(OKF_SNAPSHOT_MAX_BYTES / perFile),
    fullBundles10MiBRawPer64MiBInflated: Math.floor(LOGS_MAX_BODY_MB_PUBLIC / 10),
    fullBundles10MiBRawPer64MiBIfLimitWereCompressedGzip: Math.floor((LOGS_MAX_BODY_MB_PUBLIC * 1024 * 1024) / (OKF_SNAPSHOT_MAX_BYTES * many.body.gzip / many.body.raw)),
    fullBundles10MiBRawPer64MiBIfLimitWereCompressedZstd: HAS_ZSTD
      ? Math.floor((LOGS_MAX_BODY_MB_PUBLIC * 1024 * 1024) / (OKF_SNAPSHOT_MAX_BYTES * many.body.zstd / many.body.raw)) : null,
    chunkRequestsFor10MiBRawGzip: Math.ceil((OKF_SNAPSHOT_MAX_BYTES * many.body.gzip / many.body.raw) / CHUNK_SIZE_BYTES),
    chunkRequestsFor10MiBRawZstd: HAS_ZSTD ? Math.ceil((OKF_SNAPSHOT_MAX_BYTES * many.body.zstd / many.body.raw) / CHUNK_SIZE_BYTES) : null,
  };
  process.stdout.write(`\n== budget\n${JSON.stringify(budget, null, 2)}\n`);
  writeResult('measure-large.json', { results, budget });
  process.exit(0);
} catch (err) {
  process.stderr.write(`measure-large: ${err.stack || err.message}\n`);
  process.exit(1);
}
