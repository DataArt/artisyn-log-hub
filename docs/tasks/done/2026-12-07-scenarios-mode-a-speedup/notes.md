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

## 2026-12-08: Chunk 3 run times (hook and receiver specs)

`npm run test:scenarios -- --dev --mode a --only scenarios --grep "@S-HOOK-01|@S-HOOK-04|@S-HOOK-07|@S-HOOK-10"`,
warm dev stand, 1 worker, all passed (baseline from the 2026-12-06 built-stand run in brackets):

- S-HOOK-01: 1.6 min (80 s). The 12 s silence window is now the `rt-disable` poll + 6 s.
- S-HOOK-04: 37.6 s; its `[win]` expected-failure test 9.7 s.
- S-HOOK-07: 1.5 min (88 s). Only the step-29 negative window shrank (4.5 s → 2 s); the rest is
  receiver realtime / backoff time that has no knob.
- S-HOOK-10: 1.3 min (73 s). The heartbeat-stale wait is gone; most of the time is Docker and
  the receiver queue poll / backoff, which have no knob.

Single dev-stand runs vary by several seconds, so these are not a per-test speed claim; the
final five-run check measures that.

Dev-stand issue seen: `server/dist-scn/public/static/` (the installer tarball) was missing, so
S-HOOK-10 first failed with `GET /static/artisyn-hooks-installer.tgz → 404`. The client's
`vite build --watch` runs with `emptyOutDir: true` from `client/vite.config`, which empties the
outDir including the installer's `static/` that `scripts/scenarios/dev-stand.mjs` builds first.
Worked around by re-running `scripts/build-hooks-installer.js --static-dir server/dist-scn/public/static`.

## 2026-12-08: Final verification (chunk 6)

`npm run test:scenarios -- --mode a --only scenarios,corpus`, built stand, coverage off, host
(32 logical CPUs), `SCENARIOS_WORKERS` unset → 4 workers. Logs: `tmp/scn-speedup/run<N>.log`.

| Run | Parallel `a` | Serial `a-serial` | Total wall (runner) | Result |
|---|---|---|---|---|
| 1 (6 `@serial`) | 89 tests, 5.5 min, 3 failed | 6, 1.6 min | 431 s | S-HOOK-04 step 7 (5022 ms vs < 4500), S-HOOK-07 step 11 (ECONNRESET: idle timer armed before `startReceiver` returned), S-SESS-03 step 8b (live-status poll counted as an extra request) |
| 2 (+S-HOOK-04 `@serial`) | 88, 5.3 min | 7, 2.5 min | 472 s | **green** |
| 3 | 88, 5.0 min, 1 failed | 7, 2.3 min | 446 s | S-HOOK-01 step 5b: different `snapshotId` (hook `git` 2 s timeout under load) |
| 4 (+S-HOOK-01 `@serial`) | 87, 5.3 min, 1 failed | 8, 3.1 min, 1 failed | 506 s | S-OTEL-02 AC-7 `data-ticked` never set; S-HOOK-01 step 10 SessionEnd 3839 ms vs < 2500 (serial pass) |
| 5 | 87, 5.0 min, 1 failed | 8, 2.6 min, 2 failed | 458 s | S-OTEL-02 AC-7 again; S-HOOK-01 step 11c hand-off 2788 ms vs < 1000; S-HOOK-04 step 2 8126 ms vs < 7500 (both serial pass) |
| 6 | 87, 4.9 min, 2 failed | 8, 3.5 min, 1 failed | 515 s | S-OTEL-02 AC-7 again; S-INGEST-04 step 10 failed row not healed by the re-send; S-HOOK-04 step 2 7731 ms vs < 7500 (serial pass) |

- **Test count:** 95 every run (mode A 90 + corpus 5, split 89/6 → 88/7 → 87/8), 0 skipped.
- **Time:** Playwright together 7.1 min (run 1), 7.8 min (run 2, green), 7.3–8.4 min after
  S-HOOK-01 moved to serial. The ~7 min target is **missed** by about 0.5–1.5 min: under 4
  workers the per-test times grow with the load, so the parallel sum stays ~1100 s (≈ 275 s ideal,
  ~300 s measured), and the serial pass grew from ~81 s to ~150–210 s with S-HOOK-04 and S-HOOK-01.
- **Five back-to-back green runs: not reached** (best streak 1). Open flakes:
  - S-OTEL-02 AC-7 (parallel pass, runs 4–6): after `advancePoll` the KPI shows the new cost but
    the tree row never gets `data-ticked="true"`. Not yet understood; the flash clears on the next
    poll without growth, and the installed `page.clock` still runs in real time, so a natural poll
    plus `advancePoll`'s poll can come back to back. A `MutationObserver` on the row did not see
    the flash either (run 6, reverted), so the tree may get the growth from a different answer
    than the KPI. Needs a look at the Live tree's poll vs the node-view poll.
  - S-INGEST-04 step 10 (run 6 only): a `failed` row left after the healing re-send.
  - Spawn-time bounds fail even in the 1-worker serial pass (S-HOOK-01 steps 10 / 11c, S-HOOK-04
    step 2): Node / hook process start on this Windows host sometimes takes 2–4 s right after the
    parallel pass. They passed in the 2026-12-06 / 12-08 serial baselines, so this is either host
    noise or the stand still draining the parallel backlog when the serial pass starts.
- Fixed during the check: S-HOOK-07 step 11 primes the idle timer with a first rejected request;
  S-SESS-03 step 8b ignores the `/api/v1/otel/live/status` poll; `advancePoll` waits up to 5 s for
  the poll to be sent before running the clock again. S-HOOK-04 and S-HOOK-01 were tagged
  `@serial` (8 serial tests now; audit updated).

### Named slow tests vs the 2026-12-06 baseline (508 s)

Times from run 2 (green, 4-worker parallel pass); S-HOOK-01 from runs 4–6 in the serial pass.

| Test | Baseline | Now | At half? | Remaining blocker |
|---|---|---|---|---|
| S-HOOK-07 | 88 s | 96 s (1.6 min) | no | receiver realtime interval (`RT_MIN_INTERVAL_MS` 5 s) and forward backoff (1 → 60 s) have no knob; parallel load adds to the spawn time |
| S-OTEL-01 (3 tests) | 205 s (80 + 76 + 49) | 94 s (31 + 48 + 16) | yes | — |
| S-HOOK-01 | 80 s | 102 s parallel (run 2); 28–96 s serial (runs 4–6) | no | the 5 s realtime interval window and many hook process spawns (Windows ~0.3–4 s each); no knob |
| S-HOOK-10 | 73 s | 78 s (1.3 min) | no | Docker container start and the receiver queue poll / backoff (10 s / 30 s), no knob |
| S-OTEL-02 | 62 s | 27 s | yes | — |
| **Sum** | **508 s** | **≈ 397 s** | no | — |

## 2026-12-08: After chunk 6 — whole suite in parallel (owner-directed follow-up)

The workflow stopped at chunk 6 (5 green mode A runs not reached, ~7 min missed). Follow-up in
the same session, directed by the owner:

- **Test bugs fixed** (errors, not timing): S-OTEL-02 AC-7 (`page.clock` kept running in real time,
  a natural 5 s tick ate the «ticked» flash — the clock is now paused for that step); S-INGEST-04
  step 10 (the failed row is healed a few steps after the queue goes idle — poll it); S-HOOK-07
  step 11 (1.2 s margin to the idle timer → 4.5 s idle, 1.5 s second request), step 27 and step 28
  (log lines read once → polled); S-COMPAT-01 step 17 (same); S-SESS-03 8a3 / 8b (background polls
  `otel/live/status` and `sessions/ids` counted as requests). S-HOOK-01 step 5b (different
  `snapshotId`) is not a test bug: the hook drops `gitStatus` when its 2 s `git` call times out.
- **Owner decision: loosen the hook timing bounds.** Wall-clock bounds measured from outside are
  «logic + `HOOK_SPAWN_SLACK_MS`» (5 s, `helpers/hook-process.ts`); S-HOOK-01's DD-1
  `elapsedMs ≤ 500` became ≤ 2000; S-HOOK-04 step 7's watchdog went 6 s → 12 s so its bound
  still proves «did not wait».
- **Runner:** default workers 4 → 6; every selected mode runs at the same time on stands of its
  own (`passGroups`, `--sequential` to opt out); modes A and C split into a parallel and an
  `@serial` invocation on two stands at once (`standPerInvocation`); mode C audit added
  S-AUTH-09 to `@serial`; one health check `scenarios` (900 s) replaces `scenarios-a` … `-e`.
- **Stand / Postgres resources:** `UV_THREADPOOL_SIZE=8`, `--max-old-space-size=4096`, opt-in
  `SCENARIOS_STAND_WORKERS` (cluster stand — breaks S-REPO-11 and S-INGEST-02, which assert
  one-process behaviour; both are real cluster behaviours worth a product task). Test Postgres:
  `fsync`, `synchronous_commit`, `full_page_writes` off, `max_connections=500` (7 stands × pool 20
  ran out of the default 100). `pg_stat_statements` over a full mode A run: ~9 s of DB time in
  8 min — the DB is not the bottleneck; two product queries worth a look (retention earliest-log
  aggregate over all `logs` per tick; the gzip-drain candidate scan).
- **Garbage:** stands never deleted `tmp/scenarios/run-*` (605 dirs, 9.7 GB) — now removed after
  6 h at stand start; `scripts/__tests__/build-hooks-installer.test.js` leaked one
  `installer-pkg-*` dir in the OS temp per `test:scripts` run — fixed (1713 old ones remain in
  the OS temp, outside the repo). After the runs: no `scn_*` / `contract_*` schema, no container,
  no process left; dev DB and `server/src/public/static` unchanged.
- **Catalogue audit** (not applied): `research/scenario-catalogue-audit.md`.

Three back-to-back full runs (`npm run test:scenarios -- --only scenarios,corpus`, all modes,
coverage off): **254 s, 240 s, 236 s, all green** (158 tests each). Per run: `a` 87 tests 3.3 min,
`a-serial` 8 tests 3.8–4.1 min, `c` 42 tests 1.3–1.4 min, `c-serial` 6 tests 1.3 min, `b-main`
1.2 min, `b-backoff`, `d`, `e` under 0.5 min. Before: mode A alone ~8.5 min, all modes one after
another ~17 min.

## 2026-12-08 evening: where we stopped (machine reboot)

**Committed and pushed** (`2c663bc` on `feature/2026-12-07-scenarios-mode-a-speedup`, no PR yet):
everything up to «three green full runs, 254 / 240 / 236 s» above.

**Uncommitted in the working tree** (owner decisions after the catalogue audit, verified by four
read-only agents — see `research/scenario-catalogue-audit.md`, section «Applied 2026-12-08»):

- Catalogue cuts: `@mode-c` dropped from ~34 scenarios whose behaviour does not depend on the auth
  mode (mode C now: S-AUTH-02, S-AUTH-07, S-PLAT-01, S-REPO-03, S-REPO-07, S-REPO-09, TOUR-01,
  S-SESS-03b; serial: S-ADM-01, S-ADM-02, S-AUTH-09, S-REPO-11); S-SESS-03 steps 19a/19b split
  into `@S-SESS-03b … @mode-c`; S-REPO-05 merged into S-AUTH-02 (mode C only) and deleted;
  stand-smoke deleted; ~15 duplicate steps and fixture-only asserts removed.
- S-SITE-01 moved out of the scenarios: `tests/site/s-site-01.spec.ts`, `playwright.site.config.ts`,
  `npm run test:site` (passed once locally, 88 s), CI job `site` in `.github/workflows/checks.yml`
  (pull requests only, not required).
- Hook 3.7.0: optional env knobs `ARTISYN_GIT_TIMEOUT_MS` (100…60000, unset = 2000) and
  `ARTISYN_OTEL_FORWARD_BACKOFF_MIN_MS` (20…60000, unset = 1000); installer rebuilt, dogfooded
  copy refreshed, INSTALL_HOOK.md and otel-shared-routing algorithm rows (SR-41…48) updated; hook
  lint and `npm test` green. Scenario helpers set `ARTISYN_GIT_TIMEOUT_MS=15000`
  (`SCENARIO_HOOK_ENV`); S-HOOK-07 step 23 uses the backoff knob (31 s → ~1.5 s); step 30 delays
  only the first upload; S-HOOK-01 step 24 uses a 1.5 s timeout for its timeout trigger.
- GitHub issues filed for the two pinned Windows bugs: #211 (orphaned `claude` after a timeout,
  S-HOOK-04 `[win]`) and #212 (installer EPERM, S-INST-02 step 9); the pins link them.
- Changelog entry `docs/changelog/2026-12-08-1736-scenarios-mode-a-speedup.md` rewritten for the
  above.

**Last measured state — not green yet:**

- With S-HOOK-01 and S-HOOK-04 moved into the 6-worker parallel pass, three full runs were red
  (410 / 293 / 358 s): hook runs outlived their 30 s exit timeout (S-HOOK-01 steps 24, 25), upload
  queues of other workers not idle within 15 s (S-TEAM-03, S-REPO-09), S-AUTH-10 step 8 (mode E
  logout) once, and the S-HOOK-04 `[win]` pin passed unexpectedly once (the bug did not reproduce
  under load). The machine was visibly sluggish during these runs.
- Fix applied, NOT yet verified: S-HOOK-01 and S-HOOK-04 are `@serial` again (they spawn dozens of
  hook processes); shared-state audit and KB updated. The verification series was stopped after a
  few minutes for the reboot (log `tmp/scn-speedup/final4-1.log`, incomplete).

**Next steps after the reboot:**

1. Check Postgres is up with the test settings: `docker exec scenarios-postgres-1 psql -U postgres
   -tAc "show max_connections"` → 500, `show fsync` → off (they persist across restarts).
2. `npm run typecheck:tests`, `npm run test:scripts`, then three full runs
   `npm run test:scenarios -- --only scenarios,corpus`. Expect ~4 min each, all green.
   If the machine stalls again, try `SCENARIOS_WORKERS=4` and note the times.
3. If S-AUTH-10 step 8 or the S-HOOK-04 `[win]` pin flake again, look at them (the pin may need
   `@serial`, since its bug only shows on a quiet machine).
4. Garbage check (no `scn_*` schema, no container, no process left), then commit and push.
5. Open the PR (owner), then the final verification (`adlc-lh:check-health`, `finalRun: true`).

## 2026-12-08 late evening: after the reboot

- Postgres re-created by compose (500 / fsync off); `typecheck:tests` and `test:scripts` (410)
  green.
- Three full runs on the pre-fix code: 209 s green, 216 s red (S-INGEST-04 step 7), 194 s green.
- S-INGEST-04 step 7 was a real server race, not a test problem: a single-chunk upload was inserted
  as `pending` naming `.chunk0`, the queue worker claimed it while `reassembleChunks` deleted that
  file (EPERM on Windows) and the next upload response carried a false "could not process upload"
  warning. Fix: `saveChunk` always inserts `partially_uploaded`; reassembly alone flips the row to
  `pending` on `.raw` (`server/src/logs/upload-queue.service.ts`, KB `upload-queue.md`). Covered by
  S-INGEST-04 step 7; no new test.
- FR-6 added by the owner: nightly CI workflow `.github/workflows/nightly-scenarios.yml`
  (03:00 UTC, main + release, 3 × amd64 + 3 × arm64, one `nightly-scenarios` issue). A separate
  task (GH-213) was opened by mistake and closed as not planned; the work stays in this task.
  Not run yet: it can only be triggered after the file reaches `main` (schedule and
  workflow_dispatch use the default branch's copy).
- Three full runs with the fix (`tmp/scn-speedup/fix-1..3.log`): **234 s, 215 s, 189 s, all
  green**. Garbage check clean (two `scn_a_*` schemas left by the run the reboot killed were
  dropped; no scenario container or process left).
- Next: the owner commits and pushes, opens the PR; then the final verification
  (`adlc-lh:check-health`, `finalRun: true`). After merge, trigger `nightly-scenarios` manually
  once and fix what Linux shows.
