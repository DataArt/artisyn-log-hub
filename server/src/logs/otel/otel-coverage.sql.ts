/**
 * Read SQL of the session OTEL coverage route (2026-12-10 otel-loss-waf-heal, FR-5): one query
 * returns the tree's transcript API calls, each priced per call, with its OTEL confirmation state,
 * plus the root's OTEL start and the tree owner's failed-chunk count. The classification itself is
 * the pure `computeOtelCoverage` (`otel-coverage.ts`).
 *
 * - **Calls:** `session_request_ids` of every live session of the tree (`descendant_sessions`,
 *   root included), deduplicated by request id. A request id that several tree sessions record
 *   (a sidechain line in the main log and the sub-agent's own log) keeps the deepest session's
 *   row, so a main-log sidechain row is used only when the owning sub-agent log has none.
 * - **Cost:** the per-call tier pricing of `costBreakdown` ({@link tieredCallCostSql} with the
 *   {@link callTierRatesSql} lateral) at the owning session's `session_stats.model` (as
 *   `session-cost-writer.ts` prices that session) as of the ROOT's {@link sessionPriceDateSql}.
 *   Rounded to integer micros per call; NULL when the model has no price. Never stored.
 * - **OTEL state:** per request id, from the root's `otel_calls` (index
 *   `idx_otel_calls_session_request_id`): `confirmed` = a row with the chunk bit,
 *   `realtime_only` = rows, none with the chunk bit.
 * - **OTEL start:** `MIN(otel_calls.event_time)` of the root, confirmed or not.
 * - **Failed chunks:** `otel_failed_chunks` records whose `session_id` is a tree session's id and
 *   whose `user_id` is the tree owner's.
 */
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';
import {
  callTierRatesSql,
  pricingAsOfSql,
  sessionPriceDateSql,
  tieredCallCostSql,
} from '../cost.sql';
import { descendantSessionsCte } from '../session-tree.sql';
import type { OtelCoverageInput } from './otel-coverage';
import { OTEL_SOURCE_CHUNK_BIT } from './otel-facts-writer';

type DbValue = string | number | null | undefined;
type DbDate = Date | string | null | undefined;

function isoOrNull(value: DbDate): string | null {
  if (value === null || value === undefined) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/**
 * The coverage input of the tree rooted at `rootId` (`sessions.id`). `ownerId` is the root's
 * uploader (null → no failed chunks are counted).
 */
export async function loadOtelCoverageInput(
  db: DrizzleDb,
  rootId: number,
  ownerId: number | null,
): Promise<OtelCoverageInput> {
  const rootArray = sql`ARRAY[${rootId}]::bigint[]`;
  const result = await db.execute(sql`
    WITH RECURSIVE ${descendantSessionsCte(rootArray)},
    tree_calls AS (
      SELECT DISTINCT ON (sri.request_id)
             sri.session_id, sri.request_id, sri.call_at,
             sri.input_tokens, sri.output_tokens, sri.cache_read_tokens,
             sri.cache_write_5m_tokens, sri.cache_write_1h_tokens,
             sri.input_tokens_fast, sri.output_tokens_fast, sri.web_search_requests
        FROM descendant_sessions d
        JOIN session_request_ids sri ON sri.session_id = d.id
       ORDER BY sri.request_id, d.depth DESC, d.id
    ),
    extras AS (
      SELECT ${sessionPriceDateSql(sql`${rootId}::integer`)} AS price_date,
             (SELECT MIN(oc.event_time) FROM otel_calls oc
               WHERE oc.session_id = ${rootId}) AS otel_start_at,
             (SELECT COUNT(*) FROM otel_failed_chunks f
               WHERE f.user_id = ${ownerId}::integer
                 AND f.session_id IN (SELECT session_id FROM descendant_sessions))
               AS failed_chunks
    )
    SELECT e.otel_start_at, e.failed_chunks,
           tc.request_id, tc.call_at,
           CASE WHEN p.model_id IS NOT NULL
             THEN ROUND(${tieredCallCostSql({ call: sql`tc`, pricing: sql`p`, tier: sql`ct` })} * 1000000.0)::bigint
             ELSE NULL END AS cost_usd_micros,
           COALESCE(o.confirmed, false) AS confirmed,
           COALESCE(o.present AND NOT o.confirmed, false) AS realtime_only
      FROM extras e
      LEFT JOIN tree_calls tc ON true
      LEFT JOIN session_stats ss ON ss.session_id = tc.session_id
      LEFT JOIN LATERAL (
        ${pricingAsOfSql(sql`ss.model`, sql`e.price_date`)}
      ) p ON true
      LEFT JOIN LATERAL (
        ${callTierRatesSql(sql`tc`, sql`p`)}
      ) ct ON true
      LEFT JOIN LATERAL (
        SELECT true AS present,
               BOOL_OR((oc.source_mask & ${OTEL_SOURCE_CHUNK_BIT}) <> 0) AS confirmed
          FROM otel_calls oc
         WHERE oc.session_id = ${rootId} AND oc.request_id = tc.request_id
        HAVING COUNT(*) > 0
      ) o ON true
  `);
  const rows = result.rows as unknown as {
    otel_start_at: DbDate;
    failed_chunks: DbValue;
    request_id: string | null;
    call_at: DbDate;
    cost_usd_micros: DbValue;
    confirmed: boolean;
    realtime_only: boolean;
  }[];
  const first = rows[0];
  return {
    otelStartAt: first ? isoOrNull(first.otel_start_at) : null,
    failedOtelChunks: first ? Number(first.failed_chunks ?? 0) : 0,
    calls: rows
      .filter((r) => r.request_id !== null)
      .map((r) => ({
        requestId: r.request_id ?? '',
        callAt: isoOrNull(r.call_at),
        costUsdMicros:
          r.cost_usd_micros === null || r.cost_usd_micros === undefined
            ? null
            : String(r.cost_usd_micros),
        confirmed: r.confirmed === true,
        realtimeOnly: r.realtime_only === true,
      })),
  };
}
