---
type: "Plan"
title: "Implementation plan — OTEL Telemetry Loss and Incomplete-Telemetry Explanation"
description: "Hook WAF-aware realtime and chunk upload, server record of failed OTEL chunks, per-session OTEL coverage route and the coverage-aware cost hint."
---

# Implementation plan — 2026-12-10-otel-loss-waf-heal

## TL;DR

- **Gzip by default on every hook send to a non-loopback server** (owner decision). This covers realtime batches, append deltas and single uploads, of any size.
  - It removes the `RT_GZIP_MIN_BYTES` (8 KB) and `APPEND_GZIP_MIN_BYTES` (16 KB) gates and the single upload's "only if smaller" check.
  - Those gates existed only to save CPU. Every server version already accepts gzip on these routes, so the change is protocol-compatible.
  - Plain becomes the fallback only. Loopback stays plain.
  - Rejected: encrypting the body with the API key. That would be a new protocol older servers cannot read, and gzip already makes the body opaque to the WAF that was probed.
- **zstd before gzip, negotiated** (owner decision; PoC `docs/pocs/2026-12-10-1654-zstd-vs-brotli/`). zstd-3 was chosen over brotli: the same size, and 2–9× faster to compress. A WAF that decodes gzip is also less likely to decode zstd.
  - The server accepts `Content-Encoding: zstd` on its ingest routes, with the same bounds as gzip, and advertises it with the response header `X-LogHub-Accept-Encoding`.
  - The hook sends zstd only to a server that advertised it, and only on a Node that has zstd.
  - The encoding ladder is zstd → gzip → plain.
  - Rejected: sending zstd blindly and relying on the 415. A proxy that strips `Content-Encoding` in front of an older server would turn that into a Log Hub 400 with no step down.
- **Stage compressed, inflate in the worker** (owner decision, FR-11). `POST /api/v2/logs` writes the body to staging as received, with the encoding in the file name (`.raw` / `.raw.gz` / `.raw.zst`, chunk files likewise). The upload-queue worker inflates it through the same bounded stream the request path uses today.
  - Chunked slices are no longer concatenated on the request path. The worker streams them in order, each slice inflated by its own encoding, which is what lets one upload mix slice encodings.
  - The synchronous answers older hooks depend on stay, with no inflating:
    - 413 when the inflated size the body declares is over `LOGS_MAX_BODY_MB` (gzip ISIZE trailer; zstd `Frame_Content_Size`, which the hook's one-shot compress always writes). The hook's budget halving keeps working.
    - 400 when the first bytes do not match the declared encoding. This is the case of a proxy that inflated the body and kept `Content-Encoding`; the 3.7.1 plain resend keeps working.
    - The wire-size limit and the 415 for other encodings.
  - Only a body whose real inflated size or ratio breaks a limit despite its declaration, or whose stream is corrupt past the magic, becomes an async `file` row failure.
  - Rejected: a counting inflate on the request path, which keeps the CPU there that FR-11 moves off.
  - Rejected: writing to disk from the middleware. A header-only encoding middleware (415 for an unsupported encoding, the declared encoding stored on the request, `Content-Encoding` removed) → `express.raw` with nothing to inflate → controller validation → service write, the existing layering.
  - Rejected: `express.raw({ inflate: false })`. body-parser 2.4 answers 415 to every declared encoding in that mode, which would push old hooks into `gzipUnsupported` and plain bodies.
  - No new DB column: the encoding lives in the staged file name.
- **Recovery from an intermediary block = resend once in the next untried encoding of the ladder, in both directions** (plain → gzip when plain was the first one sent). A WAF probe (`research/waf-probe.md`) found a WAF that blocks *plain* bodies by content (SQLi / XSS / JNDI in the first ~8 KB) and passes the same body gzipped. An earlier field case was the reverse.
  - A realtime batch or OTEL chunk counts as blocked only when every step of its ladder was refused by an intermediary answer from its side's status set (realtime 400 / 401 / 403 / 404, upload 400 / 401 / 403 / 415) or by an encoding refusal (415, `Malformed <enc>`), with at least one intermediary answer. Log Hub alone can never cause a block.
  - Rejected: the original one-way "gzip → plain". It would lose every small realtime batch with such text, and would make a blocked chunk retry plain forever.
- **One "Log Hub error" rule in the hook** (non-2xx JSON body with numeric `statusCode`; anything else = intermediary). It has two copies: `upload-logs.js` (replaces today's `isEncodingRejection` heuristics) and a receiver-local one in `otel-receiver.js`, which stays built-ins only. The same algorithm rows run against both copies, following the twin pattern of `upload-job-queue.algo.test.js`.
- **Hook: a new per-repo state file `otel-blocked.json`** in the repo's OTEL dir, next to the chunks, for WAF-blocked chunks.
  - It is modelled on `append-off.json`, keyed by chunk file name and stamped with the hook version and server URL.
  - It lives in the OTEL dir so the receiver's `hasPendingChunks(otelDir)` keeps its signature.
  - A new algorithm doc `hook-otel-blocked-chunks.md` covers the backoff, the per-run bound of 20, the re-spread and the 1 GB / 90-day disk guard.
  - Rejected: marking blocked chunks in `.sent.v2`. A size entry there means "uploaded" and the chunk would be pruned.
- **Server: a new algorithm doc `otel-coverage.md`** (`computeOtelCoverage`, with rows and an `*.algo.spec.ts`) holds the coverage classification.
- **DB: migration `0110`** sets `lock_timeout` and does two things:
  - Adds a new table `otel_failed_chunks`: insert-only, keyed by `upload_queue.id`, no FK to `sessions`, `user_id` FK to `users` with cascade.
  - Adds 10 nullable per-call columns to `session_request_ids`: call time, model, the 5 token fields, the 2 fast-mode token fields and web-search requests — everything `tieredCallCostSql` reads, so coverage cost is the same formula as `costBreakdown`. `model` is information only: like `costBreakdown`, each call is priced at its owning session's `session_stats.model`. There is no backfill; only new uploads fill them.
- **API: a new read route `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel-coverage`**, with the session OTEL route's guard and team scope. The session OTEL route also gets an optional `realtime.unconfirmedCostUsdMicros`. The sessions list and `costBreakdown` are unchanged.
- **The cost-mismatch tolerance moves into `@loghub/pricing`** (`COST_MISMATCH_TOLERANCE_*`, `costMismatch`), and the server re-exports it. The client needs the tolerance for the "missing calls explain the difference" verdict.
  - Rejected: a client twin constant, which already drifted once in text.
  - Rejected: a server-computed verdict, which would make the coverage route recompute the whole `costBreakdown`.
- **Coverage cost** is priced in SQL per transcript call, with the existing per-call tier pricing (`tieredCallCostSql` with its `callTierRatesSql` lateral and `pricingAsOfSql`) at the owning session's `session_stats.model` (joined via `session_request_ids.session_id`, as `session-cost-writer.ts` prices the whole session) and the root's `sessionPriceDateSql`. A pure TypeScript function sorts calls into the disjoint facts. Cost is never stored.
- **External surface:**
  - A new route and an optional response field, both additive.
  - A new table and new nullable columns.
  - zstd accepted on `/api/v2/logs` (+ append, chunked) and `/api/v2/otel-realtime`, plus a new response header advertising it.
  - On `/api/v2/logs`, the synchronous 413 / 400 now come from declared sizes and magic bytes. Only a body that lies about its size, or is corrupt past its magic, fails asynchronously.
  - Compressed staging files on disk. A server rollback is out of scope (owner decision): no drain procedure, no rollback safeguards.
  - New hook state files, a new hook recommendation id, and a changed hook classification of non-JSON 4xx answers.
  - Older hooks and clients keep working, and so do older servers with the new hook. The exception is the async-failure note above; see External surface.

## Reference

Requirements: [requirements.md](requirements.md) (GH-229). Wireframes: `wireframes/cost-mismatch-coverage-hint.svg`, `wireframes/otel-realtime-notice-ended.svg`.

## Architecture decisions

### Hook — the "who answered" rule (FR-1, FR-2)

- `isLogHubError(status, bodyText)` is true when the status is non-2xx and the body parses as JSON with a numeric `statusCode`.
- The probe confirmed that the WAF page (HTML 403) never matches the rule, and that every Log Hub 400 / 401 / 404 does.
- `encodingRetry(sentEncoding, status, bodyText, statusSet) → 'next' | null` is built on it; `statusSet` is the calling side's set (below). `'next'` means: resend in the next untried encoding of the body's ladder.
  - A 415 to zstd or gzip → `'next'`.
  - A Log Hub 400 whose message is exactly `Malformed <sentEncoding> request body` → `'next'`, matched positively, in both hook copies: for gzip it also sets the `gzipUnsupported` latch (today's 3.7.1 plain resend is kept), for zstd it sets `zstdRefusedUntil`.
  - Every other Log Hub 400 (validation: `Unknown uploadId`, `totalChunks mismatch`, `Invalid type|sessionId|uploadId query parameter …`) → `null` to any encoding, and never latches. The three `Invalid …` messages are added to `V2_VALIDATION_MESSAGES` for the existing callers.
  - A status in `statusSet` that is not a Log Hub error, to **any** encoding → `'next'`.
  - Any other Log Hub answer → `null`, so today's handling applies.
- **Encoding ladder per body:**
  - The full ladder is zstd → gzip → plain. zstd is included only when the server is advertised and the Node has zstd; gzip is dropped while `gzipUnsupported` is latched; loopback is plain only.
  - When the first send is plain (latched, or loopback is excluded from this), the order is plain → gzip.
  - Each encoding is tried at most once per attempt. "Refused in both encodings" from here on means "refused in every encoding of the ladder".
  - **zstd refusal memory:** a Log Hub `Malformed zstd request body` 400 or a 415 to zstd, or an intermediary refusal of zstd followed by a success in gzip, sets `zstdRefusedUntil = now + 24 h` for that server URL. While it is set, the advertisement header is ignored. So the hook does not re-learn zstd from the answer that refused it, and behind a WAF that refuses unknown encodings it does not pay a refusal + resend on every upload.
- **Server-encoding cache:** `<telemetryDir>/server-encodings.json`, mapping `{ [serverUrl]: { encodings: string[], seenAt, zstdRefusedUntil? } }`.
  - It is updated only from Log Hub answers (2xx, or `isLogHubError`) of `/api/v2/logs*`; a missing header there means an older server (gzip only). Intermediary answers (a WAF page, a proxy error) never touch it. It is written atomically, only when the value changes.
  - It expires after 24 h; a missing or corrupt file means "gzip only".
  - The read-with-fallback and temp + rename write helpers are factored out of `append-upload.js` (`append-off.json`) into one shared function and reused; the file shapes differ.
  - The realtime receiver keeps the same knowledge per channel in memory, with the same rule on its own `/api/v2/otel-realtime` answers. It does not read the file.
- **Status sets:**
  - The realtime sender retries on 400 / 401 / 403 / 404. On top of the shared `encodingRetry`, a realtime-only wrapper `realtimeEncodingRetry` makes **any** Log Hub 400 to a compressed send `'next'`: an older server behind a proxy that strips or decodes `Content-Encoding` answers a JSON-parse 400, not `Malformed <enc>`. The shared rows stay identical for both copies; the wrapper has its own rows in `otel-realtime-backoff.json`.
  - The ladder resend runs inside `sendRealtimeBatch` on the same `body` Buffer, never through `requeueRealtimeBatch` (a requeued batch is re-taken with new lines, so it would be a different body). `session.dropped += entries.length` runs once, at the end of the ladder. A real validation 400 costs at most one extra request per compressed step (≤ 2).
  - The upload side uses one set, 400 / 401 / 403 / 415, for both the retry and the FR-3 blocked marking.
- **The rule runs on the raw body, not on today's snippet.**
  - `uploadFile()` and `postRealtime` keep the raw error body, capped at 64 KiB. The upload side today keeps only a 500-char whitespace-collapsed snippet, which would turn a long Log Hub JSON error into an "intermediary".
  - A body that the cap cuts off counts as a Log Hub error when its start is `{` and it carries a numeric `"statusCode"` field. A cut-off body is never classed as an intermediary on parse failure alone.
  - The 500-char snippet stays for logging.
- **The upload-side `gzipUnsupported` latch stays** (gzip → plain for the rest of the run), but it never blocks the plain → gzip fallback for a body.
- **Upload paths** (owned by chunk 4, shared by transcripts and OTEL chunks):
  - **Single request** (`uploadFileMaybeCompressed`): the same body is resent once in each next untried encoding of its ladder, so at most two resends.
  - **Append delta** (`uploadWithAppend`): likewise for the same delta, before today's `full-needed` fallback.
  - **Chunked upload, step to a less compact encoding** (zstd → gzip, gzip → plain): a whole-file restart under a new `uploadId` with slices planned for the new encoding, capped by `encodingRestarts`. Slices sized for the more compact encoding can exceed the budget in the less compact one.
  - **Chunked upload, plain → gzip:** a per-slice resend of the same `chunkIndex` gzipped, never limited by the latch. A gzip slice is never larger than its plain bytes plus framing.
  - The slice planner keeps its remembered ratio per encoding (`gzip-stat.json` gains a zstd entry; an older hook ignores the extra key).
  - Both can happen in one upload: a restart to identity, then a blocked plain slice resent gzipped.
- **Transcript uploads** get the ladder resend through these shared functions. A transcript refused in every encoding keeps today's permanent classification and job handling. The blocked-record path is for OTEL chunks only; transcripts are re-sent whole on the next run anyway.

### Server — compressed staging (FR-11) and zstd ingest (FR-10)

- **One shared body-encoding module** in `server/src/logs/`, holding today's logic of `gzip-sniff.middleware.ts`:
  - `detectBodyEncoding(declaredHeader, firstBytes) → 'identity' | 'gzip' | 'zstd' | 'unsupported' | 'mismatch'`.
    - A declared encoding must match its magic: gzip `1F 8B`, zstd `28 B5 2F FD`. Otherwise the result is `mismatch`.
    - An undeclared body is sniffed. Sniffing applies only to `/api/v2/logs` (+ append), as today for gzip.
  - `declaredInflatedSize(encoding, buf) → number | null`: the gzip ISIZE trailer, the zstd `Frame_Content_Size`, or the length of a plain body. `null` when the body declares none (a zstd frame from a streaming compressor has no `Frame_Content_Size`): then there is no synchronous 413 and the worker bound applies. The hook always compresses one-shot (`zstdCompressSync`) and passes the pledged source size (`ZSTD_c_contentSizeFlag` / `pledgedSrcSize` where Node exposes it), and checks its own output: the frame has `Frame_Content_Size` iff `(buf[4] >> 6) !== 0 || (buf[4] & 0x20) !== 0` (FCS flag, or Single_Segment with a 1-byte size); if not, that body is sent gzip. `declaredInflatedSize` reads the 1 / 2 / 4 / 8-byte field (the 2-byte form stores `value + 256`). A hook algorithm row pins the check, so field Nodes (22.24 / 24.24) can never silently move the 413 to async.
  - `boundedInflateStream(encoding, limits)` enforces `LOGS_MAX_BODY_MB`, `LOGS_MAX_GZIP_RATIO` past 16 MiB and `ZSTD_d_windowLogMax` = 23. It throws typed `TooLarge` / `Corrupt` errors.
  - The bound applies **per staged file (per request), as today**. A chunked upload has no total cap, so public-mode transcripts over 64 MB keep working.
  - Callers:
    - the `/api/v2/otel-realtime` request path, synchronous, 1 MiB; it also sniffs undeclared gzip / zstd magic (JSON never starts with `1F 8B` or `28 B5 2F FD`; all 4 zstd magic bytes are matched), so a proxy that strips `Content-Encoding` does not lose batches;
    - the worker, async.
- **zstd on the hook-API routes is limited to `/api/v2/otel-realtime`.** `turn-end-cost-advisor`, `session-attribution` and `log-echo` keep today's gzip/identity rule and 415.
- **zstd is advertised only when the server's own zlib has `createZstdDecompress`.** Otherwise zstd is not advertised and still gets 415. This covers `start:dev` on an older developer Node.
- **Request path for `/api/v2/logs` and `/append`** follows the existing layering:
  - A header-only encoding middleware on the ingest routes answers 415 for an unsupported `Content-Encoding`, stores the declared encoding on the request and removes the header.
  - Then the route-scoped `express.raw({ type: ['application/x-ndjson', 'text/plain'], limit: <wire limit> })` (today's accepted types; every hook sends `application/x-ndjson`) reads the bytes unchanged. body-parser sees no encoding, so it never inflates. The json / text / urlencoded parsers of `logs.module.ts` no longer run on these routes.
  - Not `express.raw({ inflate: false })`: body-parser 2.4 answers 415 to every declared encoding in that mode.
  - The controller runs today's validations (metadata, chunk params, unknown `uploadId`, tombstone) on the `Buffer` plus the detected encoding.
  - Then the synchronous answers:
    - `mismatch` → 400 `Malformed <encoding> request body`;
    - `unsupported` → 415;
    - a declared inflated size over `LOGS_MAX_BODY_MB` → 413;
    - a declared inflated size ÷ wire size over `LOGS_MAX_GZIP_RATIO` (past 16 MiB) → 413, like today's synchronous ratio check;
    - an empty body, or a declared inflated size of 0, → today's empty-body 400.
  - Only then does `saveRawUpload` / `saveChunk` write the buffer unchanged.
  - Memory is bounded by the wire limit, lower than today, which holds the inflated string.
- **Staged names:** `<epochMs>-<uuid>.raw[.gz|.zst]` and `<uploadId>.chunk<N>[.gz|.zst]`. `resolveStagingPath`'s allowlist (`STAGED_NAME_RE`) already accepts both suffixes.
  - `saveChunk` is serialised per `uploadId`: a transaction-scoped advisory lock on `hashtext(uploadId)` (a row lock cannot cover slice 0, which creates the row) covers the status check, the slice write (temp file + rename), the delete of the slice's other-encoding file and the progress count.
  - It touches slice files only while the row is `partially_uploaded`. The flip is `UPDATE … SET status = 'pending' WHERE status = 'partially_uploaded'`, so exactly one request wins.
  - A late or duplicate slice while the row still exists and is not `partially_uploaded` answers `{ complete: true }` idempotently and writes nothing. Once the row is completed and deleted, a late slice gets today's answers (`400 Unknown uploadId` for index > 0; slice 0 opens a new partial row that the TTL sweep removes).
  - Chunk accounting (`deriveChunkProgress`) counts the set of distinct indexes, any suffix, and ignores temp names.
  - If an index still has two files, `openStagedBody` fails the row as `Corrupt` rather than guess.
- **Chunked completion:** the last slice flips the row to `pending` without concatenating.
  - The row keeps its `<uploadId>` reference and `total_chunks`. The worker opens slices `0..total_chunks-1` in order.
  - A row of an older server that already names `<uploadId>.raw` is read as before.
  - A slice-set row is recognised by its `file_name` matching `<uploadId>.chunk<N>…`; a legacy reassembled row names `<uploadId>.raw` and is one file. The selects of `deleteSupersededRows`, `deleteHealedFailedRows` and `clearFailed` also return `upload_id` and `total_chunks` for `unlinkStagedBody`.
  - `processRow`'s stale-pointer recovery (slices gone, `<uploadId>.raw` present) moves into `openStagedBody`.
- **One reader and one deleter.**
  - `openStagedBody(row) → Readable` (inflated, bounded) serves every staged-file reader: the worker parse, the content-hash check, the admin file download and the missing-file diagnostics.
  - `unlinkStagedBody(row)` removes the row's whole file set (single file or every slice, any suffix, plus the legacy names). It serves every deleter:
    - scheduler complete, `failUploadFull` and `rejectForeignSession` (foreign-session data must not be kept);
    - `deleteSupersededRows` and `deleteHealedFailedRows`;
    - both branches of `deleteQueueRowsForSessionIds`;
    - the partial-upload TTL sweep (`unlinkChunkPartFiles`);
    - admin `clearFailed`.
  - The failure paths that keep the file on purpose (the ingest catch and `failContentHashMismatch`, for the admin download and reprocess) keep the whole set; it goes with the row's later cleanup.
  - Nothing else opens or unlinks staged files. `part-cache/` is still never touched.
- **Worker failure mapping:**
  - `TooLarge` → `file` failure "body exceeds the allowed size after decompression".
  - `Corrupt` → `file` failure "malformed gzip/zstd body".
  - `openStagedBody` wraps every decoder and limit error into `TooLarge` / `Corrupt` with no `code` property, because `classifyUploadError` treats any error with a string `code` as `server`. A missing file (ENOENT) stays `server`, as today.
  - A compressed body that inflates to blank fails as `file` "Request body must not be empty" (the synchronous empty-body 400 sees only plain blanks).
  - Both are thrown inside `processRow`'s ingest try, so they reach the existing ingest catch. That is FR-4's first recording path, so a `claude-otel` row is recorded with no extra path. The hook sees today's broken-file warning.
- **Sizes are indicators, not exact (owner decision: a mixed measure, off by 2–3×, is fine).**
  - `upload_queue.size_bytes` takes whatever is at hand when the row is written: the staged (as-received) bytes of a single upload, `totalSize` for a chunked row as today.
  - The worker passes `size_bytes` on to `logsService.upsert` (`bodyBytes` → `repositories.max_upload_bytes`) and to the measurements. It does not count inflated bytes.
  - The admin disk figure keeps sizing the files on disk.
- **`/api/v2/otel-realtime`** stays a synchronous JSON route. Today body-parser's `express.json` inflates its gzip. It gets a realtime-only pre-parser that:
  - inflates declared gzip / zstd through `boundedInflateStream` with the 1 MiB limit;
  - answers `Corrupt` with `400 Malformed <encoding> request body` and `TooLarge` with 413, the same messages as the ingest routes;
  - for an inflated body: strips a leading BOM, parses strictly (object / array only, like `express.json`), sets `req.body`, and answers a parse failure 400 in body-parser's error shape;
  - an undeclared body without compressed magic is put back (`unshift`, as `gzip-sniff.middleware.ts` does) and goes to `express.json` unchanged;
  - removes `Content-Encoding`, so body-parser never inflates zstd itself without the window cap.
  - The shared `rejectUnsupportedContentEncoding` is split per route: zstd is allowed on `otel-realtime` only.
- **`X-LogHub-Accept-Encoding`** is set by a header middleware registered for `/api/v2/logs*` and `/api/v2/otel-realtime` ahead of `ApiKeyPrecheckMiddleware`, so the 401 / 429 / 413 / 415 answers carry it too. It advertises zstd per route, only where the route already accepts it: `otel-realtime` from chunk 1, `/api/v2/logs*` from chunk 3.

### Hook — realtime channel state (FR-1, FR-2)

- The channel state in `realtimeChannel()` gains these fields:
  - `encodingLatch: { encoding: 'plain' | 'gzip' | 'zstd', until }`: the encoding that last passed after a rejection, held for 1 h. Without it the default applies: zstd when advertised, else gzip, or plain for a loopback target.
  - `zstdAdvertised` and `zstdRefusedUntil`: the advertisement from the channel's Log Hub responses, and the same 24 h refusal memory as the upload side (in memory). While refused, the header is ignored.
  - `intermediaryStreak`: reset by any 2xx or any Log Hub answer.
  - A per-status `intermediaryLoggedAt` map.
- All of them are cleared together with the rest of the channel state when `currentRealtimeTarget()` sees a new signature.
- `disableRealtime` gets the new reason string `blocked by an intermediary`.
- `postRealtime` resolves with `{status, body, sentEncoding, snippet}`. The snippet is the first 200 bytes on one line, with control characters escaped. The 64 KiB cap stays.
- A batch is dropped as blocked only per the same rule (every step refused by an intermediary or an encoding refusal, at least one intermediary).
- A dropped intermediary batch goes through the existing dropped-lines accounting (`droppedLines` / `gap`), so the server sees it as today's "dropped lines".

### Hook — blocked chunks (FR-3)

- The ladder resend itself lives in the shared upload functions (chunk 4). Chunk 6 only consumes their result.
  - The upload result carries `blockedByIntermediary: true` when every step of the ladder was refused by an intermediary status (upload-side set) or by an encoding refusal (415 or `Malformed <enc>`), with at least one intermediary answer — e.g. `gzipUnsupported` latched, plain gets the WAF 403, gzip gets the Log Hub refusal again.
  - An OTEL chunk with that result is recorded as blocked. Each backoff retry again goes through the same two-way upload.
  - Any other failure keeps today's retryable or permanent path.
- A new hook module in `hook/.claude/telemetry_tool/` holds the pure scheduling functions and the file read/write, and the upload paths in `send-logs-hook.js` use it.
  - The scheduling functions are: next attempt, due selection (≤ 20, earliest due first), re-spread on a version/URL change, and disk-guard victims.
- The receiver `require`s no other hook module (`otel-receiver.md`), so it keeps a twin `dueBlockedPaths` that reads the file with built-ins only. The same rows run against both copies through the `TWINS` pattern of `upload-job-queue.algo.test.js`.
- The file is `<otelDir>/otel-blocked.json`, and record keys are chunk file names relative to `otelDir`. `pruneOtelDir` and every chunk listing skip it by name.
- The backoff starts at 1 h, doubles per attempt and is capped at 24 h. On a version/URL change, each record's next attempt is `now + random(1 min … 24 h)`.
- The run-outcome counters get a third bucket, `blocked`. `classifyRunOutcome` ignores it, so the outcome is decided as if those chunks were never in the run.
- The recommendation id is `otel-chunks-blocked`. It is written only by upload runs and removed when the count is 0.

### Server — FR-4 recording

- A small writer `recordFailedOtelChunk(db, row, reason)` does `INSERT … ON CONFLICT DO NOTHING`, wrapped in try/catch with `logger.warn`. Two paths call it:
  - The ingest catch, when the row becomes `failed` and the reason is not `UPLOAD_FULL_REASON`.
  - `failContentHashMismatch`.
- Both run only for `log_type = 'claude-otel'` and only when the session is not tombstoned.
- The quarantine path turns `reclaimExpiredLeases` into a data-modifying CTE. The `INSERT … SELECT FROM updated` takes the rows that became `failed` with `log_type = 'claude-otel'` and whose `session_id` has no `sessions.deleted = true` row.
  - The direct check is enough: `claude-otel` rows carry the root session id, and records of a session tombstoned later are purged with it.
  - The CTE's insert must not be able to fail the `UPDATE`: `ON CONFLICT DO NOTHING`, and no FK the row could miss except `users`, which the queue row already references.
- `completeRow` deletes the record for its `upload_queue.id`. This is the reprocess case, in the same try/catch style as the heal call.
- The orphan sweep runs in the existing scheduler tick with the `pruneMeasurements` throttle pattern, once an hour. It deletes records older than 30 days with no `sessions` row for `session_id`.

### Server — per-call data (FR-5)

- The extractor gets a new map `requestId → { firstTs, model, usage of the last line of that line's message.id (5 token fields + 2 fast fields), web_search_requests }`. Today's `callTokens` is keyed by `message.id`, carries no request id and no web-search count, so it is not reused as is; the new map applies the same "usage from the message's last line" rule.
- The map is filled before the extractor's sidechain `continue`, so sidechain lines in a main log keep their request id with their own data. The coverage reader dedupes request ids across the tree and uses a sidechain row from a main log only when the owning sub-agent log has no row for it; `costBreakdown` never counts those calls, so they must not inflate the "missing" cost.
- `replaceSessionRequestIds` writes the new columns. Rows written by an older server version keep NULLs, so that session's coverage facts stay absent until its next re-upload or recompute.

### Server — coverage reader (FR-5)

- One SQL query per request returns the tree's transcript calls, each with:
  - `request_id`, `call_at`, `cost_usd_micros` (priced per call),
  - `confirmed`: an `otel_calls` row with the chunk bit,
  - `realtime_only`: an `otel_calls` row without the chunk bit.
- The same query returns the OTEL start (`MIN(otel_calls.event_time)` of the root), the tree owner's FR-4 record count and a "has NULL call time" flag.
- The pure function `computeOtelCoverage(input) → OtelCoverageFacts | null` does all classification. It is the algorithm under test.
- Only the session OTEL route reads `unconfirmedCostUsdMicros`, by extending `countUnconfirmed` (sum of OTEL-reported `cost_usd_micros` of unconfirmed root calls); the FR-7 notice shows it. The coverage route's `unconfirmedRealtimeCalls.costUsdMicros` is transcript-priced and is shown only in the FR-6 hint. The two figures never appear side by side.

### Client

- A new `useSessionOtelCoverageQuery(repoId, sessionId, teamId, enabled)` hook (react-query, `retry: false`) follows `useSessionSecretsQuery`.
- It is enabled only when a hint is rendered: `costBreakdown.mismatch` for the Info and Summary notes, `hasCostDiscrepancy` for the header and Summary icons.
- A 404 / error / loading state falls back to today's `costDiscrepancyHint` text.
- One cache key serves all three places on the page, so it is one request.
- The coverage block appears only when calculated > telemetry. The verdict is `!costMismatch(telemetry + missingCost, calculated)` from `@loghub/pricing`, where `missingCost = before + after` missing cost.
- The FR-7 stale rule is a pure function of `OtelSessionRealtimeStatus` + `live` + now.
  - `OTEL_REALTIME_STALE_MS = 24 h` is a client constant. It equals the FR-3 backoff cap and is noted as a cross-cutting rule.
  - The repository and team inputs never set it.

### Internal contracts

- `OtelCoverageFacts` is the response body defined in External surface. `computeOtelCoverage` returns it or `null`, and `null` maps to a `{ facts: null }` response.
- `isLogHubError(status: number, bodyText: string): boolean` exists in both hook copies with identical rows.
- The upload functions' result gains `blockedByIntermediary?: true`. Chunk 4 sets it; chunk 6 reads it.
- Blocked record shape, one per chunk path:
  - `{ path, reason, status, snippet, attempts, firstBlockedAt, nextAttemptAt, sizeBytes }`
  - The file itself is `{ v: 1, hookVersion, serverUrl, records: { [path]: record } }`.

## External surface

**API**

- **New: `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel-coverage`**
  - **Query:** the same optional `teamId` as `GET …/sessions/:sessionId/otel`.
  - **Auth:** `SessionAuthGuard`, the same scope resolution as the session OTEL route (the same guard and team rules as the sessions list route, as FR-5 asks). Owner, current team members (team scope) and a restricted manager per the team rules. Out of scope or another user's session → 404 like the session OTEL route; admin gets no session-data access.
  - **Response 200:** `{ facts: OtelCoverageFacts | null }`. `facts` is `null` when any tree request id has a NULL call time or the tree has no request ids. `OtelCoverageFacts` is:
    ```
    {
      otelStartAt: string | null,                 // ISO; null when the root has no otel_calls
      firstTranscriptCallAt: string,              // ISO
      transcriptCallsMissingFromOtel: {
        beforeOtelStart: { calls: number, costUsdMicros: string },
        afterOtelStart:  { calls: number, costUsdMicros: string }
      },
      otelStartedLate: { otelStartAt: string, firstCallAt: string } | null,   // only when before.calls > 0 and failedOtelChunks = 0
      unconfirmedRealtimeCalls: { calls: number, costUsdMicros: string },     // subset of afterOtelStart
      failedOtelChunks: number
    }
    ```
    With no OTEL at all (`otelStartAt` null), every transcript call counts as `beforeOtelStart`.
  - **Compat:** new route. An older client never calls it. A new client gets 404 from an older server and falls back to today's text.
- **Changed: `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel`.** `realtime` gains an optional `unconfirmedCostUsdMicros?: string` (micros, decimal string like the other `*UsdMicros`). Additive; old clients ignore it.
- **Changed: `Content-Encoding: zstd` is accepted on `POST /api/v2/logs` (single, append and chunked slices) and on `POST /api/v2/otel-realtime` only.**
  - It is accepted only when the server's zlib has zstd; otherwise the answer is 415, as today.
  - Limits are the same as gzip: `LOGS_MAX_BODY_MB` / `LOGS_MAX_GZIP_RATIO` per staged file, and 1 MiB inflated on realtime.
  - The decoder window is capped (`ZSTD_d_windowLogMax` = 23, i.e. 8 MiB).
  - On `/api/v2/logs`, an undeclared body that starts with the zstd frame magic `28 B5 2F FD` is treated like an undeclared gzip body. `/api/v2/otel-realtime` sniffs undeclared gzip / zstd too; a body with compressed magic that fails to inflate or parse answers `Malformed <encoding> request body`.
  - `turn-end-cost-advisor`, `session-attribution`, `log-echo` and every other encoding keep their 415, unchanged.
  - **Compat:** additive. Old hooks never send zstd, and the new hook sends it only after it has seen the header below.
- **New response header `X-LogHub-Accept-Encoding: zstd, gzip`** (or `gzip` when the server has no zstd) on every response of `/api/v2/logs*` and `/api/v2/otel-realtime`. That includes the 401 / 429 of the API-key precheck and the 413 / 415 / 400 answers.
  - **Compat:** additive. Old hooks ignore it. Old servers never send it, so a new hook stays on gzip.
- **Changed behaviour of `POST /api/v2/logs` and `/api/v2/logs/append` (FR-11).** The body is staged as received; nothing is inflated on the request path.
  - **Stays synchronous:**
    - the wire-size limit;
    - 415 for an unsupported encoding;
    - 413 when the inflated size the body declares (gzip ISIZE, zstd `Frame_Content_Size`, or the plain length) exceeds `LOGS_MAX_BODY_MB`;
    - `400 Malformed <encoding> request body` when the first bytes do not match the declared encoding;
    - the empty-body 400, including a declared inflated size of 0;
    - all metadata / chunk / tombstone answers, which run before anything is written.
  - **Becomes async:** a body whose real inflated size or ratio breaks a limit despite its declaration, or that is corrupt past its magic, is answered `201`, and its row then fails as `error_kind = 'file'`. The hook sees this as today's broken-file warning.
  - **Compat:** an honest older hook gets every synchronous answer it relies on (413 budget halving, the plain resend after a malformed-gzip 400). Only a lying or truncated body fails later, and that is a broken file either way.
  - The contract table in `hook-api-versioning.md` and the `f15-ingest.ts` registry rows are updated.
- **Admin `GET /api/v1/admin/upload-queue/:id/file`:** unchanged output, always the plain body, now inflated on the fly for compressed staged files.
- **Unchanged:** the sessions list, `costBreakdown`, the ingest / realtime request and answer formats (`warnings`, `failedUploads`), and every other route.

**DB (migration `0110_otel_failed_chunks_and_call_facts.sql`, hand-written, `COMMENT ON` everything, `db_state.sql` regenerated)**

- The migration starts with `SET LOCAL lock_timeout = '5s';`. Drizzle runs all pending migrations in one transaction, and `SET LOCAL` lasts until commit. On a timeout the startup fails and is retried on the next start; no data changes.
- **New table `otel_failed_chunks`:**

  | Column | Type and constraint |
  |---|---|
  | `queue_row_id` | the type of `upload_queue.id`, PRIMARY KEY, no FK (the queue row is deleted on heal) |
  | `user_id` | integer NOT NULL, FK `users(id)` ON DELETE CASCADE |
  | `session_id` | varchar NOT NULL, the Claude session id string, no FK |
  | `reason` | varchar(32) NOT NULL: `ingest-error` \| `content-hash-mismatch` \| `quarantine` |
  | `detail` | text NULL, the queue row's error message truncated to 500 chars |
  | `failed_at` | timestamptz NOT NULL DEFAULT now() |

  Indexes: `(session_id)` and `(failed_at)`. Not in export/import. Purged in `purgeSessionChildData` and listed in `STILL_OWNS_SURVIVORS`.
- **`session_request_ids` new columns,** all nullable with no default (metadata-only `ALTER`):

  | Column | Type |
  |---|---|
  | `call_at` | timestamptz |
  | `model` | varchar |
  | `input_tokens` | bigint |
  | `output_tokens` | bigint |
  | `cache_read_tokens` | bigint |
  | `cache_write_5m_tokens` | bigint |
  | `cache_write_1h_tokens` | bigint |
  | `input_tokens_fast` | bigint |
  | `output_tokens_fast` | bigint |
  | `web_search_requests` | bigint |

- **Looser meaning:** `upload_queue.size_bytes`, `upload_queue_measurements.size_bytes` and `repositories.max_upload_bytes` become indicators: staged (possibly compressed) bytes for a single upload, `totalSize` for a chunked one. They are shown only as admin figures, so a 2–3× deviation is accepted (owner decision).
- **Staging files on disk (internal state):** new suffixes `.gz` / `.zst`, and chunked uploads keep their slice files `<uploadId>.chunk<N>[.gz|.zst]` until the row finishes instead of one `<uploadId>.raw`. The legacy `.raw`, reassembled `<uploadId>.raw` and flat files are still read and deleted.
- **Backfill:** none by design. New and re-uploaded data fill the columns, and `recomputeAllSessionStats` fills them as a side effect when an admin runs it.
- **Compat:** a server rollback leaves the table and columns unused; older code inserts `session_request_ids` without the new columns, which stay NULL.

**Other — hook (published client protocol and local files)**

- **Default encoding:** zstd (level 3) when the server advertised it and the Node has `zlib.zstdCompressSync`, otherwise gzip.
  - This applies to every non-loopback send, small bodies included. Loopback stays plain.
  - All server versions accept gzip on `/api/v2/otel-realtime` and `/api/v2/logs` (incl. append). A proxy that refuses gzip is still handled by the 415 / `gzipUnsupported` fallback.
- **Realtime and upload classification of non-JSON 4xx answers changes as described** (FR-1/FR-2/FR-3/FR-10). An intermediary block is followed by one resend in the next untried encoding.
  - An older server's JSON 404 for an unknown route and a JSON 401/403 for a revoked key are Log Hub errors, so today's behaviour is kept.
  - The new hook against an older server sends gzip and plain exactly as the server already accepts.
- **New local file `<telemetryDir>/server-encodings.json`:** `{ v: 1, servers: { [serverUrl]: { encodings: string[], seenAt, zstdRefusedUntil? } } }`. It is written atomically and expires after 24 h; a missing or corrupt file means "gzip only". Older hooks ignore it.
- **`gzip-stat.json` gains a per-encoding ratio entry for zstd.** Older hooks read only their own key.
- **`.pending-uploads` records** may carry `enc: 'zstd'` slices; such a record stores `sha256z` instead of `sha256`, so an older hook after a downgrade restarts the upload instead of resuming it.
- **New local file `<otelDir>/otel-blocked.json`** (shape per Architecture decisions, `v: 1`; older hooks' prune and chunk listing ignore it, since it is not a chunk name).
  - Written atomically, temp file + rename.
  - Missing or corrupt means no records.
  - Older hooks ignore it. A downgrade leaves blocked chunks to today's retry-every-run behaviour, and nothing breaks.
- **New recommendation id `otel-chunks-blocked`** in `hook-recommendations.json`.
- **New `hook.log` summary line** (`blocked: n chunks, x MB, k attempted`) and the `receiver.log` line `blocked by an intermediary`.
- **Hook version PATCH bump** from the version on the task branch's base (`4.0.0` on `main` today → `4.0.1`; if `4.1.0` lands first → `4.1.1`), with a `hook-api-versioning.md` history row.
- No new config keys, env vars or CLI flags.

## Test coverage plan

- **Algorithm (hook):**
  - Rows for the malformed-400 rule in `hook-upload-skip.json` and `otel-realtime-backoff.json`: `Malformed gzip request body` → next + `gzipUnsupported`; `Malformed zstd request body` → next + `zstdRefusedUntil`; each `Invalid …` / other validation 400 → `null`; a WAF page or proxy error leaves `server-encodings.json` unchanged; the hook's own zstd output has a non-null declared size (and a frame without FCS falls back to gzip); realtime: any Log Hub 400 to a compressed send → next once; upload: a mixed intermediary + encoding-refusal ladder → `blockedByIntermediary`.
  - Extend `otel-realtime-backoff.md` + `otel-realtime-backoff.json` with rows for the realtime result decision: zstd/gzip/plain × Log Hub/intermediary × status (incl. `realtimeEncodingRetry`: a JSON-parse 400 to gzip → plain; a validation 400 in every encoding → dropped once) → resend in the other encoding / drop+count / disable(reason) / backoff; the 1 h latch expiry; the 10-in-a-row disable; the hourly log throttle.
  - Extend `hook-upload-skip.md` + `hook-upload-skip.json` with `isLogHubError` / `encodingRetry` rows, run against both `upload-logs.js` and the receiver copy (twin pattern). Include a long (> 500 chars) and a cap-truncated Log Hub JSON error (Log Hub), an HTML 403 (intermediary), both status sets, and a mixed ladder (Log Hub `Malformed gzip` + WAF 403 on plain → blocked).
  - Add rows of kind `outcome` with a `blocked` bucket to `upload-job-queue.json`.
  - Add encoding-ladder rows to `hook-upload-skip.json` (advertised / not, Node with / without zstd, latched gzip, loopback → first encoding and order; Log Hub malformed-zstd 400 / 415 to zstd → next + `zstdRefusedUntil`; a validation 400 to zstd → `null`; an intermediary refusal of zstd then a gzip success → `zstdRefusedUntil`; the header is ignored while refused; a chunked step to a less compact encoding → restart, plain → gzip → per slice) and the realtime equivalents to `otel-realtime-backoff.json`.
- **Algorithm (server, new doc):** `docs/knowledgebase/algorithms/ingest-body-inflate.md` + `docs/algorithm-examples/ingest-body-inflate.json` + a `*.algo.spec.ts`. No inflate algorithm doc exists today. Cover `detectBodyEncoding` (declared / sniffed zstd, gzip, identity, unsupported) and `boundedInflateStream` (window cap, size and ratio limits, corrupt input), plus the staged-name ↔ encoding mapping.
- **API contract (`f15-ingest.ts`):** an honest bomb keeps its synchronous 413 (declared size or ratio). Only a row whose body lies about its size (patched ISIZE, zstd without `Frame_Content_Size`) moves to 201 + a failed row. `F15-upload-zstd` (zstd header, plain body) changes from 415 to the mismatch 400; a valid zstd row is added. Fixture bodies get a fixed ISIZE trailer so the oracle is deterministic.
- **Algorithm (hook, new doc):** `docs/knowledgebase/algorithms/hook-otel-blocked-chunks.md` + `docs/algorithm-examples/hook-otel-blocked-chunks.json` + `hook/.claude/telemetry_tool/__tests__/otel-blocked-chunks.algo.test.js`. It covers next attempt, due selection ≤ 20 (against both copies), re-spread never "now", the disk-guard victims (1 GB / 90 days, oldest first), and record drop when the chunk is gone. Justified as a new algorithm with its own doc.
- **Algorithm (server, new doc):** `docs/knowledgebase/algorithms/otel-coverage.md` + `docs/algorithm-examples/otel-coverage.json` + a `*.algo.spec.ts` for `computeOtelCoverage`. It covers shapes A and B, full coverage, a fast-mode call, NULL call time → null, a late start with failed chunks (neutral, so `otelStartedLate` is null), and the unconfirmed-realtime subset.
- **Algorithm (moved):** the existing `costMismatch` rows in `otel-cost-selection` keep passing against the `@loghub/pricing` export.
- **API contract:**
  - New `SESSION_OTEL_COVERAGE` rows in `server/test/contract/registry/f25-otel.ts`: owner (shape fixture), team member, restricted manager, out-of-scope and foreign repo.
  - The existing `F25-session-snapshot` row is extended for the optional `realtime.unconfirmedCostUsdMicros`.
- **Scenarios** (steps in existing ones):

  | Scenario | New steps |
  |---|---|
  | `s-hook-04` (fake Log Hub with two WAF responders shaped on `research/waf-probe.md`: HTML 403 to plain bodies with trigger text in the first 8 KB, and HTML 403 to gzip) | FR-1 resend in the other encoding both ways + latch; a plain-blocked OTEL chunk delivered gzipped in the same run with `gzipUnsupported` latched; a chunked upload whose plain slice is blocked, resent gzipped; a transcript append delta with trigger text delivered gzipped; FR-2 intermediary drop, no hour-long disable, 10-in-a-row disable, JSON 403 still disables; FR-3 blocked record, survives the prune, sweep starts nothing for a not-due chunk, job not in `failed/`, recommendation |
  | `s-ingest-03` (four gzip shapes, size limit) | FR-10/FR-11: zstd declared, zstd with `Content-Encoding` stripped, staged as received and ingested byte-exactly; a gzip and a zstd bomb with an honest declared size → synchronous 413; a bomb that lies about its size (patched ISIZE, zstd without `Frame_Content_Size`), an oversize-window frame and a body corrupt past its magic → 201, then a failed `file` row and a warning; `gz-broken` gets a fixed ISIZE trailer; `processedSizes` asserts the staged size; the `X-LogHub-Accept-Encoding` header on 2xx / 4xx |
  | `s-ingest-04` (chunked) | FR-11: a chunked upload with mixed slice encodings (gzip slices plus one plain → gzip resent slice) ingests byte-exactly; a row staged plain in the legacy format is still ingested; the admin file download returns the plain body; **no staged file of any slice remains** after completion, after healing, after a partial-upload expiry, after a session delete and after a foreign-session rejection; a late duplicate of the last slice while the row is `pending` (worker held) is answered `{ complete: true }` and the row still ingests; two concurrent last slices flip the row once |
  | `s-ingest-03`, sync answers | FR-11: a slice whose declared inflated size exceeds the stand's `LOGS_MAX_BODY_MB` (pinned to 2) gets a synchronous 413 and the hook halves its budget and succeeds; a gzip-declared plain body gets the synchronous malformed 400 |
  | `s-hook-04`, zstd part | FR-10: after the first advertised answer the hook sends zstd; a WAF responder that refuses zstd makes it step down to gzip, then plain, and the next upload starts on gzip (`zstdRefusedUntil`); the fake older hub (no header) gets gzip; a fake older hub behind a proxy that strips `Content-Encoding` still receives realtime batches (plain after the 400 step down) |
  | `s-ingest-04` | FR-4: failed `claude-otel` row then a successful upload → one record; quarantine recorded once; reprocessed + completed → none; `upload-full` → none; session delete → none; upload answers / `failedUploads` unchanged |
  | `s-otel-01` | FR-5 route on shape A/B fixtures; FR-6 hint text in the Info tab; FR-7 stale notice (> 24 h vs 15 min, including a shape-A session whose chunks stopped mid-session); existing notice assertions unchanged |
  | `s-compat-01` | FR-8: the frozen 4.0.0 hook against the new server, and the new hook against the fake older hub |

  The requirement names an older 3.7.x hook. The plan uses the frozen 4.0.0 fixture on purpose: no 3.7.x fixture exists, and 4.0.0 is the latest pre-change hook, with the same upload and gzip code as 3.7.1.

- **Perf:** an `otel:session-coverage` perf scenario next to `otel:session-snapshot` with a budget. `npm run perf` shows no read more than 20 % slower.

## Visual/UX notes

- **Info tab → TOKENS & COST** (`CostReconciliation`, `table`): the one-line summary under "* why the costs differ" and the tooltip blocks follow `wireframes/cost-mismatch-coverage-hint.svg`:
  1. The headline.
  2. **TELEMETRY IS INCOMPLETE**, with only the reasons that apply, each with its fix.
  3. The green verdict, only when it holds.
  4. **OTHER POSSIBLE CAUSES**, which leads when there is no verdict.

  When failed chunks exist, the first-calls reason is worded neutrally ("telemetry is missing for the first N calls").
- **Summary tile** (`compact`) and the header/Summary icons get the same facts. The mismatch chip and the session-list hover are unchanged.
- **Session OTEL tab notice:** under the FR-7 condition the unconfirmed text becomes the `otel-realtime-notice-ended.svg` copy. "($…)" appears only with `unconfirmedCostUsdMicros`. The repository and team notices are unchanged.
- Keep `CostReconciliation.tsx` under the 20 KB limit by putting the coverage block in its own component.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Server: shared bounded inflate, zstd and advertisement | 4 | Independent; pins the header and inflate contracts |
| 2 | Server: one staged-file reader and deleter, worker inflate | 4 | Uses chunk 1's inflate module; reads suffixed files before any server writes them |
| 3 | Server: request path stages compressed bodies | 4 | Uses chunks 1–2; only then do `/api/v2/logs*` advertise zstd |
| 4 | Hook: answer rule, encoding ladder, upload-side resend | 4 | Builds against chunks 1–3's contract (External surface) |
| 5 | Hook: realtime sender | 5 | Uses chunk 4's receiver-local rule copy |
| 6 | Hook: blocked OTEL chunks | 6 | Builds on chunk 4's `blockedByIntermediary` result |
| 7 | Server: migration and failed-chunk records | 5 | Independent of the hook chunks; chunk 2's worker inflate failures reach FR-4 through the existing ingest catch |
| 8 | Server: per-call facts and shared tolerance | 4 | Uses chunk 7's columns |
| 9 | Server: coverage route and realtime cost | 5 | Uses chunks 7 and 8 |
| 10 | Client: coverage hint and stale notice | 5 | Consumes chunk 9's API |
| 11 | Scenarios and hook release | 6 | Last; covers all chunks |

### Chunk 1 — Server: shared bounded inflate, zstd and advertisement
One bounded-inflate module decides and inflates gzip / zstd / plain; `otel-realtime` accepts zstd and says so. In this chunk the `/api/v2/logs` inflater stays gzip-only (no zstd sniff, declared zstd keeps its 415). The realtime pre-parser is registered after `ApiKeyPrecheckMiddleware`, keeping today's "no anonymous inflate" rule.
Where: `server/src/logs/gzip-sniff.middleware.ts` (ingest inflater and the hook-API encoding check), `server/src/common/logs-body-limit.ts`, the middleware wiring in `server/src/app.module.ts`, KB `server-endpoint-map.md` / the ingest-hardening article, the ingest-inflate algorithm doc/rows
- [ ] `detectBodyEncoding` (incl. `mismatch`), `declaredInflatedSize` and `boundedInflateStream` (per-file size / ratio limits, zstd window cap 2^23, typed `TooLarge` / `Corrupt`) exist per Architecture decisions
- [ ] `POST /api/v2/otel-realtime` accepts declared zstd through a realtime-only pre-parser (bounded inflate, 1 MiB, JSON parse) and the hook-API encoding check is split per route; `turn-end-cost-advisor`, `session-attribution`, `log-echo` keep their gzip/identity 415 rule; zstd is accepted / advertised only when the server's zlib has zstd
- [ ] Every response of `/api/v2/logs*` and `/api/v2/otel-realtime`, including the API-key precheck's 401 / 429, carries `X-LogHub-Accept-Encoding` per External surface; in this chunk only `otel-realtime` advertises zstd, `/api/v2/logs*` advertise `gzip` until chunk 3
- [ ] `ingest-body-inflate.md` + `.json` + its `*.algo.spec.ts` pass; server typecheck, lint and `npm run test` pass

### Chunk 2 — Server: one staged-file reader and deleter, worker inflate
Every staged file is read through one bounded-inflating reader and removed through one deleter, so compressed files and slice sets work before any server writes them.
Where: `server/src/logs/` (`upload-queue-scheduler.service.ts`, `upload-queue.service.ts` deleters and sweeps, `staging-path.ts`, `deleted-session-cleanup.service.ts`), `server/src/admin/` staged-file download and `clearFailed`, KB `upload-queue.md`
- [ ] `openStagedBody` is the only reader and `unlinkStagedBody` the only deleter of staged files, with every reader and deleter named in Architecture decisions (incl. `rejectForeignSession`); both handle suffixed files, slice sets (recognised by `file_name`), the legacy `.raw` / reassembled `<uploadId>.raw` and flat files; the stale-pointer recovery lives in `openStagedBody`
- [ ] Worker `TooLarge` / `Corrupt` (per staged file, typed, no `code`) and a blank inflated body are thrown inside `processRow`'s ingest try and fail the row as `error_kind = 'file'`; ENOENT stays `server`; transient handling, healing, `failedUploads` and warnings are otherwise unchanged
- [ ] The worker passes `size_bytes` to `upsert` and the measurements as an indicator per External surface (no inflated counting)
- [ ] KB `upload-queue.md` (reader / deleter, worker inflate) is updated; server typecheck, lint and `npm run test` pass

### Chunk 3 — Server: request path stages compressed bodies
`POST /api/v2/logs` stages bodies as received, keeps the synchronous answers old hooks rely on, and chunked slices may mix encodings.
Where: `server/src/app.module.ts` (replaces the `inflateSniffedGzip` registration), `server/src/logs/` (`logs.module.ts` parser wiring, the ingest encoding middleware, `logs-v2.controller.ts`, `upload-queue.service.ts` `saveRawUpload` / `saveChunk` / `deriveChunkProgress`), `server/test/contract/registry/f15-ingest.ts`, KB `upload-queue.md`, `hook-api-versioning.md`
- [ ] `POST /api/v2/logs` and `/append` read the body through the header-only encoding middleware + `express.raw` (not `inflate: false`), validate in the controller first, answer the synchronous 400 (mismatch, empty) / 413 (declared size, declared ratio) / 415 per External surface, and only then stage the buffer unchanged with its encoding suffix; nothing is inflated on the request path
- [ ] `saveChunk` is serialised per `uploadId` and writes slices temp + rename per encoding (a resent slice replaces its other-encoding file) only while the row is `partially_uploaded`; the flip to `pending` is a conditional update with one winner, without concatenation; a late slice for an existing row is answered `{ complete: true }`; progress counts distinct indexes and ignores temp names
- [ ] `/api/v2/logs*` now advertise `zstd, gzip`; the `f15-ingest.ts` rows are updated per Test coverage plan and pass
- [ ] KB `upload-queue.md` (staging, chunked, request-path guards) and `hook-api-versioning.md` (contract table) are updated; server typecheck, lint, `npm run test` and `npm run perf` (no read > 20 % slower) pass

### Chunk 4 — Hook: answer rule, encoding ladder, upload-side resend
Uploads start on the first encoding of their ladder (zstd → gzip → plain), step down after an intermediary block, and tell Log Hub errors from intermediaries on the raw body.
Where: `hook/.claude/telemetry_tool/upload-logs.js`, `append-upload.js`, the receiver-local rule copy in `otel-receiver.js`, `hook-upload-skip` doc/rows
- [ ] `isLogHubError` and `encodingRetry` exist in `upload-logs.js` and as a receiver-local copy (built-ins only), and run on the raw capped body, per Architecture decisions; the same rows in `hook-upload-skip.json` pass against both
- [ ] Every upload to a non-loopback server starts on the first encoding of its ladder regardless of size (zstd when advertised, not refused within 24 h and available, else gzip; append delta, single and chunked upload); loopback stays plain; `server-encodings.json` (with the read / write helpers shared with `append-off.json`) and the per-encoding ratio in `gzip-stat.json` per External surface; the `chooseAppendEncoding` and ladder rows reflect it
- [ ] The single-request, append and chunked upload paths resend per Architecture decisions "Upload paths" (a step to a less compact encoding restarts a chunked upload; plain → gzip is a same-body or per-slice resend, never stopped by `gzipUnsupported`), for transcripts and OTEL chunks alike, and the upload result sets `blockedByIntermediary` per Architecture decisions; the `.pending-uploads` resume record keeps `'zstd'` slices (today it normalises to gzip / identity) and stores its hash as `sha256z` instead of `sha256` when any slice is zstd, so an older hook (which never resumes a record without `sha256`) restarts it instead of resending zstd slices as plain; a resume whose slice encodings are not all in the current ladder restarts under a new `uploadId`
- [ ] `hook-upload-skip` rows pass; `npm test` in `hook/` passes

### Chunk 5 — Hook: realtime sender
The realtime sender starts on zstd (when advertised) or gzip, steps down the ladder after an intermediary block and never shuts down on a WAF's first 403.
Where: `hook/.claude/telemetry_tool/otel-receiver.js` (realtime channel, `postRealtime`, `applyRealtimeResult`), realtime backoff algorithm doc/rows, KB `otel-receiver.md`
- [ ] Realtime batches to a non-loopback target go zstd when the channel's last Log Hub answer advertised it, zstd is not refused within 24 h and Node has zstd, else gzip, regardless of size, using the receiver-local rule copy from chunk 4
- [ ] A realtime batch rejected by an intermediary 400/401/403/404 (any encoding), by a 415, or by any Log Hub 400 to a compressed send (`realtimeEncodingRetry`) is resent in the next untried encoding on the same body inside `sendRealtimeBatch` (a zstd refusal sets the channel's 24 h `zstdRefusedUntil`), and the channel keeps the encoding that passed until its 1 h latch expires or the target changes
- [ ] An intermediary 400/401/403/404 to every encoding of a batch drops only that batch (counted in `droppedLines`); 10 in a row disable the channel for `RT_DISABLE_MS` with the reason `blocked by an intermediary`; a Log Hub 401/403/404 behaves as today
- [ ] `receiver.log` gets at most one intermediary line per channel per status per hour, with a one-line, escaped snippet of at most 200 bytes
- [ ] `otel-realtime-backoff.md` / `.json` rows cover the decision table, the latch and the 10-in-a-row rule; `otel-receiver.md` § "Realtime sender" describes the new behaviour; `npm test` in `hook/` passes

### Chunk 6 — Hook: blocked OTEL chunks
An OTEL chunk that a WAF blocks in every encoding is recorded, retried with bounded backoff on every upload path, kept from the prune, bounded on disk and shown to the user.
Where: `hook/.claude/telemetry_tool/` (`send-logs-hook.js` upload paths and `pruneOtelDir`, `upload-queue.js` `classifyRunOutcome`, `otel-receiver.js` `hasPendingChunks`, `recommendations.js`, a new blocked-chunks module), new algorithm doc + rows + test, KB `otel-receiver.md`, `upload-job-queue.md`, `data-retention.md`
- [ ] An OTEL chunk whose upload result has `blockedByIntermediary` (chunk 4) gets a record in `otel-blocked.json`; transcripts never do (shape per Architecture decisions), never in `.claude-logs.sent` / `.sent.v2`; the file is written once per run atomically, a corrupt file reads as empty, and records of missing chunks are dropped
- [ ] Stop, `--run-job`, `--otel-sweep` and the SessionEnd flush try at most 20 due blocked chunks per run, earliest due first, with backoff capped at 24 h; a hook version or server URL change re-spreads every record within the next 24 h, never "now"
- [ ] `hasPendingChunks` ignores not-yet-due blocked chunks, so the minute sweep starts no process for them; blocked chunks are a separate `blocked` bucket that never makes the job `failed/` or keeps the receiver alive
- [ ] The receiver's twin `dueBlockedPaths` passes the same rows as the module copy; `pruneOtelDir` keeps blocked chunks past `otelRetentionDays`; the disk guard deletes the oldest beyond 1 GB / 90 days per repo and logs every deletion
- [ ] Each upload run writes the `hook.log` summary line and upserts/removes the `otel-chunks-blocked` recommendation (count, size, guard deletions); SessionStart never computes it
- [ ] `hook-otel-blocked-chunks.md` + `.json` + `otel-blocked-chunks.algo.test.js` and the `blocked`-bucket `outcome` rows in `upload-job-queue.json` pass; KB articles updated

### Chunk 7 — Server: migration and failed-chunk records
The schema exists, and every `claude-otel` queue row that becomes `failed` leaves one durable record.
Where: `server/drizzle/migrations/` (0110 + journal + lock), `server/src/database/schema`, `upload-queue-scheduler.service.ts`, `sessions.service.ts` purge, `deleted-session-cleanup.service.ts`, `db_state.sql`, KB `upload-queue.md`, `db-tables.md`
- [ ] Migration 0110 creates `otel_failed_chunks` and the `session_request_ids` columns exactly per External surface, sets `lock_timeout`, has `COMMENT ON` for each object, and is applied, locked (`migrations:lock`) and reflected in `db_state.sql`
- [ ] The ingest catch (non-`upload-full` `failed`), the content-hash mismatch and the quarantine CTE insert a record for `claude-otel` rows of non-tombstoned sessions; a record write failure never fails or blocks the queue update
- [ ] A row that completes deletes its record (the admin reprocess case); queue answers, `failedUploads` and `deleteHealedFailedRows` behave as before
- [ ] Records are deleted in `purgeSessionChildData`, listed in `STILL_OWNS_SURVIVORS`, and an hourly throttled sweep deletes those over 30 days old with no session row; export/import does not carry them
- [ ] Server typecheck, lint and `npm run test` pass

### Chunk 8 — Server: per-call facts and shared tolerance
New and re-uploaded transcripts store call time, model and tokens per request id, and the mismatch tolerance is shared with the client.
Where: `server/src/logs/claude-extractor.ts`, `session-stats-writer.ts` (`replaceSessionRequestIds`), `packages/pricing/`, `server/src/logs/otel-cost.sql.ts`, KB `twins-and-cross-cutting-rules.md`, `repo-local-packages.md`
- [ ] For each request id the extractor yields call time, model, tokens, fast-mode tokens and web-search requests through the new per-request-id map (filled before the sidechain skip) per Architecture decisions, and `replaceSessionRequestIds` writes them; existing outputs of the extractor are unchanged
- [ ] `COST_MISMATCH_TOLERANCE_USD`, `_RATIO` and `costMismatch` live in `@loghub/pricing`; the server imports them from there and the existing `otel-cost-selection` rows still pass
- [ ] The "Cost-mismatch tolerance" twin row says the rule is shared code, not a twin
- [ ] Server and client typechecks and algorithm tests pass

### Chunk 9 — Server: coverage route and realtime cost
The coverage route answers per External surface, and the session OTEL route carries the unconfirmed realtime cost.
Where: `server/src/logs/otel/` (controller, reader, types, a coverage module), `server/test/contract/registry/f25-otel.ts`, new server algorithm doc + rows + spec, `server/perf-tests/`, KB `otel-tabs.md`, `server-endpoint-map.md`, `otel-cost-selection.md`
- [ ] `GET …/sessions/:sessionId/otel-coverage` returns `{ facts }` per External surface, with the session OTEL route's scope rules; the sessions list query and `costBreakdown` are untouched
- [ ] Transcript-call cost uses the per-call tier pricing (`tieredCallCostSql`, `callTierRatesSql`) at the owning session's `session_stats.model` and the root's session price date; `computeOtelCoverage` produces disjoint facts, with `otelStartedLate` only when there are no failed chunks, and `null` on NULL call time or no request ids
- [ ] `otel-coverage.md` + `.json` + its `*.algo.spec.ts` pass for shapes A and B, full coverage and NULL call time
- [ ] The session OTEL route's `realtime.unconfirmedCostUsdMicros` is present and optional in the type; contract rows for the new route (owner, team member, restricted manager, out-of-scope, foreign repo) and the extended snapshot row pass
- [ ] `otel:session-coverage` perf scenario with a budget exists; `npm run perf` shows no read more than 20 % slower

### Chunk 10 — Client: coverage hint and stale notice
The cost hint explains incomplete telemetry with numbers and fixes, and an ended session's realtime notice stops promising changes.
Where: `client/src/viewer/lib/cost-hints.ts`, `client/src/viewer/components/CostReconciliation.tsx` (+ a new coverage component), the header / Summary / Info callers, `client/src/viewer/api.ts`, `client/src/models/repositories.ts`, `client/src/viewer/pages/repository/otel/OtelRealtimeNotice.tsx`
- [ ] The coverage query is fetched lazily only where a hint renders, once per page, with `retry: false`; loading, 404 and error show today's text
- [ ] With calculated > telemetry and facts present, the Info note, Summary tile and header/Summary icons show the reasons with numbers and fixes per the wireframe, with neutral wording when chunks failed; with telemetry ≥ calculated, today's text
- [ ] The green verdict appears only when `!costMismatch(telemetry + missingCost, calculated)` (from `@loghub/pricing`); the unknown-model / outdated-price reasons stay under "Other possible causes"
- [ ] For a session that is not live, with realtime inactive and the last realtime call over 24 h old (shape A included; no "last chunk after last realtime" clause), the unconfirmed notice uses the new copy, with "($…)" only when `unconfirmedCostUsdMicros` is present; the repository/team notices are unchanged
- [ ] Client lint, typecheck and tests pass; no component over 20 KB; visual check of the Info tab hint and the OTEL notice against the wireframes

### Chunk 11 — Scenarios and hook release
The behaviour is pinned by scenario steps, and the new hook is shipped through the installer and the dogfooded copy.
Where: `tests/scenarios/hook/s-hook-04.spec.ts`, `tests/scenarios/ingest/s-ingest-03.spec.ts`, `tests/scenarios/ingest/s-ingest-04.spec.ts`, `tests/scenarios/view/s-otel-01.spec.ts`, `tests/scenarios/hook/s-compat-01.spec.ts`, fixtures/helpers, `hook/.claude/telemetry_tool/version.json`, `docs/knowledgebase/hook-api-versioning.md`, installer + `.artisyn/marketplace/plugins/log-hub-hooks/`
- [ ] `s-hook-04` steps per Test coverage plan pass against the fake Log Hub with both WAF responders (HTML 403 to gzip; HTML 403 to plain bodies with trigger text in the first 8 KB)
- [ ] `s-ingest-04` FR-4 and FR-11 steps (mixed slices, legacy row, admin download, no staged file left, late / concurrent slices) and `s-ingest-03` FR-10 zstd and FR-11 sync-answer steps pass; the `s-hook-04` zstd step-down steps pass
- [ ] `s-otel-01` FR-5/FR-6/FR-7 steps pass on synthetic shape A/B fixtures, and its existing notice assertions still pass
- [ ] `s-compat-01` FR-8 steps pass (frozen 4.0.0 hook → new server; new hook → fake older hub)
- [ ] Hook version is PATCH-bumped per External surface, `hook-api-versioning.md` has the history row, `npm run build:hooks-installer` ran and the dogfooded copy is refreshed per `.claude/rules/hook.md`
- [ ] The full check set (`finalRun: true`) passes
