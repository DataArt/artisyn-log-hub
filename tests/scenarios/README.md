# Scenario suite

End-to-end scenarios that run against an **isolated stand**: `npm run test:scenarios` builds the
app into `tmp/scenarios/stand/`, starts its own server process on a free port and in its own
Postgres schema (`scn_<mode>_<8 hex>`) for each auth mode, drives it with Playwright and drops the
schema afterwards. It never uses the dev server on `:3000`/`:5173`, never writes into the dev
database's `public` schema and never touches `server/src/public/static` — the runner fingerprints
both before and after the run and fails if either changed.

Maintainer notes (stand layout, modes, fixtures, helpers) live in
[`docs/knowledgebase/test/scenarios.md`](../../docs/knowledgebase/test/scenarios.md). The older
suites are described in [`tests/README.md`](../README.md).

## Prerequisites

| Requirement | Why |
|---|---|
| Node.js 24 | the runner imports `tests/scenarios/modes.ts` directly through Node's built-in type stripping |
| [`bun`](https://bun.sh) | installs `client/` dependencies; the stand build runs that `vite` with Node |
| PostgreSQL | every stand gets its own schema in `DATABASE_URL` |
| Mailpit (SMTP + HTTP API) | mode B (`password-confirm`) confirms signups through real emails; mode D (`strict-managed`) sends set-password links through it |
| Playwright Chromium | `npx playwright install chromium` once |
| Internet (first run) and `npm install` in `vscode-extension/` | S-VSC-01 (mode A) downloads a VS Code copy into `tmp/scenarios/vscode/cache/` once (~350 MB, reused later), packages the extension with `npm run package` and drives it in its own profile — the developer's VS Code is never touched |
| Docker | the easiest way to get Postgres and Mailpit (`docker compose -f tests/scenarios/docker-compose.yml up`); **required by S-HOOK-10** (mode A), which runs the hook on a "laptop" container from `public.ecr.aws/docker/library/node:24-bookworm` (pulled once when missing) that reaches the stand at `host.docker.internal:<stand port>` |

`npm install` in the repo root, `server/`, `artisyn-hooks-installer/` and `m2m/` (S-M2M-01 builds the M2M token generator), and `bun install` in
`client/`, are assumed — the stand is built from the working tree.

## Environment

Start Postgres 16 and Mailpit in the background, then run the suite:

```sh
docker compose -f tests/scenarios/docker-compose.yml up -d
npm run test:scenarios
```

The compose file publishes Postgres on `5432` (user `postgres`, password `pw`) and Mailpit on
`1025` (SMTP) and `8025` (HTTP API), which are exactly the runner's defaults, so no variable has
to be set. Stop it with `docker compose -f tests/scenarios/docker-compose.yml down`.

The runner checks everything first (preflight) and exits with code **2** and a readable message
when something is missing: the database is unreachable, Mailpit does not answer (only when mode B
or D is selected), the Chromium browser is not installed, or a stray `tmp/scenarios/.env.local` exists
(the stand bundle would load it as overrides).

Docker is not part of the runner's preflight (only S-HOOK-10 needs it, and S-M2M-01 runs
`docker compose config`, which needs the CLI but no daemon): S-HOOK-10 checks
`docker info` itself as its first step and fails with a readable "S-HOOK-10 preflight: Docker is
not available" message — never a silent skip. It creates exactly one container, `scn-laptop-<run>`
(labels `artisyn.scenario=S-HOOK-10`, `artisyn.scenario.run=<run>`), and removes it at the end;
`docker ps -a --filter label=artisyn.scenario=S-HOOK-10` lists any left over by an aborted run.

### Environment variables

| Variable | Set by | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | you | `postgresql://postgres:pw@localhost:5432/postgres` | Postgres that holds the stand schemas |
| `MAILPIT_URL` | you | `http://localhost:8025` | Mailpit HTTP API (modes B and D) |
| `MAILPIT_SMTP` | you | `127.0.0.1:1025` | Mailpit SMTP, becomes the stand's `SMTP_HOST`/`SMTP_PORT` |
| `STAND_URL` | runner → Playwright | — | `baseURL` of the stand (`http://127.0.0.1:<port>`) |
| `STAND_MODE` | runner → Playwright | — | `a`, `b`, `c` or `d` |
| `STAND_SCHEMA` | runner → Playwright | — | the stand's schema, used by the `db` fixture |
| `STAND_RUN_DIR` | runner → Playwright | — | the stand's working dir; its `upload-queue/` and `export-import/` sub-dirs are the stand's `UPLOAD_QUEUE_DIR` and `EXPORT_IMPORT_DIR` |
| `STAND_STATIC_DIR` | runner → Playwright | `tmp/scenarios/stand/public/static` | the `public/static` the stand serves (installer tarball, `installer-version.json`, `latest-hook-version.json`): the built stand's, or `server/dist-scn/public/static` with `--dev`; read through `STAND_STATIC_DIR` of `helpers/hook-process.ts` |
| `STAND_ENTRY`, `STAND_COVERAGE_DIR` | runner → Playwright | — | the server build and the coverage dir of the stand, for a scenario that starts a stand of its own (`helpers/own-stand.ts`) |
| `STAND_ADMIN_EMAIL` | runner → Playwright | empty | mode D only: the stand's `ADMIN_CONTACT_EMAIL`, the strict-managed bootstrap admin (`admin-d-<runId>@arrakis.test`); the fixture exposes it as `stand.adminEmail` |
| `LOG_HUB_TEST_TIMEOUT_SCALE` | you | not set (1) | a number ≥ 1 that multiplies the test, `expect` and helper timeouts, the speed limits and the stand's upload queue lease and secret pattern time limit; for a slow machine or a run that checks behaviour, not speed (the nightly one sets `20`). A `timeout:` written in a single call is not multiplied: use `scaled(ms)` there when it is too short |
| `SCENARIOS_WORKERS` | you | not set (6; 2 when `LOG_HUB_TEST_TIMEOUT_SCALE` > 1) | workers of the mode A / mode C / corpus parallel invocation; a positive integer |
| `SCENARIOS_STAND_WORKERS` | you | not set (1) | `2`…`8` starts every stand in the production cluster mode (`CLUSTER_MODE=primary`, `LOGHUB_WORKERS`). Opt-in: S-REPO-11 and S-INGEST-02 assert one-process behaviour and fail on a cluster stand |
| `SCENARIOS_COVERAGE` | you | not set | `1` starts the stand with `NODE_V8_COVERAGE`; after each stand the runner writes a c8 report to `tmp/coverage/scenarios-<runId>/<mode>/report/` |
| `PUBLIC_BASE_URL` | runner → stand | `STAND_URL` | base URL of links in emails; required in modes B and D |
| `ADMIN_CONTACT_EMAIL` | runner → stand | `admin@arrakis.test` (mode D: `admin-d-<runId>@arrakis.test`, fresh per run) | required in modes B and D |

The `runner → …` variables are set by `scripts/scenarios/run.mjs`; you never set them yourself.
The stand gets no `.env` file: its whole environment comes from `tests/scenarios/modes.ts`.

### Modes

| Mode | `AUTH_MODE` | `NODE_ENV` | Notes |
|---|---|---|---|
| A | `none` | `test` | identify-only login |
| B | `password-confirm` | `production` | `PASSWORD_POLICY=long`, SMTP to Mailpit; runs in two passes on two fresh stands (`@backoff` tests last), because login backoff counts per IP |
| C | `password` | `test` | signup + login |
| D | `strict-managed` | `production` | env as mode B (`PASSWORD_POLICY=long`, SMTP to Mailpit) plus a per-run `ADMIN_CONTACT_EMAIL`; the stand starts, stops and starts again on the same schema before Playwright runs (the second start must send no bootstrap email); one pass. No signup: the `users` fixture inserts a password-less user, seeds a set-password token and redeems it |

A scenario declares its modes with tags in its title: `@mode-a`, `@mode-b`, `@mode-c`, `@mode-d`.
A scenario whose behaviour does not depend on the auth mode runs in mode A only; `@mode-c` (or
`@mode-b`) is added only where the mode changes what is checked — a password login, the mode
matrix, a mode-C-only stand setting such as the 1 MB parts cache cap (S-SESS-03b) — per the
scenario audit of 2026-12-08.

### Runner options

```sh
npm run test:scenarios -- --mode a          # one mode (a, b, c, d or a list: a,c — all: a,b,c,d)
npm run test:scenarios -- --grep S-AUTH-01  # only matching titles
npm run test:scenarios -- --mode a --grep @TOUR-  # only the screen tours (tests/scenarios/tours/)
npm run test:scenarios -- --skip-build      # reuse tmp/scenarios/stand/ as is
npm run test:scenarios -- --dev --mode a --grep S-OTEL-01  # iterations: the warm dev stand, no build (see below)
npm run test:scenarios -- --only scenarios  # pick steps: scenarios, corpus, contract (all by default)
npm run test:scenarios -- --mode a --only corpus  # only the session corpus (tests/corpus/), mode-A stand
npm run test:scenarios -- --only contract   # only the API vs DB contract suite: no stand, no Mailpit, no browser
```

The `corpus` step runs the Playwright project `corpus` ([`corpus/`](corpus/), the session corpus of
[`tests/corpus/`](../corpus/README.md)) on the mode-A stand, in the same invocation as `mode-a` when
both are selected (and `corpus-serial` with `mode-a-serial`). The `contract` step runs `npm run test:contract` in `server/` after the modes, with the runner's
`DATABASE_URL` (see [`server/test/contract/README.md`](../../server/test/contract/README.md)).

**All modes run at the same time.** When a run selects several modes, each mode runs on stands of
its own (own free port, own `scn_*` schema, own run dir and report folder) at the same time as the
others; within a mode the passes keep their order (mode B: `b-main`, then `b-backoff`). Playwright
output is prefixed with the pass label (`[a] …`, `[b-main] …`); the summary keeps the declared
order. `--sequential` runs the modes one at a time (debugging). A full run on a 32-CPU host takes
~5 min (2026-12-08) instead of ~17 min one mode after another. Postgres needs
`max_connections` ≥ ~300 for this (up to 7 stands with a pool of 20 each, plus the workers' own
pools); `docker-compose.yml` sets 500.

**Modes A and C run as two Playwright invocations, each on a stand of its own, at the same time.**
A mode A pass (and an `--only corpus` pass) and a mode C pass:

| Invocation (report label) | Playwright projects | Workers | Runs |
|---|---|---|---|
| parallel (`a` / `c`, or `corpus` for a corpus-only pass) | `mode-a` + `corpus` / `mode-c` | N (see below) | every test of the mode **without** `@serial` |
| serial (`a-serial` / `c-serial` / `corpus-serial`) | `mode-a-serial` + `corpus-serial` / `mode-c-serial` | 1 | only the `@serial` tests (in mode A without the hook ones) |
| serial hook (`a-serial-hook`; part of `a-serial` when N ≤ 2) | `mode-a-serial-hook` | 1 | the `@serial` tests tagged `@S-HOOK-` |

- The serial half is isolated from the parallel one by its own stand and schema, not by time, so
  both run at once (`standPerInvocation` in `run.mjs`). Both are rows in the run summary with
  their own report folder under `tmp/scenarios/report/`, and the step fails if either fails.
  Coverage is reported once per stand.
- **Worker count:** `SCENARIOS_WORKERS` (a positive integer; anything else is a usage error, exit
  2) if set, else 2 when `LOG_HUB_TEST_TIMEOUT_SCALE` is greater than 1 (a slow machine), else 6. The
  runner prints the count in its log. Modes B, D and E keep one worker and one invocation.
- **`--grep`** is passed unchanged to the parallel invocation (its projects already leave
  `@serial` out); the serial invocation gets `(?=.*@serial\b)(?=.*(?:<grep>))`. A half that matches
  nothing is skipped and logged.
- **By hand:** `npx playwright test -c playwright.scenarios.config.ts --project mode-a` no longer
  includes the `@serial` tests; add `--project mode-a-serial --project mode-a-serial-hook` (with `--workers 1`) for them. The
  same for `mode-c` / `mode-c-serial`.
- **Run dirs** (`tmp/scenarios/run-<runId>/`, stand log, upload queue, export staging) older than
  6 h are deleted when a stand starts, like the orphan schemas.
- **The `@serial` title tag** marks a test that must not run next to others: it writes admin,
  instance or global pricing settings, reads data across all users, uses a host-level resource
  that is not unique per test. Serial tests restore what they change in `finally` / teardown.
  A wall-clock bound on a hook's process start (`run…().elapsedMs`) is «logic + `HOOK_SPAWN_SLACK_MS`»
  (`helpers/hook-process.ts`, 5 s): all modes run at once and a loaded Windows host takes up to
  ~4 s to start a Node process; the logic itself is pinned by the hook's own log lines.
  Every other test must keep its writes scoped by its own user / session / team / run id, so it
  can share the stand with other workers. The per-file decisions are in the task's
  [shared-state audit](../../docs/tasks/todo/2026-12-07-scenarios-mode-a-speedup/research/shared-state-audit.md)
  (summary in the KB article).
- The stand projects OTEL every 500 ms (`OTEL_PROJECTION_INTERVAL_MS` in `modes.ts`; the
  production default stays 5000 ms). Client polls in S-OTEL-01/-02 (and in the site check
  S-SITE-01, outside this suite) run on Playwright's `page.clock`; hook waits poll the receiver's own state files instead of sleeping.

**Warm dev stand (`--dev`, iterations only).** Instead of building `tmp/scenarios/stand/`, the
runner uses an unbundled build kept up to date by a background supervisor,
[`scripts/scenarios/dev-stand.mjs`](../../scripts/scenarios/dev-stand.mjs): `tsc --watch` of the
server into `server/dist-scn` (a sibling of `server/dist`, so every `__dirname`-relative path works as
in `start:dev`), `vite build --watch` of the client into `server/dist-scn/public` (precompressed after
each build), the installer tarballs into `server/dist-scn/public/static` on every change under
`hook/.claude/telemetry_tool` or `artisyn-hooks-installer/src`, and `build.origin.json`. The first
`--dev` run starts it (detached, log `tmp/scenarios/dev-stand/supervisor.log`) and it keeps running;
`node scripts/scenarios/dev-stand.mjs --status` / `--stop`. Before the passes the runner waits until
every part is `ready` and was rebuilt after your last edit (a part that does not rebuild within 5 s
counts as not affected). Each pass still starts its own stand process from `server/dist-scn/main.js`
on a fresh schema. Differences from the built stand: no ncc bundle, the help pages are generated only
when the supervisor starts (restart it after editing `user-docs/`), and no coverage (`SCENARIOS_COVERAGE`
is ignored). The final verification (`finalRun`) always uses the built stand.

The stand is rebuilt only when its inputs changed (content hash of `client/`, `server/src`,
`server/drizzle`, `hook/`, `artisyn-hooks-installer/`). The HTML report lands in
`tmp/scenarios/report/<pass>/`, the stand's log in `tmp/scenarios/run-<runId>/<mode>/stand.log`.

The stand build updates the installer in place, like `npm run build`, so never run the two at the
same time.

### Frozen legacy hooks (S-COMPAT-01)

`tests/fixtures/legacy-hooks/<version>/` holds old hook versions exactly as they shipped; they stand
for users who never upgrade and are never edited or refreshed. To freeze another version (read-only
`git archive`, the version is checked against the commit's `version.json`):

```sh
git log --format=%h -- hook/.claude/telemetry_tool/version.json   # find the commit
node scripts/scenarios/freeze-legacy-hook.mjs --commit <sha> [--label <version>]
```

The installer scenarios (`installer/`) need nothing extra: they run the CLI from the stand's own
installer tarball with a fake `claude`. The one test that runs the real `claude plugin validate` is
skipped when no `claude` is on PATH.

## Running every suite

| Suite | Command | Run from | Needs |
|---|---|---|---|
| Server (Jest, real DB) | `npm run test` | `server/` | Postgres |
| Client (Vitest) | `bun run test` | `client/` | nothing |
| Hook (`node --test`) | `npm test` | `hook/` | nothing |
| Installer (`node --test` via tsx) | `npm test` | `artisyn-hooks-installer/` | nothing |
| Build scripts (`node --test`) | `npm run test:scripts` | repo root | nothing |
| Tests typecheck | `npm run typecheck:tests` | repo root | nothing |
| Scenarios (this suite; also nightly in CI on Linux amd64 + arm64, `.github/workflows/nightly-scenarios.yml`) | `npm run test:scenarios` | repo root | Postgres, Mailpit, Chromium |
| API vs DB contracts | `npm run test:contract` | `server/` | Postgres (also the `contract` step of `npm run test:scenarios`) |
| Log-format corpus | `npm run test:scenarios -- --mode a --only corpus` | repo root | as scenarios — being added; until then `--only corpus` is rejected |
| Published site check (S-SITE-01, `tests/site/`; a build check of the GitHub Pages site and deck, not part of this suite; runs in CI, job `site` of `checks.yml`) | `npm run test:site` | repo root | Chromium, internet (reveal.js from cdn.jsdelivr.net); no stand |
| Documentation audit | `npm run audit:docs` | repo root | a logged-in Claude Code (`claude -p`) — being added |

The server tests, `npm run build` and the dev-server e2e suite share resources and must run one at
a time. The scenario suite is independent of the dev server, but it builds into the same installer
directory as `npm run build`, so it belongs to that serial group too.
