---
type: Test Suite
title: API vs DB contract suite (jest, world-v1)
description: npm run test:contract (server/) — a separate jest project that boots its own app in a fresh contract_<uuid> schema loaded with the deterministic world-v1 fixture, checks every route's answer against independent raw SQL via a data registry of 29 families (F01-F29) and one shared runCase, and a meta-test that fails when a router route has no registry row.
resource: server/test/contract/README.md
tags: [testing, server, jest, contract, database, registry]
generated: { by: "claude", at: "2026-12-24T01:00:00+04:00" }
---

The contract suite proves "the API answer equals what is in the database" for every HTTP route,
with SQL written by hand and never borrowed from the application. Design:
`docs/qaa-overview/scenarios/05-api-db-contract.md`. The how-to (adding a family or a row, the
row format, ground rules) lives next to the code in
[`server/test/contract/README.md`](../../../server/test/contract/README.md).

# How to run

```sh
cd server && npm run test:contract       # jest -c jest.contract.config.js --runInBand
npm run test:scenarios -- --only contract   # the same, as the runner's `contract` step (repo root)
```

Needs only Postgres. Health check `contract` (`dir server`, group `app`, 600 s, `finalOnly`).

**Database URL precedence** (`setup/global-setup.ts`, read from the env snapshot taken before the
`AppModule` import): **`TEST_DATABASE_URL` → `DATABASE_URL` → `server/.env(.local)`**. A URL from the
caller's environment overrides whatever `server/.env` loads. Set
`TEST_DATABASE_URL` to use a separate test database while `DATABASE_URL` stays the live dev DB: the
`contract_<uuid>` schemas (and the stale `contract_%` cleanup) then never touch the live DB. Usually
neither is set and `server/.env` applies.
The main `npm run test` never picks the suite up (`*.contract-spec.ts` is outside its `testRegex`).

# Pieces

| File | Role |
|---|---|
| `server/jest.contract.config.js` | jest project: main config + `testRegex: test/contract/.*\.contract-spec\.ts$` + own setup/teardown |
| `server/test/contract/setup/global-setup.ts` | `contract_<uuid>` schema (stale `contract_%` dropped), migrations, world-v1, app on a free port → `CONTRACT_BASE_URL`; temp `UPLOAD_QUEUE_DIR` / `EXPORT_IMPORT_DIR`; retention window 100 years so the January-2026 world is never purged; upload-queue worker, the two cleanup sweeps and the tool-usage rebuild drain parked (1 h ticks), the budget threshold job off (`BUDGET_CHECK_ENABLED=false`), the session part cache off (a file of an earlier row would answer for a moved body), so no background job writes inside a row's measured window |
| `server/test/contract/fixtures/world-v1.sql.ts` | raw-SQL world: 10 users (admin, owner, member, outsider, author, pending, manager, trainer, comanager = manager + ADLC trainer, disposable = a plain member the member-route write rows change), 4 API keys, teams T1 (transparent) / T2 (restricted; a pending invitation #3 sent by its manager), repos R1-R3 (+ per-user rows of R1), T1's team config of R1 in `team_repo_config` (link 1) and the owner's personal layer in `repo_config`, sessions s01-s10 with artisyn/claude bodies whose token sums match `session_stats`, pricing with past/current/future versions plus a fetched and an overridden model, failed queue rows, an open password-reset token, export/import jobs, the OKF snapshot s02 is bound to (bundle `docs/kb`, one gitignored file) with `session_okf_access` rows on the s02 -> s03 tree, Tools/MCP data (the owner's personal monitored-tools list of R1, T1's list of R1's URL, R1's `tool_wrap_status`, `session_tool_usage` rows on s01, s03, s06 and s08; every session still pending a rebuild); sequences at 1000 after load; `WORLD_V1_REFS` names for `@ref`. Reload = DELETEs in FK order (~75 ms), not TRUNCATE (~2.4 s) |
| `server/test/contract/oracle.ts` | `pg.Pool` with `search_path` = contract schema only; `q()`, whole-schema checksum, table snapshots |
| `server/test/contract/types.ts` | `ContractCase` (call row or `excluded` row), `ReadSpec`, `WriteSpec`, `FieldMap` |
| `server/test/contract/run-case.ts` | `runCase(row, ctx)`: world reset for write rows and for any row after one, real login per actor, call, status, read/write/noDb oracle, unchanged-schema guard for negative rows |
| `server/test/contract/registry/index.ts` | `FAMILIES` (F01-F29 files `registry/f<NN>-<family>.ts`), `casesOf`, `registryRoutes` |
| `server/test/contract/registry/oracle-sql.ts` | shared hand-written SQL: own / tree session cost, the listed root sessions of a repository, ISO timestamps in jsonb, the lines of a body wherever it is stored (`logBodySql`), the move of bodies to blocks (`moveBodiesSql`) |
| `server/test/contract/f<NN>.contract-spec.ts` | one `it.each` per family (F09 also drops a staged queue file into the temp `UPLOAD_QUEUE_DIR`) |
| `server/test/contract/routes.contract-spec.ts` | meta-test: routes from Nest metadata and from the Express 5 router stack must agree; router ⊆ registry; registry ⊆ router; rows well-formed |

No file in `oracle.ts`, `fixtures/` or `registry/` imports from `server/src/**` (types excepted).

# Families

| # | File | Routes |
|---|---|---|
| F01 | `f01-infra.ts` | health, ping, auth config, log-echo, admin system/error-logs/logs-archive/auth, retention-days (no-DB contract) |
| F02 | `f02-account.ts` | signup, confirm/resend, login/logout, me, forgot/reset/change password, delete-account |
| F03 | `f03-auth-modes.ts` | identify, Azure login/callback — 404 in `password-confirm` |
| F04-F05 | `f04-api-keys.ts`, `f05-user-settings.ts` | API keys, user settings |
| F06-F09 | `f06`-`f09` | admin: users (incl. legacy `PATCH /api/v1/users/:userId/role`), pending registrations, repos/teams, upload queue |
| F10-F13 | `f10`-`f13` | teams: core, members, repositories, invitations (incl. `GET /teams/:teamId/invitations`); since 2026-12-09 every member route has a manager row (the owner's answer), a manager-on-owner / transfer / delete 403 row, the owner self-removal 400 and a trainer-only 403 row |
| F14-F16 | `f14`-`f16` | repositories (card, settings incl. the `?teamId` team-view rows `F14-settings-team*` / `F14-put-team-settings-team*`, hook state), `POST /api/v2/logs` enqueue, post-turn gate + advisor/attribution submissions |
| F17-F18 | `f17`, `f18` | session lists/subsets (cost: golden + SQL formula), delete + retention. The world keeps its bodies in `logs.body` (not moved to blocks); every successful row of a route that reads bodies is repeated with the bodies moved to one block and to several (`-one-block`, `-several-blocks`; `moveBodiesSql` in `arrange`), and the rows of the `block` parameter |
| F19-F23 | `f19`-`f23` | change surface, analytics, reports (4 twins via `sameExpectedAs`; `tool-analytics` has its own reads), pricing + admin pricing + tool versions, export/import + recompute |
| F24 | `f24-tool-monitoring.ts` | Tools/MCP tab: hook monitored-tools config (API key), tab config GET/PUT (personal and team level), summary, calls, call detail |
| F25 | `f25-otel.ts` | OTEL tabs: realtime ingest (API key; accepted, replay, deleted session, 400/401/409/413), repository facts (KPIs, kpisPrev, buckets, cost flow incl. a branch-less session, sessions table of a restricted team's manager — prompts unmasked since 2026-12-09, FR-34 403s), session OTEL (snapshot, deltas, unknown cursors, a manager's unmasked attributes and base URL, out-of-scope), team facts (DD-29 distinct roots, repositories, people filter, 403s). World: OTEL rows for s01/s04/s06/s11, T2's second repository Rdesert and the `trainer` actor; the projection drain is parked (`OTEL_PROJECTION_INTERVAL_MS`) |
| F26 | `f26-budgets.ts` | Budgets (2026-11-05 budgets-threshold-alerts): CRUD on the repo / team-repo / team scopes (owner and manager manage, plain member and outsider 403, cross-scope id 404, duplicate period 409, invalid input 400, events written with the change, SET NULL on delete), the event log, Spend (spend oracle from DD-3/4/5 over January 2026 by month offset; DD-9 restricted view of T2's plain member; a manager who has not acknowledged gets the full view without their own sessions), `spend/sessions`, budget burn and budget report (plain member 403), the notice tray and POST read marking (own rows only). World: three budgets (`budgetOwnerR1`, `budgetT2R1`, `budgetT2`) with their `created` events and one shown 75 % notice with the owner as unread recipient |
| F27 | `f27-secret-audit.ts` | Secret audit (2026-12-06 transcript-secret-audit): repo report (secrets, occurrences, scan counts, tiles, `others` only via a shared team), key files (also another member's repository through a team: its visibility is the owner's setting, other folders are the caller's repositories), OK marks (list / add finding, secret, file / undo; foreign 404, mismatched body 400), secret-file setting (deny-rules default, project-only for a team member, custom, PUT / DELETE owner-only), session findings (owner only, tree, pending), team aggregates (transparent only, `perPerson` for the owner, restricted / admin / outsider 404) and team patterns (members read, owner writes, unsafe or failing example 400 with results, version bump). Writes that mark transcripts pending settle on the scan drain and declare `secret_scan_state` / `secret_findings` derived. World: `WORLD_V1_SECRETS` (scan state, nine findings, five marks, two T1 patterns with no version row, Rdesert custom list, `denyReadRules` on s04's snapshot) |
| F28 | `f28-m2m.ts`, `f28-m2m-settings.ts` (settings rows), `f28-m2m-access.ts` (rules of no single route), `f28-m2m-calls.ts` (shared helpers) | M2M API (`/api/m2m/v1`), called with the fixed token of `fixtures/m2m-token.ts` instead of an actor; refused calls check their counted `m2m_log` record (written up to 2 s later, hence `settle`). Every row of a changing or failed call checks its `m2m_log` record. Users and API keys: lists, paging, 409s with `existing`, last admin, `vscode` keys hidden. Teams, members, team and user repositories: lists, paging, 409s with `existing`, equal updates and repeated links that change nothing, access-mode mismatch, accepted invitation, non-remote addresses. Settings of teams, team links and user repositories: whole answers, changes, equal updates with `noDb`, failed validation, a link without a repository row (T2 link 6). Access: the order of the refusals (wrong token before the switch, both before the body is parsed; 429 over `API_KEY_FAIL_LIMIT`; the 404 of a server without a token needs another server and is in `@S-M2M-01`), the M2M token refused on session, analytics, admin and hook routes, other credentials refused on M2M routes, a change rolled back when its log record cannot be written (`arrange` makes `m2m_log` refuse it). Admin routes (`/api/v1/admin/m2m`): state, switch (off, unchanged, invalid), log and its paging, 403 for a member, 401 for the M2M token. World: one `m2m_log` record per kind |
| F29 | `f29-access-tokens.ts` | Personal access tokens (2026-12-22 pat-api-access-skill): the user's list / create / revoke (refused names, expiries and lifetimes, tokens off, user not allowed), the admin's settings, list with filters and paging, revoke, per-user switch and usage; what a request with a token may do: a read equal to the owner's (twin of a session-list row), the token before a session cookie, a foreign repository 404, writes, unmarked and admin routes 403, each 401 code, a token as `X-API-Key` and an API key as bearer 401. The routes meta-test also compares the handlers marked `@PatReadable` with the paths of the generated OpenAPI document. World: `WORLD_V1.pats` (five tokens, two usage hours); the usage flush is stopped. Throttle and concurrency limit: `@S-KEY-01`, `@S-ADM-01` |

The positive routes that need the outside world (Azure callback, OpenRouter import, the
multi-GB logs archive, the build-artifact installer tgz) have guard rows or an explicit
`excluded` row with a reason.

# Pinned discrepancies

Rows that fix today's behaviour although it disagrees with the design or with a sibling
endpoint — each marked `KNOWN DISCREPANCY` in its registry file:

- `GET /api/v1/teams/:teamId/repositories` — `sessionCount` counts logs, not sessions (F12).
- `GET .../sessions/branches` — branch `totalCost` leaves out sub-agent (child) session costs that
  the session list and the executive summary include (F17).
- `DELETE /api/v1/sessions/:sessionId` — keeps the soft-deleted session's request ids, tool
  stats, changed paths, harness usage, attribution (+ runs) and prompt watermark rows (F18).
