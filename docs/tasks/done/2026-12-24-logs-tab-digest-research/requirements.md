---
type: "Task"
title: "Research: Show Large Sessions Without Loading the Whole Transcript"
description: "Find where the 72-76 s of opening a 600 MB log go, and study a UI that loads digests of the prompts and fetches full text only on demand. Research only, no product change."
---

# 2026-12-24: Research: Show Large Sessions Without Loading the Whole Transcript

**Status:** done
**Archived:** 2026-12-24
**Priority:** medium
**Type:** feature
**Module(s):** client | server
**Owner:** denis.tsyplakov
**Created:** 2026-12-24
**Tracker:** GH-282 https://github.com/DataArt/artisyn-log-hub/issues/282

## Description

**This is a research task: investigate and recommend, do not implement.**

Since `2026-12-23-large-transcript-ingest` a transcript of any size can be stored and opened, but the
browser still downloads and parses all of it. A 600 MB log takes 72-76 s to load completely. That is
acceptable for almost a gigabyte, yet it grows faster than the size, and most of the text is never
looked at. The direction to study: the UI loads only digests (what a collapsed prompt, a chart or a
summary needs) and fetches the full text of a prompt or tool call when the user opens it.

The research has two parts: explain today's time, then compare designs for loading digests.

### What is known

Loading time of the Logs tab, from the load tool (`scripts/load-test/large-transcript.js`), two runs:

| Transcript | Lines / prompts | Complete after |
|---|---|---|
| 50 MB | 3,977 / 60 | 2 s, 2 s |
| 350 MB | 31,082 / 453 | 14 s, 26 s |
| 600 MB | 53,640 / 794 | 76 s, 72 s |

First prompts appear early (progressive display); the figures are for the complete log.

The parser alone (`parseSessionLogs`, Node, same synthetic generator, one run each):

| Transcript | Lines / prompts | `JSON.parse` of the lines | `parseSessionLogs` |
|---|---|---|---|
| 50 MB | 3,924 / 60 | 47 ms | 83 ms |
| 100 MB | 8,551 / 130 | 97 ms | 223 ms |
| 200 MB | 17,788 / 262 | 222 ms | 790 ms |

- **The parser is quadratic.** For every prompt it walks all lines of the log again, several times
  (loops over `events` inside the loop over `qualifyingEvents` in
  `client/src/viewer/pages/repository/session-log/log-parser.ts`). Twice the size costs 3.5 times the
  time. Extrapolated, one parse of the 600 MB log is about 7 s.
- **The log is parsed more than once.** `useRepositoryData.ts` and `SessionLogView.tsx` each parse the
  complete log, and the Logs tab also parses the partial log each time the loaded part has doubled.
- **This does not explain all of it.** By the same estimate the parses add up to roughly 15-20 s of the
  72-76 s. The rest has not been measured.

### Not measured yet, candidates

- Rendering: no virtualised list was found in the client, so all prompts are in the DOM.
- Garbage collection with several GB of live heap in the tab.
- Transfer, decompression and `JSON.parse` of 142 blocks, three at a time. Reading the blocks without a
  browser took 8-9 s in the same runs.
- The load tool itself, which polls the page every 100 ms and ran next to other work on the machine.

## Functional Requirements

- FR-1: Break down the loading time of a 50, 350 and 600 MB log in a real browser by phase: transfer,
  JSON parsing, `parseSessionLogs` (each call), rendering, garbage collection, waiting. For each size
  also record the tab's peak and settled JS heap, the DOM node count and the time to the first visible
  prompts. Measure one more session with many sub-agent logs, opening a tab that loads all parts.
- FR-2: Name what grows faster than the size, and estimate the gain of cheap fixes that keep the
  current design: one pass over the lines instead of one per prompt, one parse instead of two, parsing
  in a web worker, a virtualised list.
- FR-3: List what each session tab, the header, export and the VS Code panel take from the log, and
  split it into: already stored on the server, computable at ingest, needed only when the user opens
  something. "The log" means all parts of a session: main, `artisyn`, sub-agent and workflow-agent
  transcripts; say which parts each view needs.
- FR-4: Compare at least two designs for digests, for example a digest per prompt computed at ingest
  and stored next to the blocks, or one built on request from the blocks. For each design give:
  - content, including the digest of a sub-agent part and of lines that belong to no prompt;
  - size relative to the transcript;
  - expected tab memory and time to the first useful view at 600 MB;
  - cost at ingest and in the database;
  - server CPU time and peak memory for ingest, for the first and repeated opening, for two viewers at
    once and for a growing live session; what is cached, where, its size limit and when it is removed;
  - how already stored sessions get it: compare a backfill of all sessions, a digest built at the first
    opening, and digests for new uploads only;
  - the work after an upgrade (time, CPU, memory, extra disk) on a host with 1 GB RAM and on a large
    install, the cost of a later digest format change, and whether a backfill can share the pass of the
    job that moves stored bodies to blocks;
  - how a live session updates it;
  - access: how a viewer who is not the owner gets a digest and on-demand text that expose no more than
    the stripped `artisyn` part does today, and how their revision differs from the owner's;
  - compatibility with old servers, old clients and the released VS Code extension.
- FR-5: Describe how the full text is fetched on demand: by prompt or by tool call, from the existing
  `block` parameter or a new one, how the item is located in the blocks (including a tool result in a
  later block than its call), and what the user sees while it loads or when it fails.
- FR-6: Say what happens to functions that need the full text (raw view, secret markers, export, the
  browser's Ctrl+F) and to views that would now show a digest.
- FR-7: Recommend one way forward, with the order of steps, and draft the follow-up tasks.
- FR-8: Put all results into `research.md` in this task folder, with links to the prototypes. Follow-up
  tasks are drafted as its sections (title, goal, scope, dependencies, order); no task folders or GitHub
  issues are created until the owner approves the recommendation.

## Non-Functional Requirements

- No product code changes. Prototypes go to `docs/pocs/` by the `poc` skill's rules.
- Any proposal keeps old servers, old clients and the released VS Code extension working, and works
  offline.
- "Show, don't limit": a digest is marked as such and the full text stays reachable; nothing is dropped
  silently.
- Client and server must not compute the same figure in two hand-kept ways (see
  `docs/knowledgebase/repo-local-packages.md`).
- Only synthetic transcripts in tracked files.

## Acceptance Criteria

- [ ] AC-1 (FR-1): `research.md` has a table per size with the median and spread of at least 3 runs on an
  otherwise idle machine, without the load tool's 100 ms polling, from opening the Logs tab to the
  complete log. Main-thread time is split into phases that do not overlap and add up to the total of
  the same run within 10%; network and decompression time that overlaps them is listed separately. The
  table also gives peak and settled heap, DOM nodes and time to the first prompts.
- [ ] AC-2 (FR-2): Every cause of the faster-than-linear growth is named with its share at 600 MB, and
  each cheap fix has an estimated gain.
- [ ] AC-3 (FR-3): A table covers every session tab, the header, export and the VS Code panel, with the
  log parts each one needs.
- [ ] AC-4 (FR-4): At least two designs are compared by every criterion listed in FR-4. Digest sizes are
  measured, not guessed, on synthetic transcripts with several mixes (many short prompts, few large tool
  results, many edits, many sub-agents, images and thinking blocks). A design that needs a heavy
  migration is marked for the owner to confirm.
- [ ] AC-5 (FR-6): Every function that needs the full text has a described behaviour.
- [ ] AC-6 (FR-7, FR-8): `research.md` ends with one recommendation and draft follow-up tasks; no product
  code has changed.
- [ ] AC-7 (FR-5): The on-demand fetch is described with its unit, request and parameters, how an item is
  located in the blocks, the measured or estimated time to open one item at 600 MB, and its loading and
  error states.

## Common sense considerations

- Tab memory, DOM nodes and time to the first prompts are measured whatever the goal turns out to be: all
  candidate goals need a baseline.
- All parts of a session are in scope, because charts, Shell, usage and the session map load them all.
- The generator is extended or run with several mixes, because its present output has no sub-agent logs,
  images or thinking blocks.
- The client has no search of its own inside a log, so only the effect on the browser's Ctrl+F is
  studied; a server-side search in the log is out of scope and may be named as a follow-up.
- Digests and on-demand text follow the access rules the log parts have today.
- The upgrade cost of every design is estimated, because existing installs must keep working.
- Follow-up tasks stay drafts until the owner approves the recommendation.

## Open Questions

- What should be the goal: a time to the complete view, a time to the first useful view, or a memory
  limit for the tab?
- From what size does the digest view apply: always, or only above a threshold? Two code paths cost
  more to maintain, one path changes small sessions too.
- May digest sizes also be measured on the owner's own local transcripts, kept in gitignored `tmp/`? If
  so, may the task folder contain rounded digest-to-transcript ratios from them, or only a statement
  whether they confirm the synthetic figures?
- Must the server CPU and memory figures of FR-4 be measured with a prototype of each design on the 600 MB
  synthetic log in the memory-limited setup of `scripts/load-test/large-transcript.js check` (app
  448 MB, database 512 MB), or is an estimate enough?

## Notes

- 2026-12-24: The parser figures come from a throwaway script that bundles `log-parser.ts` and feeds it
  `scripts/load-test/transcript-gen.js`. It ran while other checks were running, so treat them as
  approximate.
- First measurements: [PoC](../../../pocs/2026-12-24-0243-logs-tab-load-time/README.md). At 500 MB the
  quadratic parser takes most of the time; without it the Logs tab opens in about 7 s instead of 35 s, and
  with cut log lines from the server in about 2 s (local network).
- 2026-12-24, owner's decision after the PoC: the linear parser goes into the product at once (done on the
  branch of `2026-12-23-large-transcript-ingest`), and the light copy of the transcript is implemented as
  `2026-12-24-light-transcript-copy`.
- 2026-12-24: Closed by the owner. The PoC and the decision above replace `research.md`; the acceptance criteria
  were not worked through. Open points moved to `2026-12-24-light-transcript-copy`.
- Measurements of the load tool: `docs/tasks/done/2026-12-23-large-transcript-ingest/notes.md`.
