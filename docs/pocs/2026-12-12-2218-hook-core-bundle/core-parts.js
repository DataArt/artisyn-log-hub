#!/usr/bin/env node
'use strict';
/**
 * Prints the biggest inputs of a PoC core.js (esbuild metafile is not kept, so this re-reads the
 * linked map: bytes per source are counted from the mappings of the generated file).
 *
 * Usage: node core-parts.js [buildDir]   (default ./out/min) — prints the top 15 sources by bytes.
 */
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || path.join(__dirname, 'out', 'min'));
const code = fs.readFileSync(path.join(dir, 'core.js'), 'utf8');
const map = JSON.parse(fs.readFileSync(path.join(dir, 'core.js.map'), 'utf8'));
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decode(seg) {
  const out = [];
  let v = 0;
  let shift = 0;
  for (const ch of seg) {
    const d = B64.indexOf(ch);
    v += (d & 31) << shift;
    if (d & 32) { shift += 5; continue; }
    out.push(v & 1 ? -(v >>> 1) : v >>> 1);
    v = 0;
    shift = 0;
  }
  return out;
}
const lines = code.split('\n');
const bytes = new Map();
let src = 0;
map.mappings.split(';').forEach((lineMap, li) => {
  const line = lines[li] || '';
  let col = 0;
  const segs = lineMap ? lineMap.split(',').map(decode) : [];
  const starts = [];
  for (const s of segs) {
    col += s[0];
    if (s.length >= 4) src += s[1];
    starts.push([col, s.length >= 4 ? src : null]);
  }
  for (let i = 0; i < starts.length; i++) {
    const [c, s] = starts[i];
    if (s === null) continue;
    const end = i + 1 < starts.length ? starts[i + 1][0] : line.length;
    const name = map.sources[s];
    bytes.set(name, (bytes.get(name) || 0) + (end - c));
  }
});
const total = [...bytes.values()].reduce((a, b) => a + b, 0);
const root = path.resolve(__dirname, '..', '..', '..').split(path.sep).join('/');
for (const [name, b] of [...bytes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  console.log(`${String(b).padStart(8)}  ${name.replace(root + '/', '')}`);
}
console.log(`${String(total).padStart(8)}  (mapped bytes, of ${Buffer.byteLength(code)} in core.js)`);
