---
type: "Research Notes"
title: "Research findings 1: bounded-memory ingest"
description: "Archive of the codebase research made while planning 2026-12-23-large-transcript-ingest."
---

Context for `2026-12-23-large-transcript-ingest`. No repo files were changed. The `ce` index is empty (`ce status`: 0 projects, 1 node), and I did not rescan because that writes to `.codeexplorer/`. All structural findings below come from grep and reading code. Run `timeout 180 ce scan --clear` before relying on `ce`.

Paths are relative to the repository root. `L/` = `server/src/logs/`. Items marked **[inferred]** are my conclusions from the code, not tested.

## Requirements summary
- Every array-shaped `logs.body` moves from one `jsonb` value to ordered blocks of about 4 MB. Blocks hold whole lines, have content-determined boundaries and a checksum, and only changed blocks are written.
- Ingest, append, every background job, export/import and every read route work block by block, so memory does not depend on body size. Derived values stay equal, so `INGEST_VERSION` is not bumped.
- Extraction runs off the event loop and the lease is renewed while an ingest progresses.
- A resumable, governed background job in server code moves old bodies. Moved and unmoved bodies both work meanwhile.
- Existing read routes keep their contract. New optional fields/params list blocks and read one block. The Logs tab always loads the whole log, with progress.
- New setting `LOGS_MAX_LINE_MB` (default 16) fails an upload at once. Failure text names session, size and reason, never "broken file".
- Node/TypeScript only, no hook change, one release. The old column stays, empty after the migration.
- `requirements.md` has no open questions. `open_questions_ru.md` items 13–28 are all marked "Решено"; every "Ответ" is blank, i.e. no objection recorded.
- To measure while planning: memory and time for a 2,500 MB body on the AC-1 host.

## Wireframes (`docs/tasks/done/2026-12-23-large-transcript-ingest/wireframes/`)
- **`logs-tab-large-transcript.svg`**
  - Bar text: "Loading the log: 212 of 350 MB" / "Block 53 of 88. Prompts appear as they load."
  - Turns render progressively, "Loading more…" at the end; the bar disappears when done. Ordinary transcripts look as today.
  - 350/4 = 87.5, so 88 blocks. The UI therefore needs total bytes, block count and per-block sizes.
- **`admin-upload-queue.svg`**
  - Only the failure reason is new: "Transcript of 350 MB could not be processed: worker stopped 5 times. The file is kept. Retry it after an upgrade."
  - Retry goes through the existing "Reprocess failed". The "Clear broken files" button is unchanged. A malformed file keeps "Malformed NDJSON: …".
- **`upload-queue-entry-details.svg`**
  - New rows: Uploaded by (email), Attempts "5 of 5", Staged file "kept until a retry succeeds or an admin clears it".
  - Error: "Session 3f1c0a52: transcript of 350 MB could not be processed (worker stopped 5 times). The file is kept, an admin can retry it."
- **Not drawn:** FR-10 migration progress for the admin.

## Knowledgebase
All in `docs/knowledgebase/`.
- **`upload-queue.md`**: house pattern for background jobs (SKIP LOCKED, lease, transient retry). One staged-file reader and one deleter. Tree-lock order. Rules for quarantine, healing, coalescing and append.
- **`db-tables.md`** (~199–258): `logs` rules, `logs_body_guard` trigger, `body_rev`, `body_gz`. Never `SELECT` whole `logs` rows.
- **`db-schema-code.md`**, **`.claude/rules/server.md`**
  - Hand-written SQL in `server/drizzle/migrations/` (last is `0117`) plus `meta/_journal.json`, then `npm run migrations:lock`. `COMMENT ON` everything, then `npm run db:state`. Never `drizzle-kit generate`, never edit a committed migration.
  - Startup schema steps go inside `initializeDatabase()`.
- **`session-log-view.md`** (134–215): parts API contract, client part loading, `AllSessionPartsGate`.
- **`session-part-cache.md`**: disk cache of `body_gz` per `<logId>/<bodyRev>.json.gz`. A new scanner over `UPLOAD_QUEUE_DIR` must skip `part-cache/`.
- **`public-api.md`**: the manifest and part routes are `@PatReadable`. New fields/params need JSDoc and an example, are additive only, then `npm run build:openapi`.
- **`vscode-extension-api-contract.md`**, **`hook-api-versioning.md`**: compatibility rules (AC-11). `warnings` and `failedUploads` semantics.
- **`secret-audit.md`**, **`tool-monitoring.md`**, **`okf-usage.md`**, **`session-export-import.md`**: the other body readers.
- **`technical-design-principles.md`**: upgrade forward, bounded and idempotent.
- **`twins-and-cross-cutting-rules.md`** (~141–160)
  - New env var: a commented line in `release-template/.env.example`, no compose `environment:` entry.
  - List/analytics reads never read `logs.body`.
- **`server-conventions.md`**, **`server-endpoint-map.md`**, **`ui-principles.md`**: read before coding.
- **Algorithm docs to extend** (`algorithms/`, rows in `docs/algorithm-examples/<name>.json`): `ndjson-tolerance`, `ingest-append`, `ingest-hash-skip`, `upload-error-classify` (rules 8–10), `secure-config-gate`, `okf-access-extraction`, `session-logs-delta`, `transcript-binary-stub`, `rebuild-load-governor`, `worker-count`. Block splitting has no doc; a new algorithm test needs a new doc plus rows.
- **`test/scenarios.md`**: stand, own-stand and helpers.

## Existing patterns

**PoC to port** (`docs/pocs/2026-12-23-1841-large-transcript-ingest/`)
- `lines.js`: `readLines`, `SpoolWriter`, `DiskLines` (iteration, `forEach`, `length`, `at`, `filter`, `only(kinds)`; synchronous re-read per pass).
- `slim.js`: `lightRecord`, `kindOf`, `slimTurnRecord`, `slimHarnessRecord`, `slimToolUseResult`, `resolveIsNew`, `own` (breaks V8 sliced strings).
- `build.js` `PATCHES`: exact patch points in `turn-walk.ts`, `session-list-flags.ts`, `background-mcp.ts`, `workflow-extractor.ts`, `claude-extractor.ts`, `okf/okf-access-extractor.ts`.
- `bench.js` `blocks()`: single-pass block writer with checksum compare.
- `check-golden.js`: equality over nine golden sessions.
- Peaks with a 448 MB container / 256 MB heap: 187 MB (350 MB file), 221 MB (600 MB file, in a worker thread).
- Not covered: gzip/zstd staging, compressed copy, secret scan, tool-usage rebuild. One 101 MB line peaked at 1,411 MB.

**Ingest**
- `L/upload-queue-scheduler.service.ts`
  - `processRow` order: read, SHA-256, `content_sha256` check, tombstone, `checkUnchanged`, parse, `upsert`, `completeRow`.
  - `reclaimExpiredLeases` judges by `updated_at`, which is set at claim. **`processRow` never renews it.**
- `L/upload-queue.service.ts`: `openStagedBody` (already streams and inflates), `readStagedBody` (whole), `unlinkStagedBody`, `getPendingWarnings`, `takeFailedUploadsForFeedback`.
- `L/logs.service.ts`
  - `lockAndUpsertSession` (owner lock, then tree lock), `checkUnchanged`.
  - `upsert`: step 1a append, step 2 insert with the `body_received_at` ordering guard, steps 5a–5f artisyn.
  - `writeImportedLog`: keep-longer import by line count.
- `L/claude-derived-writer.ts` `writeClaudeDerived`: the one derived-row writer for upload, import and re-extract. Give it an array-like and all three follow.
- `L/ndjson-parser.ts` `parseNdjsonLinesTolerant`: the 10% malformed ratio is known only at the end of the file.

**Background drains to copy**
- `L/log-body-gz.service.ts`: init tick, interval, `notify()`, `governor.admit()`, one row per transaction, `failedIds` skip. Closest template for the migration job.
- `L/session-reextract.service.ts`: tree lock before the queue row, one body at a time.
- `L/workflows-backfill.service.ts`, `L/okf/shell-figures-backfill.service.ts`.
- `server/src/common/load-governor/rebuild-governor.ts`.

**Reading**
- `L/streaming/response-stream.ts` (`writeChunk`, `abortStream`), `L/streaming/log-stream-limiter.ts`.
- `L/session-logs-stream.service.ts`: `runLimited`, `writeLegacyLogs`.
- `L/session-log-parts.service.ts`: `buildManifest`, `streamPart`, `partRev`, `partETag`.
- `L/session-tree-logs-meta.ts` `readTreeLogsMeta`; DTO `L/dto/session-log-parts.dto.ts`.
- `L/harness-viewer-projection.ts`: `stripArtisynLine` works per line, so per block; `stripArtisynBodyText` parses the whole text.

**Client** (`client/src/viewer/`)
- `api.ts` ~1980–2065: `fetchSessionLogParts`, `fetchSessionLogPart`.
- `pages/repository/session-parts/`: `useSessionLogParts.ts` (`rootReady` holds `logsData` back until the root parts are complete), `assemble-session-logs.ts`, `AllSessionPartsGate.tsx` (existing progress bar).
- `pages/repository/session-log/SessionLogView.tsx`: spinner while loading.
- `pages/repository/session-export-runner.ts`: another part consumer.
- `pages/admin/tabs/`: `UploadQueueEntryRow.tsx`, `UploadQueueEntryDetailModal.tsx`; type in `client/src/models/admin.ts`.
- `server/src/admin/upload-queue-admin.service.ts` `listQueue` returns `userId` but no email or attempts.

**Other settings**
- `server/src/common/secure-config.ts` `resolveLimit`: where `LOGS_MAX_BODY_MB` lives (default 2500, public 128); natural home for `LOGS_MAX_LINE_MB`. The comment in `logs-body-limit.ts` says public is 64, which is stale.
- `L/upload-error.ts`: `classifyUploadError`, `formatFailedUploadWarning`.

**All `logs.body` readers found (FR-7 checklist)**
- *Whole body in Node*
  - `logs.service.ts` step 1a; `log-body-gz.service.ts`; `session-log-parts.service.ts` (`streamPart` fallback, `sendStrippedPart`); `session-logs-stream.service.ts` `readBodyText` (also called from `repositories.controller.ts` ~2731 for workflows)
  - `session-logs-delta.service.ts` (`readSliceText`, `readWorkflows`); `session-reextract.service.ts`; `workflows-backfill.service.ts`; `okf/shell-figures-backfill.service.ts`
  - `session-file-stats-writer.ts` `rewriteSessionTreeFileStats` (whole tree at once); `tool-monitoring/tool-usage-writer.ts` `rewriteTreeToolUsage` (whole tree); `okf/okf-facts.service.ts` `loadOkfNodeTranscripts` (whole tree)
  - `repositories.service.ts` ~1590, 1657, 1761, 1919, 2028 (1590, 1657 and 1919 load a repository's sessions in one query)
  - `repository-export-import.service.ts` ~836 (25 sessions at once); `server/src/secrets/secret-scan.service.ts` (~401, 428)
- *SQL over the body*
  - `change-surface/changed-paths.sql.ts` ~168 (on every transcript ingest); `repo-backfill.service.ts` ~152 (startup)
  - `repositories.controller.ts` ~969 and 1453 (`@>` hook_service, session list), ~3431–3568 (raw-session fallback CTEs), ~4435
  - `server/src/database/backfill-session-list-flags.ts` (runs in `initializeDatabase`); `session-logs-delta.service.ts` `readSliceMeta` (length and md5 fingerprints)
  - `jsonb_array_length` in `logs.service.ts` ~578, 1398
- *Size sums*: `server/src/admin/admin.service.ts` ~659, `server/src/sessions/sessions.service.ts` ~746, export `sumLogBytes` ~1136 (`octet_length(body::text)`).
- *Deletes*: `repository-removal.service.ts` ~195, `sessions.service.ts` ~398. Account deletion relies on the `logs.user_id` cascade.

**Tests to extend**
- Scenarios: `tests/scenarios/ingest/s-ingest-02.spec.ts` (skip, append, gzip drain, legacy rows), `s-ingest-03.spec.ts` (limits; step 11 quarantine asserts the exact message and `error_kind`; ~125 and ~433 match "Hook uploaded broken file"), `view/s-sess-03.spec.ts` (steps 12–21 parts and cache), `view/golden-load.spec.ts` (AC-3), `repos/s-repo-11.spec.ts` (import), `hook/s-compat-01.spec.ts`.
- `helpers/ingest.ts` `storedBody` reads `l.body` directly. Some specs also run `UPDATE logs SET body = …` to fake legacy rows; that keeps working only while unmoved bodies are supported.
- `helpers/own-stand.ts` `startOwnStand(mode, env)` can restart a stand (lease timeout, restart mid-migration).
- Contracts in `server/test/contract/registry/`: `f09-admin-upload-queue.ts`, `f15-ingest.ts`, `f17-sessions.ts`, `f23-export-import.ts`. Fixture `world-v1.sql.ts` writes `logs.body` directly.

## Open gaps
1. **The body trigger works against the migration.** `logs_body_guard` fires on any `UPDATE OF body`: it assigns a new `body_rev` and clears `body_sha256` when neither the hash nor `body_received_at` changes. Clearing `body` in FR-10 would therefore change ETags, invalidate the gzip copy and part cache, trigger secret re-scans and lose the unchanged-upload skip **[inferred]**. Conversely, a write that touches only blocks will not bump `body_rev`.
2. **"Empty" needs a definition.** `logs.body` is `NOT NULL`; `body IS NULL` means "no part" (404/422) in `readTreeLogsMeta`; the `idx_logs_body_gz_pending` predicate requires `body IS NOT NULL`.
3. **Checksum form.** `jsonb` reorders keys, so a stored block read back and re-serialised differs from the uploaded text. A checksum over `JSON.stringify` (as in the PoC) would not match between the append and full-upload paths **[inferred]**. Needs a canonical form for checksum and size.
4. **Byte form of answers.** Today's answer is `body::text` of one array. Joining blocks must reproduce it, including the `, ` separator if byte identity is wanted. Delta fingerprints are `md5((body -> n)::text)`, so they can stay per line.
5. **Compressed copy.** `body_gz` is one `bytea`, served with `Content-Length` and passed whole to `PartCacheService.store(…, gz: Buffer)`. Per-block copies conflict with "one gzip stream, not several joined". No code combines deflate blocks into one stream.
6. **Worker threads have no precedent in server source.** Production and the scenario stand are a single `ncc` bundle (`node index.js`), dev is `nest build`. Undecided: thread entry file, its DB connection, loading the tree-sitter WASM parsers there, and who holds the transaction and advisory locks.
7. **Transaction shape.** The malformed-line ratio, `content_sha256`, the hash skip and the line limit must all be settled before commit. Undecided: spool the whole body before opening the transaction, or write blocks inside it. The tree lock is held for the whole ingest.
8. **Hash input.** Today's SHA-256 is over the UTF-8-decoded text. Hashing raw bytes gives another value for invalid UTF-8.
9. **Error kind.** `'file'` produces "Hook uploaded broken file"; `'server'` makes `takeFailedUploadsForFeedback` ask for a re-send. Neither fits FR-14 as is, so quarantine and line-limit rows need their own branch. Old rows are recognised by `quarantined: lease lost`. The warning currently receives only the file name, message and kind, not session or size.
10. **Import limit blocks AC-5.** `IMPORT_MAX_ENTRY_BYTES` defaults to 400 MiB (`L/import-limits.ts`) because an entry is read into one string, so a 600 MB session cannot be imported today. `scanZipLimits` enforces it too.
11. **`LOGS_MAX_BODY_MB` is not a total cap for chunked uploads.** It applies per staged file, so a chunked body can exceed 2,500 MB. FR-3 assumes it is the maximum.
12. **Accumulating consumers beyond the PoC patches.** `scanTranscriptLines` collects all fields before detecting. `buildTreeToolUsage` takes all nodes' entries. `rebuildOkfAccessForNodes` takes loaded bodies.
13. **Spool files.** No pattern for temporary ingest files in the staging directory or their cleanup after a crash. Nearest: the partial-upload TTL sweep and the part-cache sweep.
14. **Migration progress.** No existing admin surface shows a background job's progress. Candidates: `GET /api/v1/admin/system` (as `partCache` / `PartCacheCard.tsx`) or the Upload Queue tab. No `VACUUM` or autovacuum tuning exists in server code or migrations for "freed space is reused".
15. **Block API shape.** Manifest fields versus a new route or query parameter, the block's ETag and revision, and what happens when the revision changes mid-load. Decide whether PATs may use it.
16. **Progressive render.** Which Logs-tab consumers may see a partial root transcript, and the cost of re-parsing after each block.
17. **Memory tests.** The scenario stand is a plain Node process with no memory limit and pins `LOGS_MAX_BODY_MB=2`. No harness exists for a 448 MB container or for recording app and db peak memory (AC-1, 2, 4, 5). Only the PoC's `docker run --memory` commands and the manual `big-prod-e2e-test` skill come close. This must fit the three allowed test kinds.
18. **`claude-otel` rows.** Their `logs.body` is a one-element summary array, so FR-1 covers it. Raw chunks in `logs_otel.body` are a separate table that the requirements do not mention.
