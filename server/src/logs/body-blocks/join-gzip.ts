import { promisify } from 'util';
import * as zlib from 'zlib';

/**
 * One gzip stream of a whole body, joined from parts compressed per block (algorithm
 * `log-body-blocks`, `docs/knowledgebase/algorithms/log-body-blocks.md`).
 *
 * A part is raw deflate of the block's `body::text` without its outer brackets. It ends with a
 * full flush, so it stops on a byte boundary and the next part needs no history. The brackets and
 * the `, ` between blocks are small uncompressed deflate blocks. The CRC of the trailer is
 * combined from the CRCs of the parts, so nothing is decompressed.
 */

const deflateRawAsync = promisify<
  zlib.InputType,
  zlib.ZlibOptions,
  NonSharedBuffer
>(zlib.deflateRaw);

/** Compression level of the parts. */
export const BLOCK_GZIP_LEVEL = 6;

/** The compressed part of one block: `log_blocks.gz`, `gz_crc32` and `gz_text_bytes`. */
export interface GzipPart {
  gz: Buffer;
  gzCrc32: number;
  gzTextBytes: number;
}

/** `matrix` × `vector` over GF(2). */
function times(matrix: readonly number[], vector: number): number {
  let sum = 0;
  for (let i = 0, rest = vector; rest !== 0; i++, rest >>>= 1) {
    if (rest & 1) sum ^= matrix[i];
  }
  return sum >>> 0;
}

function square(matrix: readonly number[]): number[] {
  return matrix.map((row) => times(matrix, row));
}

/** The operator that advances a CRC-32 over one zero byte. */
const ZERO_BYTE: readonly number[] = (() => {
  const bit = [0xedb88320];
  for (let i = 0; i < 31; i++) bit.push((1 << i) >>> 0);
  return square(square(square(bit)));
})();

/** CRC-32 of `a + b` from the CRC-32 of each and the byte length of `b`. */
export function combineCrc32(
  crcA: number,
  crcB: number,
  lengthB: number,
): number {
  let matrix = ZERO_BYTE;
  let crc = crcA;
  for (let n = lengthB; n > 0; n = Math.floor(n / 2)) {
    if (n % 2 === 1) crc = times(matrix, crc);
    matrix = square(matrix);
  }
  return (crc ^ crcB) >>> 0;
}

/** Compresses one block. `arrayText` is the JSON text of the block's array, brackets included. */
export async function compressBlockText(arrayText: string): Promise<GzipPart> {
  const text = Buffer.from(arrayText.slice(1, -1), 'utf8');
  const gz = await deflateRawAsync(text, {
    level: BLOCK_GZIP_LEVEL,
    finishFlush: zlib.constants.Z_FULL_FLUSH,
  });
  return { gz, gzCrc32: zlib.crc32(text), gzTextBytes: text.length };
}

/** A few bytes as an uncompressed deflate block. */
function literal(value: string): GzipPart {
  const text = Buffer.from(value, 'latin1');
  const head = Buffer.from([0, text.length, 0, ~text.length & 0xff, 0xff]);
  return {
    gz: Buffer.concat([head, text]),
    gzCrc32: zlib.crc32(text),
    gzTextBytes: text.length,
  };
}

const HEADER = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
const OPEN = literal('[');
const SEPARATOR = literal(', ');
const CLOSE = literal(']');
/** An empty uncompressed deflate block with the "last block" bit. */
const LAST = Buffer.from([1, 0, 0, 0xff, 0xff]);
const TRAILER_BYTES = 8;

/** Size of the stream {@link joinGzip} gives for `partCount` parts of `gzBytes` bytes together. */
export function joinedGzipBytes(partCount: number, gzBytes: number): number {
  return (
    HEADER.length +
    OPEN.gz.length +
    gzBytes +
    Math.max(0, partCount - 1) * SEPARATOR.gz.length +
    CLOSE.gz.length +
    LAST.length +
    TRAILER_BYTES
  );
}

/**
 * The chunks of one gzip stream (one member) whose content is the text of the whole array. Takes
 * the parts in block order and holds one at a time.
 */
export async function* joinGzip(
  parts: Iterable<GzipPart> | AsyncIterable<GzipPart>,
): AsyncGenerator<Buffer> {
  let crc = 0;
  let length = 0;
  const add = (part: GzipPart): Buffer => {
    crc = combineCrc32(crc, part.gzCrc32, part.gzTextBytes);
    length += part.gzTextBytes;
    return part.gz;
  };
  yield HEADER;
  yield add(OPEN);
  let first = true;
  for await (const part of parts) {
    if (!first) yield add(SEPARATOR);
    first = false;
    yield add(part);
  }
  yield add(CLOSE);
  yield LAST;
  const trailer = Buffer.alloc(TRAILER_BYTES);
  trailer.writeUInt32LE(crc, 0);
  // The gzip trailer holds the length modulo 2^32.
  trailer.writeUInt32LE(length % 0x1_0000_0000, 4);
  yield trailer;
}
