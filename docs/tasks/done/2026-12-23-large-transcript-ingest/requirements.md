---
type: "Task"
title: "Bounded-Memory Ingest of Very Large Session Transcripts"
description: "Store, process and serve every log body in 4 MB blocks instead of loading it whole, so a transcript of any accepted size works on a small server and can never kill its workers."
---

# 2026-12-23: Bounded-Memory Ingest of Very Large Session Transcripts

**Status:** done
**Archived:** 2026-12-25
**Priority:** high
**Type:** bug
**Module(s):** server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-23
**Tracker:** GH-281 https://github.com/DataArt/artisyn-log-hub/issues/281

## Description

Raw idea (verbatim, Russian): "сделай задачу [...] на процессинг больших файлов частями - если
нельзя нодой то при помощи кастомной Rust либы. Но ситуация может повторятся - надо что-то делать с
этим."

In English: process large files in parts; use Node if it can do it, a custom Rust library if it
cannot. The situation can happen again, so it needs a real fix.

**The problem.** The upload queue worker loads a staged transcript whole. On a small server a
transcript of a few hundred megabytes takes a worker to about 2 GB of memory, and the kernel kills
it (or V8 stops at its heap limit). Other work of that worker is lost with it.

Synthetic shape (made-up numbers): a host with 4 GB RAM, 3 workers, no container memory limit; one
user re-uploads old sessions, one of them a 300 MB `claude` transcript in about 200 chunks.

- A lost lease (3 minutes) counts as an attempt and the row is quarantined after 5
  (`reclaimExpiredLeases`), so if the body does not fit in memory, up to 5 workers die and the
  session is not stored.
- Binary stubbing on the server shrinks a transcript that is large because of base64 images before
  the derived tables and the insert, so it can pass. The first steps still hold the whole file, and
  a transcript that is large because of text gets no help from it.

This task removes the cause; the quarantine stays as the safety net.

**Where the whole file is in memory today** (code read on 2026-12-23, not profiled):

1. `UploadQueueService.readStagedBody`: all chunks, then `Buffer.concat`, then one string.
2. `UploadQueueSchedulerService.processRow`: SHA-256 over that string.
3. `parseNdjsonLinesTolerant`: `split('\n')` over the whole text, then an array of all parsed
   objects, while the text is still referenced.
4. `LogsService.upsert`: `stripIncomingLines` maps the whole array, about a dozen extractors and the
   derived-table writers walk it, and the insert serialises it again as one `jsonb` parameter.
5. After ingest, `LogBodyGzService` reads `body::text` whole and gzips it in one buffer; a full scan
   of `SecretScanService` reads the whole `body`. So do the tool-usage rebuild
   (`tool-usage-writer.ts`, all transcripts of the session tree in one query), the session
   re-extract (`SessionReextractService`) and the file-stats rebuild after an `artisyn` upload
   (`rewriteSessionTreeFileStats`, inside the queue worker).
6. An append row stages only a small delta, but `LogsService.upsert` (step 1a) reads the whole stored
   body, concatenates the delta, derives everything again and rewrites the body.

`openStagedBody` already returns a stream, so the input side is ready.

**Limits that more memory does not remove:**

- PostgreSQL: the elements of one `jsonb` array may take at most 268,435,455 bytes (about 256 MB).
  A larger transcript cannot be stored in one `logs.body` value at all.
- V8: one string holds at most about 512 MB, so `readStagedBody` and any `body::text` read fail
  above that.
- The server accepts bodies up to `LOGS_MAX_BODY_MB` (default 2,500 MB), far above both.

So streaming the parse alone is not enough: the storage of a body and all its readers change too.

## Guiding principle

Every log body is stored, processed and served in blocks. Log Hub keeps working when memory is short:
a small server may be slow, but it must not fail or lose a worker because a transcript is large.
Existing API contracts stay as they are.

## Functional Requirements

**Storage**

- FR-1: Every `logs` body that is an array of lines is stored as ordered blocks of about 4 MB instead of
  one `jsonb` value, whatever its size and log type. A block holds whole lines, its line range and a
  checksum of its content. A line longer than 4 MB gets a block of its own.
- FR-2: Block boundaries depend only on the content, so the same leading lines always give the same
  blocks. An upload compares checksums and writes only the blocks that changed: after new lines at the
  end, the last block and any new ones.
- FR-3: Everything the server accepts (`LOGS_MAX_BODY_MB`, default 2,500 MB) is stored completely and can
  be opened in the UI. No line is silently dropped or cut.
- FR-4: A line longer than `LOGS_MAX_LINE_MB` (new setting, default 16, measured on the uploaded line
  before images are replaced with stubs) fails the upload at once, without retries. The reason names the
  line number, its size and the setting. The check happens before the whole line is in memory.

**Processing**

- FR-5: The queue worker reads, hashes, parses and stores a staged body block by block. It never holds the
  whole body as a buffer, a string or an array of parsed lines. An append row reads the stored body the
  same way.
- FR-6: Values derived from a transcript are rebuilt from the whole transcript on every ingest and append,
  and equal those of today's ingest.
- FR-7: All other work on stored bodies also goes block by block: the compressed copy, secret scan,
  tool-usage rebuild, session re-extract, file-stats rebuild after an `artisyn` upload, OKF facts,
  repository config and statistics recomputes, backfills, zip export and import, and SQL queries that
  read `logs.body`. Work on a session tree or a repository holds blocks of one body at a time.
- FR-8: Extraction does not block the worker's event loop, so HTTP requests and lease renewal go on. A
  long ingest that is making progress keeps its lease, and no second worker starts the same row.
- FR-9: Existing ingest guarantees stay: content-hash check, unchanged-upload skip, append rows, tolerance
  for malformed lines, binary stubbing, tombstones, and all-or-nothing writes. A failed ingest leaves the
  previous version of the session untouched, and a reader never sees a mix of two versions.

**Migration**

- FR-10: Bodies stored by earlier versions move to blocks in a background job in the server code, not in a
  SQL migration. The job takes one body per transaction, can be interrupted and resumed, yields to normal
  load (`RebuildGovernor`), and shows its progress to the admin. The old value is cleared in the same
  transaction, and the freed space is reused while the job runs.
- FR-11: While the job runs, every read and every upload works for both moved and not yet moved bodies.

**Reading**

- FR-12: Existing read routes (`/logs`, `/logs/parts`, `/logs/parts/{partSessionId}/{logType}`,
  `/logs/delta`) keep their paths, parameters, status codes, response shape, `ETag` rules and gzip
  support. The server streams the answer from blocks. Older clients, the VS Code extension and API-token
  clients notice no change.
- FR-13: New optional fields and parameters let a client list the blocks of a log and read one block. The
  Logs tab uses them: it always loads the whole log, block by block, and shows the progress while it
  loads. There is no partial view and no size at which it stops.

![Logs tab while a large log loads block by block (FR-13)](wireframes/logs-tab-large-transcript.svg)

**Failures**

- FR-14: If a body still cannot be ingested, the uploader sees it in the existing hook warning and the
  admin in the Upload Queue tab. Both name the session, the size and the server-side reason, and say that
  the file is kept and an admin can retry it. Today the uploader reads "Hook uploaded broken file: …",
  which blames a good file and does not name the session. Rows quarantined by earlier versions get the
  new text too.

![Admin Upload Queue tab: failed large transcripts (FR-14)](wireframes/admin-upload-queue.svg)

![Upload Queue Entry dialog: reason, attempts, kept file (FR-14)](wireframes/upload-queue-entry-details.svg)

## Non-Functional Requirements

- Memory of an ingest, a background job or a read does not depend on the size of the body, apart from a
  small record per line. There is no separate number for the bound: the test is that the work completes
  on the smallest supported host (AC-1).
- The same holds for PostgreSQL: no statement sends or reads a whole large body. The only exception is the
  migration job, which has to read each old value once (at most 256 MB).
- Temporary files go to the data directory next to the staged uploads, not to `/tmp`, which can be a small
  memory-backed volume.
- Ingest may be somewhat slower than today for small transcripts (PoC: 46 ms instead of 35 ms for 1 MB,
  239 ms instead of 176 ms for 5 MB); a repeated upload is faster from 5 MB up. More than twice as slow at
  any size must be reported to the owner.
- Backward compatible: no hook change is needed, and old hooks keep uploading as they do. The zip export
  format does not change.
- The implementation is in Node/TypeScript. The
  [PoC](../../../pocs/2026-12-23-1841-large-transcript-ingest/README.md) ingested 600 MB at a peak of
  under 300 MB per process, so no Rust module is needed.

## Acceptance Criteria

- [ ] AC-1 (FR-5, FR-8): With one worker in a 448 MB app container, a synthetic 350 MB transcript is
  ingested; no worker and no PostgreSQL backend is killed or restarted, and the server answers HTTP
  requests during the ingest.
- [ ] AC-2 (FR-5): Peak memory of the app and the db containers for a 350 MB transcript is close to that
  for a 50 MB one with lines of similar size.
- [ ] AC-3 (FR-6, FR-9): For the existing scenario corpus, the lines read back and the derived tables are
  the same before and after the change.
- [ ] AC-4 (FR-3, FR-13): A transcript of 600 MB, above both the `jsonb` and the V8 string limit, is
  stored with all its lines, and the Logs tab loads all of it.
- [ ] AC-5 (FR-7): After that ingest, every automatic job completes on the host of AC-1, including the
  file-stats rebuild caused by a later `artisyn` upload. A repository recompute and a zip export and
  import of the session complete too.
- [ ] AC-6 (FR-9): Killing the worker in the middle of an ingest leaves the previous session version
  intact, and the retry succeeds.
- [ ] AC-7 (FR-8): An ingest that runs longer than the lease timeout is processed once.
- [ ] AC-8 (FR-2, FR-6): After a few lines are added, by an append or by a full re-upload, only the last
  block and new ones are written; body and derived tables equal those of a first upload of the same file.
- [ ] AC-9 (FR-4): A line above `LOGS_MAX_LINE_MB` fails the upload on the first attempt with the line
  number, size and setting in the reason; after the setting is raised, "Reprocess failed" ingests it.
- [ ] AC-10 (FR-10, FR-11): A database filled by the previous release opens every session during and after
  the migration; the job continues after a server restart in the middle and ends with no old values left.
- [ ] AC-11 (FR-12): The existing contract tests of the read routes pass unchanged for sessions of one
  block and of several blocks, and the previous release's VS Code extension opens both.
- [ ] AC-12 (FR-14): A quarantined upload shows its session, size and reason to the uploader and the admin
  without the words "broken file", also for a row quarantined by an earlier version, and "Reprocess
  failed" puts it back in the queue.

## Steps to Reproduce

1. Run Log Hub on a host with 4 GB RAM and the default worker count.
2. Upload a synthetic 350 MB `claude` transcript made of text (no base64 images) as a chunked
   upload.
3. Watch worker memory, the kernel log and the queue row.

**Expected:** the session is stored; no worker restarts.
**Actual** (expected from the code; not reproduced yet on the current version): the row fails or is
quarantined and the session is missing.

## Common sense considerations

- The task ships as a whole; there is no earlier small fix.
- There is one storage and one code path for all sizes.
- Parsed lines are never cached in memory. For every size they go to a temporary file on disk, which each
  extractor pass reads; the file is removed when the ingest ends, also after a failure or a restart.
- Extractors get light lines without the parts of `toolUseResult` that none of them reads (about half of
  a transcript), and a pass that needs one type of line skips the others without parsing them.
- The number of large ingests running at once is not limited, because memory does not depend on body
  size (three at once fit in 1.5 GB in the PoC).
- Tests of large transcripts record the peak memory of both the app and the db containers.
- `LOGS_MAX_LINE_MB` applies to new uploads only; longer lines that are already stored are moved as they
  are.
- The uploader gets no new notice in the web UI, and the admin no retry button for a single upload; the
  hook warning and "Reprocess failed" are enough.
- Rows quarantined by earlier versions are recognised by their stored `quarantined: lease lost` message.
- The server never asks the hook to send a quarantined or refused transcript again
  (`takeFailedUploadsForFeedback` does not return such rows).
- The staged file of a failed ingest is kept as today: until a retry or a newer upload of the same
  transcript succeeds, an admin uses "Clear failed", or the session is purged.
- `INGEST_VERSION` is not bumped, because the derived values stay equal (FR-6).
- The old `logs.body` column stays in this release, empty after the migration, and is removed in a later
  one.
- Rollback follows `release-template/INSTALL.md`: the older version plus a database backup made on it;
  the previous release does not have to read blocks. The release notes repeat the advice to back up first.
- An answer with a gzip body stays one gzip stream, not several joined ones, because not every client
  reads past the first.

## Open Questions

None. A body of `LOGS_MAX_BODY_MB` (2,500 MB) in a 448 MB container was measured while planning: ingest
peaked at 328 MB and took 164 s ([PoC](../../../pocs/2026-12-23-1841-large-transcript-ingest/README.md)).

## Notes

- **2026-12-23:** Related: `2026-11-23-session-logs-streaming` (done; bounded memory when *reading*
  a session), `2026-12-10-strip-transcript-images` (binary stubs make many large transcripts
  smaller, but the server strips them only after the whole file is parsed),
  `2026-12-22-reupload-all-local-data` (a mass re-upload is what brings such files in at once).
- Behaviour before 1.6.0: [notes.md](notes.md).
