---
type: "Note"
title: "Scenario Mode A Speedup: Research Findings 1"
description: "Research subagent report archived before planning (2026-12-08)."
---

# Scenario mode A speedup: context for the plan

## Requirements summary
Scenario mode A (94 tests, `workers: 1`) currently takes about 19 minutes; the target is under about 7 minutes (420 s), with the same test count, nothing skipped and no flakiness. The work has two parts:
1. **Waits and intervals (FR-1, FR-2).** Replace fixed sleeps in mode A specs, corpus specs and the shared helpers with condition waits. Where possible these are "grey-box" waits: the test looks at a definite server or hook state, such as the user's upload-queue rows, the OTEL projection, or the receiver's `receiver.log` and state files, instead of sleeping blindly. Client poll windows move to `page.clock`. Server intervals are shortened through existing env vars in `modes.ts`, and receiver idle timers through `idleTimeoutMs`. No shipped hook or production floor changes.
2. **Parallel run (FR-3, FR-4, FR-5).** Audit what tests share. Tag tests that touch global state `@serial`. Change `run.mjs` so one stand runs a parallel Playwright invocation (N workers: `SCENARIOS_WORKERS`, else 4 on the host, else 2 when the timeout scale is above 1) and then a serial one. Update the README and `repo-health-checks.json` (`scenarios-a` timeout 1200 → 600).

The user's answer in `open_questions_ru.md` asks to try the grey-box approach and go as fast as possible. The per-test target (at most half the time) is best effort. The 5 named tests took 88 + 205 + 80 + 73 + 62 = 508 s, so half is 254 s.

## Wireframes
None referenced.

## Knowledgebase
- `docs/knowledgebase/test/scenarios.md` covers the runner pipeline, stand lifecycle, `modes.ts`, fixtures, the helper table, title-tag mode projects and the `@backoff` split. A new helper or `@serial` tag goes into its tables and its "Checks of the runner itself" section. Its front matter needs `generated.at` bumped.
- `docs/knowledgebase/test/overview.md` covers suites and the shared-resource rule.
- `docs/knowledgebase/otel-receiver.md` covers receiver realtime, the idle rule and shared mode.
- `docs/knowledgebase/upload-job-queue.md` covers the hook upload queue, heartbeat and hand-off. This is S-HOOK-10 territory.
- `docs/knowledgebase/upload-queue.md` covers the server queue: one in-process tick, rows one at a time, a lease (`UPLOAD_QUEUE_LEASE_TIMEOUT_MS`, 150 ms on the stand), and `reclaimExpiredLeases` once per tick behind an `isTickRunning` guard.
- `docs/knowledgebase/otel-tabs.md` covers the projection drain and realtime `minIntervalMs`.
- `docs/knowledgebase/twins-and-cross-cutting-rules.md` must be read before adding an env var or background-job knob.
- `tests/scenarios/README.md` is the contributor guide; FR-5 updates it.

## Existing patterns

**Runner and config**
- `scripts/scenarios/run.mjs`:
  - `modePasses` / `standPasses` build `{label, projects, args, skipWhenEmpty}`.
  - The b-backoff lookahead grep `(?=.*@backoff\b)(?=.*(?:<grep>))` and `countTests` (`--list`) back `skipWhenEmpty`.
  - `runPass(pass, mode, env, standOptions)` today does start stand → one Playwright run → `stopStand` → coverage. FR-4 makes it take an ordered list.
  - `runPlaywright` passes `STAND_*` env and `STAND_REPORT_LABEL`.
  - There is no `--workers` passthrough yet. The Playwright CLI `--workers N` overrides the config.
  - The summary prints `r.label.padEnd(10)`.
- `scripts/__tests__/scenarios-run.test.js` has `describe('modePasses')` and `describe('standPasses')`. The new one-stand / two-invocation tests extend these.
- `playwright.scenarios.config.ts`:
  - `modeProject()` builds `{name, grep, testIgnore:'corpus/**'}`; the `corpus` project has no grep.
  - `fullyParallel:false`, `workers:1`, `retries:0`, `timeout: scaled(60_000)`.
  - New `mode-a-serial` and `corpus-serial` projects plus a `grepInvert` go here.
- `tests/timeout-scale.ts` provides `timeoutScale()` / `scaled()` (`LOG_HUB_TEST_TIMEOUT_SCALE`). Use it for the "2 workers when scale > 1" rule.

**Fixtures and stand env**
- `tests/scenarios/fixtures/index.ts`:
  - `stand` and `db` are worker-scoped: one `pg.Pool` with `max: 4` per worker, so 4 workers use up to 16 connections.
  - `users` creates unique `<role>-<runId>@arrakis.test` users and fixes the role with a direct `UPDATE`. "The first user of a schema becomes admin" is therefore race-safe.
  - The auto fixture scales `test.setTimeout`.
- `tests/scenarios/modes.ts`:
  - `FAST_TICK_ENV` and the `standEnv()` body hold the stand intervals.
  - Already set: `UPLOAD_QUEUE_INTERVAL_MS=50`, `TOOL_USAGE_REBUILD_INTERVAL_MS`, `SECRET_SCAN_INTERVAL_MS`, `LOG_BODY_GZ_*` and others at 1000 ms, `REBUILD_HARD_CAP_MS=2000`.
  - **`OTEL_PROJECTION_INTERVAL_MS` is not set**, so the stand uses the 5000 ms default.
  - The module must stay erasable syntax with no imports.

**Grey-box waits that already exist**
- `helpers/queue.ts`: `waitForQueueIdle(db, userId, {timeoutMs=15_000, pollIntervalMs=100})` and `queueStatusCounts`. This is the per-user DB poll model to copy.
- `helpers/otel.ts`: `waitForOtelProjected(db, sessionId, 30_000)` is already a grey-box projection wait (pending `logs_otel`, `otel_reclass_queue`, `otel_session_state` stamp).
- `helpers/secrets.ts`: `waitForSessionSecrets`.
- `helpers/hook-process.ts`:
  - `readHookLog`; `waitForExit(receiver, ms)`; `startReceiver` (default `idleTimeoutMs: 30_000`); `spawnReceiver` (`--idleTimeoutMs` / `ARTISYN_OTEL_IDLE_TIMEOUT_MS`); `spawnSharedReceiver` (`--idle-timeout-ms`, default 60 000).
  - **`clockShift(dirs)`** is an existing test-only `--require` preload that shifts `Date.now()` in a receiver child without touching shipped code. It notes that timers are not affected.
  - `tempDirs()` uses `mkdtemp` under `os.tmpdir()`, so names are unique per test. `freeLoopbackPort()` releases its port before the receiver binds it, so two workers could race for the same port in that window.
- Specs already poll `receiver.log` (s-hook-07 steps 26–33: `expect.poll(q.receiverLog)`) and `heartbeat.json`, `queue/` and `failed/` (s-hook-07, and s-hook-10 through `laptop.uploadState()`).
- s-otel-01 step FR-10b already uses `page.clock`: `fresh.clock.install()` on a new page before `goto`, then `fastForward('10:30')`. That is the model for the AC-17 / AC-25 windows. The client poll is a `window.setInterval` (`useOtelLivePoll.ts:296`), so a clock installed before the session tab mounts controls it. `countOtelPolls` and `setVisibility` helpers are in the spec.

**Where the slow tests spend time**

| Test | Wait | Length | Source | Knob |
|---|---|---|---|---|
| S-OTEL-01 test 2 | `waitForTimeout(11_000)` ×2, plus 1 500 ms | 23.5 s fixed | `OTEL_SESSION_POLL_MS=5_000` in `client/src/viewer/pages/repository/otel/otel.constants.ts` | build constant; use `page.clock` |
| S-OTEL-01 | `waitForOtelProjected` many times | each up to one 5 s projection tick | projection drain | `OTEL_PROJECTION_INTERVAL_MS` (`resolveOtelProjectionIntervalMs`, `otel-projection.service.ts:118`; only the contract suite sets it today) |
| S-HOOK-01 step 16 | sleep (`s-hook-01.spec.ts:810`) | 12 s | receiver realtime | none |
| S-HOOK-07 step 11 | sleep 1 800 ms, then until `armedAt + 3 500` | 3.5 s | `idleTimeoutMs: 3000` | per spawn |
| S-HOOK-07 step 14 | two real realtime intervals, each asserted ≥ 4 500 ms | at least 9 s | `RT_MIN_INTERVAL_MS` | not tunable |
| S-HOOK-07 step 23 | forward retry backoff 1+2+4+8+16 | 31 s (poll limit 50 s) | `FORWARD_BACKOFF_MIN_MS=1000` / `MAX=60000` | none |
| S-HOOK-07 step 29 | negative idle window | 4.5 s | 3 × the 1 500 ms idle | per spawn |
| S-HOOK-07 steps 27/28/30 | fake-hub response delays (1 000 / 2 500 / 3 000 ms) | — | simulated latency, not condition waits | — |
| S-HOOK-10 variant B | poll until heartbeat is stale | at least 15 s | `HEARTBEAT_STALE_MS=15000` in `upload-queue.js` | none |
| S-HOOK-10 recovery | polls with 2 s intervals | up to 120 s each | receiver `QUEUE_POLL_MS=10000`, `BACKOFF_BASE_MS=30000` | none |
| S-OTEL-02 | `LIVE_STATUS_POLL_MS=10_000`, `waitForRequest` live/status | up to 20 s | `client/src/viewer/live/live.constants.ts` | `page.clock` candidate |
| S-OTEL-02 | modal polls | 5 s each | `OTEL_SESSION_POLL_MS` | `page.clock` candidate |
| S-OTEL-02 | header dot | up to 30 s | `OTEL_REPO_POLL_MS=30_000` | `page.clock` candidate |

S-HOOK-01 step 16 detail: `disableRealtime()` (`otel-receiver.js:2791`) sets `disabledUntil = now + RT_DISABLE_MS` (3 600 000 ms) and logs `rt-disable`. From then on `enqueueRealtime()` (`:2611`) only counts dropped lines, and it runs synchronously before the `/v1/logs` 200 response (`:4450–4460`). Once `rt-disable` is in `receiver.log` and the second POST has returned 200, nothing is queued and no timer can fire for an hour. That is the observable "would have acted, did not" state. FR-2 still asks for one 5 s interval plus a margin after it.

Other receiver constants with no knob: `RT_MIN_INTERVAL_MS=5000`, `RT_BACKOFF_BASE_MS=5000`, `HEARTBEAT_INTERVAL_MS=5000`, `REGISTRY_PERSIST_DEBOUNCE_MS=5000`. The idle timer is re-armed at the start of every request, including rejected ones (`armIdleTimer`, `:1085`). Idle exit logs `idle-exit` / `sweep-skip`.

**Other mode A fixed sleeps that FR-1 must classify**
- s-site-01:800: a 6 s negative window for the slideshow pause.
- s-slife-08: `TICKS_MS` ×3, negative windows on retention ticks.
- s-ingest-01:119: waits for key expiry. Wall clock; could use a shorter expiry.
- s-plat-01:178: 500 ms log settle.
- s-hook-04:288 (2 s), :429 (500 ms), and fake-hub latency at :120 and :391.
- s-repo-11:604 (7 s) and :611 (4 s): sweep-error windows on a 2 s cleanup tick.
- s-sess-03:1234, 1503, 1547, 1583: negative windows of 1.5 s, 3 s, 3 s and 1 s.
- s-inst-04:132 (100 ms).
- Helper poll delays with a deadline, which are excluded: `tour-kit.ts:90`, `export-import.ts:47`, `docker-laptop.ts:234`, `tool-monitoring.ts:290`, `hook-process.ts:850` (`clockShift.set`, 250 ms settle), and `fixtures` `loginPastBackoff`.

**Shared-state candidates for FR-3 (found, not exhaustive)**
- **Global writes**
  - `DELETE /api/v1/admin/upload-queue/failed` (`clearFailed`, all users) in s-ingest-03:147 and s-hook-09:702.
  - `PUT /api/v1/admin/model-pricing/override` in s-cost-01:273 (global pricing).
  - `UPDATE/DELETE log_hub_release_check WHERE id = 1` in s-adm-01:226/237 (singleton).
  - Admin user deletes and role changes in s-adm-02 and s-auth-09. These target their own users, but check the list assertions.
- **Instance-wide reads**
  - s-secrets-01:825–845: `/admin/secret-scan` totals compared with unscoped `count(*)` over `logs`, `secret_scan_state` and `secret_findings`.
  - `/admin/system`: s-adm-01, s-sess-03.
  - `/admin/error-logs`: s-repo-11 step 20.
  - `/admin/upload-queue` list: s-slife-08, which filters by its own session.
- **Host-level resources**
  - s-repo-11 step 20 renames the stand's global `<runDir>/export-import` and breaks every worker's exports. It also reads `<runDir>/logs`.
  - s-site-01 uses the fixed `tmp/scenarios/site`.
  - s-hook-09 uses `STAND_STATIC_DIR/latest-hook-version.json`, which is shared but must never be written since FR-28.
  - s-sess-03 uses `<runDir>/upload-queue/part-cache` with a global sweep.
  - `stand.log` is read by s-plat-01 (unique marker), s-adm-02, s-auth-10 and s-secrets-01.
  - The s-hook-10 container `scn-laptop-<run>` is unique per run. The in-container port 47555 is per container. No `process.env` mutation or fixed host port was found.
- **Singleton behaviour**: mode A auto-identifies a cookie-less local browser as user #1 (`AuthService.autoIdentifyMode1`; tour-01, s-adm-02:178).
- **Wall-clock bounds**
  - s-otel-01: `Date.now() - sentAt < 15_000`.
  - s-otel-02: `< 10_000`.
  - s-hook-07 step 14: `≥ 4_500` (lower bounds, safe under load).
  - s-hook-10: `HOOK_WALL_MS = 1000`, measured inside the container but sensitive to host load.
  - Also s-hook-04 `elapsedMs`, s-site-01 `≥ 4500`, and s-sess-03.
- **Throughput**: the server upload queue is one in-process tick processing rows one at a time (`upload-queue-scheduler.service.ts:335`), shared by all workers. That is the real concern for the 15 / 30 / 60 s `waitForQueueIdle` timeouts.
- Existing serial-like construct: `golden-load.spec.ts` uses a worker-scoped `golden` fixture across 7 tests in one file. That is fine because parallelism is per file.

## Open gaps
- **Two shortenings conflict with requirement wording:**
  - The requirements expect FR-2 to set `OTEL_PROJECTION_INTERVAL_MS` in `modes.ts`, but the constant's doc says only the contract suite sets it. Setting it (e.g. to 1000 ms) needs no code change, only an update to that comment.
  - No nudge from upload to projection exists (no `nudge` / `wake` in `otel/`), so every `waitForOtelProjected` costs up to one tick.
- **Receiver intervals with no knob**: realtime 5 s, forward backoff 31 s in S-HOOK-07 step 23, `HEARTBEAT_STALE_MS` 15 s in S-HOOK-10. FR-2 forbids shipped-hook changes. The only test-side lever is a new `--require` preload that scales `setTimeout` / `Date.now` in receiver children, modelled on `clockShift`. That would be a new helper, and it bends the "not tunable" wording in FR-2, so the plan must decide it explicitly. Otherwise these windows stay and are recorded as blockers in Notes.
- **S-HOOK-10** has no container-side clock shift; its 15 s heartbeat-stale wait and recovery polls cannot be cut without one.
- **`page.clock` for S-OTEL-01 AC-17 / AC-25**: the test-2 page opens the session tab before `install()`. The plan must install the clock before `openSession` (or reopen on a fresh page, as FR-10b does) and re-check the `Date.now() - sentAt < 15_000` assertion, which would then use the faked clock.
- **No queue-throughput metric per worker** exists in the stand. Deciding the scaling of `waitForQueueIdle` timeouts for N workers needs a measurement; the admin `upload-queue/stats` route exists and could be used.
- **No existing pattern** for an ordered multi-invocation `runPass`, the `a-serial` label, the `stand-failed` health re-check between invocations (`waitForHealth` in `stand.mjs` is not exported), or printing the worker count. All are new in `run.mjs` and its test.
- **Corpus** tests are under `test.describe('session corpus')` with no mode tag. Without local sets (`npm run corpus:bootstrap`) they skip, which conflicts with the "zero skipped" requirement unless the baseline counts are taken on the same machine.
