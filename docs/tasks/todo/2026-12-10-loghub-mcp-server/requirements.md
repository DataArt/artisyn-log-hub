---
type: "Task"
title: "Log Hub MCP Server"
description: "Expose Log Hub's collected session data through an MCP server so an agent (e.g. Claude Code) can query sessions, timings and token usage directly instead of a person reading the UI or exporting logs."
---

# 2026-12-10: Log Hub MCP Server

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):**
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-233 https://github.com/DataArt/artisyn-log-hub/issues/233

## Description

Raw idea from a user (verbatim, Russian):

> а не думал в сторону МСП для логхаба?

(English: "have you considered an MCP for Log Hub?")

It came together with a request to compare sessions (scratched separately as
`2026-12-10-session-run-comparison`): the user re-runs the same task many times on a stand with a
restart and an isolated context, and today analyses custom logs by hand to report how time and
token usage change between runs and where the workflow is unstable. An MCP server would let an
agent pull that data from Log Hub itself and do the analysis.

The idea gives no further detail: which data, which tools, how the agent authenticates and where
the MCP server runs are all open.

## Functional Requirements

- FR-1: Log Hub provides an MCP server that an MCP client (Claude Code or another agent) can
  connect to.
- FR-2: Through it, the agent can read the session data Log Hub already collects — at least the
  list of sessions and, per session, its timing and token usage.
- FR-3: The agent sees only the data the connecting user may see in the Log Hub UI (the same
  visibility rules as the app).

## Acceptance Criteria

- [ ] AC-1 (FR-1): an MCP client can be configured to connect to Log Hub's MCP server and lists its
  tools.
- [ ] AC-2 (FR-2): from an agent session, a tool call returns a list of sessions, and another returns
  the timing and token usage of a chosen session, matching what the Log Hub UI shows for it.
- [ ] AC-3 (FR-3): a user who cannot see a repository's sessions in the UI cannot get them through the
  MCP server either.

## Open Questions

- Which tools / data should the MCP server expose first (sessions list, session details, tool calls,
  costs, comparison of runs from `2026-12-10-session-run-comparison`, analytics)?
- Read-only, or may the agent also change anything (tags, labels, notes)?
- Transport and location: an HTTP endpoint on the Log Hub server, or a local stdio package shipped
  with the hook / installer?
- How does the agent authenticate under each auth mode, and with which identity?
- Backward compatibility: an older hook/installer must keep working unchanged; does the MCP config
  get installed automatically or opt-in?

## Notes

<!-- Append timestamped notes here as work progresses -->
