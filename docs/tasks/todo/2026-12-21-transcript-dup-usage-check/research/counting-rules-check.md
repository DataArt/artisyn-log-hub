---
type: "Research Notes"
title: "Counting rules: checks made while planning"
description: "Effect of the three counting rules on ordinary transcripts, the cost of a fork without own calls, and readers the requirements do not name"
tags: [research, cost, transcript]
generated: { by: "claude-code", at: "2026-12-25T13:45:00+04:00" }
---

# Counting rules: checks made while planning

The wrong sums themselves are shown by
[PoC 2026-12-25-1259-transcript-dup-usage](../../../../pocs/2026-12-25-1259-transcript-dup-usage/README.md).

## Ordinary transcripts keep their figures

A read-only scan of a large set of ordinary local transcripts (aggregate counters only; no fork and no
compaction copy among them) found:

- the last line with non-zero usage is always the last line of the message, so rule 3 changes nothing for the
  server, the client and the advisor;
- cache writes are the same on the first and the last line of a message, so moving `walkTurns` off the
  first-line rule changes nothing;
- the flat cache-write total always equals the 5m + 1h split, so the cap never applies;
- messages whose lines are all zero exist, and all of them have the model `<synthetic>`;
- the longest array in `compactMetadata` is a short `preCompactDiscoveredTools`; no usage sum reads it.

The scan had no fork in it, so the fork line shape rests on the PoC (real SDK `forkSession()`).

## A fork without own calls costs 0, not empty

Read from the code: `computeSessionCostBreakdown` returns `null` only without a price row. With zero totals and
empty call arrays both of its paths give 0. The price row is found by `session_stats.model`, so the model
fallback to the copied lines is required for the 0.

## Side effects found

- **Advisor:** `cacheRebuilds` compares a call's cache write with half of the previous call's context. Once a
  compaction copy counts as zero usage, its context is 0, and the next call would be reported as a cache
  rebuild. Zero-usage calls must therefore be left out of that comparison.
- **Context Usage tab:** the conversation-history estimate sums the output tokens of earlier turns. Copied turns
  no longer have a token breakdown, so their output tokens must reach this estimate separately.
