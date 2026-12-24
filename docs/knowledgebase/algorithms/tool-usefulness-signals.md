---
type: "Algorithm"
title: "Tool usefulness signals: did a tool call help the agent?"
description: "Call counts and error rates say how often a tool is used, not whether it helped. The Tools/MCP tab marks each call with up to three heuristic signals read from what the same agent did right after it: the output was empty, the agent repeated the same call, or it opened a file the output pointed to."
tags: [algorithm]
generated: { by: "claude-code", at: "2026-12-23T23:30:00+04:00" }
reviewed: no
reviewer: none
---

# Tool usefulness signals: did a tool call help the agent?

## Purpose

Call counts and error rates say how often a tool is used, not whether it helped. The Tools/MCP
tab marks each call with up to three heuristic signals read from what the same agent did right
after it: the output was empty, the agent repeated the same call, or it opened a file the output
pointed to. Summed per tool and operation they show
which tools agents keep retrying or abandoning. The UI labels them as heuristics.

## Code

- Implementation: `server/src/logs/tool-monitoring/tool-call-signals.ts` (`computeSignals`,
  `outputFacts`, `isEmptyOutput`); constant `SIGNAL_LOOKAHEAD` = 3 in `tool-usage.constants.ts`.
- Caller: `server/src/logs/tool-monitoring/tool-usage-builder.ts` (`buildTreeToolUsage`), which
  builds one ordered `tool_use` list **per tree node** — the root session or one sub-agent, i.e.
  per agent — and passes only that agent's list.
- Twins: none.
- Test: `server/src/logs/tool-monitoring/tool-call-signals.algo.spec.ts` (jest).

## Input and output

`computeSignals(orderedToolUsesPerAgent, index, subject?)` takes one agent's `tool_use`s in
transcript order — each with its transcript tool `name`, the monitored `calls` it carries
(`{tool, operation}`: one for MCP, the recognised ones for Bash / PowerShell, none otherwise),
its `filePath` (Read / Edit) and the `output` the agent saw (`null` without a result) — and the index of the call's `tool_use`. `subject` picks the call
when the `tool_use` carries several (default: its first call and its output). The `output` of a
`subject` can also be the result of `outputFacts(uses, index, output)`: what rules 3 and 5 read of
the text, so that the builder does not keep whole outputs. Returns the subset of
`['empty', 'retried', 'opened_file']`, in that order.

A fourth signal, `fell_back` (a `Grep` / `Glob` / `grep` / `rg` / `findstr` / `Select-String` in
the window), was removed: any later search, related or not, fired it, so it said little. Its rows
SG-09 – SG-11 are retired; rows built before the removal are rebuilt without it
(`TOOL_USAGE_EXTRACTOR_VERSION` 2).

## Rules

1. **Agent.** Only the subject agent's own `tool_use`s count; another agent's calls (a sub-agent
   running in between) are invisible, whatever their timing.
2. **Window.** The next `SIGNAL_LOOKAHEAD` = 3 `tool_use`s of that agent after the call's own
   `tool_use` (fewer at the end of the transcript).
3. **`empty`.** The call's output is not `null` and either trims to `''` or has a line starting
   (case-insensitive) with `no results`, `no matches`, `not found`, `nothing found` or
   `0 results` (`/^(no (results|matches)|not found|nothing found|0 results)/im`). Window not
   used.
4. **`retried`.** A `tool_use` in the window carries a call with the same tool (case-insensitive,
   without `.exe`) and the same operation.
5. **`opened_file`.** The output is not `null` or `''`, and a `Read` or `Edit` in the window has a
   `file_path` whose basename (after the last `/` or `\`) appears in the output as a substring.

## Edge cases

- `empty`: empty string SG-01, a "No results" line further down SG-02, a non-matching line
  SG-03, no result at all SG-04.
- `retried`: SG-05; last place of the window SG-06; just outside SG-07; other operation SG-08.
- `retried` with the same tool, other operation (a shell tool): SG-12.
- `opened_file`: Windows path basename SG-13; `Write` does not count SG-14.
- Other agent ignored: SG-15; the window is counted in the agent's own calls SG-16.
- Several signals at once and their order: SG-17. A chosen call of a multi-call Bash
  `tool_use`: SG-18.

## Examples

`input.uses` is the transcript's `tool_use`s in order, across agents: `agent` (default `root`),
`name`, `calls` (default `[]`), `filePath` (default `null`) and
`output` (`null` = no result). `input.index` is the call's position in `input.uses`; the test
keeps only the `uses` of that call's agent (rule 1, as the builder does per node) and passes the
call's position in that list. `input.subject`, when given, is passed as `subject`.
`expected.signals` is the exact result.

Rows (15): [`docs/algorithm-examples/tool-usefulness-signals.json`](../../algorithm-examples/tool-usefulness-signals.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Window of 4, or unbounded -> SG-07; window of 2 -> SG-06.
- Calls of other agents counted -> SG-15 (retried); window counted over all agents
  -> SG-16.
- `empty` pattern anchored to the whole output instead of any line -> SG-02; unanchored -> SG-03,
  SG-18.
- No result treated as empty -> SG-04.
- Operation ignored for `retried` -> SG-08, SG-12.
- Full path compared instead of the basename, or `/`-only split -> SG-13; `Write` counted -> SG-14.
- First call of the `tool_use` used instead of `subject` -> SG-18 (zz / build has no repeat).

## Where the result is visible

- Repository → **Tools/MCP** tab: the "retried %" column of the tree, the signal chips in the
  calls table and call details (labelled as heuristics).
- Storage: `session_tool_usage.calls[].signals` and the `empty` / `retried` / `openedFile`
  counters of `session_tool_usage.aggregates` (DD-11).
