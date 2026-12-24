import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import {
  callTierRatesSql,
  pricingAsOfSql,
  sessionPriceDateSql,
  tieredCallCostSql,
} from './cost.sql';
import {
  TRANSCRIPT_QUERY_SOURCE_PREFIX,
  TRANSCRIPT_QUERY_SOURCES,
} from './otel-cost.sql';
import { treeCostCtes } from './session-tree-cost.sql';
import { descendantSessionsCte } from './session-tree.sql';

/**
 * A session tree's cost split by (part, model, effort level), read at request time from the
 * stored per-session split (`session_effort_costs`, written by the cost recompute pass) and the
 * root's OTEL calls — never from transcripts or `session_call_tokens`
 * (2026-12-11 effort-level-per-call; `docs/knowledgebase/algorithms/effort-level.md`).
 *
 * `part` is one of:
 * - `lead` — the root's own `session_effort_costs` rows;
 * - `subagent` — the rows of every descendant with a transcript (`tree_subagent_rows`);
 * - `unattributed` — an old-Claude-Code sub-agent's OTEL cost above its transcript cost
 *   (`selectSubagentCost`, FR-6 of 2026-11-03 otel-cost-attribution), always level `''`;
 * - `utility` — the root's utility calls (same classification and per-call pricing as
 *   `utilityCostsCte`), by the level of the root's `otel_calls` row with the same
 *   `request_id`; a call with no such row, or no request id, is level `''`.
 *
 * A session with no `session_effort_costs` rows (computed before the table existed) reads as one
 * `''` row with its `session_costs.cost` and its `session_stats` token counts (0 calls).
 *
 * `effort = ''` is "not reported"; `model_id = ''` is an unknown model. The transcript level wins
 * over OTEL: only utility calls, which no transcript records, take `otel_calls.effort`.
 */

/** One `tree_effort_split` part. */
export type TreeEffortPart = 'lead' | 'subagent' | 'unattributed' | 'utility';

/**
 * Sort rank of a level in SQL, matching `compareEffort` of `@loghub/pricing`: `''` (not
 * reported) lowest, the known levels low → max, unknown strings above them.
 */
function effortRankSql(effort: SQL): SQL {
  return sql`(CASE ${effort}
    WHEN '' THEN 0 WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3
    WHEN 'xhigh' THEN 4 WHEN 'max' THEN 5 ELSE 6 END)`;
}

/**
 * CTEs (no `WITH RECURSIVE`, no trailing comma) ending in
 * `tree_effort_split(root_id, part, model_id, effort, calls, input_tokens, output_tokens,
 * cache_read_tokens, cache_write_tokens, cost, session_row_id)` — one row per (root, part,
 * session, model, level); `session_row_id` is the tree node the row belongs to (the root for
 * `utility`).
 *
 * Cost: for every root whose `resolveSessionTotalCost` is non-null, `Σ cost` over its rows equals
 * it (main + sub-agents with the FR-6 OTEL excess + utility). `cost` is NULL only on a row whose
 * part is unpriced (the root or a sub-agent without a price and without an OTEL cost, or a
 * utility call on a model with no price) — the tree total is then null too.
 *
 * Requires `descendantSessionsCte(rootIdsArray)` and `treeCostCtes(rootIdsArray)` earlier in the
 * same `WITH RECURSIVE` (it reads `tree_subagent_rows`, `tree_rids` and `tree_has_rids`); emits
 * the helper CTEs `tree_effort_nodes`, `tree_effort_node_rows` and `tree_utility_effort` before
 * `tree_effort_split`.
 */
export function treeEffortSplitCtes(rootIdsArray: SQL): SQL {
  const transcriptSources = sql.join(
    TRANSCRIPT_QUERY_SOURCES.map((source) => sql`${source}`),
    sql`, `,
  );
  const transcriptPrefixLike = `${TRANSCRIPT_QUERY_SOURCE_PREFIX}%`;
  return sql`tree_effort_nodes AS (
    SELECT ds.root_id, ds.id AS session_row_id, 'lead'::text AS part,
      NULL::float AS otel_cost
    FROM descendant_sessions ds
    WHERE ds.depth = 0
    UNION ALL
    SELECT tsr.root_id, tsr.stats_session_id AS session_row_id, 'subagent'::text AS part,
      tsr.otel_cost
    FROM tree_subagent_rows tsr
    WHERE tsr.stats_session_id IS NOT NULL
  ),
  tree_effort_node_rows AS (
    SELECT n.root_id, n.part, sec.model_id::text AS model_id, sec.effort::text AS effort,
      sec.calls::bigint AS calls,
      sec.input_tokens::bigint AS input_tokens,
      sec.output_tokens::bigint AS output_tokens,
      sec.cache_read_tokens::bigint AS cache_read_tokens,
      sec.cache_write_tokens::bigint AS cache_write_tokens,
      (CASE WHEN n.otel_cost IS NOT NULL THEN COALESCE(sec.cost, 0.0)
        ELSE sec.cost END)::float AS cost,
      n.session_row_id
    FROM tree_effort_nodes n
    JOIN session_effort_costs sec ON sec.session_id = n.session_row_id
    UNION ALL
    SELECT n.root_id, n.part,
      COALESCE(sc.model_id, REGEXP_REPLACE(ss.model, '-[0-9]{8}$', ''), '')::text AS model_id,
      ''::text AS effort,
      0::bigint AS calls,
      COALESCE(ss.input_tokens, 0)::bigint AS input_tokens,
      COALESCE(ss.output_tokens, 0)::bigint AS output_tokens,
      COALESCE(ss.cache_read_tokens, 0)::bigint AS cache_read_tokens,
      (COALESCE(ss.cache_write_5m_tokens, 0) + COALESCE(ss.cache_write_1h_tokens, 0))::bigint
        AS cache_write_tokens,
      (CASE WHEN n.otel_cost IS NOT NULL THEN COALESCE(sc.cost, 0.0)
        ELSE sc.cost END)::float AS cost,
      n.session_row_id
    FROM tree_effort_nodes n
    LEFT JOIN session_costs sc ON sc.session_id = n.session_row_id
    LEFT JOIN session_stats ss ON ss.session_id = n.session_row_id
    WHERE (sc.session_id IS NOT NULL OR ss.session_id IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM session_effort_costs x WHERE x.session_id = n.session_row_id
      )
  ),
  tree_utility_effort AS (
    SELECT
      rs.id AS root_id,
      REGEXP_REPLACE(COALESCE(oc.model, ''), '-[0-9]{8}$', '')::text AS model_id,
      COALESCE(ef.effort, '')::text AS effort,
      COUNT(*)::bigint AS calls,
      COALESCE(SUM(oc.input_tokens), 0)::bigint AS input_tokens,
      COALESCE(SUM(oc.output_tokens), 0)::bigint AS output_tokens,
      COALESCE(SUM(oc.cache_read_tokens), 0)::bigint AS cache_read_tokens,
      COALESCE(SUM(oc.cache_write_5m_tokens + oc.cache_write_1h_tokens), 0)::bigint
        AS cache_write_tokens,
      (CASE WHEN BOOL_OR(p.model_id IS NULL) THEN NULL
        ELSE SUM(${tieredCallCostSql({ call: sql`oc`, pricing: sql`p`, tier: sql`ct` })})
        END)::float AS cost
    FROM sessions rs
    CROSS JOIN LATERAL (
      SELECT ${sessionPriceDateSql(sql`rs.id`)} AS price_date
    ) pd
    LEFT JOIN tree_has_rids thr ON thr.root_id = rs.id
    JOIN otel_api_calls oc ON oc.session_id = rs.id
    LEFT JOIN tree_rids trid
      ON trid.root_id = rs.id AND trid.request_id = oc.request_id
    LEFT JOIN LATERAL (
      SELECT oe.effort
      FROM otel_calls oe
      WHERE oe.session_id = rs.id
        AND oe.request_id = oc.request_id
        AND COALESCE(oe.effort, '') <> ''
      ORDER BY oe.effort
      LIMIT 1
    ) ef ON true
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
    GROUP BY rs.id, 2, 3
  ),
  tree_effort_split AS (
    SELECT root_id, part, model_id, effort, calls, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, cost, session_row_id
    FROM tree_effort_node_rows
    UNION ALL
    SELECT tsr.root_id, 'unattributed'::text, COALESCE(tsr.model_id, '')::text, ''::text,
      0::bigint, 0::bigint, 0::bigint, 0::bigint, 0::bigint,
      (tsr.otel_cost - COALESCE(tsr.cost, 0.0))::float, tsr.stats_session_id
    FROM tree_subagent_rows tsr
    WHERE tsr.stats_session_id IS NOT NULL
      AND tsr.otel_cost IS NOT NULL
      AND tsr.otel_cost > COALESCE(tsr.cost, 0.0)
    UNION ALL
    SELECT root_id, 'utility'::text, model_id, effort, calls, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, cost, root_id
    FROM tree_utility_effort
  )`;
}

/**
 * One CTE (no trailing comma) over `tree_effort_split` ({@link treeEffortSplitCtes} earlier in
 * the same `WITH`): `tree_dominant_effort(root_id, dominant_effort)` — per root the level with
 * the most output tokens over its transcript calls (`lead` and `subagent` rows; OTEL-only utility
 * calls are left out), a tie going to the higher level (`compareEffort`; not reported loses every
 * tie) — the SQL twin of `dominantEffort` of `@loghub/pricing`. `dominant_effort` is NULL when
 * that level is "not reported"; a root with no rows has no row here.
 */
export function dominantEffortSql(): SQL {
  return sql`tree_dominant_effort AS (
    SELECT DISTINCT ON (t.root_id) t.root_id, NULLIF(t.effort, '') AS dominant_effort
    FROM (
      SELECT root_id, effort, SUM(output_tokens) AS output_tokens
      FROM tree_effort_split
      WHERE part IN ('lead', 'subagent')
      GROUP BY root_id, effort
    ) t
    ORDER BY t.root_id, t.output_tokens DESC, ${effortRankSql(sql`t.effort`)} DESC,
      t.effort DESC
  )`;
}

type NumericLike = number | string | null;

/** One `tree_effort_split` row as `db.execute` returns it. */
export interface TreeEffortSplitSqlRow {
  root_id: number | string;
  part: TreeEffortPart;
  model_id: string;
  effort: string;
  calls: NumericLike;
  input_tokens: NumericLike;
  output_tokens: NumericLike;
  cache_read_tokens: NumericLike;
  cache_write_tokens: NumericLike;
  cost: NumericLike;
  session_row_id: number | string;
}

/** A `tree_effort_split` row with numbers parsed. */
export interface TreeEffortSplitRow {
  part: TreeEffortPart;
  /** `''` = unknown model. */
  modelId: string;
  /** `''` = not reported. */
  effort: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** USD; null = this part is unpriced. */
  cost: number | null;
  /** The tree node (`sessions.id`) the row belongs to; the root for `utility`. */
  sessionRowId: number;
}

function toNum(v: NumericLike): number | null {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** Parses one {@link TreeEffortSplitSqlRow}. */
export function readTreeEffortSplitRow(
  row: TreeEffortSplitSqlRow,
): TreeEffortSplitRow {
  return {
    part: row.part,
    modelId: row.model_id ?? '',
    effort: row.effort ?? '',
    calls: toNum(row.calls) ?? 0,
    inputTokens: toNum(row.input_tokens) ?? 0,
    outputTokens: toNum(row.output_tokens) ?? 0,
    cacheReadTokens: toNum(row.cache_read_tokens) ?? 0,
    cacheWriteTokens: toNum(row.cache_write_tokens) ?? 0,
    cost: toNum(row.cost),
    sessionRowId: Number(row.session_row_id),
  };
}

/**
 * Loads the effort split of each given root `sessions.id` in one query, keyed by that id (a root
 * with no rows is absent). For surfaces whose own query has no `descendant_sessions` /
 * `treeCostCtes` to embed {@link treeEffortSplitCtes} into.
 */
export async function loadTreeEffortSplit(
  db: DrizzleDb,
  rootIds: readonly number[],
): Promise<Map<number, TreeEffortSplitRow[]>> {
  const out = new Map<number, TreeEffortSplitRow[]>();
  if (rootIds.length === 0) return out;
  const idsArray = sql`${`{${rootIds.join(',')}}`}::bigint[]`;
  const result = await db.execute(sql`
    WITH RECURSIVE ${descendantSessionsCte(idsArray)},
    ${treeCostCtes(idsArray)},
    ${treeEffortSplitCtes(idsArray)}
    SELECT root_id, part, model_id, effort, calls, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, cost, session_row_id
    FROM tree_effort_split
    ORDER BY root_id, part, session_row_id, model_id, effort
  `);
  for (const raw of result.rows as unknown as TreeEffortSplitSqlRow[]) {
    const rootId = Number(raw.root_id);
    const list = out.get(rootId) ?? [];
    list.push(readTreeEffortSplitRow(raw));
    out.set(rootId, list);
  }
  return out;
}

/**
 * One CTE (no trailing comma) over `tree_effort_node_rows` ({@link treeEffortSplitCtes} earlier
 * in the same `WITH`): `tree_effort_mix(root_id, effort_mix)` — per root a JSON array of
 * `{ model, effort, outputTokens, calls }`, one entry per (model, level) of the tree's transcript
 * calls (lead and sub-agents; OTEL-only utility calls are left out, as in the dominant level).
 * `model` / `effort` are null for an unknown model / a level that was not reported. Reading
 * only `tree_effort_node_rows` leaves the utility-call pricing CTEs unreferenced, so Postgres
 * never runs them. A root with no rows has no row here.
 */
export function treeEffortMixSql(): SQL {
  return sql`tree_effort_mix AS (
    SELECT m.root_id,
      json_agg(json_build_object(
        'model', NULLIF(m.model_id, ''),
        'effort', NULLIF(m.effort, ''),
        'outputTokens', m.output_tokens,
        'calls', m.calls
      ) ORDER BY m.model_id, ${effortRankSql(sql`m.effort`)}, m.effort) AS effort_mix
    FROM (
      SELECT root_id, model_id, effort,
        SUM(output_tokens)::bigint AS output_tokens, SUM(calls)::bigint AS calls
      FROM tree_effort_node_rows
      GROUP BY root_id, model_id, effort
    ) m
    GROUP BY m.root_id
  )`;
}

// One `effortMix` entry of a session list row (`GET :repoId/sessions`).
/** Calls of one model at one effort level. */
export interface SessionEffortMixEntry {
  /** Id of the model. Null when it is unknown. */
  model: string | null;
  /** Effort level, such as `low`, `medium` or `high`. Null when it was not reported. */
  effort: string | null;
  /** Output tokens of these calls. */
  outputTokens: number;
  /**
   * Number of calls of the Claude API. 0 for a session recorded before Log Hub counted calls by
   * effort level; its tokens are still there.
   */
  calls: number;
}

/**
 * Parses a `tree_effort_mix.effort_mix` value (`json_agg` arrives parsed; bigint sums may arrive
 * as numbers or strings). `null` / absent → `[]`.
 */
export function readEffortMix(raw: unknown): SessionEffortMixEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: SessionEffortMixEntry[] = [];
  for (const item of raw as unknown[]) {
    if (item === null || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const num = (v: unknown): number => {
      const n =
        typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
      return Number.isFinite(n) ? n : 0;
    };
    out.push({
      model:
        typeof rec.model === 'string' && rec.model !== '' ? rec.model : null,
      effort:
        typeof rec.effort === 'string' && rec.effort !== '' ? rec.effort : null,
      outputTokens: num(rec.outputTokens),
      calls: num(rec.calls),
    });
  }
  return out;
}

/**
 * The dominant level of each given root `sessions.id` ({@link dominantEffortSql}), keyed by that
 * id; null = not reported. A root with no split rows (e.g. ingested before the effort table
 * existed) maps to null as well, so every given id has an entry.
 */
export async function loadTreeDominantEffort(
  db: DrizzleDb,
  rootIds: readonly number[],
): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  if (rootIds.length === 0) return out;
  for (const id of rootIds) out.set(id, null);
  const idsArray = sql`${`{${rootIds.join(',')}}`}::bigint[]`;
  const result = await db.execute(sql`
    WITH RECURSIVE ${descendantSessionsCte(idsArray)},
    ${treeCostCtes(idsArray)},
    ${treeEffortSplitCtes(idsArray)},
    ${dominantEffortSql()}
    SELECT root_id, dominant_effort FROM tree_dominant_effort
  `);
  for (const raw of result.rows as unknown as {
    root_id: number | string;
    dominant_effort: string | null;
  }[]) {
    out.set(Number(raw.root_id), raw.dominant_effort ?? null);
  }
  return out;
}
