// FR-8 research: measure the gzip compression ratio (inflated / deflated) of real NDJSON upload
// bodies, the way the hook compresses them (zlib.gzipSync, default level).
// Usage: node measure-gzip-ratio.mjs <staging-dir> [maxFiles]
// Reads only regular files ending in .raw (staged plain bodies); writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = process.argv[2];
const maxFiles = Number(process.argv[3] || 5000);
if (!dir) throw new Error('usage: node measure-gzip-ratio.mjs <staging-dir> [maxFiles]');

// Staged bodies (.raw) at the top level, or Claude Code transcripts (.jsonl) anywhere below dir.
const files = fs.readdirSync(dir, { withFileTypes: true, recursive: true })
  .filter((d) => d.isFile() && (d.name.endsWith('.raw') || d.name.endsWith('.jsonl')))
  .map((d) => path.join(d.parentPath ?? d.path, d.name));

// Hook chunk size (upload-logs.js) is ~900 KB compressed; measure whole files and 1 MB slices.
const ratios = [];
const sliceRatios = [];
let gz = 0, skipped = 0, bytes = 0, maxSize = 0;
for (const f of files.slice(0, maxFiles)) {
  const buf = fs.readFileSync(f);
  if (buf.length < 1024) { skipped++; continue; }
  if (buf[0] === 0x1f && buf[1] === 0x8b) { gz++; continue; }
  bytes += buf.length; maxSize = Math.max(maxSize, buf.length);
  ratios.push(buf.length / zlib.gzipSync(buf).length);
  const SLICE = 4 * 1024 * 1024;
  for (let s = 0; s + SLICE <= buf.length; s += SLICE) {
    const sl = buf.subarray(s, s + SLICE);
    sliceRatios.push(sl.length / zlib.gzipSync(sl).length);
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const fmt = (a) => a.length ? `n=${a.length} p50=${q(a, 0.5).toFixed(2)} p99=${q(a, 0.99).toFixed(2)} max=${Math.max(...a).toFixed(2)}` : 'n=0';
console.log(`files=${files.length} measured=${ratios.length} gzipStaged=${gz} skippedTiny=${skipped} totalMB=${(bytes / 1048576).toFixed(1)} maxFileMB=${(maxSize / 1048576).toFixed(2)}`);
console.log(`whole-file ratio: ${fmt(ratios)}`);
console.log(`4MB-slice ratio:  ${fmt(sliceRatios)}`);
