---
type: "Architecture Guide"
title: "Upload Queue (async log ingest, chunked upload, worker stats)"
description: "How POST /api/v2/logs stages uploads and a cluster-safe scheduler ingests them: request-path guards (key before body, header-only encoding check, raw body, metadata 400s, synchronous 400/413 from magic bytes and declared sizes, per-user contained staging paths), compressed staging as received, queue lifecycle and statuses (lost lease counts as an attempt, quarantine), chunked upload as a slice set (per-upload lock, mixed slice encodings, one-winner flip, late slices), the one staged-file reader (openStagedBody, worker inflate per staged file, typed file failures) and deleter (unlinkStagedBody), malformed-line tolerance, coalescing, hash skip, ordering guard, content hash, failure feedback and transcript re-extraction, append rows (POST /api/v2/logs/append, start_line, upload-full), the admin Upload Queue tab and its worker statistics, and the hook-side upload order and unchanged-file skip."
tags:
  - server
  - hooks
  - upload
generated: { by: "claude-code", at: "2026-12-30T04:30:00+04:00" }
---

# Upload Queue

This is also the house pattern for **any** background job: a queue table every cluster worker
claims with `FOR UPDATE SKIP LOCKED`, a lease that returns lapsed `processing` rows to `pending`,
and transient-error retry (steps 3, 5 and 6 below) — copy it instead of inventing a new scheduler.

Every log upload from the hook goes through one asynchronous pipeline: `POST /api/v2/logs` stages
the raw body and answers at once, and a background scheduler parses and ingests it later. Nothing is
parsed on the request path. Column-level detail lives in
[db-tables.md](db-tables.md#upload_queue) and
[db-tables.md](db-tables.md#upload_queue_measurements); the hook ↔ route compatibility contract is in
[hook-api-versioning.md](hook-api-versioning.md).

| Piece | File |
|---|---|
| Route | `server/src/logs/logs-v2.controller.ts` |
| Staging and chunk assembly | `server/src/logs/upload-queue.service.ts` (`UploadQueueService`) |
| Worker | `server/src/logs/upload-queue-scheduler.service.ts` (`UploadQueueSchedulerService`) |
| Two passes over a staged body | `server/src/logs/ingest-body.ts` (`digestStagedBody`, `spoolUpload`) |
| Tolerant NDJSON parse | `server/src/logs/ndjson-parser.ts` (`NdjsonTolerance`) |
| Lease renewal | `server/src/logs/upload-lease.ts` (`UploadLease`), `ingest-progress.ts` (`IngestProgress`) |
| Stats config | `server/src/logs/upload-queue-stats.constants.ts` |
| Admin API | `server/src/admin/admin-panel.controller.ts` (`upload-queue*` routes), `server/src/admin/upload-queue-stats.service.ts` |
| Admin UI | `client/src/viewer/pages/admin/tabs/AdminUploadQueueTab.tsx`, `UploadQueueStatsPanel.tsx` |
| Hook uploader | `hook/.claude/telemetry_tool/upload-logs.js`, `hook/.claude/telemetry_tool/send-logs-hook.js` |

**`part-cache/` is not staging.** By default the session-log part cache lives in
`<UPLOAD_QUEUE_DIR>/part-cache/` ([session-part-cache.md](session-part-cache.md)). No staging
scanner touches it: every one matches `<uploadId>.chunk*` or a session / upload id prefix, or
unlinks named files, and the admin disk-usage figure sizes only `logs/`. A new scanner over
`UPLOAD_QUEUE_DIR` must skip that folder too.

## Queue lifecycle

1. **Stage.** `saveRawUpload()` writes the body **as received** (FR-11 of
   2026-12-10-otel-loss-waf-heal: nothing is inflated on the request path) to
   `<UPLOAD_QUEUE_DIR>/u<userId>/<epochMs>-<uuid>.raw[.gz|.zst]`, the suffix naming the body's
   encoding (`UPLOAD_QUEUE_DIR` defaults to `upload-queue`, resolved against the process CWD and
   created lazily; one subfolder per uploading user) and inserts a `pending` `upload_queue` row
   whose `size_bytes` is the staged (possibly compressed) size, an indicator. The epoch
   prefix keeps files in received order; the UUID keeps them unique within one millisecond. A
   staging write failure is logged and answered with `500`, and no row is inserted; a failed row
   insert unlinks the file it just staged.
2. **Answer.** The `201` response carries `{ warnings: string[] }` — one message per `failed` row of
   the calling user, plus each `rejected_foreign_session` row exactly once
   (`getPendingWarnings`). The hook turns a non-empty list into its `broken-upload-file`
   recommendation.
3. **Claim.** Every `UPLOAD_QUEUE_INTERVAL_MS` (default 1s) each cluster worker runs `tick()`. It
   claims the oldest `pending` row with `SELECT … FOR UPDATE SKIP LOCKED` and an `UPDATE` in one
   transaction, which is cluster-safe without any instance-index gating (whole-file types claim
   the newest row of the same key instead — see "Skip, ordering, coalescing and integrity"; an
   append row waits for the older rows of its key — see "Append rows"). A tick keeps claiming rows until the
   queue is empty or `UPLOAD_QUEUE_TICK_BUDGET_MS` (default 500ms, `0` allowed) has passed, and
   always processes at least one row, so a burst of small `claude-otel` chunks drains in one tick.
   An in-process flag stops two ticks of the same process from overlapping.
4. **Ingest.** The staged body is read through `openStagedBody` (inflated per staged file — see
   "Staged-file reader and deleter"), parsed and passed to `LogsService.upsert()`. On success the row is
   deleted first, then a measurement is recorded and the file set is unlinked through
   `unlinkStagedBody` (best effort — the row is the source of truth). The ingest transaction takes two advisory xact locks first, always in this
   order: the session-owner lock, then the per-tree lock of `lockSessionTreeForIngest`
   (`session-tree.sql.ts`, keyed by the tree's top-ancestor `session_id`). The tree lock serialises
   uploads of one session tree across cluster workers: an `artisyn` upload re-normalises the
   changed paths of every node while a sub-agent upload writes the same node's rows, and without
   the lock the two deadlocked (`40P01`). The `sessions` upsert that follows assigns non-key columns
   only, or it deadlocks with the OTEL reclassification ([otel-tabs.md](otel-tabs.md) § lock order).
5. **Fail or retry.** A read, parse or DB error is classified by `classifyUploadError`
   (`upload-error.ts`, rules in
   [algorithms/upload-error-classify.md](algorithms/upload-error-classify.md)). A **temporary**
   error (deadlock, serialization failure, lock not available, lost connection, full disk, a crash of
   the extraction thread) sends the row back
   to `pending` with `attempts + 1`; the claim skips it for `attempts × 2` s, and after
   `UPLOAD_QUEUE_MAX_ATTEMPTS` (default 5) it fails. Any other error fails the row at once. A failed
   row gets `status = 'failed'`, a short one-line `error_message` (never Drizzle's raw SQL and
   parameters) and `error_kind` = `server` (Log Hub could not process a good file), `refused` (see
   "Refused uploads") or `file` (the body is broken). The log line (`Logger.error`, which is how it reaches the admin Error Logs tab)
   carries the attempt number, the kind and the Postgres `code` / `detail` / `constraint` / `table`.
   The hook sees the row as a warning on its next upload: `Hook uploaded broken file: …` for a
   `file` row, ``Session `…`: transcript of … MB could not be processed (…). The file is kept, an
   admin can retry it.`` for a `server` or `refused` row (and for a pre-0083 row whose message is a
   raw `Failed query:`). The admin list shows the same text. An upload into a
   session owned by another user is marked `rejected_foreign_session` instead, and its file is
   deleted.
6. **Recover.** A `processing` row whose `updated_at` is older than
   `UPLOAD_QUEUE_LEASE_TIMEOUT_MS` (default 3 min) goes back to `pending` with `attempts + 1`
   (`reclaimExpiredLeases`): a lost lease counts as an attempt (FR-10). A row that reaches
   `UPLOAD_QUEUE_MAX_ATTEMPTS` this way is **quarantined** instead — `status = 'failed'`,
   `error_kind = 'refused'`, `error_message = 'worker stopped N times'`, one error log line —
   so a body that keeps killing or stalling its worker is never claimed again (no new column or
   status: `attempts` is the retry budget). This runs at bootstrap and at the start of every tick,
   and only touches lapsed leases, so a row another worker is still processing is never disturbed.

**Refused uploads** (2026-12-23-large-transcript-ingest, FR-14). `error_kind = 'refused'` marks a good
file that this server cannot process now: a quarantined row, a line over `LOGS_MAX_LINE_MB` (at the
first attempt), a crashed extraction thread or a full disk (after all attempts). Rows quarantined by
earlier versions (`file` + `quarantined: lease lost …`) are treated the same (`refusedRowSql`).

- The hook is never asked to send such a file again: `failedUploads` lists only `server` rows, and an
  `upload-full` request is held back while the same `(user, session, log type)` has a refused row or
  its retry is still queued. After a successful retry the held row is delivered. Only the newest
  `upload-full` row of a file is kept.
- The staged file stays until an admin clears it, a retry (`reprocess-failed`) succeeds or a later
  **whole-file** upload of the same log completes. A completed append or OTEL chunk does not remove
  it, because it does not have the refused lines; for the same reason it does not remove an
  `upload-full` row.

**Failed OTEL chunk records** (`otel_failed_chunks`, migration 0110, 2026-12-10-otel-loss-waf-heal
FR-4). Every `claude-otel` row that becomes `failed` leaves one record keyed by its
`upload_queue.id`, with `reason` `ingest-error` (the processing catch; `upload-full` rows never
reach it), `content-hash-mismatch` or `quarantine` and the error message (500 chars) as
`detail`. The record outlives the queue row, which `deleteHealedFailedRows` or delivery may
remove, so the session's OTEL coverage can count chunks lost on the server. The writers live in
`logs/otel-failed-chunks.ts`:

- `recordFailedOtelChunk` (`INSERT … SELECT … WHERE` not tombstoned `ON CONFLICT DO NOTHING`) runs
  after the queue update and never throws — a failure is a `warn` line.
- The quarantine writes its records in the same statement as the lease reclaim (a data-modifying
  CTE over the rows that became `failed`). If that statement fails, the plain `UPDATE` runs
  again without the records, so the queue update is never blocked.
- No record for a tombstoned session (`sessions.deleted = true` or a `deleted_session_log` row
  for the id); `claude-otel` rows carry the root id, so the direct check is enough.
- `completeRow` deletes the record of its row id (an admin reprocess that now succeeds).
- Records are purged with the session's child data (`purgeSessionChildData`, by the session id
  string) and listed in `STILL_OWNS_SURVIVORS`; an hourly per-process throttled sweep in the
  tick (`sweepOrphanFailedOtelChunks`, the `pruneMeasurements` pattern) deletes those older than
  30 days with no `sessions` row. Queue answers, `failedUploads` and `deleteHealedFailedRows`
  are unchanged.

A tick-level DB error is logged and swallowed, and the next tick retries. On shutdown the
scheduler stops the interval and awaits the in-flight tick before the DB pool closes.

The Upload Queue tab shows a server-side failure under the file name without the session id
(`UploadQueueEntryRow.tsx` parses the text of `formatServerSideFailure`; any other text is shown as
is, so keep the two in step). The Details dialog has the full text, the uploader, the attempts and
whether the staged file is kept; each of these is left out when an older server does not send it.

Admins manage failed rows from the Upload Queue tab: `DELETE /api/v1/admin/upload-queue/failed`
clears them, `POST /api/v1/admin/upload-queue/reprocess-failed` re-queues them (with `attempts` reset to 0), and
`GET /api/v1/admin/upload-queue/:id/file` downloads the plain body behind one row. That staged
file is debugging data and sits outside the privacy boundary of the access model (the admin role
otherwise grants no session-data access — see
[authorization-and-authentificaiton.md](authorization-and-authentificaiton.md)); the Data Collection
Notice discloses it.

## Chunked upload

A body larger than `CHUNK_SIZE_BYTES` (900 KB, in `upload-logs.js`) is sent as several requests to
the same route with query params `uploadId` (a hook-generated UUID), `chunkIndex`, `totalChunks`
and, on chunk 0, `totalSize`. The chunk size sits under the common 1 MB default request cap of
reverse proxies, which the hook cannot detect — see [hook-api-versioning.md](hook-api-versioning.md)
§ "Known limitation: a reverse proxy's own body-size cap is invisible to this app".

- Each chunk (slice) is staged as received as its own file, `<uploadId>.chunk<N>[.gz|.zst]`, the
  suffix naming that slice's encoding, so one upload may mix slice encodings (FR-11 of
  2026-12-10-otel-loss-waf-heal). The write goes to a temp name (`….tmp-<uuid>`) and is renamed
  into place; the same index's file in any other encoding is then removed, so a slice resent in
  another encoding replaces it. A retry of chunk 0 refreshes the existing row instead of inserting
  a second one.
- `saveChunk` is serialised per `uploadId` by a transaction-scoped advisory lock
  (`pg_advisory_xact_lock(hashtextextended('upload-chunks:' || uploadId, 0))`; a row lock cannot
  cover slice 0, which creates the row). The lock covers the status check, the slice write, the
  other-encoding delete and the progress count.
- Received counts (`chunks_received`, bytes) are derived by scanning the staging directory for the
  **distinct** slice indexes in any encoding (`sliceNamePattern`; temp names never match), not by
  incrementing a counter, so retries and re-encoded resends cannot double-count.
- Slice files are written only while the row is `partially_uploaded`. The slice that completes the
  set flips the row with `UPDATE … SET status = 'pending' WHERE status = 'partially_uploaded'`
  (fresh `attempts`, no error), so exactly one request wins; nothing is concatenated. The row keeps
  `file_name = <uploadId>.chunk0` (which marks it as a slice set) and `total_chunks`, and the worker
  reads slices `0..total_chunks-1` in order through `openStagedBody`. A single-chunk upload also
  starts as `partially_uploaded` and is flipped in the same request.
- A late or duplicate slice while the row exists and is no longer `partially_uploaded` is answered
  `{ complete: true }` idempotently and writes nothing. Once the completed row is deleted, a late
  slice gets the answers below (`400 Unknown uploadId` for `chunkIndex > 0`; slice 0 opens a new
  partial row that the TTL sweep removes).
- Rows of an older server that already name a reassembled `<uploadId>.raw` are read as one file.
- A chunk with `chunkIndex > 0` for an unknown `uploadId` is rejected with `400`.
- `partially_uploaded` rows not touched by any chunk for `UPLOAD_QUEUE_PARTIAL_UPLOAD_TTL_MS`
  (default 24h) are deleted with their part-files, at most once per
  `UPLOAD_QUEUE_PARTIAL_UPLOAD_SWEEP_INTERVAL_MS` (default 10 min) per process.
- If a row still names a `.chunkN` file whose slices are gone while `<uploadId>.raw` exists (an
  older server died between unlinking the slices and repointing the row), the reader uses
  `<uploadId>.raw` instead (stale-pointer recovery, inside `openStagedBody`). A missing file on a
  failed row gets a diagnostic listing of related staging files appended to `error_message`
  (`diagnoseMissingStagedBody`).

The hook can also gzip (or, against a server that advertises it, zstd) a request body
(`uploadFileMaybeCompressed`); the server stages it compressed and the worker inflates it.

## Staged-file reader and deleter (2026-12-10-otel-loss-waf-heal, FR-11)

Every staged file is read through **one reader** and removed through **one deleter**, both on
`UploadQueueService`, with the file-system-free pieces in `logs/staged-body.ts`. Nothing else
opens or unlinks a staged file (the request-path writers `saveRawUpload` / `saveChunk` only write
and clean up what they just wrote); `part-cache/` is never touched.

- **What a row's body is.** A row is a **slice set** when `upload_id` and `total_chunks` are set
  and `file_name` matches `<uploadId>.chunk<N>[.gz|.zst]` (`isSliceSetRow`): its body is slices
  `0..total_chunks-1` in order, each in the encoding its suffix names. Any other row is **one
  file**: a single upload `<epochMs>-<uuid>.raw[.gz|.zst]`, a legacy reassembled
  `<uploadId>.raw`, or a legacy flat file of an older server. Each name is looked up in the
  per-user folder, then the legacy flat folder. The encoding is read from the suffix
  (`encodingOfStagedName`): `.gz` gzip, `.zst` zstd, none plain.
- **`openStagedBody(row) → { stream, compressed }`** serves every reader: the worker parse, the
  content-hash check, the admin file download. It resolves the files first, so a missing file
  rejects at once with the real `ENOENT` (a `server` failure, with the diagnostic listing). A slice
  index staged in two encodings fails as `StagedBodyCorruptError` rather than guess. The stream
  then inflates **per staged file** through `boundedInflateStream`
  ([algorithms/ingest-body-inflate.md](algorithms/ingest-body-inflate.md)) under the ingest limits
  (`LOGS_MAX_BODY_MB`, `LOGS_MAX_GZIP_RATIO` past 16 MiB, zstd window 2^23); a chunked upload has
  no total cap. A plain file is read as is (it was bounded on receipt, or is a legacy reassembled
  body). The stale-pointer recovery (above) lives here. The worker opens the stream twice, see
  [Bounded-memory ingest](#bounded-memory-ingest).
- **`unlinkStagedBody(row)`** removes the row's whole file set, best effort, at both locations: the
  named file, and for a row with an `upload_id` every `<uploadId>.chunk<N>…` slice in any encoding
  plus `<uploadId>.raw`. It serves scheduler complete, `failUploadFull`, `rejectForeignSession`
  (foreign-session data must not be kept), `deleteSupersededRows`, `deleteHealedFailedRows` (both
  select `upload_id` / `total_chunks` for it), `deleteQueueRowsForSessionIds` (any status), the
  partial-upload TTL sweep and admin `clearFailed`. The failure paths that keep the file on purpose
  (the ingest catch and `failContentHashMismatch`, for the admin download and reprocess) keep the
  whole set; it goes with the row's later cleanup.
- **Worker failure mapping.** The reader turns every decoder and limit error into typed errors
  with **no `code` property** (`classifyUploadError` treats any string `code` as `server`), thrown
  inside `processRow`'s ingest try, so they reach the existing ingest catch as `error_kind = 'file'`
  (the hook's broken-file warning):
  - `StagedBodyTooLargeError` → `body exceeds the allowed size after decompression`;
  - `StagedBodyCorruptError` → `malformed gzip body` / `malformed zstd body`;
  - a compressed body that inflates to blank → `StagedBodyEmptyError`, `Request body must not be
    empty` (the request path's synchronous empty-body 400 sees only plain blanks).

  A missing file (`ENOENT`) stays `server`; transient handling, healing, `failedUploads` and
  warnings are unchanged.
- **Sizes are indicators.** The worker passes the row's `size_bytes` to `LogsService.upsert`
  (`bodyBytes` → `repositories.max_upload_bytes`) and to the measurements as it is: the staged
  (possibly compressed) bytes of a single upload, `totalSize` for a chunked row. Inflated bytes are
  not counted (owner decision: an admin figure off by 2–3× is fine).
- **Admin download** (`GET /api/v1/admin/upload-queue/:id/file`): always the plain body, streamed
  from `openStagedBody` — named without the encoding suffix, `<uploadId>.raw` for a slice set. A
  `partially_uploaded` row gives the slices that have arrived. A body that does not inflate before
  its first byte answers `422` with the reason; missing files answer `404`.

## Request-path guards (2026-12-04 hardening)

What runs before a body reaches staging, in order (`app.module.ts`; contract table in
[hook-api-versioning.md](hook-api-versioning.md) § "Ingest contract enforced by the server"):

1. **Key before body** (FR-7): `ApiKeyPrecheckMiddleware` validates `X-API-Key` before any inflate
   or parser middleware. A missing or bad key gets 401 (or 429 + `Retry-After` for a source over
   `API_KEY_FAIL_LIMIT` failed attempts per 10 min), body discarded unread (no `Connection: close`: closing the socket
   mid-upload resets it and the client sees ECONNRESET instead of the 401). Session
   and passport middleware do not run on these routes.
2. **Encoding, header only** (FR-8; FR-10 / FR-11 of 2026-12-10-otel-loss-waf-heal,
   `readIngestEncodingHeader` in `logs/gzip-sniff.middleware.ts`): a `Content-Encoding` other than
   `zstd` (when the server's zlib has it) / `gzip` / `identity` / absent → 415. The declared header
   is remembered for the controller and removed. Every answer of these routes carries
   `X-LogHub-Accept-Encoding: zstd, gzip` (`gzip` without zstd), set ahead of step 1.
3. **Raw body** (`logs.module.ts`): `express.raw({ type: ['application/x-ndjson', 'text/plain'],
   limit: LOGS_MAX_BODY_MB })` reads the bytes unchanged; over the wire limit → 413. body-parser
   sees no encoding, so it never inflates (not `inflate: false`, which answers 415 to every declared
   encoding). Memory is bounded by the wire limit.
4. **Metadata** (FR-10, `logs/upload-metadata.ts`): `type` in `artisyn`, `claude`,
   `claude-subagent`, `claude-otel`, `tool-calls`; `sessionId` matching `^[A-Za-z0-9._:@-]{1,255}$`;
   `uploadId` a UUID. Each 400 names the field. No released hook sends anything else, so the hook's
   "unknown 400 ⇒ stop gzip" latch is never hit.
   Right after `sessionId` / `type` (and `startLine` on append), the controller calls
   `checkIngestBody` (over the shared `logs/body-encoding.ts` —
   [algorithms/ingest-body-inflate.md](algorithms/ingest-body-inflate.md)), which inflates nothing:
   - no body, a blank plain body, or a declared inflated size of 0 → `400 Request body must not be
     empty`;
   - a declared gzip / zstd body without that encoding's magic → `400 Malformed <encoding> request
     body` (an undeclared body is sniffed for the gzip / zstd magic — a proxy stripped the header);
   - a declared inflated size (gzip ISIZE, zstd `Frame_Content_Size`) over `LOGS_MAX_BODY_MB`
     (default 2500, public 64), or a declared size ÷ wire size over `LOGS_MAX_GZIP_RATIO` (default
     100) once past 16 MiB → 413.
   The other metadata / chunk / tombstone checks follow; only then is the buffer staged unchanged
   with its encoding suffix. A body whose real inflated size or ratio breaks a limit despite its
   declaration (patched ISIZE, a zstd frame without `Frame_Content_Size`), or that is corrupt past
   its magic, is answered 201 and fails in the worker as an `error_kind = 'file'` row (see the
   reader section above). Measured: the highest real ratio was 36.6.
5. **Contained staging paths** (FR-9, `logs/staging-path.ts`): every staging read, write, list and
   unlink goes through `resolveStagingPath(stagingDir, userId, name)`, which allows only the staged
   name alphabet and throws when the result would leave the staging dir. New files go to the
   per-user `u<userId>/` subfolder; files staged flat by an older server are still read, listed and
   unlinked through the helper's legacy branch (`userId = null`) until they drain — nothing is moved
   or rewritten. Slice files (`<uploadId>.chunk<N>[.gz|.zst]`) and legacy reassembled
   `<uploadId>.raw` live in the same per-user folder. Staging must never be inside the served `dist/public` (the container's
   `/app/dist/upload-queue` is outside it).

## Harness snapshot known-check

`POST /api/v2/logs` also accepts two optional query params that are orthogonal to staging and
unrelated to the chunked-upload params above: `snapshotId` (64-char hex, the hook's harness
snapshot id — see `docs/knowledgebase/algorithms/harness-snapshot.md`) and `snapshotFull` (`'1'`
when the uploaded body's `artisyn` file carries the full `harness-snapshot` line, not just a
`harness-snapshot-ref`).

- `harnessSnapshotId` is threaded into the `upload_queue` insert (both the single-upload path and
  chunk 0 of a chunked upload) **only** when `snapshotFull === '1'` and the id passes
  `SNAPSHOT_ID_RE`; a ref-only upload leaves the column `NULL`.
- On the `201` response of a single upload, or the chunk-complete response of a chunked one (never
  on an intermediate `{ complete: false }` chunk, and never on a foreign-session response), the
  controller computes `unknownSnapshotId` via `isHarnessSnapshotKnown(db, userId, snapshotId)`
  (`server/src/logs/harness-snapshot.ts`) and adds it to the JSON body when the id is unknown. The
  field is additive — an old hook that sends no `snapshotId` never gets it.
- An id counts as **known** when either holds: a `harness_snapshots` row already exists for
  (`userId`, id), or an `upload_queue` row for that user already names that
  `harness_snapshot_id` with status `pending`, `processing` or `partially_uploaded` — i.e. another
  upload is already carrying the full snapshot through the pipeline, so asking for it again would
  be redundant.
- An invalid `snapshotId` (wrong shape) is silently ignored, never a `400`, and is treated the same
  as no `snapshotId` at all.
- The hook reacts to `unknownSnapshotId` by forgetting the id from its local known-state file and
  resending the full snapshot on its next upload — see
  `docs/knowledgebase/hook-system-overview.md`.

## Sub-agent meta columns

Hook `2.31.0`+ sends the optional query params `agentDescription` / `workflowPhase` on
`claude-subagent` uploads (from the agent's `.meta.json`; see
[hook-api-versioning.md](hook-api-versioning.md)). The controller sanitises both with
`sanitizeAgentMeta` (`server/src/logs/agent-meta-param.ts`) and drops them for any other `type`.
They are staged on the `upload_queue` row as `agent_description` / `workflow_phase`
(`varchar(255)`, nullable) — on the plain-upload insert and on the insert that creates a chunked
upload's row (later chunks only update the counters). The scheduler reads them from the claimed
row (`UploadQueueRawRow`) and passes `{ agentDescription, workflowPhase }` as
`agentMeta` of the upload params of `LogsService.upsert`, which copies only non-null values onto `sessions`
(never clearing a stored value). An invalid or empty value is stored as `NULL`, never a `400`.

## Bounded-memory ingest

The worker never holds a whole body: not as a buffer, a string or an array of lines, for any log
type. `ingestRow` works in steps:

1. **Pass 1** (`digestStagedBody`) hashes the staged stream line by line and stops at a line over
   `LOGS_MAX_LINE_MB`. The content-hash check, the tombstone check and the hash skip follow.
2. **Pass 2** (`spoolUpload`) parses each line, replaces binary payloads and writes temporary files in
   `<UPLOAD_QUEUE_DIR>/ingest-tmp/`: canonical lines for the blocks and lines for the extractors. For a
   transcript the latter leave out the parts of `toolUseResult` that no extractor reads
   (`light-line.ts`). `TempScope` removes the files after success and failure.
3. **`LogsService.upsert`** extracts what depends only on the lines (`artisyn-derived`, `otel-chunk`) in
   the extraction thread, then opens one transaction: `logs` row, changed blocks
   ([algorithms/log-body-blocks.md](algorithms/log-body-blocks.md)), derived rows
   (`writeClaudeDerived`, extraction in the thread again). A failure or a killed worker rolls all of it
   back, so the previous version stays complete.

An OTEL chunk stays one `jsonb` value in `logs_otel`; one of more than about 4 MB is sent in parts.

**Lease.** `UploadLease` checks four times per `UPLOAD_QUEUE_LEASE_TIMEOUT_MS` and sets `updated_at`
when the ingest moved (lines, blocks, batches of rows, progress reports of the thread) or waits: for
the extraction thread, or for the locks that the ingest of another session of the tree holds. The
`UPDATE` also compares `attempts`, so a worker never extends a row that was reclaimed. An ingest that did
not move for a whole timeout, or whose row is gone, loses the lease: `IngestProgress.stop` ends its
job in the extraction thread and its next step, the transaction rolls back, and the worker leaves the
row alone. The reclaim then counts the attempt.

### Memory of large transcripts

`node scripts/load-test/large-transcript.js check --image <image>` measures it on the smallest supported
host: the app in 448 MB (one worker), PostgreSQL in 512 MB, no swap. Per size it uploads, ingests, waits
for the background jobs, compares the content hash block by block, forces a recompute, opens the Logs
tab, exports and imports. An OOM kill, a restart, a lost worker or an HTTP error fails it. Measured on
2026-12-24, peak without page cache:

| Transcript | Lines / blocks | Ingest | App peak | DB peak | DB without shared buffers |
|---|---|---|---|---|---|
| 50 MB | 3,977 / 12 | 2.9 s | 331 MB | 153 MB | 73 MB |
| 350 MB | 31,082 / 82 | 20 s | 331 MB | 232 MB | 89 MB |
| 600 MB | 53,640 / 142 | 36 s | 363 MB | 230 MB | 87 MB |

The DB peak above 50 MB is mostly PostgreSQL's fixed shared buffers filling up.

The same tool's `timing` command compares the ingest time of two images.

**Tree-sitter and V8.** `server/src/logs/okf/server-wasm-runtime.ts` turns V8's WASM tier-up off before
`Parser.init`. The optimising recompile of the PowerShell grammar took the process to about 387 MB (about
70 MB without it), which killed the worker in a 448 MB container on the first PowerShell call, at any
transcript size. The price is slower parsing: 3,000 PowerShell parses take 183 ms instead of 130 ms.

## Malformed lines

Concurrent hook appends to one session `.jsonl` can tear a few lines on filesystems where
cross-process `O_APPEND` is not atomic (for example WSL with the repository on a Windows drive).
The worker therefore uses `NdjsonTolerance`: up to `MAX_DROPPED_LINE_RATIO` (10%) of the
non-blank lines may be malformed. Those lines are dropped and logged as one `warn` line with the
first few line numbers, and the rest of the session is ingested. Above that ratio the body is
treated as garbage and the row fails with the strict parser's error. Null characters are stripped
from decoded values after parsing, because JSONB cannot store U+0000.

Session export/import parsing (`server/src/logs/export-import-zip.ts`) stays strict — see
[session-export-import.md](session-export-import.md).

## Worker statistics

A successfully processed row is deleted, and each cluster worker has its own memory, so neither the
queue table nor in-process counters can report throughput. Every processing attempt — success and
failure — therefore writes one `upload_queue_measurements` row (`recordMeasurement()`), with the
active duration and the queue latency (`finished_at − received_at`). Recording a measurement never
delays or fails an upload.

`GET /api/v1/admin/upload-queue/stats` (`UploadQueueStatsService.getStats()`) returns:

- the backlog per status (files and bytes, every status zero-filled in a fixed order) and the number
  of rows `processing` now;
- worker utilisation, files/s and bytes/s, and success/failure counts over a rolling
  `UPLOAD_QUEUE_STATS_WINDOW_MS` window (default 15 min);
- a 7-day average speed (the retention window);
- latency avg / p95 / min / max and a drain ETA.

A measurement's `outcome` is `success`, `failure`, `skipped` (hash skip), `superseded`
(coalesced away, or older than the stored body) — see the next section — or `upload-full` (an
append row whose delta did not fit the stored log, see "Append rows"). Only `success` rows feed
throughput; failures count toward utilisation; `skipped`, `superseded` and `upload-full` rows feed
neither. Measurements older than
`UPLOAD_QUEUE_MEASUREMENT_RETENTION_MS` (default 7 days) are pruned at most once per
`UPLOAD_QUEUE_MEASUREMENT_PRUNE_INTERVAL_MS` (default 5 min) per process. All three values are
read from `process.env` on every call, so e2e overrides apply after bootstrap. The Upload Queue tab
polls the stats while it is open.

## Skip, ordering, coalescing and integrity

Whole-file uploads (`claude`, `claude-subagent`, `tool-calls`) are re-sent whenever the file grew,
so the queue sees many copies of one file. These rules (impl-plan
`docs/tasks/todo/2026-11-23-session-logs-streaming`, DD-16 to DD-25) keep that cheap and correct.
`artisyn` and `claude-otel` are never coalesced or hash-skipped.

**Coalescing (DD-16).** When the claim picks a row of a coalesced type (`COALESCED_LOG_TYPES` in
`upload-queue.service.ts`), it claims instead the newest eligible `pending` row of the same
`(user_id, session_id, log_type)` — in one transaction, both `FOR UPDATE SKIP LOCKED`; the first
pick stays `pending`, untouched. After that newest row completes (processed, skipped or
superseded), `deleteSupersededRows()` deletes the older `pending` rows of the key, unlinks their
files and records one `superseded` measurement per row. If the newest row fails, the older rows
are processed normally.

**Content integrity (DD-24).** A new hook sends `contentSha256` (64 lowercase hex, anything else
is ignored) on a single upload or chunk 0; it is stored in `upload_queue.content_sha256`. The worker
computes the sha256 of the staged body first: on a mismatch the row fails at once (no retry) with
`error_kind = 'server'` and `error_message = 'content-hash-mismatch'`. A typical cause is a power
loss right after the upload was acknowledged: the staged file never reached the disk and is empty
after the reboot.

**Healing failed rows.** Whenever a row of a file `(user_id, session_id, log_type)` completes
(processed, skipped or superseded), `deleteHealedFailedRows()` deletes that file's OLDER `failed`
rows and unlinks their staged files — the stored log has moved past them (for refused and
`upload-full` rows only a whole-file upload counts, see "Refused uploads"). Without it a failed row
stayed forever, every upload answer repeated its warning and the hook's `broken-upload-file`
recommendation never cleared. The usual healing upload is the hook's whole-file re-send after
`failedUploads`; for an old hook, its next upload of the same file. `rejected_foreign_session` rows
are not touched.

**Hash skip (DD-20).** Before parsing, `LogsService.checkUnchanged()` takes the owner and tree
locks, upserts the `sessions` row and compares the stored `logs` row with the upload using the
pure `decideIngestSkip` ([algorithms/ingest-hash-skip.md](algorithms/ingest-hash-skip.md)): same
`body_sha256`, same `INGEST_VERSION`, same user and — for transcripts — the same tree edit
revision (`stats_edit_sha256` vs the nearest `artisyn` `edit_records_sha256`). Then the row is
deleted without parsing, with a `skipped` measurement.

**Ordering guard (DD-19).** `upsert` writes the body only when the upload is not older than the
stored one (`body_received_at` = `upload_queue.received_at`, chunk-0 time). A transcript or
`tool-calls` upload that loses writes nothing and completes as `superseded`; an `artisyn` one
keeps the stored body and hook status but still runs the idempotent repo-link, harness / OKF,
code-inventory and OTEL-status steps.

**Failure feedback (DD-25).** With `uploadFeedback=1`, the upload answer carries `failedUploads`:
`takeFailedUploadsForFeedback()` returns up to `FAILED_UPLOADS_MAX` (20) of the caller's `failed`
rows with `error_kind = 'server'` not reported yet, as `{sessionId, type}`, and flags them
`failure_delivered` in the same `UPDATE … RETURNING`, so each is reported once. The hook re-sends
those files. The `warnings` list is unchanged. An `upload-full` request can be held back, see
"Refused uploads".

**Re-extract on edit-record change (DD-22).** Transcript stats depend on the tree's `artisyn`
edit records. When an `artisyn` upload changes them (`edit_records_sha256`), `upsert` queues the
tree root in `session_reextract_queue` and nudges `SessionReextractService`
(`session-reextract.service.ts`) after the commit. The drain (first pass on module init, then every
`SESSION_REEXTRACT_INTERVAL_MS`, default 15000; governed, one tree per unit) takes the tree's
ingest lock before locking the queue row (ingest upserts that row under the tree lock, so the
reverse order could deadlock), re-runs `writeClaudeDerived` for each `claude` / `claude-subagent`
row of the tree one body at a time, sets its `stats_edit_sha256`, registers the unpriced models and
recomputes the costs of these sessions together, marks the tree stale for the Tools/MCP rebuild and deletes the queue row. Edit
records, edit revision, repo roots, tree URLs and OKF options are loaded once per nearest `artisyn`
ancestor (`loadTreeDerivedInputs`, `tree-derived-inputs.ts`); scopes and thresholds are resolved per
transcript, because they depend on the user of the log and on the session's own repo links. A queued row older than 30 s makes the parts manifest
report `derivedLagging`.

`upsert` queues the tree the same way when the first transcript of a sub-agent is stored after its own
sub-agents (for example its upload was retried). They were extracted without a chain to the root, so
without the repo root, and their files counted as outside the repository.

## Append rows

Hook `3.3.0`+ sends only the new complete lines of a `claude` / `claude-subagent` transcript to
`POST /api/v2/logs/append` (`postLogsAppend` in `logs-v2.controller.ts`; contract and fallbacks in
[hook-api-versioning.md](hook-api-versioning.md) § "`POST /api/v2/logs/append`"). Task
`docs/tasks/todo/2026-11-24-traffic-optimization` (DD-1 to DD-9).

- **Staging.** The route shares the non-chunked branch of `postLogs` (`stageSingleUpload`:
  foreign / deleted session answers, then `saveRawUpload(rawBody, meta, contentSha256,
  startLine)`), so the row is a normal single `pending` row plus `upload_queue.start_line` — the
  0-based record index the delta starts at. `start_line IS NULL` marks a full upload; every
  pre-append row and old hook stays NULL. `contentSha256` covers the delta.
- **Claim rule.** An append row is claimed only when no older row of the same
  `(user_id, session_id, log_type)` is still `pending` or `processing` (`NOT EXISTS` on
  `(received_at, id)`, served by `idx_upload_queue_session_id_received_at`), so the deltas of one
  key are applied in order, one at a time. Full rows ignore append rows: for the queue F1, A1, F2
  the coalescing jump claims F2, and A1, processed later, is discarded as stale.
- **No coalescing, no superseding.** The coalescing jump runs only when the first pick is a full
  row, and lands only on a full row (`AND start_line IS NULL`). `deleteSupersededRows` deletes only
  full rows (`AND start_line IS NULL`), so an append row is never dropped unprocessed and never
  gets a `superseded` measurement that way.
- **Worker branch.** The staged-file read, the `content_sha256` check and the tombstone pre-check
  run as for a full row; `checkUnchanged` (hash skip) is skipped. The body is parsed by
  `spoolUpload` and passed to `upsert` with `{ bodySha256: null, receivedAt,
  appendStartLine: start_line }`. Inside the ingest transaction `decideIngestAppend`
  ([algorithms/ingest-append.md](algorithms/ingest-append.md)) compares the row with the stored
  `logs` row (`body_received_at`, `LogBodyReader.lineCount`):
  - `append` — the stored body ends exactly at `start_line`: `upsert` writes the last stored
    block again with the delta after it, plus new blocks, and the
    rest of the ingest (derived rows, `markTreeStale`) runs on the full body, read from the blocks
    into a temporary file. `body_sha256` is
    written NULL, so the next full upload of the file is processed, not hash-skipped; the
    block writer advances `body_rev`.
  - `stale` — the row is older than the stored body: `superseded`, completed with a `superseded`
    measurement, nothing written.
  - `upload-full` — no stored log, a NULL record count or a different one: the transaction rolls
    back and the worker calls `failUploadFull`.
- **`upload-full` lifecycle.** `failUploadFull` unlinks the staged delta and sets the row
  `status = 'failed'`, `error_kind = 'server'`, `error_message = 'upload-full'`
  (`UPLOAD_FULL_REASON` in `upload-queue.service.ts`), `failure_delivered = false` — no retry. Then:
  - `getPendingWarnings` skips it (`error_message IS DISTINCT FROM 'upload-full'`), so the hook
    gets no `warnings` entry and no `broken-upload-file` recommendation;
  - `takeFailedUploadsForFeedback` returns it once as a `failedUploads` entry (only to callers that
    send `uploadFeedback=1`, which every `3.3.0` hook does) and **deletes** it in the same call; the
    hook then re-sends the whole file;
  - the admin `reprocess-failed` skips it (its delta no longer fits); `clear failed` still deletes
    it.
- **Measurement.** `failUploadFull` records one measurement with outcome `upload-full`
  (`UploadQueueMeasurementOutcome`). Like `skipped` and `superseded` it feeds neither throughput
  nor the failure count of the admin statistics.

## Upload priority

On `Stop`, `send-logs-hook.js` uploads files in this order:

1. the current session's `claude` and `claude-subagent` transcripts (`priorityEntries`), so the
   server knows the turn that just ended — the post-turn analysis depends on it (see
   [turn-end-cost-advisor.md](turn-end-cost-advisor.md));
2. everything else (`remainder`), with `claude-otel` chunks kept in their lexicographic write order;
3. the current session's own `artisyn` file last, so the hook-status event it carries can report
   this run's upload failures.

## Hook-side skip of unchanged files

The `.claude-logs.sent` manifest in the telemetry directory maps each file key
(`<namespace>/<file>`) to the size at its last successful upload. A file whose size equals the
recorded size is skipped; only the current session's `artisyn` file is never skipped.

- Only the full `Stop` scan reads and writes the manifest. The detached prompt-submit upload
  (`prompt-upload-hook.js`) never touches it.
- The manifest is rewritten on a bounded schedule — every `MANIFEST_FLUSH_EVERY` (25) new entries
  or `MANIFEST_FLUSH_INTERVAL_MS` (1s) — so a killed run keeps credit for what it already shipped.
- Entries whose file no longer exists are pruned, per namespace that resolved in this run.
- Uploaded `claude-otel` chunks are deleted rather than fingerprinted (see
  [otel-receiver.md](otel-receiver.md)).

For `claude` / `claude-subagent` files that did change, hook `3.3.0`+ usually sends only the new
lines ("Append rows" above).

More on the manifest and namespaces: [hook-system-overview.md](hook-system-overview.md).

## Background rebuilds under load

Ingest and every background rebuild share one per-worker pacer, `RebuildGovernor`
(`server/src/common/load-governor/rebuild-governor.ts`, global `LoadGovernorModule`). A drain
calls `admit()` before each unit of work and `reportIdle()` when it found nothing to do. Work is
never dropped: a paused caller simply has not run yet. The pacing rules are the pure
`decideRebuildPace` (algorithm doc
[rebuild-load-governor.md](algorithms/rebuild-load-governor.md)); the load is the system CPU busy %
from `CpuLoadSampler` (the max with the cgroup v2 quota share inside a limited container), averaged
over the last 3 samples.

- Below `REBUILD_SLOWDOWN_CPU_PERCENT` (default 60) `admit()` resolves at once, so an idle
  instance ingests and rebuilds right after an upload.
- Between that and `REBUILD_PAUSE_CPU_PERCENT` (default 99) it waits, up to
  `REBUILD_MAX_DELAY_MS` (default 10000) just below the pause threshold.
- At the pause threshold and above it pauses, re-checking after every load sample
  (`REBUILD_LOAD_SAMPLE_MS`, default 2000), until `REBUILD_HARD_CAP_MS` (default 300000) has
  passed. After that work runs anyway (drain mode) until a drain reports idle, so deferred work
  always converges.

Drains it covers and their unit of work:

| Drain | Unit of work (admit before it) |
|---|---|
| Upload-queue tick (`UploadQueueSchedulerService`) | each row claim; `reportIdle()` when nothing is pending. The wait counts against `UPLOAD_QUEUE_TICK_BUDGET_MS` |
| `ToolUsageRebuildService` | each claimed batch of stale trees |
| `OtelProjectionService` | the chunk claim, each reclassification-queue claim, the idle-root finalising, each deleted-root cleanup |
| `SessionCostRecomputeService` | each stale-cost batch claim (not under `SESSION_COST_RECOMPUTE_INLINE=true`, where a pricing write awaits the drain) |
| `ShellFiguresBackfillService` | each pass (one claimed batch) |
| `WorkflowsBackfillService` | each `session_stats` row |
| `LogBodyGzService` | each block of `log_blocks` without its gzip part |
| `LogBlocksMigrationService` | each old body still in `logs.body` |
| `SessionReextractService` | each queued tree in `session_reextract_queue` |

Admission always happens before a claim, never between a claim and its work, so a paused drain
never holds rows it has already stamped as done.

`LogBodyGzService` (`server/src/logs/log-body-gz.service.ts`) fills the gzip part (`gz`,
`gz_crc32`, `gz_text_bytes`) of the blocks that lack one, for every log type; the parts of a body
join into one gzip stream ([algorithms/log-body-blocks.md](algorithms/log-body-blocks.md)). It runs a first pass on module init, then every `LOG_BODY_GZ_INTERVAL_MS` (default 15000),
and `LogsService.upsert` / `importSession` nudge it after their commit. Per block, in one
transaction: lock one block of the `idx_log_blocks_gz_pending` predicate (newest log first,
`FOR UPDATE SKIP LOCKED`), compress its text and store the part, so one block is in memory at a
time. A block that fails is skipped for the rest of the pass. A body still in `logs.body` gets its
parts after it has moved to blocks; the drain never writes `body_gz` or `body_rev`.

`LogBlocksMigrationService` (`server/src/logs/log-blocks-migration.service.ts`) moves the bodies of
earlier versions from `logs.body` to `log_blocks`, newest `body_rev` first. It runs on module init
and every `LOG_BLOCKS_MIGRATION_INTERVAL_MS` (default 300000); a pass goes on until no old body is
left, and later ticks only look at the empty partial index `idx_logs_body_blocks_pending`.

- One worker of the cluster runs it: a session-level advisory lock on a connection of its own, freed
  when that worker dies. The queue is in `logs`, so the job continues after a restart.
- One transaction per body: the tree's ingest lock, the `logs` row, a copy in a temporary file, then
  `LogBodyWriter.write` with `keepRevision`. `body`, `body_gz` and `body_gz_rev` are cleared;
  `body_rev`, `body_sha256` and `updated_at` stay, so ETags, the skip of unchanged uploads and the
  secret-scan progress do too. An old body that is not a JSON array stays, with block count 0.
- `VACUUM logs` runs after every 200 bodies or 256 MB of text and at the end, so the freed space is
  used again. A failed `VACUUM` is only logged. It frees nothing newer than the oldest open snapshot.
- A body that fails is skipped until the next pass. The failed count, the last error and the finish
  time are in `server_settings` under `log_blocks_migration` (`LogBlocksMigrationStatus`), and
  `GET /api/v1/admin/system` returns them with the counts as `logBlocksMigration`.

**How the drains read bodies.** `SessionReextractService`, `ToolUsageRebuildService`,
`WorkflowsBackfillService` and `ShellFiguresBackfillService` read through `LogBodyReader`: the
transcript of one tree node at a time goes block by block into a temporary line file, and the
extractors run over that file in the extraction thread (`transcript-extraction.ts`).

## Rejected alternatives

- A resident per-project upload agent replacing the inline `Stop` upload is not used. The inline
  `Stop` upload plus the detached prompt-submit upload cover the freshness need without a
  long-lived process per project.
