---
type: "Algorithm"
title: "Effort level: order, model defaults, dominant level and per-level cost split"
description: "The shared rules for the Claude Code effort level of an LLM call: how levels sort, the Claude Code default per model, when a level is above that default, which level dominates a session, and how a session's cost is split per level without changing its total."
tags: [algorithm, effort, cost]
generated: { by: "claude-code", at: "2026-12-11T18:00:00+04:00" }
reviewed: no
reviewer: none
---

# Effort level: order, model defaults, dominant level and per-level cost split

## Purpose

Claude Code records the effort level (`low` … `max`) a call ran at. Log Hub shows it next to
calls, sessions and every by-model cost surface. The server (session list, analytics filter,
above-default hint, stored per-level costs) and the client (icons, tooltips) must agree on the
same rules, so they live once in the shared package. The level is an **attribution dimension,
never a rate**: it does not change what a call costs, only which bucket its cost lands in.

## Code

- Implementation (one, shared by server and client): `packages/pricing/src/effort.ts`
  (`EFFORT_LEVELS`, `MODEL_DEFAULT_EFFORT`, `isKnownEffort`, `compareEffort`,
  `modelDefaultEffort`, `isAboveDefault`, `dominantEffort`) and `computeCostSplit` in
  `packages/pricing/src/cost.ts`, in the repo-local package `@loghub/pricing`.
- Tests (both run through the package):
  - `server/src/logs/effort-level.algo.spec.ts`;
  - `client/src/viewer/lib/effort-level.algo.test.ts`.

  Both also run `computeCostSplit` over every client-side row of
  [cost-formula](cost-formula.md) (no `"only": "server"` mark), with every other call put in a
  level and the rest not reported: its total must be exactly `computeCostBreakdown`'s and its
  groups must sum to it. The hook has no copy: it has no per-level split.

## Input and output

- A level is a string or `null` (not reported). Unknown strings (a value a newer Claude Code
  sends) are kept as-is.
- A model id is a string or `null`, possibly with a `-YYYYMMDD` suffix.
- `computeCostSplit(tokens, rates)`: `tokens` is the [cost formula](cost-formula.md)'s input
  (aggregates plus optional per-call rows `calls`) with two optional per-call arrays,
  `callGroups` (the level of each call, `null` = not reported) and `callWebSearch` (each call's
  web-search requests); `rates` is a `model_pricing` row. Output: `total` and one group per
  level with `calls`, `input`, `output`, `cacheRead`, `cacheWrite` (= 5m + 1h) and `cost`.

## Rules

1. **Order.** Known levels sort `low < medium < high < xhigh < max`; unknown strings come after
   `max` (alphabetically among themselves); `null` comes last.
2. **Model default.** The Claude Code default level per model is a static table
   (`MODEL_DEFAULT_EFFORT`, sources and check date in its comment). The lookup strips a
   `-YYYYMMDD` suffix and matches the whole id (no prefix match). A model marked `unsupported`
   (Claude Code does not offer effort for it), a model missing from the table and `null` all
   have **no known default**.
3. **Above default.** `true` when the level is known and strictly above the model's default,
   `false` when known and at or below it, `null` (cannot tell) when the level is not reported or
   unknown or the model has no known default. Only `true` gets a mark.
4. **Dominant level.** Sum output tokens per level over the given rows; the level with the most
   wins. A tie goes to the higher level by rule 1, except that `null` (not reported) loses every
   tie. No rows → `null`. Output tokens only: fast output tokens are a subset of output tokens
   and are not added again.

### Per-level cost split

5. **Total.** `total = computeCostBreakdown(tokens, rates).total` — the split never changes a
   cost.
6. **Per call.** When `calls` and `callGroups` are present and have the same length, each call
   costs its per-call cost (tier rates for its prompt length when the model has tiers, else the
   base rates; fast surcharge included, see [cost formula](cost-formula.md) rule 7) plus its own
   web-search requests from `callWebSearch` (when it lines up with `calls`) at the base
   per-request price. That cost, the call and its tokens go to the call's level; a call whose
   level is `null` goes to the not-reported group.
7. **Not covered → not reported.** Whatever the calls do not cover goes to the `null` group as
   `total − Σ per-call costs`, with the aggregate tokens the calls do not hold:
   - no `calls`, no `callGroups`, or `callGroups` of another length → one `null` group with
     everything (its call count is `calls.length`, or 0 without calls);
   - web search without `callWebSearch` → the web-search cost;
   - aggregates larger than the call sums → the difference.
8. **Exact sum.** The groups always sum to `total`. When the calls cover the aggregates exactly
   (all seven token sums and the web-search count match), the floating-point residue between the
   aggregate and the per-call summation goes to the costliest group instead of a near-zero `null`
   group.

## Edge cases

- Unknown values and `null` in the order: EL-01, EL-02.
- Date suffix: EL-04, EL-12; unsupported model: EL-05, EL-15; unknown model: EL-06; no model:
  EL-07, EL-16; whole-id match: EL-08.
- Equal to the default is not above: EL-10; below: EL-11; unknown level: EL-13; not reported:
  EL-14.
- Dominant: summed per level EL-17; ties EL-18, EL-19, EL-22; not reported dominant EL-20;
  no rows EL-21.
- Split: two levels EL-23; fast surcharge and web search in the call's level EL-24; no levels
  EL-25; no per-call rows EL-26; web search not attributed EL-27; a call without a level EL-28;
  tiers per call EL-29; aggregates larger than the calls EL-30; mismatched lengths EL-31; cache
  reads and writes EL-32.

## Examples

`kind` selects the rule: `order` (sort `values` with `compareEffort`), `default`
(`modelDefaultEffort`), `above` (`isAboveDefault`), `dominant` (`dominantEffort`), `split`
(`computeCostSplit`). Split rows use the [cost formula](cost-formula.md) row format (token
column names, an omitted count is `0`) plus `callGroups` / `callWebSearch`; `expected.groups`
lists the groups in level order (rule 1). Costs are compared with a tolerance of `1e-9`. Rows
EL-23 … EL-32 use the Opus 5 rates (`5 / 25 / 0.5 / 6.25 / 10`, web search `0.01`), EL-29 the
Claude Haiku 5.5 rates and tier of cost-formula CF-23 onwards.

Rows (32): [`docs/algorithm-examples/effort-level.json`](../../algorithm-examples/effort-level.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Alphabetical order instead of the level order -> EL-01.
- `null` sorted first -> EL-01, EL-02.
- Date suffix not stripped -> EL-04, EL-12.
- Prefix match on the model id -> EL-08.
- `unsupported` treated as a default -> EL-05, EL-15.
- `>=` instead of `>` for above default -> EL-10.
- Unknown level compared as a level -> EL-13.
- Dominant by the largest single row instead of per-level sums -> EL-17.
- Tie to the lower level -> EL-18; `null` wins a tie -> EL-19.
- Web search or fast surcharge left in not reported -> EL-24.
- Tier chosen from the aggregates instead of per call -> EL-29.
- Uncovered remainder dropped (groups not summing to the total) -> EL-27, EL-30.
- Mismatched `callGroups` used anyway -> EL-31.
- Cache write counted from one TTL only -> EL-32.

## Where the result is visible

- Session list, Logs, header and Agent Tree: the effort icon and its above-default mark.
- Session Info: per-level table and the above-default hint.
- Every by-model cost surface (Executive Summary, Spend, Budget report, analytics, OTEL, Live)
  with "Split by effort".
- Stored per session in `session_effort_costs`, written by the cost recompute pass.
