---
type: "Research"
title: "Scenario Catalogue Audit"
description: "Read-only audit of all 81 scenario specs: duplicates, doubtful asserts, needless mode tags, slow steps and flaky-by-design bounds, with a recommendation per finding."
tags: ["scenarios", "tests", "audit", "speedup"]
generated: { by: "claude-opus-5-5", at: "2026-12-08T16:30:00+03:00" }
---

# Scenario catalogue audit (2026-12-08)

Read-only review of every spec under `tests/scenarios/` (tours and `corpus.spec.ts` included). No
test was run; time estimates per step come from the code plus the timings of the 2026-12-08 mode A
run (6 workers). Each row is a proposal for the owner; what was applied is listed in «Applied 2026-12-08» at the end.

Categories: 1 duplicate / overlap · 2 doubtful assert (tautology, trivia, tests a helper or a
library, checked at build time already) · 3 needless mode tag · 4 slow relative to what it proves ·
5 flaky by design.

| # | Scenario | File | Cat | Evidence | Recommendation |
|---|---|---|---|---|---|
| 1 | 24 a+c scenarios whose behaviour does not depend on the auth mode | ingest, view, sessions, hook specs | 3 | Only `auto-identify.guard.ts:25` and `repository-export-import.service.ts:147` branch on `AUTH_MODE`; these specs never branch on mode: S-COMPAT-01, S-HOOK-02, S-HOOK-09, S-INGEST-01/02/03/04, S-REPO-01/14/15, S-SLIFE-07/08/09, S-ANLT-01, S-COST-01/02/03, S-REPT-01/02, S-SESS-01/04/09/14. Most cite a rule "any mode → A and C (DD SC4)" that no current doc states. | Drop `@mode-c` on all 24 (≈ half of mode C's time). |
| 2 | S-SESS-03 | view/s-sess-03.spec.ts | 3/4 | Mode C matters only for the 1 MB cache cap (`modes.ts:221`; steps 19a/19b at `:1522`, `:1541`); the rest re-runs the whole 32 s scenario. | Move 19a/19b into a small `@mode-c` test; the main test `@mode-a` only. |
| 3 | S-HOOK-07 step 23 | hook/s-hook-07.spec.ts:712, 747-748 | 4 | Waits the real forward backoff 1+2+4+8+16 s (poll timeout 50 s) to see `dropped=1` — ≈ 31 s of 96 s. | A backoff knob (as for OTEL), or assert only `degraded` plus the first retry. |
| 4 | S-HOOK-07 steps 30, 33; S-HOOK-01 11c/11d; S-HOOK-10 | s-hook-07:1043, :1206; s-hook-01:664, :693; s-hook-10:227, :257 | 1 | Three specs prove "a job older than 25 h goes to `failed/`" and "a stale uploader lock / heartbeat / claim is taken over"; their 30–40 s polls come from the 15 s heartbeat stale window. | Keep S-HOOK-10 end to end; delete HOOK-10's over-age sub-step (11c covers it); merge HOOK-07 step 33 into 30. |
| 5 | S-HOOK-01 (`@serial`, 90 s) | hook/s-hook-01.spec.ts:150 | 4/5 | The 38-step test is `@serial` only for a few wall-clock bounds (`:496`, `:504`, `:526`, `:536`, `:604`, `:612`). | Move the timing asserts (steps 10, 10b, DD-1 bounds) into one small `@serial` test; the rest runs in parallel (≈ 80 s off the serial path). |
| 6 | S-HOOK-01 steps 20–24 | s-hook-01:1005, :1107 | 4 | Step 24: 8 fallback triggers, each a chunked re-upload of a 5 MB transcript; one waits out the 5 s `sendLogsTimeoutMs`. | A ~1 MB transcript with a lower chunk threshold; the fallback logic is size-independent. |
| 7 | S-HOOK-01 step 16 | s-hook-01:823 | 5 | Fixed 6 s negative window (no realtime retry). | Acceptable unless `RT_MIN_INTERVAL_MS` gets a knob. |
| 8 | S-HOOK-04 (`@serial`, 40 s) | s-hook-04:129; bounds :148, :177, :277, :308-309, :363 | 5 | `@serial` for process-spawn time bounds; steps 7 and 11 also wait 2–2.5 s (`:296`, `:400`). | Same split as #5. |
| 9 | S-HOOK-10 | s-hook-10:171 | 5 | Every hook run in Docker must finish < 1000 ms wall time (`HOOK_WALL_MS`). | Assert "handed off to the queue, no network attempt" instead of time, or loosen. |
| 10 | S-KEY-01 vs S-INGEST-01 | s-key-01:99, :147, :171, :178 vs s-ingest-01:88, :114, :130, :143 | 1 | Same key lifecycle (201 → expired 401 → revoked 401 → key on session routes 401); S-ACC-01:104 checks the last one a third time. | Keep UI + FR-29 in KEY-01 and v1-gone / uniform-401 in INGEST-01; delete INGEST-01 steps 5–8 and ACC-01 step 6. |
| 11 | S-AUTH-02 vs S-REPO-05 (and TOUR-09) | s-auth-02:9-11, :39-100 vs s-repo-05:15-18, :82-143; tour-09:21 | 1 | All three "replace tests/e2e/data-collection-consent.spec.ts" and check the same consent flow. | Merge REPO-05 into AUTH-02 (keep its "no data requests" and fresh-browser login); TOUR-09 keeps only the screenshot. |
| 12 | S-REPT-01 step 6 | view/s-rept-01:158 | 1 | Same REPO-GOLD summary asserts as `golden-load.spec.ts:259`. | Delete step 6, keep 6a. |
| 13 | S-ANLT-01 step 3 | view/s-anlt-01:108 | 1/2 | Duplicates `golden-load:384`; `:112` and `:116-117` assert the fixture's own numbers. | Delete the two fixture asserts; keep the Tue W1 merge check. |
| 14 | GS-02 tree cost in 5 places | s-sess-04:89; s-slife-09:141; s-anlt-01:66; golden-load:395; s-cost-01:139 | 1 | One number through 5 API paths on one fixture. | Keep golden-load (API) + SESS-04 (UI); trim SLIFE-09 steps 1 and 3. |
| 15 | S-SLIFE-09 step 6 | sessions/s-slife-09:211 | 2 | Re-reads four endpoints with no write in between. | Delete, or put a real trigger before the re-read. |
| 16 | S-SESS-04 step 9 | view/s-sess-04:211 | 1 | Repeats step 3 (`:89`) of the same test. | Delete. |
| 17 | S-SESS-04 steps 10, 12 vs S-NAV-01 | s-sess-04:215, :238; s-nav-01:161, :177 | 1 | Same tab / lens checks. | Keep in S-NAV-01. |
| 18 | S-NAV-01 map vs TOUR-05 map | s-nav-01:303-343; tour-05:135-165 | 1 | Same map filter / arrow walk / Enter. | Keep in S-NAV-01; the tour keeps the screenshot. |
| 19 | TOUR-05 raw-logs fallback vs S-SESS-12 step 4 | tour-05:8-9; s-sess-12:114 | 1 | Same check. | Drop from TOUR-05. |
| 20 | S-SLIFE-10 vs S-TEAM-02/03 vs S-SESS-12 | s-slife-10:117-163 vs s-team-03:126, :151; s-team-02:110, :137, :167; s-sess-12:134, :169 | 1 | Only SLIFE-10 steps 6, 9, 10 are unique. | Merge those into S-TEAM-03 / S-REPO-14; delete the rest of SLIFE-10. |
| 21 | Anon 401 / outsider 404 matrix | s-acc-01:76, :90; s-repo-03:102, :153; s-repo-12:74, :95; s-hstate-03:105; s-slife-06:118, :137; s-sess-12:150; s-team-02:250 | 1 | Repeated in 7+ scenarios; the contract registry has outsider/anon rows for these routes. | Keep S-ACC-01 as the one access-matrix scenario. |
| 22 | S-ACC-01 last step vs S-PLAT-01 step 3 | s-acc-01:147; s-plat-01:65 | 1 | Security headers; PLAT-01 is a strict superset. | Delete ACC-01's step. |
| 23 | stand-smoke (2 tests × 3 modes) | platform/stand-smoke.spec.ts:10, :27, :51, :61 | 2/3 | Tests the fixtures / helpers themselves; health and auth mode are covered by S-PLAT-01:38 and S-AUTH-07:116. | Delete. |
| 24 | S-INST-01 step 11 | installer/s-inst-01:523 | 2 | The installer build already exits 1 on hooks.json vs INSTALL_HOOK.md drift (`build-hooks-installer.js:533-542`, unit-tested). | Delete. |
| 25 | TOUR-10 tests 2–3 | tours/tour-10-registry:91, :103 | 2 | `generate-help.js:65-75` already fails the build on both; the file needs no stand. | Delete 2–3; move the rest to `test:scripts`. |
| 26 | S-HOOK-09 step 12 | hook/s-hook-09:716 | 1 | Same as S-COST-03 step 1. | Delete. |
| 27 | S-HOOK-09 step 10 | s-hook-09:682 | 1 | Same as S-HSTATE-03 step 3. | Delete. |
| 28 | S-HOOK-09 "no visible window" | s-hook-09:774 | 2 | A grep of the plugin for `.vbs` / `windowsHide`. | Keep only if `.vbs` ever came back. |
| 29 | S-INGEST-01 step 5a vs S-COMPAT-01 steps 1–3 | s-ingest-01:101; s-compat-01:346 | 1 | Both prove `/api/v1/logs` → 404. | Keep one. |
| 30 | S-SLIFE-06 step 3 vs S-SLIFE-07 step 5 | s-slife-06:108; s-slife-07:223 | 1 | "Re-upload after delete is ignored" twice. | Delete from SLIFE-06. |
| 31 | S-SITE-01 | platform/s-site-01:6-12, :504 | 2/4 | The marketing site: no stand, builds the site itself, needs internet (CDN), step 10 is copy lint. | Move out of the scenario suite into a site check. |
| 32 | S-REPO-07 `@mode-b` | repos/s-repo-07:3-4, :55 | 3 | The guarded bug "showed up in mode C only"; B and C log in alike. | Drop `@mode-b`. |
| 33 | Team / access a+c scenarios | S-ACC-01, KEY-01, TEAM-01/02/03, SLIFE-06/10, SESS-12, HSTATE-03, REPO-12, ADM-01, AUTH-02 | 3 | Authorisation after login is one session guard in both modes. | Lower confidence: keep `@mode-c` on S-ACC-01 and S-AUTH-07 only. |
| 34 | `test.fail` pinned bugs | s-hook-04:428; s-inst-02:230 | 2 | Expected-to-fail tests run every time. | Track as issues; `test.fixme` until fixed. |
| 35 | Negative-window sleeps | s-hook-04:296; s-hook-07:533, :1002; s-repo-11:609; s-sess-03:1239, :1510, :1556; s-plat-01:181; s-slife-08:199, :220, :234 | 5 | Commented negative windows; will not flake red but can pass falsely under load. | Keep; shrink the interval where a knob exists. |

Mode tags that are justified: S-AUTH-07 (the mode matrix), TOUR-01, S-ADM-02 (`:51`), S-REPO-03 /
S-REPO-11 / S-REPO-09 (mode A import reassigns sessions, `logs.service.ts:334`), S-REPO-05 (`:46`),
S-PLAT-01 (`:138`), S-AUTH-09 (B and C only).

## Applied 2026-12-08

The owner approved part of this audit; it was applied as follows (rows by #):

- **#1, #33 — `@mode-c` dropped** (mode A only) on S-COMPAT-01, S-HOOK-02, S-HOOK-09,
  S-INGEST-01/02/03/04, S-REPO-01/12/14/15, S-SLIFE-06/07/08/09/10, S-HSTATE-03, S-ANLT-01,
  S-COST-01/02/03, S-REPT-01/02, S-SESS-01/04/09/12/14, S-ACC-01, S-KEY-01, S-TEAM-01/02/03.
  Header comments citing «DD SC4» now say why the scenario is mode A only.
- **#32** — S-REPO-07 lost `@mode-b` (keeps A and C).
- **#2** — S-SESS-03 is `@mode-a` only; its steps 19a/19b (the 1 MB cache cap) are the new small
  test `@S-SESS-03b … @mode-c` in the same spec with its own session; the mode-C-only branches of
  steps 16–18 were removed from the mode-A test.
- **#11** — S-REPO-05 merged into S-AUTH-02 as steps 9–11 (no data requests behind the gate, the
  hook-state route gated, accept on a repository deep link lands on it, a fresh login in a new
  browser); `s-repo-05.spec.ts` deleted. S-AUTH-02 runs in **mode C only**: the fresh login is the
  one mode-dependent part (a real password login in C, only an identify in A), and one run in C
  is the smaller change than keeping the whole scenario in A and C. TOUR-09 keeps only the consent
  screenshot (its `check` and the registry row's `forbidText` were removed).
- **#10, #29** — S-INGEST-01 steps 5, 5a, 8 removed (6–7 kept); **#22** — S-ACC-01's
  security-headers step removed (its step 6 kept); **#13** — S-ANLT-01 step 3 lost the two
  fixture asserts; **#14, #15** — S-SLIFE-09 steps 3 and 6 removed (step 1 kept); **#16** —
  S-SESS-04 step 9 removed (10–12 kept); **#19** — TOUR-05's raw-logs fallback row, check and its
  team set-up removed (map walk kept); **#23** — `platform/stand-smoke.spec.ts` deleted; **#24** —
  S-INST-01 step 11 removed; **#25** — TOUR-10 test 3 (help links resolve) removed (test 2 kept);
  **#26, #27** — S-HOOK-09 steps 12 and 10 removed («no visible window» kept); **#30** —
  S-SLIFE-06 step 3 removed.
- **#31** — S-SITE-01 moved out of the suite to `tests/site/s-site-01.spec.ts` with its own
  `playwright.site.config.ts` and `npm run test:site`; CI runs it as the `site` job of
  `checks.yml` on pull requests (a separate job, not a step of the required `fast-checks`, because
  it installs Chromium and needs the CDN; skipped on the release `workflow_call`).

Kept as they were (not approved now): #3–#9 (hook timing and `@serial` splits — the hook specs
were being edited in parallel), #12, #17, #18, #20, #21, #28, #34, #35, and TOUR-10's move to
`test:scripts`. `@mode-c` stays on S-ADM-01/02, S-AUTH-07, S-AUTH-09, S-REPO-03/09/11, S-REPO-07,
S-PLAT-01 and TOUR-01.

Resulting counts (`--list`): mode-a 78 + mode-a-serial 6, mode-c 8 + mode-c-serial 4, mode-b 8.
