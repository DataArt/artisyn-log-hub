---
type: "Task"
title: "Tolerate a Double SessionStart (Claude Code 2.1.334)"
description: "Claude Code 2.1.334 can fire a plugin's SessionStart hook twice; make sure a second SessionStart for the same session is harmless in the hook and the server, or skip it with a per-session marker (hook PATCH bump, backward compatible)"
---

# 2026-12-03: Tolerate a Double SessionStart (Claude Code 2.1.334)

**Status:** todo
**Priority:** medium
**Type:** bug
**Module(s):** hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-03
**Tracker:** GH-189 https://github.com/DataArt/artisyn-log-hub/issues/189

## Description

Claude Code 2.1.334: a plugin's SessionStart hook is no longer skipped when the plugin loads late, and the changelog says it "can now hear it twice". Log Hub's hook ships as plugin log-hub-hooks (hook/.claude/telemetry_tool/lifecycle-hook.js:187-284). A second SessionStart for the same session_id would write a second SessionStart event, rerun git subprocesses, rerun setupToolWrap, re-announce the OTEL receiver (already tolerant via EADDRINUSE) and may show the same systemMessage warning twice. Verify the server + session view tolerate two SessionStart events per session_id and that tool-wrap setup is idempotent; otherwise skip a second SessionStart via a per-session marker file. Hook PATCH bump, backward compatible, no server/schema change. Test as a step in an existing hook scenario. Size S. Source: morning check 2026-12-02.

## Functional Requirements

- FR-1: Check what a second `SessionStart` with the same `session_id` does today: in the hook (telemetry event, git context, `setupToolWrap`, OTEL announce, `systemMessage`) and on the server (ingest, session view, any per-session start-derived values).
- FR-2: If anything in FR-1 is not harmless, the hook handles only the first `SessionStart` of a `session_id` in full; a repeat is skipped (for example via a per-session marker file) and leaves the session exactly as after the first one.
- FR-3: The user never sees the same `systemMessage` warning twice because of a repeated `SessionStart`.
- FR-4: No server or schema change; hooks older than this fix and servers older than it keep working (backward compatible). Hook version gets a PATCH bump.

## Acceptance Criteria

- [ ] AC-1 (FR-1): the findings of the check are written to this task's Notes.
- [ ] AC-2 (FR-2): two `SessionStart` calls with the same `session_id` produce one session on the server with the same data as a single call, and tool-wrap setup is not duplicated.
- [ ] AC-3 (FR-3): with a condition that produces a `systemMessage` warning, the second `SessionStart` of the same session prints no duplicate warning.
- [ ] AC-4 (FR-4): covered by a step in an existing hook scenario under `tests/scenarios/hook/`; hook version bumped (PATCH).

## Notes

<!-- Append timestamped notes here as work progresses -->
