---
type: "Task"
title: "Reopening an Old Session Moves Its End Time to Today"
description: "SessionStart (resume) and SessionEnd count as activity, so reopening or closing an old session moves its end time and the sessions list shows it under the wrong day; the end time must be the last real activity"
---

# 2027-01-01: Reopening an Old Session Moves Its End Time to Today

**Status:** done
**Archived:** 2027-01-01
**Priority:** medium
**Type:** bug
**Module(s):** server, client
**Owner:** denis.tsyplakov
**Created:** 2027-01-01
**Tracker:** GH-302 https://github.com/DataArt/artisyn-log-hub/issues/302

## Description

When an old session is only reopened, without a new prompt, the sessions list shows it under today
with today's time, as if it had been run today. One way to get there is an editor that restores its
Claude Code tabs at startup.

Cause: on a resume Claude Code fires `SessionStart` (`source=resume`), and the hook appends that
event to the session's `artisyn` telemetry. The server takes `logs.end_time` as the largest timestamp
of any activity line (`extractTimestampRange` / `timestampRangeExtractor` in
`server/src/logs/artisyn-extractor.ts`, rule 4 of
`docs/knowledgebase/algorithms/session-time-span.md`), and `SessionStart` counts as activity. The list
sorts and groups by that end time. `SessionEnd` has the same effect: a tab closed hours after the last
answer moves the end time to the moment of closing.

Impact: a wrong day, time and order in the sessions list; an inflated Duration on the Info tab; wrong
results wherever `logs.end_time` is read as the last activity. Costs are not affected, nor are views
that place a session by its start time.

The hook has no event for the end of an answer: it writes prompts, tool calls and lifecycle events
only. Today `SessionEnd` is often the only line later than the last answer. Just ignoring both
lifecycle events would therefore cut the last answer off, and a session without tool calls would end
at its last prompt. The Claude transcript of the session has the timestamps of the answers.

## Functional Requirements

- FR-1: `SessionStart` and `SessionEnd` do not move a session's end time when the session has any
  other activity.
- FR-2: The end time is not earlier than the last answer of the main thread, including in a session
  without tool calls. An answer is a main-thread `assistant` line of the `claude` transcript with a
  valid timestamp, whatever its content (text, thinking, tool call). An API error line
  (`isApiErrorMessage`) counts; any other line with the model `<synthetic>` does not.
- FR-3: A session with no activity other than `SessionStart` / `SessionEnd` keeps today's behaviour:
  its end time is the largest timestamp of those lines. Answers in the `claude` transcript are
  activity, so this applies only when the session has none of them either.
- FR-4: The start time rule does not change, with one exception: a start time later than the end time
  is set to the end time. This happens when the `artisyn` log has only lifecycle lines of a later
  reopening and the transcript has earlier answers.
- FR-5: A session that is reopened and then gets a new prompt moves to the time of the new activity.
- FR-6: The result does not depend on the order in which the `artisyn` and `claude` logs of a session
  arrive.
- FR-7: Already stored sessions get the corrected end time through the existing
  `recompute-all-sessions`.
- FR-8: The fix needs no hook change, so it works for every installed hook version.
- FR-9: FR-2 also holds for a session stored before the upgrade when only its `artisyn` log arrives
  again, without a recompute. If the last answer's time is not saved for that session, the server takes
  it from the stored transcript of that one session; there is no pass over all sessions at startup or
  in a migration.
- FR-10: An open session page still shows new log data without a manual Refresh when an upload of the
  session's `artisyn` log does not change the end time.

## Acceptance Criteria

- [ ] AC-1 (FR-1): a session with its last activity on day 1 and a `SessionStart` on day 3 has its end
  time on day 1, and the sessions list shows it under day 1.
- [ ] AC-2 (FR-1): a `SessionEnd` hours after the last answer does not change the end time or the
  Duration.
- [ ] AC-3 (FR-2): a session with one prompt, no tool calls and an answer some minutes later ends at
  the answer, not at the prompt.
- [ ] AC-4 (FR-3): a session with only `SessionStart` and `SessionEnd` ends at the later of the two.
- [ ] AC-5 (FR-4): the expected `startTime` of every existing row in
  `docs/algorithm-examples/session-time-span.json` is unchanged.
- [ ] AC-6 (FR-5): after a resume and a new prompt on day 3, the session is shown under day 3.
- [ ] AC-7 (FR-6): both upload orders give the same end time.
- [ ] AC-8 (FR-7): `recompute-all-sessions` corrects a session stored with the old end time.
- [ ] AC-9: `session-time-span.md` and its rows file describe the new rule, and the list behaviour is
  a step in an existing ingest scenario (`S-INGEST-02` is the candidate).
- [ ] AC-10 (FR-3, FR-4): a session whose `artisyn` log has only a `SessionStart` on day 3 and whose
  transcript has its last answer on day 1 starts and ends at that answer; its Duration is not negative.
- [ ] AC-11 (FR-9): a session stored by the previous version and not recomputed gets an `artisyn`
  upload whose only new line is a `SessionStart` on day 3; it ends at its last answer on day 1.
- [ ] AC-12 (FR-2): a `<synthetic>` line that is not an API error does not move the end time; an API
  error line does.
- [ ] AC-13 (FR-10): with the session open, an `artisyn` upload that does not change the end time
  appears on the page after the next poll.

## Steps to Reproduce

1. With the hook installed, run a Claude Code session with one prompt and close it.
2. On a later day, reopen that session and send no prompt.
3. Start another session in the same repository and let it finish a turn, so the telemetry is uploaded.
4. Open the sessions list of the repository.

**Expected:** the old session stays under the day of its last activity.
**Actual:** the old session is shown under today, with the time it was reopened.

## Common sense considerations

- A session run before the hook was installed and reopened later stays under the day of its last answer.
- The last answer's time of a session stored before the upgrade is read from its stored transcript once
  and then saved.
- Assistant lines with only thinking or a tool call count as answers.
- An API error line counts as an answer, because it follows a real request.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

**2027-01-01:** To settle in the plan: where the last answer's time comes from (FR-2). The `claude` log
is a separate upload, and `end_time` is filled from `artisyn` logs only, so the value has to be combined
at ingest or at read time. `recompute-all-sessions` already re-reads both logs. Related:
`2026-12-03-sessionstart-double-fire` (a repeated `SessionStart` of a new session, hook side).
