import { sql, type SQL } from 'drizzle-orm';
import {
  callTierRatesSql,
  pricingAsOfSql,
  sessionPriceDateSql,
  tieredCallCostSql,
} from './cost.sql';

/**
 * OTEL-reported cost, used only as a cross-check.
 *
 * Two cost figures exist per session: the computed cost (token counts × Log Hub's
 * `model_pricing`) and the OTEL cost — `session_stats.telemetry_cost`, denormalized at OTEL
 * ingest time from `SUM(logs_otel.cost_usd_micros)` in the same transaction as the chunk
 * write. The shown cost is always the computed one ({@link resolveSessionTotalCost}); the OTEL
 * total only feeds the discrepancy warning and the mismatch flag.
 *
 * OTEL cost is only ever recorded under the ROOT session's own `session_stats` row —
 * in-process sub-agents (`Agent`/`Workflow`-launched agents) share the root process's
 * OTEL exporter and are never tagged with their own `session_id` there. So this CTE must
 * be joined on the ROOT session id, never a descendant's, and its value covers the whole
 * descendant tree — compare it with the whole computed tree cost, never with one part.
 *
 * Excludes `telemetry_cost IS NULL`: the column is written `NULL` whenever the recomputed
 * `SUM(logs_otel.cost_usd_micros)` is exactly 0 — a `claude-otel` chunk exists for every
 * upload the receiver ever gets, including ones that carry no `claude_code.api_request`
 * record at all (plain telemetry with nothing billable), which sum to `0n` by design
 * ("cost-free, not broken"). An exact-zero total is therefore treated as "no OTEL signal".
 */
export function otelCostsCte(rootIdsArray: SQL): SQL {
  return sql`otel_costs AS (
    SELECT
      ss.session_id AS session_row_id,
      ss.telemetry_cost::float / 1000000.0 AS otel_cost
    FROM session_stats ss
    WHERE ss.session_id = ANY(${rootIdsArray})
      AND ss.telemetry_cost IS NOT NULL
  )`;
}

/**
 * The parts a session's computed cost is made of: the root's own stored cost
 * (`session_costs.cost`, `null` when the root is unpriced or has no row), the sum of its
 * sub-agents' stored costs, and its utility calls (`utilityCostsCte`). The two flags say
 * whether some sub-agent with a transcript, or some utility call, has a model with no price
 * in Log Hub — its share is then missing from the sum.
 */
export interface SessionCostParts {
  mainCost: number | null;
  subagentCost: number;
  subagentPricingMissing: boolean;
  utilityCost: number;
  utilityPricingMissing: boolean;
}

/**
 * The single definition of a session's headline cost: what Log Hub computes from its own
 * price table, complete or not at all.
 *
 * `mainCost + subagentCost + utilityCost`, or `null` as soon as any part of the tree is
 * unpriced (the root, a sub-agent or a utility call) — a partial sum would silently
 * under-report the session. Nothing is substituted: the OTEL total is never used as the
 * shown cost (Claude Code prices a model it does not know at another model's rates and
 * reports that number with no marker), and no other model's price stands in for an unknown
 * one. OTEL stays a cross-check: {@link otelComputedDiscrepancy} and `costMismatch`.
 *
 * Every surface that shows a session cost goes through this (via `readTreeCost` in
 * `session-tree-cost.sql.ts`), so the session list, the analytics timeline, the reports,
 * the turn-end advisor and the delete-time audit row can never disagree.
 */
export function resolveSessionTotalCost(
  parts: SessionCostParts,
): number | null {
  if (
    parts.mainCost == null ||
    parts.subagentPricingMissing ||
    parts.utilityPricingMissing
  ) {
    return null;
  }
  return parts.mainCost + parts.subagentCost + parts.utilityCost;
}

/**
 * The model ids named in a "no price" hint: the distinct non-empty ids of every given list
 * (root, sub-agents, utility calls), sorted by code unit so the text is stable.
 */
export function unpricedModelList(
  ...lists: ReadonlyArray<ReadonlyArray<string | null>>
): string[] {
  const ids = new Set<string>();
  for (const list of lists) {
    for (const id of list) {
      if (id != null && id !== '') ids.add(id);
    }
  }
  return [...ids].sort();
}

/** Relative-delta threshold above which the session header shows a discrepancy warning. */
export const OTEL_DISCREPANCY_THRESHOLD = 0.33;

/**
 * Whether an OTEL cost and a computed cost disagree enough to warrant the session-header
 * warning icon: `abs(otel - computed) / computed >= 0.33`, guarding the computed-zero case
 * (no computed baseline to take a relative delta against, so no signal either way).
 */
export function otelComputedDiscrepancy(
  otelCost: number | null,
  computedCost: number | null,
): boolean {
  if (otelCost == null || computedCost == null || computedCost === 0) {
    return false;
  }
  return (
    Math.abs(otelCost - computedCost) / computedCost >=
    OTEL_DISCREPANCY_THRESHOLD
  );
}

// The `costBreakdown.mismatch` tolerance and rule (`COST_MISMATCH_TOLERANCE_USD` / `_RATIO`,
// `costMismatch`) live in `@loghub/pricing` (`src/mismatch.ts`), shared with the client's
// OTEL-coverage verdict. Independent of the coarse relative `otelComputedDiscrepancy` flag.

/**
 * `query_source` values whose API calls are recorded in the transcript (the main thread and
 * `claude -p`'s `sdk` thread). Used only by the {@link utilityCostsCte} fallback for trees
 * with no `session_request_ids` rows (old transcripts without `requestId`). Always
 * interpolated as SQL parameters, never as literals.
 */
export const TRANSCRIPT_QUERY_SOURCES: readonly string[] = [
  'repl_main_thread',
  'sdk',
];

/** `query_source` prefix of sub-agent threads (`agent:<name>`) — also transcript-recorded. */
export const TRANSCRIPT_QUERY_SOURCE_PREFIX = 'agent:';

/**
 * Per-session cost parts sent with every listed session (`costBreakdown`).
 *
 * `calculatedCost` is {@link resolveSessionTotalCost}: `mainCost + subagentCost + utilityCost`,
 * or `null` as soon as the root, a sub-agent or a utility call is unpriced.
 * `telemetryCost` is the root's OTEL total (`null` without telemetry), and `mismatch` is
 * {@link costMismatch} of the two. `subagentPricingMissing` / `utilityPricingMissing` say
 * which part is unpriced, and `unpricedModels` lists the model ids with no price in Log
 * Hub ({@link unpricedModelList}; empty when everything is priced). The last two fields
 * were added later, so a consumer must treat them as optional.
 * `costExcludesUtilityCalls` is {@link costExcludesUtilityCallsSql} (DD-30 of 2026-10-30
 * otel-shared-receiver; added later still, so it is optional for a consumer too).
 */
export interface CostBreakdown {
  /**
   * Cost of the session itself in US dollars, without sub-agents. Null when one of its models has
   * no price or no answer of the model is stored.
   */
  mainCost: number | null;
  /**
   * Cost of all sub-agents in US dollars. Sub-agents without a price add nothing, see
   * `subagentPricingMissing`.
   */
  subagentCost: number;
  /**
   * Cost in US dollars of the calls that are not in any transcript, such as generating the title of
   * the session. Known only from OpenTelemetry data; 0 without it. Calls without a price add
   * nothing, see `utilityPricingMissing`.
   */
  utilityCost: number;
  /** The three parts above added up. Null when any of them has no price. */
  calculatedCost: number | null;
  /**
   * Cost of the session in US dollars that Claude Code itself reported through OpenTelemetry. Null
   * when it reported none.
   */
  telemetryCost: number | null;
  /**
   * Whether `calculatedCost` and `telemetryCost` differ by at least $0.50 and at least 1 % of
   * `telemetryCost`. False when one of them is null.
   */
  mismatch: boolean;
  /** Whether a model of the calls outside the transcripts has no price in Log Hub. */
  utilityPricingMissing: boolean;
  /** Whether a model of a sub-agent has no price in Log Hub. */
  subagentPricingMissing: boolean;
  /**
   * Ids of the models without a price in Log Hub, in alphabetical order. Empty when all have one.
   */
  unpricedModels: string[];
  /**
   * Whether the cost leaves out calls outside the transcripts, because the session sent no
   * OpenTelemetry data that would show them.
   */
  costExcludesUtilityCalls: boolean;
  // Whether some sub-agent's cost in `subagentCost` was taken from OTEL because it exceeds
  // the transcript cost ({@link selectSubagentCost}; 2026-11-03 otel-cost-attribution FR-6).
  // Added later, so a consumer must treat it as optional.
  /**
   * Whether the cost of some sub-agent was taken from OpenTelemetry, because it was higher than the
   * one in the transcript. Happens with Claude Code before 2.1.307, whose sub-agent transcripts can
   * miss calls. Absent means false.
   */
  subagentCostFromOtel?: boolean;
}

/**
 * First Claude Code version whose sub-agent transcripts record every API call
 * (2026-11-03 otel-cost-attribution FR-6). Before it, a sub-agent's transcript can miss
 * calls, so its OTEL-reported cost may exceed the transcript cost.
 */
export const OTEL_SUBAGENT_COST_FIX_VERSION = '2.1.307';

/**
 * Boolean SQL: whether the version string `versionExpr` is strictly below `version`
 * (both `major.minor.patch`, compared numerically). NULL when `versionExpr` is NULL or does
 * not start with a parsable `\d+.\d+.\d+`.
 */
export function ccVersionBeforeSql(versionExpr: SQL, version: string): SQL {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m) throw new Error(`ccVersionBeforeSql: bad version ${version}`);
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return sql`((regexp_match(${versionExpr}, '^(\\d+)\\.(\\d+)\\.(\\d+)'))::int[] < ARRAY[${sql.raw(String(a))}, ${sql.raw(String(b))}, ${sql.raw(String(c))}]::int[])`;
}

/**
 * Float USD SQL: the OTEL-reported cost of one sub-agent of an old Claude Code
 * (< {@link OTEL_SUBAGENT_COST_FIX_VERSION}) — the sum of the root's `otel_calls` whose
 * `agent_id` is the sub-agent's session id without its `agent-` prefix. NULL when the version
 * gate fails, the version is unknown, or there are no matching calls.
 *
 * - `claudeVersion` / `claudeVersionOtel`: the sub-agent's `session_stats` version columns
 *   (the transcript one wins when non-empty);
 * - `subSessionId`: the sub-agent's `sessions.session_id`;
 * - `rootRowId`: the root's `sessions.id` (OTEL calls are recorded under the root).
 */
export function subagentOtelCostSql({
  claudeVersion,
  claudeVersionOtel,
  subSessionId,
  rootRowId,
}: {
  claudeVersion: SQL;
  claudeVersionOtel: SQL;
  subSessionId: SQL;
  rootRowId: SQL;
}): SQL {
  const version = sql`COALESCE(NULLIF(${claudeVersion}, ''), ${claudeVersionOtel})`;
  return sql`(CASE WHEN ${ccVersionBeforeSql(version, OTEL_SUBAGENT_COST_FIX_VERSION)} THEN (
    SELECT SUM(oc_sa.cost_usd_micros)::float / 1e6
    FROM otel_calls oc_sa
    WHERE oc_sa.session_id = ${rootRowId}
      AND oc_sa.agent_id = regexp_replace(${subSessionId}, '^agent-', '')
  ) END)`;
}

/** Input of {@link selectSubagentCost}: one sub-agent's cost sources. */
export interface SubagentCostInput {
  transcriptCost: number | null;
  modelId: string | null;
  otelCostUsd: number | null;
}

/** Output of {@link selectSubagentCost}. */
export interface SubagentCostSelection {
  cost: number | null;
  pricingMissing: boolean;
  fromOtel: boolean;
}

/**
 * The FR-6 rule for one sub-agent's cost (TypeScript twin of the SQL in `treeCostCtes`,
 * pinned by algorithm rows): with an OTEL cost (old Claude Code only, see
 * {@link subagentOtelCostSql}) the larger of transcript and OTEL; otherwise the transcript
 * cost. Unpriced only when there is neither a transcript cost nor an OTEL cost for a named
 * model. `fromOtel` when the OTEL cost strictly exceeds the transcript cost.
 */
export function selectSubagentCost({
  transcriptCost,
  modelId,
  otelCostUsd,
}: SubagentCostInput): SubagentCostSelection {
  const base = transcriptCost ?? 0;
  return {
    cost: otelCostUsd != null ? Math.max(base, otelCostUsd) : transcriptCost,
    pricingMissing:
      otelCostUsd == null && transcriptCost == null && modelId != null,
    fromOtel: otelCostUsd != null && otelCostUsd > base,
  };
}

/** Input of {@link selectBudgetTreeCostMicros}: one root session tree's two cost sources. */
export interface BudgetTreeCostInput {
  /** The tree's shown cost in USD (`readTreeCost(row).total`), `null` when unpriced. */
  hookUsd: number | null;
  /** The root's `otel_session_totals.cost_usd_micros`; `0` or `null` counts as missing. */
  otelMicros: number | null;
}

/** Output of {@link selectBudgetTreeCostMicros}. */
export interface BudgetTreeCost {
  micros: number;
  source: 'hook' | 'otel' | 'none';
}

/**
 * The cost one root session tree adds to a **budget** (2026-11-05 budgets-threshold-alerts,
 * DD-5): the larger of the hook-computed tree cost and the root's OTEL total.
 *
 * **Budget-only exception** to the "OTEL is only a cross-check" rule of
 * {@link resolveSessionTotalCost}: a budget must not under-count spend, so when OTEL reports more
 * than Log Hub computes (e.g. calls the transcripts never recorded), the OTEL figure counts. Every
 * other cost surface keeps showing the computed cost. Used only by the budget spend read (Spend
 * tab, threshold notices, Budget report, Budget burn view).
 *
 * - `hookMicros = Math.round(hookUsd * 1e6)`;
 * - both present: the larger one, `source: 'otel'` only when OTEL is strictly larger;
 * - one side present: that side;
 * - neither: `{ micros: 0, source: 'none' }` (counted as an unpriced tree).
 */
export function selectBudgetTreeCostMicros({
  hookUsd,
  otelMicros,
}: BudgetTreeCostInput): BudgetTreeCost {
  const hookMicros = hookUsd != null ? Math.round(hookUsd * 1e6) : null;
  const otel = otelMicros != null && otelMicros !== 0 ? otelMicros : null;
  if (hookMicros != null && otel != null) {
    return otel > hookMicros
      ? { micros: otel, source: 'otel' }
      : { micros: hookMicros, source: 'hook' };
  }
  if (hookMicros != null) return { micros: hookMicros, source: 'hook' };
  if (otel != null) return { micros: otel, source: 'otel' };
  return { micros: 0, source: 'none' };
}

/**
 * Whether a root's computed cost leaves out Claude Code's utility calls because Log Hub never
 * saw them (2026-10-30 otel-shared-receiver, DD-30): the root has no OTEL API-call rows — neither
 * in `otel_api_calls`, which {@link utilityCostsCte} prices, nor in the projected `otel_calls` —
 * **and** its `session_stats.otel_state` is not `ok`. Deliberately not keyed on
 * `telemetry_cost`, which is also NULL for a zero OTEL sum (FR-C7).
 *
 * A boolean SQL expression over `rootId` (a `sessions.id` of a tree root). Used by the
 * sessions list `costBreakdown` and the session OTEL route's status.
 */
export function costExcludesUtilityCallsSql(rootId: SQL): SQL {
  return sql`(
    NOT EXISTS (SELECT 1 FROM otel_api_calls xa WHERE xa.session_id = ${rootId})
    AND NOT EXISTS (SELECT 1 FROM otel_calls xc WHERE xc.session_id = ${rootId})
    AND (SELECT xs.otel_state FROM session_stats xs WHERE xs.session_id = ${rootId})
      IS DISTINCT FROM 'ok'
  )`;
}

/**
 * Prices the **utility calls** of each root session: API calls
 * the OTEL exporter metered but no transcript in the session tree records (title generation,
 * summarisation, haiku side calls, ...). Produces
 * `utility_costs(session_row_id, utility_cost, utility_pricing_missing,
 * utility_unpriced_models)`, one row per root
 * that has `otel_api_calls`; roots without telemetry have no row (callers `COALESCE` to 0).
 *
 * Classification — a root R's `otel_api_calls` row is utility when:
 * - the tree has `session_request_ids` rows: its `request_id` is NULL or not among the
 *   request ids of any session in R's `descendant_sessions` tree (depth 0 included);
 * - otherwise (old transcripts without `requestId`): its `query_source` is neither one of
 *   {@link TRANSCRIPT_QUERY_SOURCES} nor starts with {@link TRANSCRIPT_QUERY_SOURCE_PREFIX}.
 *
 * Pricing — per call, with the prompt-length tier rule of `pickCallRates`
 * (`@loghub/pricing`): {@link tieredCallCostSql} over the call row at the rates
 * {@link callTierRatesSql} picks, for the call's model as of the ROOT's
 * {@link sessionPriceDateSql}. An unpriced model contributes 0, sets
 * `utility_pricing_missing` and adds its id (snapshot suffix stripped) to
 * `utility_unpriced_models` (`text[]`, distinct, empty when all are priced) — the shown cost
 * is then null ({@link resolveSessionTotalCost}).
 *
 * Requires a `descendant_sessions` CTE (`descendantSessionsCte`) over the same roots to be in
 * scope earlier in the same `WITH`. Emits three CTEs: the helpers `tree_rids(root_id,
 * request_id)` and `tree_has_rids(root_id)`, then `utility_costs`.
 */
export function utilityCostsCte(rootIdsArray: SQL): SQL {
  const transcriptSources = sql.join(
    TRANSCRIPT_QUERY_SOURCES.map((source) => sql`${source}`),
    sql`, `,
  );
  const transcriptPrefixLike = `${TRANSCRIPT_QUERY_SOURCE_PREFIX}%`;
  // `tree_rids` / `tree_has_rids` build each tree's transcript request-id set ONCE and are joined
  // by hash. Correlated EXISTS / NOT EXISTS over `descendant_sessions` (a CTE, no index) per OTEL
  // call scanned the whole tree for every call: 8.4 s → 1.4 s on a Raspberry Pi with 9.5 k calls
  // (2026-11-25, sessions list). Do not mark `descendant_sessions` MATERIALIZED here: that variant
  // crossed the JIT threshold and took 33 s.
  return sql`tree_rids AS (
    SELECT DISTINCT dt.root_id, sri.request_id
    FROM descendant_sessions dt
    JOIN session_request_ids sri ON sri.session_id = dt.id
  ),
  tree_has_rids AS (
    SELECT DISTINCT root_id FROM tree_rids
  ),
  utility_costs AS (
    SELECT
      rs.id AS session_row_id,
      COALESCE(SUM(
        CASE WHEN p.model_id IS NOT NULL
          THEN ${tieredCallCostSql({ call: sql`oc`, pricing: sql`p`, tier: sql`ct` })}
          ELSE 0.0 END
      ), 0.0)::float AS utility_cost,
      COALESCE(BOOL_OR(p.model_id IS NULL), false) AS utility_pricing_missing,
      COALESCE(
        ARRAY_AGG(DISTINCT REGEXP_REPLACE(oc.model, '-[0-9]{8}$', '')::text)
          FILTER (WHERE p.model_id IS NULL AND COALESCE(oc.model, '') <> ''),
        '{}'::text[]
      ) AS utility_unpriced_models
    FROM sessions rs
    CROSS JOIN LATERAL (
      SELECT ${sessionPriceDateSql(sql`rs.id`)} AS price_date
    ) pd
    LEFT JOIN tree_has_rids thr ON thr.root_id = rs.id
    JOIN otel_api_calls oc ON oc.session_id = rs.id
    LEFT JOIN tree_rids trid
      ON trid.root_id = rs.id AND trid.request_id = oc.request_id
    LEFT JOIN LATERAL (
      ${pricingAsOfSql(sql`oc.model`, sql`pd.price_date`)}
    ) p ON true
    LEFT JOIN LATERAL (
      ${callTierRatesSql(sql`oc`, sql`p`)}
    ) ct ON true
    WHERE rs.id = ANY(${rootIdsArray})
      AND CASE
        WHEN thr.root_id IS NOT NULL THEN
          oc.request_id IS NULL OR trid.root_id IS NULL
        ELSE
          NOT (
            COALESCE(oc.query_source, '') IN (${transcriptSources})
            OR COALESCE(oc.query_source, '') LIKE ${transcriptPrefixLike}
          )
      END
    GROUP BY rs.id
  )`;
}
