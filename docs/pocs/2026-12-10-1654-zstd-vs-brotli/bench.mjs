// Compares gzip, brotli and zstd on the repo's own NDJSON transcript fixtures, at the body sizes the
// hook sends (small realtime batches up to whole chunk uploads). Node built-ins only.
// Usage (from this folder): node bench.mjs
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync, gzipSync, brotliCompressSync, brotliDecompressSync, constants as Z } from 'node:zlib';
import * as zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const SOURCES = [
  'tests/golden/gs-09-windows-paths/session.jsonl',
  'tests/golden/gs-05-skills-rules-mcp-workflow/session.jsonl',
  'tests/corpus/sets/2026-10_cc-2.1.280/node-service__plain-edit/session.jsonl.gz',
  'tests/corpus/sets/2026-10_cc-2.1.280/js-cli__read-only-qa/session.jsonl.gz',
  'tests/corpus/sets/2026-10_cc-2.1.280/ts-webapp__fan-out/session.jsonl.gz',
];

const parts = [];
for (const rel of SOURCES) {
  const p = resolve(repo, rel);
  if (!existsSync(p)) throw new Error(`fixture missing: ${rel}`);
  const raw = readFileSync(p);
  parts.push(rel.endsWith('.gz') ? gunzipSync(raw) : raw);
}
const corpus = Buffer.concat(parts);

const hasZstd = typeof zlib.zstdCompressSync === 'function';
const CODECS = [
  { name: 'gzip-6', c: (b) => gzipSync(b, { level: 6 }), d: (b) => gunzipSync(b) },
  { name: 'br-4', c: (b) => brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 4, [Z.BROTLI_PARAM_SIZE_HINT]: b.length } }), d: (b) => brotliDecompressSync(b) },
  { name: 'br-6', c: (b) => brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 6, [Z.BROTLI_PARAM_SIZE_HINT]: b.length } }), d: (b) => brotliDecompressSync(b) },
  { name: 'br-11', c: (b) => brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 11, [Z.BROTLI_PARAM_SIZE_HINT]: b.length } }), d: (b) => brotliDecompressSync(b) },
];
if (hasZstd) {
  for (const level of [3, 9]) {
    CODECS.push({
      name: `zstd-${level}`,
      c: (b) => zlib.zstdCompressSync(b, { params: { [Z.ZSTD_c_compressionLevel]: level } }),
      d: (b) => zlib.zstdDecompressSync(b),
    });
  }
}

// Newline-aligned prefix of the corpus of about `size` bytes.
function sample(size) {
  if (size >= corpus.length) return corpus;
  const nl = corpus.indexOf(0x0a, size);
  return corpus.subarray(0, nl === -1 ? corpus.length : nl + 1);
}

function timeMs(fn, input, minMs = 150) {
  let n = 0;
  const t0 = process.hrtime.bigint();
  let out;
  do {
    out = fn(input);
    n++;
  } while (Number(process.hrtime.bigint() - t0) / 1e6 < minMs);
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6 / n, out };
}

const SIZES = [2 * 1024, 8 * 1024, 64 * 1024, 768 * 1024, corpus.length];
console.log(`node ${process.version}; zstd in zlib: ${hasZstd}; corpus ${corpus.length} bytes`);
console.log('size_in\tcodec\twire\t%_of_gzip\tcompress_ms\tdecompress_ms');
for (const size of SIZES) {
  const input = sample(size);
  let gzipWire = 0;
  for (const codec of CODECS) {
    const { ms: cMs, out } = timeMs(codec.c, input);
    const { ms: dMs, out: back } = timeMs(codec.d, out);
    if (!back.equals(input)) throw new Error(`${codec.name} round-trip mismatch`);
    if (codec.name === 'gzip-6') gzipWire = out.length;
    const pct = ((out.length / gzipWire) * 100).toFixed(1);
    console.log(`${input.length}\t${codec.name}\t${out.length}\t${pct}\t${cMs.toFixed(3)}\t${dMs.toFixed(3)}`);
  }
}
