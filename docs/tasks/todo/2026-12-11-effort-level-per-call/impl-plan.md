---
type: "Plan"
title: "Effort Level per Call — Implementation Plan"
description: "Ingest the per-call effort level from transcripts, store a per-(session, model, effort) cost split in the cost recompute pass, and show the level and the model × effort split on every cost / by-model surface."
---

# Implementation plan: Effort Level per Call

## TL;DR

- **Ingest:** the transcript extractor reads `effort ?? perTurnEffort` per deduplicated assistant call (same place as `usage.speed`) and writes it as run-length segments in `session_call_tokens.calls.effort`, plus a per-call `webSearchRequests` array. No hook change, no `INGEST_VERSION` / derived-data version bump, no backfill: an identical re-upload is still skipped, so only sessions ingested after the upgrade get levels; everything else reads "not reported".
- **DB:** migration 0111 adds one child table `session_effort_costs` (PK session, model, effort), written only by `recomputeSessionCosts()` in the same pass as `session_costs`, so per-level costs always sum to `session_costs.cost`. Rejected: storing the split as jsonb on `session_costs` — every by-model / by-level reader needs to `GROUP BY` it in SQL. **Deviation:** the requirements' nullable `session_request_ids.effort` "for OTEL joins" is dropped — no reader needs it (utility calls are by definition OTEL calls whose request id is *not* in the transcript, so they take `otel_calls.effort`; every other read goes through `session_effort_costs`); it can be added later with its first reader.
- **Cost math:** `@loghub/pricing` gains a per-call cost split (`computeCostSplit`) built on the existing per-call path of `computeCostBreakdown` — no second copy of the tier / fast / web-search formula. The level is an attribution dimension, never a rate.
- **Shared effort rules** (level order, Claude Code per-model default table, above-default test, dominant level) live in `@loghub/pricing` as `effort.ts`, because server (hint, analytics filter, dominant level) and client (icons) must agree. Rejected: a new `packages/` package for ~100 lines.
- **Read path:** one shared SQL helper builds a session tree's (model, effort) split from `session_effort_costs` + utility calls joined to `otel_calls.effort` by request id; list, analytics, reports, Spend and the new session route read only that (no transcript, no `session_call_tokens` at request time).
- **External surface:** one new route `GET …/sessions/:sessionId/effort` (Info tab split + above-default hint); additive fields on the session list and session OTEL calls; opt-in `split=effort` on Executive Summary, Spend, Budget report, OTEL facts and Live; `groupBy=effort` and an `effort` filter on `analytics/timeline`; `stackBy=model_effort` on OTEL facts. All backward compatible — old clients get unchanged responses.
- **Client:** one new `EffortIcon` component (5 bars, amber above-default dot, `⇣` set-by-parent, faded variant) used by Logs rows, session list card, header, Agent Tree; Info-tab tables and hint; model × effort split toggles on every by-model surface in the FR-9 inventory.
- **Correction to the requirements:** the dominant level sums `outputTokens` only — `outputTokensFast` is a subset of `outputTokens` (extractor and `cost.ts` invariant), so adding it would double count fast tokens. The dominant level is computed at read time (not stored) and leaves out OTEL-only utility calls (see Architecture decisions).

## Reference

- Requirements: [requirements.md](requirements.md)
- Research: [research/findings-1.md](research/findings-1.md), [research/fr9-surface-inventory.md](research/fr9-surface-inventory.md), [research/model-effort-defaults.md](research/model-effort-defaults.md)
- PoC: `docs/pocs/2026-12-11-1533-per-turn-effort/README.md`

## Architecture decisions

- Per-call attribute ingest follows `usage.speed` in `server/src/logs/claude-extractor.ts`: the per-message map (last line per `message.id`) keeps the level next to `usage`; the same value feeds `callTokens.effort` and nothing else.
- `replaceSessionCallTokens`' equal-length check covers only the per-call number arrays; `effort` is run-length and is validated separately (segment counts sum to the call count, or the key is absent).
- `recomputeSessionCosts` stays the only writer of cost data: for each session it deletes and re-inserts its `session_effort_costs` rows in the same statement batch as the `session_costs` upsert; stale invalidation (`markModelSessionsStale`, sweeper) needs no change because a stale `session_costs` row is recomputed with its child rows. `purgeSessionChildData` deletes the new table's rows like every other session-keyed table.
- Split rule: per-call costs (tier rate per call, fast surcharge and the call's web-search requests) go to that call's level; anything the per-call rows do not cover (no `calls`, no `effort` key, no per-call `webSearchRequests`) goes to `''` (not reported) as `session_costs.cost − Σ per-level`, so the sum is exact by construction. An unpriced session writes rows with tokens and `cost = NULL`.
- Model on child rows is the session's `session_costs.model_id` (the cost pass prices one model per session; `''` when unknown) — kept in the key, as the requirements ask, so a later per-call model needs no schema change; a session that switched models mid-way shows its priced model, as its cost does today. Each surface keeps its current model rule (Executive Summary root `session_stats.model`, list / Spend `main_model`, header first main-thread model) — the level split happens inside the model row; unifying those rules is out of scope.
- Tree split at read time: root rows = lead, descendant rows = subagents (through `descendantSessionsCte`); the old-Claude-Code `GREATEST(transcript, otel)` subagent excess goes to `''`; utility cost is split by `otel_calls.effort` joined on (root session id, `request_id`), no match (incl. utility calls without a request id) → `''`, so such sessions always show a not-reported row in `levels` and in the hint's shares — expected. Transcript level wins when both exist. Per-level sums equal `resolveSessionTotalCost` (main + subagent + utility).
- Dominant level is computed at read time from the tree's child rows (output tokens of transcript calls, lead and subagents), not stored in the recompute pass as the requirements suggest — a subagent recompute never has to touch its root's row; the cost is guarded by the perf gate in Chunk 5. **Deviation:** OTEL-only utility calls are left out of the dominant level (their output tokens are not in the child table; they are small side calls and would otherwise pull every session towards whatever level the utility calls ran at).
- Session-count metrics under a level split fan out (a tree counts once per level it ran at) and the response carries `sessionCountNonAdditive: true`; the client shows the footnote. Same pattern as the existing `attr:` / `tag:` fan-out and Spend's model fan-out.
- Client per-turn / per-subagent icons and the subagent level source are derived from the transcript in `log-parser.ts` / `session-info-derive.ts` with the same `effort → perTurnEffort` fallback; the source comes from the parent `Agent` tool input `effort` linked via `toolUseResult.agentId` (`extractAgentActivations`). Per-level numbers on the Info tab come from the server route, not the transcript.
- Above-default unit is a stream (lead between `/clear`s, each subagent); a stream is marked when any of its calls is above its model's default; the session when any stream is. Unknown level or model without a default → raw value, "default unknown", no mark.
- Unknown level strings are kept as-is end to end (`varchar(64)`), sorted after `max`; the icon shows them with a neutral colour and 5 bars greyed.

Internal contracts (shared between chunks):

- `@loghub/pricing` `effort.ts`:
  - `EFFORT_LEVELS = ['low','medium','high','xhigh','max'] as const`
  - `MODEL_DEFAULT_EFFORT: Record<string, EffortLevel | 'unsupported'>` — rows from `research/model-effort-defaults.md` (Claude Code column), source URLs and check date in a comment; lookup strips a `-YYYYMMDD` suffix.
  - `compareEffort(a: string | null, b: string | null): number` — known order, then unknown strings, then null.
  - `modelDefaultEffort(model: string | null): EffortLevel | null` (null = unknown / unsupported).
  - `isAboveDefault(effort: string | null, model: string | null): boolean | null` (null = cannot tell).
  - `dominantEffort(rows: { effort: string | null; outputTokens: number }[]): string | null` — max output tokens, tie → higher by `compareEffort` (null last).
- `@loghub/pricing` `cost.ts`: `computeCostSplit(tokens: CostTokens & { callGroups?: readonly (string | null)[]; callWebSearch?: readonly number[] }, rates): { total: number; groups: Map<string | null, { calls; input; output; cacheRead; cacheWrite; cost }> }` — `total` equals `computeCostBreakdown(tokens, rates).total`; Σ group cost = total; uncovered remainder in the `null` group.
- `SessionCallTokensColumns` gains `effort?: [string | null, number][]` (run-length, call order) and `webSearchRequests?: number[]`.
- Server SQL helper `treeEffortSplitCtes(rootIdsArray)` → CTE `tree_effort_split(root_id, part, model_id, effort, calls, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost)` with `part ∈ ('lead','subagent','utility','unattributed')` and `effort = ''` for not reported; plus `dominantEffortSql` over it.

## External surface

**API** (all under `/api/v1/repositories`, `/api/v1/teams`, `/api/v1/otel`; auth unchanged — same guards and repo / team access as the existing route):

- **New** `GET :repoId/sessions/:sessionId/effort` (repo read access, as `…/sessions/:sessionId/okf-usage`). Response:
  `{ total: { cost: number|null, calls, outputTokens }, dominantEffort: string|null, levels: [{ effort: string|null, lead: Part, subagents: Part, total: Part }], models: [{ model: string|null, effort: string|null, calls, outputTokens, cost: number|null }], aboveDefault: null | { outputTokens, cost: number|null, outputShare: number, costShare: number|null, levels: string[], streams: [{ kind: 'lead'|'subagent', model, effort, defaultEffort }] } }` where `Part = { calls, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cost: number|null }`. Utility / unattributed cost is folded into the `levels[].total` and a `null`-effort row so `Σ levels.total.cost = total.cost = resolveSessionTotalCost`. Read only from `session_effort_costs`, `session_costs`, `otel_*` — never transcripts. New contract row.
- **Changed** `GET :repoId/sessions` (and team-repo variant): each session row gains optional `effortMix: [{ model: string|null, effort: string|null, outputTokens: number, calls: number }]` (tree, transcript calls) and `dominantEffort: string|null`. Additive; old clients ignore it.
- **Changed** `GET :repoId/analytics/timeline`: `groupBy` also accepts `effort`; then each session is returned as one row per level it ran at, with additive metrics (calls, tokens, cost) split per call and `groupLabel` = level (`null` = not reported), plus `sessionCountNonAdditive: true`. New repeatable filter `effort=<level>` (`effort=none` = not reported) keeps sessions whose `dominantEffort` matches (`effort=none` matches sessions whose dominant level is not reported, including every session with no `session_effort_costs` rows, e.g. ingested before the upgrade); a kept session is returned whole. `groupBy=effort` with an `effort` filter is allowed (unlike branch/user). Without either parameter the response is unchanged.
- **Changed** `GET :repoId/reports/executive-summary`: optional `split=effort` — `modelMix` rows gain `effort: string|null` (cost and sessions per (model, level) inside the root model; sessions fan out) and the payload gains `sessionCountNonAdditive: true`; `topSessions[]` always gains `dominantEffort`. Without `split` the model mix is unchanged.
- **Changed** `GET :repoId/spend`, `GET /teams/:teamId/spend` (and team-repo): optional `split=effort` — Model-slice rows gain `effort: string|null` (lead part by root rows, subagent part by subagent rows, "Utility calls" part by utility effort, OTEL-only trees by `otel_calls.effort`); sessions fan out (already non-additive). `…/spend/sessions?slice=model&key=<model>` gains optional `effort=<level|none>`. `GET :repoId/reports/budget` gains the same optional `split=effort` for its model top slices.
- **Changed** `GET :repoId/otel/facts`, `GET /teams/:teamId/otel/facts`, `GET :repoId/sessions/:sessionId/otel`: `stackBy` also accepts `model_effort` (series key `"<model> · <effort|not reported>"`, from `otel_cost_buckets.effort`); optional `split=effort` makes cost-flow rows carry `effort` and key model nodes by (model, effort). Session OTEL `calls[]` rows always gain `effort: string|null`.
- **Changed** `GET /otel/live`: optional `split=effort` — buckets, top models and flow rows gain `effort: string|null`; without it the payload is unchanged.
- All changes are additive or opt-in; old clients see identical responses. Every changed route gets / updates its row in `server/test/contract/registry/` (`f14`, `f17`, `f20`, `f21`, `f26`, OTEL registry file).

**DB** (migration `0111_effort_level_per_call.sql`, hand-written with `COMMENT ON`, journal + lock, then `db-state-update`):

- New table `session_effort_costs`: `session_id integer NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`, `model_id varchar(255) NOT NULL DEFAULT ''`, `effort varchar(64) NOT NULL DEFAULT ''` (`''` = not reported, as `otel_cost_buckets.effort`), `calls integer NOT NULL DEFAULT 0`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` `bigint NOT NULL DEFAULT 0`, `cost double precision NULL` (NULL = unpriced), `computed_at timestamptz NOT NULL DEFAULT now()`; PK `(session_id, model_id, effort)` (serves the per-session lookup). Empty after migration; a session with no rows reads as one not-reported bucket priced at `session_costs.cost`, so the migration triggers no recompute. Backward compatible: new table only.
- `session_call_tokens.calls` jsonb gains optional keys `effort` (`[[level|null, count], …]`) and `webSearchRequests` (`number[]`); rows without them read as not reported / web search unattributed. No schema change (jsonb).

**Other:**

- No hook change, no OTEL ingest change (level already in `otel_calls.effort` / `otel_cost_buckets.effort`), no config keys, env vars or CLI flags.
- No derived-data version bump (`INGEST_VERSION`, `SESSION_LIST_FLAGS_VERSION`, `OTEL_PROJECTION_VERSION`, `TOOL_USAGE_EXTRACTOR_VERSION`, `WORKFLOWS_VERSION`).
- Shared package `@loghub/pricing` gains exports (`effort.ts`, `computeCostSplit`); internal to this repo.
- User docs (`user-docs/`, regenerated in-app help) gain the effort-level text (FR-8); offline, no external links as the only source.

## Test coverage plan

- **Algorithm:** new doc `docs/knowledgebase/algorithms/effort-level.md` + rows `docs/algorithm-examples/effort-level.json` (level order incl. unknown values, model default lookup incl. date suffix / unsupported / unknown model, above-default, dominant level with ties and not-reported) with one table test in server (`*.algo.spec.ts`) and one in client (`*.algo.test.ts`) — both consume the package. The `computeCostSplit` rows go into the same `effort-level.json` (its own section; doc section "Per-level cost split") — not into `cost-formula.json`, whose flat rows are also run by the hook's plain-JS copy, which has no split: tiers + fast + web search per call land in the call's level, no-`calls` / no-`effort` path → one not-reported group, groups sum to the total.
- **API contract:** new row for `GET …/sessions/:sessionId/effort`; updated rows for the session list, `analytics/timeline` (`groupBy=effort`, `effort` filter), executive summary (`split=effort`), Spend / spend sessions / budget report (`split=effort`), OTEL facts (repo, team, session; `model_effort`, `split=effort`) and `/otel/live` (`split=effort`), each with its SQL oracle asserting per-level sums equal the unsplit totals.
- **Scenario:** a new golden transcript fixture under `tests/golden/` (lead Opus 5.5 at `high` with one `/clear` segment at `medium`, a Haiku subagent spawned with `Agent(effort: "low")`, a workflow-spawned subagent, one call without the field, one unknown level) plus steps in existing scenarios: `s-cost-02` (per-level costs sum to session cost, web search / fast go to the call's level), `s-cost-01` (one total everywhere with split on), `s-sess-01` (Info tab tables + hint), `s-sess-03` (Logs icons, tooltip, no text), `s-sess-04` (Agent Tree icons, source in modal), `s-anlt-01` (group by / filter incl. the output-vs-cache-read dominance case), `s-rept-01` (Executive Summary page + PDF split and footnote), `s-budg-01` (Spend model × effort, sessions fan-out, drill-down), `s-otel-01` (`model_effort` stack, Live split). An existing golden without effort fields asserts "not reported" / no icon.

## Visual/UX notes

- Follow the five wireframes in `wireframes/` (`session-log-effort.svg`, `agent-tree-effort.svg`, `session-info-effort.svg`, `analytics-effort.svg`, `spend-reports-model-effort.svg`); `ui-components` skill applies.
- `EffortIcon`: 5 bars (low = 1 … max = 5) in the level colour; amber dot when above default; `⇣` after a subagent icon when set by parent; faded variant for a session's non-dominant levels; unknown value → neutral grey icon; no icon when not reported and on workflow / group nodes. Tooltip: Level, Model default (or "default unknown"), Calls at this level, Source (set by parent `Agent(effort)` / inherited from session / unknown spawner), Why ("not recorded by Claude Code"), How to change (`/effort`, `effortLevel`, `Agent(effort)`).
- The level never appears as text in Logs rows, list cards, header or tree nodes — only in tooltips, the Agent Tree modal and the tables (Info, Spend, reports, analytics).
- Split toggles: one "Split by effort" toggle per by-model surface, off by default; footnote "Per-level session counts do not sum to the total" wherever a session count is split.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Shared effort rules and cost split | 5 | `@loghub/pricing`; no dependencies |
| 2 | Ingest and schema | 6 | needs 1 (types only) |
| 3 | Cost split in the recompute pass | 5 | needs 1, 2 |
| 4 | Tree split SQL and session effort route | 5 | needs 3 |
| 5 | Session list and analytics timeline API | 5 | needs 4 |
| 6 | Reports and Spend API | 5 | needs 4 |
| 7 | OTEL and Live API | 5 | independent of 3–6; needs 1 |
| 8 | Client effort model and icon in compact views | 6 | needs 1, 5 |
| 9 | Client session Info, Summary and Statistics | 5 | needs 4, 8 |
| 10 | Client analytics, Spend, reports, OTEL and Live | 6 | needs 5–8 |
| 11 | Docs and tests | 5 | last |

### Chunk 1 — Shared effort rules and cost split
Server and client import one definition of level order, model defaults, above-default, dominant level and the per-level cost split.
Where: `packages/pricing/src` (`effort.ts`, `cost.ts`, `index.ts`), `docs/knowledgebase/algorithms/`, `docs/algorithm-examples/`
- [ ] `effort.ts` exports the functions and the `MODEL_DEFAULT_EFFORT` table per Architecture decisions, with rows and source URLs from `research/model-effort-defaults.md`
- [ ] `computeCostSplit` per Architecture decisions reuses the per-call term functions of `computeCostBreakdown`; its `total` equals `computeCostBreakdown(...).total` for every existing `cost-formula.json` row
- [ ] `docs/knowledgebase/algorithms/effort-level.md` + `docs/algorithm-examples/effort-level.json` exist and the new server and client algorithm table tests run their rows green
- [ ] `effort-level.md` / `effort-level.json` describe and cover the per-level cost split (Test coverage plan); `cost-formula.json` is unchanged and its server, client and hook tests still pass
- [ ] package erasable-syntax rules hold (`packages/pricing/README.md`); client and server typechecks pass

### Chunk 2 — Ingest and schema
Every newly ingested session stores its per-call levels.
Where: `server/src/logs/claude-extractor.ts`, `session-stats-writer.ts`, `server/src/database/schema/index.ts`, `server/drizzle/migrations/`, `server/src/sessions/sessions.service.ts`
- [ ] migration 0111 creates the table per External surface → DB, with `COMMENT ON`; journal and lock updated; `db_state.sql` regenerated
- [ ] the extractor yields `effort ?? perTurnEffort` per deduplicated call (last line per `message.id`), run-length `calls.effort` and per-call `calls.webSearchRequests`; a transcript without the fields yields no `effort` key
- [ ] `replaceSessionCallTokens` accepts the run-length key and rejects segments that do not sum to the call count
- [ ] `purgeSessionChildData` deletes `session_effort_costs` rows; no version constant is bumped
- [ ] the new golden fixture (Test coverage plan) exists under `tests/golden/` with its `expected.json`
- [ ] server lint, typecheck and algorithm tests pass

### Chunk 3 — Cost split in the recompute pass
`session_effort_costs` always mirrors `session_costs` for every recomputed session.
Where: `server/src/logs/session-cost/session-cost-writer.ts`, `server/src/logs/cost.sql.ts`
- [ ] `recomputeSessionCosts` writes the session's child rows (delete + insert) with `computeCostSplit`, in the same pass as the `session_costs` upsert; orphan deletion removes child rows too
- [ ] for every recomputed session Σ child `cost` = `session_costs.cost` (or all NULL when unpriced); a session without `calls.effort` gets one `''` row
- [ ] the sweeper (`drainStaleSessionCosts`) refreshes child rows of stale sessions with no extra invalidation code
- [ ] `computeSessionCostBreakdown` / `callRows` ignore the non-numeric `effort` key when counting calls
- [ ] existing `s-cost-01` / `s-cost-02` steps (session totals unchanged) still pass on the dev stand

### Chunk 4 — Tree split SQL and session effort route
One SQL helper gives any session tree's (part, model, effort) split; the Info tab route uses it.
Where: `server/src/logs/` (new `session-effort.sql.ts` next to `session-tree-cost.sql.ts` / `otel-cost.sql.ts`), the repositories controller / a small service
- [ ] `treeEffortSplitCtes` and `dominantEffortSql` per Architecture decisions; Σ cost over a root's rows equals that root's `resolveSessionTotalCost`
- [ ] utility cost is split by `otel_calls.effort` on (root id, `request_id`) without changing `utility_costs`; old-CC subagent OTEL excess and unmatched utility land in `''`
- [ ] `GET …/sessions/:sessionId/effort` returns the shape in External surface, with `aboveDefault` from `isAboveDefault` per stream
- [ ] the route reads no `logs` body, `session_call_tokens` at request time
- [ ] contract-registry row for the new route; `s-cost-02` / `s-cost-01` steps (per-level costs from the route sum to the session cost; web search / fast in the call's level; one total everywhere) pass

### Chunk 5 — Session list and analytics timeline API
List rows carry the level mix; analytics groups and filters by level.
Where: `server/src/logs/repositories.controller.ts` (session list, `analytics/timeline`), analytics SQL helpers
- [ ] session list rows carry `effortMix` and `dominantEffort` per External surface
- [ ] `analytics/timeline` accepts `groupBy=effort` and the `effort` filter per External surface; per-level rows of a session sum to its unsplit row
- [ ] the dominant-level filter matches by output tokens (a session mostly cache-read at `high` but mostly output at `medium` matches `medium`)
- [ ] contract rows updated for both routes
- [ ] `npm run perf` shows the session list and `analytics/timeline` (with and without the `effort` filter) at most 20 % slower than before (read-time dominant level over the tree)

### Chunk 6 — Reports and Spend API
Every server-side by-model breakdown can split each model by level.
Where: `server/src/logs/reports/executive-summary.service.ts`, `server/src/logs/budgets/spend.service.ts`, `spend-read.sql.ts`, their controllers
- [ ] Executive Summary `split=effort` per External surface; per-(model, level) costs sum to the unsplit per-model costs; sessions fan out with `sessionCountNonAdditive`
- [ ] Spend and Budget report `split=effort` per External surface, for hook trees and OTEL-only trees; per-level rows sum to the unsplit model rows; "Not reported" stays consistent
- [ ] `spend/sessions` accepts `effort` with `slice=model`
- [ ] contract rows updated (`f21`, `f26`)
- [ ] `s-rept-01` / `s-budg-01` API-level steps for the split and the fan-out pass

### Chunk 7 — OTEL and Live API
OTEL-based surfaces offer model × effort.
Where: `server/src/logs/otel/` (facts controllers, `otel-facts-read.sql.ts`, `otel-live-read.sql.ts`, `otel-live.reader.ts`)
- [ ] `stackBy=model_effort` on repo, team and session OTEL facts per External surface
- [ ] `split=effort` on cost-flow rows and on `/otel/live` (buckets, top models, flows) per External surface; unsplit payloads unchanged
- [ ] session OTEL `calls[]` rows carry `effort`
- [ ] `s-otel-01` API-level steps for `model_effort` and `split=effort` pass
- [ ] contract rows updated

### Chunk 8 — Client effort model and icon in compact views
Logs rows, session list cards, header and Agent Tree show the level icon with tooltip.
Where: `client/src/viewer/pages/repository/session-log/` (`types.ts`, `log-parser.ts`, `PromptTurnHeader.tsx`, `AgentActivationItem.tsx`), `charts/agent-tree/`, `session-list/session-list-helpers.tsx`, `SessionDetailHeader.tsx`, a new shared `EffortIcon` component, `client/src/viewer/api.ts`
- [ ] the parser records `effort ?? perTurnEffort` per assistant event and per turn / `/clear` segment / subagent, and the subagent source (set by parent incl. `lower` / `higher`, inherited, unknown spawner)
- [ ] `EffortIcon` renders the states in Visual/UX notes, with the tooltip fields
- [ ] Logs turns and subagent rows show the icon (above-default dot, `⇣`), no level text in rows
- [ ] session list card shows the dominant icon plus faded others from `effortMix`; header shows one icon per model after the model name, from the same transcript parse as the Logs rows (the session-list `effortMix` only drives the list card)
- [ ] Agent Tree nodes show the icon after the model; tooltip and detail modal show Effort and Effort source; workflow / group nodes show none
- [ ] `s-sess-03` (Logs icons, tooltip, no text) and `s-sess-04` (Agent Tree icons, source in modal) steps pass; client lint, typecheck and algorithm tests pass

### Chunk 9 — Client session Info, Summary and Statistics
The Info tab shows the level mix, cost by level, model × effort and the hint.
Where: `client/src/viewer/pages/repository/session-log/` (`SessionInfoTab.tsx`, `SessionInfoTokensCostSection.tsx`, `session-info-derive.ts`, `summary/`, `usage/SessionIterationsDrilldown.tsx`), header cost tooltip
- [ ] Info tab shows the per-level table (calls, output tokens, cost; lead / subagents) and the model × effort table from the session effort route; totals equal the session total shown today
- [ ] Info tab shows the above-default hint (numbers from `aboveDefault`, fixes named) only when `aboveDefault` is set
- [ ] the header cost tooltip lists cost per level
- [ ] Summary "Cache & models" shows the per-model level mix; the Statistics iterations drill-down shows the icon per call
- [ ] `s-sess-01` steps (Info tables, hint, totals) pass

### Chunk 10 — Client analytics, Spend, reports, OTEL and Live
Every by-model surface in `research/fr9-surface-inventory.md` (A) can split by effort.
Where: `client/src/viewer/pages/repository/analytics/`, `pages/spend/`, `reports/` (Budget, Executive Summary + PDF), `repository/otel/`, `teams/otel/`, `session-log/otel/`, `live/`
- [ ] Sessions analytics offers group by effort and an effort filter (with "not reported"), state in the URL, per `analytics-effort.svg`
- [ ] Spend Model slice, its drill-down and the Budget report show model × effort rows with the session-count footnote
- [ ] Executive Summary page and PDF show model × effort in both model-mix charts with the footnote; Top 5 shows the dominant icon
- [ ] repo, team and session OTEL tabs offer the `model_effort` stack and the flow split; the session OTEL calls list shows the icon
- [ ] Live "Calls and cost by model", Top models and the flow sankey offer the split
- [ ] `s-anlt-01`, `s-rept-01`, `s-budg-01`, `s-otel-01` UI steps pass; visual check of each changed surface (`use-playwright`)

### Chunk 11 — Docs and tests
Users can read what the level is; the change is covered by the three allowed test kinds.
Where: `user-docs/` (cost, session log, OTEL tab), `docs/knowledgebase/` (`llm-call-math.md`, `session-metrics-scope.md`, `otel-tabs.md`, `budgets.md`, `executive-summary-report.md`, `server-endpoint-map.md`, index), `tests/golden/`, `tests/scenarios/`
- [ ] user docs explain the level, its sources (`/effort`, `effortLevel`, `Agent(effort)`, env var), that Log Hub cannot tell why a session started at a level, and the "not reported" case; `npm run build:help` regenerates help
- [ ] KB articles describe `session_effort_costs`, the split rule, the read helper and the new/changed routes
- [ ] verification only (steps were added in Chunks 2–10): the full scenario run passes with every step listed in Test coverage plan
- [ ] an existing golden without effort fields shows "not reported" and no icon
- [ ] full health set passes (`adlc-lh:check-health` final run)
