---
type: "Implementation Plan"
title: "Plan: Reopening an Old Session Moves Its End Time to Today"
description: "The session end is combined at ingest from the saved last activity of the artisyn log and the saved last answer of the transcript; two nullable columns, no backfill pass"
---

# Plan: Reopening an Old Session Moves Its End Time to Today

## TL;DR

- **Combined at ingest, not at read time.** `logs.end_time` / `start_time` of the `artisyn` row stay the only values readers use, so no reader changes. Rejected: combining in the queries, because more than ten of them read `end_time`.
- **DB: two nullable timestamp columns, no backfill.** `logs.activity_end_time` (last real activity of the `artisyn` log) and `session_stats.last_answer_at` (last main-thread answer). Each is written together with the body it comes from.
- **`NULL` means "read the stored log of this one session".** This covers sessions stored before the upgrade and imported ones, in both upload directions, with no version column and no startup job.
- **One shared function recomputes the span.** The `artisyn` upload, the `claude` upload, the archive import and `recompute-all-sessions` all call it, so the result does not depend on upload order.
- **Costs stay tied to the start date.** A session is priced at the rates of its start date, and the start can now be clamped to an earlier day. The shared function therefore re-prices the session through the existing `recomputeSessionCosts` when the stored price date no longer matches.
- **`INGEST_VERSION` 2 → 3**, as its own rule requires. Cost: each stored transcript is processed once more the next time the hook sends it in full, instead of being skipped as identical.
- **An open session page also watches the last upload.** Today it reloads its logs only when the end time changes, and after this fix the `artisyn` upload of a turn usually does not change it. The sessions list therefore returns one more field, `updatedAt`, and the page reloads when either value changes. Rejected: reloading on a timer, because it reads the manifest again when nothing changed.
- **External surface:** the two columns above and corrected values in existing `startTime` / `endTime` fields, also for imported archives, plus corrected costs where the price date was wrong; one new response field, `updatedAt`, in the sessions list; no new route, no hook, config or file format changes.

## Reference

[requirements.md](requirements.md)

## Architecture decisions

- Lifecycle lines are `artisyn` lines whose `hook_event_name` is `SessionStart` or `SessionEnd`. They still count for the start-time fallback, as today.
- The last answer is found by a new extractor in the shared pass over a root transcript, next to `sessionListFlagsExtractor`, with the same sidechain test (boolean `true` or string `'true'`). Sub-agent transcripts never write it.
- `last_answer_at` is written by `upsertSessionStatsRow`, conditionally for root transcripts like the list flags. Upload, import, re-extraction and recompute are therefore all covered by that writer. The only other writer is `refreshSessionSpan`, which fills a `NULL` value from the stored transcript.
- Stored logs are read through the existing `TranscriptExtraction` inside the ingest transaction, which already holds the tree lock. The `artisyn` body uses the existing `artisyn-recompute` operation; the transcript gets a small single-purpose operation, like `workflows`.
- The stored `artisyn` body is read on a `claude` upload only when `activity_end_time` is `NULL`: an old or imported session, or a log with lifecycle lines only, which is small.
- A transcript read for an old session saves `last_answer_at` at once. A transcript with no answers stays `NULL` and is read again on the next `artisyn` upload; it is short, so no "computed, none found" marker is added.
- An `artisyn` log with no timestamped activity or lifecycle line gives no span, even if the transcript has answers (today's rule 6). Recompute then keeps the stored pair, as today.
- A superseded `artisyn` or `claude` upload does not change the span.
- Recompute reads each root's `artisyn` body and refreshes its span in one transaction under the tree lock, in the existing `artisyn` loop. This runs before the transcript loop prices the sessions, so prices use the final start, and an upload cannot land between the read and the write.
- Price date: after writing the pair, the shared function compares `session_costs.price_date` with `sessionPriceDateSql` and calls `recomputeSessionCosts` when they differ; that call already marks the sub-agents stale. This also corrects a case that exists today: a transcript of an older day that arrives before its `artisyn` log is priced at the upload date.
- Import writes the span from `session.json` as today, clears `activity_end_time` when it replaces an `artisyn` body, and calls the shared function once after all logs of the session. The archive's values remain only when the `artisyn` body gives no span. This covers archives of older servers and an import that replaces only one of the two logs.
- `updatedAt` is the existing `logs.updated_at` of the `artisyn` row, which the list query already selects, so there is no new query. Every accepted `artisyn` upload and import moves it. `refreshSessionSpan` does not, because no log data changed.
- The client's watermark is the pair of end time and `updatedAt`. The end time covers a transcript that arrives alone, `updatedAt` covers the `artisyn` log that follows it. Only the manifest is requested again; unchanged parts are not, as today.
- Left as is: the admin Users page takes the maximum `end_time` over all log types, and import copies the span onto the `claude` row too. For a session imported from an old archive, that copy keeps the old time, and recompute does not correct it.

Internal contracts:

```ts
// artisyn-extractor.ts: result of extractTimestampRange / timestampRangeExtractor
interface ArtisynTimeSpan {
  startTime: string | null;         // today's start rule, not clamped
  activityEndTime: string | null;   // last activity line that is not a lifecycle line
  lifecycleEndTime: string | null;  // last SessionStart / SessionEnd
}

// last answer of a root transcript, ISO or null
extractLastAnswer(lines: LineSource): string | null;

// the rule, pure
combineSessionSpan(span: ArtisynTimeSpan, lastAnswer: string | null):
  { startTime: string | null; endTime: string | null };
// no activity and no lifecycle end → both null
// end   = max(activityEnd, lastAnswer) if either exists, else lifecycleEnd
// start = min(startTime, end)

// the one writer of the combined pair; no-op without an artisyn row;
// freshSpan is given by an artisyn upload and by recompute, which have just read the body;
// otherwise the saved values are used, or the stored body when activity_end_time is NULL;
// saves activity_end_time and last_answer_at when it had to read them from a stored log;
// updates the row only when a value differs; no span → it leaves the pair as is
// (an artisyn upload has already overwritten both columns with null, as today);
// re-prices the session when its price date changed
refreshSessionSpan(tx, extraction: TranscriptExtraction, sessionRowId: number,
  freshSpan?: ArtisynTimeSpan): Promise<void>;
```

## External surface

**API.** No new or removed endpoint, parameter or permission.

- `GET /api/v1/repositories/:repoId/sessions`: each session gets `updatedAt`, an ISO 8601 UTC string, never null: when Log Hub last stored the session's hook log. Additive, so older clients and scripts ignore it. The client treats it as optional and falls back to the end time alone. The endpoint is in the public OpenAPI document, which is generated from the code.

The values of `startTime` / `endTime` in session responses, and everything derived from them (sort order, Duration, date filters, "last activity"), follow the new rule. `POST /api/v1/repositories/:repoId/recompute-all-sessions` keeps its contract and now corrects the end time too. Cost fields can change for a session whose stored price date differed from its start date, and a session whose start is clamped moves to the earlier day in start-date filters, reports and budget periods. Backward compatible: same fields, types and nullability, and older hooks and VS Code extensions need no update.

**DB.** One migration, the next number after `0120`, metadata-only:

| Column | Type | Meaning |
|---|---|---|
| `logs.activity_end_time` | `timestamptz NULL`, no default | `artisyn` rows only: largest timestamp of the activity lines other than `SessionStart` / `SessionEnd`. `NULL`: not computed yet, or there is no such line |
| `session_stats.last_answer_at` | `timestamptz NULL`, no default | Timestamp of the last main-thread answer in the `claude` transcript. `NULL`: not computed yet, or there is no answer |

- No index: both columns are read only by session id.
- No backfill. Old rows are filled by the next upload of that session or by recompute.
- Backward compatible: an older server ignores both columns, and no existing column changes its type or meaning. If an older server processes uploads for a while after a downgrade, the saved values of those sessions are outdated until their next upload or a recompute.

**Other.**

- `INGEST_VERSION` 2 → 3 (stored in `logs.ingest_version`): an identical transcript re-sent after the upgrade is processed once instead of skipped. Compatible with every hook version.
- Export archive format: unchanged, and new and old archives work in both directions. Import now derives the span from the imported logs; `startTime` / `endTime` of `session.json` are used only when the logs give none.
- Hook, config keys, environment variables, CLI flags, events: None.

## Test coverage plan

- **Algorithm:** `docs/algorithm-examples/session-time-span.json` and `session-time-span.md`. A row's input gets an optional list of transcript lines; `artisyn-extractor.algo.spec.ts` runs the two extractors and the combine rule. Existing rows with new ends: TS-03, 05, 06, 11, 12, 20, 23, 24, 26, 30 (values in [research/findings-1.md](research/findings-1.md)). No expected `startTime` changes.
- **Algorithm:** the version in `docs/algorithm-examples/ingest-hash-skip.json` and its doc.
- **Scenario:** new steps in `S-INGEST-02` for the list, Duration, upload order, recompute and the session stored by the previous version.
- **Scenario:** a step in `S-REPO-11` for an archive with an old inflated end.
- **Scenario:** a step in `S-SESS-03` for the silent reload of an open session.
- **API contract:** the existing sessions-list rows in `f17-sessions.ts` check `updatedAt`; no new registry row. The contract world seeds `logs.activity_end_time`, so `F23-recompute*` still proves that recompute leaves `logs` unchanged.
- **Golden data:** the end of GS-07 moves from 10:07:00 to 10:02:10 and its duration from 420000 to 130000 ms.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Span rule and extractors | 6 | Pure code plus its algorithm rows; no dependency |
| 2 | Columns and transcript writer | 4 | Uses the last-answer extractor of chunk 1 |
| 3 | Span refresh at ingest, recompute and import | 6 | Uses chunks 1 and 2 |
| 4 | Reload of an open session | 4 | The list field and the client; independent of chunks 1–3 |
| 5 | Scenarios | 7 | Checks the behaviour of chunks 1–4 |
| 6 | Golden and contract data | 2 | Existing test data follows the new rule |

### Chunk 1 — Span rule and extractors
The new rule exists as pure functions and is fully described by the algorithm doc and its rows.
Where: `server/src/logs` extractors and extraction operations; `docs/knowledgebase/algorithms`, `docs/algorithm-examples`
- [ ] `extractTimestampRange`, `extractLastAnswer` and `combineSessionSpan` behave as in Architecture decisions, and every existing caller compiles against the new span shape
- [ ] An answer is any main-thread `assistant` line with a valid timestamp; a `<synthetic>` line counts only with `isApiErrorMessage`; sidechain lines never count
- [ ] The last answer is available both from the shared root-transcript pass (as part of the transcript stats) and as a single-purpose extraction operation
- [ ] The rows cover: reopening on a later day, a late `SessionEnd`, an answer after the last prompt, lifecycle lines only, lifecycle lines only with earlier answers (start clamped), synthetic and API error lines, a sidechain line, and answers with no `artisyn` span
- [ ] The ten listed existing rows have their new `endTime`, and the expected `startTime` of every existing row is unchanged
- [ ] `session-time-span.md` describes the new rules, callers, edge cases and mutations, and its list of non-activity types matches the code

### Chunk 2 — Columns and transcript writer
Both columns exist, and every processed root transcript saves its last answer.
Where: DB schema and migrations; `session-stats-writer`; `ingest-version`; DB docs
- [ ] The migration adds the two columns per External surface, with comments, no backfill and the migrations lock updated
- [ ] `last_answer_at` is written on insert and on update for a root transcript, including back to `NULL`, and is left untouched by a sub-agent transcript
- [ ] `INGEST_VERSION` is 3 with its reason in the comment, and the `ingest-hash-skip` doc and rows match
- [ ] `db_state.sql` is regenerated and `db-tables.md` describes both columns and the new end-time rule

### Chunk 3 — Span refresh at ingest, recompute and import
The stored start and end follow the rule whatever arrives, in any order.
Where: `logs.service` (upsert, import), `repositories.service` (recompute), the new span writer; the import KB article
- [ ] An accepted `artisyn` upload saves `activity_end_time` and the combined pair; when `last_answer_at` is `NULL` and a transcript is stored, the last answer is read from it and saved
- [ ] An accepted `claude` upload, full or appended, refreshes the pair of its session; a `claude-subagent` upload does not
- [ ] When `activity_end_time` is `NULL`, a `claude` upload takes the span from the stored `artisyn` body, so an old inflated end is corrected and not kept
- [ ] A superseded upload leaves the span as it was, and a changed start date re-prices the session per Architecture decisions
- [ ] Recompute corrects the pair of every root session of the repository, including one without a transcript, under the tree lock and before the costs are computed
- [ ] Import ends with the span of the logs that are stored after the merge, also when it replaced only one of them; `session-export-import.md` describes this

### Chunk 4 — Reload of an open session
An open session page picks up every upload of its session's hook log, also one that does not move the end time.
Where: the sessions list in `repositories.controller` and its contract rows; `useRepositoryData` and the session model in `client/`; two KB articles
- [ ] The sessions list returns `updatedAt` per External surface, with a doc comment for the OpenAPI document, and the `f17-sessions` rows check it
- [ ] The open page requests the manifest again when the end time or `updatedAt` of its session changes, and makes no extra request when neither does
- [ ] The background reload stays silent: no "loading updated session" banner, and the displayed session list does not change
- [ ] `session-log-view.md` and `session-map.md` describe the new watermark

### Chunk 5 — Scenarios
The user-visible behaviour is checked end to end.
Where: `tests/scenarios/ingest`, `tests/scenarios/repos`, `tests/scenarios/view`
- [ ] `S-INGEST-02`: a session reopened two days later stays under its original day in the sessions list, a late `SessionEnd` does not change its Duration, and a new prompt then moves it to the new day
- [ ] `S-INGEST-02`: a session with one prompt, no tool calls and a later answer ends at the answer in both upload orders
- [ ] `S-INGEST-02`: an `artisyn` log with only a later `SessionStart` and a transcript with earlier answers starts and ends at the last answer, with a Duration of zero, and its `session_costs.price_date` is that day in both upload orders and after recompute
- [ ] `S-INGEST-02`: a session put into the previous version's state (both columns `NULL`, inflated end) is corrected by an `artisyn` upload, by a `claude` upload and by `recompute-all-sessions`, each on its own session
- [ ] `S-REPO-11`: an imported archive whose `session.json` has an end inflated by a later `SessionStart` ends at its last answer
- [ ] `S-SESS-03`: with a session open and no click on Refresh, an `artisyn` upload that leaves the end time unchanged makes the page load the new `artisyn` part
- [ ] Every other scenario passes, with an expected time changed only where the new rule explains it

### Chunk 6 — Golden and contract data
The existing test data matches the new rule.
Where: `tests/golden`, `server/test/contract/fixtures`
- [ ] GS-07 `expected.json`, `check-arithmetic.mjs` and the golden `README.md` follow the new rule, and the golden check passes
- [ ] The contract world seeds `activity_end_time`, and `F23-recompute` and `F23-recompute-team-manager` pass without adding `logs` to their derived tables
