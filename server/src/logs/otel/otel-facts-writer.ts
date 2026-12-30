/**
 * OTEL facts writer (2026-10-30 otel-tabs-traces) — the only code that writes `otel_calls`,
 * `otel_spans`, `otel_cost_buckets`, `otel_session_totals`, `otel_agent_totals`,
 * `otel_session_state` and `otel_reclass_queue` rows, and the `source='otel'` rows of
 * `session_tags` (`sessions.service.ts` purges them); a new tag also re-evaluates the teams' session
 * rules for the root (`session-rules-writer.ts`). Used by the realtime ingest route, the projection drain
 * and the reclassification queue.
 *
 * Lock order (DD-2), the same for every writer: (realtime only) the advisory lock
 * `session-owner:<sessionId>` → `otel_session_state` `FOR UPDATE` ({@link lockOtelState}) → a
 * plain read of `sessions.deleted` → (only after a new tag) the locks of
 * `evaluateRootSessionRules`. Writers never lock `sessions` or `logs_otel` rows. Every
 * write stamps the state's next `seq` on each row it inserts or changes; a write that changes
 * nothing leaves `seq` alone.
 *
 * Every function takes the caller's transaction handle and must run inside the transaction that
 * holds the state lock.
 */
import { sql, type SQL } from 'drizzle-orm';
import { maxVersion } from '../../common/semver';
import type { DrizzleDb } from '../../database/database.module';
import { evaluateRootSessionRules } from '../session-rules/session-rules-writer';
import { descendantSessionsCte, topAncestorIdsSql } from '../session-tree.sql';
import {
  bucketStart5m,
  classifyOtelCall,
  isOtelCallProvisional,
  reclassCoveredSeq,
} from './otel-classify';
import type { OtelChangeKind, OtelStructure } from './otel-facts.types';
import {
  extractOtelAccount,
  extractOtelCalls,
  extractOtelSpans,
  extractOtelTags,
  maxHookVersion,
  type ExtractedOtelAccount,
  type ExtractedOtelCall,
  type ExtractedOtelSpan,
  type ExtractedOtelTag,
} from './otel-records';
import { OTEL_TAG_MAX_PAIRS } from './otel-facts.constants';
import { OTEL_SPAN_LLM_REQUEST } from './otel-span-names';

/** Which channel a write comes from. */
export type OtelSource = 'realtime' | 'chunk';

/** `source_mask` bit of a row seen on the realtime channel (DD-14). */
export const OTEL_SOURCE_REALTIME_BIT = 1;

/** `source_mask` bit of a row seen in a projected chunk (DD-14). */
export const OTEL_SOURCE_CHUNK_BIT = 2;

/** Depth cap of the span rollup walk; a cyclic parent chain stops here. */
const ROLLUP_MAX_DEPTH = 64;

function sourceBit(source: OtelSource): number {
  return source === 'realtime'
    ? OTEL_SOURCE_REALTIME_BIT
    : OTEL_SOURCE_CHUNK_BIT;
}

/**
 * Thrown by {@link lockOtelState} when the root session is soft-deleted (DD-2, DD-25): throwing
 * inside the transaction callback rolls the transaction back, so a deleted session never regrows
 * OTEL rows. Callers catch it outside the transaction (realtime → `ignored: 'deleted'`,
 * projection → the claimed rows are skipped).
 */
export class OtelSessionDeletedError extends Error {
  constructor(readonly rootId: number) {
    super(`OTEL write refused: session ${rootId} is deleted`);
    this.name = 'OtelSessionDeletedError';
  }
}

/**
 * One `otel_session_state` row, as read under the lock or as left by {@link applyOtelLines} in the
 * same transaction. Use it only inside that transaction.
 */
export interface OtelSessionState {
  sessionId: number;
  userId: number | null;
  seq: number;
  transcriptSeq: number | null;
  otelHookVersion: string | null;
  hasSpans: boolean;
  hasProvisional: boolean;
  rtLastAt: Date | null;
  chunkLastAt: Date | null;
  rtGapAt: Date | null;
  rtReceiverId: string | null;
  rtBatchSeq: number | null;
  createdAt: Date;
  /** Account fields Claude Code reports (DD-5 of otel-cost-attribution), latest-wins. */
  plan: string | null;
  seatType: string | null;
  provider: string | null;
  customBaseUrl: string | null;
  accountEventAt: Date | null;
  /**
   * Not a column: a write of this transaction found the stored live totals current or rebuilt
   * them, so later writes of the transaction skip the check (otel-live-view DD-22).
   */
  totalsFresh: boolean;
}

/** The state lock of one root (DD-2). */
export interface OtelStateLock {
  /** The locked row as read under the lock; `seq` follows {@link nextSeq}. */
  state: OtelSessionState;
  /**
   * The seq this transaction stamps on its rows: the first call bumps `otel_session_state.seq`
   * by one and returns it; later calls in the same transaction return the same value.
   */
  nextSeq(): Promise<number>;
}

type DbNumber = number | string | null;

interface StateDbRow {
  session_id: number | string;
  user_id: DbNumber;
  seq: number | string;
  transcript_seq: DbNumber;
  otel_hook_version: string | null;
  has_spans: boolean;
  has_provisional: boolean;
  rt_last_at: Date | string | null;
  chunk_last_at: Date | string | null;
  rt_gap_at: Date | string | null;
  rt_receiver_id: string | null;
  rt_batch_seq: DbNumber;
  created_at: Date | string;
  plan: string | null;
  seat_type: string | null;
  provider: string | null;
  custom_base_url: string | null;
  account_event_at: Date | string | null;
}

function numOrNull(value: DbNumber): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function dateOrNull(value: Date | string | null): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(value);
}

function toState(row: StateDbRow): OtelSessionState {
  return {
    sessionId: Number(row.session_id),
    userId: numOrNull(row.user_id),
    seq: Number(row.seq),
    transcriptSeq: numOrNull(row.transcript_seq),
    otelHookVersion: row.otel_hook_version,
    hasSpans: row.has_spans,
    hasProvisional: row.has_provisional,
    rtLastAt: dateOrNull(row.rt_last_at),
    chunkLastAt: dateOrNull(row.chunk_last_at),
    rtGapAt: dateOrNull(row.rt_gap_at),
    rtReceiverId: row.rt_receiver_id,
    rtBatchSeq: numOrNull(row.rt_batch_seq),
    createdAt: dateOrNull(row.created_at) ?? new Date(0),
    plan: row.plan,
    seatType: row.seat_type,
    provider: row.provider,
    customBaseUrl: row.custom_base_url,
    accountEventAt: dateOrNull(row.account_event_at),
    totalsFresh: false,
  };
}

/**
 * JSON text for a `jsonb` bind parameter. NUL characters are dropped from every string, since
 * Postgres `jsonb` / `text` reject `\u0000`; BigInts travel as decimal strings.
 */
function jsonParam(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'string') return v.split('\u0000').join('');
    if (typeof v === 'bigint') return v.toString();
    return v;
  });
}

/** A `jsonb` array of strings for `jsonb_array_elements_text`. */
function textArrayJson(values: readonly string[]): SQL {
  return sql`${jsonParam(values)}::jsonb`;
}

async function selectStateForUpdate(
  tx: DrizzleDb,
  rootId: number,
): Promise<OtelSessionState | null> {
  const result = await tx.execute(sql`
    SELECT session_id, user_id, seq, transcript_seq, otel_hook_version, has_spans,
           has_provisional, rt_last_at, chunk_last_at, rt_gap_at, rt_receiver_id,
           rt_batch_seq, created_at, plan, seat_type, provider, custom_base_url,
           account_event_at
      FROM otel_session_state
     WHERE session_id = ${rootId}
       FOR UPDATE
  `);
  const row = (result.rows as unknown as StateDbRow[])[0];
  return row ? toState(row) : null;
}

/**
 * Takes the OTEL state lock of a root session (DD-2 step 2 and 3).
 *
 * - `create: true` (realtime and projection only) first inserts the state row with
 *   `INSERT … ON CONFLICT DO NOTHING`, with `user_id` = `userId`; `create: false` never creates
 *   one, so a root without OTEL data keeps `hasOtel=false`.
 * - Then locks the row `FOR UPDATE` and returns `null` when there is none.
 * - Then reads `sessions.deleted` without a row lock and throws {@link OtelSessionDeletedError}
 *   (which rolls the transaction back) when it is true.
 */
export async function lockOtelState(
  tx: DrizzleDb,
  rootId: number,
  options: { create: boolean; userId?: number | null },
): Promise<OtelStateLock | null> {
  if (options.create) {
    await tx.execute(sql`
      INSERT INTO otel_session_state (session_id, user_id)
      VALUES (${rootId}, ${options.userId ?? null})
      ON CONFLICT (session_id) DO NOTHING
    `);
  }
  const state = await selectStateForUpdate(tx, rootId);
  if (!state) return null;

  const deleted = await tx.execute(sql`
    SELECT deleted FROM sessions WHERE id = ${rootId}
  `);
  const sessionRow = (deleted.rows as unknown as { deleted: boolean }[])[0];
  if (!sessionRow || sessionRow.deleted) {
    throw new OtelSessionDeletedError(rootId);
  }

  let reserved: number | null = null;
  return {
    state,
    async nextSeq(): Promise<number> {
      if (reserved !== null) return reserved;
      const bumped = await tx.execute(sql`
        UPDATE otel_session_state SET seq = seq + 1
         WHERE session_id = ${rootId}
        RETURNING seq
      `);
      const row = (bumped.rows as unknown as { seq: number | string }[])[0];
      reserved = Number(row.seq);
      state.seq = reserved;
      return reserved;
    },
  };
}

// ---------------------------------------------------------------------------
// Tree membership (DD-4 inputs)
// ---------------------------------------------------------------------------

interface TreeMembership {
  /** The tree has any `session_request_ids` row. */
  treeHasRequestIds: boolean;
  /** Request id → it is found only in sub-agent (non-root) transcripts of the tree. */
  inTree: Map<string, { inSubagentTranscript: boolean }>;
}

/**
 * Which of `requestIds` the root's session tree records in `session_request_ids`, and whether
 * the tree records any request id at all.
 */
async function loadTreeMembership(
  tx: DrizzleDb,
  rootId: number,
  requestIds: readonly string[],
): Promise<TreeMembership> {
  const rootArray = sql`${`{${Math.trunc(rootId)}}`}::bigint[]`;
  const result = await tx.execute(sql`
    WITH RECURSIVE ${descendantSessionsCte(rootArray)},
    wanted AS (
      SELECT DISTINCT jsonb_array_elements_text(${textArrayJson(requestIds)}) AS request_id
    )
    SELECT sri.request_id,
           NOT BOOL_OR(d.depth = 0) AS in_subagent,
           NULL::boolean AS tree_has
      FROM descendant_sessions d
      JOIN session_request_ids sri ON sri.session_id = d.id
      JOIN wanted w ON w.request_id = sri.request_id
     GROUP BY sri.request_id
    UNION ALL
    SELECT NULL, NULL, EXISTS (
      SELECT 1 FROM descendant_sessions d
        JOIN session_request_ids sri ON sri.session_id = d.id
    )
  `);
  const membership: TreeMembership = {
    treeHasRequestIds: false,
    inTree: new Map(),
  };
  for (const row of result.rows as unknown as {
    request_id: string | null;
    in_subagent: boolean | null;
    tree_has: boolean | null;
  }[]) {
    if (row.request_id === null) {
      membership.treeHasRequestIds = row.tree_has === true;
    } else {
      membership.inTree.set(row.request_id, {
        inSubagentTranscript: row.in_subagent === true,
      });
    }
  }
  return membership;
}

function structureOf(
  membership: TreeMembership,
  requestId: string | null,
  querySource: string | null,
  provisional: boolean,
  requestStatus: string | null,
): OtelStructure {
  const hit = requestId === null ? undefined : membership.inTree.get(requestId);
  return classifyOtelCall({
    inTree: hit !== undefined,
    inSubagentTranscript: hit?.inSubagentTranscript ?? false,
    querySource,
    treeHasRequestIds: membership.treeHasRequestIds,
    provisional,
    requestStatus,
  });
}

// ---------------------------------------------------------------------------
// Calls + bucket deltas (DD-3, DD-4, DD-7)
// ---------------------------------------------------------------------------

/** Highlight precedence when several changes land in one bucket key (strongest first). */
const KIND_RANK: Record<OtelChangeKind, number> = {
  update: 5,
  new: 4,
  fill: 3,
  reclass: 2,
  confirm: 1,
};

function strongerKind(a: OtelChangeKind, b: OtelChangeKind): OtelChangeKind {
  return KIND_RANK[a] >= KIND_RANK[b] ? a : b;
}

interface OldCallRow {
  call_key: string;
  request_id: string | null;
  query_source: string | null;
  model: string | null;
  claude_code_version: string | null;
  prompt_id: string | null;
  agent_id: string | null;
  event_time: Date | string;
  input_tokens: number | string;
  output_tokens: number | string;
  cache_read_tokens: number | string;
  cache_write_tokens: number | string;
  cost_usd_micros: number | string | null;
  cache_write_5m_tokens: number | string | null;
  cache_write_1h_tokens: number | string | null;
  effort: string | null;
  speed: string | null;
  skill_name: string | null;
  plugin_name: string | null;
  agent_name: string | null;
  mcp_server_name: string | null;
  mcp_tool_name: string | null;
  request_status: string | null;
  structure: OtelStructure;
  provisional: boolean;
  source_mask: number;
  first_seq: number | string;
}

/** The bucket grain dimensions every call contributes to (DD-7). */
interface BucketGrain {
  bucketStart: Date;
  structure: OtelStructure;
  querySource: string;
  model: string;
  ccVersion: string;
  skill: string;
  mcpServer: string;
  effort: string;
  speed: string;
}

/** The values one call contributes to its bucket. */
interface CallContribution extends BucketGrain {
  cost: bigint;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

interface BucketDelta extends BucketGrain {
  calls: number;
  cost: bigint;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  kind: OtelChangeKind;
}

function bucketKey(c: CallContribution): string {
  return [
    c.bucketStart.toISOString(),
    c.structure,
    c.querySource,
    c.model,
    c.ccVersion,
    c.skill,
    c.mcpServer,
    c.effort,
    c.speed,
  ].join('\u0000');
}

function addContribution(
  deltas: Map<string, BucketDelta>,
  c: CallContribution,
  sign: 1 | -1,
  kind: OtelChangeKind,
): void {
  const key = bucketKey(c);
  let delta = deltas.get(key);
  if (!delta) {
    delta = {
      bucketStart: c.bucketStart,
      structure: c.structure,
      querySource: c.querySource,
      model: c.model,
      ccVersion: c.ccVersion,
      skill: c.skill,
      mcpServer: c.mcpServer,
      effort: c.effort,
      speed: c.speed,
      calls: 0,
      cost: 0n,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      kind,
    };
    deltas.set(key, delta);
  }
  delta.calls += sign;
  delta.cost += sign === 1 ? c.cost : -c.cost;
  delta.inputTokens += sign * c.inputTokens;
  delta.outputTokens += sign * c.outputTokens;
  delta.cacheReadTokens += sign * c.cacheReadTokens;
  delta.cacheWriteTokens += sign * c.cacheWriteTokens;
  delta.kind = strongerKind(delta.kind, kind);
}

function isZeroDelta(d: BucketDelta): boolean {
  return (
    d.calls === 0 &&
    d.cost === 0n &&
    d.inputTokens === 0 &&
    d.outputTokens === 0 &&
    d.cacheReadTokens === 0 &&
    d.cacheWriteTokens === 0
  );
}

function contributionOfOld(row: OldCallRow): CallContribution {
  return {
    bucketStart: bucketStart5m(dateOrNull(row.event_time) ?? new Date(0)),
    structure: row.structure,
    querySource: row.query_source ?? '',
    model: row.model ?? '',
    ccVersion: row.claude_code_version ?? '',
    skill: row.skill_name ?? '',
    mcpServer: row.mcp_server_name ?? '',
    effort: row.effort ?? '',
    speed: row.speed ?? '',
    cost: row.cost_usd_micros === null ? 0n : BigInt(row.cost_usd_micros),
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    cacheReadTokens: Number(row.cache_read_tokens),
    cacheWriteTokens: Number(row.cache_write_tokens),
  };
}

function contributionOfNew(
  call: ExtractedOtelCall,
  structure: OtelStructure,
): CallContribution {
  return {
    bucketStart: bucketStart5m(call.eventTime),
    structure,
    querySource: call.querySource ?? '',
    model: call.model ?? '',
    ccVersion: call.claudeCodeVersion ?? '',
    skill: call.skillName ?? '',
    mcpServer: call.mcpServerName ?? '',
    effort: call.effort ?? '',
    speed: call.speed ?? '',
    cost: call.costUsdMicros ?? 0n,
    inputTokens: call.inputTokens,
    outputTokens: call.outputTokens,
    cacheReadTokens: call.cacheReadTokens,
    cacheWriteTokens: call.cacheWriteTokens,
  };
}

/** The call's data fields differ from the stored row (structure and mask aside). */
function callDataChanged(old: OldCallRow, call: ExtractedOtelCall): boolean {
  const oldCost =
    old.cost_usd_micros === null ? null : BigInt(old.cost_usd_micros);
  const oldTime = dateOrNull(old.event_time)?.getTime() ?? NaN;
  return (
    old.request_id !== call.requestId ||
    old.query_source !== call.querySource ||
    old.model !== call.model ||
    old.claude_code_version !== call.claudeCodeVersion ||
    old.prompt_id !== call.promptId ||
    old.agent_id !== call.agentId ||
    oldTime !== call.eventTime.getTime() ||
    Number(old.input_tokens) !== call.inputTokens ||
    Number(old.output_tokens) !== call.outputTokens ||
    Number(old.cache_read_tokens) !== call.cacheReadTokens ||
    Number(old.cache_write_tokens) !== call.cacheWriteTokens ||
    oldCost !== call.costUsdMicros ||
    numOrNull(old.cache_write_5m_tokens) !== call.cacheWrite5mTokens ||
    numOrNull(old.cache_write_1h_tokens) !== call.cacheWrite1hTokens ||
    old.effort !== call.effort ||
    old.speed !== call.speed ||
    old.skill_name !== call.skillName ||
    old.plugin_name !== call.pluginName ||
    old.agent_name !== call.agentName ||
    old.mcp_server_name !== call.mcpServerName ||
    old.mcp_tool_name !== call.mcpToolName ||
    (old.request_status ?? null) !== call.requestStatus
  );
}

/** Kind of a row first inserted by `source` (DD-3): a chunk into a realtime session is `fill`. */
function insertKind(
  source: OtelSource,
  sessionHasRealtime: boolean,
): OtelChangeKind {
  return source === 'chunk' && sessionHasRealtime ? 'fill' : 'new';
}

/**
 * Applies additive bucket deltas (DD-7): each non-zero delta is added to its key with this
 * write's `seq` and the strongest contributing kind. A zero delta writes nothing.
 */
async function applyBucketDeltas(
  tx: DrizzleDb,
  rootId: number,
  deltas: Iterable<BucketDelta>,
  seq: number,
): Promise<number> {
  const rows = [...deltas]
    .filter((d) => !isZeroDelta(d))
    .map((d) => ({
      bucket_start: d.bucketStart.toISOString(),
      structure: d.structure,
      query_source: d.querySource,
      model: d.model,
      cc_version: d.ccVersion,
      skill: d.skill,
      mcp_server: d.mcpServer,
      effort: d.effort,
      speed: d.speed,
      calls: d.calls,
      cost_usd_micros: d.cost,
      input_tokens: d.inputTokens,
      output_tokens: d.outputTokens,
      cache_read_tokens: d.cacheReadTokens,
      cache_write_tokens: d.cacheWriteTokens,
      change_kind: d.kind,
    }));
  if (rows.length === 0) return 0;
  const result = await tx.execute(sql`
    INSERT INTO otel_cost_buckets (
      session_id, user_id, bucket_start, structure, query_source, model, cc_version,
      skill, mcp_server, effort, speed,
      calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens,
      cache_write_tokens, seq, change_kind
    )
    SELECT ${rootId},
           (SELECT user_id FROM otel_session_state WHERE session_id = ${rootId}),
           r.bucket_start, r.structure, r.query_source, r.model, r.cc_version,
           r.skill, r.mcp_server, r.effort, r.speed,
           r.calls, r.cost_usd_micros, r.input_tokens, r.output_tokens,
           r.cache_read_tokens, r.cache_write_tokens, ${seq}, r.change_kind
      FROM jsonb_to_recordset(${jsonParam(rows)}::jsonb) AS r(
             bucket_start timestamptz, structure text, query_source text, model text,
             cc_version text, skill text, mcp_server text, effort text, speed text,
             calls integer, cost_usd_micros bigint, input_tokens bigint,
             output_tokens bigint, cache_read_tokens bigint, cache_write_tokens bigint,
             change_kind text)
    ON CONFLICT ON CONSTRAINT otel_cost_buckets_pk DO UPDATE SET
      user_id = COALESCE(otel_cost_buckets.user_id, EXCLUDED.user_id),
      calls = otel_cost_buckets.calls + EXCLUDED.calls,
      cost_usd_micros = otel_cost_buckets.cost_usd_micros + EXCLUDED.cost_usd_micros,
      input_tokens = otel_cost_buckets.input_tokens + EXCLUDED.input_tokens,
      output_tokens = otel_cost_buckets.output_tokens + EXCLUDED.output_tokens,
      cache_read_tokens = otel_cost_buckets.cache_read_tokens + EXCLUDED.cache_read_tokens,
      cache_write_tokens = otel_cost_buckets.cache_write_tokens + EXCLUDED.cache_write_tokens,
      seq = EXCLUDED.seq,
      change_kind = EXCLUDED.change_kind
  `);
  return result.rowCount ?? rows.length;
}

// ---------------------------------------------------------------------------
// Stored live totals (otel-live-view DD-22)
// ---------------------------------------------------------------------------

/** Agent key of the calls of a root's main thread (no `agent_id`), DD-3 of otel-live-view. */
export const OTEL_MAIN_AGENT_KEY = 'main';

/**
 * The `otel_agent_totals.agent_key` of a call (otel-live-view DD-3): its `agent_id`, or
 * {@link OTEL_MAIN_AGENT_KEY} when it has none; null for a `hidden` call, which has no agent row.
 */
export function otelAgentKeyOf(
  agentId: string | null,
  structure: OtelStructure,
): string | null {
  if (structure === 'hidden') return null;
  return agentId ?? OTEL_MAIN_AGENT_KEY;
}

/** An additive change of one totals row: −old / +new call contributions. */
interface OtelTotalsDelta {
  calls: number;
  cost: bigint;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Earliest / latest event time of the added (+new) calls; null = none added. */
  firstAt: Date | null;
  lastAt: Date | null;
}

interface OtelAgentTotalsDelta extends OtelTotalsDelta {
  agentKey: string;
  /** `agent_name` of the newest added call that reported one; null = none. */
  agentName: string | null;
  nameAt: Date | null;
}

function emptyTotalsDelta(): OtelTotalsDelta {
  return {
    calls: 0,
    cost: 0n,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    firstAt: null,
    lastAt: null,
  };
}

function agentDeltaOf(
  agentDeltas: Map<string, OtelAgentTotalsDelta>,
  agentKey: string,
): OtelAgentTotalsDelta {
  let delta = agentDeltas.get(agentKey);
  if (!delta) {
    delta = { ...emptyTotalsDelta(), agentKey, agentName: null, nameAt: null };
    agentDeltas.set(agentKey, delta);
  }
  return delta;
}

/** Adds one call contribution; `eventTime` widens the time range (only for +new). */
function addTotalsContribution(
  delta: OtelTotalsDelta,
  c: CallContribution,
  sign: 1 | -1,
  eventTime: Date | null,
): void {
  delta.calls += sign;
  delta.cost += sign === 1 ? c.cost : -c.cost;
  delta.inputTokens += sign * c.inputTokens;
  delta.outputTokens += sign * c.outputTokens;
  delta.cacheReadTokens += sign * c.cacheReadTokens;
  delta.cacheWriteTokens += sign * c.cacheWriteTokens;
  if (eventTime !== null) {
    if (delta.firstAt === null || eventTime < delta.firstAt) {
      delta.firstAt = eventTime;
    }
    if (delta.lastAt === null || eventTime > delta.lastAt) {
      delta.lastAt = eventTime;
    }
  }
}

function isEmptyAgentDelta(d: OtelAgentTotalsDelta): boolean {
  return (
    d.calls === 0 &&
    d.cost === 0n &&
    d.inputTokens === 0 &&
    d.outputTokens === 0 &&
    d.cacheReadTokens === 0 &&
    d.cacheWriteTokens === 0 &&
    d.firstAt === null &&
    d.agentName === null
  );
}

/**
 * The DD-22 freshness rule, evaluated on values read before a write stamps its buckets: the
 * root's `otel_session_totals.seq` is at least its newest `otel_cost_buckets.seq` (one backward
 * step on `idx_otel_cost_buckets_session_seq`). A root with no bucket row has no call either
 * (every call adds 1 to a bucket's `calls`), so a delta from zero is exact and needs no rebuild.
 * False for a session older than migration 0089 and for buckets written by an older server
 * process.
 */
function otelTotalsAreFresh(
  totalsSeq: number | null,
  bucketSeq: number | null,
): boolean {
  if (bucketSeq === null) return true;
  return totalsSeq !== null && totalsSeq >= bucketSeq;
}

/** Reads the two seqs of {@link otelTotalsAreFresh} for a root and applies the rule. */
async function readOtelTotalsFresh(
  tx: DrizzleDb,
  rootId: number,
): Promise<boolean> {
  const result = await tx.execute(sql`
    SELECT (SELECT t.seq FROM otel_session_totals t WHERE t.session_id = ${rootId})
             AS totals_seq,
           (SELECT b.seq FROM otel_cost_buckets b
             WHERE b.session_id = ${rootId}
             ORDER BY b.seq DESC LIMIT 1) AS bucket_seq
  `);
  const [row] = result.rows as unknown as {
    totals_seq: DbNumber;
    bucket_seq: DbNumber;
  }[];
  return otelTotalsAreFresh(
    numOrNull(row.totals_seq),
    numOrNull(row.bucket_seq),
  );
}

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/**
 * Applies additive totals deltas (DD-22) after {@link applyBucketDeltas} of the same write: the
 * sums are added, `first_call_at` / `last_call_at` widen with `LEAST` / `GREATEST` (both ignore
 * NULL), `agent_name` keeps its value unless a newer one is reported. The session row is always
 * stamped with `seq`, even with a zero delta, so it stays at least the root's newest bucket seq;
 * an agent delta that changes nothing writes nothing.
 */
async function applyOtelTotalsDeltas(
  tx: DrizzleDb,
  rootId: number,
  sessionDelta: OtelTotalsDelta,
  agentDeltas: Iterable<OtelAgentTotalsDelta>,
  seq: number,
): Promise<void> {
  const rows = [...agentDeltas]
    .filter((d) => !isEmptyAgentDelta(d))
    .map((d) => ({
      agent_key: d.agentKey,
      agent_name: d.agentName,
      calls: d.calls,
      cost_usd_micros: d.cost,
      input_tokens: d.inputTokens,
      output_tokens: d.outputTokens,
      cache_read_tokens: d.cacheReadTokens,
      cache_write_tokens: d.cacheWriteTokens,
      first_call_at: isoOrNull(d.firstAt),
      last_call_at: isoOrNull(d.lastAt),
    }));
  // One statement: the session upsert runs as a data-modifying CTE (always executed, even
  // when there is no agent row to write).
  await tx.execute(sql`
    WITH session_upsert AS (
      INSERT INTO otel_session_totals (
        session_id, calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens,
        cache_write_tokens, first_call_at, last_call_at, seq
      ) VALUES (
        ${rootId}, ${sessionDelta.calls}, ${sessionDelta.cost.toString()}::bigint,
        ${sessionDelta.inputTokens}, ${sessionDelta.outputTokens},
        ${sessionDelta.cacheReadTokens}, ${sessionDelta.cacheWriteTokens},
        ${isoOrNull(sessionDelta.firstAt)}::timestamptz,
        ${isoOrNull(sessionDelta.lastAt)}::timestamptz, ${seq}
      )
      ON CONFLICT (session_id) DO UPDATE SET
        calls = otel_session_totals.calls + EXCLUDED.calls,
        cost_usd_micros = otel_session_totals.cost_usd_micros + EXCLUDED.cost_usd_micros,
        input_tokens = otel_session_totals.input_tokens + EXCLUDED.input_tokens,
        output_tokens = otel_session_totals.output_tokens + EXCLUDED.output_tokens,
        cache_read_tokens = otel_session_totals.cache_read_tokens + EXCLUDED.cache_read_tokens,
        cache_write_tokens = otel_session_totals.cache_write_tokens
          + EXCLUDED.cache_write_tokens,
        first_call_at = LEAST(otel_session_totals.first_call_at, EXCLUDED.first_call_at),
        last_call_at = GREATEST(otel_session_totals.last_call_at, EXCLUDED.last_call_at),
        seq = GREATEST(otel_session_totals.seq, EXCLUDED.seq)
      RETURNING 1
    )
    INSERT INTO otel_agent_totals (
      session_id, agent_key, agent_name, calls, cost_usd_micros, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, first_call_at, last_call_at, seq
    )
    SELECT ${rootId}, r.agent_key, r.agent_name, r.calls, r.cost_usd_micros, r.input_tokens,
           r.output_tokens, r.cache_read_tokens, r.cache_write_tokens, r.first_call_at,
           r.last_call_at, ${seq}
      FROM jsonb_to_recordset(${jsonParam(rows)}::jsonb) AS r(
             agent_key text, agent_name text, calls integer, cost_usd_micros bigint,
             input_tokens bigint, output_tokens bigint, cache_read_tokens bigint,
             cache_write_tokens bigint, first_call_at timestamptz, last_call_at timestamptz)
    ON CONFLICT ON CONSTRAINT otel_agent_totals_pk DO UPDATE SET
      agent_name = COALESCE(EXCLUDED.agent_name, otel_agent_totals.agent_name),
      calls = otel_agent_totals.calls + EXCLUDED.calls,
      cost_usd_micros = otel_agent_totals.cost_usd_micros + EXCLUDED.cost_usd_micros,
      input_tokens = otel_agent_totals.input_tokens + EXCLUDED.input_tokens,
      output_tokens = otel_agent_totals.output_tokens + EXCLUDED.output_tokens,
      cache_read_tokens = otel_agent_totals.cache_read_tokens + EXCLUDED.cache_read_tokens,
      cache_write_tokens = otel_agent_totals.cache_write_tokens + EXCLUDED.cache_write_tokens,
      first_call_at = LEAST(otel_agent_totals.first_call_at, EXCLUDED.first_call_at),
      last_call_at = GREATEST(otel_agent_totals.last_call_at, EXCLUDED.last_call_at),
      seq = GREATEST(otel_agent_totals.seq, EXCLUDED.seq)
  `);
}

/**
 * Recomputes a root's `otel_session_totals` and `otel_agent_totals` from its `otel_calls`
 * (DD-22) with exact sums and times: the session row is always written (stamped `seq`); agent
 * rows are grouped by {@link otelAgentKeyOf} (hidden calls excluded), only changed keys are
 * written, and a stored agent with no calls left is zeroed, never deleted.
 */
export async function rebuildOtelTotals(
  tx: DrizzleDb,
  rootId: number,
  seq: number,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO otel_session_totals (
      session_id, calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens,
      cache_write_tokens, first_call_at, last_call_at, seq
    )
    SELECT ${rootId},
           COUNT(*)::int,
           COALESCE(SUM(cost_usd_micros), 0)::bigint,
           COALESCE(SUM(input_tokens), 0)::bigint,
           COALESCE(SUM(output_tokens), 0)::bigint,
           COALESCE(SUM(cache_read_tokens), 0)::bigint,
           COALESCE(SUM(cache_write_tokens), 0)::bigint,
           MIN(event_time), MAX(event_time), ${seq}
      FROM otel_calls
     WHERE session_id = ${rootId}
    ON CONFLICT (session_id) DO UPDATE SET
      calls = EXCLUDED.calls,
      cost_usd_micros = EXCLUDED.cost_usd_micros,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      cache_read_tokens = EXCLUDED.cache_read_tokens,
      cache_write_tokens = EXCLUDED.cache_write_tokens,
      first_call_at = EXCLUDED.first_call_at,
      last_call_at = EXCLUDED.last_call_at,
      seq = GREATEST(otel_session_totals.seq, EXCLUDED.seq)
  `);

  await tx.execute(sql`
    WITH target AS (
      SELECT COALESCE(agent_id, ${OTEL_MAIN_AGENT_KEY}) AS agent_key,
             (array_agg(agent_name ORDER BY event_time DESC)
                FILTER (WHERE agent_name IS NOT NULL))[1] AS agent_name,
             COUNT(*)::int AS calls,
             COALESCE(SUM(cost_usd_micros), 0)::bigint AS cost_usd_micros,
             COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens,
             COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
             COALESCE(SUM(cache_read_tokens), 0)::bigint AS cache_read_tokens,
             COALESCE(SUM(cache_write_tokens), 0)::bigint AS cache_write_tokens,
             MIN(event_time) AS first_call_at,
             MAX(event_time) AS last_call_at
        FROM otel_calls
       WHERE session_id = ${rootId}
         AND structure <> 'hidden'
       GROUP BY 1
    ),
    cur AS (
      SELECT * FROM otel_agent_totals WHERE session_id = ${rootId}
    ),
    diff AS (
      SELECT COALESCE(t.agent_key, a.agent_key) AS agent_key,
             COALESCE(t.agent_name, a.agent_name) AS agent_name,
             COALESCE(t.calls, 0) AS calls,
             COALESCE(t.cost_usd_micros, 0) AS cost_usd_micros,
             COALESCE(t.input_tokens, 0) AS input_tokens,
             COALESCE(t.output_tokens, 0) AS output_tokens,
             COALESCE(t.cache_read_tokens, 0) AS cache_read_tokens,
             COALESCE(t.cache_write_tokens, 0) AS cache_write_tokens,
             t.first_call_at,
             t.last_call_at
        FROM target t
        FULL JOIN cur a ON a.agent_key = t.agent_key
       WHERE a.session_id IS NULL
          OR ROW(a.calls, a.cost_usd_micros, a.input_tokens, a.output_tokens,
                 a.cache_read_tokens, a.cache_write_tokens, a.first_call_at,
                 a.last_call_at, a.agent_name)
             IS DISTINCT FROM
             ROW(COALESCE(t.calls, 0), COALESCE(t.cost_usd_micros, 0),
                 COALESCE(t.input_tokens, 0), COALESCE(t.output_tokens, 0),
                 COALESCE(t.cache_read_tokens, 0), COALESCE(t.cache_write_tokens, 0),
                 t.first_call_at, t.last_call_at, COALESCE(t.agent_name, a.agent_name))
    )
    INSERT INTO otel_agent_totals (
      session_id, agent_key, agent_name, calls, cost_usd_micros, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, first_call_at, last_call_at, seq
    )
    SELECT ${rootId}, d.agent_key, d.agent_name, d.calls, d.cost_usd_micros, d.input_tokens,
           d.output_tokens, d.cache_read_tokens, d.cache_write_tokens, d.first_call_at,
           d.last_call_at, ${seq}
      FROM diff d
    ON CONFLICT ON CONSTRAINT otel_agent_totals_pk DO UPDATE SET
      agent_name = EXCLUDED.agent_name,
      calls = EXCLUDED.calls,
      cost_usd_micros = EXCLUDED.cost_usd_micros,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      cache_read_tokens = EXCLUDED.cache_read_tokens,
      cache_write_tokens = EXCLUDED.cache_write_tokens,
      first_call_at = EXCLUDED.first_call_at,
      last_call_at = EXCLUDED.last_call_at,
      seq = GREATEST(otel_agent_totals.seq, EXCLUDED.seq)
  `);
}

/** Outcome of {@link upsertOtelCalls}. */
export interface OtelCallsUpsertResult {
  /** `otel_calls` rows inserted or changed (stamped with `seq`). */
  changed: number;
  /** `otel_cost_buckets` rows written. */
  bucketsChanged: number;
  /** Any written call is provisional (feeds `has_provisional`). */
  anyProvisional: boolean;
  /** The stored live totals are known to be current after this write. */
  totalsFresh: boolean;
}

/**
 * Upserts extracted calls into `otel_calls` (DD-3, DD-4, DD-7):
 * - reads the existing rows of the batch's keys `FOR UPDATE`;
 * - ORs the source bit into `source_mask`; `first_seq` is set on insert only;
 * - classifies `structure` with {@link classifyOtelCall} (`provisional` from `first_seq` vs the
 *   state's `transcript_seq`);
 * - `change_kind`: insert → `new`, or `fill` for a chunk into a session with realtime data; a
 *   changed value → `update`; only the mask → `confirm`; only structure → `reclass`; nothing
 *   changed → no write;
 * - subtracts each changed row's old bucket contribution and adds its new one;
 * - the same −old / +new contributions update the stored live totals
 *   ({@link applyOtelTotalsDeltas}), or {@link rebuildOtelTotals} runs when the totals row is
 *   not current (otel-live-view DD-22). The check is skipped when `state.totalsFresh` says that
 *   an earlier write of the transaction left them current.
 *
 * `state` is the root's state before this write. `seq` is the value this write stamps; the caller persists it in the state row.
 */
export async function upsertOtelCalls(
  tx: DrizzleDb,
  rootId: number,
  calls: readonly ExtractedOtelCall[],
  source: OtelSource,
  seq: number,
  state: OtelSessionState,
): Promise<OtelCallsUpsertResult> {
  const result: OtelCallsUpsertResult = {
    changed: 0,
    bucketsChanged: 0,
    anyProvisional: false,
    totalsFresh: state.totalsFresh,
  };
  if (calls.length === 0) return result;

  // The totals / bucket seqs are read before this write stamps any bucket (DD-22 freshness).
  if (!result.totalsFresh) {
    result.totalsFresh = await readOtelTotalsFresh(tx, rootId);
  }

  const keys = calls.map((c) => c.callKey);
  const oldRes = await tx.execute(sql`
    SELECT call_key, request_id, query_source, model, claude_code_version, prompt_id,
           agent_id, event_time, input_tokens, output_tokens, cache_read_tokens,
           cache_write_tokens, cost_usd_micros, cache_write_5m_tokens,
           cache_write_1h_tokens, effort, speed, skill_name, plugin_name, agent_name,
           mcp_server_name, mcp_tool_name, request_status, structure, provisional,
           source_mask, first_seq
      FROM otel_calls
     WHERE session_id = ${rootId}
       AND call_key IN (SELECT jsonb_array_elements_text(${textArrayJson(keys)}))
       FOR UPDATE
  `);
  const oldByKey = new Map<string, OldCallRow>();
  for (const row of oldRes.rows as unknown as OldCallRow[]) {
    oldByKey.set(row.call_key, row);
  }

  const requestIds = [
    ...new Set(
      calls.map((c) => c.requestId).filter((id): id is string => id !== null),
    ),
  ];
  const membership = await loadTreeMembership(tx, rootId, requestIds);

  const bit = sourceBit(source);
  const deltas = new Map<string, BucketDelta>();
  const sessionDelta = emptyTotalsDelta();
  const agentDeltas = new Map<string, OtelAgentTotalsDelta>();
  const writes: Record<string, unknown>[] = [];

  for (const call of calls) {
    const old = oldByKey.get(call.callKey);
    const firstSeq = old ? Number(old.first_seq) : seq;
    const provisional = isOtelCallProvisional(firstSeq, state.transcriptSeq);
    const structure = structureOf(
      membership,
      call.requestId,
      call.querySource,
      provisional,
      call.requestStatus,
    );
    const sourceMask = (old?.source_mask ?? 0) | bit;

    let kind: OtelChangeKind;
    if (!old) {
      kind = insertKind(source, state.rtLastAt !== null);
    } else if (callDataChanged(old, call)) {
      kind = 'update';
    } else if (sourceMask !== old.source_mask) {
      kind = 'confirm';
    } else if (structure !== old.structure || provisional !== old.provisional) {
      kind = 'reclass';
    } else {
      continue;
    }

    if (old) {
      const oldC = contributionOfOld(old);
      addContribution(deltas, oldC, -1, kind);
      addTotalsContribution(sessionDelta, oldC, -1, null);
      const oldAgent = otelAgentKeyOf(old.agent_id, old.structure);
      if (oldAgent !== null) {
        addTotalsContribution(
          agentDeltaOf(agentDeltas, oldAgent),
          oldC,
          -1,
          null,
        );
      }
    }
    const newC = contributionOfNew(call, structure);
    addContribution(deltas, newC, 1, kind);
    addTotalsContribution(sessionDelta, newC, 1, call.eventTime);
    const newAgent = otelAgentKeyOf(call.agentId, structure);
    if (newAgent !== null) {
      const agentDelta = agentDeltaOf(agentDeltas, newAgent);
      addTotalsContribution(agentDelta, newC, 1, call.eventTime);
      if (
        call.agentName !== null &&
        (agentDelta.nameAt === null || call.eventTime >= agentDelta.nameAt)
      ) {
        agentDelta.agentName = call.agentName;
        agentDelta.nameAt = call.eventTime;
      }
    }
    if (provisional) result.anyProvisional = true;

    writes.push({
      call_key: call.callKey,
      request_id: call.requestId,
      query_source: call.querySource,
      model: call.model,
      claude_code_version: call.claudeCodeVersion,
      prompt_id: call.promptId,
      agent_id: call.agentId,
      event_time: call.eventTime.toISOString(),
      input_tokens: call.inputTokens,
      output_tokens: call.outputTokens,
      cache_read_tokens: call.cacheReadTokens,
      cache_write_tokens: call.cacheWriteTokens,
      cost_usd_micros: call.costUsdMicros,
      cache_write_5m_tokens: call.cacheWrite5mTokens,
      cache_write_1h_tokens: call.cacheWrite1hTokens,
      effort: call.effort,
      speed: call.speed,
      skill_name: call.skillName,
      plugin_name: call.pluginName,
      agent_name: call.agentName,
      mcp_server_name: call.mcpServerName,
      mcp_tool_name: call.mcpToolName,
      request_status: call.requestStatus,
      structure,
      provisional,
      source_mask: sourceMask,
      first_seq: firstSeq,
      change_kind: kind,
    });
  }
  if (writes.length === 0) return result;

  await tx.execute(sql`
    INSERT INTO otel_calls (
      session_id, call_key, request_id, query_source, model, claude_code_version, prompt_id,
      agent_id, event_time, input_tokens, output_tokens, cache_read_tokens,
      cache_write_tokens, cost_usd_micros, cache_write_5m_tokens, cache_write_1h_tokens,
      effort, speed, skill_name, plugin_name, agent_name, mcp_server_name, mcp_tool_name,
      request_status, structure, provisional, source_mask, first_seq, seq, change_kind
    )
    SELECT ${rootId}, r.call_key, r.request_id, r.query_source, r.model,
           r.claude_code_version, r.prompt_id, r.agent_id, r.event_time, r.input_tokens,
           r.output_tokens, r.cache_read_tokens, r.cache_write_tokens, r.cost_usd_micros,
           r.cache_write_5m_tokens, r.cache_write_1h_tokens, r.effort, r.speed,
           r.skill_name, r.plugin_name, r.agent_name, r.mcp_server_name, r.mcp_tool_name,
           r.request_status, r.structure, r.provisional, r.source_mask, r.first_seq, ${seq},
           r.change_kind
      FROM jsonb_to_recordset(${jsonParam(writes)}::jsonb) AS r(
             call_key text, request_id text, query_source text, model text,
             claude_code_version text, prompt_id text, agent_id text,
             event_time timestamptz, input_tokens bigint, output_tokens bigint,
             cache_read_tokens bigint, cache_write_tokens bigint, cost_usd_micros bigint,
             cache_write_5m_tokens bigint, cache_write_1h_tokens bigint, effort text,
             speed text, skill_name text, plugin_name text, agent_name text,
             mcp_server_name text, mcp_tool_name text, request_status text,
             structure text, provisional boolean, source_mask smallint, first_seq bigint,
             change_kind text)
    ON CONFLICT ON CONSTRAINT otel_calls_pk DO UPDATE SET
      request_id = EXCLUDED.request_id,
      query_source = EXCLUDED.query_source,
      model = EXCLUDED.model,
      claude_code_version = EXCLUDED.claude_code_version,
      prompt_id = EXCLUDED.prompt_id,
      agent_id = EXCLUDED.agent_id,
      event_time = EXCLUDED.event_time,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      cache_read_tokens = EXCLUDED.cache_read_tokens,
      cache_write_tokens = EXCLUDED.cache_write_tokens,
      cost_usd_micros = EXCLUDED.cost_usd_micros,
      cache_write_5m_tokens = EXCLUDED.cache_write_5m_tokens,
      cache_write_1h_tokens = EXCLUDED.cache_write_1h_tokens,
      effort = EXCLUDED.effort,
      speed = EXCLUDED.speed,
      skill_name = EXCLUDED.skill_name,
      plugin_name = EXCLUDED.plugin_name,
      agent_name = EXCLUDED.agent_name,
      mcp_server_name = EXCLUDED.mcp_server_name,
      mcp_tool_name = EXCLUDED.mcp_tool_name,
      request_status = EXCLUDED.request_status,
      structure = EXCLUDED.structure,
      provisional = EXCLUDED.provisional,
      source_mask = EXCLUDED.source_mask,
      seq = EXCLUDED.seq,
      change_kind = EXCLUDED.change_kind
  `);
  result.changed = writes.length;
  result.bucketsChanged = await applyBucketDeltas(
    tx,
    rootId,
    deltas.values(),
    seq,
  );
  if (result.totalsFresh) {
    await applyOtelTotalsDeltas(
      tx,
      rootId,
      sessionDelta,
      agentDeltas.values(),
      seq,
    );
  } else {
    await rebuildOtelTotals(tx, rootId, seq);
    result.totalsFresh = true;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Spans + rollup (DD-3, DD-10, DD-11)
// ---------------------------------------------------------------------------

/** Outcome of {@link upsertOtelSpans}. */
export interface OtelSpansUpsertResult {
  /** `otel_spans` rows inserted, changed or re-costed (stamped with `seq`). */
  changed: number;
  /** Traces with a written span: the input of {@link recomputeSpanRollups}. */
  traceIds: string[];
}

/** The span columns whose change makes an upsert an `update` (cost included). */
const SPAN_DATA_COLUMNS = [
  'parent_span_id',
  'name',
  'start_time',
  'end_time',
  'request_id',
  'agent_id',
  'query_source',
  'context',
  'attributes',
  'cost_usd_micros',
] as const;

function rowOf(prefix: string): SQL {
  return sql.raw(
    `ROW(${SPAN_DATA_COLUMNS.map((c) => `${prefix}.${c}`).join(', ')})`,
  );
}

/**
 * Upserts extracted spans into `otel_spans` (DD-3, DD-11):
 * - an `llm_request` span takes `cost_usd_micros` from `otel_calls` by
 *   `(session_id, request_id)`;
 * - an existing span gets `update` when a value changed, `confirm` when only `source_mask` grew,
 *   and is left alone otherwise; an insert is `new` (or `fill`, see {@link upsertOtelCalls});
 * - then re-costs the existing `llm_request` spans whose call was written by this write (calls
 *   stamped `seq`), so the cost arrives in either order. A span already stamped by this write
 *   keeps its kind.
 *
 * Run it after {@link upsertOtelCalls} of the same write, with the same `state` (the root's
 * state before the write).
 */
export async function upsertOtelSpans(
  tx: DrizzleDb,
  rootId: number,
  spans: readonly ExtractedOtelSpan[],
  source: OtelSource,
  seq: number,
  state: OtelSessionState,
): Promise<OtelSpansUpsertResult> {
  const traceIds = new Set<string>();
  let changed = 0;

  if (spans.length > 0) {
    const kind = insertKind(source, state.rtLastAt !== null);

    const rows = spans.map((s) => ({
      trace_id: s.traceId,
      span_id: s.spanId,
      parent_span_id: s.parentSpanId,
      name: s.name,
      start_time: s.startTime.toISOString(),
      end_time: s.endTime === null ? null : s.endTime.toISOString(),
      request_id: s.requestId,
      agent_id: s.agentId,
      query_source: s.querySource,
      context: s.context,
      attributes: s.attributes,
    }));
    const upserted = await tx.execute(sql`
      INSERT INTO otel_spans (
        session_id, trace_id, span_id, parent_span_id, name, start_time, end_time,
        request_id, agent_id, query_source, context, attributes, cost_usd_micros,
        rollup_cost_usd_micros, source_mask, first_seq, seq, change_kind
      )
      SELECT ${rootId}, r.trace_id, r.span_id, r.parent_span_id, r.name, r.start_time,
             r.end_time, r.request_id, r.agent_id, r.query_source, r.context,
             COALESCE(r.attributes, '{}'::jsonb),
             CASE WHEN r.name = ${OTEL_SPAN_LLM_REQUEST} THEN c.cost_usd_micros END,
             NULL, ${sourceBit(source)}, ${seq}, ${seq}, ${kind}
        FROM jsonb_to_recordset(${jsonParam(rows)}::jsonb) AS r(
               trace_id text, span_id text, parent_span_id text, name text,
               start_time timestamptz, end_time timestamptz, request_id text, agent_id text,
               query_source text, context text, attributes jsonb)
        LEFT JOIN otel_calls c
          ON c.session_id = ${rootId} AND c.request_id = r.request_id
      ON CONFLICT ON CONSTRAINT otel_spans_pk DO UPDATE SET
        parent_span_id = EXCLUDED.parent_span_id,
        name = EXCLUDED.name,
        start_time = EXCLUDED.start_time,
        end_time = EXCLUDED.end_time,
        request_id = EXCLUDED.request_id,
        agent_id = EXCLUDED.agent_id,
        query_source = EXCLUDED.query_source,
        context = EXCLUDED.context,
        attributes = EXCLUDED.attributes,
        cost_usd_micros = EXCLUDED.cost_usd_micros,
        source_mask = otel_spans.source_mask | EXCLUDED.source_mask,
        seq = EXCLUDED.seq,
        change_kind = CASE
          WHEN ${rowOf('otel_spans')} IS DISTINCT FROM ${rowOf('EXCLUDED')} THEN 'update'
          ELSE 'confirm'
        END
      WHERE ${rowOf('otel_spans')} IS DISTINCT FROM ${rowOf('EXCLUDED')}
         OR (otel_spans.source_mask | EXCLUDED.source_mask) <> otel_spans.source_mask
      RETURNING trace_id
    `);
    for (const row of upserted.rows as unknown as { trace_id: string }[]) {
      traceIds.add(row.trace_id);
      changed++;
    }
  }

  const recosted = await tx.execute(sql`
    UPDATE otel_spans s SET
      cost_usd_micros = c.cost_usd_micros,
      seq = ${seq},
      change_kind = CASE WHEN s.seq = ${seq} THEN s.change_kind ELSE 'update' END
      FROM otel_calls c
     WHERE s.session_id = ${rootId}
       AND s.name = ${OTEL_SPAN_LLM_REQUEST}
       AND s.request_id IS NOT NULL
       AND c.session_id = ${rootId}
       AND c.seq = ${seq}
       AND c.request_id = s.request_id
       AND s.cost_usd_micros IS DISTINCT FROM c.cost_usd_micros
    RETURNING s.trace_id, (s.first_seq = ${seq}) AS inserted_now
  `);
  for (const row of recosted.rows as unknown as {
    trace_id: string;
    inserted_now: boolean;
  }[]) {
    traceIds.add(row.trace_id);
    if (!row.inserted_now) changed++;
  }

  return { changed, traceIds: [...traceIds] };
}

/**
 * Recomputes `rollup_cost_usd_micros` = own cost + Σ child rollups of every span of the given
 * traces with one recursive walk (DD-11). An orphan (parent not yet arrived) is rolled up as a
 * root. Only rows whose rollup changed are written and stamped `seq` (`update`, unless the row
 * was already stamped by this write). Returns the number of rows written.
 */
export async function recomputeSpanRollups(
  tx: DrizzleDb,
  rootId: number,
  traceIds: readonly string[],
  seq: number,
): Promise<number> {
  if (traceIds.length === 0) return 0;
  const result = await tx.execute(sql`
    WITH RECURSIVE sp AS (
      SELECT trace_id, span_id, parent_span_id, cost_usd_micros
        FROM otel_spans
       WHERE session_id = ${rootId}
         AND trace_id IN (SELECT jsonb_array_elements_text(${textArrayJson(traceIds)}))
    ),
    walk AS (
      SELECT trace_id, span_id AS anc_id, span_id AS cur_id, cost_usd_micros, 0 AS depth
        FROM sp
      UNION ALL
      SELECT w.trace_id, w.anc_id, c.span_id, c.cost_usd_micros, w.depth + 1
        FROM walk w
        JOIN sp c
          ON c.trace_id = w.trace_id
         AND c.parent_span_id = w.cur_id
         AND c.span_id <> w.cur_id
       WHERE w.depth < ${ROLLUP_MAX_DEPTH}
    ),
    roll AS (
      SELECT trace_id, anc_id, SUM(cost_usd_micros)::bigint AS rollup
        FROM walk
       GROUP BY trace_id, anc_id
    )
    UPDATE otel_spans s SET
      rollup_cost_usd_micros = roll.rollup,
      seq = ${seq},
      change_kind = CASE WHEN s.seq = ${seq} THEN s.change_kind ELSE 'update' END
      FROM roll
     WHERE s.session_id = ${rootId}
       AND s.trace_id = roll.trace_id
       AND s.span_id = roll.anc_id
       AND s.rollup_cost_usd_micros IS DISTINCT FROM roll.rollup
    RETURNING (s.first_seq = ${seq}) AS inserted_now
  `);
  return (result.rows as unknown as { inserted_now: boolean }[]).filter(
    (r) => !r.inserted_now,
  ).length;
}

// ---------------------------------------------------------------------------
// One write: realtime batch or projected chunk
// ---------------------------------------------------------------------------

/** The account columns of `otel_session_state` after merging one batch (DD-5). */
interface MergedOtelAccount {
  plan: string | null;
  seatType: string | null;
  provider: string | null;
  customBaseUrl: string | null;
  eventAt: Date | null;
  /** Any of the four stored values changed. */
  changed: boolean;
}

/**
 * Latest-wins merge of a batch's account fields into the locked state row (DD-5 of
 * otel-cost-attribution): a non-null batch value overwrites the stored one when the stored value
 * is NULL or the batch's event time is not older than `account_event_at`; NULL never overwrites.
 * `account_event_at` becomes the greater of the two times. Runs on the row read `FOR UPDATE`, so
 * the result is written back as plain values.
 */
function mergeOtelAccount(
  state: OtelSessionState,
  batch: ExtractedOtelAccount | null,
): MergedOtelAccount {
  const stored: MergedOtelAccount = {
    plan: state.plan,
    seatType: state.seatType,
    provider: state.provider,
    customBaseUrl: state.customBaseUrl,
    eventAt: state.accountEventAt,
    changed: false,
  };
  if (!batch) return stored;
  const storedAt = state.accountEventAt;
  const notOlder = storedAt === null || batch.eventAt >= storedAt;
  const pick = (current: string | null, next: string | null): string | null =>
    next !== null && (current === null || notOlder) ? next : current;
  const merged: MergedOtelAccount = {
    plan: pick(state.plan, batch.plan),
    seatType: pick(state.seatType, batch.seatType),
    provider: pick(state.provider, batch.provider),
    customBaseUrl: pick(state.customBaseUrl, batch.customBaseUrl),
    eventAt:
      storedAt === null || batch.eventAt > storedAt ? batch.eventAt : storedAt,
    changed: false,
  };
  merged.changed =
    merged.plan !== state.plan ||
    merged.seatType !== state.seatType ||
    merged.provider !== state.provider ||
    merged.customBaseUrl !== state.customBaseUrl;
  return merged;
}

/**
 * Upserts a root's `source='otel'` tag pairs (2026-11-24 otel-session-tags, FR-2 / FR-3), inside
 * the transaction that holds the state lock, so the chunk and realtime writers of one root are
 * serialized and cannot race past {@link OTEL_TAG_MAX_PAIRS}. Pairs already stored are skipped
 * (idempotent; `ON CONFLICT DO NOTHING` as the last guard); new pairs are inserted in extraction
 * order up to the cap — first written wins, later ones are ignored. A deleted root gets nothing
 * (checked in the INSERT itself, on top of {@link lockOtelState}'s check). Tag writes do not touch
 * `seq`: tags are not part of the OTEL tab's `since=` delta. When a pair was inserted, the root's
 * matches with the teams' session rules are evaluated again in the same transaction. Returns the
 * number of rows inserted.
 */
async function upsertOtelTags(
  tx: DrizzleDb,
  rootId: number,
  tags: readonly ExtractedOtelTag[],
): Promise<number> {
  if (tags.length === 0) return 0;
  const counted = await tx.execute(sql`
    SELECT count(*)::int AS n
      FROM session_tags
     WHERE session_id = ${rootId} AND source = 'otel'
  `);
  const stored = Number(
    (counted.rows as unknown as { n: number }[])[0]?.n ?? 0,
  );
  const room = OTEL_TAG_MAX_PAIRS - stored;
  if (room <= 0) return 0;
  const pairs = jsonParam(tags.map((t) => [t.key, t.value]));
  const inserted = await tx.execute(sql`
    INSERT INTO session_tags (session_id, key, value, source)
    SELECT ${rootId}, p.pair->>0, p.pair->>1, 'otel'
      FROM jsonb_array_elements(${pairs}::jsonb) WITH ORDINALITY AS p(pair, ord)
     WHERE EXISTS (
             SELECT 1 FROM sessions s WHERE s.id = ${rootId} AND s.deleted = false
           )
       AND NOT EXISTS (
             SELECT 1 FROM session_tags t
              WHERE t.session_id = ${rootId}
                AND t.key = p.pair->>0
                AND t.value = p.pair->>1
                AND t.source = 'otel'
           )
     ORDER BY p.ord
     LIMIT ${room}
    ON CONFLICT (session_id, key, value, source) DO NOTHING
  `);
  const added = inserted.rowCount ?? 0;
  if (added > 0) await evaluateRootSessionRules(tx, rootId);
  return added;
}

/**
 * The light tag-only upgrade of an already projected chunk (2026-11-24 otel-session-tags): upserts
 * the lines' user tags for the root and nothing else — no calls, spans, buckets or `seq` change.
 * The caller holds the root's state lock ({@link lockOtelState}) in `tx`, exactly as for
 * {@link applyOtelLines}, so the 500-pair cap cannot be raced. Returns the rows inserted.
 */
export async function applyOtelTagsOnly(
  tx: DrizzleDb,
  rootId: number,
  lines: readonly unknown[],
): Promise<number> {
  return upsertOtelTags(tx, rootId, extractOtelTags(lines));
}

/** Outcome of {@link applyOtelLines}. */
export interface OtelApplyResult {
  /** The state's `seq` after the write (unchanged when nothing changed). */
  seq: number;
  /** Rows were inserted or changed. */
  changed: boolean;
  /** `api_request` calls / spans extracted from the lines. */
  calls: number;
  spans: number;
  /** `spans` lines skipped by the extraction caps. */
  skippedSpans: number;
  /** `session_tags` rows inserted (they do not count as a change: tags do not bump `seq`). */
  tagsAdded: number;
  /** The root's state after this write: pass it to the next write of the same transaction. */
  state: OtelSessionState;
}

/**
 * Applies one batch of chunk lines to a root's OTEL facts, inside the transaction that holds the
 * state lock ({@link lockOtelState}): extracts calls and spans, upserts calls (with bucket
 * deltas), upserts spans, recomputes the touched traces' rollups, then updates the state row:
 * `seq` (only when a row changed), `user_id` (when still NULL), `has_spans`,
 * `has_provisional`, `otel_hook_version` (the highest seen) and, for `source: 'realtime'`,
 * `rt_last_at = now()`, plus the account fields (`plan`, `seat_type`, `provider`,
 * `custom_base_url`, `account_event_at`) merged latest-wins by {@link mergeOtelAccount} — a
 * changed account value counts as a change. It also upserts the lines' user tags into
 * `session_tags` ({@link upsertOtelTags}; not a change, no `seq` bump). `chunk_last_at` and the
 * `rt_*` gap fields are the callers' (DD-14, DD-16, DD-17).
 *
 * `state` is the row as read under the lock, or the one returned by the previous call of the same
 * transaction — never an older one: the row is not read again here.
 */
export async function applyOtelLines(
  tx: DrizzleDb,
  rootId: number,
  userId: number | null,
  lines: readonly unknown[],
  source: OtelSource,
  state: OtelSessionState,
): Promise<OtelApplyResult> {
  if (state.userId === null && userId !== null) {
    await tx.execute(sql`
      UPDATE otel_session_state SET user_id = ${userId}
       WHERE session_id = ${rootId} AND user_id IS NULL
    `);
  }

  const seq = state.seq + 1;
  const lineList = [...lines];
  const calls = extractOtelCalls(lineList);
  const { spans, skipped } = extractOtelSpans(lineList);

  const callRes = await upsertOtelCalls(tx, rootId, calls, source, seq, state);
  const spanRes = await upsertOtelSpans(tx, rootId, spans, source, seq, state);
  const rolled = await recomputeSpanRollups(tx, rootId, spanRes.traceIds, seq);
  const account = mergeOtelAccount(state, extractOtelAccount(lineList));
  const tagsAdded = await upsertOtelTags(tx, rootId, extractOtelTags(lineList));
  const changed =
    callRes.changed + callRes.bucketsChanged + spanRes.changed + rolled > 0 ||
    spanRes.traceIds.length > 0 ||
    account.changed;

  const hookVersion = maxVersion([
    state.otelHookVersion,
    maxHookVersion(lineList),
  ]);
  const realtime = source === 'realtime';
  const accountEventAt =
    account.eventAt === null ? null : account.eventAt.toISOString();
  const next: OtelSessionState = {
    ...state,
    userId: state.userId ?? userId,
    seq: changed ? seq : state.seq,
    hasSpans: state.hasSpans || spans.length > 0,
    hasProvisional: state.hasProvisional || callRes.anyProvisional,
    otelHookVersion: hookVersion,
    plan: account.plan,
    seatType: account.seatType,
    provider: account.provider,
    customBaseUrl: account.customBaseUrl,
    accountEventAt: account.eventAt,
    totalsFresh: callRes.totalsFresh,
  };
  const updated = await tx.execute(sql`
    UPDATE otel_session_state SET
      seq = ${next.seq},
      has_spans = ${next.hasSpans},
      has_provisional = ${next.hasProvisional},
      otel_hook_version = ${hookVersion},
      rt_last_at = CASE WHEN ${realtime} THEN now() ELSE rt_last_at END,
      plan = ${account.plan},
      seat_type = ${account.seatType},
      provider = ${account.provider},
      custom_base_url = ${account.customBaseUrl},
      account_event_at = ${accountEventAt}::timestamptz
     WHERE session_id = ${rootId}
    RETURNING rt_last_at
  `);
  const [row] = updated.rows as unknown as Pick<StateDbRow, 'rt_last_at'>[];
  if (!row) {
    throw new Error(
      `applyOtelLines: no otel_session_state row for session ${rootId} (lockOtelState first)`,
    );
  }
  // The database clock sets it for a realtime batch.
  next.rtLastAt = dateOrNull(row.rt_last_at);

  return {
    seq: next.seq,
    changed,
    calls: calls.length,
    spans: spans.length,
    skippedSpans: skipped,
    tagsAdded,
    state: next,
  };
}

// ---------------------------------------------------------------------------
// Bucket rebuild + reclassification (DD-5, DD-7)
// ---------------------------------------------------------------------------

/**
 * Rebuilds a root's `otel_cost_buckets` from its `otel_calls` (DD-7): a `GROUP BY` over the
 * calls (5-minute UTC floor of `event_time`, NULL dimensions as `''`) compared with the stored
 * rows; only changed keys are written, stamped `seq` / `changeKind`. A stored key with no calls
 * left is set to zero, never deleted. Returns the number of rows written.
 */
export async function rebuildOtelBuckets(
  tx: DrizzleDb,
  rootId: number,
  seq: number,
  changeKind: OtelChangeKind,
): Promise<number> {
  const result = await tx.execute(sql`
    WITH target AS (
      SELECT to_timestamp(
               (floor(extract(epoch FROM event_time) / 300) * 300)::double precision
             ) AS bucket_start,
             structure,
             COALESCE(query_source, '') AS query_source,
             COALESCE(model, '') AS model,
             COALESCE(claude_code_version, '') AS cc_version,
             COALESCE(skill_name, '') AS skill,
             COALESCE(mcp_server_name, '') AS mcp_server,
             COALESCE(effort, '') AS effort,
             COALESCE(speed, '') AS speed,
             COUNT(*)::int AS calls,
             COALESCE(SUM(cost_usd_micros), 0)::bigint AS cost_usd_micros,
             COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens,
             COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
             COALESCE(SUM(cache_read_tokens), 0)::bigint AS cache_read_tokens,
             COALESCE(SUM(cache_write_tokens), 0)::bigint AS cache_write_tokens
        FROM otel_calls
       WHERE session_id = ${rootId}
       GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9
    ),
    cur AS (
      SELECT * FROM otel_cost_buckets WHERE session_id = ${rootId}
    ),
    diff AS (
      SELECT COALESCE(t.bucket_start, b.bucket_start) AS bucket_start,
             COALESCE(t.structure, b.structure) AS structure,
             COALESCE(t.query_source, b.query_source) AS query_source,
             COALESCE(t.model, b.model) AS model,
             COALESCE(t.cc_version, b.cc_version) AS cc_version,
             COALESCE(t.skill, b.skill) AS skill,
             COALESCE(t.mcp_server, b.mcp_server) AS mcp_server,
             COALESCE(t.effort, b.effort) AS effort,
             COALESCE(t.speed, b.speed) AS speed,
             COALESCE(t.calls, 0) AS calls,
             COALESCE(t.cost_usd_micros, 0) AS cost_usd_micros,
             COALESCE(t.input_tokens, 0) AS input_tokens,
             COALESCE(t.output_tokens, 0) AS output_tokens,
             COALESCE(t.cache_read_tokens, 0) AS cache_read_tokens,
             COALESCE(t.cache_write_tokens, 0) AS cache_write_tokens
        FROM target t
        FULL JOIN cur b
          ON b.bucket_start = t.bucket_start
         AND b.structure = t.structure
         AND b.query_source = t.query_source
         AND b.model = t.model
         AND b.cc_version = t.cc_version
         AND b.skill = t.skill
         AND b.mcp_server = t.mcp_server
         AND b.effort = t.effort
         AND b.speed = t.speed
       WHERE b.session_id IS NULL
          OR ROW(b.calls, b.cost_usd_micros, b.input_tokens, b.output_tokens,
                 b.cache_read_tokens, b.cache_write_tokens)
             IS DISTINCT FROM
             ROW(COALESCE(t.calls, 0), COALESCE(t.cost_usd_micros, 0),
                 COALESCE(t.input_tokens, 0), COALESCE(t.output_tokens, 0),
                 COALESCE(t.cache_read_tokens, 0), COALESCE(t.cache_write_tokens, 0))
    )
    INSERT INTO otel_cost_buckets (
      session_id, user_id, bucket_start, structure, query_source, model, cc_version,
      skill, mcp_server, effort, speed,
      calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens,
      cache_write_tokens, seq, change_kind
    )
    SELECT ${rootId},
           (SELECT user_id FROM otel_session_state WHERE session_id = ${rootId}),
           d.bucket_start, d.structure, d.query_source, d.model, d.cc_version,
           d.skill, d.mcp_server, d.effort, d.speed,
           d.calls, d.cost_usd_micros, d.input_tokens, d.output_tokens,
           d.cache_read_tokens, d.cache_write_tokens, ${seq}, ${changeKind}
      FROM diff d
    ON CONFLICT ON CONSTRAINT otel_cost_buckets_pk DO UPDATE SET
      user_id = COALESCE(otel_cost_buckets.user_id, EXCLUDED.user_id),
      calls = EXCLUDED.calls,
      cost_usd_micros = EXCLUDED.cost_usd_micros,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      cache_read_tokens = EXCLUDED.cache_read_tokens,
      cache_write_tokens = EXCLUDED.cache_write_tokens,
      seq = EXCLUDED.seq,
      change_kind = EXCLUDED.change_kind
  `);
  return result.rowCount ?? 0;
}

/**
 * Queues a session for OTEL reclassification (DD-5): called right after
 * `replaceSessionRequestIds`. Takes no lock beyond the queue row's own.
 *
 * `otel_seq` records how far the root's OTEL data had got when this transcript was processed
 * (a plain read of the state's `seq`, 0 without OTEL data yet): the reclassification confirms
 * only calls up to it ({@link reclassCoveredSeq}), so OTEL data that lands between this commit
 * and the projection tick that drains the row stays provisional. A row already queued keeps the
 * larger seq; a `NULL` one (idle finalising, or queued by an older server) stays `NULL`.
 */
export async function enqueueOtelReclass(
  tx: DrizzleDb,
  sessionRowId: number,
): Promise<void> {
  const idsArray = sql`${`{${Math.trunc(sessionRowId)}}`}::bigint[]`;
  await tx.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(idsArray)}
    INSERT INTO otel_reclass_queue (session_id, otel_seq)
    VALUES (
      ${sessionRowId},
      COALESCE(
        (SELECT st.seq FROM otel_session_state st
          WHERE st.session_id = (SELECT top_id FROM top_ancestors LIMIT 1)),
        0
      )
    )
    ON CONFLICT (session_id) DO UPDATE SET
      otel_seq = CASE
        WHEN otel_reclass_queue.otel_seq IS NULL THEN NULL
        ELSE GREATEST(otel_reclass_queue.otel_seq, EXCLUDED.otel_seq)
      END
  `);
}

/** Outcome of {@link reclassifyOtelSession}. */
export interface OtelReclassResult {
  /** The resolved root, or null when the session row does not exist. */
  rootId: number | null;
  /** The root has OTEL data (a state row). */
  hasOtel: boolean;
  /** `otel_calls` rows reclassified. */
  calls: number;
  /** `otel_cost_buckets` rows rewritten. */
  buckets: number;
}

interface ReclassCallRow {
  call_key: string;
  request_id: string | null;
  query_source: string | null;
  request_status: string | null;
  structure: OtelStructure;
  provisional: boolean;
  first_seq: number | string;
}

/**
 * Reclassifies one claimed queue id (DD-5 per-id steps 1–7), in the claiming transaction:
 * 1. resolves the root (`topAncestorIdsSql`);
 * 2. `lockOtelState(…, { create: false })` — no state row → nothing to do (no row is created);
 * 3. loads the root's `otel_calls` and the tree's request-id membership;
 * 4. recomputes `structure` and `provisional` against the new `transcript_seq`,
 *    {@link reclassCoveredSeq} of the queue row's `queuedSeq` (`otel_reclass_queue.otel_seq`):
 *    calls written after the transcript was processed stay provisional;
 * 5. writes the changed calls (`reclass`);
 * 6. {@link rebuildOtelBuckets} (`reclass`), then {@link rebuildOtelTotals};
 * 7. sets `transcript_seq` and `has_provisional`.
 *
 * Throws {@link OtelSessionDeletedError} (rolling back) for a deleted root.
 */
export async function reclassifyOtelSession(
  tx: DrizzleDb,
  sessionRowId: number,
  queuedSeq: number | null,
): Promise<OtelReclassResult> {
  const idsArray = sql`${`{${Math.trunc(sessionRowId)}}`}::bigint[]`;
  const rootRes = await tx.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(idsArray)}
    SELECT top_id FROM top_ancestors
  `);
  const rootRow = (rootRes.rows as unknown as { top_id: number | string }[])[0];
  if (!rootRow) return { rootId: null, hasOtel: false, calls: 0, buckets: 0 };
  const rootId = Number(rootRow.top_id);

  const lock = await lockOtelState(tx, rootId, { create: false });
  if (!lock) return { rootId, hasOtel: false, calls: 0, buckets: 0 };

  const callsRes = await tx.execute(sql`
    SELECT call_key, request_id, query_source, request_status, structure, provisional,
           first_seq
      FROM otel_calls
     WHERE session_id = ${rootId}
  `);
  const calls = callsRes.rows as unknown as ReclassCallRow[];
  const requestIds = [
    ...new Set(
      calls.map((c) => c.request_id).filter((id): id is string => id !== null),
    ),
  ];
  const membership = await loadTreeMembership(tx, rootId, requestIds);

  // The seq this write would stamp on the changed rows.
  const candidateSeq = lock.state.seq + 1;
  // The last OTEL seq the transcript covers: the new transcript_seq.
  const coveredSeq = reclassCoveredSeq(
    queuedSeq,
    lock.state.transcriptSeq,
    lock.state.seq,
  );
  const changes: {
    call_key: string;
    structure: OtelStructure;
    provisional: boolean;
  }[] = [];
  let anyProvisional = false;
  for (const call of calls) {
    const provisional = isOtelCallProvisional(
      Number(call.first_seq),
      coveredSeq,
    );
    if (provisional) anyProvisional = true;
    const structure = structureOf(
      membership,
      call.request_id,
      call.query_source,
      provisional,
      call.request_status,
    );
    if (structure !== call.structure || provisional !== call.provisional) {
      changes.push({ call_key: call.call_key, structure, provisional });
    }
  }

  if (changes.length > 0) {
    // A `fill` row keeps its kind: a Stop uploads the transcript and the chunks together, so
    // the reclassification usually lands in the same projection tick as the fill, before any
    // poll saw it. Relabelled `reclass`, an unseen filled row would be highlighted instead of
    // counted in the "Filled N calls" notice; for a seen key `fill` and `reclass` are both
    // silent on the client (DD-3), so keeping it changes nothing else.
    await tx.execute(sql`
      UPDATE otel_calls c SET
        structure = r.structure,
        provisional = r.provisional,
        seq = ${candidateSeq},
        change_kind = CASE WHEN c.change_kind = 'fill' THEN 'fill' ELSE 'reclass' END
        FROM jsonb_to_recordset(${jsonParam(changes)}::jsonb)
             AS r(call_key text, structure text, provisional boolean)
       WHERE c.session_id = ${rootId}
         AND c.call_key = r.call_key
    `);
  }
  const buckets = await rebuildOtelBuckets(tx, rootId, candidateSeq, 'reclass');
  // A reclass can move calls into or out of `hidden` (otel-live-view DD-22). The totals are
  // stamped with the seq this write really persists, so a seq that is never used cannot make a
  // later bucket write by another process look already counted.
  const wroteSomething = changes.length > 0 || buckets > 0;
  await rebuildOtelTotals(
    tx,
    rootId,
    wroteSomething ? candidateSeq : lock.state.seq,
  );
  if (wroteSomething) {
    await lock.nextSeq();
  }

  await tx.execute(sql`
    UPDATE otel_session_state SET
      transcript_seq = ${coveredSeq},
      has_provisional = ${anyProvisional}
     WHERE session_id = ${rootId}
  `);

  return { rootId, hasOtel: true, calls: changes.length, buckets };
}
