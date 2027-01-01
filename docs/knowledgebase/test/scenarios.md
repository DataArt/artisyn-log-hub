---
type: Test Suite
title: Scenario suite (isolated stand, Playwright)
description: npm run test:scenarios — builds an isolated stand into tmp/scenarios/stand once, runs every auth mode (A none, B password-confirm, C password, D strict-managed, E cognito-oauth) at the same time on stands of their own (port, scn_* schema; modes A and C as a 6-worker parallel and a 1-worker @serial invocation on two stands at once), drives them with Playwright through shared fixtures and helpers, and proves the dev DB and server/src/public/static stayed untouched.
resource: scripts/scenarios/run.mjs
tags: [testing, scenarios, playwright, stand, e2e, fixtures]
generated: { by: "claude-code", at: "2026-12-27T17:30:00+04:00" }
---

The scenario suite replaces the dev-server e2e suite ([e2e-tests.md](./e2e-tests.md)) step by
step. Unlike that suite it never drives the running dev app: it builds the app from the working
tree, starts its own server process per auth mode and throws the stand away afterwards.
Contributor-facing instructions (prerequisites, variables, every suite's command) are in
[`tests/scenarios/README.md`](../../../tests/scenarios/README.md).

# How to run

```sh
docker compose -f tests/scenarios/docker-compose.yml up -d   # Postgres 16 :5432 (postgres/pw) + Mailpit :1025/:8025
npm run test:scenarios                                       # all modes
npm run test:scenarios -- --mode b --grep S-AUTH-01 --skip-build
```

Flags (`scripts/scenarios/run.mjs` `parseArgs`): `--mode a,b,c,d`, `--grep <re>`, `--skip-build`,
`--only <steps>`. Steps: `AVAILABLE_STEPS` in `run.mjs` — `scenarios`, `corpus` and `contract`
(all by default; `corpus` is described below). `contract` runs `npm run test:contract` in `server/` after
the modes with the runner's `DATABASE_URL` ([contract-tests.md](./contract-tests.md)); `--only
contract` skips the stand build and the Mailpit/browser preflight. Around the contract step
`server/src/public/static` is compared by content only (`contentDrift`): booting `AppModule`
from `server/src` rewrites `installer-version.json` with identical bytes, as `npm run test` does. Exit codes: 0 green, 1 a pass
or step failed or dev state changed, 2 usage or preflight error.

**Runner database URL** (`run.mjs` `resolveRunnerDatabaseUrl`): **`TEST_DATABASE_URL` →
`DATABASE_URL` → `postgresql://postgres:pw@localhost:5432/postgres`**. The resolved URL is what the
preflight checks, what the fingerprint reads, what the stands use for their `scn_*` schemas and
what the `contract` step receives as `DATABASE_URL`; every "`DATABASE_URL`" below means this
resolved value. Set `TEST_DATABASE_URL` to use a separate test database: the fingerprint then
never sees hook uploads of a live dev backend, and stale-schema cleanup never touches the dev DB.
Usually neither variable is set.

Health check: one check `scenarios` in `.claude/repo_config/repo-health-checks.json`
(`npm run test:scenarios -- --only scenarios,corpus`: every mode at once, group `app`,
`finalOnly`, 900 s for the host; until 2026-12-08 there were five checks `scenarios-a` … `-e`,
which check-health ran one after the other). The `corpus`
step (Playwright project `corpus`, `tests/scenarios/corpus/corpus.spec.ts`, S-CORPUS-01…05) replays
the session corpus of `tests/corpus/` (see its README; the sets are gitignored and recorded
locally with `npm run corpus:bootstrap`, without one the step's tests skip) and always runs on the mode-A stand: in the
`mode-a` pass when both are selected, otherwise in a pass of its own (`standPasses` in `run.mjs`). They are in the `app` group not because of the dev
server, but because the stand build rewrites `artisyn-hooks-installer/` in place like
`npm run build`.

# Pipeline

| Step | Code | What happens |
|---|---|---|
| Preflight | `scripts/scenarios/preflight.mjs` | `DATABASE_URL` reachable; Mailpit answers (modes B and D only); Playwright Chromium installed; no `tmp/scenarios/.env.local`. Any failure → readable message, exit 2 |
| Fingerprint | `run.mjs` `dbFingerprint` / `dirFingerprint` | tables + `count(*)` of the `public` schema in `DATABASE_URL`; content hash + mtimes of `server/src/public/static` |
| Build | `scripts/scenarios/build-stand.mjs` | skipped when the input hash is unchanged or with `--skip-build` |
| Per mode, all modes at once | `run.mjs` `passGroups` (one group per mode, `Promise.all`; `--sequential` = one group) → `stand.mjs` `startStand` → the pass's Playwright invocations → `stopStand` | modes A and C (and a corpus-only pass): two invocations on two stands at once, see "Modes A and C: parallel and serial invocations"; mode B runs twice on two fresh stands: `--grep-invert @backoff`, then `--grep @backoff` (skipped when empty); modes D and E run once, on a stand that was restarted once before Playwright starts. Output of concurrent passes is prefixed `[<label>]` |
| Fingerprint again | `run.mjs` `diffFingerprints` | any difference fails the run |

## Modes A and C: parallel and serial invocations

Since 2026-12-08 (task `2026-12-07-scenarios-mode-a-speedup`) a pass is
`{ label, standPerInvocation?, invocations: [{ label, projects, args, workers, skipWhenEmpty }] }`
(`run.mjs` `modePasses` / `standPasses` / `splitInvocations`). With `standPerInvocation` (modes A
and C, the corpus-only pass) `runPass` gives every invocation a stand of its own and runs them at
the same time (`runOnStand`); otherwise one stand runs the invocations in order, and a stand that
fails `probeStandHealth` between two of them makes the rest `stand-failed`:

| Invocation | Projects | Workers |
|---|---|---|
| `a` (`corpus` in an `--only corpus` pass) / `c` | `mode-a` + `corpus` / `mode-c` (`grepInvert: /@serial\b/`) | N |
| `a-serial` / `corpus-serial` / `c-serial` | `mode-a-serial` + `corpus-serial` / `mode-c-serial` (only `@serial`; in mode A without the `@S-HOOK-` ones) | 1, `skipWhenEmpty` |
| `a-serial-hook` (mode A) | `mode-a-serial-hook` (`@serial` and `@S-HOOK-`) | 1, `skipWhenEmpty` |

- `a-serial-hook` has a stand of its own since 2026-12-23: the hook tests were more than half of
  the serial time. With 2 workers or fewer (a slow machine, the nightly runners) its project joins
  `a-serial` instead, so a small machine runs no third mode-A stand.
- Product intervals are shortened where a step does not check the interval itself:
  `PAT_USAGE_FLUSH_INTERVAL_MS=500` on every stand (`modes.ts`; product 30 s) and
  `realtimeMinIntervalMs: FAST_REALTIME_MS` for a receiver a hook scenario starts
  (`helpers/hook-process.ts`; product 5 s, checked by S-HOOK-07 step 14).

- N (`resolveWorkers`): `SCENARIOS_WORKERS` (positive integer, else a usage error) → 2 when
  `LOG_HUB_TEST_TIMEOUT_SCALE` > 1 → 6. Passed as `--workers N` and printed in the run log.
  `fullyParallel` stays `false`: workers split by file. Modes B, D, E: one invocation, 1 worker.
- The serial half is isolated by its own schema, not by time. Every invocation is a summary row
  and a report folder (`tmp/scenarios/report/a`, `a-serial`, `c`, `c-serial`, …); coverage is
  reported once per stand.
- Measured 2026-12-23 on a 32-CPU host, all modes at once, build included: 4.3 min (`a` 3.2 min,
  `a-serial` 3.4, `a-serial-hook` 3.6). Before the hook split and the shortened intervals the same
  tests took 14 min, 12.6 of them in one serial queue.
- Measured 2026-12-08 on a 32-CPU host, all modes at once: ~5 min (`a` 5.0 min, `a-serial` 3.4,
  `c` 2.5, `c-serial` 2.2, `b-main` 1.9); one mode after another with 4 workers it was ~17 min.
- Stand resources: `UV_THREADPOOL_SIZE=8` (`modes.ts`), `--max-old-space-size=4096` per process.
  `SCENARIOS_STAND_WORKERS=2…8` (`stand.mjs` `standWorkerCount`) starts every stand in the
  production cluster mode — opt-in: S-REPO-11 (one cleanup ERROR per process) and S-INGEST-02
  (burst uploads coalesce less across processes) assert one-process behaviour. Postgres for the
  suite (`docker-compose.yml`): `fsync`, `synchronous_commit`, `full_page_writes` off,
  `max_connections=500`. Database time is not the bottleneck: `pg_stat_statements` over a full
  mode A run summed to ~9 s of 8 min.
- Run dirs `tmp/scenarios/run-<runId>/` older than 6 h are deleted at stand start
  (`removeExpiredRunDirs`), like the orphan schemas.
- A user `--grep` goes unchanged to the parallel invocation and as
  `(?=.*@serial\b)(?=.*(?:<grep>))` (`serialGrep`) to the serial one; an empty half is skipped
  (`planInvocations`, `countTests` = `playwright --list`).
- **`@serial`** (title tag, matched as `/@serial\b/`): admin, instance or global pricing writes;
  reads across all users; or a host-level resource that is not unique per test. Tagged today:
  S-M2M-01 (server starts of its own and an `npx` run), S-PROF-01 (server starts of its own), S-ADM-01 (release-check singleton; its access-token test starts a server of its own), S-ADM-02 and S-AUTH-09 (demote every other admin for a
  moment), S-INGEST-03 and S-HOOK-09 (global `clearFailed`), S-INGEST-05 (server starts of its own, a 300 MB upload), S-REPO-11 (renames the stand's
  `export-import` dir), S-SECRETS-01 (instance-wide scan backlog, unscoped counts), plus S-HOOK-04
  and S-HOOK-01 (they spawn dozens of hook processes; in the 6-worker pass they slowed every worker until the suite went red, 2026-12-08). They restore
  what they change in `finally`. A hook wall-clock bound is «logic + `HOOK_SPAWN_SLACK_MS`» (5 s,
  `helpers/hook-process.ts`): with every mode running at once a loaded Windows host takes up to
  ~4 s to start a Node process; the logic is pinned by the hook's own log lines. Everything else, including all of corpus, is parallel:
  its writes are scoped by its own user / session / team / run id. S-COST-01 stays parallel (its
  pricing override is on a per-run model id). Tours share mode A's auto-identified user #1 and
  assert nothing on its data. Full per-file table:
  `docs/tasks/todo/2026-12-07-scenarios-mode-a-speedup/research/shared-state-audit.md` (moves to
  `done/` with the task).
- Waits: the stand sets `OTEL_PROJECTION_INTERVAL_MS=500` (production default 5000 ms);
  S-OTEL-01/-02 (and the site check S-SITE-01, outside the suite) run client polls on
  `page.clock` (`helpers/otel.ts` `advancePoll`);
  hook specs poll `receiver.log` / `heartbeat.json` / the queue dirs. `hook-process.ts` start
  helpers retry on a lost port race (`freeLoopbackPort` releases the port before the receiver
  binds it) and confirm the bind from the receiver's "listening" log line. `waitForQueueIdle`'s
  timeout error names the stand-wide pending backlog. Receiver realtime (5 s), forward backoff,
  heartbeat stale window (15 s) and queue poll / backoff have no knob and stay real time.
- Health check `scenarios`: 900 s, sized for a fast machine; a run on a slow one (timeout scale > 1, 2
  workers) can exceed it.
- The catalogue audit of 2026-12-08 (duplicates, needless `@mode-c` tags, slow steps) is in
  `docs/tasks/todo/2026-12-07-scenarios-mode-a-speedup/research/scenario-catalogue-audit.md`
  (moves to `done/` with the task). Its approved part was applied on 2026-12-08 (see its
  «Applied» section): 34 scenarios lost `@mode-c` and S-REPO-07 lost `@mode-b`; S-SESS-03's cache
  cap steps became the mode-C test S-SESS-03b; S-REPO-05 was merged into S-AUTH-02 (now mode C
  only); duplicate steps were removed; `platform/stand-smoke.spec.ts` was deleted; S-SITE-01 moved
  out of the suite (`npm run test:site`).
- Mode rule: a scenario whose behaviour does not depend on the auth mode runs in mode A only.
  `@mode-c` stays only where the mode changes what is checked: S-ADM-01/02, S-AUTH-02 (a fresh
  password login), S-AUTH-07 (the mode matrix), S-AUTH-09, S-REPO-03/09/11 (mode A import
  reassigns sessions), S-REPO-07, S-PLAT-01, TOUR-01 and S-SESS-03b (the mode-C stand's 1 MB parts
  cache cap).

## Stand layout (`build-stand.mjs`)

| Path | Content |
|---|---|
| `tmp/scenarios/stand/index.js` | ncc bundle of `server/src/main.ts` (`-s`; the map's `sources` are rebased onto `server/src` by `rebaseSourceMapSources`, so stand coverage remaps) |
| `tmp/scenarios/stand/public/` | `vite build --outDir` of `client/` + precompress |
| `tmp/scenarios/stand/public/static/` | installer tarballs + `installer-version.json` (`build-hooks-installer.js --static-dir`) |
| `tmp/scenarios/stand/drizzle/migrations/` | copy of `server/drizzle/migrations` |
| `tmp/scenarios/stand/prebuilds/` | argon2 prebuilds (`scripts/copy-native.js <dir>`) |
| `tmp/scenarios/run-<runId>/<mode>/` | working dir of the stand process: `stand.log`, `UPLOAD_QUEUE_DIR`, `EXPORT_IMPORT_DIR` |
| `tmp/coverage/scenarios-<runId>/<mode>/` | with `SCENARIOS_COVERAGE=1` only: raw V8 profiles in `v8/`, `c8 report` output in `report/` |

The input hash covers every file `git ls-files -co --exclude-standard` lists under `client/`,
`server/src`, `server/drizzle`, `hook/`, `artisyn-hooks-installer/`, plus the builder scripts.

## Stand lifecycle (`stand.mjs`)

- Schema `scn_<mode>_<8 hex>`: `CREATE SCHEMA`, then the stand migrates it itself
  (`initializeDatabase` with `E2E_DB_SCHEMA`); `stopStand` kills the process tree and runs
  `DROP SCHEMA … CASCADE`.
- `pg_namespace` has no creation time, so labels go to `tmp/scenarios/schemas.json`; schemas
  labelled more than 6 hours ago are dropped on the next start (orphans of a killed run).
- Free port from `net.createServer().listen(0)`; `STAND_URL = http://127.0.0.1:<port>`; ready when
  `GET /health` answers. A `restartOnce` mode (D) is stopped after that first health check and
  spawned again on the same schema; `startStand` returns only after the second health check, so
  the restart is over before Playwright starts.
- Every mode accepts the fixed M2M token `STAND_M2M_TOKEN` (`M2M_TOKEN_HASHES` in `standEnv()`), so
  scenarios can create users through the M2M API and the admin panel always has its M2M tab. The
  on/off switch of that API belongs to the whole stand: use it only on a stand of your own.
- **A stand of the scenario's own** (`helpers/own-stand.ts`): `startOwnStand(mode, env)` runs the same
  build (`STAND_ENTRY`) with env values on top of the mode's (`null` unsets one), and `restart(env?)`
  starts the server again on the same schema and port (`restartStand` in `stand.mjs`; it rejects with
  the end of the log when the server does not start); `kill()` ends it as a crash would, and the option
  `heapMb` sets the V8 heap limit (default 4096). For behaviour of the server's start; everything
  else uses the shared stand. The runner's `stopStand` ends an own stand whose Playwright worker was
  killed: each one is recorded in `own-stands/` of the runner stand's run dir. Its schema labels are
  in `tmp/scenarios/schemas-own.json`, its restart port is outside the ephemeral range, and its
  coverage goes to the runner's stand.
- 2026-12-04 public-deploy-hardening additions to `standEnv()`: modes A and C run with `TRUST_PROXY=loopback` (a request with `X-Forwarded-Proto: https` is Secure and gets `__Host-loghub.sid`, S-PLAT-01 step 8; the browser and the hook never send it); every mode has `API_KEY_FAIL_LIMIT=1000`, and S-KEY-01 step 16 reaches it from the IPv6 loopback so 127.0.0.1 is never throttled; mode E adds `COGNITO_ALLOWED_PROVIDERS=DataArt,Partner` and `COGNITO_PROVIDER_EMAIL_DOMAINS=Partner:partner.test`, and the mock OIDC provider puts an `identities` claim naming the authorize request's `identity_provider` into every ID token unless the login overrides it (S-AUTH-10 steps 13–17).
- Environment: only OS essentials are inherited; everything app-related comes from
  `standEnv()` in `tests/scenarios/modes.ts`. No `.env` file is ever read (the bundle would load
  `.env.local` from `tmp/scenarios/`, hence the preflight check). `standEnv()` also sets
  `SKIP_ENV_LOCAL=1`, which makes `app.module.ts` skip `.env.local`: the `--dev` stand runs the
  `tsc` output in `server/dist-scn/`, whose `__dirname/..` is `server/`, so the developer's
  `server/.env.local` would otherwise override the stand's `AUTH_MODE` / `SMTP_*` with
  `override: true` (mode B then answered 404 on signup locally, never in CI). `CLUSTER_MODE` is
  never set.
- Coverage (`SCENARIOS_COVERAGE=1` or `startStand({ coverage: true })`): the stand gets
  `NODE_V8_COVERAGE` and the `scripts/scenarios/coverage-flush.cjs` preload. V8 writes the profile
  only on a normal exit and `stopStand` hard-kills the tree, so `stopStand` first creates the flush
  file; the preload answers with `v8.takeCoverage()`. No IPC channel: the server treats a process
  with `process.send` as a cluster worker. `run.mjs` then runs `reportStandCoverage()`
  (`c8 report`, `server/src/**`) and prints the `coverage-final.json` path.

## Coverage and mutation baselines (`coverage-compare.mjs`)

`scripts/scenarios/coverage-compare.mjs` merges every istanbul `coverage-final.json` under a
directory (jest, vitest, c8, the stand report) by line and groups it by `server/src/*`,
`client/src/viewer/*` and `hook/.claude/telemetry_tool`. `--save-baseline` writes
`coverage-baseline.json` into the folder of the task `2026-10-14-qaa-test-suite-cleanup` (the script's
`TASK_DIR`; that task folder is no longer in the repo, so pass `--baseline <file>` to choose the path),
`--compare` writes `tmp/coverage/compare.md`. `--kind mutation` does the same for a Stryker JSON
report (`server/stryker.config.json`, units only via `server/jest.stryker.config.js`) into
`mutation-baseline.json` / `tmp/stryker/compare.md`, and `--compare` exits 1 when a module scores
below the baseline. The old-suite baseline was recorded by that task; the old Playwright e2e
suite is not part of it.

# Modes (`tests/scenarios/modes.ts`)

One table shared by the runner and the fixtures. The module uses erasable TypeScript only and
imports nothing, because the `.mjs` scripts load it through Node 24 type stripping.

| Mode | `AUTH_MODE` | `NODE_ENV` | Extra |
|---|---|---|---|
| A | `none` | `test` | — |
| B | `password-confirm` | `production` | `PASSWORD_POLICY=long`, per-run `SESSION_SECRET`, SMTP → Mailpit, `SMTP_FROM=noreply@arrakis.test`, `ADMIN_CONTACT_EMAIL` |
| C | `password` | `test` | — |
| D | `strict-managed` | `production` | env as mode B (`PASSWORD_POLICY=long`, per-run `SESSION_SECRET`, SMTP → Mailpit) plus a per-run `ADMIN_CONTACT_EMAIL = admin-d-<runId>@arrakis.test` (passed to Playwright as `STAND_ADMIN_EMAIL`, fixture `stand.adminEmail`); `restartOnce: true` — the stand starts, stops and starts again on the same schema, so the bootstrap's "second start sends no email" is observable; one pass |

All modes: fast-tick env (`FAST_TICK_ENV`),
`AUTH_RATE_LIMIT_POINTS=1000`, `LOGS_MAX_BODY_MB=2`, `COOKIE_SECURE=false`,
`PUBLIC_BASE_URL=<STAND_URL>`. With `NODE_ENV=test` (A, C) startup validation and login backoff
are off, so those behaviours are only observable in modes B and D. Mode D keeps
`AUTH_RATE_LIMIT_POINTS=1000` too, so the strict-managed 20 emails / IP / hour limit — not the
forgot-password limiter — is what answers 429 there.

A scenario declares its modes with title tags `@mode-a` / `@mode-b` / `@mode-c` / `@mode-d`; the Playwright
projects `mode-*` in `playwright.scenarios.config.ts` grep for them (config default `workers: 1`,
mode A's parallel invocation gets `--workers N` from the runner; no `webServer`, reports in
`tmp/scenarios/report/<invocation>/`). `mode-a` leaves `@serial` tests out; `mode-a-serial` runs
only them. The scenario id (`@S-AUTH-01`) is the first word of the
title. Tests that enter wrong passwords carry `@backoff` so mode B runs them on their own stand.
The backoff also counts per source IP and every request comes from 127.0.0.1, so a scenario
outside `@backoff` that still needs a wrong-password login (S-AUTH-04/05) sends it through
`helpers/loopback-client.ts` from a loopback address of its own, and the `users` fixture logs in
through `loginPastBackoff`, which waits out a `Retry-After` instead of failing.

# Fixtures (`tests/scenarios/fixtures/index.ts`)

Every spec imports `test`/`expect` from here.

| Fixture | Scope | Value |
|---|---|---|
| `stand` | worker | `{ url, mode, authMode, schema, runDir, adminEmail }` from `STAND_URL` / `STAND_MODE` / `STAND_SCHEMA` / `STAND_RUN_DIR` (the stand's working dir) / `STAND_ADMIN_EMAIL` (mode D bootstrap admin, empty elsewhere) |
| `db` | worker | `pg.Pool` on `DATABASE_URL` with `search_path` = the stand schema |
| `api` | test | anonymous `APIRequestContext` on the stand |
| `users` | test | `users.user(role, { label, email, acceptNotice })` → a fresh `<role>-<runId>@arrakis.test` user (`email` registers an exact address instead, e.g. one invited before its first login) with its own logged-in `api` context and `signIn(page)`. A: identify; B: signup + Mailpit confirmation + login; C: signup + login; D (no signup): insert a password-less user, seed a `password_reset_tokens` row, redeem it through `POST /api/v1/auth/reset-password`, then `loginPastBackoff` — no email, so the 20/h limit is untouched. The role is aligned with a direct `UPDATE` (the first user of a schema is admin); the data-collection notice is accepted by default. The fixture module also exports `loginPastBackoff(ctx, email, password)` |

# Helpers (`tests/scenarios/helpers/`)

| Helper | Purpose |
|---|---|
| `auth-mode.ts` | `standMode()` from `STAND_MODE`; `detectAuthMode(url)` asks `GET /api/v1/auth/config` |
| `mailpit.ts` | Mailpit HTTP API (`MAILPIT_URL`): latest message to an address, `listEmailsTo(email, { atLeast })` (all messages, newest first, after a settle wait so «no letter» can be asserted), token and link extraction |
| `loopback-client.ts` | `loopbackClient(standUrl)`: JSON requests bound to a random `127.a.b.c` source address, so mode-B login-backoff checks get an IP counter of their own (all of 127/8 is loopback on Windows and Linux; macOS needs an `lo0` alias) |
| `ui-auth.ts` | the login form and account menu as a person uses them: `submitLoginForm`, `loginViaUi` (waits out a «Too many attempts» banner), `openUserMenu`, `navigateInApp` (hash change without a reload) |
| `notice-hash.ts` | Node twin of the client's notice hash, to accept the data-collection notice |
| `pdf-text.ts` | text of a downloaded report PDF |
| `api-key.ts` | `createApiKey` through `POST /api/v1/api-keys` (plaintext key returned once) |
| `queue.ts` | `waitForQueueIdle(db, userId, { timeoutMs, allowFailed })`: polls `upload_queue` every 100 ms until nothing is `pending`/`processing`; throws on `failed`/`rejected_foreign_session` unless allowed |
| `time-shift.ts` | `shiftSessionTree(db, rootSessionId, deltaDays)`: collects the session tree by `parent_session_id` and, in one transaction, moves every `timestamp`/`timestamptz` column of every table that has a `session_id` column (plus `sessions`) `deltaDays` days into the past. Tables come from `information_schema`, never a hard-coded list; an integer `session_id` is matched on `sessions.id`, a text one on the string id. `{ excludeTables }` leaves tables alone — e.g. `upload_queue`, whose aged `partially_uploaded` rows the partial-upload sweep would expire on its own |
| `db-seed.ts` | direct inserts for state no endpoint produces: `insertRow`, `sessionRowId`, `seedSessionAttribution` (unconditional replace, watermark need not grow), `seedSessionAttributionRun`. Seed through the public API whenever an endpoint exists (including `POST /api/v2/session-attribution`) and use this only otherwise |
| `golden.ts` | the golden sessions of `tests/golden/`: `uploadGolden(api, apiKey, fixtureId, { runId, base, queue })` sends every root and sub-agent through `POST /api/v2/logs` and waits for the queue; `loadExpected(fixtureId)` / `loadRepoGoldExpected()` read the typed `expected.json` literals; `shiftGoldenTime(iso, deltaDays)` moves a fixture-relative time onto the loaded copy |
| `prompt-session.ts` | the smallest session with a known first prompt, for visibility checks rather than numbers: `uploadPromptSession(api, apiKey, { sessionId, prompt, repoUrl, branch?, at?, turns?, context?, reads? }, { db, userId })` (artisyn + claude log through `POST /api/v2/logs`, then `waitForQueueIdle`; `turns` repeats the prompt pair, so a re-upload with more turns is a strictly longer log; `context` puts hook context pairs on the first `prompt_start`, which become session and repository contexts; `reads` — repo-relative paths the first turn reads with the `Read` tool (`tool_use` under a fixed working directory sent as `git.root`, plus its `tool_result`), so `session_file_stats` gets one file per path in the category the config picks); `uploadSubagent(api, apiKey, { sessionId, parentSessionId, prompt }, queue)` adds a `claude-subagent` transcript with usage under a root; `postSessionLog(api, session, type, headers)` returns the raw response for refused uploads; `ownRepoId(api, repoUrl)`; `rangeAround(at)` → `startDate=…&endDate=…` for analytics and report routes |
| `teams.ts` | team set-up through the public API: `createTeam`, `invite`, `inviteAndAccept` (accepts with the acknowledged access mode), `setMemberRoles`, `addTeamRepo` (returns the `team_repositories` link id), `unlinkTeamRepo` / `removeTeamRepo` (by link id; both unlink-only since 2026-12-04 FR-4), `deleteTeam`; `browserAs(browser, standUrl, user, path)` opens a second browser signed in as another user; `skipNewUserNudge(pageOrContext)` stops `useNewUserNudge` from sending a brand-new user from `/#/main` to `/#/api-keys` |
| `zip.ts` | dependency-free zip: `buildZip(entries)` (stored entries, accepted by the server's `yauzl`), `readZip(buffer)` (stored or deflate, via the central directory — to look inside a downloaded export), `buildExportZip({ sourceRepoUrl, sessions, formatVersion? })` — an archive in the export layout (`meta.json`, `sessions/<id>/session.json`, `claude.jsonl`, `artisyn.jsonl`) from prompt sessions with any author e-mail, e.g. one unknown to the stand |
| `session-view.ts` | the session detail pane for the S-SESS scenarios: `uploadGoldenRepo(api, db, owner, fixtures)` (golden fixtures into one repository, with `rootId(fixture)` / `agentId(fixture, key)`), `openSession(page, user, repoId, sessionId, { tab, teamId })`, label-based readers `summaryTile`, `infoValue`, `infoTableValue`, `usageCounter`, `toolRow`, `logTurns` (top-level Logs turns), `turnMetric(turn, 'In' \| 'cache_ratio' \| 'Cost' …)`, `rootLineCounts(fixture)`, and display formats `usd4` / `pct1` / `hms` / `int` that print an `expected.json` literal the way the UI does |
| `reports.ts` | REPO-GOLD and the Analytics / Reports screens for the S-COST, S-ANLT and S-REPT scenarios: `uploadRepoGold(api, db, owner, fixtures?)` (default all nine fixtures; returns `totals`, `expected` by root key, `sid(key)` / `keyOf(sessionId)`, `at(iso)` / `day(fixtureDay)` onto the loaded copy and the API `range` A..A+13d), `repoGet(user, repoId, route, params)` (asserts 200), `openReport(page, user, repoId, reportId, { startDate, endDate, branches, groupBy })` and `openAnalytics(page, user, repoId, { from, to, view, layout, groupBy })` deep links, `downloadPdfText(page)`, readers `kpiTile`, `kpiRowValues`, `reportSection`. Specs that use the screens pin the browser to UTC (`test.use({ timezoneId: 'UTC' })`) so the UI range equals the API range. Analytics remounts only when its view (`av`) changes, so a second `openAnalytics` with the same view keeps the old layout/grouping — switch those with the controls instead |
| `ingest.ts` | raw uploads for the S-INGEST scenarios: `postLogs(api, key, params, body, headers)` sends exactly the given bytes to `POST /api/v2/logs` (plain, gzip with or without `Content-Encoding`, chunk params), `ndjson(rows)`, and DB readers `logRowCount`, `sessionRowCount`, `queueRowCount`, `storedBody(db, sessionId, type)` (the stored lines of all blocks) and `processedSizes(db, sessionId)` (`upload_queue_measurements.size_bytes` of successful runs — the decompressed size the server counted). `postLogsInSlices(api, key, params, body, sliceBytes)` uploads a body over the request limit; `settledBlocks(db, sessionId, type)` waits for the compression and returns the blocks with a `version` that tells which ones an upload wrote; `storeOldBody(db, sessionId, type, rows)` puts a body of an earlier release (`logs.body`) in place of the blocks; `holdSessionTreeLock(db, rootId)` stops ingest and migration of one tree |
| `export-import.ts` | repository export/import jobs through the API: `exportRepo(api, repoId, body)` → `{ jobId, zip }` (start, poll, download), `startExport` / `stageImport` (raw responses for refusal checks), `importZip(api, repoId, zip)` (stage, confirm, poll to `done`), `stageBootstrap` / `confirmBootstrap` / `bootstrapImport` (the no-target-repo import), `waitForJob(api, statusPath)` |
| `hook-process.ts` | the hook as child processes, for the S-HOOK scenarios (ported from `hook/.claude/telemetry_tool/__tests__/test-helpers.js`): `tempDirs()` (every sandbox under `os.tmpdir()`, never in this repo — a non-git cwd under the repo would resolve its git root), `copyToolDir`, `makeFakeGitRepo({ remote, branch, userName })`, `makeFakeHome`, `writeConfig` / `writeStandConfig` (the `ARTISYN` config: `serverUrl` in `log-hub.json`, the key only in `log-hub.local.json`, OTEL and prompt uploads off by default — `QUIET_HOOK_CONFIG`), `runScript` / `runHook` / `runPromptUpload` / `runNodeScript` (exit code, stdout, elapsed ms), `startFakeLogHub` (records method, path, query, headers, raw body; answers 201 `{warnings: []}`, a scripted status, `hang` or `drop`), readers `readHookLog`, `readManifest`, `readRecommendations`; the OTEL receiver: `freeLoopbackPort`, `spawnReceiver`, `startReceiver`, `waitForExit`, `stopReceiver`, `rawRequest` (one fresh connection per request); `writeFakeMcpServer`, `writeFakeClaude(behavior)` + `pathWith(dir)`; the built plugin: `installBuiltPlugin(standUrl, repo)` (the plugin archive from the stand's own installer tarball), `runPluginEvent` (every command `hooks/hooks.json` registers for an event); `[win]` process probes; `normalizePath` (DD SC6: `realpathSync.native` + forward slashes) |
| `installer.ts` | the hooks installer CLI for the S-INST scenarios: `unpackInstaller(standUrl, dirs)` unpacks the stand's own `GET /static/artisyn-hooks-installer.tgz` (what `npx <server>/static/…tgz` runs), `runInstaller(cli, cwd, args, { home, fakeClaudeDir, stdin, env })` runs `node package/dist/index.js` with a fake HOME, a PATH stripped of every real `claude` (optionally a fake one first), `CLAUDECODE` blanked and stdin a pipe (never a TTY); `patchedPluginArchive(cli, dirs, { entry: content })` → a modified `hooks.tar.gz` for `ARTISYN_HOOKS_ARCHIVE_PATH`; `treeHashes(root)`, `filesContaining(root, needle)`, `fakeClaudeCalls(callsLog)`, `readJson`, `writeClaudeSettings`, `USER_SETTINGS` (the design's user `.claude/settings.json`) |
| `plain-smtp-relay.ts` | `startPlainSmtpRelay()` → `{ host, port, commands, close }`: an SMTP relay that takes a login but offers no STARTTLS; `commands` is what the server sent (S-AUTH-04 step 11) |
| `own-stand.ts` | `startOwnStand(mode, env, { heapMb? })` → `{ url, schema, runDir, readLog, restart, kill, stop }`: a stand a scenario starts and restarts itself (see "A stand of the scenario's own" above). `ownStandTest(mode, env, options)` → a `test` whose `db` / `api` / `users` / `page` use such a stand, as in `s-m2m-01.spec.ts` |
| `pat.ts` | personal access tokens: `allowPats(admin, user)`, `savePatSettings`, `setPatAllowed`, `createPat`, `ownPats`, `bearer(token)`, `readWith`, `expectRefused(pending, status, code)`. On a shared stand only turn tokens on; the scenario that turns them off (second test of S-ADM-01) has a stand of its own |
| `m2m.ts` | the M2M API as a platform's server calls it: `m2mClient(url, token)` with `call` / `expectCall(status, …)` / `expectError(status, code, …)`, `createOrGet` (the function of `m2m/README.md`), `createM2mUser` |
| `secrets.ts` | the secret audit for S-SECRETS-01: fake values generated at run time (`fakeAwsKeyId`, `fakeGithubToken` with a valid CRC32 checksum, `fakeTeamToken(prefix)`) so no literal key is in the repo; transcript line builders (`promptLine`, `toolUseLine`, `toolResultLine`, `answerLine`, `transcriptClock`); `sessionSecrets`, `secretReport`, `keyFiles`, `okMarks` and `waitForSessionSecrets(api, sessionId, until)` (polls until the background scan reports `scanned`); `leakedValues(text, values)` for the no-value checks |

The first four were copied from `tests/e2e/helpers/` without the hard-coded dev-server URL.

# Golden sessions (`tests/golden/`)

Nine hand-checked fixtures (ten roots, one repository REPO-GOLD) with their numbers as literals in
`gs-NN-*/expected.json` and the repository totals in `repo-gold.expected.json`
(`tests/golden/README.md`). Two checks guard them:

- `tests/golden/check-arithmetic.mjs` — no app involved: re-parses the transcripts (tokens per
  transcript, sidechain and duplicate `message.id` lines excluded), prices them from the rates of
  the plan's DD D3 and re-derives every cost, ratio, change-surface concentration and REPO-GOLD
  total; `scripts/__tests__/golden-arithmetic.test.js` runs it under `npm run test:scripts`.
- `tests/scenarios/view/golden-load.spec.ts` (`@mode-a`) — uploads all fixtures into one repo and
  compares the API (session list, timeline, `/logs` sub-agent stats, change surface, Executive
  Summary, branches, token/tool/productivity analytics, cache-read-ratio report, work time per
  day) with those literals. A disagreement that is a code bug keeps the correct literal and its
  test is marked `test.fail` with a pointer to the task Notes.

The session-view scenarios (`tests/scenarios/view/s-sess-*.spec.ts`) load single fixtures into a
repository of their own (`helpers/session-view.ts`) and compare the UI tabs with the same literals:
S-SESS-01 (GS-01: Summary, Info, Statistics, Logs), S-SESS-03 (GS-07 hidden lines, turn tokens,
cost tooltip, tool modal; GS-01 files; a log of three blocks: progress bar, failed block and retry, an
upload while it loads; the silent reload of an open session), S-SESS-04 (GS-02 nesting and tree cost), S-SESS-09 (GS-08
Windows change surface and its three warnings; GS-09 path normalisation), S-SESS-12 (Raw Logs
owner-only, a restricted-team manager refused). S-SESS-03b (same file, mode C only) checks the
parts cache size cap on the mode-C stand's 1 MB cap. S-SESS-14 (`s-sess-14.spec.ts`, mode A)
builds its own session instead of a golden fixture: the Context Growth step modal, the Bash view,
call statuses in Logs (a failed Edit in Files, an orphan Agent call) and the Bash tab with its
`bashCall` URL param.

The cost, analytics and report scenarios (`tests/scenarios/view/s-cost-*.spec.ts`,
`s-anlt-01.spec.ts`, `s-rept-0[12].spec.ts`, helpers in `helpers/reports.ts`) load several
fixtures — or all of REPO-GOLD — into one repository and compare every surface with the same
literals: S-COST-01 (one cost per session in the list, timeline, active sessions, Executive Summary
and the session pane), S-COST-02 (GS-04: 5m/1h cache writes, fast mode, web search in the turn
tooltip, Info, Statistics and Call Tree), S-COST-03 (the public `GET /api/v1/model-pricing` rates —
the only place a test reads the price table — first-model pricing of GS-06a, the unpriced GS-06b
and the W2 Executive Summary), S-ANLT-01 (timeline, branch grouping and filters, merged work time
per day, the Cost and Work Time views), S-REPT-01 (Executive Summary tiles, weeks, model mix,
top 5, branch filter, previous period, PDF) and S-REPT-02 (Cache Read Ratio: ratio of sums for
both scopes, branch groups, causes and the personal threshold).

The budgets scenario S-BUDG-01 (`tests/scenarios/view/s-budg-01.spec.ts`, mode A; helpers in
`helpers/budgets.ts`) walks a personal-repository budget end to end: Settings › Budgets, the Spend
tab with a session whose OTEL cost beats its hook cost (DD-5 of the budgets task), the threshold
job (`FAST_TICK_ENV.BUDGET_CHECK_INTERVAL_MS`, 200 ms) with the bell, banner and tray, Analytics ›
Budget burn, Reports › Budget with its PDF, the help page and the event log after a delete, and a budget whose check fails next to a healthy one. Team
budgets for a manager and a plain member are steps 15–18 of S-TEAM-02; the one threshold email
through Mailpit is step 12 of S-AUTH-01 (mode B).

The navigation scenario S-NAV-01 (`tests/scenarios/view/s-nav-01.spec.ts`, mode A; helpers
`openMap`, `mapFilter`, `mapNode`, `expandMapNode`, `homeWidget`, `expectHomeWidgetFilled` in
`helpers/nav.ts`) walks the UX navigation overhaul end to end with an admin owner, a member and a
fresh user, one restricted team and three repositories (GS-01; a hook-status issue via
`uploadHookStatusSession`; a member's prompt session added to the team): Home (one entry per
visible repository, every widget filling after its placeholder, Needs attention → Hook state, a
question card → its DD-12 target, Get started for a fresh user), the session lenses with their
default tabs, the "All" groups with remembered tabs, "More ▾" at a narrow viewport, a Summary card
and an Explore chip, the All views map (rail from a team session, Back, greyed session nodes and
the picker with an empty Recent, the filter, the tree keyboard), the member's visibility, a pin
seen in another browser, Recent kept per user across an identity switch, and the old `tab=` /
`mtab=` / `stab=` / admin `tab=` deep links.

The secret audit scenario S-SECRETS-01 (`tests/scenarios/secrets/s-secrets-01.spec.ts`, mode A;
helpers in `helpers/secrets.ts`) uploads the owner's sessions through the current source hook
(UserPromptSubmit + Stop, project `permissions.deny` rules) and a peer's session through the frozen
3.4.0 hook, then walks AC-5 – AC-13 of `2026-12-06-transcript-secret-audit`: sources and
severities, the staged key file, the deny-rules default vs an older hook, cross-user linking and
«others», the join warning, team patterns (save check, re-scan, the time-limit disable),
aggregates per access mode, the session Secrets tab placement and dot, Logs markers and the red MCP
card, the three OK scopes and Undo, an explicit secret-file list, an append scan that keeps the
earlier finding rows, a pattern added while a scan batch is running, delete from an occurrence row, and no value in the secret tables, API
answers or the stand log. The stand polls the scan every second (`SECRET_SCAN_INTERVAL_MS`,
`modes.ts`).

The ingest and platform scenarios (`tests/scenarios/ingest/s-ingest-0[1-5].spec.ts`,
`tests/scenarios/platform/s-plat-01.spec.ts`; mode A, S-PLAT-01 also mode C) talk to the
upload route byte by byte: S-INGEST-01 (key created, working, expired, revoked; one 401 body for
every reason; `POST /api/v1/logs` → 404 is S-COMPAT-01's), S-INGEST-02 (first upload: ssh/https normalised into
one repository, branch, user, contexts, re-uploads without duplicates; the session list only shows
sessions that have a `claude` log; an append and a re-upload write only the changed blocks; the
session span from both logs: reopening, upload order, the state of the previous version), S-INGEST-03 (structural 400s, malformed NDJSON as a `failed`
queue row, NUL, the four gzip shapes, 413 for oversize and gzip bombs under `LOGS_MAX_BODY_MB=2`),
S-INGEST-04 (6000-line Cyrillic/emoji transcript in three v2 chunks: retry, out of order, every
parameter refusal, a foreign uploadId, byte-exact assembly, last writer wins, the Logs tab),
S-INGEST-05 (own stand with a 256 MB heap and a 3 s lease: a 300 MB transcript through ingest, every
background job and the reads, its peak memory against the 50 MB one; a server killed during an
ingest; a line taken after `LOGS_MAX_LINE_MB` was raised; the move of old bodies to blocks across a
kill),
S-PLAT-01 (`/health`, `/health/version`, the strict CSP / `X-Frame-Options` / `nosniff` on API,
SPA, `/static` and `/assets` responses, error bodies without stacks or paths, no CORS; a dropped
chunk or session-list request is made again).

S-M2M-01 (`tests/scenarios/platform/s-m2m-01.spec.ts`, mode A, `@serial`, on a stand of its own)
follows `m2m/README.md` as a platform's operator does: the real token generator, the `.env` line
through `docker compose config`, the provisioning calls, the installer command taken from the
document's text and run with `npx` in a repository without `.claude/`, and a session of the installed
hook visible in the team. Then the rest of the M2M API: refused tokens, a missing and a malformed
`M2M_TOKEN_HASHES`, a repeated provisioning run, keys, settings at every level, user and team
lifecycle, rotation with two tokens, the log and the switch on Admin → M2M. The first sign-in of a
created user is checked per auth mode in S-AUTH-07 (step 7) and S-AUTH-10 (step 18); `azure-oauth`
has no stand. A new command or call in that document may need a change here.

S-PROF-01 (`tests/scenarios/platform/s-prof-01.spec.ts`, mode A, `@serial`, on a stand of its own with
`LOGHUB_PROFILING=1` and two cluster workers) covers the profiling mode: the units recorded in
`logs/perf/`, one request per list on a page load of Home (step 5), findings forced from the page, Admin → Profiling, the refusals of `tab-summary` and the
14-day retention. Step 2 also guards the probe: it fails with one list of every job or upload method the probe did
not find and every unit of `EXPECTED_UNITS` (`server/profiling/units.cjs`) that did not run. After a
rename of a job's class or method, change the entry there. The mode off is step 12 of S-PLAT-01; the
registry row of the tab has `needsProfilingMode`, so no tour walks it.

The hook scenarios (`tests/scenarios/hook/s-hook-0[1247].spec.ts`, `s-hook-09.spec.ts`, helper
`helpers/hook-process.ts`) run the real hook scripts as child processes in throwaway projects under
`os.tmpdir()`. S-HOOK-01, -04 and -07 never reach the stand (fake log hub, closed ports, the OTEL
receiver itself), so they run in mode A only; S-HOOK-02 and -09 upload to the stand but do not
depend on the auth mode, so they run in mode A only too. S-HOOK-01 (a Stop run: v2 route, key header, current-session-first order, `parentSessionId` /
`workflowRunId`, `journal.jsonl`, hook-status and harness only on the current artisyn body, the
manifest skip/prune, SessionEnd, the upload lock), S-HOOK-02 (torn NDJSON repaired byte for byte,
dropped-line diagnostics, nothing secret in hook.log, telemetry or bodies, `edit_result` without
content, the stand ingests the repaired files), S-HOOK-04 (closed, silent, 500 and 401 servers,
early exits of every hook, the prompt hook's background upload and its throttle and watchdog,
`callLlmAsync` with a broken/hanging/missing `claude`, two Stops at once), S-HOOK-07 (the receiver:
argv, Origin/Referer 403, 415, OPTIONS 405, path-trick session ids, owner 409 on register and
shutdown, the 413 wire cap, gzip/br, loopback-only binding, idle exit, 20 concurrent writes) and
S-HOOK-09 (the BUILT plugin unpacked from the stand's installer tarball, run per `hooks.json` in
session order: repository, branch, user, cost, Logs, sub-agent, harness elements, the Installed
Hooks page up to date and outdated, the `?v=` baseline, `broken-upload-file` appearing and
clearing, public model pricing). Since the 2026-12-04 hardening (FR-28) a `?v=` download still
answers 200 but writes nothing: the latest version is always the bundled `installer-version.json`,
and a stale `latest-hook-version.json` in `tmp/scenarios/stand/public/static` is ignored. The `[win]` killProcessTree check
of S-HOOK-04 is a separate test pinned with `test.fail`: it found a product bug (GitHub issue #211).

S-COMPAT-01 (`tests/scenarios/hook/s-compat-01.spec.ts`, mode A) runs two real historical hooks,
frozen once into `tests/fixtures/legacy-hooks/<ver>/` by `scripts/scenarios/freeze-legacy-hook.mjs
--commit <sha> [--label <ver>]` (read-only `git archive` of `hook/.claude/telemetry_tool/` at the
commit, without `__tests__`/`.env*`, plus `FROZEN.json` `{ commit, version }`; an existing
directory is never overwritten without `--force`). Commits come from
`git log --format=%h -- hook/.claude/telemetry_tool/version.json`; the last commit of a version
is the parent of the bump past it. 1.6.2 (`4d4e6d9^`, the last before 1.7.0) knows only
`POST /api/v1/logs`: every upload is a 404, the hook exits 0 and counts every file as failed
(fail-open), nothing reaches the server. 2.6.1 (`577386b^`, the last before 2.8.0) uploads by v2:
sub-agents under their parents and the workflow run, an «outdated» hook state, and its 900 KB
chunk form resumed from `.claude-logs.pending` after a failed chunk (a recording proxy in front of
the stand injects the failure). A frozen hook runs from a throwaway copy and is never edited.

The installer scenarios (`tests/scenarios/installer/s-inst-0[124].spec.ts`, mode A — the CLI does
not depend on the auth mode) run the CLI from the stand's own installer tarball (`helpers/installer.ts`)
against throwaway git projects with a fake `claude` and a fake log hub. S-INST-01 (early exits, the
`.claude/` prompt, the exact plugin tree and the manifests the build script defines —
`scripts/build-hooks-installer.js` is `require`d for `MARKETPLACE_NAME`, `PLUGIN_NAME`,
`HOOK_JS_FILES`, `buildPluginJson`, `buildMarketplaceJson` and the `INSTALL_HOOK.md` event parser —
the user's settings byte for byte, the nine OTEL env keys in the gitignored
`.claude/settings.local.json` and none in `.claude/settings.json` (step 6), a drifted recorded port
repointing both local endpoints with the «rewrote stale Artisyn OTEL endpoints» Note (6b), a legacy
layout with the keys in `settings.json` moved to `settings.local.json` with the «moved the Artisyn
OTEL env keys» Note (6c), two `claude plugin` calls, the receiver smoke test, the installed Stop
command uploading with the configured key); a second test runs the real `claude plugin validate` on
the installed marketplace and plugin and is skipped when no `claude` is on PATH. S-INST-02 (the key
only in `log-hub.local.json`, 0o600 on POSIX, git status and `.gitignore` entries — neither
`.claude/settings.local.json` nor its `.bak` shows up — destination-change warning, key
replacement, a tracked local config aborts); its step 9 (atomic writes under a concurrent reader) is
a separate test pinned with `test.fail` on Windows — it found a product bug (task Notes). S-INST-04
(uninstall removes only its own files and keys — the OTEL keys from `settings.local.json` too —
keeps a user hook sharing the installer's matcher group, leaves a foreign OTEL collector alone: a
non-loopback logs endpoint in `settings.json` (no local shadow written, step 3), a loopback one on a
non-Artisyn port in `settings.local.json` (3b), all nine keys committed on the user's own collector
(`settings.json` env identical after install and uninstall, no local OTEL key, 3c) — and survives a
locked plugin file — PowerShell `FileShare.None` on Windows, a 0o500 directory on POSIX).

Each root's `artisyn.jsonl` carries the hook's `SessionStart`/`SessionEnd` lifecycle lines at the
transcript's first and last timestamp. Without them the session's end time is its last
`prompt_start`, and the work-time report (which clamps each session's work interval to that end)
would drop the last turn.

# Screen tours (`tests/scenarios/tours/`)

Every screen, tab and guard state of the web client is a row of
`tests/scenarios/tours/screen-registry.ts` (`ScreenRow`: `id`, `route` pattern from
`client/src/app-routes.ts`, optional `query`/`tab`, `role`, `modes`, `title`, `docRef` and an anchor —
`expectText` / `expectTestId` / `expectSelector` / `expectUrl`, with `{param}` placeholders). The
module imports nothing (Node type stripping loads it for the doc audit, block J); `docRef` points at
a help article heading the audit compares the screen with.

Nine browser stories walk the rows by role (`tour-01-anon` … `tour-09-help-consent`, title tag
`@TOUR-NN`; `tour-01` runs in A, B and C, the rest in A) through `tour-kit.ts`: `TourWalker.screen()`
opens a row in its own `test.step`, checks the anchor and the active tab trigger, then the four
health checks of every screen — no error screen text, no `pageerror`, no `console.error` outside the
allowlist, no `/api/*` answer ≥ 400 outside the row's `expectedNetwork` (judged after the page's API
requests settle). After a sign-out (`POST /auth/logout`) only requests sent after it are judged: one
already in flight may come back 401, one sent later is an app bug. Failures are collected and reported together by `finish()`, which also fails when a
row of the story was never walked. `expectTabsOnScreen()` compares the rendered
`tab-<group>-<id>` triggers with the registry (the runtime layer of the meta-test).

`tour-10-registry` needs no browser: it imports `APP_ROUTES`, the `tab-ids.ts` constants,
`VIEW_OPTIONS`, `ALL_REPORTS` and `helpNav` from `client/src` and fails on any route / tab / view /
report / article without a row (or a row without its screen), on help files that differ from
`helpNav`, on params a story does not provide, and on `docRef` files or headings that do not exist.

Facts the tours pin (code wins over the 06 design): mode A auto-identifies any local cookie-less
browser as user #1, so the anonymous story reaches the identify form through «Edit email»; a
restricted team's owner may read a member's raw logs (a manager may not — checked by S-SESS-12
step 4, no longer by tour 5); someone else's team page
stays on «Loading team…»; a restricted member's repository view gets a 403 on its settings; there is
no Token Flow tab any more.

# Checks of the runner itself

`scripts/__tests__/scenarios-stand.test.js` and `scenarios-run.test.js` (part of
`npm run test:scripts`) cover the pure logic: schema names, mode env, input hash, orphan schema
labels, argument parsing, mode-B passes, the mode A / corpus two-invocation layout (worker rule,
grep split, empty halves), fingerprint diffs, source-map rebasing.
`scripts/__tests__/coverage-compare.test.js` covers the coverage merge and the mutation scores. The
former smoke scenario `tests/scenarios/platform/stand-smoke.spec.ts` was deleted on 2026-12-08:
`/health` and the auth mode are checked by S-PLAT-01 and S-AUTH-07, and every scenario uses the
fixtures.

# The published-site check (S-SITE-01, outside the suite)

`tests/site/s-site-01.spec.ts` checks the GitHub Pages site, the "Why Log Hub" deck and the
one-pager: it builds the site itself (`scripts/site/build-site.mjs --out tmp/site-test/site`),
serves it under the Pages base path and walks it in Chromium. It is a build check of the published
site, not a product test, so it is not a scenario: no stand, its own config
`playwright.site.config.ts`, command `npm run test:site` (reports in `tmp/site-test/`). It needs
the internet (the deck loads reveal.js from cdn.jsdelivr.net). It is not a health check; CI runs it
on pull requests as the `site` job of `.github/workflows/checks.yml` (not a required check).

# Nightly runs in CI (`nightly-scenarios.yml`)

`.github/workflows/nightly-scenarios.yml` runs the whole suite
(`npm run test:scenarios -- --sequential --only scenarios,corpus`) every night at 03:00 UTC and on
manual "Run workflow". It is not a merge gate; it catches flaky scenarios and regressions on clean
machines and is the suite's only Linux run (the developer runs it on Windows).

- Matrix: branch `main` and `release` (each entry checks out its branch, so they never affect each
  other) × `ubuntu-24.04` (amd64) and `ubuntu-24.04-arm` (arm64) × 3 runs = 12 jobs, fail-fast off.
- **S-VSC-01 is left out** (`--grep '^(?!.*@S-VSC-)'`): VS Code needs a display, which the runners do
  not have. The nightly run therefore says nothing about the extension; it is checked by the full
  suite on a developer machine.
- **Checking a fix before the merge:** "Run workflow" on the fix branch with `this_branch` ticked
  runs all 12 jobs on that branch (2 architectures × 6 runs) and leaves the issue alone. The nightly
  schedule never tests a fix branch, and `release` stays red until the fix is merged there too.
- **A flake is a race: find its window first.** Read the order of requests and clicks around the
  failure in `trace.zip` of the red job's artifact, then make the test hit that moment on purpose
  (sweep a delay before the click) until the old code fails every time. A green repeat of the
  unchanged test proves nothing: TOUR-01 passed 24 of 24 on a developer machine with the bug still
  in, and failed 7 of 7 once the click was moved 160-190 ms after the page appeared.
- S-HOOK-10 pulls its image from three registries in turn (ECR Public, Docker Hub, `mirror.gcr.io`;
  `helpers/docker-laptop.ts`), because runners share IPs and hit the anonymous limits.
- Each job installs the dependencies and Chromium, starts Postgres and Mailpit with
  `tests/scenarios/docker-compose.yml` (a `services:` container cannot take the Postgres flags) and
  runs with `LOG_HUB_TEST_TIMEOUT_SCALE=20` (2 mode A workers), the modes one after another: the
  night checks behaviour, not speed. The scale covers the test and helper timeouts, the speed limits
  and the stand's upload queue lease (150 ms × 20 = 3 s; unscaled, a slow runner lost it five times
  in a row and the upload failed with «worker stopped 5 times») and its secret pattern time limit
  (50 ms → 1 s). The job timeout is 360 min. `--sequential` is passed only when the
  checked-out runner knows it.
- A red job uploads `scenarios-<branch>-<arch>-<run>` (suite log, `tmp/scenarios/test-results`,
  stand logs; 14 days) and a short summary. The `report` job, once per run, comments the summaries
  of every red job on the open issue labelled `nightly-scenarios`, or opens that issue when none is
  open. Close the issue once the cause is fixed; the next red night opens a fresh one.
