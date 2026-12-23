'use strict';

const zlib = require('zlib');

/** GF(2) helpers of zlib's crc32_combine. */
function times(mat, vec) {
  let sum = 0;
  for (let i = 0; vec !== 0; i++, vec >>>= 1) if (vec & 1) sum ^= mat[i];
  return sum >>> 0;
}
const square = (mat) => mat.map((row) => times(mat, row));

/** crc32(a + b) from crc32(a), crc32(b) and the byte length of b. */
function crcCombine(a, b, lenB) {
  let mat = [0xedb88320];
  for (let i = 0, row = 1; i < 31; i++, row = (row << 1) >>> 0) mat.push(row);
  mat = square(square(square(mat))); // one zero byte
  let crc = a;
  for (let n = lenB; n > 0; n = Math.floor(n / 2)) {
    if (n % 2 === 1) crc = times(mat, crc);
    mat = square(mat);
  }
  return (crc ^ b) >>> 0;
}

/** What is stored per block: a deflate segment that ends on a byte boundary and needs no history. */
function segment(text) {
  const buf = Buffer.from(text);
  const data = zlib.deflateRawSync(buf, { level: 6, finishFlush: zlib.constants.Z_FULL_FLUSH });
  return { data, crc: zlib.crc32(buf), length: buf.length };
}

/** A few literal bytes as a stored (uncompressed) deflate block. */
function literal(text) {
  const buf = Buffer.from(text);
  const head = Buffer.from([0, buf.length, 0, ~buf.length & 0xff, 0xff]);
  return { data: Buffer.concat([head, buf]), crc: zlib.crc32(buf), length: buf.length };
}

const HEADER = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
const LAST = Buffer.from([1, 0, 0, 0xff, 0xff]);

/** One gzip stream (one member) of `[` + block, block, … + `]`. */
function* joinGzip(segments) {
  let crc = 0;
  let length = 0;
  const add = (s) => {
    crc = crcCombine(crc, s.crc, s.length);
    length += s.length;
    return s.data;
  };
  yield HEADER;
  yield add(literal('['));
  let first = true;
  for (const s of segments) {
    if (!first) yield add(literal(', '));
    first = false;
    yield add(s);
  }
  yield add(literal(']'));
  yield LAST;
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(crc, 0);
  tail.writeUInt32LE(length % 4294967296, 4);
  yield tail;
}

module.exports = { segment, joinGzip };
