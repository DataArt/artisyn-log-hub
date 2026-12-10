'use strict';

/**
 * Replace base64 binary payloads in a Claude Code transcript with small stubs before upload.
 *
 * Hook twin of the repo-local package `@loghub/binary-stub` (packages/binary-stub/src/binary-stub.ts),
 * which the server and the client use. Change both together: both are tested from the same rows
 * file, docs/algorithm-examples/transcript-binary-stub.json (algorithm doc
 * docs/knowledgebase/algorithms/transcript-binary-stub.md). Plain CommonJS with no dependency,
 * like every hook module; base64 is decoded here (not with Buffer) so the hook, the server and the
 * browser decode byte-identically.
 *
 * WHY: screenshots, pasted images and read PDFs ride in the transcript as base64 — often most of a
 * session's bytes — and Log Hub never shows them. This is the one owner-approved exception to "the
 * hook uploads Claude Code's transcripts as is" (`.claude/rules/hook.md`): only the payload is
 * replaced, every record stays, an unparsable line goes out unchanged.
 *
 * Payload rule: (a) any object at any depth whose `source` is `{type:"base64", data:<non-empty
 * string>}`; (b) the `file` object of a `toolUseResult` object when its `base64` is a non-empty
 * string. The stub empties `data` / `base64` in place, keeps every other key and appends `bytes`
 * (`floor(len * 3 / 4)`) and, for a PNG or JPEG, `width` / `height`.
 */

/** How many base64 characters of a payload the dimension decoder looks at, at most. */
const JPEG_SCAN_MAX_B64_CHARS = 65536;

/** Upload namespaces whose bodies are Claude Code transcripts — the only ones the hook strips. */
const TRANSCRIPT_NAMESPACES = new Set(['claude', 'claude-subagent']);

/** The stub keys the rule appends; an existing key of these names is replaced. */
const STUB_KEYS = new Set(['bytes', 'width', 'height']);

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isNonNegativeInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Decoded size of a base64 string: `floor(len * 3 / 4)` (padding included in `len`). */
function base64Bytes(base64) {
  return Math.floor((base64.length * 3) / 4);
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_VALUE = new Map(Array.from(B64_ALPHABET, (ch, i) => [ch, i]));

/**
 * Decodes at most the first `JPEG_SCAN_MAX_B64_CHARS` characters of `base64`. Decoding stops at the
 * first character outside the standard alphabet (`=` padding included); a trailing partial group
 * yields only its whole bytes.
 * @param {string} base64
 * @returns {number[]}
 */
function decodeBase64Prefix(base64) {
  const out = [];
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

function uint32be(b, at) {
  return b[at] * 0x1000000 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
}

function uint16be(b, at) {
  return (b[at] << 8) | b[at + 1];
}

function sizeOrNull(width, height) {
  return width > 0 && height > 0 ? { width, height } : null;
}

function pngDimensions(b) {
  if (b.length < 24) return null;
  for (let i = 0; i < PNG_IHDR.length; i++) if (b[12 + i] !== PNG_IHDR[i]) return null;
  return sizeOrNull(uint32be(b, 16), uint32be(b, 20));
}

/** SOFn markers: C0–CF except C4 (DHT), C8 (JPG) and CC (DAC). */
function isSofMarker(marker) {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function jpegDimensions(b) {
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
 * @param {string} base64
 * @returns {{ width: number, height: number } | null}
 */
function imageDimensions(base64) {
  const b = decodeBase64Prefix(base64);
  if (b.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => b[i] === byte)) {
    return pngDimensions(b);
  }
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) return jpegDimensions(b);
  return null;
}

/** The stub of a payload holder: `field` emptied, other keys kept in order, `bytes`/dims appended. */
function stubHolder(holder, field, base64) {
  const out = {};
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

function walk(value, parentKey, counter) {
  if (Array.isArray(value)) {
    let out = null;
    for (let i = 0; i < value.length; i++) {
      const next = walk(value[i], null, counter);
      if (next !== value[i]) {
        if (out === null) out = value.slice();
        out[i] = next;
      }
    }
    return out === null ? value : out;
  }
  if (!isObject(value)) return value;
  let out = null;
  for (const key of Object.keys(value)) {
    const child = value[key];
    let next;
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
      if (out === null) out = { ...value };
      out[key] = next;
    }
  }
  return out === null ? value : out;
}

/**
 * Replaces every base64 binary payload in a parsed transcript record with a stub.
 * Returns the input reference when nothing was stripped, otherwise a new value; never mutates.
 * @template T
 * @param {T} record
 * @returns {{ record: T, stripped: number }}
 */
function stripBinaryPayloads(record) {
  const counter = { stripped: 0 };
  const next = walk(record, null, counter);
  if (counter.stripped === 0) return { record, stripped: 0 };
  return { record: next, stripped: counter.stripped };
}

/**
 * Reads a `source` object or a `toolUseResult.file` object: stub fields first (a non-negative
 * integer `bytes`, plus `width`/`height` when both are positive integers), then the base64
 * fallback (`data`, else `base64`, as a non-empty string). Neither → `null`.
 * @param {{ data?: unknown, base64?: unknown, bytes?: unknown, width?: unknown, height?: unknown }} holder
 * @returns {{ bytes: number, width?: number, height?: number } | null}
 */
function readBinaryInfo(holder) {
  if (isNonNegativeInt(holder.bytes)) {
    const info = { bytes: holder.bytes };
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
  const info = { bytes: base64Bytes(base64) };
  const dims = imageDimensions(base64);
  if (dims) {
    info.width = dims.width;
    info.height = dims.height;
  }
  return info;
}

const NEWLINE = 0x0a;
const CR = 0x0d;
const MARKER = Buffer.from('base64', 'utf8');

/**
 * Strip binary payloads from an NDJSON body (algorithm rule 9). A line without the substring
 * `base64` is passed byte-identical without parsing; a line that has it is parsed, and only a line
 * that actually changes is re-serialised (`JSON.stringify`, its line ending kept). A line that does
 * not parse goes out unchanged. The line count never changes. When nothing changed the very same
 * Buffer comes back (no copy), so a session without images is byte-identical to not calling this.
 *
 * @param {Buffer} buf NDJSON bytes
 * @returns {{ body: Buffer, stripped: number }} `stripped`: payloads replaced across all lines
 */
function stripNdjsonBinary(buf) {
  if (buf.indexOf(MARKER) === -1) return { body: buf, stripped: 0 };
  const parts = [];
  let stripped = 0;
  let changed = false;
  let offset = 0;
  while (offset < buf.length) {
    const nl = buf.indexOf(NEWLINE, offset);
    const next = nl === -1 ? buf.length : nl + 1;
    let contentEnd = nl === -1 ? buf.length : nl;
    if (contentEnd > offset && buf[contentEnd - 1] === CR) contentEnd--;
    const marker = buf.indexOf(MARKER, offset);
    let replaced = null;
    if (marker !== -1 && marker < contentEnd) {
      let parsed;
      let ok = false;
      try {
        parsed = JSON.parse(buf.toString('utf8', offset, contentEnd));
        ok = true;
      } catch {
        // unparsable (torn) line: sent unchanged
      }
      if (ok) {
        const result = stripBinaryPayloads(parsed);
        if (result.stripped > 0) {
          stripped += result.stripped;
          replaced = Buffer.concat([
            Buffer.from(JSON.stringify(result.record), 'utf8'),
            buf.subarray(contentEnd, next),
          ]);
        }
      }
    }
    if (replaced) {
      changed = true;
      parts.push(replaced);
    } else {
      parts.push(buf.subarray(offset, next));
    }
    offset = next;
  }
  if (!changed) return { body: buf, stripped: 0 };
  return { body: Buffer.concat(parts), stripped };
}

/**
 * `stripNdjsonBinary` for an upload of `namespace`: only transcript namespaces are stripped, any
 * other body comes back as the same Buffer.
 * @param {string} namespace
 * @param {Buffer} buf
 * @returns {{ body: Buffer, stripped: number }}
 */
function stripUploadBody(namespace, buf) {
  if (!TRANSCRIPT_NAMESPACES.has(namespace)) return { body: buf, stripped: 0 };
  return stripNdjsonBinary(buf);
}

module.exports = {
  JPEG_SCAN_MAX_B64_CHARS,
  TRANSCRIPT_NAMESPACES,
  stripBinaryPayloads,
  imageDimensions,
  readBinaryInfo,
  stripNdjsonBinary,
  stripUploadBody,
};
