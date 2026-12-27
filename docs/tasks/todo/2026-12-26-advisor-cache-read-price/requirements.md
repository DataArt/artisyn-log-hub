---
type: "Task"
title: "Cost Advisor: Use the Model's Own Cache-Read Price"
description: "The cost advisor prices a cache rebuild with a fixed 0.1x cache-read rate and understates its extra cost on newer models."
---

# 2026-12-26: Cost Advisor: Use the Model's Own Cache-Read Price

**Status:** todo
**Priority:** medium
**Type:** bug
**Module(s):** hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-26
**Tracker:** GH-292 https://github.com/DataArt/artisyn-log-hub/issues/292

## Description

The Turn-End Cost Advisor reports the extra cost of a cache rebuild: what the cache write cost above
reading the same tokens from the cache. `cacheRebuilds()` in
`hook/.claude/telemetry_tool/advisor-evidence.js` calculates it as
`write cost * (1 - 0.1 / (2 if 1-hour write else 1.25))`, so it assumes that a cache read costs 0.1x
the input price on every model. Rule 8 in `docs/knowledgebase/algorithms/advisor-evidence.md`
describes the same formula.

That is no longer true. [Anthropic's pricing page](https://platform.claude.com/docs/en/about-claude/pricing)
(checked 2026-12-26) lists:

| Models | Cache read, x input price | Extra cost understated by, 5-minute write | 1-hour write |
|---|---|---|---|
| Opus 5.5 / 5.6, Sonnet 5.5 / 5.6 | 0.05 | about 4% | about 3% |
| Fable 5.1 / 5.2, Mythos 5.1 / 5.2 | 0.025 | about 6% | about 4% |
| Other listed models | 0.1 | correct | correct |

The multiplier is fixed even when the server supplies the model's real rates, including the
cache-read rate, through `GET /api/v1/model-pricing`. Only the rebuild figure in the advisor's
evidence is affected by this formula.

## Functional Requirements

- FR-1: The extra cost of a rebuild is the call's cache-write cost minus the cost of reading the same
  number of tokens at that call's own cache-read rate.
- FR-2: The cache-read rate comes from the same source as the call's other rates: the server's entry
  for the model, with the tier picked for the call's prompt size, or the fallback list prices when
  the server has no entry.
- FR-3: Rule 8 of the algorithm doc and its rows file describe the new calculation.

## Non-Functional Requirements

- The hook keeps working with older Log Hub servers; no API change is needed.

## Acceptance Criteria

- [ ] With server rates where a cache read is 0.05x input, a 5-minute rebuild reports 0.96 of its
      write cost as extra, and a 1-hour rebuild 0.975 (FR-1, FR-2).
- [ ] With server rates where a cache read is 0.025x input, the figures are 0.98 and 0.9875
      (FR-1, FR-2).
- [ ] With server rates where a cache read is 0.1x input, the figures stay 0.92 and 0.95 (FR-1).
- [ ] `docs/knowledgebase/algorithms/advisor-evidence.md` rule 8 is updated, and
      `docs/algorithm-examples/advisor-evidence.json` has rows for 0.05x and 0.025x; the hook
      algorithm tests pass (FR-3).

## Steps to Reproduce

1. Take a session on Opus 5.6 where the server returns its rates (input $4, 5-minute write $5, cache
   read $0.20 per million tokens).
2. Make a call that rewrites 100,000 tokens into the 5-minute cache after the cache has expired.
3. Look at the rebuild's extra cost in the advisor's evidence.

**Expected:** $0.48 ($0.50 for the write minus $0.02 for the read).
**Actual:** $0.46.

## Open Questions

- Should this task also refresh the fallback `LIST_PRICES` in the same file? They are used only when
  the server has no entry for the model, and they no longer match the pricing page for several
  models: `opus|fable` is 5 / 25 (Opus 5.6 is 4 / 20, Fable 5.2 is 8 / 40), `sonnet` is 3 / 15
  (Sonnet 5.6 is 2 / 10), `haiku` is 1 / 5 (Haiku 5.5 is 0.10 / 0.50 up to 100,000 prompt tokens).
  Their cache-read rate is also a fixed 0.1x, so without this the fallback path stays inaccurate.

## Notes

- 2026-12-26: found during the morning check. The formula was read from the code and the prices from
  the pricing page; the example above is calculated by hand, not reproduced on a session.
