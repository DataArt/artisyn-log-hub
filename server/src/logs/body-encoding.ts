import { Duplex } from 'stream';
import * as zlib from 'zlib';

// The shared body-encoding module (FR-10 / FR-11 of 2026-12-10-otel-loss-waf-heal).
//
// One place decides what a request or staged body is (`detectBodyEncoding`), what inflated size
// it declares (`declaredInflatedSize`) and inflates it under the ingest limits
// (`boundedInflateStream`). Every caller — the `/api/v2/logs` inflater, the `/api/v2/otel-realtime`
// pre-parser and the upload-queue worker — goes through it, so gzip, zstd and plain bodies get the
// same size, ratio and window bounds everywhere.
//
// Algorithm doc: docs/knowledgebase/algorithms/ingest-body-inflate.md.

/** A body encoding the server can inflate. */
export type BodyEncoding = 'identity' | 'gzip' | 'zstd';

/**
 * What {@link detectBodyEncoding} decides: an inflatable encoding, `unsupported` (a declared
 * `Content-Encoding` this route does not take → 415) or `mismatch` (a declared gzip / zstd whose
 * bytes do not start with that encoding's magic → 400 `Malformed <encoding> request body`).
 */
export type DetectedBodyEncoding = BodyEncoding | 'unsupported' | 'mismatch';

/** gzip member magic `1F 8B`. */
export const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);
/** zstd frame magic `28 B5 2F FD` (0xFD2FB528 little-endian). */
export const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
/** The longest magic: a caller hands {@link detectBodyEncoding} at least this many bytes. */
export const BODY_MAGIC_BYTES = ZSTD_MAGIC.length;

/** `ZSTD_d_windowLogMax`: frames needing a window over 2^23 (8 MiB) are refused as corrupt. */
export const ZSTD_WINDOW_LOG_MAX = 23;

/** `true` when this Node's zlib can inflate zstd (`zlib.createZstdDecompress`). */
export function serverHasZstd(): boolean {
  return typeof zlib.createZstdDecompress === 'function';
}

/** Options of {@link detectBodyEncoding}: what the calling route accepts. */
export interface DetectBodyEncodingOptions {
  /** The route accepts zstd (and the server's zlib has it). Otherwise zstd is `unsupported`. */
  zstd: boolean;
  /**
   * An undeclared body is sniffed for the compressed magic (a proxy stripped
   * `Content-Encoding`). Off → an undeclared body is always `identity`.
   */
  sniff: boolean;
}

/**
 * Normalise a `Content-Encoding` header value: `''` / `identity` → `identity`; anything else is
 * lower-cased and trimmed. A list (`gzip, br`) is returned as is and is unsupported.
 */
function normaliseDeclared(header: string | undefined): string {
  const value = (header ?? '').trim().toLowerCase();
  return value === '' ? 'identity' : value;
}

function startsWith(bytes: Uint8Array, magic: Buffer): boolean {
  if (bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

/**
 * Decide a body's encoding from its declared `Content-Encoding` and its first bytes.
 *
 * `firstBytes` holds at least {@link BODY_MAGIC_BYTES} bytes, or the whole body when it is
 * shorter. A declared gzip / zstd must start with its magic, else `mismatch`; a declared encoding
 * the route does not take is `unsupported`; an undeclared body is sniffed only when
 * `options.sniff` is set (zstd magic only when `options.zstd`).
 */
export function detectBodyEncoding(
  declaredHeader: string | undefined,
  firstBytes: Uint8Array,
  options: DetectBodyEncodingOptions,
): DetectedBodyEncoding {
  const declared = normaliseDeclared(declaredHeader);
  if (declared === 'identity') {
    // An explicit `identity` header is not sniffed: only an absent header can have been stripped.
    if (!options.sniff || (declaredHeader ?? '').trim() !== '')
      return 'identity';
    if (startsWith(firstBytes, GZIP_MAGIC)) return 'gzip';
    if (options.zstd && startsWith(firstBytes, ZSTD_MAGIC)) return 'zstd';
    return 'identity';
  }
  if (declared === 'gzip') {
    return startsWith(firstBytes, GZIP_MAGIC) ? 'gzip' : 'mismatch';
  }
  if (declared === 'zstd' && options.zstd) {
    return startsWith(firstBytes, ZSTD_MAGIC) ? 'zstd' : 'mismatch';
  }
  return 'unsupported';
}

/**
 * The inflated size a body declares: the gzip ISIZE trailer (the size modulo 2^32 of the last
 * member), the zstd `Frame_Content_Size` of the first frame, or the length of a plain body.
 * `null` when the body declares none: a zstd frame without `Frame_Content_Size` (a streaming
 * compressor), or a body too short to hold the field. The real size is enforced by
 * {@link boundedInflateStream} either way.
 */
export function declaredInflatedSize(
  encoding: BodyEncoding,
  buf: Uint8Array,
): number | null {
  const bytes = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (encoding === 'identity') return bytes.length;
  if (encoding === 'gzip') {
    // 10-byte header + at least an empty deflate block + 8-byte trailer.
    if (bytes.length < 18) return null;
    return bytes.readUInt32LE(bytes.length - 4);
  }
  // zstd frame header: magic (4), Frame_Header_Descriptor (1), [Window_Descriptor (1)],
  // [Dictionary_ID (0/1/2/4)], [Frame_Content_Size (0/1/2/4/8)].
  if (bytes.length < 5 || !startsWith(bytes, ZSTD_MAGIC)) return null;
  const fhd = bytes[4];
  const fcsFlag = fhd >> 6;
  const singleSegment = (fhd & 0x20) !== 0;
  const didSize = [0, 1, 2, 4][fhd & 0x03];
  const fcsSize =
    fcsFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
  if (fcsSize === 0) return null;
  const at = 5 + (singleSegment ? 0 : 1) + didSize;
  if (bytes.length < at + fcsSize) return null;
  if (fcsSize === 1) return bytes.readUInt8(at);
  if (fcsSize === 2) return bytes.readUInt16LE(at) + 256;
  if (fcsSize === 4) return bytes.readUInt32LE(at);
  return Number(bytes.readBigUInt64LE(at));
}

/** Limits of {@link boundedInflateStream}; the values are those of the calling route. */
export interface InflateLimits {
  /** Largest inflated output, and largest compressed input, in bytes. */
  maxBytes: number;
  /** Largest inflated / compressed ratio, once the output passes `ratioAfterBytes`. */
  maxRatio: number;
  /** Inflated bytes after which `maxRatio` is enforced. */
  ratioAfterBytes: number;
}

/**
 * A body broke a limit while inflating. `reason` says which: the inflated (or compressed) size,
 * or the compression ratio. Deliberately carries no `code` property, so `classifyUploadError`
 * does not read it as a server error.
 */
export class InflateTooLargeError extends Error {
  constructor(readonly reason: 'size' | 'ratio') {
    super(
      reason === 'size'
        ? 'Request body exceeds the allowed size'
        : 'Request body exceeds the allowed compression ratio',
    );
    this.name = 'InflateTooLargeError';
  }
}

/**
 * A compressed body could not be inflated: corrupt past its magic, truncated, or (zstd) needing
 * a window over 2^{@link ZSTD_WINDOW_LOG_MAX}. No `code` property, see {@link InflateTooLargeError}.
 */
export class InflateCorruptError extends Error {
  constructor(readonly encoding: BodyEncoding) {
    super(`Malformed ${encoding} request body`);
    this.name = 'InflateCorruptError';
  }
}

function createDecoder(
  encoding: 'gzip' | 'zstd',
): zlib.Gunzip | zlib.ZstdDecompress {
  if (encoding === 'gzip') return zlib.createGunzip();
  return zlib.createZstdDecompress({
    params: { [zlib.constants.ZSTD_d_windowLogMax]: ZSTD_WINDOW_LOG_MAX },
  });
}

/**
 * A duplex stream: write the body as received, read it inflated. It enforces the limits on the
 * running byte counts and fails with {@link InflateTooLargeError} or
 * {@link InflateCorruptError} — never with a raw zlib error. An `identity` body passes through
 * unchanged under the same size limit. Backpressure is kept on both sides.
 */
export function boundedInflateStream(
  encoding: BodyEncoding,
  limits: InflateLimits,
): Duplex {
  return new BoundedInflate(encoding, limits);
}

class BoundedInflate extends Duplex {
  private readonly decoder: zlib.Gunzip | zlib.ZstdDecompress | null;
  private compressedBytes = 0;
  private inflatedBytes = 0;
  /** Identity mode: the write callback held back until the reader asks for more. */
  private pendingWrite: (() => void) | null = null;

  constructor(
    private readonly encoding: BodyEncoding,
    private readonly limits: InflateLimits,
  ) {
    super();
    this.decoder = encoding === 'identity' ? null : createDecoder(encoding);
    if (this.decoder) {
      const decoder = this.decoder;
      decoder.on('data', (chunk: Buffer) => {
        if (!this.accept(chunk)) return;
        if (!this.push(chunk)) decoder.pause();
      });
      decoder.on('end', () => {
        this.push(null);
      });
      decoder.on('error', () => {
        this.fail(new InflateCorruptError(this.encoding));
      });
    }
  }

  /** Count inflated output against the limits; `false` (and the stream failed) when over. */
  private accept(chunk: Buffer): boolean {
    if (this.destroyed) return false;
    this.inflatedBytes += chunk.length;
    if (this.inflatedBytes > this.limits.maxBytes) {
      this.fail(new InflateTooLargeError('size'));
      return false;
    }
    if (
      this.inflatedBytes > this.limits.ratioAfterBytes &&
      this.inflatedBytes > this.limits.maxRatio * this.compressedBytes
    ) {
      this.fail(new InflateTooLargeError('ratio'));
      return false;
    }
    return true;
  }

  private fail(err: Error): void {
    if (this.destroyed) return;
    this.destroy(err);
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.compressedBytes += chunk.length;
    // A compressed stream larger than the inflated limit can never fit it.
    if (this.compressedBytes > this.limits.maxBytes) {
      callback(new InflateTooLargeError('size'));
      return;
    }
    if (!this.decoder) {
      if (!this.accept(chunk)) {
        callback();
        return;
      }
      if (this.push(chunk)) callback();
      else this.pendingWrite = () => callback();
      return;
    }
    if (this.decoder.write(chunk)) callback();
    else this.decoder.once('drain', () => callback());
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (!this.decoder) {
      this.push(null);
      callback();
      return;
    }
    this.decoder.end();
    callback();
  }

  override _read(): void {
    if (this.decoder) {
      if (this.decoder.isPaused()) this.decoder.resume();
      return;
    }
    const pending = this.pendingWrite;
    this.pendingWrite = null;
    pending?.();
  }

  override _destroy(
    err: Error | null,
    callback: (error?: Error | null) => void,
  ): void {
    if (this.decoder) {
      // Swallow any late zlib error from the destroyed decoder.
      this.decoder.removeAllListeners('error');
      this.decoder.on('error', () => {});
      this.decoder.destroy();
    }
    callback(err);
  }
}

/**
 * Inflate a whole in-memory body under the limits. Resolves the inflated bytes, rejects with
 * {@link InflateTooLargeError} / {@link InflateCorruptError}.
 */
export function inflateBuffer(
  encoding: BodyEncoding,
  body: Buffer,
  limits: InflateLimits,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const stream = boundedInflateStream(encoding, limits);
    const out: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer) => {
      out.push(chunk);
      total += chunk.length;
    });
    stream.on('end', () => resolve(Buffer.concat(out, total)));
    stream.on('error', reject);
    stream.end(body);
  });
}

/** Staged-file suffix of an encoding: `''`, `.gz` or `.zst`. */
export function stagedSuffixFor(encoding: BodyEncoding): '' | '.gz' | '.zst' {
  if (encoding === 'gzip') return '.gz';
  if (encoding === 'zstd') return '.zst';
  return '';
}

/** The encoding a staged file name stores, read from its suffix (`.gz` / `.zst` / none). */
export function encodingOfStagedName(name: string): BodyEncoding {
  if (name.endsWith('.gz')) return 'gzip';
  if (name.endsWith('.zst')) return 'zstd';
  return 'identity';
}
