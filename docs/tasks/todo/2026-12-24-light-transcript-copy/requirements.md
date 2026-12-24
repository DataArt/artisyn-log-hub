---
type: "Task"
title: "Open Large Sessions From a Light Copy of the Transcript"
description: "The server stores a light copy of the log lines (long texts cut, computed figures kept) beside each log block; session views open from it and fetch full text on demand, so a 500 MB session opens in seconds."
---

# 2026-12-24: Open Large Sessions From a Light Copy of the Transcript

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** client | server
**Owner:** denis.tsyplakov
**Created:** 2026-12-24
**Tracker:** GH-283 https://github.com/DataArt/artisyn-log-hub/issues/283

## Description

A click on a session must open it fast even when its logs total 500 MB, with everything the views show
today still there. Now any tab downloads and parses the whole root log, and some tabs download the logs of
all sub-agents too. That was fine when a log was about 5 MB.

The chosen design: next to every log block the server keeps a **light copy** of its lines. Every line and
every prompt stays; long texts of answers, tool inputs and tool results are cut, and the figures the views
compute from those texts are stored as separate fields. The client opens a session from the light copy and
fetches the full text when the user opens an item.

It follows `2026-12-24-logs-tab-digest-research` (GH-282). The alternative, data computed on the server
separately for each view, was rejected as the base: it rewrites much of the client and needs all stored
sessions computed again whenever a view changes. The light copy is used for sessions of every size: one path.

### What is known

From the [PoC](../../../pocs/2026-12-24-0243-logs-tab-load-time/README.md), one synthetic 500 MB transcript,
server on the same machine:

| Logs tab | Time | JS heap | Log data |
|---|---|---|---|
| Before | about 35 s | about 620 MB | 152 MB gzip |
| Linear parser | about 7 s | about 640 MB | 152 MB gzip |
| Linear parser and light copy | about 2 s | about 170 MB | 7.3 MB as gzip |

- The linear parser is already done (branch of `2026-12-23-large-transcript-ingest`); this task is the last row.
- 152 MB takes at least 12 s at 100 Mbit/s, so the parser alone does not solve slower networks.
- **The PoC's size and time are too optimistic for real logs.** Its rules cut only message content and
  `toolUseResult`, and the synthetic log has no attachments. In real transcripts attachments (prompt
  snapshots, instructions, skill and tool listings) are a large part of the text, so with the PoC's rules
  the copy stays large. It becomes small only when every long string is cut and
  attachments are reduced to computed fields.
- Sub-agent logs often hold more text than the root log, so the tabs that load all parts gain the most.
- `server/src/logs/light-line.ts` already makes a similar reduced line for the server's own extractors.

## Functional Requirements

- FR-1: The server makes the light copy of a block when it stores the block, for every part of a session:
  main log, `artisyn`, sub-agents and workflow agents.
- FR-2: A light line keeps the line itself, its ids, links, timestamps, usage and full prompt text. Cut text is
  marked as cut, with its original size.
- FR-3: The cutting rules cover every line type and field, not only message content. An attachment keeps its
  type and the fields the views compute from it; its texts (prompt snapshots, instructions, skill and tool
  listings) are not copied. Fields no view reads are left out.
- FR-4: Every figure a view computes from a cut text (result sizes, lines changed, image data, commands and
  others found by an inventory of the views) is a field of the light line and equals the figure from the full
  log.
- FR-5: The parts API serves light copies, and the manifest says which blocks have one.
- FR-6: All session tabs and the header open from the light copy, without loading full blocks.
- FR-7: When the user opens a prompt, answer, tool call or result whose text is cut, the client loads the full
  text through the block that holds it. Loading and failure are visible, with a retry.
- FR-8: Views that show or need the full text (Raw logs, export, full command text in the Shell tab) get it:
  Raw logs loads only the blocks being viewed; export still uses the full log.
- FR-9: When a live session grows, only the light copies of changed blocks are computed and loaded again.
- FR-10: Sessions stored before the upgrade get light copies from a background job. Until then they open from the
  full log as today. The job shows its progress in **Admin → System** and continues after a restart.
- FR-11: The generator `scripts/load-test/transcript-gen.js` gets a mix close to real transcripts:
  attachments of the large types, many short tool calls, thinking blocks and sub-agent logs.
- FR-12: The light copy has a format version, so a later change of the format recomputes copies in the background.

## Non-Functional Requirements

- Compatibility: an old client and the released VS Code extension keep working with the new server, and the new
  client with an old server (it falls back to the full log).
- Access: a light copy exposes no more than the full part does to the same viewer, including the stripped
  `artisyn` part for a viewer who is not the owner.
- Ingest and the background job stay within the memory limits of the 1 GB RAM install.
- "Show, don't limit": cut text is always recognisable as cut and the full text stays reachable.
- One computation per figure: client and server do not keep two versions of the same formula
  (`docs/knowledgebase/repo-local-packages.md`).
- Works offline.

## Acceptance Criteria

- [ ] AC-1 (FR-1, FR-5, FR-6, FR-11): On the stand of `scripts/load-test/large-transcript.js`, with the
  realistic mix, a session whose logs total 500 MB, sub-agents included, opens
  completely on the Logs tab in at most 3 s and on the Summary tab in at most 2 s, median of 3 runs, and no
  full block is requested.
- [ ] AC-2 (FR-3): On the realistic mix the light copy is at most 25% of the log, and at most 15% when both are
  compressed.
- [ ] AC-3 (FR-4): For logs with edits, writes, images, failed calls, sub-agents, workflows and compactions, all
  figures shown from the light copy equal those from the full log. An automated check compares them.
- [ ] AC-4 (FR-2, FR-7): Opening a cut item shows its full text, and only the block that holds it is requested. A
  failed request shows an error with a retry.
- [ ] AC-5 (FR-8): Raw logs shows full lines, and an exported session is identical to one exported before the
  change.
- [ ] AC-6 (FR-9): After an append to a live session, only light copies of changed blocks are requested.
- [ ] AC-7 (FR-10): After an upgrade with stored sessions, each one opens at any moment of the background job, and
  the job completes after a restart in the middle.
- [ ] AC-8 (FR-12): Raising the format version recomputes existing copies without an error in the UI.
- [ ] AC-9: An old client on the new server and the new client on an old server open a session with the same
  figures.
- [ ] AC-10: A viewer who is not the owner gets no text or field from a light copy that the full part hides.
- [ ] AC-11: Ingest of a 500 MB transcript passes in the memory-limited setup of the load tool (app 448 MB,
  database 512 MB); the added ingest time and database size are recorded in the task notes.

## Notes

- Tests follow the test policy: rows for the cutting rules and figures (a new algorithm doc), contract rows for
  the changed routes, steps in existing scenarios.
