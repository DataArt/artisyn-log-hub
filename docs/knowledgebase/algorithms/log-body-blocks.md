---
type: "Algorithm"
title: "Log body blocks: splitting, checksums and the joined gzip"
description: "How a stored log body is split into blocks of about 4 MB: canonical JSON of a line, greedy block boundaries, block checksums, re-splitting after an append, one gzip stream joined from parts compressed per block, and the line reader that stops at LOGS_MAX_LINE_MB."
tags: [algorithm, ingest, storage, gzip]
generated: { by: "claude-code", at: "2026-12-30T06:15:00+04:00" }
reviewed: no
reviewer: none
---

# Log body blocks: splitting, checksums and the joined gzip

## Purpose

A log body can be larger than one `jsonb` value or one JavaScript string, so it is stored as rows of
`log_blocks`, each a JSON array of whole lines. After new lines at the end only the last block and
new ones should be written. For that, the same leading lines must always give the same blocks, and a
checksum must not depend on where a line comes from (an upload or the database). A wrong boundary or
checksum does not lose data, but rewrites blocks for nothing; a wrong join of the gzip parts gives
clients a broken answer.

## Code

All in `server/src/logs/body-blocks/`:

- `canonical-json.ts` (`canonicalJson`), `split-blocks.ts` (`splitBlocks`, `ArrayFill`,
  `BLOCK_MAX_CHARS` = 4 × 1024 × 1024), `join-gzip.ts` (`compressBlockText`, `joinGzip`,
  `joinedGzipBytes`, `combineCrc32`), `line-reader.ts` (`readLines`, `uploadLineLimit`,
  `LineTooLongError`).
- Users in the folder: `log-body-writer.ts` (`LogBodyWriter.write`: compares checksums, writes changed
  blocks), `log-body-reader.ts` (`LogBodyReader`: blocks of a stored body; an old body in the column
  `logs.body` comes through a cursor in pieces of about 4 MB, cut by `ArrayFill` over the lengths of
  `jsonb` text, so pieces are not the future blocks), `line-source.ts` (`LineSource`: the lines for
  extractors), `ingest-temp-files.service.ts` (temporary files in `<UPLOAD_QUEUE_DIR>/ingest-tmp/`).
- The extractors in `server/src/logs/` take a `LineSource`: `ArrayLineSource` over lines in memory or
  `FileLineSource` over a temporary file, with equal results. An extractor must not keep a line, a
  whole tool result or a part of a long string after its pass: it keeps numbers and line indexes
  (`at(index)` reads a line again), and copies short texts with `ownString` (`own-string.ts`),
  because a slice of a string keeps the whole string in memory. A pass over some kinds of lines
  uses `only([...])`, which does not parse the others.
- A pass costs almost only JSON parsing, so extractors that do not need each other's result share one:
  `walkShared` (`shared-walk.ts`) hands each line to every `LineConsumer` that wants its kind. An
  extractor is a factory `…Extractor()` with `{ consumer, result() }`; its `extract…` function is a
  pass with that one consumer. An `artisyn` log and a `claude-otel` chunk take one pass. A `claude` / `claude-subagent` log
  takes one shared pass (`extractClaudeDerived`), the two OKF passes, and one more for the results of
  its Workflow calls, if any.
- What the extractors of a shared pass keep is in memory at once, and a long transcript has tens of
  thousands of messages and calls. So they keep few, small values per message: facts go into arrays by
  number, and `TextNumbers` (`text-numbers.ts`) numbers the message ids once for all extractors of
  the pass. Values that repeat on every line (model, tool name) are kept once with `textInterner`.
- Twins: none.
- Test: `server/src/logs/body-blocks/log-body-blocks.algo.spec.ts`.

## Input and output

- `canonicalJson(line)`: a parsed line → its JSON text.
- `splitBlocks(lines, maxChars)`: canonical texts in order → blocks `{ index, firstLine, lineCount,
  json, bytes, checksum }`.
- `compressBlockText(text)`: text of a block's array → `{ gz, gzCrc32, gzTextBytes }`;
  `joinGzip(parts)` → chunks of one gzip stream.
- `readLines(stream, { maxBytes, label })`: chunks of bytes → `{ lineNo, bytes }`.

## Rules

1. **Canonical JSON.** Object keys are sorted by UTF-16 code units at every level; array items keep
   their order; no spaces. (`jsonb` returns keys in its own order, by length first.) Keys that are
   array indexes, such as `"10"`, come first in numeric order, because JavaScript objects always keep
   them so; the result is still the same for every order of the input.
2. **Boundaries.** From the first line on, lines go into the open block. The block closes when the
   next line would take the length of its array over `maxChars`. The length is `string.length` of the
   canonical array: 2 brackets, the lines, 1 comma between two lines.
3. A line that is longer than that alone gets a block of its own.
4. `bytes` is the UTF-8 size of the canonical array, `checksum` its SHA-256 in hex. A stored block
   with the same number and checksum is not written.
5. **Append.** Splitting starts again at the first line of the last stored block. All earlier blocks
   were closed by a line that is still there, so they do not change, and the result equals a split of
   all lines.
6. **Gzip.** A part is raw deflate (level 6, ended with a full flush) of the block's `body::text`
   without its outer brackets. The stream is: gzip header; `[`; the parts with `, ` between them; `]`;
   an empty last deflate block; CRC-32 and length. Brackets and separators are uncompressed deflate
   blocks. The CRC is combined from the CRCs and lengths of the pieces. The content equals
   `body::text` of the whole array.
7. **Lines.** The reader gives the pieces of `text.split('\n')`, numbered from 1: blank lines and the
   empty piece after a final line break included.
8. A line of more than `maxBytes` bytes (without its line break) ends the read with an error that
   names its number and full size. Once it is over the limit, its bytes are only counted, not kept.
   For uploads the limit is `LOGS_MAX_LINE_MB`, and the text is
   `line <n> is <size> MB, over LOGS_MAX_LINE_MB=<limit>`, the size rounded up to 0.1 MB.

## Edge cases

- Nested keys, upper case, a key `__proto__`: BB-01, BB-02, BB-03.
- One under and exactly at the block limit: BB-10, BB-11; a line over it: BB-12.
- Characters against bytes: BB-13 (block), BB-43 (line limit).
- Checksum: BB-14. No lines: BB-15.
- Append into a part-filled, a full and a long last block: BB-20, BB-21, BB-22.
- Gzip of several, one and no blocks: BB-30, BB-31, BB-32; of very many: BB-33.
- Lines across chunks and blank lines: BB-40; at the limit: BB-41; over it: BB-42, BB-43.

## Examples

`input.check` names the rule group:

- `canonical`: `line` (JSON text) → `json`.
- `split`: `maxChars`, `lines` → `blocks` (JSON texts), `firstLines`, and in some rows `bytes`,
  `checksums`.
- `append`: `maxChars`, `stored`, `added` → `kept` (stored blocks not split again) and all `blocks`.
  The test also compares them with a split of all lines at once.
- `gzip`: `blocks` (array texts), `repeat` (the list is used that many times) → `text` or
  `textLength`. The test also checks that there is one gzip member and that `joinedGzipBytes` is
  right.
- `lines`: `maxBytes`, `chunks` → `lines` (`[number, text]`) and `error` when the read ends with one.

Rows (20): [`docs/algorithm-examples/log-body-blocks.json`](../../algorithm-examples/log-body-blocks.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Keys sorted only at the top level → BB-01.
- `>=` instead of `>` at the block limit → BB-11.
- Brackets or commas left out of the length → BB-10.
- A new block opened after a long line only when it is the first → BB-12.
- `bytes` taken from `string.length` → BB-13.
- Splitting again from the end of the last block instead of its start → BB-20.
- Separator `,` without the space → BB-30.
- CRC of the last part used instead of the combined one → BB-30.
- The size of a long line reported at the point where the limit was passed → BB-42.

## Where the result is visible

Rows of `log_blocks` (`checksum`, `bytes`, `first_line`), the ETag of a block in the log parts API,
and the content of gzip answers of the session log routes.
