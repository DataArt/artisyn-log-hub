---
type: "Task"
title: "Speed Up the Scenario Mode A Run"
description: "Cut the scenarios-a check from ~19 min to under ~7 min: event waits instead of fixed sleeps, then 3-4 Playwright workers on the same stand."
---

# 2026-12-07: Speed Up the Scenario Mode A Run

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** tests
**Owner:** denis.tsyplakov
**Created:** 2026-12-07
**Tracker:** GH-202 https://github.com/DataArt/artisyn-log-hub/issues/202

## Description

Speed up the scenario mode A run (~19 min, 94 tests, `workers: 1` in
`playwright.scenarios.config.ts`). Measured on 2026-12-06 from `tmp/scenarios/report/a`:

- **Time by folder:** view 6.4 min, hook 5.6 min, tours 1.8 min, installer 1.7 min.
- **Slowest tests:** S-HOOK-07 88 s, S-OTEL-01 (three tests: 80, 76 and 49 s), S-HOOK-01 80 s,
  S-HOOK-10 73 s, S-OTEL-02 62 s, S-INST-01 48 s.
- **Where their time goes:** mostly fixed sleeps and real hook/OTEL timeouts:
  - `waitForTimeout(11_000)` twice in s-otel-01;
  - 12 s in s-hook-01;
  - a series of 1–4.5 s sleeps in s-hook-07.

The plan has two steps:

1. **Safe step.** Replace fixed sleeps with event waits, and shorten server intervals via the
   stand env.
2. **Parallel workers.** Run 3–4 Playwright workers on the same stand. First audit shared state:
   `waitForQueueIdle` waits for the whole queue, some tests change admin settings, and there are
   global singletons. Tests that touch global state go to a serial project.

Target: mode A under ~7 min, with no scenario dropped and no flakiness.

Mode A is one integrated check on purpose (see `repo-health-checks.json`). Parallelism must not
split it with `--grep`, which could silently drop a scenario whose tag no split covers.

## Functional Requirements

- **FR-1:** Every fixed sleep (`waitForTimeout`, `setTimeout` promises) in the scenario suite that
  waits for a condition is replaced by a wait for that condition: a poll, a response or an
  element. A sleep stays only when the test proves that something does *not* happen within a
  window. It is then kept as short as the server interval allows, and a comment says why.
- **FR-2:** Server intervals that tests wait on (live-OTEL poll, realtime batch window, hook
  timeouts, queue scheduler tick) can be shortened for the scenario stand through env. The
  production defaults stay unchanged.
- **FR-3:** The shared state between scenario tests is audited and the result written down:
  - helpers that wait for global conditions, such as `waitForQueueIdle` waiting for the whole
    upload queue;
  - admin or instance settings that tests change;
  - singletons such as the bootstrap admin, the pricing table and system info.
- **FR-4:** Tests that touch global state run in a serial Playwright project. Every other mode A
  test runs with 3–4 workers on the same stand and schema. Global helpers are scoped to the
  test's own data where possible, for example a queue wait per user, repository or session.
- **FR-5:** The scenario README and the `scenarios-a` instructions in `repo-health-checks.json`
  describe the new layout (parallel and serial projects) and its rules.

## Non-Functional Requirements

- **No dropped scenarios:** the number of tests run in mode A before and after the change is
  equal.
- **No flakiness:** the mode A run passes five times in a row on the host.
- **Bounded worker count:** the worker count fits the host. A Claude sandbox
  (`LOG_HUB_TEST_TIMEOUT_SCALE` > 1) may use fewer workers.

## Acceptance Criteria

- [ ] **FR-1:** grep finds no fixed sleep in `tests/scenarios/` that does not carry a comment
  explaining why.
- [ ] **FR-1:** S-HOOK-07, S-OTEL-01, S-HOOK-01, S-HOOK-10 and S-OTEL-02 together take at least
  half of their 2026-12-06 time.
- [ ] **FR-2:** the stand env shortens the named intervals. A production start with no such env
  keeps today's defaults.
- [ ] **FR-3:** the audit result (shared-state list and the decision for each item) is in the
  task's notes or in the scenario README.
- [ ] **FR-4:** `npm run test:scenarios -- --mode a --only scenarios,corpus` runs with more than
  one worker and finishes in under ~7 minutes on the host. The test count equals the one before
  the change.
- [ ] **FR-4:** five consecutive mode A runs pass.
- [ ] **FR-5:** the README and `repo-health-checks.json` match the new layout. The CLAUDE.md
  timing notes are updated if they change.

## Notes

<!-- Append timestamped notes here as work progresses -->
