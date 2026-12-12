'use strict';
/**
 * PoC sizes: the PoC bundles and WASM files, plus a full-payload estimate — every hook script that
 * Node runs directly bundled as its own entry point (send-logs-hook with the OKF runtime), plain
 * and minified — against today's payload (the HOOK_JS_FILES sources). Each payload is also packed
 * as a gzip tarball (ustar + zlib level 9, like `npm pack`).
 *
 *   node sizes.js        (after node build.js)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const esbuild = require('esbuild');

const POC = __dirname;
const REPO = path.resolve(POC, '..', '..', '..');
const HOOK_DIR = path.join(REPO, 'hook', '.claude', 'telemetry_tool');
const DIST = path.join(POC, 'dist');

// Scripts Node starts directly: hooks.json commands, spawned siblings, the bin/ copies and the
// installer's `--installer` CLI.
const RUN_ENTRIES = [
  'telemetry-hook', 'lifecycle-hook', 'send-logs-hook', 'tool-wrap-powershell',
  'post-turn-analysis-hook', 'post-turn-analysis-worker', 'prompt-upload-hook', 'tool-wrap-tee',
  'otel-receiver', 'otel-ensure-receiver', 'user-state-bootstrap',
];

/** Minimal ustar archive of [name, Buffer] pairs. */
function tar(files) {
  const blocks = [];
  for (const [name, data] of files) {
    const h = Buffer.alloc(512);
    h.write(`package/${name}`, 0, 100, 'utf8');
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write('0', 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks), { level: 9 });
}

function sumBytes(files) {
  return files.reduce((s, [, d]) => s + d.length, 0);
}

function kb(n) {
  return `${(n / 1024).toFixed(1)} KiB`;
}

function hookJsFiles() {
  const src = fs.readFileSync(path.join(REPO, 'scripts', 'build-hooks-installer.js'), 'utf8');
  const m = src.match(/const HOOK_JS_FILES = \[([\s\S]*?)\];/);
  if (!m) throw new Error('HOOK_JS_FILES not found in build-hooks-installer.js');
  return [...m[1].matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
}

function bundleAll(minify) {
  const entryPoints = {};
  for (const e of RUN_ENTRIES) entryPoints[e] = path.join(HOOK_DIR, `${e}.js`);
  entryPoints['send-logs-hook'] = path.join(POC, 'src', 'send-logs-okf-entry.js');
  const r = esbuild.buildSync({
    entryPoints,
    outdir: path.join(POC, 'build-mem'),
    write: false,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    mainFields: ['main', 'module'],
    conditions: ['require', 'node'],
    alias: { '@loghub/bash-view': path.join(REPO, 'packages', 'bash-view', 'src', 'index.ts') },
    minify,
    legalComments: 'none',
    logLevel: 'error',
  });
  return r.outputFiles.map((f) => [path.basename(f.path), Buffer.from(f.contents)]);
}

try {
  const lines = [];
  lines.push('PoC dist/:');
  for (const f of fs.readdirSync(DIST).filter((n) => n.endsWith('.js'))) {
    lines.push(`  ${f}  ${fs.statSync(path.join(DIST, f)).size} B`);
  }
  const wasm = fs.readdirSync(path.join(DIST, 'wasm'))
    .map((n) => [`wasm/${n}`, fs.readFileSync(path.join(DIST, 'wasm', n))]);
  for (const [n, d] of wasm) lines.push(`  ${n}  ${d.length} B  (gzip ${zlib.gzipSync(d, { level: 9 }).length} B)`);
  const distFiles = fs.readdirSync(DIST).filter((n) => !n.startsWith('wasm'))
    .map((n) => [n, fs.readFileSync(path.join(DIST, n))]).concat(wasm);
  lines.push(`  dist/ total ${kb(sumBytes(distFiles))}, tar.gz ${kb(tar(distFiles).length)}`);

  const version = ['version.json', fs.readFileSync(path.join(HOOK_DIR, 'version.json'))];
  const current = hookJsFiles().map((n) => [n, fs.readFileSync(path.join(HOOK_DIR, n))]);
  current.push(version);
  lines.push(`Today: HOOK_JS_FILES (${current.length - 1} files) + version.json: ${kb(sumBytes(current))}, tar.gz ${kb(tar(current).length)}`);

  for (const minify of [false, true]) {
    const js = bundleAll(minify);
    const payload = js.concat([version], wasm);
    lines.push(`Bundled payload (${js.length} entry points${minify ? ', minified' : ''}): js ${kb(sumBytes(js))}, + wasm ${kb(sumBytes(payload))}, tar.gz ${kb(tar(payload).length)}`);
    lines.push(`  of it send-logs-hook.js (with OKF runtime) ${kb(js.find(([n]) => n === 'send-logs-hook.js')[1].length)}`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  process.exit(0);
} catch (err) {
  process.stderr.write(`sizes error: ${err.message}\n`);
  process.exit(1);
}
