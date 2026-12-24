---
type: "Algorithm"
title: "Transcript binary stub: strip base64 payloads to a size/dimension stub"
description: "Which base64 binary payloads in a Claude Code transcript record are replaced by a stub, what the stub holds (decoded bytes, PNG/JPEG width and height) and how a stub or an unstripped payload is read back for image stats."
tags: [algorithm, transcript, images, hook, ingest]
generated: { by: "claude-opus-5-5", at: "2026-12-10T23:30:00+04:00" }
reviewed: no
reviewer: none
---

# Transcript binary stub: strip base64 payloads to a size/dimension stub

## Purpose

Screenshots, pasted images and PDFs sit in Claude Code transcripts as base64 and make up most of
their bytes. Log Hub never needs the pixels, only how many images there were, how big they were
and (for PNG/JPEG) their size in pixels for the token estimate. This rule replaces each payload
with a stub carrying exactly that, so the hook uploads and the server stores far less, while the
image statistics stay the same as when they were computed from the payload.

## Code

- Implementation: `packages/binary-stub/src/binary-stub.ts` (`@loghub/binary-stub`:
  `stripBinaryPayloads`, `imageDimensions`, `readBinaryInfo`, `JPEG_SCAN_MAX_B64_CHARS`), used by
  the server (ingest strip in `LogsService`, image stats in `claude-extractor.ts`) and the client
  (Logs tab Images row).
- Twins: the hook's plain-JS copy `hook/.claude/telemetry_tool/binary-stub.js` (same names and
  semantics, CommonJS) plus its NDJSON entry point `stripNdjsonBinary(buf)`, which only the hook
  has — the rows of that function are marked `"only": "hook"` and skipped by the server test.
  The vision SQL CTE reads stubs too but is not table-tested here.
- Test: `server/src/logs/transcript-binary-stub.algo.spec.ts` (jest, the shared package, every
  row except `only: hook`) and `hook/.claude/telemetry_tool/__tests__/transcript-binary-stub.algo.test.js`
  (`node --test`, the twin, every row).

## Rules

1. **Payloads.** A record (one parsed transcript line, any JSON value) is walked to any depth.
   A payload is:
   - (a) the value of a key `source` that is an object with `type === "base64"` and a
     **non-empty string** `data`, whatever the enclosing block's `type` (image, document, …) and
     wherever it sits (`tool_result` content, pasted image, `toolUseResult[]`,
     `attachment.prompt[]`, `api-request-blob` copies);
   - (b) the value of a key `file` directly inside an object stored under a key `toolUseResult`,
     when that `file` is an object with a **non-empty string** `base64`.
   Nothing else is touched. A payload holder is not walked further.
2. **Bytes.** `bytes = floor(len * 3 / 4)`, `len` = the base64 string's length including `=`
   padding (the formula Log Hub already used, so PNG numbers stay identical; it may exceed the
   true size by up to 2).
3. **Stub.** The holder keeps all its keys in their order, with `data` (rule a) or `base64`
   (rule b) set to `""`; then `bytes` is appended, then `width` and `height` when rule 4 finds
   dimensions. An existing `bytes` / `width` / `height` key is dropped first. A stub has an empty
   string, so it is not a payload: stripping is idempotent. Nothing is mutated: the result is a
   new value sharing every untouched sub-tree; when no payload was found the **input reference**
   itself is returned with `stripped = 0`. `stripped` counts the stubbed holders.
4. **Dimensions.** `imageDimensions(base64)` decodes at most the first
   `JPEG_SCAN_MAX_B64_CHARS` = 65536 characters (= 49152 bytes) with the standard alphabet
   `A–Z a–z 0–9 + /`; decoding stops at the first other character (`=` included), a partial
   trailing group yields only whole bytes. The format is sniffed from the bytes, never from
   `media_type`:
   - PNG — bytes 0–7 are `89 50 4E 47 0D 0A 1A 0A`: needs ≥ 24 bytes and `IHDR` at bytes 12–15;
     width = uint32 BE at 16, height = uint32 BE at 20.
   - JPEG — bytes 0–1 are `FF D8`: rule 5.
   - Anything else (GIF, WebP, PDF, undecodable) → `null`. A zero width or height → `null`.
5. **JPEG walk.** From byte 2: a byte other than `FF` where a marker is expected → `null`; `FF FF`
   is fill (advance 1); markers `D8`, `01`, `D0–D7` have no length (advance 2); `D9` (end) or
   `DA` (start of scan) before any SOF → `null`. A SOFn marker is `C0–CF` except `C4`, `C8`,
   `CC`: height = uint16 BE at marker position `p + 5`, width at `p + 7`; if byte `p + 8` is past
   the decoded bytes → `null`. Any other marker: length L = uint16 BE at `p + 2` (L < 2 →
   `null`), next marker at `p + 2 + L`. Running out of bytes → `null`. The 65536-char cap is part
   of the rule, so hook, server and client agree even on a SOF that lies past it.
6. **Not payloads.** A thinking `signature`, a `tool-calls` record's `stdout` with
   `encoding: "base64"`, a `file` not under `toolUseResult`, a `source` of another `type`, and an
   empty or non-string `data` / `base64` are left as they are.
7. **No recomputation.** Other fields that describe the line (e.g. `api-request-blob.hash`) are
   not recomputed.
8. **Reading back.** `readBinaryInfo(holder)` for a `source` or `toolUseResult.file` object:
   if `bytes` is a non-negative integer → `{ bytes }`, plus `width` and `height` when both are
   positive integers (stub first). Otherwise the base64 string is `data` if it is a non-empty
   string, else `base64` if it is → `{ bytes: rule 2 }` plus rule 4's dimensions. Otherwise
   `null`.
9. **NDJSON (hook only, `stripNdjsonBinary`).** The body is split into lines. A line without the
   substring `base64` is passed byte-identical; a line that does not parse as JSON is passed
   unchanged; a parsed line is run through rule 1–3 and, only when something was stripped,
   re-serialised with `JSON.stringify` (compact). Line endings and the line count never change.
   When nothing changed the same Buffer comes back with `stripped = 0`.

## Edge cases

- Every payload location: tool_result image BS-01, document (PDF) BS-02, pasted image BS-03,
  `toolUseResult[]` BS-04, `toolUseResult.file` image BS-05 and PDF BS-06, `api-request-blob`
  BS-07, `attachment.prompt[]` BS-08, both rules in one record BS-12.
- Key order `type,data,media_type` kept: BS-07.
- Idempotent stub: BS-09. Empty / numeric / null data and non-string `file.base64`: BS-10.
- Not payloads (stdout encoding, `file` outside `toolUseResult`, `source.type: "url"`): BS-11;
  thinking signature: BS-07. Non-object record: BS-15.
- `media_type` disagrees with the bytes: BS-13. Undecodable data still stubbed: BS-14.
- PNG header exactly 24 bytes: BD-01; truncated: BD-02. JPEG SOF past char 32: BD-03, BS-03;
  DHT skipped and progressive SOF2: BS-08. GIF / PDF / undecodable → no dims: BD-04, BD-05, BD-06.
  SOS before SOF: BD-07.
- Decoder cap: SOF ending on the last decoded byte BD-08, one segment further BD-09.
- Reading: stub with dims BR-01, without BR-02, fallback on `data` BR-03 and on `base64` BR-04,
  file stub BR-05, nothing to read BR-06, BR-07, one zero dimension BR-08.
- Hook NDJSON: unparsable line BL-01, lines passed byte-identical BL-02, one changed line among
  unchanged ones BL-03.

## Examples

Every row's `input.fn` picks the function:

- `strip` — `input.record` goes to `stripBinaryPayloads`. `expected.stripped` is the count;
  `expected.unchanged: true` means the same reference comes back; otherwise `expected.record` is
  compared as JSON text (`JSON.stringify`), so key order counts. The test also checks the input
  was not mutated.
- `dimensions` — `input.b64` goes to `imageDimensions`; it is a string, or an array of parts
  concatenated in order where `{ "repeat": s, "times": n }` is `s` repeated `n` times (keeps the
  65536-char cap rows readable). `expected.dimensions` is `{ width, height }` or `null`.
- `read` — `input.holder` goes to `readBinaryInfo`; `expected.info` is the result.
- `ndjson` (`"only": "hook"`) — the body is `input.lines.join("\n") + "\n"` as a Buffer, given to
  the hook's `stripNdjsonBinary`. `expected.unchanged: true` means the same Buffer comes back;
  otherwise the output split into lines equals `expected.lines`. `expected.stripped` is the count.

Fixtures: the PNG `iVBORw0KGgoAAAANSUhEUgAAAoAAAAHgCAYAAAARIjNE` is a 33-byte header of a
640×480 image; the JPEG `/9j/4AAQ…/9k=` is `FF D8`, APP0 (L = 16), APP1 (L = 34), SOF0 at byte 56
(400×300), `FF D9`.

Rows (35): [`docs/algorithm-examples/transcript-binary-stub.json`](../../algorithm-examples/transcript-binary-stub.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Trusting `media_type` instead of sniffing the bytes -> BS-13, BS-05 (Read file has no media type: BS-06).
- Only the first 32 base64 chars decoded (the old PNG trick) -> BD-03, BS-03.
- No decoder cap, or a larger one -> BD-09 (would find 20×10).
- C4 (DHT) treated as a SOF -> BS-08 (would read garbage dims).
- Any `base64`-named string stripped / `file` matched anywhere -> BS-11.
- Empty data treated as a payload (not idempotent) -> BS-09.
- Stub keys inserted before `data` / key order rebuilt -> BS-07 (`type,data,media_type`).
- Reading `width` without `height` / accepting 0 -> BR-08.
- Hook re-serialising every line with `base64` in it -> BL-02.

## Where the result is visible

- Stored and uploaded transcripts: the blocks of `log_blocks` (and their gzip parts) hold stubs instead of payloads;
  the hook uploads less.
- Session **Logs** tab → turn **Images** row: count, bytes, `W×H` and `~N tok` (now for JPEG too),
  read through `readBinaryInfo`.
- `session_stats` image count / bytes (server extractor).
