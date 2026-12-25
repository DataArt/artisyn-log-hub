---
type: "Task Notes"
title: "Notes: transcript cost double-counting check"
description: "Research verdicts behind the counting rules in requirements.md"
---

# Notes

## 2026-12-25: research findings (no product code changed)

Evidence: [PoC 2026-12-25-1259-transcript-dup-usage](../../../pocs/2026-12-25-1259-transcript-dup-usage/README.md),
which runs the real server, client and hook sums over synthetic transcripts.

| Requirement | Verdict |
|---|---|
| FR-1 compaction copy | **Affected.** The copy's cache writes are billed when the original is in another file. |
| FR-2 `forkSession` | **Affected, the largest error.** The whole parent is billed again in the fork. |
| FR-3 all sums | Server stats, hook aggregate, hook advisor and client sums are all affected by the fork. OTEL does not correct it: the shown cost is always the computed one, and budgets take the larger of the two. |
| FR-5 old huge transcripts | **Not affected** for a list outside `assistant` lines. The real place of the list was not confirmed. The size-limit warning of AC-4 was not tested. |

Found on the way, a separate bug: the client's `extractSubagentStats` adds the usage of every line
without removing repeats of one `message.id`, so a sub-agent's tokens and cost priced from its loaded transcript
are too high. The stored server cost is not affected.
