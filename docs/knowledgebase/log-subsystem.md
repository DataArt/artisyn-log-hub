---
type: "Reference"
title: "Server Log Subsystem"
description: "The server's own operational logging (not telemetry/session logs): pino app and SQL loggers, daily and size-based file rotation, log-safe URL text and aggregated anonymous 401/404 lines, hourly retention sweep (days + size cap), the Admin Panel Error Logs tab and Logs Archive download."
tags:
  - server
  - logging
generated: { by: "ai:claude", at: "2026-12-23T20:30:00+04:00" }
---

# Server Log Subsystem

Reference for the server's own **operational** logging (pino, file rotation, the Admin Panel's
Error Logs / Logs Archive features). This is distinct from the product's telemetry/session logs
(Claude Code hook events ingested via `/api/v2/logs` — the only upload route since v1 was
removed, see `hook-api-versioning.md`, `session-log-view.md` and
`db-tables.md`) — "log" here means "what the NestJS process writes about itself."

## Two independent pino loggers

Both live under `server/src/common/` and are self-contained by design (day-tag/instance-suffix
logic is intentionally duplicated rather than shared):

| Logger | File | Writes to | Used via |
|---|---|---|---|
| App logger | `app-logger.ts` | `logs/app-YYYY-MM-DD[-iN].log` | `AppLogger` (NestJS `LoggerService`), passed to `NestFactory.create()` in `main.ts` — all internal NestJS log calls go through it |
| SQL logger | `sql-logger.ts` | `logs/sql-YYYY-MM-DD[-iN].log` | `logSqlQuery(sql, durationMs, error?)` — every query (`info`), slow queries over `SLOW_QUERY_THRESHOLD_MS` (`warn`), and query errors (`error`) |

**Suppressing routine noise:** prefix a query's SQL text with `NO_LOG_MARKER` (`/* no-log */`,
e.g. `` sql`${sql.raw(NO_LOG_MARKER)} UPDATE ...` `` in a drizzle template) to skip its `info`-level
"SQL query" line — used by `UploadQueueSchedulerService`'s per-tick lease-reclaim and claim
queries, which would otherwise flood the SQL log every second. `warn`/`error` logging for the same
query still fires regardless of the marker (`isNoLogQuery()` checks it only in the `info` branch).

**Rotation:** a custom `DailyRotateStream`-style `Writable` (not `pino-roll` — its transport
workers don't run inside `ncc` bundles) opens a new file once the calendar day changes
(`computeDayTag()`). The **app** logger's stream also rotates by size (FR-32 of the 2026-12-04
public-deploy hardening): once the current file reaches `LOG_FILE_MAX_MB` (default 50, clamp
1…1024, resolved by `resolveLimit` in `common/secure-config.ts`), writing moves on to
`app-YYYY-MM-DD[-iN].<part>.log` (`computeAppLogFileName(date, part)`, part 1, 2, …). The SQL logger
is daily only. The app logger also multistreams to `pino-pretty` for colourised stdout.

**Caller-controlled text is made log-safe** (FR-32, `common/anonymous-error-log.ts`):
`safeLogText()` cuts a URL or message at 512 characters (`…(+N)` marker) and escapes control
characters (C0, DEL, C1, U+2028/9) as `\xNN` / `\uNNNN`, so a request cannot forge or split lines.
`HttpExceptionFilter` uses it for every logged URL. **Anonymous 401/404** answers (no session) are
not logged one per request: a `bounded-counter` per worker aggregates them into one summary line per
60 s window with a sample URL. The failed-API-key throttle logs the same way (one line per
10-minute window, `… most from <source> (<n>)`), and the Cognito callback logs an OAuth `error`
value only through the error-code allow-list. Account and sign-in security events are one masked
`security event <kind> …` warn line each (`common/security-event-log.ts`; see
[authorization-and-authentificaiton.md](authorization-and-authentificaiton.md) § "Security event logging").

**Requests with a personal access token** (`PatRequest`, `server/src/pat/pat.middleware.ts`) are the only
API requests logged one line each: token id, user id, method, path without its query, status, and
`(client disconnected)` when the answer was not finished. A token that a caller put into the path is
masked. Requests with an unknown token are only summed up by their throttle (`PatThrottle`).

**Worker instance suffix:** in a cluster worker, `computeInstanceSuffix()` reads
`NODE_APP_INSTANCE` (the 0-based worker slot index the cluster primary sets on `cluster.fork()`) and
appends `-i<N>` so parallel workers don't interleave writes into one file. A restarted worker is
re-forked into the same slot, so it keeps writing to the same `-i<N>` file rather than starting a new
series. Empty/unset in local dev (single process) and in the cluster primary itself.

**Retention:** `LogRetentionService` (`server/src/log-retention/`) sweeps `logs/` at bootstrap and
then every `LOG_RETENTION_CHECK_INTERVAL_MS` (default 1 h), in every cluster worker (idempotent,
`ENOENT` ignored). It keeps `LOG_RETENTION_DAYS` (default 5) days of `app-*` logs,
`SQL_LOG_RETENTION_DAYS` (default 3) days of `sql-*` logs, and deletes the oldest until all of them
fit `LOG_RETENTION_MAX_MB` (default 100); size-rotated `.N` files count as files of their day;
today's files are never deleted, other files in `logs/`
are ignored. The exact rules are the algorithm doc
[algorithms/log-retention.md](algorithms/log-retention.md). A file a worker still holds open on
Windows (yesterday's, before that worker's first write of the new day) may fail to unlink — it is
retried on the next tick.

## Admin Panel features built on top of these files

### Error Logs tab
- `GET /api/v1/admin/error-logs` → `ErrorLogsService.getErrorLogs()`
  (`server/src/error-logs/error-logs.service.ts`). Scans the `MAX_FILES_TO_SCAN` most recent
  `app-*.log` files by directory listing sorted on the embedded day tag (not a backward day walk,
  so other workers' `-i<N>` files are found too), keeps `ERROR` lines matching `LINE_PATTERN`
  (the fixed-width format written by `logback-formatter.ts`), returns the newest `MAX_ENTRIES`.
  A missing `logs/` directory is `{ entries: [] }`, not an error. The client tab fetches once on
  mount, no auto-refresh.

### Logs Archive download
- `GET /api/v1/admin/logs-archive` → `SystemInfoService.createLogsArchive()`
  (`server/src/system-info/system-info.service.ts`) zips the whole `logs/` directory to a temp
  file, streams it, then unlinks the temp zip.

## Gotchas

- **Today's files are never deleted.** Size rotation splits a busy day's app log into `.N` parts,
  but all of today's parts are kept, so on a very busy day the total size cap can stay exceeded
  until that day is over.
- **Where logs live.** The release kit's `docker-compose.yml` bind-mounts `/app/dist/logs` from
  `$LOG_HUB_DATA_DIR/logs`, so logs survive container recreation there. A deployment without that
  mount (an ECS task with ephemeral storage, an old dev compose file) keeps logs only in the
  container and loses them on recreation — ship stdout to the platform's log service instead
  (CloudWatch in the public AWS deployment).
- Rotation is **daily** (plus `.N` size parts for app logs), not hourly — file names carry only
  `YYYY-MM-DD`. A reference to an hourly `app-YYYY-MM-DD-HH.log` name does not match any file the
  server writes.
- **Deleting/reprocessing an `upload_queue` row does not remove its log line.** The Error Logs tab
  reads `ERROR` lines straight from `app-*.log`, independent of the `upload_queue` table's current
  state. If you manually reproduce a failure against the real dev server (e.g. POSTing malformed
  NDJSON to check how the Error Logs / Upload Queue tabs render it) and then clear or reprocess that
  row via the admin UI, the DB row disappears but the `Logger.error(...)` call already written to
  disk stays — the tab keeps showing it until the file ages out of the `MAX_FILES_TO_SCAN` window. This is
  not caused by the automated e2e suite: `test/helpers/create-app.helper.ts` builds the test app
  with the default console-only NestJS logger (no `logger: appLogger` override, unlike `main.ts`),
  so `npm run test:e2e`/`test:e2e:full` runs never write to `app-*.log` at all. Any test-fixture-
  looking `sessionId` you spot in the Error Logs tab (e.g. `v2-admin-list-*`, `v2-reprocess-*` from
  the old, now deleted, upload-queue jest spec) is therefore residue from someone manually replaying that scenario
  against the live dev server, not the automated suite.
