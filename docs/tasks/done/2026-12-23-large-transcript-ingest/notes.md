---
type: "Task Notes"
title: "Notes: Bounded-Memory Ingest of Very Large Session Transcripts"
description: "How the upload queue treated a killed worker before 1.6.0, and the measured results of chunk 15: memory peaks, ingest timing, the previous VS Code extension."
---

# Notes: Bounded-Memory Ingest of Very Large Session Transcripts

## 2026-12-23: queue behaviour before 1.6.0

Before 1.6.0 a killed worker did not count as an attempt. The row went back to `pending` after the
3-minute lease and killed the next worker, endlessly. Since 1.6.0 a lost lease counts as an attempt
and the row is quarantined after 5, which ends the loop.

## 2026-12-24: memory-limited check (AC-1, AC-2, AC-4, AC-5)

`node scripts/load-test/large-transcript.js check --image <image> --sizes 50,350,600`. App container
448 MB (one worker), database container 512 MB, no swap. Run twice, passed both times: no OOM kill, no
restart, no lost worker, content hash equal block by block, every background job finished, slowest
`/health` 285 ms. Peaks in MB, without page cache, both runs:

| Transcript | Lines / blocks | Ingest | App peak | DB peak | App / DB peak of the importing stand | DB without shared memory (run 2: source / import) |
|---|---|---|---|---|---|---|
| 50 MB | 3,977 / 12 | 2.9 s, 2.9 s | 333, 331 | 153, 153 | 323 / 143, 302 / 129 | 73 / 54 |
| 350 MB | 31,082 / 82 | 21.0 s, 20.4 s | 334, 329 | 230, 219 | 315 / 226, 331 / 232 | 76 / 89 |
| 600 MB | 53,640 / 142 | 37.9 s, 35.6 s | 328, 336 | 231, 230 | 346 / 223, 363 / 225 | 87 / 82 |

- The app peak on the uploading stand does not grow with the size. On the importing stand the 600 MB
  peak is the highest, 363 MB of the 448 MB limit.
- The database peak grows from 50 to 350 MB by about 70 MB and then stays. Without shared memory it is
  54 to 89 MB, so most of that growth is the fixed shared buffers filling.
- The Logs tab took 2, 14 and 76 s in run 1 and 2, 26 and 72 s in run 2, so it grows faster than the
  size. The cause was not examined.
- The check found a defect older than this task: V8's optimising recompile of the PowerShell grammar
  got the worker OOM-killed in 448 MB, at 20 MB already. Fixed in
  `server/src/logs/okf/server-wasm-runtime.ts`; the figures above are with the fix.

## 2026-12-24: ingest time against the previous version

`large-transcript.js timing`, median of 7, one worker, no memory limit. The old image was built before
this task's code; its build info has no commit, so that is inferred from its tag and build date.

| Transcript | First upload, old / new | Ratio | Re-upload with 20 more lines, old / new | Ratio |
|---|---|---|---|---|
| 1 MB | 72 / 88 ms | 1.22 | 74 / 88 ms | 1.19 |
| 5 MB | 193 / 272 ms | 1.41 | 209 / 174 ms | 0.83 |
| 20 MB | 917 / 1,026 ms | 1.12 | 950 / 655 ms | 0.69 |
| 50 MB | 2,585 / 2,601 ms | 1.01 | 2,564 / 1,523 ms | 0.59 |

Nothing is more than twice as slow.

## 2026-12-24: previous VS Code extension (AC-11)

The extension 0.0.4 from release 1.7.3, installed in a real VS Code against the new server, opened a
session of one block and one of several, with all turns in the Logs tab. The extension's source has not
changed since that release, so the new-extension row of the matrix is the same code. The new server
was tested; the extension against an old server was not run, as nothing in it changed.
