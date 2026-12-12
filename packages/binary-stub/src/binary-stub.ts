// Transcript binary-payload rule shared by the Log Hub server, client and hook
// (docs/knowledgebase/algorithms/transcript-binary-stub.md). The hook bundles it and adds only
// the NDJSON-body wrapper (hook/.claude/telemetry_tool/binary-stub.js); every side is tested from
// the same rows file, docs/algorithm-examples/transcript-binary-stub.json.
//
// Pure TypeScript: no Node or DOM APIs (base64 is decoded here, not with atob/Buffer), so the
// hook, the server and the browser decode byte-identically.

/** How many base64 characters of a payload the dimension decoder looks at, at most. */
export const JPEG_SCAN_MAX_B64_CHARS = 65536;

/** What is known about one binary payload: its decoded size and, for PNG/JPEG, its pixel size. */
export interface BinaryInfo {
  bytes: number;
  width?: number;
  height?: number;
}

/** A `source` object or a `toolUseResult.file` object, stubbed or not. */
export interface BinaryHolder {
  data?: unknown;
  base64?: unknown;
  bytes?: unknown;
  width?: unknown;
  height?: unknown;
}

type JsonObject = Record<string, unknown>;

/** The stub keys the rule appends; an existing key of these names is replaced. */
const STUB_KEYS: ReadonlySet<string> = new Set(['bytes', 'width', 'height']);

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Decoded size of a base64 string: `floor(len * 3 / 4)` (padding included in `len`). */
function base64Bytes(base64: string): number {
  return Math.floor((base64.length * 3) / 4);
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_VALUE: ReadonlyMap<string, number> = new Map(
  Array.from(B64_ALPHABET, (ch, i): [string, number] => [ch, i]),
);

/**
 * Decodes at most the first `JPEG_SCAN_MAX_B64_CHARS` characters of `base64`. Decoding stops at the
 * first character outside the standard alphabet (`=` padding included); a trailing partial group
 * yields only its whole bytes.
 */
function decodeBase64Prefix(base64: string): number[] {
  const out: number[] = [];
  const end = Math.min(base64.length, JPEG_SCAN_MAX_B64_CHARS);
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < end; i++) {
    const v = B64_VALUE.get(base64[i]);
    if (v === undefined) break;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return out;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** `IHDR` in ASCII. */
const PNG_IHDR = [0x49, 0x48, 0x44, 0x52];

function uint32be(b: number[], at: number): number {
  return b[at] * 0x1000000 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
}

function uint16be(b: number[], at: number): number {
  return (b[at] << 8) | b[at + 1];
}

function sizeOrNull(width: number, height: number): { width: number; height: number } | null {
  return width > 0 && height > 0 ? { width, height } : null;
}

function pngDimensions(b: number[]): { width: number; height: number } | null {
  if (b.length < 24) return null;
  for (let i = 0; i < PNG_IHDR.length; i++) if (b[12 + i] !== PNG_IHDR[i]) return null;
  return sizeOrNull(uint32be(b, 16), uint32be(b, 20));
}

/** SOFn markers: C0–CF except C4 (DHT), C8 (JPG) and CC (DAC). */
function isSofMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function jpegDimensions(b: number[]): { width: number; height: number } | null {
  let p = 2;
  while (p + 1 < b.length) {
    if (b[p] !== 0xff) return null;
    const marker = b[p + 1];
    if (marker === 0xff) {
      p += 1; // fill byte
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2; // standalone marker, no length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan before any SOF
    if (isSofMarker(marker)) {
      if (p + 8 >= b.length) return null;
      return sizeOrNull(uint16be(b, p + 7), uint16be(b, p + 5));
    }
    if (p + 3 >= b.length) return null;
    const length = uint16be(b, p + 2);
    if (length < 2) return null;
    p += 2 + length;
  }
  return null;
}

/**
 * Pixel size of a PNG or JPEG given as base64, sniffed from the decoded bytes (never from a media
 * type). Only the first `JPEG_SCAN_MAX_B64_CHARS` characters are decoded. Any other format, an
 * undecodable or truncated header, or a zero width/height → `null`.
 */
export function imageDimensions(base64: string): { width: number; height: number } | null {
  const b = decodeBase64Prefix(base64);
  if (b.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => b[i] === byte)) {
    return pngDimensions(b);
  }
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) return jpegDimensions(b);
  return null;
}

/** The stub of a payload holder: `field` emptied, other keys kept in order, `bytes`/dims appended. */
function stubHolder(holder: JsonObject, field: 'data' | 'base64', base64: string): JsonObject {
  const out: JsonObject = {};
  for (const key of Object.keys(holder)) {
    if (STUB_KEYS.has(key)) continue;
    out[key] = key === field ? '' : holder[key];
  }
  out.bytes = base64Bytes(base64);
  const dims = imageDimensions(base64);
  if (dims) {
    out.width = dims.width;
    out.height = dims.height;
  }
  return out;
}

interface Counter {
  stripped: number;
}

function walk(value: unknown, parentKey: string | null, counter: Counter): unknown {
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    for (let i = 0; i < value.length; i++) {
      const next = walk(value[i], null, counter);
      if (next !== value[i]) {
        out ??= value.slice();
        out[i] = next;
      }
    }
    return out ?? value;
  }
  if (!isObject(value)) return value;
  let out: JsonObject | null = null;
  for (const key of Object.keys(value)) {
    const child = value[key];
    let next: unknown;
    if (key === 'source' && isObject(child) && child.type === 'base64' && isNonEmptyString(child.data)) {
      next = stubHolder(child, 'data', child.data);
      counter.stripped++;
    } else if (parentKey === 'toolUseResult' && key === 'file' && isObject(child) && isNonEmptyString(child.base64)) {
      next = stubHolder(child, 'base64', child.base64);
      counter.stripped++;
    } else {
      next = walk(child, key, counter);
    }
    if (next !== child) {
      out ??= { ...value };
      out[key] = next;
    }
  }
  return out ?? value;
}

/**
 * Replaces every base64 binary payload in a parsed transcript record with a stub:
 * (a) any object at any depth whose `source` is `{type:"base64", data:<non-empty string>}`;
 * (b) the `file` object of a `toolUseResult` object when its `base64` is a non-empty string.
 * Returns the input reference when nothing was stripped, otherwise a new value; never mutates.
 */
export function stripBinaryPayloads<T>(record: T): { record: T; stripped: number } {
  const counter: Counter = { stripped: 0 };
  const next = walk(record, null, counter);
  if (counter.stripped === 0) return { record, stripped: 0 };
  // `walk` rebuilds only the payload holders and their ancestors; every other value keeps its
  // shape, so the result has the input's type (a stub holder is the same object kind with
  // `data`/`base64` emptied and `bytes`/`width`/`height` appended).
  return { record: next as T, stripped: counter.stripped };
}

/**
 * Reads a `source` object or a `toolUseResult.file` object: stub fields first (a non-negative
 * integer `bytes`, plus `width`/`height` when both are positive integers), then the base64
 * fallback (`data`, else `base64`, as a non-empty string). Neither → `null`.
 */
export function readBinaryInfo(holder: BinaryHolder): BinaryInfo | null {
  if (isNonNegativeInt(holder.bytes)) {
    const info: BinaryInfo = { bytes: holder.bytes };
    if (isPositiveInt(holder.width) && isPositiveInt(holder.height)) {
      info.width = holder.width;
      info.height = holder.height;
    }
    return info;
  }
  const base64 = isNonEmptyString(holder.data)
    ? holder.data
    : isNonEmptyString(holder.base64)
      ? holder.base64
      : null;
  if (base64 === null) return null;
  const info: BinaryInfo = { bytes: base64Bytes(base64) };
  const dims = imageDimensions(base64);
  if (dims) {
    info.width = dims.width;
    info.height = dims.height;
  }
  return info;
}
