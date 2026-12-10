---
type: "Algorithm"
title: "Ingest body inflate: encoding detection, declared size and bounded inflation"
description: "Decides whether an ingest or realtime body is plain, gzip or zstd (declared or sniffed, with mismatch and unsupported answers), reads the inflated size it declares (gzip ISIZE, zstd Frame_Content_Size) and inflates it under the size, ratio and zstd window limits with typed TooLarge / Corrupt failures."
tags: [algorithm, ingest, gzip, zstd, limits, security]
generated: { by: "claude-code", at: "2026-12-10T12:00:00+04:00" }
reviewed: no
reviewer: none
---

# Ingest body inflate: encoding detection, declared size and bounded inflation

## Purpose

The hook sends log uploads and realtime OTEL batches gzip- or zstd-compressed. Proxies sometimes
strip `Content-Encoding`, WAFs refuse some encodings, and a hostile client can send a compression
bomb. One module decides what a body is, what size it claims, and inflates it under fixed bounds,
so every caller (the `/api/v2/logs` request path, the `/api/v2/otel-realtime` pre-parser and the
upload-queue worker) answers the same way.

## Code

- Implementation: `server/src/logs/body-encoding.ts` (`detectBodyEncoding`,
  `declaredInflatedSize`, `boundedInflateStream`, `inflateBuffer`, `InflateTooLargeError`,
  `InflateCorruptError`, `stagedSuffixFor`, `encodingOfStagedName`, `serverHasZstd`).
- Callers: `server/src/logs/gzip-sniff.middleware.ts` (`readIngestEncodingHeader` + `checkIngestBody` on `/api/v2/logs*` — synchronous answers from the magic and the declared size, no inflate —,
  `preparseOtelRealtimeBody` on `/api/v2/otel-realtime`, `rejectUnsupportedContentEncoding` on
  the other hook-API routes). Limits: `server/src/common/logs-body-limit.ts`.
- Twins: none (the hook's compressor side has its own rows in `hook-upload-skip`).
- Test: `server/src/logs/body-encoding.algo.spec.ts`.

## Input and output

- `detectBodyEncoding(declaredHeader, firstBytes, {zstd, sniff})` →
  `identity | gzip | zstd | unsupported | mismatch`. `firstBytes` holds at least 4 bytes or the
  whole body. `zstd`: the route takes zstd (and the server's zlib has it). `sniff`: an undeclared
  body is checked for compressed magic.
- `declaredInflatedSize(encoding, body)` → a byte count or `null`.
- `boundedInflateStream(encoding, {maxBytes, maxRatio, ratioAfterBytes})` → a duplex stream:
  the body as received in, inflated bytes out, or an `InflateTooLargeError` (`reason: size |
  ratio`) / `InflateCorruptError` (`encoding`). Neither carries a `code` property.
- `stagedSuffixFor(encoding)` / `encodingOfStagedName(name)`: `''` ↔ plain, `.gz` ↔ gzip, `.zst`
  ↔ zstd.

## Rules

1. **Declared header.** Trimmed and lower-cased; absent or empty means undeclared. `identity`
   (explicit) is plain and never sniffed. `gzip` is accepted everywhere; `zstd` only when the
   route takes it; anything else, including a list (`gzip, br`), is `unsupported` (415).
2. **Magic check.** gzip is `1F 8B`, zstd is `28 B5 2F FD` (all four bytes). A declared gzip or
   zstd body that does not start with its magic is `mismatch` (400 `Malformed <encoding> request
   body`), the empty body included.
3. **Sniffing.** Only an undeclared body, only when `sniff` is on: gzip magic → gzip, zstd magic
   → zstd when the route takes zstd, otherwise plain. JSON and NDJSON never start with `1F` or
   `28`, so a plain body is decided on its first byte.
4. **Declared size.** Plain: its length. gzip: the 4-byte little-endian ISIZE trailer (needs at
   least 18 bytes, else `null`). zstd: the first frame's `Frame_Content_Size`, read from the
   Frame_Header_Descriptor: FCS flag 0 → 1 byte if Single_Segment, else none (`null`); flag
   1 → 2 bytes, value + 256; flag 2 → 4 bytes; flag 3 → 8 bytes. The field sits after the
   Window_Descriptor (absent when Single_Segment) and the 0/1/2/4-byte Dictionary_ID. A header
   too short for its field is `null`. The size is a claim; rule 5 enforces the truth.
5. **Bounded inflation.** Compressed input over `maxBytes` → TooLarge `size`. Inflated output
   over `maxBytes` → TooLarge `size`. Once the output passes `ratioAfterBytes`, output over
   `maxRatio` × input so far → TooLarge `ratio`. Any decoder error (corrupt, truncated, or a zstd
   frame whose window exceeds 2^23 = 8 MiB, `ZSTD_d_windowLogMax` 23) → Corrupt. A plain body
   passes through under the same size limit.
6. **Limits per caller.** `/api/v2/logs*`: `LOGS_MAX_BODY_MB`, `LOGS_MAX_GZIP_RATIO` past 16 MiB,
   per request (per staged file). `/api/v2/otel-realtime`: 1 MiB.
7. **zstd availability.** zstd is accepted and advertised (`X-LogHub-Accept-Encoding`) only when
   the server's zlib has `createZstdDecompress`. Until the request path stages compressed bodies,
   `/api/v2/logs*` take and advertise gzip only; `/api/v2/otel-realtime` takes zstd.

## Edge cases

- Plain, sniffed gzip / zstd, zstd not sniffed on a route without it, sniffing off: BE-01…BE-05.
- Declared with and without its magic: BE-06…BE-09; empty body: BE-15.
- Unsupported: zstd on a route without it BE-10, `br` BE-11, a list BE-14.
- Explicit identity not sniffed: BE-12; header case and spaces: BE-13; 3-byte zstd-like body: BE-16.
- Declared sizes: plain BS-01, gzip BS-02, patched ISIZE BS-03, zstd 2-byte / 1-byte forms
  BS-04 / BS-05, no FCS BS-06, 4 / 8-byte fields BS-07 / BS-08, behind a Dictionary_ID BS-09,
  Single_Segment 1-byte BS-10, too short BS-11 / BS-12.
- Inflation: success BF-01…BF-03; size BF-04…BF-06; ratio BF-07 vs before the threshold BF-08;
  window cap BF-09 vs an 8 MiB window BF-10; truncated BF-11 / BF-12; garbage after magic BF-13.
- Staged names: BN-01…BN-07.

## Examples

Each row's `input.kind` selects the call: `detect` (`declared`, `headHex`, `zstd`, `sniff`),
`size` (`encoding`, `body`), `inflate` (`encoding`, `body`, `limits`; `expected` is
`{bytes}` or `{error, reason?}`), `staged-name`, `staged-suffix`. A `body` is literal `hex`, or
`text` × `repeat` optionally compressed (`compress`, `windowLog`, `patchIsize`, `truncate`).

Rows (48): [`docs/algorithm-examples/ingest-body-inflate.json`](../../algorithm-examples/ingest-body-inflate.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Sniff an explicit `identity` → BE-12.
- Match only the first two zstd magic bytes → BE-16.
- Sniff zstd on a route without it → BE-04.
- Forget the +256 of the 2-byte FCS → BS-04, BS-09.
- Ignore the Dictionary_ID or Window_Descriptor offset → BS-07, BS-09.
- Enforce the ratio from the first byte → BF-08.
- Drop the zstd window cap → BF-09.
- Let a raw zlib error through instead of Corrupt → BF-11…BF-13.
