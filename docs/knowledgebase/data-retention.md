---
type: "Reference"
title: "Session Data Retention"
description: "Automated session retention/purge job: config env vars, eligibility rules, purge mechanics, audit trail, the M2M log step, the personal access token steps, and the hook-side project-local OTEL file prune."
tags:
  - retention
  - sessions
  - scheduler
  - hooks
generated: { by: "claude-code", at: "2026-12-25T15:30:00+04:00" }
---

# Session Data Retention

## Purpose

`SessionRetentionService` is a background scheduler that permanently ("hard") deletes
old session data so the database doesn't grow unbounded. It is configured
entirely via environment variables; the admin "Data Retention" tab only displays the current
setting and session-age stats (read-only, see Related).

**Location:** `server/src/sessions/session-retention.service.ts`
**Registered in:** `server/src/sessions/sessions.module.ts`

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `SESSION_RETENTION_DAYS` | `30` | Root sessions whose earliest log row is older than this many days become eligible for purge. Also the retention of dead personal access tokens and of their usage counts ([below](#personal-access-tokens)) |
| `SESSION_RETENTION_CHECK_INTERVAL_MS` | `1800000` (30 min) | How often the scheduler ticks and checks for eligible sessions |
| `SESSION_RETENTION_PURGE_BATCH_SIZE` | `200` | Max root sessions purged per tick, so one tick's work stays bounded even after a large backlog (e.g. first deploy) |
| `M2M_LOG_RETENTION_DAYS` | `365` | Records of the M2M log (`m2m_log`) older than this are deleted in the same tick, by `M2mLogService.deleteExpired()`; the step has its own error handling, so it runs even when the session purge fails |

The three `SESSION_*` variables fall back to their default via `Number(process.env.X) || default` if unset, empty, or
non-numeric — there is no required configuration. Renamed from `SESSION_RETENTION_INTERVAL_MS` /
`SESSION_RETENTION_BATCH_SIZE` to the current names with no backward-compatible fallback: a
deployment still setting the old names silently falls back to defaults instead of erroring.

**Read timing** (`SessionRetentionService`):
- `SESSION_RETENTION_CHECK_INTERVAL_MS` is read once in `onModuleInit()` to size the
  `setInterval(...)` call. Changing it requires a process restart — re-reading it inside `tick()`
  cannot resize an already-created interval.
- `SESSION_RETENTION_DAYS` and `SESSION_RETENTION_PURGE_BATCH_SIZE` are read fresh on every tick,
  so changing them takes effect on the next firing without a restart.

Defined in `server/.env.example` under "Session retention cleanup".

## Eligibility

A root session (`parent_session_id IS NULL`, `deleted = false`) is purged when its earliest
`logs.created_at` predates `now() - SESSION_RETENTION_DAYS days`. Notably:

- A root session with **zero log rows** has no earliest-log signal to test against, so it is
  excluded from the eligibility query (an inner join against `logs`).
- An **already soft-deleted** session (`deleted = true`) is excluded — the eligibility query
  requires `deleted = false`, so a session a user already deleted is never a retention candidate
  regardless of how old its data is.
- Eligible roots are processed oldest-first, up to `SESSION_RETENTION_PURGE_BATCH_SIZE` per tick.

### OTEL-only roots (2026-10-30 otel-tabs-traces, DD-25)

The hook `2.29.0`+ realtime channel (`POST /api/v2/otel-realtime`, see
[`otel-tabs.md`](otel-tabs.md)) can create a root session that has OTEL rows but no `logs` row
at all — e.g. a session whose transcript upload never arrived. The `logs`-based query above can
never see such a root, so `hardPurgeExpiredSessions()` runs a **second, additive query** only when
the first one returned fewer than `batchSize` roots:

- `parent_session_id IS NULL`, `deleted = false`;
- `NOT EXISTS` any `logs` row of the session;
- `otel_session_state.created_at < cutoff` (the time the first OTEL data of the root arrived);
- oldest first by `otel_session_state.created_at`, filling the rest of the batch.

Those roots go through the same per-root purge loop below. The existing `logs`-based query is
unchanged. An OTEL-only root that later receives a `logs` row simply moves to the first query.

**Admin stats.** `getRetentionStats()` (`GET /api/v1/admin/retention`) returns an additive
`otelOnlySessions` count: non-deleted roots with an `otel_session_state` row and no `logs`
row. They are not part of `totalSessionCount` / `dailySeries` (both are `logs`-based). The
admin Data Retention tab shows the count as the **OTEL-only Sessions** card
(`data-testid="retention-otel-only-sessions"`).

## Purge mechanics

For each eligible root, `SessionsService.hardPurgeExpiredSessions()` (`server/src/sessions/sessions.service.ts`):

1. Walks the session tree (`getDescendantSessionIds` with `includeDeleted: true`, since the
   descendant walk otherwise stops at deleted sessions) to find all descendants.
2. Splits descendants into still-active vs. already individually soft-deleted — only active ones
   get their child data captured/purged; an already soft-deleted descendant's data is already gone.
3. In one transaction per root (so one bad root can't roll back roots already purged earlier in
   the same tick): writes a `deleted_session_log` audit row per active session (`deletedByUserId:
   null` marks it as an automated purge, not a user action — see `docs/knowledgebase/db-tables.md`
   § `deleted_session_log`). Since 2026-11-23-session-logs-streaming (DD-29) the row also carries
   `owner_user_id` (read from `logs` before the purge) and `repository_url`, so it is a tombstone
   that account deletion and repository removal can clear ("fresh start"). It then deletes child
   data (`session_stats`, `session_call_tokens`,
   `session_costs`, `user_favorite_sessions`, `session_file_stats`, `session_okf_access` (step c2),
   `session_tags`, `team_repository_session_matches`, `logs`, queued `upload_queue` rows, the DD-28 survivor tables (step 0b,
   below), `turn_end_advisor_runs` of the session ids, and — step 0 — the OTEL facts tables, see
   below), then hard-deletes
   the `sessions` rows themselves — root and every descendant (including any already-soft-deleted
   one, whose bare row is still hard-deleted even though its data was already purged).
4. Per-root failures are logged and skipped; the loop continues with the remaining roots in the
   batch.

### OTEL facts tables (step 0)

`purgeSessionChildData()` starts by deleting the OTEL-tab rows of the session ids
(2026-10-30 otel-tabs-traces, DD-25), in this order:

1. `otel_session_state` **first** — every OTEL writer (realtime ingest, projection drain,
   reclassification, cleanup) takes that row `FOR UPDATE` before its `sessions.deleted` check
   (DD-2 lock order in [`otel-tabs.md`](otel-tabs.md)), so the delete waits for a running writer,
   and a later writer finds no row (or `deleted = true`) and writes nothing;
2. `otel_calls`, `otel_spans`, `otel_cost_buckets`, `otel_reclass_queue`.

All five tables also cascade on a hard delete of `sessions`, but a soft delete keeps the
`sessions` row, so the explicit deletes are what clears them on soft delete.

### Survivor tables (step 0b, DD-28)

Since 2026-11-23-session-logs-streaming the purge also deletes the tables that used to survive a
soft delete until the hard delete cascaded them: `logs_otel` (the raw chunks), `otel_api_calls`,
`session_request_ids`, `session_tool_stats`, `session_harness_usage`, `session_changed_paths`,
`session_cause_stats`, `session_attribution`, `session_attribution_runs`,
`session_prompt_watermark`; and (step f2) `turn_end_advisor_runs` by the `session_id` string,
which has no FK and so never cascaded at all. `upload_queue_measurements` is kept.
`DeletedSessionCleanupService` purges the survivors of sessions deleted before this change and
deletes live sub-agents left under a deleted parent (see `db-tables.md` § soft delete).

**Tombstones and fresh start.** A deleted session's `deleted_session_log` row blocks every later
upload of it or its descendants (`SessionTombstoneService`), also after the retention purge
removed the `sessions` row. Account deletion clears the user's tombstones (by `owner_user_id`) and
admin / team repository removal clears the repository's (by `repository_url`), hard-deleting their
`deleted` sessions rows too. Audit rows written before migration 0096 have neither
`repository_url` nor (for retention) `owner_user_id`, so a repository or account deletion does not
clear them — an accepted limitation.

**Deleted-session cleanup.** A session soft-deleted while an older server build (one that does not
know these tables) was running keeps its OTEL rows. The projection drain
(`OtelProjectionService`, step 5) deletes the OTEL rows of up to `OTEL_CLEANUP_BATCH` = 50 such
roots per tick, found through `otel_session_state` joined to `sessions.deleted = true`. A realtime
batch for a soft-deleted session is answered `200 { ignored: 'deleted' }` and stores nothing.

**Account deletion.** `AccountDeletionService` collects the user's sessions from `logs` and,
additively, the roots whose `otel_session_state.user_id` is the user and that have no `logs` rows,
so realtime-only sessions go with the account.

### Orphan harness-snapshot and OKF-snapshot cleanup

`purgeSessionChildData()` (`sessions.service.ts`, shared by soft delete, hard delete, admin family
delete and this retention job) ends with two more steps, after the child-data deletes above and
before the `sessions` rows themselves are removed:

- **g.** Clears `sessions.harness_snapshot_id` and `sessions.okf_snapshot_id` to `NULL` for every
  session id in the batch. This must run before step h, since h's orphan test is "no session
  references this snapshot id any more".
- **h.** `deleteOrphanHarnessSnapshots(tx)` (`server/src/logs/harness-snapshot.ts`): deletes every
  `harness_snapshots` row that no `sessions.harness_snapshot_id` references any more, across **all**
  owners (`DELETE FROM harness_snapshots hs WHERE NOT EXISTS (SELECT 1 FROM sessions s WHERE
  s.harness_snapshot_id = hs.snapshot_id)`). A row is conservative to delete: it survives as long
  as any session anywhere still references its `snapshot_id`, so no owner join is needed. Then
  `deleteOrphanOkfSnapshots(tx)` (`server/src/logs/okf/okf-snapshot.ts`) does the same for
  `okf_snapshots` against `sessions.okf_snapshot_id`.

Step **c2** (earlier in the same function) deletes the session ids' `session_okf_access` rows
explicitly: the table cascades on a hard delete of `sessions`, but a soft delete keeps the row,
so without c2 the OKF tabs' access rows of a soft-deleted session would stay behind.

The same `deleteOrphanHarnessSnapshots(tx)` and `deleteOrphanOkfSnapshots(tx)` calls are also made
from the team-repo deletion path
(`server/src/teams/teams.service.ts`, step 4d), right after that path hard-deletes the `sessions`
rows that become orphaned once a repo is detached from a team (no other repo or log still
references them). Account deletion needs no explicit sweep: `harness_snapshots.user_id` and
`okf_snapshots.user_id` have `ON DELETE CASCADE` on `users`.

This is a genuine hard delete, distinct from user-triggered `deleteSession()`, which only
soft-deletes (`deleted = true`): it purges the data but leaves the `sessions` row in place.

## Personal access tokens

The same tick ends with three steps of `PatRetentionService` (`server/src/pat/pat-retention.service.ts`).
Each has its own error handling and also runs when the session purge failed. All use
`SESSION_RETENTION_DAYS`; there is no setting of their own.

1. **`markExpired()`** stamps `expired_seen_at` on tokens that are newly seen expired, and clears it on
   those that are valid again.
2. **`deleteDeadTokens(days)`** deletes tokens whose `revoked_at` or `expired_seen_at` is older than
   `days`. Expiry is checked again here, because a stamp can be left over from before the maximum was
   raised.
3. **`deleteOldUsage(days)`** deletes `pat_usage_hourly` rows older than `days`.

**Why a stamp and not the expiry itself:** the expiry depends on the maximum lifetime in force. Counted
from it, a maximum lowered by mistake would delete old tokens within one tick. With the stamp the admin
has `SESSION_RETENTION_DAYS` to raise it again.

Deleted counts are logged. `GET /api/v1/admin/pat/usage` cuts `from` to the same period, and the user's
and admin's lists show dead tokens until step 2 deletes them. Rules of the token itself:
[public-api.md](public-api.md).

## Tests

Covered by S-SLIFE-08 (`tests/scenarios/sessions/s-slife-08.spec.ts`): the stand ticks the retention
scheduler every 50 ms and makes sessions old with `shiftSessionTree`. The former jest specs were deleted on 2026-10-16 (CLAUDE.md → "Test policy").

## Client-side: the project-local OTEL prune (hook `2.3.0`+)

Separate mechanism, separate machine, separate config — this one runs **in the hook**, on the
developer's disk, and never touches the database. It exists because `otel-receiver.js` writes a
`<telemetryDir>/otel/<session-id>.jsonl` file per session that nothing else would ever clean up.

- **Where:** `pruneOtelDir()` in `send-logs-hook.js`, called at the end of `runUpload()` on the
  `Stop`/`Interrupt` path — i.e. after the same run has already uploaded those files.
- **Config:** `otelRetentionDays` in `.artisyn/config/log-hub.json`, default `7`; `0` means "use the
  default". The whole pass (collection *and* prune) is skipped when `otelEnabled` is `false`.
- **Rule:** delete every `*.jsonl` in that directory whose `mtimeMs` is older than
  `retentionDays × 86400000`, plus any **zero-byte** `*.jsonl` regardless of age — `listJsonlFiles()`
  filters empty files out of the upload pass, so without this they would never be reconsidered.
  The current session's own file is never deleted. Neither is a chunk the run failed to upload, nor
  a chunk with a record in `<otelDir>/otel-blocked.json` (blocked by a WAF or proxy in every
  encoding), whatever its age.
- **Blocked-chunk disk guard:** the only thing that deletes a recorded blocked chunk. Per repo, it
  deletes records older than 90 days and, oldest first, records beyond 1 GiB in total, each with an
  `otel blocked: deleted …` line in `hook.log` and named in the `otel-chunks-blocked`
  recommendation. Rules: [algorithms/hook-otel-blocked-chunks.md](algorithms/hook-otel-blocked-chunks.md).
- **Locking:** none of its own. It runs inside the `acquireUploadLock(telemetryDir, …)` that
  `main()` already holds, and the otel directory lives inside `telemetryDir`, so it is already
  serialised against a concurrent `prompt-upload-hook.js` run of the same project.
- **Failure handling:** each unlink is individually `try/catch`ed (a Windows file lock on one file
  must not abort the sweep) and one summary
  `otel prune: deleted=… kept=… failed=… retentionDays=…` line is written to `hook.log`.

Note the asymmetry with the server side above: pruning a local `.jsonl` file does **not** remove the
records from the hub. They were already uploaded, and on the server they are ordinary `logs` rows
(`logs_otel` chunks, plus the OTEL-tab tables projected from them), subject only to the global `SESSION_RETENTION_DAYS` purge, which is
log-type-agnostic. Lowering `otelRetentionDays` only shortens how long the raw files linger on disk.

See `docs/knowledgebase/otel-receiver.md` for the directory layout and
`docs/knowledgebase/hook-installation.md` § "OTEL settings" for the config keys.

## Related

- `docs/knowledgebase/db-tables.md` § `sessions`, § `deleted_session_log` — schema-level detail on
  the columns this service reads/writes.
- `client/src/viewer/pages/admin/tabs/AdminDataRetentionTab.tsx` (+ `DataRetentionChart.tsx`) — the
  admin "Data Retention" tab that surfaces the current retention setting and session-age stats.
