---
type: "Research"
title: "Codebase research: session end time and reopening"
description: "Audit archive of the research subagent's report for the plan of task 2027-01-01-session-end-resume-shift."
---

All paths are relative to `d:/_work/Artisyn-LogHub/_repo`. Nothing was modified. The `ce` index returned no callers, even for functions that are called, so it looks stale or empty. I did not refresh it because the task was read-only. Call sites below come from grep and from reading the code.

## Requirements summary
Server-only bug fix (GH-302).
- **End time:** `logs.end_time` of a session's `artisyn` row must be the last real activity. That is the largest timestamp of the non-`SessionStart`/`SessionEnd` activity lines and of the main-thread `assistant` lines in the `claude` transcript. `isApiErrorMessage` lines count; other `<synthetic>` lines do not.
- **Lifecycle lines:** they set the end only when there is no other activity and no answer.
- **Start time:** the rule is unchanged, except that a start later than the end is clamped to the end.
- **Order and old data:** the result must not depend on upload order. `recompute-all-sessions` corrects stored sessions. A session stored before the upgrade that gets only a new `artisyn` upload must read its last answer once from its own stored transcript and save it. No startup or migration pass over all sessions.
- `open_questions_ru.md` has no open questions.

## Wireframes
None referenced.

## Knowledgebase
- `docs/knowledgebase/algorithms/session-time-span.md`: the rule doc.
  - Rules 3 and 4, Code (callers), Edge cases, Mutations and "Where visible" need updating. Its `NON_ACTIVITY_LINE_TYPES` list lacks the okf and otel-status types that the code has.
  - Format is in `algorithms/README.md`: rows live only in `docs/algorithm-examples/session-time-span.json`, and the README table has one line per doc.
- `docs/knowledgebase/algorithms/ingest-hash-skip.md`: `INGEST_VERSION` is 2. Its rows hardcode 2, so a bump means editing the rows.
- `docs/knowledgebase/upload-queue.md`:
  - Newer upload wins. `artisyn` is never hash-skipped or coalesced.
  - Lock order is owner lock, then tree lock.
  - On `Stop` the hook sends the current session's transcripts first and its own `artisyn` last.
- `docs/knowledgebase/db-tables.md` (§ logs, about L205-220): says extracted fields are filled only for `artisyn` and are NULL for other types. It also describes the start/end rule; update it.
- `docs/knowledgebase/db-schema-code.md`, plus skills `migrations-data-integrity` and `db-state-update`:
  - Hand-written migration, `COMMENT ON`, `npm run migrations:lock`, `npm run db:state`. No functions or triggers. Heavy backfills need explicit user approval.
  - The latest migration is `0120_shell_file_changes.sql` (journal idx 120), a good template for `lock_timeout` and the header.
- `docs/knowledgebase/session-log-view.md` (about L287): the open session's `/logs` refetch is driven by the `endTime` watermark (see gap 6).
- `docs/knowledgebase/session-export-import.md`: import takes start/end from `session.json`.
- `docs/knowledgebase/technical-design-principles.md`: upgrade forward; older versions must still read the data.

## Existing patterns

**Extraction**
- `server/src/logs/artisyn-extractor.ts` `timestampRangeExtractor` / `extractTimestampRange`: the function to change. Lifecycle lines are `{type:'artisyn', hook_event_name:'SessionStart'|'SessionEnd'}`.
- `server/src/logs/artisyn-derived-extract.ts`: `extractArtisynDerived` (ingest) and `extractArtisynRecompute` (recompute) both spread `timestampRange.result()`.
- `server/src/logs/session-list-flags.ts` `sessionListFlagsExtractor`: closest pattern for a last-answer extractor.
  - It is a `LineExtractor` with `kinds: ['assistant']`, run only for root transcripts through `claudeUsageExtractor` in `claude-extractor.ts` (about L1196).
  - It treats sidechain as boolean `true` or string `'true'`; the rest of `claude-extractor.ts` uses `=== true`.
- `claude-extractor.ts` `parseTs` is the existing timestamp parser. No server extractor reads `isApiErrorMessage`, and `<synthetic>` appears only in `unpriced-model-registry.ts`. `light-line.ts` trims only `toolUseResult`, so both fields survive.
- Operations run in the extraction thread through `server/src/logs/extraction/extraction-ops.ts` (`OpTypes` + `EXTRACTION_OPS`; pure, structured-clone safe). A single-purpose op such as `workflows` is the pattern for the one-off FR-9 read.

**Storage and writers**
- `server/src/logs/session-stats-writer.ts` `upsertSessionStatsRow`: the one transcript stats writer.
  - Root-only columns are written conditionally (`listFlagCols`, `workflowCols`). Each column must be in both `values()` and `set`.
  - Called through `writeClaudeDerived` (upload, zip import, re-extract drain) and directly by recompute.
- `list_flags_version` / `workflows_version`: precedent for "NULL = not computed yet" as distinct from "computed, none found". A `session_stats` row can exist with no transcript (OTEL-only).

**Ingest: `server/src/logs/logs.service.ts` `upsert`**
- It runs under the owner lock and then the tree lock, so `claude` and `artisyn` uploads of one tree are serialized.
- Step 2 writes `start_time`/`end_time` as `excluded.*` for the uploaded row only. Step 3 writes the transcript-derived rows. A `claude` upload never touches the `artisyn` row today.
- A superseded `artisyn` upload does not write the row, so it must not recompute the span from its older lines.

**Reading a stored body**
- `server/src/logs/transcript-extraction.ts` `TranscriptExtraction` (`transcriptsOf`, `withTranscript`, `withLog`, `run`). Step 5f already builds one inside the ingest transaction; reuse this for FR-9.

**Recompute**
- `server/src/logs/repositories.service.ts` `recomputeAllSessionStats` (about L1581): the `artisyn` loop writes the start/end pair before the transcript loop runs, and only when at least one value is non-null. It takes no tree lock.

**Import**
- `LogsService.importSession` / `writeImportedLog`: writes `session.json` start/end onto every imported log row, `claude` included.

**Readers of `end_time`**
- Most filter on `log_type='artisyn'` or join `log_repositories`: `repositories.controller.ts`, `scoped-sessions.sql.ts`, `tool-usage-read.sql.ts`, `otel-facts-read.sql.ts`, export.
- `admin.service.ts` `getUsers` takes `max(logs.endTime)` over all log types of a user.

**Tests (three allowed kinds)**
- Algorithm: `server/src/logs/artisyn-extractor.algo.spec.ts`. Input today is only `{lines}` of one `artisyn` upload, run from memory and from a line file.
- Scenario: `tests/scenarios/ingest/s-ingest-02.spec.ts`.
  - Steps run 1–25. Step 5 checks start/end and Duration `0:04:00`; step 11 checks `end_time` through SQL.
  - Helpers in use: `postLogs`, `postLogsAppend`, `storeOldBody`, `waitForQueueIdle`, `openSession`, `infoValue`.
  - Its sessions are dated yesterday.
- Contract: `F23-recompute*` in `server/test/contract/registry/f23-export-import.ts`. No route changes, so no new row is needed.

**Computed effect on existing test data** (script run with the new rule)
- 10 of the 30 rows in `session-time-span.json` get a new `endTime` from `artisyn` lines alone. All 30 `startTime` values stay, and no row has start > end.

| Row | New end (2026-09-26, UTC) |
|---|---|
| TS-03, 05, 20, 23, 24, 30 | equals its start: TS-05 10:03:00, the others 10:01:00 |
| TS-06 | 10:04:00 |
| TS-11 | 10:03:00 |
| TS-12 | 10:02:00 |
| TS-26 | 09:00:00 |

- Golden fixtures: only GS-07 changes. Its end moves from 10:07:00 to 10:02:10 (290,000 ms earlier) and `durationMs` from 420000 to 130000. The old end came from `SessionEnd`, at the same time as a `<task-notification>` user line. Places affected:
  - `tests/golden/gs-07-sidechain-denials/expected.json` L10-11.
  - `tests/golden/check-arithmetic.mjs` L686-687, which assert that the last transcript line and the last `artisyn` line both equal `end`.
  - `tests/scenarios/view/golden-load.spec.ts` L153, which reads `expected.end`.
  - `tests/golden/README.md` L38, which describes `SessionEnd` as setting the end.
- The contract world needs no end-time change: in every session spec `end` equals the last `answeredAt`.

## Open gaps
1. **Where the last answer's time lives.** No existing column holds it.
   - A new nullable `session_stats` column fits the writer pattern and is already in the `derived` list of the F23 recompute cases.
   - A value on the `claude` row of `logs` would be seen by `getUsers`, and it would trip F23, which requires `logs` to stay byte-for-byte unchanged.
   - Either way the plan needs a way to tell "not computed" from "no answers" (FR-9).
2. **A `claude` upload arriving after `artisyn` needs the uncombined `artisyn` values.** The stored `end_time` does not say whether it came from activity or from lifecycle lines (FR-3), and a clamped `start_time` loses the raw start (FR-4). Options: store the raw values, or re-read the stored `artisyn` body on a `claude` upload.
3. **Pre-upgrade session that gets only a `claude` upload.** FR-9 covers only the `artisyn` direction. Here the stored `end_time` may already be inflated by a lifecycle line, so a plain `max()` would keep the wrong value.
4. **`INGEST_VERSION`.** Its comment says to bump on any change to `extractClaudeStats` / `writeClaudeDerived`. A bump re-processes each stored transcript on its next full upload and changes the hash-skip rows and doc. Without it, an identical `claude` re-upload is skipped and does not fill the new value. The plan must choose.
5. **Recompute order and concurrency.** The pair is written before transcripts are read, so the last answer must be available first or the pair written afterwards. With no tree lock, a concurrent upload can interleave.
6. **Watermark side effect.** After the fix, a `SessionEnd` or reopen no longer moves `endTime`, so an open session page does not refetch `/logs` for it. A new answer now moves it at the `claude` upload, before the `artisyn` upload of the same `Stop` lands. If that later upload adds nothing newer, it triggers no refetch (`client/src/viewer/pages/repository/useRepositoryData.ts` L180-230). Requirements do not mention this.
7. **Import.** An archive from an older server carries the old end time, and import never runs the rule. Recompute would fix the `artisyn` row but not the copy on the imported `claude` row that `getUsers` reads. Requirements are silent.
8. **Testing the combined rule.** The rows format has no transcript input. The plan must decide how to extend it (for example an optional second list of transcript lines) and the spec that reads it. AC-11 needs a "stored by the previous version" state; the nearest precedents are `storeOldBody` and the direct SQL in S-INGEST-02.
9. **Sidechain test.** Choose between the two existing conventions (`=== true`, or also the string `'true'`).
