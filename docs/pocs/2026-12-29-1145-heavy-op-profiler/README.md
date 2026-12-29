---
type: "PoC"
title: "Profiling mode: N+1, repeated file reads, CPU vs database time, slow tabs"
description: "A preload probe on the unchanged server and an init script in the unchanged client count queries, file passes, CPU and database time per unit of work; cost 3-4 % (6 % at most with exact CPU), and it found real anti-patterns at once."
tags:
  - performance
  - observability
  - database
  - client
generated: { by: "claude-code", at: "2026-12-29T12:05:00+04:00" }
---

# PoC: profiling mode for heavy operations

**Task:** none yet; this PoC is the input for one.

## Questions

1. Can one mechanism count, per API call, parsed file and background job: queries by shape, file
   reads, database time, CPU time?
2. Is it cheap enough to stay on all the time in one installation?
3. Can the same be done for the session tabs in the browser?
4. Does today's SQL log already answer any of this?

## Result

**Yes to 1-3. The SQL log answers only a part.**

### Cost

Three servers side by side, each with its own database, the same requests in turn (medians; 300
requests per route, 8 uploads of 5 MB; one run).

| Probe | Session list | Spend | Log parts | `auth/me` | Ingest of 5 MB |
|---|---|---|---|---|---|
| off | 10.58 ms | 11.52 ms | 8.95 ms | 1.97 ms | 1271 ms |
| `thread` | 10.96 ms | 11.85 ms | 9.22 ms | 2.05 ms | 1300 ms |
| `hooks` | 11.15 ms | 12.07 ms | 9.52 ms | 2.09 ms | 1320 ms |

`thread` reads the CPU clock of the thread and is right only for a unit that ran alone. `hooks`
(`async_hooks`) is right under parallel load too and also gives the longest blocking slice.

### What it found on synthetic data

| Where | Finding |
|---|---|
| Extraction thread, `claude-derived` | The transcript is read and parsed 6 times: 30 MB for a 5 MB file |
| Ingest of one transcript | The staged file is read twice; about 80 queries, none repeated more than 7 times |
| OTEL projection tick | N+1: up to 254 queries, five statements repeated 50 times each (one transaction per session) |
| API routes | No N+1; 3 to 30 queries a call, database time is most of the wall time |
| Session tabs (5 MB session) | Blocking of 300-500 ms in Logs, Raw logs, Context usage and Call tree, which put 51,000-78,000 DOM nodes on the page |
| Cold page load | `GET /repositories/:id/sessions` is sent twice |

### What the SQL log can and cannot do

`sql-log-report.js` groups `sql-*.log` by `callUuid`. It finds N+1 and slow routes without any change
to the server, but:

- it misses every query of a transaction: only `pool.query` is wrapped, a transaction uses
  `client.query`;
- background work has no context, so its lines cannot be split into jobs;
- there is nothing about files, CPU or rows.

It still showed one anti-pattern class worth a rule of its own, **idle work**: a background query that
runs on every tick of every worker and never changes a row. `enqueueIdleRoots()` does so
once there are finished sessions with provisional OTEL calls and no `session_request_ids`: they stay
candidates for ever.

### Traps

- A timer created inside a request keeps the request's context for ever. The session store's cleanup
  timer looks like an N+1 of a random static file. A unit must stop counting when it ends.
- `pg-pool` calls a waiting `connect` callback in the context of whoever released the connection. It has
  to be bound with `AsyncResource`.
- The browser reports a long frame late. Match it to a tab by its start time, not by its arrival.
- `process.threadCpuUsage()` moves in steps of about 16 ms on Windows; use the `hooks` numbers there.
- In the production client every function name is minified, so a frame can be blamed on a tab, not on a
  function.

### Not covered

- The probe patches the server from outside and needs the unbundled build. In the product the same
  points are wrapped in the code: `DatabaseModule`, the HTTP middleware, `processRow`, the ticks,
  `FileLineSource`.
- Cluster mode, real browsers of users, transcripts over 5 MB, the size of the stored statistics.
- The number of times the client walks the log lines: it needs a counter in the parser.

## How to run

Needs `npm run build` in `server/`, `npm run build:perf` in the repository root, `curl`, a root `dist/public`,
Playwright and a PostgreSQL. `DATABASE_URL` is the server's; the scripts replace the database name
with their own (`poc_profiler`, `poc_ovh_*`).

```bash
cd docs/pocs/2026-12-29-1145-heavy-op-profiler
node sql-log-report.js <dir with sql-*.log>
DATABASE_URL=<…> node run-perf.js thread <work dir>
node report.js <work dir>/probe-thread.jsonl
DATABASE_URL=<…> node overhead.js <work dir>        # databases poc_ovh_off, poc_ovh_thread, poc_ovh_hooks
DATABASE_URL=<…> node browser-probe.js <work dir>   # after overhead.js, uses its poc_ovh_off
```

Create the databases empty first and drop them afterwards; `run-perf.js` writes to and cleans up its own.
