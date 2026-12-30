---
type: "Task Notes"
title: "Notes: fix the findings of the profiling mode"
description: "Before/after comparison of the derived tables, memory and ingest time of large transcripts, and the final profiling run on the old and the new build."
---

# Notes

"Old" is an image built from `git archive main` (8a5481f), "new" an image of the working tree of this
branch. Both ran on the same machine in the same session, with synthetic transcripts only.

## Comparison of the derived tables

Script: [research/compare-derived.ts](research/compare-derived.ts) (how to run it: its header).

**Result: no difference**, 0 different rows at each of three points: after the uploads, after a team
configuration was saved, and after every tree was extracted again (with the rebuild of tool usage and
the finalising of an idle OTEL root).

- 68 uploads, 38 sessions, 18 of them subagents: the golden fixtures, knowledge-base trees of two
  users with two subagents each, monitored MCP and CLI calls, a 9 MB transcript with three subagents
  (one nested), an append, two fake secrets, late edit records for a tree with three subagents, OTEL
  chunks, realtime events and tags.
- Rows of the last point include 485 `session_changed_paths`, 484 `session_request_ids`,
  81 `session_tool_stats`, 64 `session_file_stats`, 60 `session_cause_stats`, 46 `session_okf_access`,
  30 `otel_spans` and 24 `otel_calls`.
- Not compared: generated ids (replaced by natural keys), times of the run itself, keyed hashes whose
  key differs per server (only set or not set is compared) and the tables `api_keys`, `auth_sessions`,
  `server_secrets`, `upload_queue_measurements`. `seq` is compared by order within a root.
- Not covered, because the tables were empty in both builds: budgets and their notices, team secret
  patterns, team session rules, `session_attribution*`, `session_prompt_watermark`,
  `turn_end_advisor_runs`. `session_okf_event` and `session_okf_pointer` were empty too; no code writes
  them any more.

The comparison was repeated on the final code, after the two changes that the final profiling run led to
(below): again 0 different rows at all three points.

The script waits for the background queues after each upload. Without that, the order of OTEL rows
depended on when a background tick fell between two uploads.

## Large transcripts

`large-transcript.js check` passed in every run of both images, for 50, 350 and 600 MB (app limit
448 MB, db limit 512 MB).

### Old and new in turn, final code

One pair of runs after the other, the first image of a pair alternating. App peak in MB, every run
listed.

| Size | Figure | Old | Mean | New | Mean |
|---|---|---|---|---|---|
| 50 MB | app peak, uploading stand | 345, 325, 353, 344, 319, 328, 320, 359 | 337 | 325, 375, 319, 320, 364, 329, 341, 322 | 337 |
| 50 MB | app peak, importing stand | 295, 332, 342, 341, 293, 318, 348, 313 | 323 | 309, 305, 323, 307, 332, 346, 325, 359 | 326 |
| 50 MB | db peak, uploading / importing | | 150 / 139 | | 154 / 142 |
| 50 MB | ingest, ms | 2,874–3,054 | 2,921 | 2,176–2,254 | 2,224 |
| 600 MB | app peak, uploading stand | 315, 328, 330, 345, 335 | 331 | 341, 331, 353, 333, 335 | 339 |
| 600 MB | app peak, importing stand | 316, 341, 367, 350, 344 | 344 | 349, 337, 326, 350, 331 | 339 |
| 600 MB | db peak, uploading / importing | | 233 / 228 | | 230 / 233 |
| 600 MB | ingest, ms | 35,683–37,268 | 36,373 | 26,482–27,621 | 26,980 |

350 MB was not run in pairs. The final image ran once: app 325 (uploading) and 338 (importing), db
243 / 233, ingest 15,730 ms. Four earlier runs of the old image: app 316–345 and 323–358, db 225–238 /
228–246, ingest 20,957–21,955 ms.

Reading:

- **Ingest is about 25% faster** at every size, and the ranges do not overlap.
- **The peak of the app is the same within the variation of the runs**: differences of the means are
  between -5 and +8 MB, while runs of one image differ by 30 to 66 MB.
- One stage below the peak is higher on the new build at 600 MB in all five runs: the later `artisyn`
  upload, 263–285 MB against 245–258 MB. It does not set the peak of the run (331–353 MB).
- Earlier runs in the same session, not in pairs, had the new build 10 to 16 MB higher on the uploading
  stand at 50 and 600 MB (six and four runs). The pairs show 0 and 8 MB.

### Small transcripts

`large-transcript.js timing`, median of 5 rounds, old → new. First ingest: 1 MB 93 → 93 ms, 5 MB
295 → 264 ms, 20 MB 1,041 → 886 ms. Ingest again: 90 → 86, 176 → 153, 671 → 514 ms.

## One shared pass over a `claude` transcript

The runs above were made with two shared passes (turn causes and usage, then totals and file
statistics), because the first form of the single pass took more memory. The code now has the single
pass of the plan. What the extractors keep per message, call and uuid was made smaller to allow it:
message ids are numbered once for all extractors, usage goes straight into the per-call arrays, and a
result is joined to its call without a second copy of the id.

Heap of an isolated extraction thread, 600 MB transcript, used / committed in MB, three runs each:

| Transcript | Old | Two passes | One pass |
|---|---|---|---|
| Synthetic, short ids | 38 / 44–46 | 37–38 / 44–46 | 38–40 / 45–46 |
| Same with ids and usage objects as long as real ones | 50–51 / 56–57 | 47 / 53–54 | 42–43 / 50–51 |

- **Same results.** The extraction result is identical on the 50 MB and 600 MB transcripts, and on
  30,000 random small transcripts (repeated and missing ids, sidechains, subagent logs, compaction).
  The comparison of the derived tables, old image against the image with one pass, has again 0
  different rows at all three points.
- **Passes** in the profiling workload, two passes → one: `claude` 3.4 → 2.4, `claude-subagent`
  3.4 → 2.4, re-extraction 3.5 → 2.5. No finding without a decision, none marked `fixed`.
- **Large transcripts.** `large-transcript.js check` passed in every run (50 and 600 MB; 350 MB was
  not repeated). App peak in MB, old and new in turn:

| Size | Figure | Old | Mean | One pass | Mean |
|---|---|---|---|---|---|
| 50 MB | uploading stand | 331, 323, 327 | 327 | 327, 322, 344 | 331 |
| 50 MB | importing stand | 351, 319, 316 | 329 | 306, 291, 332 | 310 |
| 50 MB | ingest, ms | 2,863–2,910 | 2,880 | 2,162–2,172 | 2,168 |
| 600 MB | uploading stand | 346, 312, 330, 318 | 327 | 359, 345, 370, 350 | 356 |
| 600 MB | importing stand | 330, 347, 349, 322 | 337 | 352, 338, 349, 357 | 349 |
| 600 MB | ingest, ms | 35,161–36,525 | 35,924 | 25,852–27,188 | 26,215 |

**The uploading stand at 600 MB is about 30 MB higher; the measurements point to the order of jobs, not
to the pass.** Two more one-pass runs, not in pairs, gave 361 and 340 MB. The ingest itself is level (282–294 against 272–292 MB). The difference is in the stages "old
figures" and "recompute", where the check resets several figures at once and the jobs that restore them
run side by side. The server log of a one-pass run shows that the shell-figures job ended first and
queued one more tool usage rebuild, which then ran during the recompute; in the log of a two-pass run
that rebuild had ended before. The stage times of the other runs fit this (the log was read for one run
of each). One run of each
combination at 600 MB, with the thread bundle swapped between images:

| Extraction thread | Rebuild during the recompute | Old figures | Recompute |
|---|---|---|---|
| two passes | yes | 360 | 333 |
| one pass | no | 322 | 286 |

So the overlap costs the memory with either thread code. Why this image always gets that order was not
found; its server bundle differs from the previous one only in functions that the main thread does not
call. The highest peak seen, 370 MB, is below the limit of 448 MB.

## Checks on the final code

- Server typecheck, lint (0 errors) and algorithm tests pass.
- S-INGEST-02 and S-REPO-16 pass in mode A on the built stand. With `--dev` both failed in their UI
  steps with a blank page: the warm stand's `server/dist-scn/public/index.html` had no script tag, left
  so by the `vite build --watch` of that stand. Its API and database steps passed. **The warm stand needs
  a restart** (`node scripts/scenarios/dev-stand.mjs --stop`) before the next `--dev` run.

## Final profiling run

Workload: [research/profiling-workload.ts](research/profiling-workload.ts), started by
[research/profiling-run.mjs](research/profiling-run.mjs) (stand `workload`) on a scenario stand in mode C.
Users, teams, configuration and budgets are created with the profiling mode off; the rest runs with
`LOGHUB_PROFILING=1`. The old build is the server of the "old" image.

- Two users in three teams, two restricted and one transparent; trees with two and three subagents, one of
  them nested; many trees claimed in one tick by the re-extraction, the tool usage rebuild and the secret scan;
  an idle OTEL root for about two minutes (the idle step runs every 6 s on a stand); all five upload kinds and
  an append.
- **Every unit of `findings.md` ran on both builds**, and the probe found every part of the server it measures.

| | Old build | New build |
|---|---|---|
| Findings | 222 | 191 |
| Without a decision in the register | 0 | 0 |
| Marked `fixed` in the register | reported | **none** |

Largest numbers of passes over a transcript, old → new: `claude` 7.3 → 2.4, `claude-subagent` 6.9 → 2.4,
re-extraction 8.1 → 2.5, `artisyn` with its tree 8.1 → 3.5, `claude-otel` 3 → 2.

### Findings that the workload does not reproduce on the old build

Eleven items of `findings.md`; the ones that this run lacks are marked there.

- Three are reported on the old build by the scenario run (below): `teams/:teamId/repositories` of the page load, which is
  the only one of the eleven marked `fixed`, and two report queries, accepted under (d).
- Seven are in neither run: three `otel/facts` queries, which need other filters, and four queries of
  the secret-scan backfill, which need more transcripts at the start than one page. All are accepted, and their code
  did not change.

The eleventh, the fingerprint key of the secret scan, depends on timing: some runs of the workload have it on both builds,
some do not. The scenario run has it on the old build.

### Changed because of the run

- The re-extraction inserted the unpriced models once per transcript. It now does so once per tree, before
  the costs.
- An `artisyn` upload with an OKF snapshot and external ones resolved the root of the tree twice. This was
  not in the first list.

### What "once per tree" looks like in the findings

A tick of a job takes many trees, one transaction each, so a value loaded once per tree is still reported
when a tick has two trees. The numbers show the difference. A tick with one tree of four transcripts gives
`4` for the edit records, roots, OKF options and costs on the old build and no finding on the new one. The
same holds for configuration that is loaded once per scope of a tick or batch. The register has
these as `kept` or `false`, with what is loaded once in the reason.

### Scenario run

The same script also ran most scenarios of mode A on both builds with the mode on, to find units that a small
workload does not reach. It ran before the two changes above. S-SESS-03 step 8a3 failed on the new build: it
expects no request, and the page of the profiling mode sends its own `POST /api/v1/perf/tab-summary`. On the
old build it passed by timing.

The three list requests of the page load are reported on the new build in this run too, because the scripts click through
pages while the first load is still counted. A plain page load of Home sends each once: the workload and S-PROF-01 step 5.

### Follow-up, not part of this task

The scenario run reports units that `findings.md` does not name. They have no decision in the register, so the
`perf-findings` skill shows them as new:

- the `teams` row read again after the access guard in `GET /teams/:teamId` and in the invitation, member and
  repository routes of a team;
- the `repositories` row read again in the export routes;
- the team configuration read twice in `reports/cache-read-ratio` and in the `PUT` routes of the settings;
- `recompute-all-sessions`, which repeats per session what the re-extraction now loads per tree;
- one statement per table and tree in `session-retention-tick`, and per-session reads for its audit rows;
- repeated walks over the log lines and repeated requests in the tabs of a session.
