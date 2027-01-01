---
type: "Algorithm"
title: "Session time span: from the first prompt to the last activity"
description: "A session's start and end time (`logs.start_time` / `logs.end_time` of its `artisyn` log) give the span the user sees in the sessions list and the session header, and they place the session in date filters and analytics."
tags: [algorithm]
generated: { by: "claude-code", at: "2027-01-01T18:00:00+04:00" }
reviewed: no
reviewer: none
---

# Session time span: from the first prompt to the last activity

## Purpose

A session's start and end time (`logs.start_time` / `logs.end_time` of its `artisyn` log) give
the span the user sees in the sessions list and the session header, and they place the session
in date filters and analytics. A session that sat idle after `SessionStart` (or after a `/clear`)
until its first prompt must not look hours long: the span starts at the first submitted prompt.
A session that is only reopened or closed later must not move to that day: the span ends at the
last real activity. The hook writes no event for the end of an answer, so the last answer is taken
from the `claude` transcript.

## Code

- Implementation:
  - `server/src/logs/artisyn-extractor.ts` (`extractTimestampRange`, with the
    `NON_ACTIVITY_LINE_TYPES` and `LIFECYCLE_EVENTS` sets above it): rules 1 to 3 and the two end
    times of the `artisyn` log, `activityEndTime` and `lifecycleEndTime`;
  - `server/src/logs/session-time-span.ts`: `extractLastAnswer` (rule 4) and
    `combineSessionSpan` (rules 5, 6 and 8);
  - `server/src/logs/session-span-writer.ts`: `refreshSessionSpan`, which applies the rule to the
    stored session.
- The last answer comes from the shared pass over a root transcript (`ClaudeStats.lastAnswer`,
  `null` for a sub-agent log) or, for a stored transcript, from the extraction operation
  `last-answer`.
- Callers: `refreshSessionSpan` is the one writer of the combined pair. It saves the inputs too,
  `logs.activity_end_time` and `session_stats.last_answer_at`, so the result does not depend on
  which log arrives first; a `NULL` input is read from the stored log of that one session. It runs:
  - at ingest (`logs.service.ts`, `upsert`) for every accepted `artisyn` and `claude` upload, not
    for a `claude-subagent` one. An `artisyn` upload replaces the stored body and overwrites both
    columns, `null` included;
  - in `recompute-all-sessions` (`repositories.service.ts`) for every root session; when the log
    gives no span, the stored pair is kept;
  - after a repository import (`logs.service.ts`), once per session. `startTime` / `endTime` of the
    export's `session.json` remain only when the imported logs give no span.
  Sessions ingested before a change of this rule keep their stored span until one of the callers
  runs for them again (no backfill).
- Twins: none. Related, not a twin: the golden oracle `tests/golden/check-arithmetic.mjs`
  computes the expected span of the golden fixtures on its own and is not run against these rows.
- Test: `server/src/logs/artisyn-extractor.algo.spec.ts`.

## Input and output

The first input is the list of parsed lines of one `artisyn` upload (hook events such as
`{"type":"artisyn","hook_event_name":"SessionStart","timestamp":...}`, prompt lines such as
`{"event":"prompt_start","prompt":"...","timestamp":...}`, and snapshot lines such as
`{"type":"code-inventory",...}`). The second is the list of parsed lines of the session's root
`claude` transcript; it is empty when there is none. The output is `{startTime, endTime}`, each an
ISO 8601 UTC string with milliseconds (`2026-09-26T19:14:02.000Z`) or `null`.

## Rules

1. **Activity lines.** A line counts only if both hold:
   - its `type` is not in `NON_ACTIVITY_LINE_TYPES` (`hook-status`, `system-context`,
     `skill-definitions`, `agent-definitions`, `mcp-config`, `harness-snapshot`,
     `harness-snapshot-ref`, `okf-snapshot`, `okf-snapshot-ref`, `okf-external-snapshot`,
     `code-inventory`, `otel-status`); any other `type`, or none, is fine;
   - its `timestamp` is a non-empty string that `Date.parse` accepts.
   Every other `artisyn` line is ignored by every rule below. An activity line of type `artisyn`
   whose `hook_event_name` is `SessionStart` or `SessionEnd` is also a **lifecycle line**.
2. **Prompt lines.** An activity line whose `event` is exactly `prompt_start` or the legacy
   `prompt` is a prompt line, whatever its `prompt` text (an empty prompt still counts).
3. **Start.** `startTime` = the smallest timestamp among the prompt lines. If there is no prompt
   line, `startTime` = the smallest timestamp among all activity lines, lifecycle lines included.
4. **Last answer.** An answer is a transcript line for which all of these hold:
   - its `type` is `assistant`, whatever its content (text, thinking, tool call);
   - its `isSidechain` is neither `true` nor the text `'true'`;
   - its `message.model` is not `<synthetic>`, or its `isApiErrorMessage` is `true` (an API error
     follows a real request);
   - its `timestamp` is valid as in rule 1.
   The last answer is the largest timestamp among them, or none.
5. **End.** `endTime` = the later of the last answer and the largest timestamp among the activity
   lines that are not lifecycle lines (prompt lines included). If there is neither, `endTime` = the
   largest timestamp among the lifecycle lines.
6. **Start not after the end.** If `startTime` is later than `endTime`, `startTime` = `endTime`.
7. "Smallest", "largest" and "later" compare the parsed instants, not the position in the file.
8. With no activity line at all, both are `null`, even if the transcript has answers.
9. **Output format.** Each value is written back from the parsed instant as
   `new Date(ms).toISOString()`: UTC, with milliseconds, whatever offset or precision the input
   had (`2026-09-26T12:14:02+02:00` becomes `2026-09-26T10:14:02.000Z`).

## Edge cases

- Idle lead-in before the first prompt (the `/clear` shape): TS-01.
- No prompt line, start falls back to the first activity line: TS-02.
- Legacy `prompt` event: TS-03. Empty prompt text: TS-04.
- First prompt line in file order has an invalid timestamp: TS-05; the only prompt line has an
  empty timestamp, so the fallback applies: TS-10.
- Prompt lines out of file order: TS-06. The largest activity line not last in the file: TS-41.
  No prompt line and the smallest activity line not first in the file: TS-12.
- A `code-inventory` snapshot older than the session: TS-07; newer than the session: TS-09.
  Each other non-activity type: TS-13 (`hook-status`), TS-14 (`system-context`), TS-15
  (`skill-definitions`), TS-16 (`agent-definitions`), TS-17 (`mcp-config`), TS-18
  (`harness-snapshot`), TS-19 (`harness-snapshot-ref`), TS-44 (`okf-snapshot`), TS-45
  (`okf-snapshot-ref`), TS-46 (`okf-external-snapshot`), TS-47 (`otel-status`).
- Reopened on a later day without a prompt: TS-31; with a new prompt: TS-43.
- `SessionEnd` hours after the last answer: TS-32; after the last `artisyn` activity: TS-11.
- An answer after the last prompt, no tool calls: TS-33.
- Lifecycle lines only: TS-02, and out of file order TS-34. With an answer between them: TS-36.
  With earlier answers only, the start is clamped: TS-35.
- A `<synthetic>` line: TS-37; one that reports an API error: TS-38. Sidechain lines: TS-39.
- Answers out of file order, with an offset, or with an invalid timestamp: TS-42.
- Answers, but no activity line in the `artisyn` log: TS-40.
- A numeric timestamp: epoch ms TS-20, a short number TS-23. A `null` or missing timestamp:
  TS-21.
- `prompt_stop` and a `UserPromptSubmit` hook line are not prompt lines: TS-24.
- The latest activity line is a prompt line: TS-25.
- An activity line of a `type` outside the set: TS-26.
- Input with an offset or without milliseconds, normalised on output: TS-22.
- Empty input: TS-08; non-empty input with no activity line left: TS-27.
- Null vs 0: a prompt start at the epoch (0 ms) after an earlier line, TS-28; a single line at
  0 ms as start and end, TS-29.
- A non-activity line that carries `event: "prompt_start"`: TS-30.

## Examples

`input.lines` are the upload's lines exactly as listed (the test only adds a `session_id` to
each); the optional `input.transcript` is the list of transcript lines, empty when absent;
`expected` is `{startTime, endTime}`. Times without a date are on 2026-09-26, UTC.

Rows (47): [`docs/algorithm-examples/session-time-span.json`](../../algorithm-examples/session-time-span.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Old rule, start = smallest activity timestamp -> TS-01 (17:08:59), TS-03, TS-04, TS-06.
- Start = the first prompt line in file order -> TS-06 (10:04:00); the last one -> TS-06
  (10:03:00); the largest -> TS-06 (10:04:00).
- Only `prompt_start` counts, not the legacy `prompt` -> TS-03 (10:00:00).
- Prompt line requires non-empty `prompt` text -> TS-04 (10:00:30 becomes 10:00:00).
- Prompt line chosen before the timestamp is validated, with a fallback when it is invalid ->
  TS-05 (10:00:00); fallback disabled once any prompt line is seen -> TS-10 (null start).
- No fallback without a prompt line -> TS-02, TS-07 (null start).
- End = the last prompt line -> TS-01 (19:14:02); end = the activity line last in the file ->
  TS-41 (10:03:00), and TS-09 (16:00:00) when unfiltered.
- Old rule, lifecycle lines count for the end -> TS-31 (09-28T09:00:00), TS-32 (15:00:00), TS-11
  (10:05:00); only one of the two event names is a lifecycle event -> TS-31 or TS-32.
- Lifecycle lines dropped altogether -> TS-02 (both null), TS-12 (start 10:02:00).
- The transcript is ignored -> TS-33 (10:00:00), TS-35 (09-28T09:00:00); the last answer wins even
  over later activity -> TS-43 (10:02:00); the lifecycle end wins over an answer -> TS-36 (12:00:00).
- Start not clamped -> TS-35 (09-28T09:00:00); start = end whenever there are only lifecycle lines
  -> TS-36 (10:05:00).
- Every `<synthetic>` line counts -> TS-37 (10:09:00); none does -> TS-38 (10:02:00).
- Sidechain lines count -> TS-39 (10:09:00); only the boolean is tested -> TS-39 (10:08:00).
- The answer last in the file -> TS-42 (10:03:00); numeric timestamps accepted -> TS-42 (11:00:00).
- Any transcript line counts as an answer -> TS-34 (10:09:00).
- No span only when there is no answer either -> TS-40 (10:02:00).
- Fallback start = the activity line first in the file -> TS-12 (10:02:00).
- Non-activity filter applied only to the start -> TS-09; dropped altogether -> TS-07, TS-09;
  one type missing from `NON_ACTIVITY_LINE_TYPES` -> the row for that type, TS-07 and
  TS-13..TS-19, TS-44..TS-47 (04:00:00).
- Timestamps read with `new Date(ts)` instead of string-only -> TS-20 (00:00:00 from the
  number), TS-21 (1970-01-01 from `null`); the string check dropped (`Date.parse(ts)` on any
  value) -> TS-23 (2026-01-01 from the number 2026).
- Prompt line = any `event` containing `prompt`, or a `UserPromptSubmit` hook line -> TS-24
  (10:00:40 or 10:00:20).
- End skips prompt lines -> TS-25 (10:05:00).
- An allow-list (`artisyn` and type-less lines only) instead of the deny-list -> TS-26
  (10:00:00).
- Fallback to all lines when no activity line is left -> TS-27 (04:00:00).
- Raw input string returned instead of `toISOString()` -> TS-22.
- Empty input returns an empty string or an epoch date instead of null -> TS-08.
- A parsed 0 ms treated as "no value": `minPromptTs || minTs` -> TS-28 (1969-12-31T23:59:59);
  `startTs ? ... : null` -> TS-28, TS-29 (null start); `maxTs ? ... : null` -> TS-29 (null end).
- Prompt lines detected before the non-activity filter -> TS-30 (04:00:00).

## Where the result is visible

- API: `startTime` / `endTime` of each session in `GET …/sessions` (repository sessions list).
- Sessions list: the time of a row, the day it is grouped under, and the order of the rows.
- Session pane, Info tab → Timeline → Duration (end − start), as read in `S-INGEST-02`.
- Date-range filters and the repository analytics charts (`client/src/viewer/pages/repository/analytics/*`,
  which place each session by `startTime`) and reports (`topSessions[].startTime`): a session
  falls on the day of its first prompt.
