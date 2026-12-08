---
type: "Plan"
title: "Speed Up the Scenario Mode A Run: Implementation Plan"
description: "Grey-box and page.clock waits instead of fixed sleeps, a 500 ms OTEL projection tick on the stand, then one stand running a 4-worker parallel pass and a 1-worker @serial pass."
---

# Implementation plan: Speed Up the Scenario Mode A Run

## TL;DR

- **Test-only change.** Specs, helpers, the Playwright scenario config and `scripts/scenarios/run.mjs`
  change. The product does not: no shipped hook code, production default or production floor
  changes. The one server edit is a doc comment.
- **One stand, two Playwright invocations.** `runPass` takes an ordered list of invocations:
  - the parallel one: `mode-a` + `corpus`, N workers, report label `a`;
  - then the serial one: `mode-a-serial` + `corpus-serial`, 1 worker, report label `a-serial`.
  - Both run on the same stand and schema. Coverage is reported once.
  - Rejected: Playwright `dependencies`, because a parallel failure would skip the serial tests.
  - Rejected: a second stand, which would cost one more server boot and schema and gain nothing.
- **`@serial` title tag on exactly 6 tests**, all in mode A (audit: `research/shared-state-audit.md`):
  s-adm-01, s-adm-02, s-ingest-03, s-hook-09, s-repo-11, s-secrets-01. They took about 81 s in the
  baseline. Everything else is parallel, including all of corpus.
  - s-cost-01 stays parallel. Its pricing override is on a per-run model id, so it is not global
    pricing.
- **Grey-box waits through state the stand already exposes**:
  - `scn_*` rows;
  - the receiver's `receiver.log`, `heartbeat.json` and the queue dirs;
  - Playwright `page.clock` for client polls.
  - No new production route is added for observation.
  - Rejected: a test-only `--require` preload that scales timers inside the receiver. It would
    distort exactly the receiver intervals that s-hook-07 and s-hook-01 assert, such as the
    ≥ 4.5 s realtime floor. FR-2 keeps those intervals "not tunable".
- **Stand interval:** `OTEL_PROJECTION_INTERVAL_MS=500` in `tests/scenarios/modes.ts`. The 5000 ms
  production default is unchanged, and the tick is already guarded against overlap (`inFlight`).
- **External surface:** two additions.
  - A new runner env var `SCENARIOS_WORKERS`.
  - New Playwright projects `mode-a-serial` / `corpus-serial`, with the `@serial` tag convention.
  - `scenarios-a` `timeoutSeconds` drops from 1200 to 600.
  - Nothing in the product changes.
- **Expected result.** About 1140 s of parallel test time minus about 100 s of cut waits, spread
  over 4 workers, gives about 260 s. Add about 81 s for the serial pass, which makes about 6 min,
  under the 7 min target.
  - The critical path is s-otel-01, about 222 s today, as three tests on one worker.
  - The per-test "half the time" goal will be **missed**. The windows left in s-hook-07 and
    s-hook-10 have no knob, as the table below shows. Measured results and the blockers go into
    the task's notes, as the AC allows.

## Reference

Requirements: `docs/tasks/todo/2026-12-07-scenarios-mode-a-speedup/requirements.md` (plus the
answered `open_questions_ru.md`; analysis in `notes.md` and `research/shared-state-audit.md`).

## Architecture decisions

**Waiting and helpers**
- Grey-box waits reuse the existing helper models:
  - `helpers/queue.ts` `waitForQueueIdle` for upload-queue state;
  - `helpers/otel.ts` `waitForOtelProjected` for the projection;
  - `expect.poll` over `readHookLog` / receiver state files for the hook.
  - Any new wait helper goes into the matching existing helper file, not into a new module.
- Negative windows ("nothing happens") stay as sleeps only when no state is observable. They are
  one interval plus a margin of no more than 1 s, with a comment that names the interval.
- `page.clock` follows the existing s-otel-01 FR-10b pattern: `clock.install()` on the page
  **before** the polling view mounts, then `runFor` / `fastForward`.
  - A spec that mounted the view before installing the clock opens a fresh page for that step.
- **Upload-queue timeouts are not scaled for N workers.** The stand already caps the governor at
  200 ms per row and 2 s per pause.
  - When `waitForQueueIdle` times out, its error names the stand-wide backlog (pending rows of all
    users), so slow throughput can be told apart from a stuck row.
  - The governor stays on, because s-secrets-01 relies on it.
- **`helpers/hook-process.ts` port race:** the receiver start helpers retry with a new port when
  the child fails to bind the one `freeLoopbackPort()` released. They confirm the bind from the
  child's own `receiver.log` "listening" line. s-hook-04's "closed server" port becomes
  `127.0.0.1:1`, as it already is elsewhere in that spec.

**Wall-clock bounds and serial tests**
- Wall-clock bounds are never loosened. The audit's decision per bound applies:
  - `page.clock` for s-otel-01, s-otel-02 and s-site-01;
  - unchanged, and proven by the five-run check, for the bounds that depend on CPU load;
  - a bound that flakes in the five runs moves its test to `@serial`.
- Serial tests restore what they change in `finally` / teardown. s-adm-01, s-adm-02 and s-repo-11
  already do. s-hook-09 moves its `latest-hook-version.json` baseline reset into a `finally`.
  s-ingest-03's global clear cannot be undone and needs no restore in the serial pass.

**Runner contract** (the internal contract between the config chunk and the runner chunk)
- The serial filter is the title tag `@serial`, matched as `/@serial\b/`.
- Playwright projects:

  | Project | Selects |
  |---|---|
  | `mode-a` | `@mode-a`, with `grepInvert` `@serial` |
  | `mode-a-serial` | `@mode-a` and `@serial` |
  | `corpus` | corpus dir, with `grepInvert` `@serial` |
  | `corpus-serial` | corpus dir, only `@serial` |

- A pass is now `{ label, invocations: [{ label, projects, args, workers, skipWhenEmpty }] }`.
  Modes B–E get a single invocation with `workers: 1`, which keeps today's behaviour.
- Mode A and `--only corpus` passes get two invocations:
  - parallel: `a`, or `corpus` for the corpus-only pass, N workers;
  - serial: `a-serial` / `corpus-serial`, 1 worker, `skipWhenEmpty: true`.
  - `corpus-serial` is empty today (the audit found no serial corpus test). It is there on purpose:
    a future `@serial` corpus test lands in the serial pass instead of running in parallel
    unnoticed, and the `--only corpus` layout stays the same as mode A's.
- User `--grep` handling:
  - the parallel invocation passes the user grep through unchanged; its projects already exclude
    `@serial`;
  - the serial invocation uses `(?=.*@serial\b)(?=.*(?:<grep>))`.
  - An empty half is skipped and logged.
- Health check between the invocations: after the parallel invocation, `run.mjs` sends a single
  request to the stand's health endpoint with a short timeout (a few seconds). It does not reuse
  the start-up wait, which has a 120 s timeout. It also checks that the stand process is still
  alive. If either check fails, the serial row is `stand-failed` and is not run.
- Worker count: `SCENARIOS_WORKERS` (a positive integer) if set, else 2 when the env var
  `LOG_HUB_TEST_TIMEOUT_SCALE` parses to a number greater than 1, else 4. `run.mjs` reads the env
  var itself rather than importing `tests/timeout-scale.ts`. The count is passed as `--workers N`
  and printed in the run log.

**Interval table (FR-2)**

| Interval | Knob | Production default | Stand / test value |
|---|---|---|---|
| OTEL projection drain tick | `OTEL_PROJECTION_INTERVAL_MS` (env, `modes.ts`) | 5000 ms | 500 ms |
| Receiver idle exit (per-session receiver) | `idleTimeoutMs` / `ARTISYN_OTEL_IDLE_TIMEOUT_MS` (per spawn) | 600 000 ms | as set per spawn in s-hook-07 (1500–4000 ms); defaults in `hook-process.ts` unchanged |
| Receiver idle exit (shared receiver) | `--idle-timeout-ms` (per spawn) | 600 000 ms (`SHARED_IDLE_TIMEOUT_MS`) | as set per spawn |
| Receiver realtime interval | none (`RT_MIN_INTERVAL_MS`) | 5000 ms | not tunable |
| Receiver forward retry backoff | none (`FORWARD_BACKOFF_MIN/MAX_MS`) | 1000 → 60 000 ms | not tunable |
| Hook heartbeat stale window | none (`HEARTBEAT_STALE_MS`) | 15 000 ms | not tunable; s-hook-10 ages `heartbeat.json` instead |
| Receiver queue poll / backoff | none (`QUEUE_POLL_MS`, `BACKOFF_BASE_MS`) | 10 000 / 30 000 ms | not tunable |

**What each named slow test waits on**

| Test | Today | After |
|---|---|---|
| S-OTEL-01 | 2 × 11 s + 1.5 s fixed windows; `sentAt < 15 s`; `waitForOtelProjected` up to a 5 s tick each | `page.clock` past `OTEL_SESSION_POLL_MS` for the poll and pause windows and for the "row appears after one poll" bound; projection state via `waitForOtelProjected` on a 500 ms tick |
| S-OTEL-02 | real `LIVE_STATUS_POLL_MS` 10 s, `OTEL_SESSION_POLL_MS` 5 s, `OTEL_REPO_POLL_MS` 30 s; `< 10 s` bound | `page.clock` advances past each poll; projection on a 500 ms tick |
| S-HOOK-01 | 12 s silence | `rt-disable` line in `receiver.log` **and** the second `/v1/logs` POST returned 200, then one 5 s interval + 1 s margin (6 s) |
| S-HOOK-07 | idle sleeps up to `armedAt + 3500`; 4.5 s negative idle window; 2 real realtime intervals; 31 s forward backoff | positive idle waits become "receiver exited / `idle-exit` logged" (`waitForExit` / log poll); negative idle windows become one idle interval + 0.5 s; realtime and backoff waits stay log polls (not tunable, blocker recorded) |
| S-HOOK-10 | ≥ 15 s waiting for the dead receiver's heartbeat to go stale; 2 s recovery poll intervals | after power-off the test ages the dead receiver's `heartbeat.json` `ts` by more than `HEARTBEAT_STALE_MS` (models "a real boot takes longer"), then polls the queue state at 500 ms; the receiver queue poll and backoff stay (blocker recorded) |

## External surface

- **API:** none.
- **DB:** none.
- **Other:**
  - **Env var `SCENARIOS_WORKERS`** (new, read by `scripts/scenarios/run.mjs`): a positive integer
    that sets the worker count of the mode A / corpus parallel invocation. Unset means 4, or 2 when
    `LOG_HUB_TEST_TIMEOUT_SCALE > 1`. Invalid values make the runner fail with a usage error. It
    is a new optional knob of a dev script, so it is backward compatible.
  - **Playwright projects** in `playwright.scenarios.config.ts`:
    - new `mode-a-serial` and `corpus-serial`;
    - `mode-a` and `corpus` gain `grepInvert: /@serial\b/`.
    - Running `--project mode-a` by hand no longer includes the 6 serial tests. The README says so
      and shows the serial project. This is a dev-only contract, and modes B–E are unchanged.
  - **Title tag `@serial`** (new convention): it marks a test that writes admin, instance or global
    pricing settings, reads data across all users, or uses a host-level resource that is not
    unique per test.
  - **Run summary and report folders:** new rows and folders `a-serial` / `corpus-serial` under
    `tmp/scenarios/report/`. A serial row can show the new status `stand-failed`. These are
    dev-only output.
  - **`.claude/repo_config/repo-health-checks.json`:** `scenarios-a` `timeoutSeconds` drops from
    1200 to 600, and its instructions describe the two invocations. The command is unchanged.
  - **Stand env** (`tests/scenarios/modes.ts`): `OTEL_PROJECTION_INTERVAL_MS=500`.
    - It goes into the env shared by all stands, so modes B–E get the 500 ms tick too. They only
      wait for the projection faster; their worker count and layout are unchanged.
    - It uses an existing server env var. A server started without it keeps 5000 ms.
  - **Health-check budget:** the 600 s `scenarios-a` budget is sized for the host, where the
    Playwright passes take about 6 min plus the stand build. A sandbox run
    (`LOG_HUB_TEST_TIMEOUT_SCALE > 1`, 2 workers) can exceed it. That is outside this budget, and
    the check's instructions say so.
  - **Shipped hook and server behaviour:** unchanged.

## Test coverage plan

- **Build-script test** (`scripts/__tests__/scenarios-run.test.js`): extend the existing
  `modePasses` / `standPasses` describes. FR-4 requires this test; it is a build-script test,
  covered by `npm run test:scripts`. It covers:
  - mode A builds one pass with two invocations (parallel `a` with N workers, serial `a-serial`
    with 1);
  - no grep;
  - a grep that hits only a parallel test (the serial half is skipped);
  - a grep that hits only an `@serial` test (lookahead form);
  - the `--only corpus` layout;
  - the worker-count rule (`SCENARIOS_WORKERS`, timeout scale);
  - modes B–E keep a single invocation with 1 worker.
- **Scenarios:** no new scenario. The changed steps in s-otel-01, s-otel-02, s-hook-01, s-hook-07,
  s-hook-10, s-site-01 and the other specs that had sleeps are the verification.
- No algorithm or contract tests. No route or algorithm changes.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Stand interval and shared helpers | 4 | first; specs in chunks 2–4 use the helper changes |
| 2 | Client-poll specs on `page.clock` | 4 | after 1 (500 ms projection tick) |
| 3 | Hook and receiver specs | 5 | after 1 (port-retry helper) |
| 4 | Remaining sleeps and `@serial` tags | 4 | after 1; independent of 2–3 |
| 5 | Runner and Playwright projects | 6 | after 4 (tag name per Architecture decisions) |
| 6 | Docs, health-check config and final verification | 5 | last |

### Chunk 1 — Stand interval and shared helpers
The stand projects OTEL every 500 ms, and the shared helpers are safe to use from parallel workers.
Where: `tests/scenarios/modes.ts`, `tests/scenarios/helpers/` (queue, hook-process), the doc comment of `resolveOtelProjectionIntervalMs` in the server's OTEL facts constants
- [ ] The stand env sets `OTEL_PROJECTION_INTERVAL_MS=500`. A server started without it still uses 5000 ms. The server doc comment no longer says that only the contract suite sets the variable.
- [ ] A `waitForQueueIdle` timeout error names the stand-wide pending backlog as well as the user's own rows. Timeouts are unchanged.
- [ ] The receiver start helpers retry on a failed bind of the released port, confirming the bind from the receiver's own log, per Architecture decisions.
- [ ] No fixed sleep that waits for a condition remains in `tests/scenarios/helpers/` or `fixtures/`. Poll delays inside a wait with a deadline are allowed.

### Chunk 2 — Client-poll specs on `page.clock`
Client poll windows in S-OTEL-01, S-OTEL-02 and S-SITE-01 run on Playwright's clock instead of real time.
Where: `tests/scenarios/view/s-otel-01.spec.ts`, `tests/scenarios/view/s-otel-02.spec.ts`, `tests/scenarios/platform/s-site-01.spec.ts`
- [ ] S-OTEL-01's AC-17 / AC-25 windows (the two 11 s windows, the catch-up windows and the `sentAt < 15 s` bound) are driven by `page.clock` installed before the session tab mounts. No `waitForTimeout` remains for them.
- [ ] S-OTEL-02's live-status, session and repo poll waits advance through `page.clock`. Its `< 10 s` bound is asserted under the clock, not loosened.
- [ ] S-SITE-01's slideshow advance and pause windows run on `page.clock`, keeping the same lower and upper bounds.
- [ ] `npm run test:scenarios -- --dev --mode a --only scenarios --grep "@S-OTEL-01|@S-OTEL-02|@S-SITE-01"` passes. The run time of each test is recorded for chunk 6.

### Chunk 3 — Hook and receiver specs
Hook tests wait on receiver and hook state instead of blind windows, per the slow-test table.
Where: `tests/scenarios/hook/` (s-hook-01, s-hook-04, s-hook-07, s-hook-10)
- [ ] S-HOOK-01's silence window is the `rt-disable` log line plus a 200 response to the second POST, then a commented sleep of one 5 s interval plus a 1 s margin.
- [ ] S-HOOK-07's positive idle waits end on receiver exit or `idle-exit`. Each of its remaining negative windows is one idle interval plus at most 0.5 s, with a comment naming the interval. Realtime and backoff assertions are unchanged.
- [ ] S-HOOK-10 ages the dead receiver's `heartbeat.json` past `HEARTBEAT_STALE_MS` instead of waiting 15 s, and polls the recovery state at 500 ms.
- [ ] S-HOOK-04 uses `127.0.0.1:1` as its closed-server port. Its wall-clock bounds are unchanged.
- [ ] `npm run test:scenarios -- --dev --mode a --only scenarios --grep "@S-HOOK-01|@S-HOOK-04|@S-HOOK-07|@S-HOOK-10"` passes. The run time of each test is recorded for chunk 6.

### Chunk 4 — Remaining sleeps and `@serial` tags
The last fixed sleeps in mode A and corpus specs are gone or justified, and the six global-state tests are tagged.
Where: mode A spec files outside chunks 2–3 (e.g. s-plat-01, s-ingest-01, s-inst-04, s-sess-03, s-slife-08, s-repo-11, s-hook-09), `tests/scenarios/corpus/`
- [ ] A grep over mode A specs, corpus specs and shared helpers for `waitForTimeout(`, `setTimeout` promises and local `sleep(` / `delay(` finds only negative-window sleeps. Each has a comment naming the interval it covers, as one interval plus a margin.
- [ ] Exactly s-adm-01, s-adm-02, s-ingest-03, s-hook-09, s-repo-11 and s-secrets-01 carry `@serial` in their titles, per `research/shared-state-audit.md`.
- [ ] Every `@serial` test that changes a global setting restores it in `finally` / teardown. s-hook-09's latest-hook-version reset moves into a `finally`.
- [ ] The touched specs pass in one `--dev` batch.

### Chunk 5 — Runner and Playwright projects
One mode A stand runs a parallel then a serial Playwright invocation, per Architecture decisions → Runner contract.
Where: `playwright.scenarios.config.ts`, `scripts/scenarios/run.mjs`, `scripts/scenarios/stand.mjs` (export the health probe), `scripts/__tests__/scenarios-run.test.js`
- [ ] The config has the four projects from the Runner contract. `fullyParallel` stays `false`.
- [ ] `runPass` runs the invocations in order on one stand, never overlapping. The serial invocation runs even if the parallel one failed. It is reported `stand-failed` when the health probe fails after the parallel invocation. Coverage is reported once.
- [ ] Both invocations are rows in the run summary, and the step fails if either fails. The `--only corpus` pass uses the same layout. Modes B–E use one invocation with 1 worker.
- [ ] The worker count follows the `SCENARIOS_WORKERS` rule from External surface and is printed in the run log.
- [ ] A user `--grep` is ANDed with each half as specified. An empty half is skipped and logged.
- [ ] `npm run test:scripts` passes with the cases listed in the Test coverage plan.

### Chunk 6 — Docs, health-check config and final verification
Docs describe the new layout, and mode A is proven fast, complete and stable.
Where: `tests/scenarios/README.md`, `docs/knowledgebase/test/scenarios.md`, `.claude/repo_config/repo-health-checks.json`, `CLAUDE.md`, the task's `notes.md`
- [ ] The README and the KB article (`generated.at` bumped) describe both invocations, the `@serial` rule, `SCENARIOS_WORKERS`, the new projects, and the shared-state audit decisions or a link to them.
- [ ] `scenarios-a` in `repo-health-checks.json` has `timeoutSeconds: 600` and instructions for the two-invocation layout. The instructions note that the budget is for the host, not for a sandbox run with a timeout scale. The `scenarios-a` timing note in CLAUDE.md matches.
- [ ] `npm run test:scenarios -- --mode a --only scenarios,corpus` runs the parallel invocation with more than one worker. Its Playwright invocations together take under ~7 min with coverage off. The test count equals the baseline (mode A 90, corpus 5) with zero skipped.
- [ ] Five back-to-back mode A runs pass with zero failures (retries 0). A failure resets the count, and a test whose wall-clock bound flakes moves to `@serial`.
- [ ] `notes.md` records the measured time of S-HOOK-07, S-OTEL-01, S-HOOK-01, S-HOOK-10 and S-OTEL-02 against their 2026-12-06 baseline of 508 s, with the remaining blocker for each test that is not at half.
