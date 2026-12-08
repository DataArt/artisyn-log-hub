---
type: "Task"
title: "Speed Up the Scenario Mode A Run"
description: "Cut the scenarios-a check from ~19 min to under ~7 min: event waits instead of fixed sleeps, then 3-4 Playwright workers on the same stand."
---

# 2026-12-07: Speed Up the Scenario Mode A Run

**Status:** done
**Archived:** 2026-12-08
**Priority:** medium
**Type:** feature
**Module(s):** tests
**Owner:** denis.tsyplakov
**Created:** 2026-12-07
**Tracker:** GH-202 https://github.com/DataArt/artisyn-log-hub/issues/202

## Description

Speed up the scenario mode A run (~19 min, 94 tests, `workers: 1` in
`playwright.scenarios.config.ts`), whose slowest tests lose most of their time in fixed sleeps and
real hook/OTEL timeouts. Baseline (2026-12-06) slowest tests: S-HOOK-07 88 s, S-OTEL-01 (three
tests: 80, 76 and 49 s), S-HOOK-01 80 s, S-HOOK-10 73 s, S-OTEL-02 62 s, S-INST-01 48 s.

Two steps: first replace fixed sleeps with event waits and shorten the remaining windows (FR-1,
FR-2); then audit shared state and run 3–4 Playwright workers on the same stand, with tests that
touch global state in a serial pass (FR-3, FR-4).

Target: mode A under ~7 min, with no scenario dropped and no flakiness.

Mode A is one integrated check on purpose (see `repo-health-checks.json`). Parallelism must not
split it with `--grep`, which could silently drop a scenario whose tag no split covers.

## Functional Requirements

- **FR-1:** Every fixed sleep (`waitForTimeout`, `setTimeout` promises) in mode A specs, `corpus`
  specs and the shared helpers under `tests/scenarios/` that waits for a condition is replaced by a
  wait for that condition: a poll, a response or an element. A sleep stays only when the test
  proves that something does *not* happen within a window. It is then kept to one interval plus a
  margin, and a comment says why. Poll-loop delays inside a condition wait with a deadline (e.g. in
  `helpers/queue.ts`) are not fixed sleeps.
  - S-OTEL-01's client-poll windows use Playwright `page.clock` (install, then `runFor` /
    `fastForward` past `OTEL_SESSION_POLL_MS`) instead of real time.
  - **Grey-box waits.** Where a test now waits blindly for the server or hook to finish (or to
    prove that it did nothing), it instead looks inside and waits for a definite state: e.g. the
    upload-queue rows of its own user / session reaching a terminal status, the OTEL projection
    having processed its session, the hook receiver having flushed or gone idle. A "nothing
    happens" window becomes "the component reached the state where it would have acted, and did
    not act" wherever such a state is observable, so the window is no longer a fixed sleep. The
    state is read through what the stand already exposes (test helpers that query the stand's
    `scn_*` schema, as `helpers/queue.ts` does; existing routes; receiver state files / logs). The
    plan lists, for each named slow test, the state it waits on. No new production route or shipped
    hook change is added just for observation; if a window has no observable state, it stays a
    commented sleep per the rule above.
- **FR-2:** Intervals that tests wait on are shortened for the scenario stand through existing
  knobs:
  - server intervals via their existing env vars, set in `tests/scenarios/modes.ts`
    (`OTEL_PROJECTION_INTERVAL_MS`, etc.; the queue tick `UPLOAD_QUEUE_INTERVAL_MS=50` is already
    set);
  - hook receiver idle timers via the existing `idleTimeoutMs` option / `ARTISYN_OTEL_IDLE_TIMEOUT_MS`,
    set per spawn in the specs or in the `helpers/hook-process.ts` defaults (never in `modes.ts`).
  - Production defaults and floors stay unchanged, including the 5000 ms floor on
    `OTEL_REALTIME_MIN_INTERVAL_MS` and the receiver's `RT_MIN_INTERVAL_MS`. No shipped hook code,
    default or protocol changes.
  - The receiver realtime interval (`RT_MIN_INTERVAL_MS` = 5000 in `otel-receiver.js`, no knob) is
    "not tunable"; s-hook-01's 12 s window becomes a wait for the `rt-disable` line in
    `receiver.log` plus one 5 s interval with a margin.
  - The plan lists every interval touched as a table: interval → env var / option → production
    default → stand value ("not tunable" where there is no knob).
- **FR-3:** The shared state between scenario tests is audited and the result written down:
  - shared upload-queue throughput (one scheduler for all workers) and whether the per-user
    `waitForQueueIdle` timeouts (15 s / 30 s / 60 s) need scaling for N workers
    (`waitForQueueIdle` itself is already filtered by user and needs no rescoping);
  - helpers and assertions that read global tables or counts without a user, repository or
    session filter (instance-wide stats, admin lists, "latest row" queries);
  - admin or instance settings that tests change;
  - singletons such as the bootstrap admin, the pricing table and system info;
  - host-level resources outside the DB, each with whether its name or path is unique per test:
    the stand static dir (s-hook-09's `latest-hook-version.json`, installer files), fixed
    `tmp/scenarios/*` paths (e.g. `tmp/scenarios/site` in s-site-01), files under `STAND_RUN_DIR`
    (upload queue dir, session-part cache read by s-sess-03), Docker laptop container names, fake
    HOME / receiver `port.json` / token state from `helpers/hook-process.ts`, fixed ports and
    process-wide env;
  - wall-clock assertions and tight windows (`elapsedMs <` bounds in s-hook-04, `HOOK_WALL_MS` in
    s-hook-10, `Date.now() - sentAt < 15_000` in s-otel-01, timing checks in s-hook-01, s-hook-09,
    s-compat-01, s-sess-01, 2–3 s `expect.poll` windows, s-hook-07 `idleTimeoutMs + 500` windows),
    with the decision recorded for each.
- **FR-4:** Parallel and serial layout:
  - The unit of parallelism is the spec file: `fullyParallel` stays `false`, so tests inside one
    file keep their order on one worker.
  - A test that writes admin, instance or pricing settings, or reads data across all users, is
    marked `@serial` in its title; every other test is parallel. A caller of a global helper that
    cannot be scoped to its own user, repository or session is `@serial`. A test that uses a
    host-level resource not unique per test is `@serial`, unless its helper is changed to make the
    resource unique. The `corpus` project is classified by the same rule.
  - A wall-clock bound is never loosened to pass in parallel: the assertion moves to `page.clock`
    or a grey-box state, or its test goes to the serial pass, or the bound stays unchanged and is
    proven stable under N workers by the five-run check.
  - Projects: `mode-a` (grep `@mode-a`, grepInvert `@serial`) and `mode-a-serial`
    (`@mode-a` and `@serial`); `corpus` likewise split if any corpus test is serial.
  - `scripts/scenarios/run.mjs`: `runPass` changes so one stand runs an ordered list of Playwright
    invocations, then stops the stand and reports coverage once. The mode A stand runs the
    parallel invocation (`mode-a` + `corpus`, N workers, report label `a`) first, then the serial
    one (`mode-a-serial` + `corpus-serial`, 1 worker, report label `a-serial`) on the same stand
    and schema. The serial invocation runs whether or not the parallel one failed and never
    overlaps it; if the stand is not healthy after the parallel invocation, the serial one is
    reported as `stand-failed` instead of run. Both invocations are rows in the run summary; the
    step fails if either fails. The corpus-only pass (`--only corpus`) uses the same layout.
  - A user `--grep` is ANDed with each half's filter in the b-backoff lookahead form (parallel =
    user grep + `--grep-invert @serial`; serial = `(?=.*@serial\b)(?=.*(?:<grep>))`). A half that
    matches no tests is skipped and logged (`skipWhenEmpty`), never failed.
  - The build-script test under `scripts/__tests__` covers the one-stand/two-invocation structure,
    no grep, a grep hitting only a parallel test and a grep hitting only an `@serial` test.
  - Every serial test restores any global setting it changed in a `finally` / `afterEach` /
    fixture teardown, so the restore also happens when the test fails or times out.
  - Modes B–E keep 1 worker.
- **FR-5:** The scenario README and the `scenarios-a` instructions in `repo-health-checks.json`
  describe the new layout (parallel and serial passes), the `@serial` rule and the worker-count
  override; `scenarios-a` `timeoutSeconds` is lowered from 1200 to 600.
- **FR-6 (added 2026-12-08, owner):** a nightly GitHub Actions workflow runs the full suite
  (`npm run test:scenarios -- --only scenarios,corpus`) to catch flaky scenarios and regressions
  on clean machines and to add Linux coverage.
  - Triggers: `schedule` at 03:00 UTC daily, and `workflow_dispatch`.
  - Branches `main` and `release`, independently: each matrix entry checks out its branch by `ref`.
  - Per branch 3 runs on `ubuntu-24.04` (amd64) and 3 on `ubuntu-24.04-arm` (arm64), each on its
    own runner: 12 jobs, `fail-fast: false`. The repo is public, so these runners cost no minutes.
  - Each job: install dependencies and Playwright Chromium with its system deps, start Postgres
    and Mailpit with `tests/scenarios/docker-compose.yml` (`services:` cannot pass the Postgres
    flags), run the suite.
  - A red job uploads `tmp/scenarios/test-results` and the stand logs as an artifact named by
    branch, arch and run.
  - Red runs go to **one** open GitHub issue, found by its label (`nightly-scenarios`): if one is
    open, one report job per workflow run adds a single comment (per red job: branch, arch, run,
    failed tests; plus the run URL); only when none is open does it open a new one. One report
    job, not one per matrix job, so parallel red jobs cannot race into two issues.
  - Run time is not a constraint (owner: up to ~5× the host time is fine): generous job timeouts,
    and a slower runner may use fewer workers or a test timeout scale.
  - Linux-specific failures the first runs show are fixed or pinned with a linked issue, like the
    existing `[win]` pins.

## Non-Functional Requirements

- **No dropped scenarios:** the number of tests run in mode A (scenarios and corpus) before and
  after the change is equal, with zero skipped.
- **No flakiness:** the mode A run passes five times in a row on the host.
- **Bounded worker count:** the mode A parallel pass uses `SCENARIOS_WORKERS` if set, else 4 on
  the host, else 2 when `LOG_HUB_TEST_TIMEOUT_SCALE` > 1. The run log prints the chosen count.

## Acceptance Criteria

- [ ] **FR-1:** a grep for `waitForTimeout(`, `setTimeout` promises and any local `sleep(` /
  `delay(` helper in mode A specs, corpus specs and shared helpers under `tests/scenarios/` finds
  only negative-window sleeps, each with a comment naming the interval it covers (one interval +
  margin); poll-loop delays inside a wait with a deadline are excluded.
- [ ] **FR-1:** S-HOOK-07, S-OTEL-01, S-HOOK-01, S-HOOK-10 and S-OTEL-02 together take at most
  half of their 2026-12-06 time. This is a best-effort target (the owner wants it as fast as
  possible, using grey-box waits): if a window cannot be shortened without changing the shipped
  hook's 5 s realtime floor, the measured result and the remaining blocker per test are recorded
  in Notes instead of failing the task; the overall mode A < ~7 min target stays binding.
- [ ] **FR-2:** every row of the FR-2 interval table is set by the stand; a server or hook started
  without these settings uses the production default, and production floors still hold.
- [ ] **FR-3:** the audit result (shared-state list and the decision for each item) is in the
  task's notes or in the scenario README.
- [ ] **FR-6:** the nightly workflow has a `0 3 * * *` cron and `workflow_dispatch`; one run shows
  12 jobs (2 branches × 2 arches × 3); a failing job cancels none of the others and uploads its
  traces and stand logs; two red runs leave exactly one open `nightly-scenarios` issue, the later
  run adding one comment that lists every red job of that run; after that issue is closed, the next red run opens a new
  one.
- [ ] **FR-4:** `npm run test:scenarios -- --mode a --only scenarios,corpus` runs the parallel pass
  with more than one worker, and the Playwright passes (parallel + serial + corpus, stand build
  excluded, coverage off) take under ~7 minutes on the host. The test count equals the baseline
  taken on main before the change (recorded in Notes, separately for mode A and corpus), with zero
  skipped.
- [ ] **FR-4:** five back-to-back mode A runs pass with zero failures (retries stay 0); any failure
  resets the count.
- [ ] **FR-5:** the README and `repo-health-checks.json` match the new layout. The CLAUDE.md
  timing notes are updated if they change.

## Open Questions

_None._

## Common sense considerations

- Parallelism is per spec file; `fullyParallel` stays false.
- Serial tests are marked with an `@serial` title tag; default is parallel.
- Serial pass runs after the parallel pass via `run.mjs`, not Playwright `dependencies` (a parallel failure must not skip serial tests).
- Serial tests restore global settings they change.
- `corpus` follows the same `@serial` rule and is counted in the test-count check.
- Unscopable global helper ⇒ its callers are serial.
- No shipped-hook or production-floor change; existing env vars / receiver options only.
- Client poll windows use `page.clock`; the client poll and queue tick are dropped from the stand-env list.
- `waitForQueueIdle` is already per-user; the real risk is shared scheduler throughput.
- Worker count: `SCENARIOS_WORKERS`, else 4 on host, else 2 in a sandbox; modes B–E stay at 1.
- FR-1 scope: mode A, corpus and shared helpers; poll-loop delays with a deadline are not fixed sleeps.
- Timing = Playwright passes, stand build excluded, coverage off.
- Baseline count taken on main before the change; zero skipped.
- Five runs = back-to-back, zero failures, retries 0.
- `scenarios-a` `timeoutSeconds` lowered to 600.
- Per-test ≤ half-time criterion is best effort; grey-box waits (observe queue / projection / receiver state) replace blind windows where the state is observable.
- One stand runs the parallel then the serial Playwright invocation (`runPass` takes an ordered list); coverage reported once.
- Report labels `a` / `a-serial`; both are summary rows; step fails if either fails.
- Unhealthy stand after the parallel invocation ⇒ serial invocation reported `stand-failed`, not run.
- User `--grep` ANDed with the `@serial` split in the b-backoff lookahead form.
- Empty half is skipped and logged (`skipWhenEmpty`); build-script test covers no grep / parallel-only / serial-only greps.
- Corpus-only pass uses the same two-invocation layout.
- Wall-clock bounds are never loosened: `page.clock` / grey-box state, serial pass, or unchanged and proven by the five-run check.
- Audit includes host-level resources; a non-unique one ⇒ `@serial` or the helper makes it unique.
- Server intervals in `modes.ts`; receiver idle timeouts per spawn / `hook-process.ts`; `RT_MIN_INTERVAL_MS` "not tunable".
- Serial tests restore global settings in `finally` / teardown.
- FR-1 grep patterns: `waitForTimeout(`, `setTimeout` promises, local `sleep(` / `delay(`; remaining sleeps must be negative windows naming their interval.

## Notes

<!-- Append timestamped notes here as work progresses -->

- Baseline measurements (time by folder, where the slow tests spend their time): see `notes.md`.
