---
type: "Task"
title: "Check transcript cost for double-counted compaction and forkSession copies"
description: "Verify Log Hub does not count usage twice from compaction copies or Agent SDK forkSession copies in transcripts, and fix it if it does"
---

# 2026-12-21: Check transcript cost for double-counted compaction and forkSession copies

**Status:** todo
**Priority:** medium
**Type:** bug
**Module(s):** server | hook | packages
**Owner:** denis.tsyplakov
**Created:** 2026-12-21
**Tracker:** GH-263 https://github.com/DataArt/artisyn-log-hub/issues/263

## Description

Raw idea (from the morning check 2026-12-21):

> Check that Log Hub does not double-count usage/cost from duplicated transcript records. Trigger:
> ccusage v20.1.4 (https://github.com/ccusage/ccusage/releases/tag/v20.1.4) changed its Claude
> parser to (1) ignore cache writes from zeroed compaction copies of assistant messages and (2) skip
> Agent SDK `forkSession` usage copies (a forked session repeats the parent's usage records).
> Verify both cases in Log Hub's transcript cost path (server transcript extractor / session cost,
> the hook's local cost math, OTEL vs transcript selection): build fixture transcripts with a
> compaction copy and a forkSession copy, compare Log Hub's token/cost totals with the expected
> de-duplicated totals, and fix if Log Hub counts them twice. Related: Claude Code 2.1.352 fixed
> transcripts growing by gigabytes because each compaction saved another list of all tool calls —
> confirm old huge transcripts do not inflate counts either.

This is a check first: it is not yet known whether Log Hub is affected. If it is, transcript-only
cost (no OTEL) is overstated for sessions with compaction or forked sessions.

## Functional Requirements

- FR-1: Determine how a compaction copy of an assistant message looks in a Claude Code transcript
  (zeroed usage, but cache-write tokens present) and whether Log Hub's transcript token / cost
  totals count its cache writes.
- FR-2: Determine how an Agent SDK `forkSession` transcript repeats the parent session's usage
  records and whether Log Hub counts those repeated records again for the forked session.
- FR-3: Check every place that sums transcript usage: the server transcript extractor and stored
  session cost, the hook's local cost math (`@loghub/pricing` via the hook bundle), and the
  OTEL-vs-transcript cost selection.
- FR-4: If either case is double-counted, de-duplicate it so each billed API response is counted
  once; record the rule in the relevant algorithm doc under `docs/knowledgebase/algorithms/`.
- FR-5: Confirm that old, very large transcripts written by Claude Code before 2.1.352 (a full
  tool-call list saved again on each compaction) do not inflate token, cost or tool-call counts.

## Acceptance Criteria

- [ ] AC-1: A transcript with a compaction copy gives the same token and cost totals as the same
  transcript without the copy (or the task records, with evidence, that Log Hub already did).
- [ ] AC-2: A `forkSession` transcript counts only the forked session's own responses, not the
  parent's repeated usage records (or the task records that Log Hub already did).
- [ ] AC-3: Hook local cost, server stored session cost and the OTEL/transcript selection agree on
  both cases.
- [ ] AC-4: A transcript with repeated pre-2.1.352 compaction tool-call lists does not inflate
  tool-call or cost counts; a size limit hit is shown with a warning, not hidden.
- [ ] AC-5: Tests follow the repo policy — algorithm rows in `docs/algorithm-examples/` for the
  affected algorithm, or a step in an existing scenario.

## Notes

- Fixtures must be synthetic (made-up ids, timestamps and numbers), never real installation data.
