---
type: "Note"
title: "Scenario Mode A Speedup: Shared-State Audit (FR-3)"
description: "Which mode A / corpus spec files can share one stand with 4 workers, which must be @serial, and the decision for every wall-clock bound."
---

# Shared-state audit (FR-3), 2026-12-08

Method: every mode A spec file (72) and the corpus spec read for global writes, unscoped reads,
host-level resources, global sweeps and wall-clock bounds. Durations come from the full run log
`tmp/final-scn-a.log` (2026-12-08 01:30, `--mode a --only scenarios,corpus`, 95 passed in 20.4 min,
sum of test durations 1221.6 s). The HTML report under `tmp/scenarios/report/a` was overwritten by a
one-test run and is not a baseline.

## Baseline test count (FR-4 / NFR "no dropped scenarios")

Taken with the runner's own `countTests` (`playwright --list`, no stand) on this branch, whose
`tests/scenarios/` differs from `main` only in `platform/s-site-01.spec.ts` (no test added or
removed):

- `mode-a`: **90** tests
- `corpus`: **5** tests (all 5 skip when `tests/corpus/sets/` is empty; they ran on the host)
- Two mode A tests are `test.fail` (s-hook-04 `[win]`, s-inst-02 step 9) and count as passed.
  Off Windows s-hook-04 `[win]` skips; without a `claude` CLI the second s-inst-01 test skips —
  the zero-skipped check is a host check.

## Decision per spec file

| Spec file | Shared item | Decision |
|---|---|---|
| auth/s-adm-01 | writes the singleton `log_hub_release_check id=1` (banner on every admin page) | **@serial**; already restored in `finally` |
| auth/s-adm-02 | step 3 demotes **every other admin** on the stand | **@serial**; already restored in `finally` |
| ingest/s-ingest-03 | `DELETE /admin/upload-queue/failed` clears failed rows of all users | **@serial** (irreversible, fine in the serial pass) |
| hook/s-hook-09 | same global `clearFailed`; touches `STAND_STATIC_DIR/latest-hook-version.json` (ignored by the server) | **@serial**; its baseline reset moves into a `finally` |
| repos/s-repo-11 | step 20 renames the stand's `<runDir>/export-import` (breaks every worker's export) and reads all app logs / `/admin/error-logs` | **@serial**; already restored in `finally` |
| secrets/s-secrets-01 | step 16 waits for the instance-wide scan backlog to drain and compares totals with unscoped `count(*)` | **@serial** |
| view/s-cost-01 | `PUT /admin/model-pricing/override` on a per-run model id; invalidation only touches that model | **parallel** — FR-4's "pricing settings" read as *global* pricing; a per-run model is scoped |
| view/s-sess-03 | part cache per `logId`, no size cap in mode A; `/admin/system` checked as `>= 1` | parallel |
| sessions/s-slife-08 | retention sweep is by age; only this test backdates its own tree; admin list filtered to its own upload | parallel |
| ingest/s-ingest-04, platform/s-plat-01, auth/s-key-01 | admin list by `uploadId`; unique `stand.log` marker; failed-key throttle from the unique `[::1]` source | parallel |
| platform/s-site-01 | fixed `tmp/scenarios/site`, used by no other spec | parallel |
| hook/s-hook-10 | per-run container name, in-container port | parallel |
| hook/s-hook-01, -04, -07, s-compat-01, installer/s-inst-01 | `freeLoopbackPort()` releases the port before the receiver binds it (race between workers); s-hook-04 uses a released port as the "closed server" port | parallel after helper fix (retry on bind failure; s-hook-04 uses port 1 as it already does elsewhere) |
| tours (15 tests) | mode A auto-identifies a cookie-less browser as user id 1 — in parallel, whichever file created the first user | parallel (no spec deletes/disables its first user; no tour asserts on user #1's data) |
| remaining 49 mode A tests, corpus (5) | all writes scoped by session / user / team / run id | parallel; no `corpus-serial` project needed |

Totals: **6 @serial tests, 80.9 s** baseline (s-adm-01 9.8, s-adm-02 5.0, s-ingest-03 1.9,
s-hook-09 22.8, s-repo-11 16.0, s-secrets-01 25.4). Parallel: 84 mode A + 5 corpus, ~1140 s of test
time. Longest single file: s-otel-01 ~222 s (three tests on one worker), then s-hook-07 ~90 s,
s-hook-01 84 s.

## Helpers

- No helper SQL is unscoped (`queue.ts` by user, `ingest.ts` / `otel.ts` by session,
  `time-shift.ts` by tree, fixtures by id). No helper calls an `/admin` route.
- `hook-process.ts` `freeLoopbackPort()` — the only cross-worker race (see above).

## Upload-queue throughput

One in-process scheduler processes rows one at a time for every worker; the rebuild governor adds
up to `REBUILD_MAX_DELAY_MS` = 200 ms per row above 60 % CPU and pauses at most
`REBUILD_HARD_CAP_MS` = 2000 ms at 99 % (already set in `modes.ts`). A backlog of tens of rows costs
seconds, inside the 15 / 30 / 60 s `waitForQueueIdle` timeouts. Decision: **timeouts are not
scaled**; on timeout the helper's error message names the stand-wide backlog (pending rows of all
users), so a throughput problem is told apart from a stuck row. The governor is not disabled
(s-secrets-01 relies on its pause as the shared drain mechanism). The five-run check is the proof.

## Wall-clock bounds

| Location | Bound | Decision |
|---|---|---|
| s-otel-01 `Date.now()-sentAt < 15_000`, the two 11 s windows, 3 / 2 / 1.5 s poll windows | client poll | `page.clock` |
| s-otel-02 `< 10_000` | client live / session / repo polls | `page.clock` |
| s-site-01 slideshow advance ≤ 8000 / ≥ 4500, 6 s pause window | browser timers | `page.clock` |
| s-hook-01 12 s silence window | receiver realtime | grey-box: `rt-disable` in `receiver.log`, then one 5 s interval + 1 s margin |
| s-hook-01 wall < 4000 / 2500 / 1000 / 1000 (spawn included); s-hook-04 upper bounds < 3000 / 7500 / 4500 / 8000; s-hook-07 idle re-arm before armedAt + 3000; s-hook-10 `HOOK_WALL_MS`; s-inst-02 `test.fail` EPERM race | CPU-load sensitive | unchanged, proven by the five-run check; a flake moves that test to `@serial` |
| in-process `waited` / `elapsedMs` bounds (s-hook-01), all lower bounds (s-hook-04, s-hook-07), negative windows (s-hook-04, s-sess-03, s-slife-08), s-compat-01 < 15 s, s-adm-02 70 s, s-nav-01 | load-safe or generous | unchanged |
| s-ingest-03 < 30 s, s-repo-11 7 s / 4 s | — | serial tests, unchanged |

## 2026-12-08 update from the five-run check

- **S-HOOK-04 moved to `@serial`**: step 7's prompt hook `< 4500 ms` measured 5022 ms in the
  4-worker pass. Its `[win]` `test.fail` test stays parallel. *Superseded (see below): parallel
  again.*
- **S-HOOK-01 moved to `@serial`**: step 5b saw a different `snapshotId` under load. The harness
  snapshot id depends on the hook's `git` calls, which have a fixed 2 s timeout
  (`git-context.js` `GIT_DEFAULT_TIMEOUT_MS`, no knob). Hook 3.7.0 adds a knob for it (see below); the test stays `@serial` for load.
- **S-HOOK-07 step 11** stays parallel: the idle timer is now re-armed by a first rejected request
  at a known time, since `startReceiver` cannot pin the receiver's own arm time under load.
- **S-SESS-03 step 8b** stays parallel: the app-wide `/api/v1/otel/live/status` poll (10 s) is not
  counted as a request of the Agents table.
- Even the 1-worker serial pass is not free of spawn-time flakes (S-HOOK-01 steps 10 / 11c,
  S-HOOK-04 step 2), see `notes.md`.

## 2026-12-08 update: hook 3.7.0 knobs; S-HOOK-01 and S-HOOK-04 tried in parallel, back to @serial

Tried in the 6-worker pass with the knobs below: three full runs went red on load (hook runs outliving their 30 s exit timeout, other workers' upload queues not idle within 15 s), so both are `@serial` again — they spawn dozens of hook processes. The knobs stay.

| Test | Was | Now | What changed |
|---|---|---|---|
| S-HOOK-01 | `@serial` (git timeout → `snapshotId` drift) | `@serial` (load) | hook 3.7.0 adds the env knob `ARTISYN_GIT_TIMEOUT_MS` (100…60000, unset = 2000); `hook-process.ts` `SCENARIO_HOOK_ENV` sets 15000 for every hook process, receiver and uploader the helpers spawn. Step 24's timeout trigger uses `sendLogsTimeoutMs: 1500` for that trigger only. |
| S-HOOK-04 | `@serial` (spawn-time wall bound) | `@serial` (load) | every wall-clock upper bound measured from outside carries `HOOK_SPAWN_SLACK_MS` (5 s); the hook's own logic stays pinned by lower bounds and hook-log lines. |
| S-HOOK-07 | parallel | parallel, shorter | step 23's six forward attempts use `ARTISYN_OTEL_FORWARD_BACKOFF_MIN_MS=50` (hook 3.7.0, via `startSharedReceiver({ forwardBackoffMinMs })`): 50…800 ms instead of 1…16 s; step 30 delays only the first upload request by 3 s. |
