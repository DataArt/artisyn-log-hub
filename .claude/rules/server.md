---
paths:
  - "server/**"
---

This is a NestJS application.

# Work cycle

Follow the `adlc-lh:check-health` skill (build/lint/test commands come from
`.claude/repo_config/repo-health-checks.json`). If it is not clear whether a failure is a broken
test or an error in the code — ask the user.

# Tests

**Always run tests via `npm run test` (from `server/`) — never `npx jest` or bare `jest`.**
The server jest suite holds only doc-driven algorithm tests (`*.algo.spec.ts`). Tests come in
three kinds only (CLAUDE.md → "Test policy"): algorithm doc rows, an API contract row
(`server/test/contract/registry/`), or a step in an existing scenario (`tests/scenarios/`; a new
scenario only for a new feature). Never add `*.spec.ts` / `*.e2e-spec.ts` for server behaviour.
`npm run test` runs `jest --runInBand` with no global setup — it needs no DB and no running app.

# Notes

I do not have python, do not try to use or install.
If you need some auxiliary scripts - use nodeJS.
Use only TypeScript.

# Database migrations

Migrations live in `server/drizzle/migrations/` and run automatically on app startup via
`initializeDatabase()` (`server/src/database/database-init.ts`).

That function is the single entry point for all database setup, and it runs **before the NestJS
context is created** — `main.ts` awaits it ahead of `NestFactory.create()`, and
the contract suite's `test/contract/setup/global-setup.ts` awaits it ahead of compiling its test module. `npm run
migrate` calls the same function. Consequences to respect:

- Any new startup-time schema/data step belongs **inside `initializeDatabase()`**, as another
  sequential step — not in a NestJS lifecycle hook. A hook runs after providers are constructed,
  which is what previously let the interval-driven schedulers query tables mid-migration.
- A new non-`main.ts` entry point that boots `AppModule` must call `initializeDatabase()` first,
  or it will run against an unmigrated database.

**Add a migration**: create a new `.sql` file in `drizzle/migrations/` and add an entry to `meta/_journal.json`. Naming pattern: `NNNN_<short-description>.sql`. Then run `npm run migrations:lock` (from `server/`). Never edit a committed migration.

**Run migrations manually** (e.g. after adding a new file):
```sh
npm run migrate
```

**Reset DB and re-run all migrations from scratch** (destructive — drops public schema):
```sh
npm run migrate:reset
```
Use `migrate:reset` when the DB state is out of sync with the migration tracking table (symptom: `relation "X" does not exist` errors on startup despite migrations being marked applied).

After seeding a fresh DB, run `npm run seed` to create the debug user and API key.

After any DB related changes, check that there are relevant migrations and migrations do not delete data unless this is directly stated in requirements.

# Server logs

Logs are written to `server/logs/` (gitignored).

- **Format:** `app-YYYY-MM-DD.log` — a new file starts every day.
- **Retention:** `LogRetentionService` deletes old `app-*`/`sql-*` logs hourly — 5 days of app logs,
  3 days of SQL logs, 100 MB total by default (`LOG_RETENTION_*`, `SQL_LOG_RETENTION_DAYS`); see
  `docs/knowledgebase/algorithms/log-retention.md`.
- **Console:** colourised output is also written to stdout at the same time, prefixed with
  `[iN]` (N = `NODE_APP_INSTANCE`, the worker slot index) when running as a cluster worker, so log
  lines from different cluster workers can be told apart. No prefix in dev or in the cluster primary
  (`NODE_APP_INSTANCE` is unset outside cluster mode).
- **Logger:** `server/src/common/app-logger.ts` — wraps Pino (`pino` + `pino-pretty` for the
  console stream, plus a custom daily-rotating file stream). Passed to `NestFactory.create()`
  in `main.ts`, so all NestJS internal log calls go through it.

To tail the current log file:
```sh
# from repo root
Get-ChildItem server/logs | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | Get-Content -Wait
```

Check server/logs/ for errors when debugging.

# Endpoint map

`docs/knowledgebase/server-endpoint-map.md` is the one HTTP API article (guards, access-control
rules, cross-cutting API behaviour, a controller index and the routes with non-obvious
behaviour). Read it before adding or modifying an endpoint. Update it when a guard, an access
rule or a convention changes, a controller is added, or a route gets behaviour a reader would not
guess. It does not list every route (grep the controllers), and request/response shapes are not
documented there — keep them in the DTO / `*.types.ts` files.

# API descriptions (OpenAPI)

Every REST route you add or change has a good OpenAPI description, **written in the code**: JSDoc on
the handler, on each parameter and on every field of the response type.

- **Never edit the OpenAPI document.** `npm run build:openapi` (repo root) generates it from the code
  into `client/public/openapi/v1.json`. A wrong or missing text is fixed in the code, then the
  document is regenerated.
- **The document holds only the public API:** the GET handlers marked `@PatReadable`, which are also
  the only routes a personal access token can read. For these the command fails on a missing
  description or example. How to mark a route and the compatibility rule within v1:
  `docs/knowledgebase/public-api.md`. Read it before you change a marked handler or its response type.
- **Write for someone who sees only the API reference**, not our code or UI:
  - route: what it returns, for whom, and what is left out (access, deleted or purged data, limits);
  - parameter: format, default, and what happens when it is absent;
  - field: meaning, unit, what `null` or `0` means, and what is counted (e.g. whether sub-agent
    sessions are included).
- **No slop.** A text that only repeats the name is as bad as none: `totalCalls` — "The total calls"
  is wrong; "Tool calls of the root session and its sub-agents, failed ones included" is right. No
  filler, no guesses: read the code that computes the value first.
- **Check the texts after writing them.** A fresh subagent that did not write them compares each new
  or changed description with the code and reports the ones that are false, empty or vague. Fix them
  before the work is done.

# Performance tests

After server code changes, run performance tests:

```sh
# from server/
npm run perf
```

Ensure metrics do not degrade more than 20%. Stop and ask the user if performance degrades more than 20%.
