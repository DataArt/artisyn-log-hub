'use strict';

/**
 * Replace base64 binary payloads in a Claude Code transcript with small stubs before upload.
 *
 * The payload rule itself — `stripBinaryPayloads`, `imageDimensions`, `readBinaryInfo`,
 * `JPEG_SCAN_MAX_B64_CHARS` — is the repo-local package `@loghub/binary-stub`
 * (packages/binary-stub/), the same code the server and the client run; the hook's build bundles
 * it into each entry point (hook/scripts/build.js aliases `@loghub/*` to the package sources).
 * This module adds only the hook-only part: `stripNdjsonBinary` for a whole NDJSON upload body and
 * `stripUploadBody`, which applies it to transcript namespaces. Rows:
 * docs/algorithm-examples/transcript-binary-stub.json (algorithm doc
 * docs/knowledgebase/algorithms/transcript-binary-stub.md).
 *
 * WHY: screenshots, pasted images and read PDFs ride in the transcript as base64 — often most of a
 * session's bytes — and Log Hub never shows them. This is the one owner-approved exception to "the
 * hook uploads Claude Code's transcripts as is" (`.claude/rules/hook.md`): only the payload is
 * replaced, every record stays, an unparsable line goes out unchanged.
 */

const {
  JPEG_SCAN_MAX_B64_CHARS,
  stripBinaryPayloads,
  imageDimensions,
  readBinaryInfo,
} = require('@loghub/binary-stub');

/** Upload namespaces whose bodies are Claude Code transcripts — the only ones the hook strips. */
const TRANSCRIPT_NAMESPACES = new Set(['claude', 'claude-subagent']);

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
