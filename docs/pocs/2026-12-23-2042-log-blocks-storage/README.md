---
type: "PoC"
title: "Log bodies in blocks: gzip, checksums, migration, worker thread, browser"
description: "Five checks behind the block storage of log bodies: joined gzip parts, a checksum that survives jsonb, moving old bodies with little memory and disk, an ncc-built worker thread, and how much a browser tab can hold."
tags:
  - ingest
  - storage
  - postgresql
  - gzip
  - migration
generated: { by: "claude-code", at: "2026-12-23T20:55:00+04:00" }
---

# PoC: storage of log bodies in blocks

**Task:** [2026-12-23-large-transcript-ingest](../../tasks/todo/2026-12-23-large-transcript-ingest/requirements.md).
Follows the [ingest PoC](../2026-12-23-1841-large-transcript-ingest/README.md), which chose 4 MB blocks.

## Questions and answers

1. **Can a gzip answer be joined from parts compressed per block, as one gzip stream?** Yes. Each part is
   raw deflate that ends with a full flush; brackets and commas are small uncompressed deflate blocks; the
   trailer's CRC is combined from the CRCs of the parts.
2. **Does a block checksum survive `jsonb`?** Only over JSON with sorted keys: `jsonb` changes key order.
   The length of the JSON stays the same either way, so block boundaries are stable.
3. **Can an old body of almost 256 MB be moved with a 512 MB database?** Yes, through a cursor over
   `jsonb_array_elements`. `SELECT body::text` kills the database.
4. **Does the disk space come back while old bodies move?** Only when the newest body goes first and
   `VACUUM` runs between batches. Oldest first, the database almost doubles, with or without `VACUUM`.
5. **Can the extractors run in a worker thread built by `ncc`?** Yes, as a second `ncc` entry.
6. **Can a browser tab hold a whole large transcript?** Yes for the raw lines, up to 2,500 MB.

## Result

Synthetic text transcripts (`gen.js` of the ingest PoC), Node 26.15.1, PostgreSQL 18.7.

**Gzip** (`check-gzip.js`, level 6). The content is equal in both cases, and `gzip -t` accepts the file.

| Body | Whole | Joined | Time, whole | Time, parts | Time, join |
|---|---|---|---|---|---|
| 5 MB, 2 blocks | 1,927,393 bytes | 1,931,079 bytes | 63 ms | 71 ms | 2 ms |
| 50 MB, 12 blocks | 16,274,190 bytes | 16,295,554 bytes | 503 ms | 545 ms | 7 ms |

**Checksum** (`pg.js checksum`). Of 4,231 lines (50 MB), 4,231 have the same canonical JSON after `jsonb`,
and none the same plain `JSON.stringify`. All lines of the files checked in ten golden sessions pass too.
Canonical JSON took 114 ms against 93 ms for plain.

**Reading an old body of 235 MB**, database container of 512 MB:

| | Database memory, peak | Node, peak | |
|---|---|---|---|
| cursor, 50 lines at a time, written to 55 blocks | 243 MB | 199 MB | 15.7 s |
| `body::text` | killed (one OOM kill) | | |

**Disk** (`pg.js disk`): 150 bodies with gzip copies, a third of them rewritten before the move.

| Order | `VACUUM` | Before | Halfway | Peak | After |
|---|---|---|---|---|---|
| oldest first | none | 1,284 MB | 1,775 MB | 2,254 MB | 984 MB |
| oldest first | every 10 bodies | 1,284 MB | 1,775 MB | 2,254 MB | 984 MB |
| **newest first** | every 10 bodies | 1,284 MB | 1,281 MB | **1,363 MB** | 984 MB |

Blocks go to another table, so they cannot reuse space inside the old one; `VACUUM` can only cut free
pages off the end of the file, and the newest bodies are there. All runs took 40 to 45 s, 3 to 4 s of
it `VACUUM`.

**Worker thread** (`thread.js`): bundle of 2.2 MB, ready with both shell parsers in 39 to 51 ms, about
25 MB of memory, 0.1 ms per message after the first one.

**Browser** (`browser.js`, headless Chromium, blocks fetched and parsed one by one, all lines kept):

| Transcript | Heap | Heap limit | Time |
|---|---|---|---|
| 600 MB | 693 MB | 4,096 MB | 6 s |
| 2,500 MB | 2,946 MB | 4,096 MB | 23 s |

## Not covered

- The view model of the Logs tab on top of the raw lines, and browsers other than Chromium.
- A database in use during the move: a new write to `logs` near the end of the file delays the cut.
- One run per number, on a fast desktop.

## How to run

Needs `npm install` in the repository root and in `server/`. The database modes (`checksum`, `load`,
`read-cursor`, `read-text`, `disk`) run like the ones of the ingest PoC, with the same containers and
`DATABASE_URL`; use `docker update --memory 512m --memory-swap 512m` between `load` and the reads.
From this folder:

```bash
node ../2026-12-23-1841-large-transcript-ingest/gen.js data/t50.jsonl 50 2    # create data/ first
node check-gzip.js data/t50.jsonl
NODE_PATH=../../../server/node_modules node pg.js checksum data/t50.jsonl
NODE_PATH=../../../server/node_modules node pg.js disk data/t50.jsonl desc 150 10
../../../node_modules/.bin/ncc build extract-worker.ts -o dist/worker         # then copy the 3 WASM files
node thread.js                                                                # listed in scripts/copy-wasm.js to dist/worker/wasm/
node browser.js data/t50.jsonl
```
