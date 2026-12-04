---
type: "Task"
title: "Session Interruptions: Interrupt Hook Event, Count, Report and Smell"
description: "Register Claude Code 2.1.335's new Interrupt hook event (who stopped the turn), count interruptions per session, show the count on the session Summary, add an interruptions report per session / user / repository, and a \"too many interrupts\" smell when sessions average more than 2 interruptions"
---

# 2026-12-03: Session Interruptions: Interrupt Hook Event, Count, Report and Smell

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** hook | server | client
**Owner:** denis.tsyplakov
**Created:** 2026-12-03
**Tracker:** GH-191 https://github.com/DataArt/artisyn-log-hub/issues/191

## Description

Raw idea (user, 2026-12-03, after the morning check):

> make a task for interrupt, and show the number of interruptions in the summary, a report on the
> number of interruptions, and a smell: if there are many of them, say more than 2 on average per
> session, that is a sign that something is wrong and needs fixing.

Context from the 2026-12-03 morning check (Claude Code 2.1.334 → 2.1.335):

- Claude Code 2.1.335 added a new **`Interrupt` hook event**: it fires when a turn is interrupted
  and says who stopped it (a person, another session or the system).
- The Log Hub hook registers only `Stop`, `StopFailure` and `SessionEnd` for upload
  (`hook/INSTALL_HOOK.md:421-456`); `send-logs-hook.js:1281` exits on anything that is not `Stop`
  or `SessionEnd`. An interrupted turn is therefore uploaded only later — by the next
  `UserPromptSubmit` scoped upload or by `SessionEnd`.
- The KB already describes a "`Stop`/`Interrupt` path" that the code does not have:
  `docs/knowledgebase/otel-receiver.md:676`, `docs/knowledgebase/data-retention.md:191`,
  `docs/knowledgebase/hook-installation.md:343`.
- Caveat: the public hooks doc (`https://code.claude.com/docs/en/hooks`) does not list `Interrupt`
  yet (34 events), so its input field names are unconfirmed.

Why count interruptions: a user interrupting the agent often (Esc / Ctrl+C / a new prompt mid-turn)
means the agent went the wrong way — unclear instructions, missing context or KB, a bad
permission setup, a looping tool. A high average per session is a process smell worth fixing.

### What already exists (do not rebuild)

- Transcript-side interruption traces: the `[Request interrupted by user …]` user-message
  marker and the `interruptedMessageId` field (`docs/knowledgebase/log-schema/user-message-types.md`,
  `claude-log-message-types.md`); per-tool `toolUseResult.interrupted` (extracted in
  `server/src/logs/claude-extractor.ts:1294`, classified as `unresolved` by the Tool-Call Outcome
  algorithm `docs/knowledgebase/algorithms/tool-call-outcome.md`).
- Session Summary tab "Detected issues" — client detector registry
  `client/src/viewer/pages/repository/session-log/summary/detectors/registry.ts`, thresholds in
  `detectors/thresholds.ts`. A new smell is a new detector there.
- Repository reports (`client/src/viewer/pages/repository/reports/`, e.g. `usage-report-rows.ts`).
- Post-interrupt `PostToolUse` behaviour (CC 2.1.319) — `docs/knowledgebase/hook-system-overview.md`.

### Related tasks

- `2026-11-02-session-antipatterns` (GH-81) — the antipattern catalog on the Summary tab; the
  interruptions smell must use the same detector registry and could later join that catalog.
- `2026-11-12-harness-signals-followups` FR-6 — mid-turn interrupt markers inside the Logs turn;
  shares the definition of "one interruption".

## Functional Requirements

**Hook (backward compatible, MINOR hook version bump)**

- FR-1: Register the `Interrupt` event in the plugin `hooks.json` / installer wiring, pointing to
  `lifecycle-hook.js` (record an interrupt marker with who stopped the turn and the timestamp in the
  existing lifecycle log) and to `send-logs-hook.js` (upload the session's files on interrupt, the
  same way as `Stop`).
- FR-2: `send-logs-hook.js` accepts `Interrupt` alongside `Stop` / `SessionEnd`.
- FR-3: An older Claude Code that does not know `Interrupt` keeps working with the new hook
  (unknown event key ignored); an older hook keeps working with the new server (no new required
  field).
- FR-4: Fix the KB wording about the "`Stop`/`Interrupt` path" in `otel-receiver.md`,
  `data-retention.md` and `hook-installation.md` so it matches the code after FR-1/FR-2.

**Counting**

- FR-5: Define one "interruption" and count it per session (root + sub-agents per the session
  metric scope rules, `docs/knowledgebase/session-metrics-scope.md`) from: the transcript
  `[Request interrupted by user …]` markers / `interruptedMessageId`, and — when present — the hook
  `Interrupt` marker (which also gives the source: person / another session / system). One user
  action must be counted once even when several sources record it.
- FR-6: Sessions from older hooks / older Claude Code (no `Interrupt` marker) still get a count from
  the transcript alone.

**Summary**

- FR-7: The session Summary tab shows the number of interruptions (with the source split when known)
  and each one links to its turn in Logs.

**Report**

- FR-8: A report of interruptions: per session, per user and per repository — count, average per
  session, and sessions with the most interruptions, for the selected period.

**Smell**

- FR-9: A "too many interruptions" smell: when the average number of interruptions per session is
  above 2 (threshold in `detectors/thresholds.ts`), show a warning that says it is a sign something
  is wrong and names what to check (instructions / KB / permissions / looping tools). Per session on
  the Summary "Detected issues" list (session above the threshold), and per user / repository in the
  report (average above the threshold).
- FR-10: Following "Show, don't limit": the smell only warns, never hides or caps data.

## Acceptance Criteria

- [ ] AC-1 (FR-1, FR-2): with Claude Code ≥ 2.1.335, interrupting a turn writes an interrupt marker
      with its source to the lifecycle log and triggers the session upload without waiting for the
      next prompt or `SessionEnd`.
- [ ] AC-2 (FR-3): a Claude Code older than 2.1.335 runs with the new hook without errors; a hook
      older than this change uploads to the new server unchanged.
- [ ] AC-3 (FR-4): the three KB articles describe the actual interrupt upload path.
- [ ] AC-4 (FR-5, FR-6): a session with N user interruptions shows N, whether or not the hook
      `Interrupt` marker is present; one interruption recorded by both sources counts once.
- [ ] AC-5 (FR-7): the Summary shows the count and every interruption links to its turn.
- [ ] AC-6 (FR-8): the report lists interruptions per session, user and repository with the
      average per session for the chosen period.
- [ ] AC-7 (FR-9, FR-10): a session / user / repository with more than 2 interruptions per session
      on average shows the smell with its fix hint; at 2 or fewer it does not; no data is hidden.

## Open Questions

- What are the exact input fields of the `Interrupt` hook event (source of the stop)? Not documented
  yet — confirm from a live 2.1.335 payload before implementing FR-1.
- Is the smell threshold "> 2 per session" applied to one session's count on the Summary, or only to
  the average over a period (report)? Draft above does both.
- Should a sub-agent interruption count toward the root session, or be shown separately?
- Where does the report live: a new repository report, a column in an existing usage report, or the
  team analytics (`2026-11-10-team-analytics-reports`)?

## Notes

<!-- Append timestamped notes here as work progresses -->
