---
type: "Research"
title: "Effort Level per Call — Codebase Research (pass 1)"
description: "Research subagent report for the implementation plan: requirements summary, wireframes, KB articles, existing patterns and open gaps."
---

# Research findings — pass 1 (2026-12-11)

## Requirements summary
Read Claude Code's per-call effort level from transcripts at ingest. Each deduplicated assistant call (keyed by `message.id`) takes top-level `effort`, falling back to `perTurnEffort`. A call without the field is "not reported", never guessed. Store it per call:
- run-length segments in `session_call_tokens.calls`;
- a nullable `session_request_ids.effort`, for OTEL joins;
- a new child table keyed by (session, model, effort), holding calls, the four token kinds and cost. It is written in the same `recomputeSessionCosts()` pass and reuses `computeCostBreakdown`'s per-call path, so per-level costs sum exactly to `session_costs.cost`.

Where it shows up:
- **Icons:** a 5-bar level icon (no text) on Logs turns and subagents, session-list cards, the session header and Agent Tree nodes. An amber dot marks a level above the documented model default; `⇣` marks a subagent whose level the parent set. Text appears only in the tooltip and the detail modal.
- **Info tab:** a by-level table (lead vs subagents), a model × effort table and a server-computed above-default hint (UI only).
- **Analytics:** group by level, which splits additive metrics per call, and filter by the session's dominant level (the level with the most output tokens over the whole tree; ties go to the higher level, "not reported" last).
- **Every by-model surface:** a model × effort split. Session-count columns become non-additive and get a footnote.
- **User docs** explain the level.

Constraints: no backfill, no derived-data version bump, no hook change. API changes are optional and additive, each with a contract row. Unknown level values are shown as-is.

## Wireframes
All five SVGs are in `wireframes/`. Every number checked and adds up:
- `session-info-effort.svg`: level rows $3.84+0.92+0.71+0.41+0.12 = $6.00; calls 105; output 98,600; shares 64.0 / 15.3 / 11.8 / 6.8 / 2.0 %. Main thread $4.76 = 3.84+0.92 and Sub-agents $1.24 = 0.71+0.41+0.12, matching the Calculated total. Model × effort: opus 54+18+3 = 75 calls and $5.59 (93.2 %); haiku $0.41.
- `spend-reports-model-effort.svg`: 17.40+8.10+0.60 = 26.10 (59.1 % of 44.14); sonnet 15.20+2.84 = 18.04 (40.9 %). Level session counts 9+8+1 = 18 exceed the model's 14 — the intended non-additive case.
- `analytics-effort.svg`: high $5.00 is 73.5 % and medium $1.80 is 26.5 % of $6.80. Filter popover counts are dominant-level sessions, one per session. Same controls on team and admin analytics.
- `session-log-effort.svg`: icon states low / medium / high / xhigh / max plus an unknown value ("turbo"); tooltip fields Level, Model default, Calls at this level, Source, Why (not recorded), How to change. No icon when nothing is reported or on workflow / group nodes. Also covers the session list and the header strip.
- `agent-tree-effort.svg`: the icon after the model on the 120×48 node from `TreeNode.tsx`; the modal adds Effort and Effort source rows.
- Minor inconsistency: Info wireframe names `claude-haiku-4-5`, Agent Tree shows `haiku-5-5` (both synthetic).

PoC (`docs/pocs/2026-12-11-1533-per-turn-effort/README.md`): `effort` equals `perTurnEffort` in all 62.5k calls checked; level never changes within a turn (0 of 7,122 turns) and changes within a stream in 3 of 3,306 streams. Subagent level sources: workflow/other spawner, inherited when `Agent` has no `effort`, `Agent(effort)` incl. relative `lower` / `higher`. Output tokens relative to `medium`: low 0.82×, high 1.26×, xhigh 1.66×.

## Knowledgebase
- `docs/knowledgebase/llm-call-math.md` — `recomputeSessionCosts` is the only writer of stored cost, readers never re-price; `utilityCostsCte` prices `otel_api_calls` classified by `request_id`.
- `docs/knowledgebase/session-metrics-scope.md` — additive metrics summed over root + descendants via `descendantSessionsCte`; §7 checklist; "fan-out" caveat pattern for `attr:` / `tag:` group-by is the model for the non-additive footnote.
- `docs/knowledgebase/server-conventions.md` — list/analytics endpoints never read `logs.body`; `{…}::bigint[]` literal; aggregate in SQL.
- `docs/knowledgebase/db-schema-code.md` — schema in `server/src/database/schema/index.ts`, hand-written `server/drizzle/migrations/0111_*.sql` (latest 0110) with `COMMENT ON`, journal, `migrations:lock`, `migrate`, `db-state-update` skill; `migrations-data-integrity` skill.
- `docs/knowledgebase/db_state.sql` — column names.
- `docs/knowledgebase/budgets.md` — Spend slices (DD-8), `Not reported` row, fan-out session counts.
- `docs/knowledgebase/executive-summary-report.md` — cost rollup gives the whole tree to the root model.
- `docs/knowledgebase/otel-tabs.md` — `otel_calls.effort`, `otel_cost_buckets.effort` (`''` = not reported), effort stacking in OTEL tab and Live view.
- `docs/knowledgebase/session-log-view.md` — `log-parser.ts` token rules and subagent nesting.
- `docs/knowledgebase/algorithms/cost-formula.md` + `docs/algorithm-examples/cost-formula.json`.
- `docs/knowledgebase/algorithms/session-list-flags.md` + rows — analogue for a per-session derived flag.
- `docs/knowledgebase/algorithms/ingest-hash-skip.md` — `INGEST_VERSION` semantics.
- `docs/knowledgebase/test/index.md`, `algorithms/README.md` — three test kinds, rows-driven table tests.

## Existing patterns
- `server/src/logs/claude-extractor.ts` `extractClaudeStats`: `lastUsageByMessageId` (last line per message) feeds `callTokens` and totals; `usage.speed === 'fast'` is the per-call attribute template; `tokenByServiceTier` buckets a per-call attribute per session (jsonb with `'unknown'`); `requestLines` / `lastUsageByMessageKeyAll` / `usageCallFacts` produce `RequestCallFacts`. Effort not read anywhere server-side today.
- `server/src/logs/session-stats-writer.ts`: `replaceSessionRequestIds` delete-then-insert per `RequestCallFacts` field (migration 0110 nullable pattern); `replaceSessionCallTokens` throws when arrays differ in length.
- `server/src/logs/claude-derived-writer.ts` `writeClaudeDerived`: single extraction path (upload, import, re-extract): stats → request ids → `enqueueOtelReclass` → call tokens → `recomputeSessionCosts`.
- `server/src/logs/session-cost/session-cost-writer.ts` `recomputeSessionCosts`: bulk SQL over `session_stats`, `session_call_tokens`, pricing, batched upsert of `session_costs`; callers `writeClaudeDerived`, `RepositoriesService.recomputeAllSessionStats`, `drainStaleSessionCosts`. Each session priced at `session_stats.model` — no per-call model.
- `server/src/logs/cost.sql.ts` `computeSessionCostBreakdown` / `callRows`: columnar→rows adapter; call count = longest array.
- `packages/pricing/src/cost.ts` `computeCostBreakdown`: per-call path only when `calls` present and model has tiers; else aggregates. Linear, so a per-level split on the aggregate path can price each level's sums at base rates.
- `server/src/logs/session-tree-cost.sql.ts`: `treeCostCtes`, `readTreeCost`, `loadTreeCostRows`, `TREE_COST_COLUMNS_SQL` shared by list, timeline, exec summary, Spend, active sessions; subagent rule `GREATEST(transcript, otel_cost)` for old CC (`OTEL_SUBAGENT_COST_FIX_VERSION` 2.1.307).
- `server/src/logs/otel-cost.sql.ts`: `utilityCostsCte` (`tree_rids` / `tree_has_rids` / `utility_costs` from `otel_api_calls`, no effort column); `CostBreakdown` session-list payload with optional later fields.
- `server/src/database/schema/index.ts`: `otelCalls.effort` varchar(64) NULL = not reported; `otelCostBuckets.effort` in PK, `''` = not reported; `sessionRequestIds` (0110 nullable, no backfill) template.
- `server/src/logs/budgets/spend.service.ts` `buildTreeParts` / `aggregateSlices` + `spend-read.sql.ts` `loadSliceParts`: hook-tree model parts from `main_model`, subagent `model_id`, "Utility calls"; OTEL trees per model from `otel_calls`; remainder → `Not reported`; `sessions` counted per row (fan-out).
- `server/src/logs/reports/executive-summary.service.ts`: `modelMix` gives root model the whole tree's cost and one session.
- `server/src/logs/repositories.controller.ts`: session list (~L700–800) `readTreeCost` with `main_model`; `GET :repoId/analytics/timeline` validates `groupBy` (`branch` / `user` / `attr:<key>` / `tag:<key>`); `parseGroupByAttrKey` / `parseGroupByTagKey` and fan-out flag in `attribute-filter.sql.ts` / `tag-filter.sql.ts`.
- `server/src/logs/analytics/token-analytics.service.ts`: groups by `service_tier` through `jsonb_each(ss.token_by_service_tier)`.
- `server/src/sessions/sessions.service.ts` `purgeSessionChildData`: every session-keyed table deleted explicitly.
- `server/src/model-pricing/session-cost-invalidation.ts` `markModelSessionsStale`: stale + sweeper path.
- Client: `session-log/types.ts` (`TokenUsage.speed`, `AssistantEvent`), `log-parser.ts` (`splitFastTokens`), `extractAgentActivations` (~L826; `Agent` tool_use inputs + `toolUseResult.agentId`), `buildSubagentMeta` / `buildAgentParentMap`; `session-info-derive.ts`, `SessionInfoTokensCostSection.tsx`; `charts/agent-tree/{TreeNode,AgentTreeTooltip,AgentTreeNodeDetailModal}.tsx`; `PromptTurnHeader.tsx`, `AgentActivationItem.tsx`; effort labels in `OtelChartControls.tsx`, `SessionOtelTab.tsx`, `TeamOtelTab.tsx`; live chart `viewer/live/live-chart-data.ts` (`rollUp(rows, r => r.model)`, OTEL buckets carry effort); analytics UI `analytics/AnalyticsControls.tsx`, `analytics-state.ts`, `analytics-url.ts`; exec summary `ExecutiveSummaryReport.tsx`, `pdf/ExecutiveSummaryPdfDocument.tsx`; Spend `viewer/pages/spend/`; cost lens `session-log/usage/session-usage-derive.ts`.
- Tests: scenarios `s-cost-02` (fast-mode/web-search/cache-TTL on golden GS-04), `s-cost-01`, `s-sess-01`, `s-sess-03`, `s-sess-04`, `s-anlt-01`, `s-rept-01`, `s-budg-01`, `s-otel-01`; golden fixtures `tests/golden/gs-*/` with `expected.json`; contract rows `f20-analytics.ts`, `f21-reports.ts`, `f26-budgets.ts`, `f17-sessions.ts`, `f14-repositories.ts`; algorithm rows `cost-formula.json`, `session-list-flags.json`.

## Open gaps
1. `INGEST_VERSION` vs "no version bump": without a bump, identical re-uploads are skipped unparsed — consistent with no-backfill but must be stated.
2. Run-length segments in `session_call_tokens.calls` break `replaceSessionCallTokens`'s equal-length check and the `number[]` typing; `webSearchRequests` per-call array is new.
3. No per-call model in the cost pass: child-table `model` = session `model_id`.
4. Utility-call effort join: `otel_api_calls` has no effort; `otel_calls.call_key` differs; join only through `request_id`, rest → "not reported"; needs a per-effort CTE variant without changing `utility_cost`.
5. Old CC subagent cost from OTEL (`GREATEST`): excess has no transcript level — route to "not reported" (or price by `otel_calls.effort`) keeping the sum exact.
6. Analytics group-by per call is a new shape (today one group per session or whole-session fan-out).
7. Dominant level needs the whole tree: compute at read time from the child table over `descendant_sessions`, or re-derive the root on any node change.
8. No per-model default-effort table anywhere; needed by server (FR-7) and client (icons) — shared package candidate; defaults and source URL must be looked up.
9. No level-icon UI component exists; `ui-components` skill applies.
10. Inventory unfinished: team / admin views, session-list card component, session header strip and their endpoints.
11. No algorithm doc for dominant level / above-default / level order — a new algorithm doc + rows file is the only way to table-test it.
