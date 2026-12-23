# Implementation Plan: Bounded-Memory Ingest of Very Large Session Transcripts

## TL;DR

- **External surface:** 1 new table, 1 new view, 1 new column, 1 column made nullable, a changed trigger; a new optional `block` parameter and additive fields on the parts API; additive fields on two admin routes; 1 new env var and 1 raised default; new failure texts and one new `error_kind` value; one new `server_settings` key; a temporary folder next to the staged uploads; one more file in `dist/`. No hook change, no new route, no new dependency.
- **Storage:** new table `log_blocks`, one row per block of about 4 MB (`jsonb` array of whole lines, checksum, its own gzip part). `logs.body` becomes NULL for a stored-in-blocks body. Rejected: one row per line (tens of thousands of rows per session), files on disk (outside the database backup).
- **One read path for old and new bodies:** the view `log_body_blocks` returns the blocks, or a not yet moved `logs.body` as a single block. Every SQL query and every Node reader uses it, so nothing branches on the migration state.
- **New mechanism: a worker thread** per server process for the synchronous extractors, built as a second `ncc` entry. Without it a 350 MB transcript blocks HTTP and lease renewal for 13 s. It starts in about 50 ms, costs 25 MB and stays alive. Rejected: a child process (more memory), making every extractor asynchronous (rewrites code shared with other callers).
- **Two-step ingest:** the staged body is streamed into temporary files before the database transaction opens; the transaction then writes only changed blocks and the derived rows. Rejected: writing blocks while parsing, because the malformed-line verdict is known only at the end and the tree lock would be held longer.
- **Gzip answers are joined from per-block compressed parts into one gzip stream** with about 100 lines of own code. Rejected: compressing on every read (seconds of CPU per open), one compressed copy per body (needs the whole copy in memory).
- **Migration of old bodies:** a governed background job, newest body first, with a `VACUUM` of `logs` between batches so that freed space goes back while it runs. Old bodies are read through a cursor: `body::text` of a 235 MB body kills a 512 MB database.
- **Highest risk:** every reader of `logs.body` (about 25 places) moves to blocks in one release. A place that is missed silently sees an empty body, so the Drizzle property is renamed to `legacyBody` (same column), which makes the typecheck find every ORM reader, and a script test covers raw SQL.

## Reference

[requirements.md](requirements.md) · PoC [ingest](../../../pocs/2026-12-23-1841-large-transcript-ingest/README.md) · PoC [block storage](../../../pocs/2026-12-23-2042-log-blocks-storage/README.md)

## Architecture decisions

**Blocks**

- A new folder `server/src/logs/body-blocks/` owns the format; nothing else reads or writes `log_blocks` rows directly, except SQL through the view.
- A line is stored as canonical JSON (object keys sorted at every level). `jsonb` changes key order, so a checksum over plain `JSON.stringify` would differ between an append, a migrated body and a full upload; the canonical one survives (all PoC lines, about 20% more serialisation time).
- Splitting is greedy from the first line: a block closes when the next line would take the canonical length (`string.length`) over 4 × 1024 × 1024; a longer line gets its own block. The checksum is SHA-256 of the block's canonical JSON array.
- An append re-splits from the last stored block only; earlier blocks are closed by the same rule and do not change.
- State of a `logs` row: `body_block_count` NULL = not moved yet; a number = moved, and `body` is NULL. The one exception is an old body that is not a JSON array: it stays in `body` with count 0, because it has no lines to split.
- `body_rev` changes on every upload that writes the body, as today, and never because of the migration, so ETags, the skip of unchanged uploads and secret-scan progress survive the move.

**Ingest**

- Pass 1 reads the staged stream for the hash and the line-length limit; the tombstone and unchanged-upload checks follow, as today. Pass 2 parses, strips and writes two temporary files: canonical lines for the blocks and light lines for the extractors.
- The hash is taken over the decoded text (streaming UTF-8 decoder), so it equals today's value for invalid UTF-8 too.
- All log types go through the same path, `artisyn`, `tool-calls` and `claude-otel` included.
- `writeClaudeDerived` splits into load inputs → pure extraction in the thread → write rows, still inside the ingest transaction. Upload, import, re-extract and recomputes share it.
- Extractors take a `LineSource` instead of an array; the few that kept whole records keep small copies (the patches proven in the ingest PoC).
- A timer renews the lease while the job waits for the thread or its line counter moved since the last renewal; a hung extraction still loses its lease.
- Temporary files live in `<UPLOAD_QUEUE_DIR>/ingest-tmp/`, are removed when the job ends, and are swept at start and hourly when untouched for two lease timeouts (renewal touches them).

**Reading**

- A streamed answer reads its blocks in one read-only `REPEATABLE READ` transaction, so it never mixes two versions. `LogStreamLimiter` already caps this at 2 connections per worker (pool of 20). A write that the client does not drain for 120 s aborts the answer, because an open snapshot also keeps `VACUUM` from freeing space. Rejected: checking the revision per block, which would break long reads of a live session.
- The gzip drain (`LogBodyGzService`) keeps its schedule but compresses one block at a time; a block without its gzip part is compressed during the read. Blocks of every log type are compressed: the types that no route serves are small, and the queue needs no log type then. The part disk cache stays and is filled from the same stream.
- Tree and repository jobs hold blocks of one body at a time. The secret scan uses its existing "lines already scanned" progress to go block by block.

**Migration job**

- Follows `LogBodyGzService`: `RebuildGovernor`, one body per transaction, failed ids skipped until the next pass. It takes the tree lock before the row, and an advisory lock keeps it to one worker of the cluster.
- State the admin sees (failed count, last error, finish time) is one key in the existing `server_settings` table.

**Failures**

- New `error_kind` value `refused`: the file is good, but this server cannot process it now. It covers quarantined rows, a line over the limit (at once), and a crashed or out-of-memory extraction thread or a full disk of the server or the database, SQLSTATE 53100 (retried like a transient error first, `refused` when the attempts are used up).
- Only `server` rows are offered to the hook for a re-send, so `refused` ones are not. Old quarantined rows (`file` + `quarantined: lease lost`) are recognised by their message.
- An append that does not fit the stored log still fails as `upload-full`, but the request for the whole file is held back while a refused row (old quarantined ones included) of the same user, session and type exists; otherwise the hook would send the refused file again on every turn. After a successful retry the held row is delivered and the hook sends the whole file, so no line is lost. Rejected: completing such an append as `superseded`, because that deletes the refused row and its file.
- One function builds the text for both the hook warning and the admin list from session, size and reason, for `refused` and `server` rows; `file` rows keep today's text.

**Contracts between chunks**

- `LineSource`: `length`, iteration, `forEach(fn(line, index))`, `at(index)`, `only(kinds)`; implemented by an in-memory array wrapper and by the temporary file.
- `LogBodyReader.blocks(db, logId, { fromBlock? })` → async iterator of `{ blockNo, firstLine, lineCount, text }`, over the view; an old body arrives through a cursor in pieces of about 4 MB. `LogBodyReader.spool(db, logId)` → a disposable `LineSource`.
- `LogBodyWriter.write(tx, logId, spooledBody, { fromBlock? })` → `{ blocks, written }`; writes changed blocks, deletes the tail, sets `body_block_count` and clears `body`.
- `ExtractionThread.run(op, lineSourceFile, inputs, onProgress)` → structured-clone result; `op` is a key of one table of pure functions.
- `joinGzip(parts)` → chunks of one gzip stream; a part is `{ gz, gzCrc32, gzTextBytes }`.

## External surface

**API** — all under `GET /api/v1/repositories/:repoId/sessions/:sessionId`, auth unchanged (session, VS Code bearer, PAT). Backward compatible: only optional additions; paths, statuses, bodies, ETags and gzip of existing calls stay the same.

- `/logs/parts` — each item of `parts` gets:
  - `blocks?: { rev: string; lines: number; bytes: number }[]` in block order. Absent for a body that has not moved yet; the client then loads the whole part as today. `rev` is the block's checksum, with the suffix `-s` when the viewer gets the stripped `artisyn` body. `bytes` is the UTF-8 size of the canonical JSON.
- `/logs/parts/:partSessionId/:logType?block=<n>` — new optional query parameter, 0-based.
  - 200: JSON array of that block's lines; `ETag: "<rev>"`, `If-None-Match` → 304, gzip and `no-store` as for a part.
  - 400 when `n` is not a non-negative integer; 404 when the log has no such block or has not moved yet.
  - A client compares the ETag with the `rev` it expects and reloads the manifest when they differ.
- `/logs`, `/logs/delta`, `/logs/parts/:partSessionId/:logType` without `block` — unchanged. A joined gzip answer has different compressed bytes but the same content; `Content-Length` is sent when all gzip parts are ready, as today. One difference in time only: a client that reads nothing for 120 s is disconnected, where today the server waits without a limit; a client that keeps reading, however slowly, notices nothing.
- The OpenAPI document gets the new field and parameter.

**Admin API** (admin only, additive)

- `GET /api/v1/admin/system` — `logBlocksMigration: { moved: number; remaining: number; failed: number; lastError: string | null; finishedAt: string | null }`.
- Session and repository sizes in admin views stay `pg_column_size`, summed over blocks and not moved bodies, so the figures keep their meaning. The size estimate of an export uses `bytes`, which is a few percent below today's `body::text` length.
- Upload queue list — each row gets `userEmail: string | null`, `attempts: number`, `maxAttempts: number`, `fileKept: boolean`; `errorMessage` of a refused row carries the new text.

**Hook-facing API** — `POST /api/v2/logs` keeps its shape. In `warnings`, a refused upload, and one that failed with a server error, reads: ``Session `<id>`: transcript of <n> MB could not be processed (<reason>). The file is kept, an admin can retry it.`` Reasons: `worker stopped <n> times`; `line <n> is <size> MB, over LOGS_MAX_LINE_MB=<limit>`; `processing stopped <n> times`; `no free disk space`; for a server error its short stored message. Hooks show the text as is. A malformed file keeps today's text. `failedUploads` never lists refused rows, and holds back an `upload-full` request while the same session and type has one. The sentence "The file is kept, …" is left out when the staged file is gone.

**DB** — one migration, hand-written, additive for data; it scans no body.

- New table `log_blocks`, primary key `(log_id, block_no)`:
  - `log_id integer NOT NULL` → `logs(id) ON DELETE CASCADE`; `block_no integer NOT NULL`
  - `first_line integer NOT NULL`, `line_count integer NOT NULL`, `bytes integer NOT NULL`
  - `checksum varchar(64) NOT NULL`, `body jsonb NOT NULL`
  - `gz bytea NULL` (storage EXTERNAL; raw deflate part), `gz_crc32 bigint NULL`, `gz_text_bytes integer NULL`; all three set together
  - partial index on `(log_id, block_no) WHERE gz IS NULL` (the gzip queue)
- `logs.body` — `NOT NULL` dropped; NULL after the move. The column is removed in a later release.
- `logs.body_block_count integer NULL` — new; partial index `(body_rev DESC NULLS LAST, id) WHERE body_block_count IS NULL` (the migration queue).
- `logs.body_gz`, `logs.body_gz_rev` — no longer written; cleared when a body moves. `idx_logs_body_gz_pending` is dropped.
- Trigger `logs_body_guard` — an UPDATE that sets `body` to NULL no longer changes `body_rev` or `body_sha256`; the block writer takes a new `body_rev` from the sequence itself.
- View `log_body_blocks(log_id, block_no, first_line, line_count, body)` — `log_blocks` UNION ALL `logs` rows whose `body` is a non-NULL array (block 0).
- `upload_queue.error_kind` — new value `refused`; no DDL.
- `server_settings` — new key `log_blocks_migration`.
- Backfill: the background job, after start. Compatibility: moved and not moved bodies both work through the view. The previous release cannot read blocks; rollback is the older version plus its database backup, as `INSTALL.md` says and the release notes repeat.

**Configuration**

- `LOGS_MAX_LINE_MB` — new, default 16, positive integer, both in normal and public mode. New uploads only; lines already stored and zip imports are not checked against it.
- `IMPORT_MAX_ENTRY_BYTES` — default goes from 400 MiB to 2,500 MiB, because transcript entries are now streamed; an explicit value still wins. JSON entries that are read whole keep a fixed limit of 400 MiB; a single imported transcript line may have 200 MiB, below the `jsonb` limit. A line of that size can still need more memory than the smallest host has (about 13 times its length); such lines exist only in archives of older versions. Other existing archives import as before.

**Files**

- `dist/extract-worker.js` — new, next to the server bundle, also in the Docker image and the scenario stand.
- `<UPLOAD_QUEUE_DIR>/ingest-tmp/` — temporary; needs free space of up to about 1.5 times the largest body per running ingest.
- The zip export format does not change.

## Test coverage plan

- **Algorithm:** new doc `log-body-blocks` with its rows file (split boundaries, long line, append re-split, canonical checksum, joined gzip equals the whole text). Extend rows of `ingest-append` (line count from blocks), `upload-error-classify`, `secure-config-gate`, `ndjson-tolerance`. Existing rows of the extractor docs run over both kinds of `LineSource`.
- **API contract:** extend the `f17-sessions` (block parameter, `blocks`), `f09-admin-upload-queue`, admin system and `f23-export-import` registry rows; existing read-route rows also run on a session of several blocks and on a not moved one.
- **Script test:** the guard against raw SQL reads of `logs.body` joins the existing `test:scripts` check, like the other repository guards there.
- **Scenarios, extended:** `S-INGEST-02` (append and full re-upload write only the last block), `S-INGEST-03` (line limit; after an append the refused row and its file are still there and no re-send is requested, and after a successful retry the whole file is requested; new texts, also for an old quarantined row), `S-SESS-03` (block loading, progress, mixed revisions), golden load (AC-3), `S-REPO-11` (export and import).
- **Scenario, new file:** a large-transcript scenario on its own stand with a 256 MB heap limit, because no scenario covers bounded memory: 50 MB and 300 MB bodies (over the `jsonb` limit), peak memory of the server process compared, all background jobs drained, worker killed mid-ingest, short lease, migration of old rows with a restart in the middle. It is `@serial`, uses `startOwnStand` and runs in one mode only; database memory is measured by the load tool, which owns its containers.
- **Load tool, not a health check:** a memory-limited run of the Docker image under `scripts/load-test/` for the exact AC-1, AC-2, AC-4 and AC-5 sizes (448 MB container, 350 and 600 MB); it records the peak memory of both containers.
- **Compatibility (AC-11):** the previous release's VS Code extension is checked with the `vscode-api-compat` skill.

## Visual/UX notes

- Logs tab as in [the wireframe](wireframes/logs-tab-large-transcript.svg): a bar with "Loading the log: 212 of 350 MB" and "Block 53 of 88", prompts appear while it loads, the bar goes when done. A log of one block looks as today.
- The partial transcript is shown only in the Logs tab; other tabs wait for the complete log behind the existing gate. The view re-parses only after the loaded part has doubled, so the total parse cost stays within about twice one full parse.
- When the manifest changes during loading, blocks with an unchanged `rev` are kept and only the others are fetched; a live session refetches just its last block.
- A 600 MB transcript takes 693 MB of the tab's 4,096 MB heap, a 2,500 MB one 2,946 MB (raw lines only, before the view model). If the tab still runs out of memory, the browser shows its own crash page; there is no size limit in the code (FR-13).
- Upload queue row and dialog as in [the list](wireframes/admin-upload-queue.svg) and [the dialog](wireframes/upload-queue-entry-details.svg). Migration progress is a card in the admin System tab next to the part cache card, hidden once the move is finished without failures.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Database schema | 4 | first; everything depends on it |
| 2 | Block storage module | 6 | needs 1 |
| 3 | Extractors over a line source | 4 | needs the `LineSource` of 2 |
| 4 | Extraction thread | 5 | needs 3 |
| 5 | Queue worker and upsert | 6 | needs 2 and 4 |
| 6 | Upload failures | 5 | needs 5 |
| 7 | Background jobs on blocks | 6 | needs 2 and 4 |
| 8 | SQL readers and recomputes | 3 | needs 1, 2 and 4 |
| 9 | Read routes | 6 | needs 2 and the gzip parts of 7 |
| 10 | Export and import | 5 | needs 5, 7, 8 and 9: it closes direct access to `logs.body` |
| 11 | Migration of old bodies | 6 | needs 2 and all readers (7–10) |
| 12 | Logs tab | 5 | needs the API of 9 |
| 13 | Admin UI | 3 | needs the fields of 6 and 11 |
| 14 | Contract tests and scenarios | 6 | needs 1–13 |
| 15 | Memory-limited check and documentation | 5 | last |

### Chunk 1 — Database schema
The database can hold bodies in blocks and in the old column side by side.
Where: server database migrations and Drizzle schema
- [ ] The migration creates the table, view, column and indexes and changes the trigger per External surface, and can be run again safely
- [ ] It runs on a database with stored sessions without reading or rewriting any body
- [ ] Clearing `logs.body` leaves `body_rev` and `body_sha256` as they were; deleting a `logs` row deletes its blocks
- [ ] New objects have comments, and the migration lock and `db_state.sql` are regenerated

### Chunk 2 — Block storage module
Bodies can be spooled, split, written and read back block by block.
Where: new `server/src/logs/body-blocks/`, its algorithm doc and rows file
- [ ] A streaming line reader yields whole lines and stops at `LOGS_MAX_LINE_MB` before it holds the line, naming the line number and size
- [ ] Splitting, canonical JSON and checksums follow Architecture decisions; an append and a full upload of the same lines give the same blocks
- [ ] `LogBodyReader` and `LogBodyWriter` match the contracts; an unchanged block is not written
- [ ] An old body is read through a cursor and arrives in pieces of about 4 MB
- [ ] `joinGzip` gives one gzip member whose content equals the text of the whole array
- [ ] Temporary files are removed after success and failure, and leftovers are swept without touching staged uploads or the part cache

### Chunk 3 — Extractors over a line source
Every extractor gives today's values from a line source without keeping the whole transcript.
Where: transcript, `artisyn`, OKF, turn and tool-usage extractors in `server/src/logs/`
- [ ] Extractors accept a `LineSource`, and their existing algorithm rows pass for the array and the file version
- [ ] No extractor keeps whole records, whole tool results or slices of long strings after a pass
- [ ] Passes that need one kind of line skip the others without parsing them
- [ ] For all golden sessions the results are equal to those of the unchanged code

### Chunk 4 — Extraction thread
Extraction runs outside the event loop in development, the scenario stand and the shipped build.
Where: thread host and entry in `server/src/logs/`, the derived-row writer, root build scripts, Dockerfile
- [ ] `ExtractionThread` matches the contract, starts on first use, stays alive and starts again after a crash, which fails only the running job
- [ ] `writeClaudeDerived` is split into load, extract and write; upload, import and re-extract use the same extraction
- [ ] Progress reaches the caller while a job runs
- [ ] `dist/`, the Docker image and the scenario stand contain the thread entry and its WASM files; `start:dev` works without a separate build step
- [ ] The thread closes with the server and has a heap limit of its own

### Chunk 5 — Queue worker and upsert
An upload or an append of any accepted size is ingested block by block.
Where: upload queue scheduler and service, `LogsService`
- [ ] No code path of the worker holds a whole body as a buffer, string or array, for every log type
- [ ] The hash check, tombstones, unchanged-upload skip, malformed-line tolerance, stubbing and "newer upload wins" behave as before
- [ ] An append reads the stored lines from blocks and writes only the last block and new ones
- [ ] Blocks and derived rows commit together; a failure or a killed worker leaves the previous version complete
- [ ] An ingest longer than the lease timeout keeps its lease and is processed once; one without progress loses it
- [ ] HTTP requests are answered during a long ingest

### Chunk 6 — Upload failures
The uploader and the admin read what failed, why, and that the file is kept.
Where: upload error classification, queue warnings, admin upload queue service
- [ ] A line over the limit fails on the first attempt with kind `refused`; after the setting is raised, "Reprocess failed" ingests it
- [ ] Quarantined rows get kind `refused`, and rows quarantined by an earlier version get the new text as well
- [ ] The hook warning and the admin list use the texts per External surface, without "broken file" for these rows
- [ ] Refused rows are never offered to the hook for a re-send, also not through an append of the same session, and their staged file stays; after a successful retry the held request is delivered
- [ ] A thread crash and a full disk are retried and then refused, with their own reason

### Chunk 7 — Background jobs on blocks
Every automatic job after an ingest runs in bounded memory.
Where: gzip drain, secret scan, tool-usage rebuild, session re-extract, file-stats rebuild, OKF facts, backfills in `server/src/logs/` and `server/src/secrets/`
- [ ] The gzip drain fills the gzip parts of blocks that lack them, one block at a time
- [ ] A full secret scan and a scan after an append go block by block and find the same secrets as before
- [ ] Tool usage, re-extract, file stats and OKF facts hold blocks of one body of the tree at a time
- [ ] The workflow and shell-figure backfills read through `LogBodyReader`
- [ ] Long extraction in these jobs runs in the extraction thread
- [ ] Results are equal to those before the change

### Chunk 8 — SQL readers and recomputes
Queries over log lines and the recomputes work on blocks.
Where: change-surface SQL, repository controller and service, session list, admin and session size sums, startup backfills
- [ ] SQL over log lines uses the view and gives the same rows for moved and not moved bodies
- [ ] Repository configuration and statistics recomputes load one body at a time
- [ ] Admin size figures keep their unit per External surface, and line counts come from `line_count`

### Chunk 9 — Read routes
Clients read any log in full or block by block.
Where: session log parts, full logs and delta services, part cache, their DTOs, OpenAPI build
- [ ] Existing routes keep their contract per External surface and stream from blocks inside one snapshot
- [ ] A gzip answer is one gzip member with the right content, also when some blocks have no gzip part yet
- [ ] The `block` parameter and the `blocks` field work per External surface, also for a viewer who gets the stripped `artisyn` body
- [ ] The part cache is filled and read without holding the whole copy; an aborted answer leaves no cache file
- [ ] `/logs/delta` finds its lines by block and answers as before
- [ ] The database connection is released when the client disconnects or stops reading for 120 s

### Chunk 10 — Export and import
Sessions of any stored size survive a round trip through the zip.
Where: repository export and import service, import limits
- [ ] Export streams each transcript from blocks, one body at a time, and strips other owners' harness bodies as before
- [ ] Import streams transcript entries line by line into blocks and derived rows; "keep the longer body" still holds
- [ ] Import limits follow External surface, and the rejection text still names the setting
- [ ] Archives of earlier versions import, and new archives have the same format
- [ ] With this last group of readers moved, the Drizzle property is `legacyBody`, and a `test:scripts` test fails on raw SQL that reads `logs.body` outside the storage module and the migration job

### Chunk 11 — Migration of old bodies
After the upgrade old bodies move to blocks by themselves.
Where: new background service next to the gzip drain, admin system info
- [ ] The job moves one body per transaction, newest first, clears `body`, `body_gz` and `body_gz_rev` in it, and yields to `RebuildGovernor`
- [ ] It runs in one worker at a time and continues after a restart
- [ ] `VACUUM` of `logs` runs between batches, and a failed `VACUUM` does not stop the job
- [ ] A body that cannot be moved is skipped, reported and tried again in the next pass
- [ ] After it ends no array body is left in `logs.body`; ETags, unchanged-upload skip and secret-scan progress of moved sessions are the same
- [ ] `GET /admin/system` returns the progress per External surface

### Chunk 12 — Logs tab
A large log loads completely, block by block, with visible progress.
Where: session parts loading and the Logs tab in `client/src/viewer/pages/repository/`
- [ ] A log of several blocks loads through `block`; a log of one block or without `blocks` loads as today
- [ ] Progress and progressive prompts follow Visual/UX notes
- [ ] Blocks with an unchanged `rev` are reused after a manifest change, and the shown log never mixes two versions
- [ ] Other tabs and the session export wait for the complete log
- [ ] A failed block shows an error with a retry and does not leave a log that looks complete

### Chunk 13 — Admin UI
The admin sees failed large uploads and the migration.
Where: admin Upload Queue and System tabs
- [ ] The queue list and dialog match the wireframes with the new fields
- [ ] The migration card shows moved, remaining and failed bodies, and disappears when all are moved
- [ ] Both work with an answer that lacks the new fields

### Chunk 14 — Contract tests and scenarios
The acceptance criteria that fit the test stand are checked automatically.
Where: `server/test/contract/`, `tests/scenarios/`
- [ ] Registry rows cover the new fields and parameter, and read-route rows pass unchanged for one block, several blocks and a not moved body
- [ ] The extended scenarios cover AC-3, AC-8, AC-9 and AC-12
- [ ] The new scenario covers the 300 MB ingest under a heap limit with all background jobs, and compares its peak memory with the 50 MB one
- [ ] The new scenario covers a killed worker (AC-6) and an ingest longer than the lease (AC-7)
- [ ] The new scenario covers the migration with a restart in the middle (AC-10)
- [ ] The full check set passes

### Chunk 15 — Memory-limited check and documentation
The remaining criteria are shown on the smallest host, and the documents match the code.
Where: `scripts/load-test/`, `docs/knowledgebase/`, `user-docs/`, `release-template/`
- [ ] The load tool runs the image in 448 MB with one worker and passes AC-1, AC-2, AC-4 and AC-5; the peaks of both containers are written to the task folder
- [ ] Ingest of 1, 5, 20 and 50 MB is timed against the previous version, and anything more than twice as slow is reported to the owner
- [ ] The previous release's VS Code extension opens a session of one block and of several (AC-11)
- [ ] Knowledge-base articles on the upload queue, tables, session log view, part cache, export and import, public API and secret audit describe blocks, and the index has the new algorithm doc
- [ ] `LOGS_MAX_LINE_MB`, the new import default, the disk space needed during the migration and the advice to back up first are in `.env.example`, the user documentation and the release notes
