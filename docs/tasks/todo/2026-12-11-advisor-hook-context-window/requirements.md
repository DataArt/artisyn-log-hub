---
type: "Task"
title: "Turn-End Cost Advisor: Context Window Size From the Stop Hook Payload"
description: "The advisor takes the session's real context window size (and model) from the Claude Code 2.1.345+ Stop hook payload instead of guessing it from the pricing table, and its large-context threshold becomes relative to that window."
---

# 2026-12-11: Turn-End Cost Advisor: Context Window Size From the Stop Hook Payload

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-11
**Tracker:** GH-240 https://github.com/DataArt/artisyn-log-hub/issues/240

## Description

Raw idea (morning check 2026-12-11, Claude Code 2.1.345 changelog):

> Turn-End Cost Advisor: take the context window size (and model) from the Stop hook payload.
> Claude Code 2.1.345 passes `model` and `context_window.context_window_size` to Stop / tool /
> permission hooks. Today the advisor guesses the window from the model-pricing table
> (`rates.contextLength`, one value per model, so 200k vs 1M `[1m]` sessions are
> indistinguishable; `unknown` when pricing fails or the model is unpriced), and
> advisor-evidence.js uses a fixed LARGE_CONTEXT_TOKENS = 200000 threshold. Use the payload value
> first (fallback: pricing table, then unknown), make the large-context threshold relative to the
> real window, keep full backward compatibility with older Claude Code that does not send the
> fields.

**Why.** One of the three advice kinds the advisor may give is "start a fresh session when the
context stayed large after the work changed topic"
([turn-end-cost-advisor.md](../../../knowledgebase/turn-end-cost-advisor.md) § Advice policy).
That judgement needs the real window size, and today the advisor does not have it:

- `post-turn-analysis-worker.js` → `priceLocalAggregate()` sets `contextWindow` from
  `rates.contextLength` of `GET /api/v1/model-pricing` (one value per model id). The transcript's
  model id carries no `[1m]` suffix, so a 1M-context session and a 200k one of the same model get
  the same figure. When the server is unreachable or the model is unpriced, the prompt says
  `context window: unknown`. With server telemetry present, the server aggregate's `contextWindow`
  comes from the same pricing table.
- `advisor-evidence.js` has `LARGE_CONTEXT_TOKENS = 200000` and prints "N calls ran above 200k
  context and cost $X". In a 200k window that line can never fire; in a 1M window the threshold
  has no relation to how full the window was.

Claude Code 2.1.345+ hands the Stop hook the real values, so the hook no longer has to guess.

## Functional Requirements

- **FR-1. Pass the payload fields to the worker.** `post-turn-analysis-hook.js` reads `model` and
  `context_window.context_window_size` from the Stop payload when present and valid, and hands them
  to `post-turn-analysis-worker.js` the same way the other inputs travel (argv and the
  `ARTISYN_POST_TURN_ANALYSIS_*` env vars). Accepted shapes:
  - size: a positive integer;
  - `model`: a non-empty string (taken as-is) or an object with a non-empty string `id` (the `id`
    is taken; `display_name` is never used).

  Anything else is passed as absent, never as `0` or an empty string treated as a value.
- **FR-2. Window size source order.** The advisor's `contextWindow` is resolved as: Stop payload
  value → pricing-table `contextLength` (server aggregate or local pricing, as today) → `unknown`.
  This applies both when the server has telemetry for the session and when the aggregate is
  derived locally. The payload window is taken only when the payload model, with a trailing
  `[…]` suffix stripped, equals the summary's model or either of them is unknown; on a mismatch
  (the model changed during the session) the resolution falls back to today's pricing-table value.
- **FR-3. Model fallback.** When the model is not known from the server aggregate or the local
  transcript, the payload `model` is used for the advisor summary's `Model:` line, shown with its
  `[…]` suffix if it has one. In that case only, `priceLocalAggregate()` uses the payload id with
  the trailing `[…]` suffix stripped as its pricing key, with today's exact-key lookup; a match
  supplies `sessionCostUsd` and the pricing-table window. A non-null transcript or server model is
  never replaced by the payload model.
- **FR-4. Context fill in the prompt.** When the window comes from the Stop payload (source
  `payload`), the advisor summary shows context now and peak also as a whole-percent share of the
  window, appended to today's token figures (e.g. `peak: 170000 tokens (85% of the 200000
  window)`). A figure above the window shows the share as `>100%`. With source `pricing` or
  `unknown` the lines stay exactly as today.
- **FR-5. Relative large-context threshold.** When the window comes from the Stop payload,
  `advisor-evidence.js` replaces the fixed 200000 threshold with a share of that window; with
  source `pricing` or `unknown` the fixed 200000 threshold and today's wording stay. The share is
  the named constant `LARGE_CONTEXT_SHARE = 0.75` (150k of a 200k window, 750k of a 1M window),
  documented in `docs/knowledgebase/algorithms/advisor-evidence.md`. The comparison stays strictly
  greater-than. With a relative threshold the line reads
  `N calls ran above <T>k context (<P>% of the <W>k window) and cost $X`.
  - When the payload window is larger than 200000, the evidence also keeps a separate clause for
    the long-context price tier, counted against the fixed `LARGE_CONTEXT_TOKENS = 200000`:
    `M calls above 200k (long-context price tier) cost $Y`.
  - `buildAdvisorEvidence()` gets a new input field `contextWindow: number | null`, filled in
    `advisorBranch()` with the payload window only (null when the source is not `payload`).
  - The threshold choice and the over-threshold count move into an exported pure helper in
    `advisor-evidence.js` (e.g. `largeContextThreshold(contextWindow)`), which the algorithm test
    calls.
- **FR-6. Backward compatibility.** With an older Claude Code (no `model` /
  `context_window` in the Stop payload) the advisor prompt is byte-identical to today's. No server
  or API change is needed; the server keeps accepting runs from older hooks unchanged.
- **FR-7. Diagnostics.** On each run that builds a prompt, `analysis.log` records the resolved
  window and model, each with its source, e.g.
  `advisor: context window 1000000 (source=payload); model claude-… (source=transcript|server|payload)`
  (window source `payload` / `pricing` / `unknown`), so a wrong figure can be traced.

## Acceptance Criteria

- [ ] AC-1 (FR-1): a Stop payload with `context_window.context_window_size` and `model` reaches the
      worker — one case with `model` as a string, one with `model` as `{ id, display_name }`; a
      payload without them, or with a non-positive / non-numeric size, starts the worker with both
      treated as absent.
- [ ] AC-2 (FR-2): with a payload size of 1000000 and a pricing-table `contextLength` of 200000 for
      the same model, the advisor prompt shows a context window of 1000000; without the payload
      field it shows 200000; with neither it shows `unknown`. Checked once with server telemetry
      for the session and once with the aggregate derived locally.
- [ ] AC-3 (FR-3): for a session the server does not know and whose transcript has no assistant
      entry with a model yet, the `Model:` line shows the payload model instead of `unknown`; when
      the stripped payload id is a priced key, the cost line is filled from it; a transcript model
      that differs from the payload model is kept on the `Model:` line.
- [ ] AC-4 (FR-4): with a payload window, the summary's context now / peak lines include the share
      of the window (`>100%` when above it); with a pricing or unknown window they are unchanged
      from today.
- [ ] AC-5 (FR-5): new rows in `docs/algorithm-examples/advisor-evidence.json` with a new
      `largeContext` kind (input: calls and `contextWindow`; expected: threshold, count and USD of
      calls over it), added to the dispatcher of the existing
      `hook/.claude/telemetry_tool/__tests__/advisor-evidence.algo.test.js`, and a matching
      "Large-context threshold" section with its own row IDs in
      `docs/knowledgebase/algorithms/advisor-evidence.md`. Rows: a 200000 window with calls at
      160000 (counted) and 140000 (not counted); a 1000000 window with calls at 800000 (counted),
      700000 (not counted, but in the 200k price-tier clause) and 150000 (in neither); a call at
      exactly 150000 in a 200000 window (not counted); no window (fixed 200000, today's wording, no
      price-tier clause).
- [ ] AC-6 (FR-6): a run with a Stop payload lacking the new fields produces the same advisor
      prompt as the current hook for the same transcript and pricing — including a case where the
      pricing table knows a 200000 window.
- [ ] AC-7 (FR-7): each advisor run that builds a prompt logs the window and model with their
      sources in `analysis.log`.
- [ ] Hook version bumped (MINOR), installer rebuilt (`npm run build:hooks-installer`), the
      dogfooded install under `.artisyn/marketplace/plugins/log-hub-hooks/` refreshed, and
      `INSTALL_HOOK.md` / `turn-end-cost-advisor.md` updated where they describe the advisor inputs.
- [ ] Tests follow the repo policy, no new unit tests:
      - **Algorithm:** the AC-5 rows (advisor-evidence).
      - **Scenario:** a new step in `tests/scenarios/hook/s-hook-04.spec.ts` (it already runs the
        hooks against fake log hubs and fake `claude` binaries) runs `post-turn-analysis-hook.js`
        with a Stop payload, a fake log hub and a fake `claude` that records its stdin, and checks
        AC-1–AC-4, AC-6 and AC-7 from the recorded prompt and `analysis.log` — one run with server
        telemetry and one without.

## Common sense considerations

- The real Stop payload is captured before planning, once Claude Code 2.1.345+ is installed (local
  is 2.1.332); the raw copy stays in gitignored `tmp/`, a synthetic copy with the same keys goes
  into the task folder. FR-1 parsing accepts both `model` shapes either way.
- A `[…]` suffix on the payload model id is kept on the `Model:` line and stripped before any
  pricing lookup or model comparison.
- The FR-3 "matches a priced id" exception is kept, scoped to the case where no transcript or
  server model exists, with today's exact-key lookup.
- The payload window drives the share (FR-4) and the relative threshold (FR-5) only with source
  `payload`, so older Claude Code keeps a byte-identical prompt (FR-6).
- The threshold comparison stays strictly greater-than.
- The window reaches `buildAdvisorEvidence()` as a new `contextWindow` input field, set from the
  payload only.
- AC-5 rows run through a new `largeContext` kind in the existing algorithm test, with a new KB
  section in `advisor-evidence.md` — per the repo test policy.
- Prompt-text criteria are checked by a new step in `s-hook-04` with a fake `claude` recording its
  stdin, with and without server telemetry.
- The FR-7 log line carries the resolved window and model with their sources.
- A model switch during the session: the payload window is used only when the stripped payload
  model matches the summary's model; otherwise today's pricing-table value is used. A figure above
  the window shows `>100%`.

## Notes

- Out of scope: the UI's per-turn "tokens left" figure
  (`client/src/viewer/pages/repository/session-log/PromptTurnTokenMetrics.tsx`) also uses the
  pricing table's `context_length`; fixing it would need the hook to record the window size in its
  `artisyn` telemetry and the server to store it — a possible follow-up, not part of this task.
- Out of scope: sub-agents may run on a different model / window than the main session; the Stop
  payload describes the main session only. The relative threshold applies to the main session's
  calls; agent lines keep their current wording.
- Related: OTEL `canonical_model` for price lookup (same Claude Code release) is a separate task,
  pending documentation of the attribute.
