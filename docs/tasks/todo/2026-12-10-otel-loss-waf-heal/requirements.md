---
type: "Task"
title: "OTEL Telemetry Loss and Incomplete-Telemetry Explanation"
description: "Stop losing OTEL telemetry behind a WAF, count OTEL chunks the server failed to ingest, and explain in the cost hint why telemetry is incomplete — without breaking anything that works today."
---

# 2026-12-10: OTEL Telemetry Loss and Incomplete-Telemetry Explanation

**Status:** todo
**Priority:** high
**Type:** bug
**Module(s):** hook, server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-229 https://github.com/DataArt/artisyn-log-hub/issues/229

## Description

Found while checking cost mismatches on a Log Hub installation. Transcript API calls were matched
with stored OTEL calls by `requestId`; for every matched call the tokens agree exactly, so each
mismatch comes from calls missing on one side. Two parts:

- **Part A** — stop losing OTEL data (hook realtime sender, hook chunk upload) and count what the
  server still loses.
- **Part B** — when telemetry is incomplete, say so and why in the cost hint.

**Safety bar (owner):** losing part of the data of a few sessions of a few users is acceptable;
breaking anything that works today, filling a disk with garbage, or slowing down / breaking Claude
Code is not.

Observed session shapes (used as fixture shapes in the acceptance criteria):

- **Shape A (lost chunks)** — confirmed OTEL chunks stop mid-session, later calls arrive only as
  realtime calls no chunk ever confirms, with windows of no OTEL data at all; the realtime notice
  keeps saying "totals may still change" long after the session ended.
- **Shape B (OTEL started late)** — OTEL was set up mid-session, so every transcript call before the
  first OTEL event is absent from telemetry (not data loss, but unexplained in the UI).

Each of the three Part A defects can produce shape A.

### Part A — defects that lose OTEL data

1. **Realtime sender: no plain resend, 1-hour shutdown on any 403.**
   `hook/.claude/telemetry_tool/otel-receiver.js`: `postRealtime` (~line 2897) gzips every body over
   `RT_GZIP_MIN_BYTES` (8 KiB) and never retries plain — hook 3.7.1 added the plain resend
   (`isEncodingRejection`) only to `upload-logs.js` and `append-upload.js`. `applyRealtimeResult`
   (~line 2836) treats every 401/403/404 the same: `disableRealtime` turns the whole channel off for
   `RT_DISABLE_MS` (1 h), discards every queued line and logs "server answered 403 (API key
   rejected)" — also when the 403 is a non-JSON page from a WAF or proxy, not from Log Hub.
2. **A chunk blocked by a WAF content rule is never delivered and never reported.** When a WAF
   blocks a chunk because of its content or size, the plain send gets 403 too. The chunk stays on
   disk (protected from the prune only while it fails in the current run) and is retried on every
   Stop and every receiver sweep (`--otel-sweep`, once a minute); nothing says data is missing.
3. **The server deletes failed OTEL chunks as "healed" with no trace.**
   `server/src/logs/upload-queue.service.ts:762` `deleteHealedFailedRows`, called after every
   completed upload from `upload-queue-scheduler.service.ts:735`, deletes every older `failed` row
   of the same `(user_id, session_id, log_type)` and unlinks its staged file. Right for a transcript
   (the later upload carries the whole file), wrong for `claude-otel`: each OTEL chunk is a separate
   file, and the hook deletes its local chunk on 201 (`send-logs-hook.js` ~2610). The chunk is gone
   everywhere and nothing records that it was lost.

### Part B — the mismatch hint does not say why

The cost tooltip / header warning (`costBreakdown.mismatch`, `hasCostDiscrepancy`) shows a bare
"calculated vs telemetry, mismatch $X". `costDiscrepancyHint`
(`client/src/viewer/lib/cost-hints.ts`) offers only two reasons: a model Claude Code does not know
(priced at another model's rates) or an outdated Log Hub price. Both observed mismatches had a third
cause — incomplete telemetry — and `gap:false` does not catch it (`gap` only means a `batchSeq` jump
or reported dropped lines within one receiver).

## Functional Requirements

Part A — hook (all changes live in `hook/`; Claude Code hooks must not get slower):

- **FR-1 (realtime resend in the other encoding):** when a realtime POST gets an encoding-dependent
  rejection, the receiver resends the same batch once in the **other** encoding (gzip → plain, or
  plain → gzip) and then sends that channel in the encoding that passed. A WAF can block either
  encoding: one blocks some gzipped bodies, another (see `research/waf-probe.md`) blocks plain
  bodies whose first ~8 KB look like SQL injection / XSS / JNDI and passes the same body gzipped.
  - A rejection is a 415 to a gzip send, or an intermediary (not a Log Hub error — see FR-2)
    400/401/403/404 to either encoding. The check is a receiver-local copy of the upload-side rule;
    `otel-receiver.js` keeps using Node built-ins only. `postRealtime` returns the sent encoding and
    the first bytes of the raw response for it (its existing 64 KiB response cap stays).
  - The encoding latch lives on the realtime channel (per target), resets when the target changes
    and expires after 1 h (then the default — gzip — applies again), so a slow uplink does not stay
    on 768 KiB plain batches forever.
  - **Gzip by default (owner decision, 2026-12-10):** every hook send to a non-loopback server is
    gzipped first, whatever its size — realtime batches (no `RT_GZIP_MIN_BYTES` gate), append deltas
    (no `APPEND_GZIP_MIN_BYTES` gate) and single-request uploads (also when gzip is not smaller).
    Plain is only the fallback (FR-1 resend, `gzipUnsupported` latch); a loopback server stays plain.
    No body encryption.
- **FR-10 (zstd before gzip, negotiated — owner decision, 2026-12-10):** a WAF that decodes gzip is
  less likely to decode zstd (chosen over brotli: same size, 2–9× faster to compress — PoC
  `docs/pocs/2026-12-10-1654-zstd-vs-brotli/`).
  - **Server:** `/api/v2/logs` (single, append and chunked) and `/api/v2/otel-realtime` accept
    `Content-Encoding: zstd`, inflated as a bounded stream with the same size / ratio limits as gzip
    and a capped decoder window; a zstd body whose `Content-Encoding` a proxy stripped is recognised
    by its frame signature, like gzip today. Every response of these routes carries
    `X-LogHub-Accept-Encoding: zstd, gzip`.
  - **Hook:** sends zstd (level 3) only to a server that advertised it — the advertisement is
    remembered per server URL with a 24 h expiry — and only when the running Node has
    `zlib.zstdCompressSync`; otherwise gzip (FR-1 default). The encoding ladder is zstd → gzip →
    plain: an intermediary block, a 415 or a Log Hub malformed-zstd 400 to a zstd send moves to the
    next encoding, and the hook then does not try zstd on that server for 24 h, whatever the server
    advertises; FR-1..FR-3 "the other encoding" means "the next
    untried encoding", and "blocked" means every encoding was refused.
  - **Compatibility:** an older server never advertises, so it never receives zstd; an older hook
    never sends it. A server rollback is out of scope (owner decision, 2026-12-10).
- **FR-11 (stage compressed, inflate in the worker — owner decision, 2026-12-10):** `POST
  /api/v2/logs` (single, append, chunked) no longer inflates on the request path: the body is staged
  exactly as received (plain, gzip or zstd — declared or recognised by its signature), and the
  upload-queue worker inflates it while processing.
  - The synchronous answers hooks rely on stay, without inflating: 413 when the inflated size the
    body declares (gzip ISIZE, zstd frame content size, plain length) is over `LOGS_MAX_BODY_MB`;
    `400 Malformed … request body` when the first bytes do not match the declared encoding; the
    empty-body 400; 415; the wire-size limit; all metadata answers (validated before anything is
    written).
  - The worker inflates with the same bounded stream as today's request path (`LOGS_MAX_BODY_MB`,
    `LOGS_MAX_GZIP_RATIO` per staged file, zstd window cap); only a body that breaks a limit despite
    its declaration, or is corrupt past its first bytes, fails its row as `error_kind = 'file'`,
    which the hook sees as a warning on its next upload.
  - Staged files never leak: every path that finishes, heals, expires or deletes a row removes all
    of its staged files (every slice, any encoding).
  - Chunked uploads: each slice is staged in its own encoding (a slice resent in another encoding
    replaces the earlier file); slices are no longer concatenated into one file on the request path
    — the worker reads them in order, each inflated by its own encoding.
  - Rows staged plain by an older server (and files staged flat) keep working; every reader of a
    staged file (worker, admin file download, chunk accounting) goes through one helper that
    inflates by the file's encoding, so the admin download still returns the plain body.
  - `/api/v2/otel-realtime` is synchronous (not queued) and keeps its bounded request-path inflate.
  - Upload size figures (`upload_queue.size_bytes`, measurements, per-repository max upload) are
    indicators: whatever byte count is at hand (staged, possibly compressed, or the declared total)
    is fine; a 2–3× deviation is accepted (owner decision, 2026-12-10).
  - A server rollback is out of scope (owner decision, 2026-12-10): no drain procedure and no
    rollback safeguards.
- **FR-2 (realtime intermediary answers):** one rule for FR-1, FR-2 and FR-3: a **Log Hub error**
  is a non-2xx response whose body parses as JSON with a numeric `statusCode` (Nest's default and
  `HttpExceptionFilter` always send it, older servers included); anything else is an
  **intermediary** answer. The upload-side `isEncodingRejection` is aligned to the same rule.
  - Log Hub 401/403/404 keeps today's behaviour (revoked key / older server without the route).
  - Intermediary 400/401/403/404 to the first send of a batch → FR-1 resend in the other encoding.
  - Intermediary 401/403/404 to that resend too (both encodings refused) → the batch is dropped and
    counted in `droppedLines` (its lines are still in the chunk files); it is never requeued. The
    channel keeps running with its existing backoff; other sessions' batches keep flowing.
  - After 10 consecutive intermediary answers the channel is disabled for `RT_DISABLE_MS` with its
    own reason "blocked by an intermediary" (never "API key rejected"), so a permanent proxy/SSO
    block does not hold a queue in memory for days.
  - Logging: at most one intermediary line per channel per status per hour in `receiver.log`;
    the response snippet is one line, control characters escaped, at most 200 bytes.
- **FR-3 (permanently blocked chunk):** a chunk (or a slice of a chunked upload) whose send gets an
  intermediary 401/403 is resent once in the other encoding in the same attempt — a plain
  intermediary 403 falls back to gzip even when the run's `gzipUnsupported` latch is set; only when
  both encodings got an intermediary 401/403 is the chunk marked blocked. Every later retry again
  tries both encodings.
  - **Record:** a separate per-repo file of blocked records (chunk path, reason, status, snippet,
    attempts, next attempt time) — never `.claude-logs.sent` / `.sent.v2` (a size entry there means
    "uploaded" and the chunk would be deleted). Written once per run, atomically (temp file +
    rename); a missing or corrupt file means "no records". Records whose chunk file no longer exists
    are dropped on each run.
  - **Backoff:** exponential per chunk, capped at once per 24 h, on **every** upload path (Stop,
    `--run-job`, `--otel-sweep`, SessionEnd flush). The receiver's `hasPendingChunks` ignores
    chunks whose next attempt is not due, so the minute sweep does not start a process for them; a
    sweep with nothing due exits quietly.
  - **Per-run bound:** at most 20 blocked chunks are attempted per run, earliest due first. When the
    backoff resets (hook version or server URL change) every record gets a randomly spread next
    attempt time within the next 24 h, never "now", so a hook rollout causes no burst.
  - **Run outcome:** attempting or skipping a blocked chunk counts as neither retryable nor
    permanent in the run result, so the upload job never lands in `failed/` and never keeps the
    receiver alive because of it.
  - **Prune:** `pruneOtelDir` never deletes a chunk that has a blocked record, except under the
    disk guard below.
  - **Disk guard (breakage guard, far above honest use):** blocked chunks of a repo are kept up to
    1 GB in total and 90 days of age; beyond that the oldest are deleted. Every such deletion is
    written to `hook.log` and named in the recommendation ("N blocked chunks (X MB) deleted — limit
    reached").
  - **Visibility:** one summary line per run in `hook.log` ("blocked: n chunks, x MB, k attempted",
    one snippet) and a hook recommendation naming the count and total size of blocked chunks. It is
    computed only in upload runs, never at SessionStart, and cleared when the count is 0. Blocked
    chunks stay local to the hook; the server is not told.

Part A — server:

- **FR-4 (record failed OTEL chunks):** the upload queue logic is unchanged (failed rows, warnings,
  `failedUploads` feedback and `deleteHealedFailedRows` work as today). In addition the server keeps
  one record per `claude-otel` queue row that became `failed`.
  - **Paths:** the ingest error catch in `processRow`, the content-hash mismatch path and the lease
    quarantine `UPDATE`. Rows failed with `UPLOAD_FULL_REASON` and rows of a tombstoned session are
    not recorded.
  - **Write:** an insert-only record keyed by the queue row id (`user_id`, `session_id` string,
    `upload_queue.id`, reason, time), `ON CONFLICT DO NOTHING`; on the quarantine path a
    data-modifying CTE on its `UPDATE … RETURNING`. No read-modify-write counters. A failure to
    write the record never fails or blocks the queue update.
  - **Reprocess:** when the admin reprocesses a failed row and it completes, its record is deleted.
  - **Cleanup:** no foreign key to `sessions`; `user_id` references `users` with `ON DELETE
    CASCADE`. Records are deleted in `purgeSessionChildData` (covers hard delete, retention and
    repository removal) and listed in the leftover-data check of `deleted-session-cleanup.service.ts`.
    A throttled sweep deletes records older than 30 days whose session row does not exist.
  - Export / import does not carry these records.

Part B — explain incomplete telemetry:

- **FR-5 (coverage facts, server):** a new route `GET …/repositories/:repoId/sessions/:sessionId/otel-coverage`
  with the same access guard and team scope as the sessions list route; the sessions list route and
  `costBreakdown` are unchanged.
  - **Data:** new nullable columns on `session_request_ids` — call time, model and the token fields
    per request id — filled by the existing `session_stats` writer for new and re-uploaded data
    only; no forced re-extraction. Cost is computed at read time with the same pricing function and
    root price date as `costBreakdown` (never stored). The migration sets `lock_timeout`.
  - **No facts unless complete:** if any `session_request_ids` row of the tree has a NULL call time,
    or the tree has no request ids, the route returns no coverage facts (the hint stays as today).
  - **OTEL start** = the earliest `otel_calls.event_time` of the root (confirmed or not), never an
    ingest time.
  - **Facts** (disjoint):
    - `transcriptCallsMissingFromOtel`: count and cost of transcript API calls with no confirmed
      OTEL call, split into `beforeOtelStart` and `afterOtelStart`;
    - `otelStartedLate`: set only when `beforeOtelStart` is non-empty and `failedOtelChunks` is 0,
      with the OTEL start and the first transcript API call time;
    - `unconfirmedRealtimeCalls`: count and cost of realtime-only calls no chunk confirmed — a subset
      of `afterOtelStart`, never added again;
    - `failedOtelChunks`: FR-4 records of the tree whose `user_id` is the tree owner's.
- **FR-6 (mismatch hint, client):** the session header, Summary and Info hint fetch FR-5 lazily and
  show today's text while it loads, when the route is absent (older server) or when it fails.
  - Coverage reasons are shown only when calculated cost > telemetry cost, with numbers — e.g.
    "OTEL started at HH:MM, T after the session; N calls ($X) before that are not in telemetry", or
    "N calls ($X) are missing from telemetry; M realtime calls ($Y) were never confirmed; K OTEL
    chunks failed on the server". When chunks failed, the first-calls gap is worded neutrally
    ("telemetry is missing for the first N calls") instead of "OTEL started late".
  - When the missing cost matches `calculated − telemetry` within the existing tolerance
    (`COST_MISMATCH_TOLERANCE_USD` / `_RATIO`), the hint says the calculated cost is the one to trust.
  - The unknown-model / outdated-price reasons stay.

  ![Cost mismatch hint with telemetry-coverage reasons](wireframes/cost-mismatch-coverage-hint.svg)
- **FR-7 (stale "may still change", client + server):** session scope only (the repository / team
  notices are unchanged).
  - Condition: the session is not live, `realtime.active` is false, and the last realtime call is
    more than 24 h old (past the FR-3 backoff cap). The earlier clause "the last chunk arrived after
    the last realtime call" is dropped: in shape A (chunks stop mid-session, realtime goes on) it
    never holds, so an ended session would say "may still change" forever. (Planner's choice on
    2026-12-10 while the owner was unavailable — to be confirmed by the owner.)
  - Copy: the unconfirmed calls "have not been delivered by the hook's regular upload so far" and
    the user should check the hook's failed uploads — no claim that the figures will never change.
  - The session OTEL route gets an optional `realtime.unconfirmedCostUsdMicros`; without it the
    notice shows no "($…)".

  ![Realtime notice on an ended session](wireframes/otel-realtime-notice-ended.svg)

Cross-cutting:

- **FR-8 (backward compatibility):** every new response field is optional; a new client works
  against an older server (no coverage route → today's hint) and an older client against the new
  server. Older hooks gain FR-4..FR-7 without updating; the new hook works against an older server.
  A server rollback leaves FR-4 records and the new columns unused, nothing breaks.
- **FR-9 (show, don't limit):** every reason shown names what the user can do (e.g. "set up OTEL
  before starting a session", "check the hook's failed uploads"); the only hard limit (FR-3 disk
  guard) is shown when hit.

## Acceptance Criteria

- [ ] FR-1: a realtime batch whose gzip POST returns a non-JSON 403 is resent plain and accepted,
      and a small plain batch with trigger content (e.g. `UNION SELECT`) that returns a non-JSON 403
      is resent gzipped and accepted; later batches to that channel use the encoding that passed
      until the latch expires after 1 h (algorithm rows in the realtime / upload algorithm docs).
- [ ] FR-2: an intermediary 403 to both encodings of a realtime batch drops only that batch (counted in
      `droppedLines`), does not disable the channel for an hour on the first occurrence and does not
      discard other sessions' queues; after 10 in a row the channel is disabled with the reason
      "blocked by an intermediary". A JSON 401/403 from Log Hub still disables realtime as before;
      `receiver.log` gets at most one intermediary line per channel per status per hour.
- [ ] FR-3: a chunk a WAF blocks only plain is delivered gzipped in the same run (also with the
      `gzipUnsupported` latch set); a chunk a WAF blocks both gzipped and plain gets a blocked record (not in the upload
      manifests), survives the prune past `otelRetentionDays`, is retried with backoff on Stop and
      sweep alike (the sweep does not start a process for a not-yet-due chunk), at most 20 per run,
      does not move the job to `failed/`, and shows in the hook recommendation with count and size;
      over 1 GB / 90 days the oldest are deleted and that is logged and shown.
- [ ] FR-4: a failed `claude-otel` row followed by a successful upload of the same session leaves
      one FR-4 record although the failed row was healed away; a quarantined row is recorded once;
      a reprocessed row that completes has no record; deleting the session deletes its records;
      `upload-full` rows are not recorded; upload answers, `failedUploads` and healing are unchanged.
- [ ] FR-5: the new route returns, for a fixture of shape B, `otelStartedLate` with both times and
      the missing calls' count and cost; for shape A, the missing calls, the unconfirmed realtime
      calls and the failed chunks; for a fully covered session zero / absent facts; for a tree with
      a NULL call time, no facts. Contract registry: a new row for the route (owner, team member,
      restricted manager).
- [ ] FR-6: the cost hint of such sessions shows the coverage reasons with numbers; with telemetry
      > calculated, or against an older server, it shows today's text.
- [ ] FR-7: a session whose realtime calls are unconfirmed and whose realtime has been silent over
      24 h no longer says "totals may still change"; a session idle for 15 min still does. The
      session OTEL route's contract row covers the optional field; existing `s-otel-01` notice
      assertions keep passing.
- [ ] FR-10: against the new server the hook sends zstd after the first advertised response and
      the server ingests it (also with `Content-Encoding` stripped); a WAF that blocks zstd makes the
      hook step down to gzip, then plain; against an older server (no header) the hook sends gzip;
      a zstd bomb is cut off with 413.
- [ ] FR-11: a gzip, a zstd and a plain upload (single, append and chunked with mixed slice
      encodings) are staged as received and ingested byte-exactly by the worker; a body declaring an
      inflated size over the limit gets a synchronous 413 and a gzip-declared plain body a
      synchronous 400; a bomb that lies about its size is answered 201 and then fails its row as
      `file` with a warning; rows staged plain before the upgrade are still ingested; the admin
      staged-file download returns the plain body; no staged file remains after a row completes,
      heals, expires or its session is deleted.
- [ ] FR-8: an older hook (3.7.x) against the new server and the new hook against an older server
      both keep working (scenario step).
- [ ] Performance: `npm run perf` shows no read more than 20 % slower; the sessions list query is
      unchanged.
- [ ] Hook version bumped (PATCH), installer rebuilt and the dogfooded copy refreshed per
      `.claude/rules/hook.md`.

## Steps to Reproduce

1. Put Log Hub behind a proxy / WAF that answers a non-JSON 403 to gzip-encoded POST bodies (or to
   bodies matching a content or size rule).
2. Run a Claude Code session with the hook's shared OTEL receiver and realtime enabled, producing
   realtime batches over 8 KiB.
3. Make the server ingest of one `claude-otel` chunk fail (e.g. a content-hash mismatch), then let a
   later chunk of the same session upload successfully.
4. Open the session: compare the cost tooltip with the transcript.

**Expected:** realtime falls back to plain and keeps flowing; blocked chunks are reported, retried
with backoff and bounded on disk; the failed OTEL chunk is recorded on the session; the cost hint
says telemetry is incomplete, by how much and why.
**Actual:** realtime switches off for an hour with "API key rejected" and drops its queue; blocked
chunks retry silently on every Stop and every minute; the failed OTEL chunk row and its staged file
are deleted as "healed" with no trace; the cost tooltip shows a bare mismatch.

## Common sense considerations

- Which defect hit the observed installation is not investigated in this task; all three are fixed.
- The server does not re-ingest a failed OTEL chunk: transient errors are already retried (`UPLOAD_QUEUE_MAX_ATTEMPTS`).
- Failed OTEL chunks are recorded, not kept as failed rows: keeping them would break upload-answer warnings, the `failedUploads` feedback of hooks in the field and queue cleanup.
- FR-5 lives on its own per-session route; list routes (hot paths) are untouched.
- FR-5 stores tokens, not cost, so prices are always current; occasional stale or missing facts for a few sessions are accepted.
- FR-5 per-call data is stored for new data only; no forced re-extraction of every session (heavy on small installs).
- WAF-blocked chunks stay local to the hook; FR-6 names only chunks that failed on the server.
- One "Log Hub error" rule (JSON with numeric `statusCode`) for every hook upload path.
- Untranscribed agents (OTEL calls of an agent whose transcript never arrived) are out of scope: reclassifying them touches budgets, workflow cost, two classifiers and hot cost queries.
- Task docs carry no data from any real installation; fixtures use the synthetic shapes A and B.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

**2026-12-10:** Merged in the separately scratched `2026-12-10-otel-coverage-hint` (closed as a
duplicate of this task) — Part B. Its Part C (untranscribed agents counted as sub-agents) was
dropped after a breakage review.

**2026-12-10:** A WAF probe (`research/waf-probe.md`) showed a WAF that blocks plain bodies by
content and passes them gzipped, so FR-1..FR-3 now resend in the other encoding in both directions.
