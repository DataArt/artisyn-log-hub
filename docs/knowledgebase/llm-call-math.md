---
type: "Reference"
title: "LLM Call Math"
description: "Token counting and cost formulas: TokenBreakdown fields, computeCost, vision tokens, pricing rates, cache cost rules, and display helpers."
tags:
  - tokens
  - cost
generated: { by: "claude-code", at: "2026-12-29T22:23:00+04:00" }
---

# LLM Call Math

Reference for all token counting, cost calculation, and related formulas used across the
codebase. Read this before adding any new pricing, token-display, or cost-aggregation logic.

For the bytes→tokens heuristic specifically, see [`token-byte-ratio.md`](token-byte-ratio.md).

---

## 1. Token Breakdown

Every assistant turn reports four token counters from the Claude API, plus the TTL split of the
cache-write counter and the three billing inputs:

| Field | Meaning |
|---|---|
| `input` | Prompt tokens billed at input rate — the **grand total**, fast tokens included |
| `output` | Completion tokens billed at output rate — the **grand total**, fast tokens included |
| `cacheRead` | Tokens served from prompt cache (billed at cache-read rate) |
| `cacheWrite` | Tokens written into the prompt cache — the total of the two TTL buckets below |
| `cacheWrite5m` | The part of `cacheWrite` written with the **5-minute** TTL (billed at 1.25× base) |
| `cacheWrite1h` | The part of `cacheWrite` written with the **1-hour** TTL (billed at 2× base) |
| `webSearchRequests` | `usage.server_tool_use.web_search_requests` — billed **per request**, not per token |
| `inputFast` | **Subset of** `input` billed in fast mode (`usage.speed === 'fast'`) |
| `outputFast` | **Subset of** `output` billed in fast mode |

**Client type:** `TokenBreakdown` in `client/src/viewer/pages/repository/session-log/types.ts`  
**Raw API type:** `TokenUsage` (snake_case field names) — same file, used as the on-wire format;
carries `cache_creation`, `server_tool_use` and `speed`.
**Server twin:** `session_stats`'s `input_tokens` / `output_tokens` / `cache_read_tokens` /
`cache_write_5m_tokens` / `cache_write_1h_tokens` / `web_search_requests` / `input_tokens_fast` /
`output_tokens_fast`, extracted by `extractClaudeStats()` in `claude-extractor.ts`.

All three billing-input fields are **required** `number`s on `TokenBreakdown`, for the same reason the TTL
pair is: an optional field is a field some construction site will forget, and a forgotten field
reads as a genuine zero. Every fold site in `log-parser.ts` — the main-session assistant events, the
sub-agent `toolUseResult.usage` fold and the workflow `session_stats` fold — must populate them.

### Fast mode is a subset, so cost is a surcharge

`inputFast` / `outputFast` are **not** additional tokens: `input` and `output` keep their existing
"everything" semantics, so `fast + standard = input` by construction and nothing that already reads
`input` shifts. Consequently fast mode is priced as a *surcharge on the grand total*:

```
(total − fast)·r + fast·M·r  ≡  (total + fast·(M − 1))·r
```

which at `M = FAST_MODE_MULTIPLIER = 2` is `(total + fast)·r`. Writing it as
`total·r + fast·M·r` would double-bill every fast token. Only input and output are speed-split —
there is no fast-mode cache or web-search rate. `usage.speed` absent or `'standard'` → 0.

### Cache-write TTL split (one rule, both sides)

`cacheWrite5m` / `cacheWrite1h` are **required** `number`s, not optional, so the invariant

```
cacheWrite5m + cacheWrite1h === cacheWrite
```

is structurally guaranteed at every construction site rather than merely asserted in a test.

The bucketing rule is the same client-side and server-side:

- when `usage.cache_creation` is present, take `ephemeral_5m_input_tokens` and
  `ephemeral_1h_input_tokens` from it;
- when `usage.cache_creation` is **absent** (older transcripts), all
  `cache_creation_input_tokens` go to the **5m** bucket.

The same fallback applies to the sub-agent `toolUseResult.usage` fold and the workflow
`session_stats` fold, so the invariant holds at turn, session and aggregate level.

| Side | Where |
|---|---|
| Client | `splitCacheWrite()` in `log-parser.ts`; `TokenUsage.cache_creation` in `types.ts` |
| Server | `splitCacheCreationTokens()` in `claude-extractor.ts`; persisted to `session_stats.cache_write_5m_tokens` / `cache_write_1h_tokens` |

Pricing **is** split by TTL: `model_pricing.price_cache_w_5m` (1.25× base) and
`price_cache_w_1h` (2× base) are priced against the two token buckets separately. The deprecated
flat `price_cache_w` has no readers left. See `db-tables.md` § `model_pricing`.

The **context token count** for a turn is the sum of the input-side fields:

```ts
// log-parser.ts
function sumCtxTokens(usage: TokenUsage | undefined): number | null {
  if (!usage) return null;
  return (
    (usage.input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0)
  );
}
```

Context tokens do **not** include `output_tokens` — the model hasn't generated those yet when
the input is counted.

**Context window size displayed in UI:** the per-turn "tokens left" figure is the session model's
`model_pricing.context_length` (served as `contextLength` by `GET /api/v1/model-pricing`) minus the
turn's context tokens. A model with no `context_length` falls back to `DEFAULT_MAX_CONTEXT_TOKENS = 200_000`
(`client/src/viewer/pages/repository/session-log/PromptTurnTokenMetrics.tsx`).

---

## 2. Cost Calculation

### The canonical formula (one contract, every surface)

Every cost site — SQL or TypeScript, server or client, turn-level or session-level — computes
exactly this. Do not write a variant; call one of the two implementations below.

```
F = FAST_MODE_MULTIPLIER − 1                       // 1 today

cost = (input  + inputFast  × F) / 1e6 × priceIn
     + (output + outputFast × F) / 1e6 × priceOut
     +  cacheRead               / 1e6 × priceCacheR
     +  cacheWrite5m            / 1e6 × priceCacheW5m
     +  cacheWrite1h            / 1e6 × priceCacheW1h
     +  webSearchRequests             × priceWebSearch      // per REQUEST, not per 1e6
```

Two invariants make the shape non-obvious, and both are load-bearing:

- `cacheWrite5m + cacheWrite1h = cacheWrite`, so the formula must **never** also carry a
  `cacheWrite × priceCacheW` term — that would bill every cache write twice. The deprecated flat
  `price_cache_w` column has no readers left.
- `inputFast` / `outputFast` are subsets, hence the surcharge form (§ 1).

**Prompt-length tiers (per-call path).** A `model_pricing` row may carry `tiers` (§ 3): rate sets
that apply to a call whose prompt exceeds a threshold (e.g. Haiku 5.5 above 200K prompt tokens).
A tier is chosen **per call**, never per session, so a session cannot be priced from its
aggregates alone once tiers exist:

```
for each call c (one deduplicated assistant usage, keyed by message.id, fallback uuid):
  P = input + cacheRead + cacheWrite5m + cacheWrite1h          // prompt size of the call
  r = rates of the LAST tier with P > aboveTokens (strict), else the base rates
  cost_c = (in + inFast·F)/1e6·r.in + (out + outFast·F)/1e6·r.out
         + cr/1e6·r.cr + w5/1e6·r.w5 + w1/1e6·r.w1
session cost = Σ cost_c + webSearchRequests × base.priceWebSearch   // web search: base rate only
```

The per-call path runs only when per-call tokens exist **and** the row has non-empty `tiers`;
otherwise the aggregate formula above runs at base rates. Both give the same number for a model
without tiers. The breakdown terms (`input`, `output`, `cacheRead`, `cacheWrite5m`,
`cacheWrite1h`, `webSearch`, `fastSurcharge`) are summed per call at the chosen rates and
already add up to the total; `tierDelta` (total − the same tokens at base rates) is informational
and is never added as a summand. This contract is implemented once in `@loghub/pricing`
(`packages/pricing/src/cost.ts`, used by both server and client) plus the hook's plain-JS copy,
all checked by the same table (`algorithms/cost-formula.md`).

Worked checks: 1 000 000 Opus-5 **1h** cache-write tokens → `1e6/1e6 × 10.00 = $10.00`, not the
`$6.25` a flat cache-write rate would produce. An all-fast Opus-5 turn of N input tokens →
`(N+N)/1e6 × 5 = N/1e6 × 10`, i.e. the $10/$50 fast rate.

**Unpriced models yield `null`, never `0`.** Both implementations return `null` when no
`model_pricing` row matches, and every caller keeps its own guard around the expression (a scalar
`SELECT` wants `NULL`; a rollup `SUM` wants `0.0` for the unpriced member so its priced siblings
still add up). For the stored cost (`session_costs`, below) "unpriced" is `sc.cost IS NULL`, and a
missing `session_costs` row counts as unpriced too. A fake `$0.00` is indistinguishable from a genuinely free session — which is exactly
why `costUnavailableReason: 'unknown-model'` exists on the API rows (`client/src/models/repositories.ts`) and why
`NoPricingBadge` replaces the figure in the UI. Derive that flag from the same value that produced the cost (`sc.cost IS NULL` for stored
readers, `model_id IS NULL` for a live lookup), so the two can never contradict each other.

### Server-side — `server/src/logs/cost.sql.ts` (adapter over `@loghub/pricing`)

The formula itself is defined once, in `packages/pricing/src/cost.ts` (`computeCostBreakdown`,
`pickCallRates`, `promptTokens`, `FAST_MODE_MULTIPLIER`), shared by the server and the client — see
[repo-local-packages.md](repo-local-packages.md). It lives in one place because hand-copied expressions drift: when it was copied into **eleven** expressions across six files,
a flat cache-write rate survived the TTL token split, since fixing one copy left the others
contradicting it on screen. All eleven now call this module, which in turn calls the package.

| Export | Use |
|---|---|
| `sessionCostSql({ stats, pricing })` | The aggregate formula at base rates (session costs themselves are read from `session_costs`). The cost expression as a Drizzle `SQL` fragment, built from two aliases. Returns a bare arithmetic expression — no `CASE`, no outer `COALESCE`, no alias — so it drops into a `SELECT`, a `SUM(...)` or a `GROUP BY` unchanged. Every token column is `COALESCE(…, 0)`-guarded, because a `LEFT JOIN`ed row or an empty CTE yields `NULL` and one `NULL` term nulls the whole sum |
| `callTierRatesSql(call, pricing)` / `tieredCallCostSql({ call, pricing, tier })` | The SQL form of the per-call rule (`pickCallRates`) for ONE call row, used by `utilityCostsCte`: the lateral picks the tier with the largest `aboveTokens` strictly below the call's prompt (`input + cache read + cache write 5m + 1h`) from `pricing.tiers` (no row → base rates); the cost expression applies those rates (`COALESCE(tier.price_*, pricing.price_*)`), fast surcharge as in `sessionCostSql`, web search always at base. Without tiers it equals `sessionCostSql` |
| `pricingColumnsSql()` | The `DISTINCT ON (model_id)` select list for a `model_pricing` lookup — all six rates `::float`-cast, `tiers`, `effective_from`, `source`, plus `model_id` for the `p.model_id IS NULL` → `pricing_missing` guard. The caller supplies only the `WHERE` / `ORDER BY` |
| `computeSessionCostBreakdown(tokens, pricing)` | Thin adapter over the package's `computeCostBreakdown`: `{ cost, terms, tierDelta }`, or `null` when unpriced. Converts Postgres numerics to numbers and the columnar `SessionCallTokens` to `CallTokens[]` rows; the package takes the per-call path when calls are present and `pricing.tiers` is non-empty, the aggregate path otherwise (tier choice: the package's `pickCallRates`) |
| `computeSessionCost(tokens, pricing)` | `computeSessionCostBreakdown(...)?.cost ?? null`. Accepts both raw shapes Postgres produces (`bigint`/`numeric` as strings, `::float` as numbers); `pricing == null` → `null` |
| `FAST_MODE_MULTIPLIER` | `2`, re-exported from `@loghub/pricing` (used here by `sessionCostSql`). Written in the general `M`-form everywhere, so a future change is one edit in the package plus one in the hook's copy |

The `stats` alias must expose `session_stats`' column names (`input_tokens`, `output_tokens`,
`cache_read_tokens`, `cache_write_5m_tokens`, `cache_write_1h_tokens`, `web_search_requests`,
`input_tokens_fast`, `output_tokens_fast`), so the raw-JSONB CTEs in `repositories.controller.ts`
alias their aggregates to exactly those names.

### Stored session cost — `session_costs`

A session's computed cost is **computed once and stored**, because the per-call tier path needs
per-call tokens that SQL readers cannot cheaply price. Readers never re-price a session.

- **Per-call tokens.** `extractClaudeStats` (`claude-extractor.ts`) fills `callTokens` — one entry
  per deduplicated assistant usage, the same entries that sum to the `session_stats` totals.
  `replaceSessionCallTokens()` (`session-stats-writer.ts`) stores them columnar in
  `session_call_tokens.calls`.
- **Writer.** `recomputeSessionCosts(db, ids)` (`logs/session-cost/session-cost-writer.ts`) is the
  only runtime writer: it loads `session_stats`, `session_call_tokens`, the top ancestor's price
  date and the `model_pricing` row in force, prices with `computeSessionCostBreakdown` and upserts
  `cost` plus the eight term columns. Every `session_stats` upsert path (upload, import merge,
  recompute-all) calls it in the same transaction; the re-extraction of a tree calls it once for all
  the sessions it processed.
- **Invalidation.** A pricing write (`writeEffectivePrices`) marks the affected rows `stale` through
  `markModelSessionsStale()` (`model-pricing/session-cost-invalidation.ts`, no `logs/` imports);
  a new row or a changed `price_date` marks the session's descendants stale. The sweeper
  `SessionCostRecomputeService` drains stale rows in batches of 500 (`FOR UPDATE SKIP LOCKED`)
  every `SESSION_COST_RECOMPUTE_INTERVAL_MS` (default 10 s) and on `notifySessionCostsStale()`;
  `SESSION_COST_RECOMPUTE_INLINE=true` makes that notify await the drain (contract stand).
- **Backfill.** Migration `0074` wrote one row per existing `session_stats` row with a frozen copy
  of the aggregate formula (no per-call rows for old sessions, tier delta 0).

Reader rules: own cost is `sc.cost`, unpriced is `sc.cost IS NULL` (a missing row too); a
sub-agent rollup is `COALESCE(SUM(sc.cost), 0.0)` over `descendant_sessions` with the existing
`EXISTS(claude/claude-subagent log)` guard. Readers: `repositories.controller.ts` (sessions list,
sub-agent rollup, session stats, branches/timeline), `reports/executive-summary.service.ts` (own +
sub-agent), `reports/attribution-breakdown.service.ts` (own + sub-agent),
`reports/cache-read-ratio.service.ts` (the `cost_cache_read` and `cost_cache_write_5m +
cost_cache_write_1h` terms, own + descendants), `analytics/active-sessions.service.ts` (the
shared `loadTreeCostRows` / `readTreeCost` of `session-tree-cost.sql.ts`, like the list),
`turn-end-cost-advisor.service.ts` (tree members) and `sessions/sessions.service.ts` (the
delete-time audit row, read before the purge). **Adding a hand-written session cost expression
next to these is a review-blocking defect.**

### Per-effort-level split — `session_effort_costs`

Task `2026-12-11-effort-level-per-call` (migration `0111`). The level a call ran at is an
**attribution dimension, never a rate**: it moves cost between buckets, it never changes it. The
rules (level order, per-model defaults, above-default, dominant level, `computeCostSplit`) are in
[algorithms/effort-level.md](algorithms/effort-level.md); this is how they are stored and read.

- **Ingest.** `extractClaudeStats` keeps `effort ?? perTurnEffort` per deduplicated assistant
  message (last line per `message.id`, next to `usage.speed`) and writes it into
  `session_call_tokens.calls` as the optional run-length key `effort: [[level|null, count], …]`
  (call order) plus a per-call `webSearchRequests: number[]`. `replaceSessionCallTokens` checks
  only the per-call number arrays for equal length; `effort` is valid when its counts sum to the
  call count, otherwise it is dropped. No `INGEST_VERSION` bump, no backfill: sessions ingested
  before the upgrade have no `effort` key and read as "not reported".
- **Table.** `session_effort_costs (session_id, model_id, effort)` PK; `model_id` is the
  session's priced `session_costs.model_id` (`''` unknown), `effort` `varchar(64)` with `''` = not
  reported (as `otel_cost_buckets.effort`; unknown strings kept as-is); `calls`, the four token
  columns and `cost` (`NULL` = unpriced).
- **Writer.** `recomputeSessionCosts` is the only writer: for every session of the batch it
  deletes and re-inserts its rows in the same pass as the `session_costs` upsert, from
  `computeCostSplit` over the same tokens and rates. Stale invalidation needs nothing new — a
  stale `session_costs` row is recomputed with its child rows. `purgeSessionChildData` deletes
  them; `ON DELETE CASCADE` covers the rest.
- **Split rule.** Per-call cost (tier rate of the call, fast surcharge, the call's web-search
  requests) goes to the call's level; whatever the per-call rows do not cover (no `calls`, no
  `effort` key, no per-call `webSearchRequests`) goes to `''` as `session_costs.cost − Σ
  per-level`, so Σ rows = `session_costs.cost` by construction. A session with **no rows** (cost
  computed before `0111`) reads as one `''` row at `session_costs.cost`.
- **Tree read helper.** `treeEffortSplitCtes(rootIdsArray)` (`logs/session-effort.sql.ts`, after
  `descendantSessionsCte` and `treeCostCtes` in the same `WITH RECURSIVE`) yields
  `tree_effort_split(root_id, part, model_id, effort, calls, …tokens, cost, session_row_id)` with
  `part` = `lead` (root rows), `subagent` (descendant rows), `unattributed` (the old-Claude-Code
  sub-agent OTEL excess of `selectSubagentCost`, always `''`) and `utility` (the root's utility
  calls priced as `utilityCostsCte`, levelled by `otel_calls.effort` joined on request id; no
  match or no request id → `''`). Σ cost per root = `resolveSessionTotalCost`. The transcript
  level wins; only utility calls take the OTEL level. Wrappers: `loadTreeEffortSplit`,
  `treeEffortMixSql` / `readEffortMix` (list `effortMix`), `dominantEffortSql` /
  `loadTreeDominantEffort` (dominant level over transcript output tokens, lead + sub-agents,
  computed at read time, utility calls excluded).
- **Readers.** Session effort route (`SessionEffortService` / `buildSessionEffortView`), session
  list (`effortMix`, `dominantEffort`), `analytics/timeline` (`groupBy=effort` via
  `splitTimelineByEffort` in `logs/timeline-effort-split.ts`, `effort=` filter on the dominant
  level), Executive Summary and Spend / Budget report (`split=effort`). None reads transcripts or
  `session_call_tokens` at request time. OTEL and Live read the level straight from
  `otel_calls.effort` / `otel_cost_buckets.effort`.
- **Fan-out.** Under a level split a session counts once per level it ran at; responses carry
  `sessionCountNonAdditive: true` and the client prints the footnote. Costs always add up.

### Two cost sources: computed vs. telemetry

Every session has up to two independent cost figures:

- **Computed cost** — the formula above, over `session_stats`' token columns.
- **Telemetry cost** — `session_stats.telemetry_cost`, micro-USD, denormalized at OTEL
  ingest time from `SUM(logs_otel.cost_usd_micros)` (in the same transaction as the chunk write,
  under a `SELECT ... FOR UPDATE` lock so concurrent chunk uploads can't lose an update — see
  `db-tables.md`'s `logs_otel` section). `NULL` means no telemetry signal: no `claude-otel` chunk
  was ever ingested for the session, or the recomputed sum was exactly 0 (indistinguishable from
  "hasn't seen a billable record yet"). Readers test `IS NOT NULL`, never `<> 0`. Recorded only on
  the **root** session and already covers its whole in-process descendant tree — never add a
  separately-computed sub-agent rollup on top of it for that root.

`otel-cost.sql.ts#otelCostsCte()` is the one CTE that reads `telemetry_cost` (joined on root
session ids only); every one of its callers gets the telemetry side for free: the sessions list,
the session-detail stats route, the executive summary and `active-sessions.service.ts`. No reader anywhere parses `logs.body` or `logs_otel` for
cost — the `otel-summary` JSONB body written to `logs.body` at ingest is write-only redundant
storage, kept only for the OTEL UI-invisibility guarantee (see `db-tables.md`'s `logs` section).

**Log Hub's price is the source of truth.** The shown session cost is always the computed one,
complete or not at all: `resolveSessionTotalCost(parts)` (`otel-cost.sql.ts`) returns
`mainCost + subagentCost + utilityCost`, or `null` as soon as the root, a sub-agent with a
transcript or a utility call has a model with no price in Log Hub. Nothing is substituted — the
telemetry cost never stands in for it (Claude Code prices a model it does not know, e.g.
`claude-haiku-5-5`, at another model's rates and reports that number with no marker), and no
other model's price stands in for an unknown one. Telemetry stays a cross-check:
`otelComputedDiscrepancy()` drives the session-header warning icon (whose hint names both
numbers and the likely causes) and `costMismatch()` the tooltip mismatch line. Every cost surface
(sessions list and header, timeline, executive summary, attribution breakdown, turn-end advisor,
delete-time audit row) loads the parts through `session-tree-cost.sql.ts` (`treeCostCtes` /
`loadTreeCostRows` + `readTreeCost`), so they cannot disagree. Algorithm and worked examples:
[algorithms/otel-cost-selection.md](algorithms/otel-cost-selection.md).

**Exception — sub-agents of an old Claude Code (task `2026-11-03-otel-cost-attribution`, FR-6).**
Before Claude Code `2.1.307` (`OTEL_SUBAGENT_COST_FIX_VERSION`) a sub-agent's transcript can miss
API calls, so its computed cost is too low. For such a sub-agent `treeCostCtes`
(`tree_subagent_rows` → `tree_subagent_costs`) takes `GREATEST(COALESCE(transcript cost, 0),
OTEL cost)`, where the OTEL cost (`subagentOtelCostSql`, `otel-cost.sql.ts`) is the sum of the
root's projected `otel_calls.cost_usd_micros` with `agent_id` = the sub-agent's `session_id`
without `agent-` (index `idx_otel_calls_session_agent_event_time`). The version is the sub-agent's
`session_stats.claude_version`, else `claude_version_otel`; an unknown or unparsable version, a
version ≥ `2.1.307` or no matching call keeps the transcript cost. An OTEL cost also prices a
sub-agent whose model has no Log Hub price (it is then not "pricing missing"). The root's own
cost and utility calls never take OTEL. Pure twin with algorithm rows: `selectSubagentCost`
(rule 5 of `otel-cost-selection.md`). This raises historical totals of old-CC sessions with OTEL
data on every `treeCostCtes` surface; `costBreakdown.subagentCostFromOtel` and the
per-sub-agent `subagentStats[*].otelCostUsd` of `/logs` (`selectSubagentStats`) tell the UI, which
shows "from OTEL" / "Sub-agents (from OTEL)". The discrepancy and mismatch checks keep comparing
full totals.

### Utility calls (calls no transcript records)

The OTEL exporter meters **every** API call the Claude Code process makes, including side calls
that never appear in any transcript: title generation, summarisation, prompt suggestions, haiku
classifier calls and so on. These are **utility calls**. Before they were priced, the calculated
cost was structurally below the telemetry total for every session with telemetry.

**Storage.** At OTEL ingest `summarizeOtelChunk()` (`otel-chunk.ts`) emits one `OtelApiCall` per
`claude_code.api_request` record, upserted into `otel_api_calls` on `(session_id, call_key)` in
the same transaction as the `logs_otel` row (so re-ingesting a chunk never duplicates calls).
`call_key` is the call's `request_id`, or `<chunkKey>:<1-based line index>` when the record has
none. Columns are named after `session_stats` (`cache_creation_tokens` → `cache_write_5m_tokens`,
because telemetry has no TTL split; `speed='fast'` copies the totals into `input_tokens_fast` /
`output_tokens_fast`), so the SQL cost expressions price a call row unchanged. The transcript side is
`session_request_ids`: the distinct `requestId` of every `assistant` line, rewritten
(delete-then-insert) by `replaceSessionRequestIds()` in `session-stats-writer.ts` next to each
`upsertSessionStatsRow` call. Both tables are in `db-tables.md`.

**Classification — `request_id` first.** `utilityCostsCte(rootIdsArray)` in `otel-cost.sql.ts`
marks a call row of root R as utility when its `request_id` is NULL or is not in
`session_request_ids` for **any** session of R's `descendant_sessions` tree (depth 0 included).
`query_source` alone cannot decide it: `sdk` is the main thread under `claude -p` but a utility
haiku call in interactive sessions. Only when the whole tree has no `session_request_ids` rows (old
transcripts without `requestId`) does the CTE fall back to `query_source`: a call is utility
unless its source is in `TRANSCRIPT_QUERY_SOURCES` (`repl_main_thread`, `sdk`) or starts with
`TRANSCRIPT_QUERY_SOURCE_PREFIX` (`agent:`). Those values are always bound as SQL parameters.

**Pricing — per call, tiered.** Each utility call is priced at the call's own model, as of the
**root's** price date (below), with the same prompt-length tier rule as `pickCallRates`: prompt =
`input + cache read + cache write 5m + 1h` of the row, the tier with the largest `aboveTokens`
strictly below it, else the base rates; web search at base (`callTierRatesSql` +
`tieredCallCostSql` in `cost.sql.ts`). An unpriced model contributes 0, sets
`utility_pricing_missing` and adds its id to `utility_unpriced_models` — the session's shown cost
is then `null` (above). The CTE yields one row per root that has calls; roots without telemetry
have no row and callers `COALESCE` the utility cost to 0. It needs a `descendant_sessions` CTE
over the same roots earlier in the `WITH`.

**The OTEL tabs use the same rule, in TypeScript (2026-10-30).** The OTEL tabs' "hidden" calls are
the utility calls above, decided per call by `classifyOtelCall` (`server/src/logs/otel/otel-classify.ts`)
into `main` / `subagent` / `hidden` and stored in `otel_calls.structure`: `request_id` in the
tree's `session_request_ids` → visible (`subagent` for a sub-agent transcript or an `agent:`
source); otherwise the same `TRANSCRIPT_QUERY_SOURCES` / `agent:` fallback applies while the tree
has no request ids **or** the call is still provisional (its transcript has not arrived yet);
otherwise `hidden`. Once no call is provisional, the hidden set equals what `utilityCostsCte`
classifies as utility. The OTEL tabs show Claude Code's own `cost_usd`, never the Log Hub price
computed here. Details, the reclassification queue and the algorithm doc:
[`otel-tabs.md`](otel-tabs.md) § "Call structure" and `algorithms/otel-facts.md`.

### `costBreakdown` and `totalCost`

The sessions list (`GET /repositories/:repoId/sessions`, including `?branch=`) sends a
non-optional `costBreakdown` per session (`CostBreakdown` in `otel-cost.sql.ts`, mirrored in
`client/src/models/repositories.ts`):

| Field | Meaning |
|---|---|
| `mainCost` | Root session's own stored cost; `null` when the main model is unpriced |
| `subagentCost` | Stored costs of the priced descendants with a transcript (0 without sub-agents); for an old-CC (< 2.1.307) sub-agent the larger of that and its OTEL cost (FR-6, above) |
| `utilityCost` | `utilityCostsCte` total (0 without telemetry) |
| `calculatedCost` | `resolveSessionTotalCost`: `mainCost + subagentCost + utilityCost`, or `null` when any part is unpriced |
| `telemetryCost` | The root's `session_stats.telemetry_cost` in USD; `null` without telemetry |
| `mismatch` | `costMismatch(telemetryCost, calculatedCost)` |
| `utilityPricingMissing` | At least one utility call's model has no price |
| `subagentPricingMissing` | At least one sub-agent's model has no price (added later; optional for consumers) |
| `unpricedModels` | The model ids with no price in Log Hub, root + sub-agents + utility calls, sorted (added later; optional) |
| `subagentCostFromOtel` | Some sub-agent's cost in `subagentCost` was taken from OTEL (FR-6; added later; optional) |

`totalCost` = `computedCost` = `calculatedCost`. `costUnavailableReason` is `'unknown-model'`
exactly when it is `null` because some model is unpriced; the client then shows `$???` with a
hint naming `unpricedModels` and how to fix it (Admin → Model Pricing → Fetch Anthropic prices
now, or set a price). The timeline rows and the executive summary's `topSessions` carry the same
`unpricedModels` list. Only the surfaces that explain cost (Summary tile, list cell and its
popover, Info tab) render `costBreakdown`, through the client `CostReconciliation` component.
Per-turn and Call Tree costs stay client-calculated.

**Mismatch tolerance.** `costMismatch()` is `true` only when both sides are non-null and
`|calculated − telemetry|` reaches **both** `COST_MISMATCH_TOLERANCE_USD` (`0.5`) and
`COST_MISMATCH_TOLERANCE_RATIO` (`0.01`) × telemetry. The 1% part absorbs the known utility-call
residual: OTEL reports only a total `cache_creation_tokens`, so utility calls are priced at the
5m write rate even when part of the write was 1h (cents per session). It is independent of the
relative `OTEL_DISCREPANCY_THRESHOLD` flag and is exposed only as `costBreakdown.mismatch`.

The branches route's per-branch `total_cost` is the sum of the roots' own stored `session_costs.cost`
(never the OTEL figure since 2026-10-26). It does **not** add sub-agents or utility calls (a
known gap, pinned by the golden-load branch scenario's `test.fail`).

### Price date — `sessionPriceDateSql` / `pricingAsOfSql`

A session is priced at the rates in force **when it ran**, not today's, so a newer
`model_pricing` row never changes a historical cost. Two helpers in `cost.sql.ts`:

- `sessionPriceDateSql(sessionRowIdExpr)` — the UTC date of the session's earliest
  `logs.start_time`, falling back to `CURRENT_DATE` when it has no timed log yet.
- `pricingAsOfSql(modelExpr, dateExpr)` — the body of a `LEFT JOIN LATERAL`: `pricingColumnsSql()`
  over `model_pricing` with `effective_from <= dateExpr`, matched on the model id with the
  `-[0-9]{8}$` suffix stripped. The caller supplies the parentheses, alias and `ON true`.

Sub-agents and utility calls use the **root's** date: `recomputeSessionCosts` prices every session
at its **top ancestor's** price date (walking `parent_session_id`, depth ≤ 50, `topAncestorIdsSql`)
and stores it as `session_costs.price_date`. The live lookups left are that writer,
`utilityCostsCte` (`otel-cost.sql.ts`) and the turn-end cost advisor's rate lookup; every other
session-cost reader reads the stored row. `model-pricing-store.ts` and `unpriced-model-registry.ts`
keep `CURRENT_DATE` on purpose: they ask whether a model is priced **now**.

The client matches it: `GET /api/v1/model-pricing?asOf=YYYY-MM-DD` filters
`effective_from <= asOf`, and `RepositoryView.tsx` passes the first 10 characters of the selected
session's ISO-UTC `startTime` (the same UTC date `sessionPriceDateSql` computes). With no
`startTime`, `asOf` is omitted, which means today on both sides.

### Client-side (`computeCost`)

`client/src/viewer/lib/format.ts` prices individual turns from the transcript instead of sessions
from `session_stats`. It has no formula of its own: it re-exports `computeCostBreakdown`,
`FAST_MODE_MULTIPLIER`, `CostTerms` and `CostBreakdown` from `@loghub/pricing`, and `computeCost` is
`computeCostBreakdown(...).total` — the same code the server runs, so the same tokens give the same
result. Only the hook keeps a separate (plain-JS) copy.

```ts
export function computeCost(breakdown: TokenBreakdown, pricing: ModelPricingEntry): number;
```

Token rates are in **USD per million tokens**; `priceWebSearch` is USD **per request**.
`ModelPricingEntry` fields:

| Field | Meaning |
|---|---|
| `priceIn` | Input tokens (fast input bills at `FAST_MODE_MULTIPLIER ×` this) |
| `priceOut` | Output tokens (likewise) |
| `priceCacheR` | Cache-read tokens |
| `priceCacheW5m` | 5-minute-TTL cache-write tokens |
| `priceCacheW1h` | 1-hour-TTL cache-write tokens |
| `priceWebSearch` | Per web-search **request** |

`ModelPricingMap = Record<string, ModelPricingEntry>` — keyed by model ID string.  
Types live in `client/src/models/pricing.ts`. There is no second client-side pricing module and no
hardcoded rate on the client: the web-search rate, like every other rate, comes from
`model_pricing.price_web_search`.

### Call-tree variant

`client/src/viewer/pages/repository/session-log/call-tree/cost-utils.ts` has two helpers:

- `computeLeafCost(tokens, pricingType, model, pricing)` — cost for a single token counter. The
  `pricingType` union is `'input' | 'output' | 'cache-write-5m' | 'cache-write-1h' | 'cache-read'`
  (there is no single `'cache-write'` member).
- `computeActualCost(breakdown, model, pricing)` — same formula but accepts a full breakdown
  object; returns `null` when model/pricing is unavailable.

---

## 3. Pricing Rates

**All rates live only in the `model_pricing` database table.** There are no hardcoded rates
in server or client source code. Do not add them; add a migration instead, or let the runtime
writers below set them. This is why the $0.01 web-search price is a **column** (`price_web_search`)
and not a TS constant: an unpriced model must yield no web-search cost through exactly the same path
as its token cost.

The one number that is *not* a rate and therefore lives in source is `FAST_MODE_MULTIPLIER` — a
dimensionless multiple of a stored rate, not a price. See "Fast rates are derived" below.

### DB table

`server/src/database/schema/index.ts` — `model_pricing`:

| Column | Type | Meaning |
|---|---|---|
| `model_id` | `varchar` PK part 1 | Claude model ID string |
| `price_in` | `numeric(10,6)` | USD per million input tokens |
| `price_out` | `numeric(10,6)` | USD per million output tokens |
| `price_cache_r` | `numeric(10,6)` | USD per million cache-read tokens |
| `price_cache_w` | `numeric(10,6)` | **Deprecated, no readers left.** The old flat cache-write rate; kept, not dropped |
| `price_cache_w_5m` | `numeric(10,6)` | USD per million **5-minute**-TTL cache-write tokens (1.25× `price_in`) |
| `price_cache_w_1h` | `numeric(10,6)` | USD per million **1-hour**-TTL cache-write tokens (2× `price_in` = 1.6× the 5m rate) |
| `price_web_search` | `numeric(10,6)` | USD **per web-search request** — not per million anything. `0.01` for first-party Claude rows, `0` for third-party rows, which offer no server tools |
| `currency` | `varchar(3)` | Always `'USD'` |
| `effective_from` | `date` PK part 2 | Session cost uses `effective_from <= <session price date> ORDER BY effective_from DESC` (`pricingAsOfSql`, § 2) to get the rate in force when the session ran; "is it priced now" checks use `CURRENT_DATE`. Selecting by `model_id` alone can pick a future-dated row and overcharge |
| `source` | `varchar(16)` | Origin of the price version (migration `0066`): `anthropic` / `openrouter` / `manual` / `override`. **Cost math never reads it.** It exists for the admin tab and the runtime writers (and is copied into `session_costs.pricing_source`) |
| `tiers` | `jsonb` nullable | Prompt-length tiers (migration `0074`): an array of `{ aboveTokens, priceIn, priceOut, priceCacheR, priceCacheW5m, priceCacheW1h }`, sorted ascending by `aboveTokens`, at most 10; `NULL` (never `[]`) when the model has none. A tier applies to a call whose prompt is **strictly greater** than `aboveTokens` (§ 2 per-call path). No tier carries a web-search price. Validated by `validatePricingTiers` (`packages/pricing/src/tiers.ts`; the admin dialog runs the same function); the array shape is a SQL-only CHECK |

**Where rates come from.** Rows are seeded by migrations. Since migration `0066` they are also
written at runtime by `server/src/model-pricing/`:
- the **daily Anthropic fetch** of the official pricing page (`source = 'anthropic'`)
- the admin **OpenRouter import**, which covers non-Anthropic models only (`'openrouter'`)
- admin **set price** on an unpriced/manual model (`'manual'`)
- admin **override** of a fetched price (`'override'`)

Runtime writers only ever upsert a row dated **today**, so rows already in force for past days, and
therefore historical session costs, never change. A model seen in telemetry without a price gets a
`model_pricing_meta` row but **no** `model_pricing` row, so its cost stays null (`unknown-model`),
never $0. See [model-pricing-research.md](model-pricing-research.md) § Live price sync.

Join on the **normalised** model id — `REGEXP_REPLACE(model, '-[0-9]{8}$', '')` — so a dated id like
`claude-opus-5-20260714` resolves to its undated pricing row. `pricingColumnsSql()` (§ 2) emits the
correct `DISTINCT ON` shape; use it rather than hand-writing the lookup.

**Fast rates are derived, not stored.** There is deliberately no `price_in_fast` / `price_out_fast`
column: fast mode bills at `FAST_MODE_MULTIPLIER = 2` × the standard rate, and two stored rates could
drift apart while a multiplier cannot. It is defined once in `packages/pricing/src/cost.ts`
(re-exported by `server/src/logs/cost.sql.ts` and `client/src/viewer/lib/format.ts`; the hook keeps
its own copy), and every call site writes the general `M`-form.

### Seeding / updating rates

Add a migration in `server/drizzle/migrations/` that inserts or updates rows in
`model_pricing`. See `server.md` for the migration naming convention. (For a current price change
on an Anthropic model, the daily fetch normally lands it by itself, and an admin can set or
override a price from the Model Pricing tab.)

- **Set `source` explicitly** (`'anthropic'` for Claude rows, `'openrouter'` for provider-prefixed
  third-party rows, `'manual'` otherwise). The column default `'manual'` would mislabel a fetched
  model in the admin tab.

- Inserts must use `ON CONFLICT (model_id, effective_from)` — the PK was widened in `0034` and
  `ON CONFLICT (model_id)` no longer matches a constraint.
- **Populate `price_cache_w_5m`, `price_cache_w_1h` and `price_web_search` explicitly on every new
  row.** Their `DEFAULT 0` exists only so `0051` could add the columns without a table rewrite; a new
  Claude row left on the defaults silently prices 1h cache writes and web searches at zero, which
  reads as a real cost rather than as missing data.

### Client access

`GET /api/v1/model-pricing` (`server/src/logs/model-pricing.controller.ts`) returns the
latest effective rate for every model as a `ModelPricingMap`. An optional `asOf=YYYY-MM-DD`
(anything else → 400) returns the rates in force on that date instead; without it the behaviour
is today's, so the hook is unaffected. The client fetches it via `useModelPricing(asOf?)`
(`client/src/viewer/hooks/useModelPricing.ts`, query key `['model-pricing', asOf ?? null]`), with
`asOf` set to the selected session's UTC start date (§ 2 "Price date"). Its response
carries `priceCacheW5m` / `priceCacheW1h` / `priceWebSearch`; the flat `priceCacheW` is not
returned and there is no compatibility shim, since the endpoint is internal and client and server ship together.

---

## 4. Vision / Image Token Estimation

`client/src/viewer/pages/repository/session-log/log-parser.ts`

```ts
function estimateImageInputTokens(width: number, height: number): number {
  // Scale down to fit within Claude's max image dimension (1568 px per side)
  let w = width, h = height;
  const maxEdge = Math.max(w, h);
  if (maxEdge > 1568) {
    const scale = 1568 / maxEdge;
    w = Math.floor(w * scale);
    h = Math.floor(h * scale);
  }
  // Claude's published vision formula
  return Math.round((w * h) / 750 + 1024);
}
```

- **Max dimension:** 1568 × 1568 (images larger on any side are scaled down proportionally).
- **Formula:** `(w × h) / 750 + 1024` — the `+1024` is a fixed base cost.
- Size and dimensions come from `readBinaryInfo` of the shared package `@loghub/binary-stub`
  (algorithm doc [transcript-binary-stub.md](algorithms/transcript-binary-stub.md)): the stub's
  `bytes` / `width` / `height` when the hook or the server ingest replaced the payload with a stub,
  else decoded from the base64 `data` of a body stored before stubbing.
- **PNG and JPEG** dimensions are decoded (since 2026-12-10; before that only PNG, through a local
  `parsePngDimensions`): PNG from the IHDR header, JPEG from the first SOFn segment within the first
  `JPEG_SCAN_MAX_B64_CHARS` (65 536) base64 characters — the format is sniffed from the bytes, not
  from `media_type`. Any other format (GIF, WebP) gets no dimensions and therefore no
  `estInputTokens`; its row shows only the size (no byte-based token fallback).

---

## 5. Byte-Based Token Estimates

Used only when the API does not report actual token counts (file reads, skills, rules, etc.).  
See [`token-byte-ratio.md`](token-byte-ratio.md) for the value, rationale, and full usage list.

```ts
estTokens = Math.round(bytes / BYTES_PER_TOKEN);
```

**Never apply this to API-reported usage fields** (`input_tokens`, `output_tokens`, etc.) — those
are exact and should be used directly.

### Fixed overhead estimates

| Context element | Estimate | Source |
|---|---|---|
| Each deferred MCP tool definition | 150 tokens | `context-data.ts` |
| Conversation history (prior turns) | Derived from prior `output_tokens` | `context-data.ts` |

---

## 6. Sub-agent Token Aggregation

`extractSubagentStats(logs)` in `log-parser.ts` sums `TokenBreakdown` fields across all
`type=assistant` entries in a sub-agent log array, and also extracts the model ID (stripping
the `YYYYMMDD` date suffix). Called once per sub-agent node.

`PromptTurnItem`'s displayed per-turn "+$subagent" addend is **not** a single call to
`extractSubagentStats` per activation — it sums the full descendant subtree. Since Claude Code
agents can spawn further agents (3+ levels of nesting) and typically run in the background
(their completion can arrive after the parent's own transcript has already stopped recording),
the descendant set for each turn-level `agentActivation` is found via
`collectDescendantAgentIdsFromParentMap` — a walk over the DB-authoritative
`sessions.parent_session_id` chain (exposed per sub-agent by the `/logs` endpoint), not transcript
content. Two additional transcript-based sources (`collectDescendantAgentIds`, and the
agent_progress-derived `SubAgentNode` subtree) are unioned in as defensive fallbacks, but manual
verification against real data showed they rarely find anything beyond depth 1 on their own.
`extractSubagentStats` is then called once per id in the union (each priced independently at its
own model's rate) and summed. Summing only the directly activated agent's own tokens would ignore
every nested child it spawned, and the per-turn costs would then add up to less than the session
total.

The opposite error is guarded too. The per-turn "main" `tokenBreakdown`'s `session_stats` fallback
fold in `log-parser.ts` (used when a sub-agent completion has null inline `usage`) is gated on
membership in a `Set` built from `workflows[].agentSessionIds`, so only confirmed workflow-spawned
agents can fall back to `session_stats` in "main". Any other agent with null usage is counted exactly
once, via `subagentCost`. Without that gate a directly activated, non-workflow agent would be folded
into "main" *and* priced again via the `subagentCost` union above, counting it twice in the displayed
`main + subagents = total` line.

---

## 7. Display Helpers

| Function | Location | Output example |
|---|---|---|
| `formatTokens(n)` | `client/src/viewer/lib/format.ts` | `1.5K`, `2.3M` |
| `formatCompact(n)` | `log-parser.ts` (exported) | `1.5K`, `2.3M` (same logic) |
| `formatCost(v)` | `client/src/viewer/lib/format.ts` | `$0.0042` |
| `formatCostShare(share)` | `call-tree/cost-utils.ts` | `3.7%`, `<0.1%` |
| `formatCacheReadRatio(r)` | `client/src/viewer/lib/format.ts` | `93.0%`, `n/a` when `r` is `null` |

`formatTokens` and `formatCompact` are functionally identical. `formatTokens` is used in
general metric displays; `formatCompact` is used inside the session-log subsystem where
`log-parser.ts` is already imported.

---

## 8. Cache Read Ratio

"Of all the cache traffic this scope produced, how much was a cheap **read** rather than an
expensive **write**?"

```
cacheReadRatio = cacheRead / (cacheRead + cacheWrite)
```

The denominator is cache read **+ cache write** — *not* `input + cacheRead`. The pre-existing
`cacheHitRate` in `session-info-derive.ts` is that other metric; it is unrelated, it still exists,
and it is now labelled **"Cached input share"** in the UI to keep the two apart.

### The two non-negotiable rules

1. **Zero denominator is `null`, never `0`.** A scope that produced no cache traffic at all has
   no ratio; it renders as `n/a` and is excluded from every average. Folding it in as `0 %` drags
   every aggregate down. Under ratio-of-sums such a session contributes `0` to both sums, so it is
   inherently excluded — it is still *counted*, and surfaced as the report KPI row
   "Sessions with undefined ratio (excluded)".
2. **Aggregates are ratio-of-sums**, never a mean of per-session ratios:
   `SUM(read) / (SUM(read) + SUM(write))` over the scope. One tiny session at 0.20 plus one large
   session at 0.95 must come out near 0.95, not at their unweighted mean of ≈0.575.

### One definition per side

| Side | Location | Exports |
|---|---|---|
| Client | `client/src/viewer/lib/format.ts` | `cacheReadRatio(cacheRead, cacheWrite): number \| null`, `formatCacheReadRatio(r): string` |
| Server | `server/src/logs/cache-ratio.sql.ts` | `cacheReadRatioSql(readExpr, writeExpr): SQL` (→ `CASE WHEN read + write > 0 THEN read::float / (read + write)::float ELSE NULL END`), plus the identical TS `cacheReadRatio()` for aggregates computed in TS |

`cacheReadRatioSql` embeds each expression twice, so both must be side-effect-free (plain columns
or `SUM(...)`/`COALESCE(...)` over them — never a volatile function).

Do not re-derive the formula anywhere else; both twins carry a "keep in sync" note pointing at
each other.

### Where each value comes from

| Level | Source | Notes |
|---|---|---|
| Per turn | `PromptTurn.ownTokenBreakdown` (client) | **Main-session assistant events only** — no sub-agent `toolUseResult.usage` fold and no workflow `session_stats` fold, so the chip measures the turn's own cache behaviour. `turn.tokenBreakdown` still carries both folds and is unchanged. See `session-log-view.md`. |
| Per session | `parsedLogs.summary.tokenBreakdown` (client) | Computed client-side, not in SQL — the Session Info row must match what the parsed log shows. |
| Aggregates | SQL / TS ratio-of-sums | Analytics computes it client-side over the timeline rows; the report computes it server-side in `reports/cache-read-ratio.service.ts`. |

### The root / descendant scope pair

Every **aggregate** is reported twice, side by side — never as a single blended number:

- **root only** — the root session's own `session_stats` tokens;
- **root + descendants** — the root plus *every recursive descendant* sub-agent, resolved via
  `descendantSessionsCte` (`server/src/logs/session-tree.sql.ts`) with `depth > 0`.

A single-level `parent_session_id` match is wrong here: agents spawn agents 3+ levels deep (see
§6 and `db-tables.md` § `sessions`). Per-turn values have no pair.

The one deliberate asymmetry is the report's **cause decomposition**, which is root-only — see
`db-tables.md` § `session_cause_stats`.

### Cause decomposition (why was cache creation high?)

A turn whose own cache-creation tokens reach the repo's `highCacheCreationThreshold` is attributed
to one cause; everything else lands in `unattributed`:

| Cause | Rule |
|---|---|
| `compaction` | A `system` event with `subtype === 'compact_boundary'` sits at, or immediately before, the turn's boundary |
| `fileReread` | The turn reads a path already read earlier in the same session (session-level `seenPaths` set) |
| `unattributed` | Everything else — sub-threshold turns, and cache-creation tokens on assistant events belonging to no turn |

A turn matching both rules is attributed to **compaction**. The walk itself
(`server/src/logs/turn-walk.ts`'s `walkTurns`) is threshold-free; `classifyTurnCauses(turns,
threshold)` applies the threshold, so the same walk output can be re-classified per config scope
without re-parsing the log.

**Bucketing invariant:** `compaction + fileReread + unattributed === session_stats.cache_write_tokens`
for the same session.

The threshold itself is `RepoConfigJson.highCacheCreationThreshold`, resolved
user-scoped row → team-scoped row → `DEFAULT_HIGH_CACHE_CREATION_THRESHOLD` (25 000, calibrated
against real logs — see the constant's own comment in `cache-ratio.sql.ts`).
