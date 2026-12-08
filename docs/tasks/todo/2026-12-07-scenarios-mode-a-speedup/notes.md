---
type: "Note"
title: "Scenario Mode A Speedup: Notes"
description: "Evidence and measurements behind the scenario mode A speedup task."
---

# Notes

## 2026-12-08: Baseline measurements (moved from requirements.md)

Measured on 2026-12-06 from `tmp/scenarios/report/a` (~19 min, 94 tests, `workers: 1`):

- **Time by folder:** view 6.4 min, hook 5.6 min, tours 1.8 min, installer 1.7 min.
- **Slowest tests:** S-HOOK-07 88 s, S-OTEL-01 (three tests: 80, 76 and 49 s), S-HOOK-01 80 s,
  S-HOOK-10 73 s, S-OTEL-02 62 s, S-INST-01 48 s.
- **Where their time goes:** mostly fixed sleeps and real hook/OTEL timeouts:
  - `waitForTimeout(11_000)` twice in s-otel-01 — "no poll while hidden/paused" windows sized to
    the client build constant `OTEL_SESSION_POLL_MS` (5 s);
  - 12 s in s-hook-01 — silence window sized to the hook receiver's realtime interval (floor 5 s);
  - a series of 1–4.5 s sleeps in s-hook-07 — sized to the receiver `idleTimeoutMs` the test sets.

## 2026-12-08: Planning analysis

- **Baseline test count** (runner `countTests`, `playwright --list`): `mode-a` 90, `corpus` 5.
  Last full run: `tmp/final-scn-a.log` (2026-12-08 01:30), 95 passed in 20.4 min.
- **FR-3 shared-state audit** (decision per spec file, wall-clock bounds, queue throughput):
  `research/shared-state-audit.md`. Result: 6 tests `@serial` (~81 s), corpus all parallel.
