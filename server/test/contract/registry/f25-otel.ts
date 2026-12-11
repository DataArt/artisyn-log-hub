// F25 — OTEL tabs (2026-10-30 otel-tabs-traces): the hook's realtime ingest
// (`POST /api/v2/otel-realtime`, API key) and the three read routes of the repository, session and
// team OTEL tabs (cookie session).
//
// World (fixtures/world-v1.sql.ts, `otelStatements`): projected OTEL facts for the owner's s01
// (R1; a main call 0.70 USD confirmed by both channels, a hidden prompt_suggestion call 0.02 USD,
// one interaction trace and one standalone llm_request trace, seq 3) and s04 (R1 + Rdesert, main
// 0.50 USD), the member's s06 (R1member, 0.30 USD) and the owner's s11 (Rdesert only, no git
// branch, hidden 0.10 USD). T2 (restricted) links R1's URL and Rdesert; its members are the owner,
// the member (plain, disclosure not acknowledged), the manager, the trainer (ADLC trainer only),
// the comanager (manager and trainer) and the disposable member; the last two own no logs.
// The projection drain is parked for the run (setup/global-setup.ts).
//
// The SQL below is written from the documented rules, not copied from otel-facts-read.sql.ts:
// one sub-query per metric over the scoped roots' non-zero buckets of the window.
import { WORLD_V1_S01_PLAN } from '../fixtures/world-v1.sql';
import { isoSql } from './oracle-sql';
import type {
  CallCase,
  ContractCase,
  ContractFamily,
  ReadSpec,
} from '../types';

const R1_URL = 'https://github.com/arrakis/spice-harvester';

/** January 2026, the world's month: 31 days -> the `auto` interval is `1d`. */
const JAN = {
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-02-01T00:00:00.000Z',
};

// -------------------------------------------------------------------------------------------
// Scoped roots

/** Personal view: user `$2`'s roots whose artisyn log is linked to repository `$1`. */
const PERSONAL_ROOTS = `
  SELECT DISTINCT l.session_id AS id
    FROM logs l
    JOIN log_repositories lr ON lr.log_id = l.id
    JOIN sessions s ON s.id = l.session_id
   WHERE l.log_type = 'artisyn' AND lr.repo_id = $1 AND l.user_id = $2 AND NOT s.deleted`;

/**
 * Team view of team `$1`: roots whose artisyn log is linked to a team member's repository of a
 * URL the team links. `acknowledgedOnly` = a restricted team seen by its owner or a manager: only
 * members who acknowledged the disclosure. `urlParam` narrows to one URL.
 */
function teamRoots(acknowledgedOnly: boolean, urlParam?: string): string {
  return `
  SELECT DISTINCT l.session_id AS id
    FROM logs l
    JOIN log_repositories lr ON lr.log_id = l.id
    JOIN repositories r ON r.id = lr.repo_id
    JOIN sessions s ON s.id = l.session_id
   WHERE l.log_type = 'artisyn' AND NOT s.deleted
     AND r.user_id IN (SELECT user_id FROM team_members WHERE team_id = $1)
     AND r.repo_url IN (SELECT repo_url FROM team_repositories WHERE team_id = $1)
     ${urlParam ? `AND r.repo_url = ${urlParam}` : ''}
     ${
       acknowledgedOnly
         ? `AND l.user_id IN (SELECT user_id FROM team_members
                               WHERE team_id = $1 AND disclosure_acknowledged_at IS NOT NULL)`
         : ''
     }`;
}

/** `WITH roots AS (…), b AS (…)`: the roots' non-zero buckets in `[from, to)`. */
function bucketsOf(roots: string, from: string, to: string): string {
  return `WITH roots AS (${roots}),
  b AS (SELECT * FROM otel_cost_buckets
         WHERE session_id IN (SELECT id FROM roots)
           AND bucket_start >= ${from}::timestamptz AND bucket_start < ${to}::timestamptz
           AND calls <> 0)`;
}

// -------------------------------------------------------------------------------------------
// KPIs

function kpiSql(roots: string, from: string, to: string): string {
  return `${bucketsOf(roots, from, to)}
  SELECT
    (SELECT coalesce(sum(cost_usd_micros), 0) FROM b)::text AS total,
    (SELECT count(DISTINCT (bucket_start AT TIME ZONE 'UTC')::date) FROM b) AS days,
    (SELECT (sum(cost_usd_micros)::bigint / nullif(count(DISTINCT (bucket_start AT TIME ZONE 'UTC')::date), 0))::text
       FROM b) AS per_day,
    (SELECT (sum(cost_usd_micros)::bigint / nullif(count(DISTINCT session_id), 0))::text FROM b) AS per_session,
    (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY c))::bigint::text
       FROM (SELECT sum(cost_usd_micros) AS c FROM b GROUP BY session_id) x) AS median,
    (SELECT coalesce(sum(calls), 0) FROM b) AS calls,
    (SELECT count(DISTINCT model) FROM b WHERE model <> '') AS models,
    (SELECT coalesce(sum(cost_usd_micros), 0) FROM b WHERE structure = 'hidden')::text AS hidden,
    (SELECT coalesce(sum(calls), 0) FROM b WHERE structure = 'hidden') AS hidden_calls,
    (SELECT coalesce((SELECT sum(cost_usd_micros) FROM b WHERE structure = 'hidden')::float8
                     / nullif((SELECT sum(cost_usd_micros) FROM b), 0), 0)) AS hidden_share,
    (SELECT count(DISTINCT session_id) FROM b) AS sessions,
    (SELECT count(DISTINCT user_id) FROM b) AS users,
    (SELECT (sum(cost_usd_micros)::bigint / nullif(count(DISTINCT user_id), 0))::text FROM b) AS per_user,
    (SELECT coalesce(sum(input_tokens), 0) FROM b)::text AS input_tokens,
    (SELECT coalesce(sum(output_tokens), 0) FROM b)::text AS output_tokens,
    (SELECT coalesce(sum(cache_read_tokens), 0) FROM b)::text AS cache_read_tokens,
    (SELECT coalesce(sum(cache_write_tokens), 0) FROM b)::text AS cache_write_tokens`;
}

const KPI_FIELDS: ReadSpec['fields'] = {
  totalCostUsdMicros: 'total',
  activeDays: { col: 'days', as: 'number' },
  perDayCostUsdMicros: 'per_day',
  perSessionCostUsdMicros: 'per_session',
  medianSessionCostUsdMicros: 'median',
  apiCalls: { col: 'calls', as: 'number' },
  modelCount: { col: 'models', as: 'number' },
  hiddenCostUsdMicros: 'hidden',
  hiddenCalls: { col: 'hidden_calls', as: 'number' },
  hiddenShare: { col: 'hidden_share', as: 'numeric', tol: 1e-9 },
  sessions: { col: 'sessions', as: 'number' },
  users: { col: 'users', as: 'number' },
  perUserCostUsdMicros: 'per_user',
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
  cacheReadTokens: 'cache_read_tokens',
  cacheWriteTokens: 'cache_write_tokens',
};

// -------------------------------------------------------------------------------------------
// OTEL coverage (2026-10-30 otel-shared-receiver, DD-29)

/**
 * The coverage of `roots` over the window `[from, to)`: the roots whose artisyn log was active
 * in it (started before `to`, ended — or, still open, started — at or after `from`). A root is
 * covered when it has an `otel_session_state` row or a reported `otel_state` of `ok` / `partial`;
 * the others are counted per reported reason (`no-status` without one), most frequent first.
 */
function coverageSql(roots: string, from: string, to: string): string {
  return `WITH roots AS (${roots}),
  active AS (
    SELECT r.id FROM roots r
     WHERE EXISTS (SELECT 1 FROM logs al
                    WHERE al.session_id = r.id AND al.log_type = 'artisyn'
                      AND al.start_time < ${to}::timestamptz
                      AND coalesce(al.end_time, al.start_time) >= ${from}::timestamptz)),
  marked AS (
    SELECT a.id,
           (a.id IN (SELECT session_id FROM otel_session_state)
            OR a.id IN (SELECT session_id FROM session_stats
                         WHERE otel_state = 'ok' OR otel_state = 'partial')) AS covered,
           coalesce((SELECT otel_reason FROM session_stats WHERE session_id = a.id),
                    'no-status') AS reason
      FROM active a)
  SELECT
    (SELECT count(*) FROM marked WHERE covered) AS otel_sessions,
    (SELECT count(*) FROM marked) AS total_sessions,
    (SELECT count(DISTINCT l.user_id)
       FROM marked m JOIN logs l ON l.session_id = m.id AND l.log_type = 'artisyn'
      WHERE m.covered) AS otel_users,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('reason', x.reason, 'count', x.n)
                               ORDER BY x.n DESC, x.reason), '[]'::jsonb)
       FROM (SELECT reason, count(*)::int AS n FROM marked WHERE NOT covered GROUP BY reason) x)
      AS reasons`;
}

const COVERAGE_FIELDS: ReadSpec['fields'] = {
  otelSessions: { col: 'otel_sessions', as: 'number' },
  totalSessions: { col: 'total_sessions', as: 'number' },
  otelUsers: { col: 'otel_users', as: 'number' },
  reasons: { col: 'reasons', as: 'json' },
};

// -------------------------------------------------------------------------------------------
// Cost flow and sessions table

/** One row per (model, user, branch of the root's artisyn log), most expensive first. */
function flowSql(roots: string, from: string, to: string): string {
  return `${bucketsOf(roots, from, to)}
  SELECT nullif(b.model, '') AS model, u.email, al.git_branch AS branch,
         sum(b.cost_usd_micros)::text AS cost, sum(b.calls) AS calls,
         count(DISTINCT b.session_id) AS sessions
    FROM b
    JOIN logs al ON al.session_id = b.session_id AND al.log_type = 'artisyn'
    JOIN users u ON u.id = al.user_id
   GROUP BY 1, 2, 3
   ORDER BY sum(b.cost_usd_micros) DESC`;
}

const FLOW_FIELDS: ReadSpec['fields'] = {
  model: 'model',
  userEmail: 'email',
  branch: 'branch',
  repository: { col: 'repository', as: 'raw' },
  other: { col: 'other', as: 'raw' },
  costUsdMicros: 'cost',
  calls: { col: 'calls', as: 'number' },
  sessions: { col: 'sessions', as: 'number' },
};

/** The flow SQL plus the two constant columns of the repository route. */
function repoFlowSql(roots: string, from: string, to: string): string {
  return `SELECT f.*, NULL::text AS repository, false AS other
            FROM (${flowSql(roots, from, to)}) f`;
}

/**
 * The sessions table: one row per root with buckets, newest artisyn start first. Nothing is
 * masked for any caller (2026-12-09: a manager of a restricted team is a co-owner).
 */
function sessionsSql(roots: string, from: string, to: string): string {
  return `${bucketsOf(roots, from, to)},
  ps AS (SELECT session_id, sum(calls) AS calls, sum(cost_usd_micros)::text AS cost,
                coalesce(sum(cost_usd_micros) FILTER (WHERE structure = 'hidden'), 0)::text AS hidden,
                max(nullif(cc_version, '')) AS cc
           FROM b GROUP BY session_id)
  SELECT s.session_id AS sid, al.start_time,
         al.first_prompt AS first_prompt,
         u.email, ps.cc, ps.calls, ps.cost, ps.hidden,
         coalesce(st.has_spans, false) AS has_spans, false AS live,
         (SELECT count(*) FROM otel_calls c
           WHERE c.session_id = ps.session_id AND st.rt_last_at IS NOT NULL
             AND (c.source_mask & 2) = 0) AS unconfirmed
    FROM ps
    JOIN sessions s ON s.id = ps.session_id
    JOIN logs al ON al.session_id = ps.session_id AND al.log_type = 'artisyn'
    JOIN users u ON u.id = al.user_id
    LEFT JOIN otel_session_state st ON st.session_id = ps.session_id
   ORDER BY al.start_time DESC`;
}

const SESSION_FIELDS: ReadSpec['fields'] = {
  sessionId: 'sid',
  startedAt: { col: 'start_time', as: 'iso' },
  firstPrompt: { col: 'first_prompt', as: 'raw' },
  userEmail: 'email',
  ccVersion: 'cc',
  calls: { col: 'calls', as: 'number' },
  costUsdMicros: 'cost',
  hiddenCostUsdMicros: 'hidden',
  hasTraces: 'has_spans',
  live: 'live',
  unconfirmedCalls: { col: 'unconfirmed', as: 'number' },
};

// -------------------------------------------------------------------------------------------
// Session route

/** s01's calls (`$1` = sessions.id), all or with `seq > $2`, in the route's order. */
function callsSql(delta: boolean): string {
  return `SELECT call_key, request_id, query_source, model, event_time, structure, provisional,
                 (source_mask & 2) <> 0 AS confirmed, cost_usd_micros::text AS cost,
                 input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                 agent_id, prompt_id, nullif(effort, '') AS effort, change_kind
            FROM otel_calls
           WHERE session_id = $1 ${delta ? 'AND seq > $2' : ''}
           ORDER BY event_time, call_key`;
}

const CALL_FIELDS: ReadSpec['fields'] = {
  callKey: 'call_key',
  requestId: 'request_id',
  querySource: 'query_source',
  model: 'model',
  eventTime: { col: 'event_time', as: 'iso' },
  structure: 'structure',
  provisional: 'provisional',
  confirmed: 'confirmed',
  costUsdMicros: 'cost',
  inputTokens: { col: 'input_tokens', as: 'number' },
  outputTokens: { col: 'output_tokens', as: 'number' },
  cacheReadTokens: { col: 'cache_read_tokens', as: 'number' },
  cacheWriteTokens: { col: 'cache_write_tokens', as: 'number' },
  agentId: 'agent_id',
  promptId: 'prompt_id',
  // 2026-12-11 effort-level-per-call: the call's level, null = not reported.
  effort: 'effort',
  changeKind: 'change_kind',
};

/**
 * s01's spans (`$1` = sessions.id) with the hidden flag of the call their request id names;
 * a delta keeps spans changed after `$2` and spans whose call changed after `$2`.
 */
function spansSql(delta: boolean): string {
  return `SELECT sp.trace_id, sp.span_id, sp.parent_span_id, sp.name, sp.start_time, sp.end_time,
                 sp.request_id, sp.agent_id, sp.query_source, sp.context,
                 sp.cost_usd_micros::text AS cost, sp.rollup_cost_usd_micros::text AS rollup,
                 CASE WHEN c.call_key IS NULL THEN NULL ELSE c.structure = 'hidden' END AS hidden,
                 (sp.source_mask & 2) <> 0 AS confirmed,
                 sp.attributes AS attributes, sp.change_kind
            FROM otel_spans sp
            LEFT JOIN otel_calls c ON c.session_id = sp.session_id AND c.request_id = sp.request_id
           WHERE sp.session_id = $1 ${delta ? 'AND (sp.seq > $2 OR c.seq > $2)' : ''}
           ORDER BY sp.start_time, sp.trace_id, sp.span_id`;
}

const SPAN_FIELDS: ReadSpec['fields'] = {
  traceId: 'trace_id',
  spanId: 'span_id',
  parentSpanId: 'parent_span_id',
  name: 'name',
  startTime: { col: 'start_time', as: 'iso' },
  endTime: { col: 'end_time', as: 'iso?' },
  requestId: 'request_id',
  agentId: 'agent_id',
  querySource: 'query_source',
  context: 'context',
  costUsdMicros: 'cost',
  rollupCostUsdMicros: 'rollup',
  hidden: { col: 'hidden', as: 'raw' },
  confirmed: 'confirmed',
  attributes: { col: 'attributes', as: 'json' },
  changeKind: 'change_kind',
};

/**
 * s01's status, hand-computed from its state row (DD-14, DD-15). `attributesMasked` stays on
 * the wire for older clients and is always false since 2026-12-09.
 */
function s01Status() {
  return {
    hasOtel: true,
    hasSpans: true,
    // The world's dates are long past OTEL_SESSION_ENDED_MS.
    live: false,
    // rt_last_at is set -> realtime was on.
    slowUpdates: false,
    slowReason: null,
    otelHookVersion: '2.29.0',
    attributesMasked: false,
    // 2026-10-30 otel-shared-receiver DD-28 / DD-30: s01's hook never reported an
    // `otel-status` event (no session_stats otel columns) and s01 has OTEL calls.
    otelStatus: null,
    costExcludesUtilityCalls: false,
    realtime: {
      active: false,
      // Every s01 call and span carries the chunk bit (2).
      unconfirmedCalls: 0,
      unconfirmedSpans: 0,
      // 2026-12-10 otel-loss-waf-heal (FR-7): the OTEL cost of the unconfirmed calls (none).
      unconfirmedCostUsdMicros: '0',
      lastRealtimeAt: '2026-01-10T10:06:05.000Z',
      lastChunkAt: '2026-01-10T10:10:00.000Z',
      // rt_last_at - chunk_last_at < 0, far below OTEL_CHUNK_DELAY_MS.
      chunkDelayed: false,
      gap: false,
    },
  };
}

/**
 * The session route's `status.otelStatus` and `status.costExcludesUtilityCalls`
 * (2026-10-30 otel-shared-receiver, DD-28, DD-30) for root `$1` (a `sessions.id`): the stored
 * columns as the DTO (null when the hook never reported), and the marker = no OTEL API call in
 * either table and a state other than ok.
 */
const SESSION_OTEL_STATUS_SQL = `
  SELECT CASE WHEN ss.otel_state IS NULL AND ss.otel_status IS NULL THEN NULL
              ELSE jsonb_build_object(
                     'state', ss.otel_state,
                     'reason', ss.otel_reason,
                     'detail', ss.otel_status -> 'detail',
                     'received', ss.otel_status -> 'received',
                     'claudeVersion', ss.otel_status -> 'claudeVersion',
                     'hookVersion', ss.otel_status -> 'hookVersion',
                     'receiverVersion', ss.otel_status -> 'receiverVersion',
                     'forward', ss.otel_status -> 'forward')
         END AS otel_status,
         (SELECT count(*) FROM otel_api_calls a WHERE a.session_id = s.id) = 0
           AND (SELECT count(*) FROM otel_calls c WHERE c.session_id = s.id) = 0
           AND coalesce(ss.otel_state, '') <> 'ok' AS excludes
    FROM sessions s
    LEFT JOIN session_stats ss ON ss.session_id = s.id
   WHERE s.id = $1`;

const SESSION_OTEL_STATUS_FIELDS: ReadSpec['fields'] = {
  otelStatus: { col: 'otel_status', as: 'json' },
  costExcludesUtilityCalls: 'excludes',
};

/** A session with no OTEL data, or outside the caller's scope (never 404). */
const EMPTY_SESSION = {
  cursor: 'v1.0',
  full: true,
  interval: '5m',
  buckets: [],
  calls: [],
  spans: [],
  kpis: null,
  querySources: null,
};

// -------------------------------------------------------------------------------------------
// Realtime ingest

const RT_SESSION = 'w1-rt-new';

/** One `claude_code.api_request` line as the hook's receiver writes it. */
function apiRequestLine(a: {
  requestId: string;
  model: string;
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  costMicros: number;
  at: string;
  nanos: string;
  ccVersion: string;
  promptId?: string;
}) {
  const s = (key: string, value: string) => ({
    key,
    value: { stringValue: value },
  });
  const i = (key: string, value: number) => ({
    key,
    value: { intValue: String(value) },
  });
  return {
    signal: 'logs',
    receivedAt: a.at,
    hookVersion: '2.29.0',
    resource: { 'service.version': a.ccVersion },
    scope: { name: 'com.anthropic.claude_code.events' },
    record: {
      timeUnixNano: a.nanos,
      body: { stringValue: 'claude_code.api_request' },
      attributes: [
        s('event.timestamp', a.at),
        s('request_id', a.requestId),
        s('query_source', 'repl_main_thread'),
        s('model', a.model),
        i('input_tokens', a.input),
        i('output_tokens', a.output),
        i('cache_read_tokens', a.cacheRead ?? 0),
        i('cache_creation_tokens', a.cacheWrite ?? 0),
        i('cost_usd_micros', a.costMicros),
        ...(a.promptId ? [s('prompt.id', a.promptId)] : []),
      ],
    },
  };
}

const RT_CALL_LINE = apiRequestLine({
  requestId: 'req_rt_1',
  model: 'world-model-a',
  input: 1000,
  output: 100,
  costMicros: 4000,
  at: '2026-01-20T10:00:00.000Z',
  nanos: '1768903200000000000',
  ccVersion: '2.1.99',
});

const RT_SPAN_LINE = {
  signal: 'spans',
  receivedAt: '2026-01-20T10:00:01.000Z',
  hookVersion: '2.29.0',
  resource: { 'service.version': '2.1.99' },
  record: {
    traceId: 'rttrace1',
    spanId: 'rtspan1',
    parentSpanId: '',
    name: 'claude_code.llm_request',
    startTimeUnixNano: '1768903198000000000',
    endTimeUnixNano: '1768903200000000000',
    attributes: [{ key: 'request_id', value: { stringValue: 'req_rt_1' } }],
  },
};

/** s01's realtime call `req_s01_1` exactly as the world stores it (a replayed batch). */
const S01_CALL_LINE = apiRequestLine({
  requestId: 'req_s01_1',
  model: 'world-model-a',
  input: 400_000,
  output: 100_000,
  cacheWrite: 100_000,
  costMicros: 700_000,
  at: '2026-01-10T10:05:00.000Z',
  nanos: '1768039500000000000',
  ccVersion: '2.1.99',
  promptId: 's01-p1',
});

const OTEL_TABLES = [
  'otel_session_state',
  'otel_calls',
  'otel_spans',
  'otel_cost_buckets',
  'otel_reclass_queue',
];

/** DD-22 (otel-live-view): lifetime totals the OTEL writer keeps next to the buckets. */
const OTEL_TOTALS_TABLES = ['otel_session_totals', 'otel_agent_totals'];

const RT_ROOT = `(SELECT id FROM sessions WHERE session_id = '${RT_SESSION}')`;

// -------------------------------------------------------------------------------------------
// Rows

const realtimeRows: ContractCase[] = [
  {
    // A first batch for an unknown session: the sessions row, the state row (owned by the
    // caller), one call (provisional, main by the transcript fallback), one span costed from
    // that call, one 5-minute bucket.
    id: 'F25-realtime-accepted',
    route: 'POST /api/v2/otel-realtime',
    actor: 'authorKey',
    body: {
      sessionId: RT_SESSION,
      hookVersion: '2.29.0',
      receiverId: 'w1-rt-recv',
      batchSeq: 1,
      droppedLines: 0,
      lines: [RT_CALL_LINE, RT_SPAN_LINE],
    },
    expect: {
      status: 200,
      bodyMatches: { accepted: { calls: 1, spans: 1 }, minIntervalMs: 5000 },
    },
    write: {
      watch: ['sessions', ...OTEL_TABLES, ...OTEL_TOTALS_TABLES],
      delta: {
        inserted: [
          {
            table: 'sessions',
            where: `session_id = '${RT_SESSION}'`,
            check: ['deleted = false', 'parent_session_id IS NULL'],
          },
          {
            table: 'otel_session_state',
            where: `session_id = ${RT_ROOT}`,
            check: [
              'user_id = @author.id',
              `rt_receiver_id = 'w1-rt-recv'`,
              'rt_batch_seq = 1',
              'rt_last_at IS NOT NULL',
              'rt_gap_at IS NULL',
              'chunk_last_at IS NULL',
              `otel_hook_version = '2.29.0'`,
              'has_spans',
              'has_provisional',
              'transcript_seq IS NULL',
              `$cursor = 'v1.' || seq`,
            ],
          },
          {
            table: 'otel_calls',
            where: `session_id = ${RT_ROOT}`,
            check: [
              `call_key = 'req_rt_1'`,
              `structure = 'main'`,
              'provisional',
              'source_mask = 1',
              `change_kind = 'new'`,
              'cost_usd_micros = 4000',
              'input_tokens = 1000 AND output_tokens = 100',
              `event_time = '2026-01-20T10:00:00Z'`,
              `claude_code_version = '2.1.99'`,
            ],
          },
          {
            table: 'otel_spans',
            where: `session_id = ${RT_ROOT}`,
            check: [
              `span_id = 'rtspan1'`,
              'parent_span_id IS NULL',
              `request_id = 'req_rt_1'`,
              'cost_usd_micros = 4000',
              'rollup_cost_usd_micros = 4000',
              'source_mask = 1',
            ],
          },
          {
            table: 'otel_cost_buckets',
            where: `session_id = ${RT_ROOT}`,
            check: [
              `bucket_start = '2026-01-20T10:00:00Z'`,
              'user_id = @author.id',
              `structure = 'main'`,
              'calls = 1',
              'cost_usd_micros = 4000',
            ],
          },
          {
            // DD-22 (otel-live-view): the writer keeps the session's lifetime totals.
            table: 'otel_session_totals',
            where: `session_id = ${RT_ROOT}`,
            check: [
              'calls = 1',
              'cost_usd_micros = 4000',
              'input_tokens = 1000 AND output_tokens = 100',
              `first_call_at = '2026-01-20T10:00:00Z'`,
              `last_call_at = '2026-01-20T10:00:00Z'`,
            ],
          },
          {
            // The main thread's call (agent_id NULL, not hidden) -> agent key `main`.
            table: 'otel_agent_totals',
            where: `session_id = ${RT_ROOT}`,
            check: [
              `agent_key = 'main'`,
              'calls = 1',
              'cost_usd_micros = 4000',
            ],
          },
        ],
      },
    },
  },
  {
    // DD-14: the same receiver's batch 4 again (rt_batch_seq is already 4) is a replay: the
    // call is upserted idempotently, no gap, and every total stays as it was.
    id: 'F25-realtime-replay',
    route: 'POST /api/v2/otel-realtime',
    actor: 'ownerKey',
    body: {
      sessionId: '@s01.sessionId',
      hookVersion: '2.29.0',
      receiverId: 'w1-recv-01',
      batchSeq: 4,
      droppedLines: 0,
      lines: [S01_CALL_LINE],
    },
    expect: { status: 200, bodyMatches: { minIntervalMs: 5000 } },
    write: {
      watch: ['sessions', ...OTEL_TABLES],
      // The world stores no totals rows for s01, so this write rebuilds them (DD-22 freshness
      // rule); their contents are the writer's business, checked in F25-realtime-accepted.
      derived: OTEL_TOTALS_TABLES,
      delta: {
        updated: [
          {
            table: 'otel_session_state',
            where: 'session_id = @s01.id',
            changed: { rt_batch_seq: 4, rt_gap_at: null },
            anyChange: ['rt_last_at', 'seq'],
          },
        ],
      },
      after: [
        `(SELECT sum(cost_usd_micros) = 720000 AND count(*) = 2
            FROM otel_calls WHERE session_id = @s01.id)`,
        `(SELECT sum(cost_usd_micros) = 720000 AND sum(calls) = 2
            FROM otel_cost_buckets WHERE session_id = @s01.id)`,
        `(SELECT rt_gap_at IS NULL FROM otel_session_state WHERE session_id = @s01.id)`,
      ],
    },
  },
  {
    // DD-25: a soft-deleted session never regrows OTEL rows — 200, nothing written.
    id: 'F25-realtime-deleted',
    route: 'POST /api/v2/otel-realtime',
    actor: 'ownerKey',
    body: {
      sessionId: '@s05.sessionId',
      hookVersion: '2.29.0',
      receiverId: 'w1-rt-recv',
      batchSeq: 1,
      droppedLines: 0,
      lines: [RT_CALL_LINE],
    },
    expect: {
      status: 200,
      bodyMatches: {
        accepted: { calls: 0, spans: 0 },
        ignored: 'deleted',
        minIntervalMs: 5000,
      },
    },
    noDb: true,
  },
  {
    // OTEL_REALTIME_MAX_LINES = 5000.
    id: 'F25-realtime-too-many-lines',
    route: 'POST /api/v2/otel-realtime',
    actor: 'authorKey',
    body: {
      sessionId: RT_SESSION,
      hookVersion: '2.29.0',
      receiverId: 'w1-rt-recv',
      batchSeq: 1,
      droppedLines: 0,
      lines: Array.from({ length: 5001 }, () => ({ signal: 'logs' })),
    },
    expect: { status: 400 },
  },
  {
    id: 'F25-realtime-no-key',
    route: 'POST /api/v2/otel-realtime',
    actor: 'anon',
    body: {
      sessionId: RT_SESSION,
      hookVersion: '2.29.0',
      receiverId: 'w1-rt-recv',
      batchSeq: 1,
      droppedLines: 0,
      lines: [RT_CALL_LINE],
    },
    expect: { status: 401 },
  },
  {
    // s01 belongs to the owner (its logs say so): another user's batch is refused.
    id: 'F25-realtime-foreign-session',
    route: 'POST /api/v2/otel-realtime',
    actor: 'memberKey',
    body: {
      sessionId: '@s01.sessionId',
      hookVersion: '2.29.0',
      receiverId: 'w1-rt-recv',
      batchSeq: 1,
      droppedLines: 0,
      lines: [RT_CALL_LINE],
    },
    expect: { status: 409 },
  },
  {
    // The shared hook body limit (HOOK_API_BODY_LIMIT = 1 MiB) answers before any parsing.
    id: 'F25-realtime-oversize',
    route: 'POST /api/v2/otel-realtime',
    actor: 'authorKey',
    body: {
      sessionId: RT_SESSION,
      hookVersion: '2.29.0',
      receiverId: 'w1-rt-recv',
      batchSeq: 1,
      droppedLines: 0,
      lines: [{ signal: 'logs', padding: 'x'.repeat(1_100_000) }],
    },
    expect: { status: 413 },
  },
];

const REPO_FACTS = 'GET /api/v1/repositories/:repoId/otel/facts' as const;

/**
 * 2026-11-24 traffic-optimization (DD-10, DD-23): a gzip-accepting client (superagent sends
 * `Accept-Encoding: gzip, deflate`) gets a gzipped JSON answer — the contract suite sets
 * API_GZIP_MIN_BYTES=1 — and every `/api` JSON answer varies on Accept-Encoding.
 */
const GZIPPED = {
  'Content-Encoding': 'gzip',
  Vary: 'Accept-Encoding',
} as const;

/** `Accept-Encoding: identity`: the same answer, uncompressed. */
const IDENTITY = {
  'Content-Encoding': null,
  Vary: 'Accept-Encoding',
} as const;

const repoRows: ContractCase[] = [
  {
    // Owner's personal view of R1 over January: s01 + s04 (s02 has no OTEL data).
    id: 'F25-repo-kpis',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      // 2026-11-24 traffic-optimization (DD-10): the suite runs with API_GZIP_MIN_BYTES=1.
      headers: GZIPPED,
      bodyMatches: {
        interval: '1d',
        tz: 'UTC',
        hasOtel: true,
        hasOtelInPeriod: true,
        // R1's hook_version 2.20.0 < 2.29.0.
        slowUpdates: true,
        hookVersion: '2.20.0',
        // The previous 31 days hold no bucket.
        kpisPrev: null,
        realtime: {
          unconfirmedCalls: 0,
          realtimeSessions: 0,
          chunkDelayedSessions: 0,
          gapSessions: 0,
        },
        filterOptions: {
          models: ['world-model-a', 'world-model-b'],
          ccVersions: ['2.1.99', '2.1.98'],
        },
      },
    },
    read: {
      sql: kpiSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'kpis',
      fields: KPI_FIELDS,
      strict: true,
    },
  },
  {
    id: 'F25-repo-buckets',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN, stackBy: 'structure' },
    expect: { status: 200, minRows: 3 },
    read: {
      sql: `${bucketsOf(PERSONAL_ROOTS, '$3', '$4')}
        SELECT date_trunc('day', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS start,
               structure AS key, sum(calls) AS calls, sum(cost_usd_micros)::text AS cost,
               sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens)::text
                 AS tokens,
               (array_agg(change_kind ORDER BY seq DESC))[1] AS change_kind
          FROM b GROUP BY 1, 2 ORDER BY 1, 2`,
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'buckets',
      fields: {
        start: { col: 'start', as: 'iso' },
        key: 'key',
        calls: { col: 'calls', as: 'number' },
        costUsdMicros: 'cost',
        tokens: 'tokens',
        changeKind: 'change_kind',
      },
      strict: true,
    },
  },
  {
    // DD-28: one flow per (model, user, branch); s01 is on `main`, s04 on `feature/sandworm`.
    id: 'F25-repo-flows',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN },
    expect: { status: 200, minRows: 3 },
    read: {
      sql: repoFlowSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'flows',
      fields: FLOW_FIELDS,
      strict: true,
    },
  },
  {
    // Rdesert holds s04 (feature/sandworm) and s11, whose artisyn log has no git branch: its
    // flow comes back with branch null (the client shows "(unknown)").
    id: 'F25-repo-flows-unknown-branch',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@Rdesert.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      minRows: 2,
      bodyMatches: { hookVersion: '2.29.0', slowUpdates: false },
    },
    read: {
      sql: repoFlowSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@Rdesert.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'flows',
      fields: FLOW_FIELDS,
      strict: true,
    },
  },
  {
    // DD-28: [Jan 11, Jan 13) holds s04; the previous window of equal length [Jan 9, Jan 11)
    // holds s01, returned as kpisPrev.
    id: 'F25-repo-kpis-prev',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { from: '2026-01-11T00:00:00.000Z', to: '2026-01-13T00:00:00.000Z' },
    expect: { status: 200, bodyMatches: { interval: '1h' } },
    read: {
      sql: kpiSql(PERSONAL_ROOTS, '$3', '$4'),
      args: [
        '@R1.id',
        '@owner.id',
        '2026-01-09T00:00:00.000Z',
        '2026-01-11T00:00:00.000Z',
      ],
      shape: 'object',
      path: 'kpisPrev',
      fields: KPI_FIELDS,
      strict: true,
    },
  },
  {
    // Personal view: the first prompt comes from the root's artisyn log, unmasked.
    id: 'F25-repo-sessions',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN },
    expect: { status: 200, minRows: 2 },
    read: {
      sql: sessionsSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'sessions',
      fields: SESSION_FIELDS,
      strict: true,
    },
  },
  {
    // The manager of restricted T2 sees the acknowledged members' sessions (the owner's s01
    // and s04; the member has not acknowledged) with their first prompts (2026-12-09: a
    // manager is a co-owner; DD-22 masked them before).
    id: 'F25-repo-team-manager',
    route: REPO_FACTS,
    actor: 'manager',
    params: { repoId: '@R1.id' },
    query: { ...JAN, teamId: '@T2.id' },
    expect: { status: 200, minRows: 2 },
    read: {
      sql: sessionsSql(teamRoots(true, '$2'), '$3', '$4'),
      args: ['@T2.id', R1_URL, JAN.from, JAN.to],
      shape: 'array',
      path: 'sessions',
      fields: SESSION_FIELDS,
      strict: true,
    },
  },
  {
    // The member's own repository row without teamId: no analytics gate (s06 only).
    id: 'F25-repo-personal-member',
    route: REPO_FACTS,
    actor: 'member',
    params: { repoId: '@R1member.id' },
    query: { ...JAN },
    expect: { status: 200 },
    read: {
      sql: kpiSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1member.id', '@member.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'kpis',
      fields: KPI_FIELDS,
      strict: true,
    },
  },
  {
    // FR-34: a plain member of a restricted team gets no team analytics.
    id: 'F25-repo-team-plain-member',
    route: REPO_FACTS,
    actor: 'member',
    params: { repoId: '@R1member.id' },
    query: { ...JAN, teamId: '@T2.id' },
    expect: { status: 403 },
  },
  {
    // FR-34: an ADLC trainer without the manager flag gets no team analytics either.
    id: 'F25-repo-team-trainer',
    route: REPO_FACTS,
    actor: 'trainer',
    params: { repoId: '@R1.id' },
    query: { ...JAN, teamId: '@T2.id' },
    expect: { status: 403 },
  },
  {
    id: 'F25-repo-bad-tz',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN, tz: 'Mars/Olympus' },
    expect: { status: 400 },
  },
  {
    // OTEL_MAX_PERIOD_DAYS = 93.
    id: 'F25-repo-period-too-long',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { from: '2026-01-01T00:00:00.000Z', to: '2026-06-01T00:00:00.000Z' },
    expect: { status: 400 },
  },
  {
    id: 'F25-repo-foreign',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R3.id' },
    query: { ...JAN },
    expect: { status: 404 },
  },
  {
    // DD-29, mixed: R1's January roots are s01 and s04 (OTEL rows) and s02 (no OTEL data, its
    // hook reported none / project-only). Golden in bodyMatches, formula in the SQL.
    id: 'F25-repo-coverage-mixed',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      bodyMatches: {
        coverage: {
          otelSessions: 2,
          totalSessions: 3,
          otelUsers: 1,
          reasons: [{ reason: 'project-only', count: 1 }],
        },
      },
    },
    read: {
      sql: coverageSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'coverage',
      fields: COVERAGE_FIELDS,
      strict: true,
    },
  },
  {
    // DD-29, all-OTEL: Rdesert holds s04 and s11, both with OTEL rows -> no reason left.
    id: 'F25-repo-coverage-all-otel',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@Rdesert.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      bodyMatches: {
        coverage: {
          otelSessions: 2,
          totalSessions: 2,
          otelUsers: 1,
          reasons: [],
        },
      },
    },
    read: {
      sql: coverageSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@Rdesert.id', '@owner.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'coverage',
      fields: COVERAGE_FIELDS,
      strict: true,
    },
  },
  {
    // DD-29, all-OTEL by the reported state alone: the author's s07 has no OTEL rows, but its
    // hook reported partial (managed-endpoint) -> covered.
    id: 'F25-repo-coverage-reported-partial',
    route: REPO_FACTS,
    actor: 'author',
    params: { repoId: '@R1author.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      bodyMatches: {
        hasOtel: false,
        coverage: {
          otelSessions: 1,
          totalSessions: 1,
          otelUsers: 1,
          reasons: [],
        },
      },
    },
    read: {
      sql: coverageSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1author.id', '@author.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'coverage',
      fields: COVERAGE_FIELDS,
      strict: true,
    },
  },
  {
    // DD-29, zero-OTEL: the outsider's R3 holds s08 only, no OTEL rows, reported none /
    // receiver-down (port conflict).
    id: 'F25-repo-coverage-zero-otel',
    route: REPO_FACTS,
    actor: 'outsider',
    params: { repoId: '@R3.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      bodyMatches: {
        hasOtel: false,
        coverage: {
          otelSessions: 0,
          totalSessions: 1,
          otelUsers: 0,
          reasons: [{ reason: 'receiver-down', count: 1 }],
        },
      },
    },
    read: {
      sql: coverageSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R3.id', '@outsider.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'coverage',
      fields: COVERAGE_FIELDS,
      strict: true,
    },
  },
];

const SESSION_OTEL =
  'GET /api/v1/repositories/:repoId/sessions/:sessionId/otel' as const;

const S01 = { repoId: '@R1.id', sessionId: '@s01.sessionId' };

const sessionSnapshot: CallCase = {
  id: 'F25-session-snapshot',
  route: SESSION_OTEL,
  actor: 'owner',
  params: S01,
  expect: {
    status: 200,
    minRows: 2,
    headers: GZIPPED,
    bodyMatches: {
      cursor: 'v1.3',
      full: true,
      // Both buckets start at 10:05: a zero span -> 5m.
      interval: '5m',
      kpis: {
        totalCostUsdMicros: '720000',
        hiddenCostUsdMicros: '20000',
        hiddenCalls: 1,
        apiCalls: 2,
        subagentCostUsdMicros: '0',
        subagentShare: 0,
      },
      status: s01Status(),
    },
  },
  read: {
    sql: callsSql(false),
    args: ['@s01.id'],
    shape: 'array',
    path: 'calls',
    fields: CALL_FIELDS,
    strict: true,
  },
};

const sessionRows: ContractCase[] = [
  sessionSnapshot,
  {
    // DD-10: a client that does not accept gzip gets the same decoded JSON uncompressed.
    ...sessionSnapshot,
    id: 'F25-session-snapshot-identity',
    headers: { 'Accept-Encoding': 'identity' },
    expect: { ...sessionSnapshot.expect, headers: IDENTITY },
  },
  {
    id: 'F25-session-spans',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    expect: { status: 200, minRows: 3 },
    read: {
      sql: spansSql(false),
      args: ['@s01.id'],
      shape: 'array',
      path: 'spans',
      fields: SPAN_FIELDS,
      strict: true,
    },
  },
  {
    // DD-2: the client's cursor equals the stored seq -> nothing changed.
    id: 'F25-session-empty-delta',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { since: 'v1.3' },
    expect: {
      status: 200,
      bodyMatches: {
        cursor: 'v1.3',
        full: false,
        buckets: [],
        calls: [],
        spans: [],
        kpis: null,
        querySources: null,
      },
    },
    noDb: true,
  },
  {
    // since v1.2: only the rows written at seq 3 (the hidden call).
    id: 'F25-session-delta-calls',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { since: 'v1.2' },
    expect: {
      status: 200,
      minRows: 1,
      bodyMatches: { cursor: 'v1.3', full: false },
    },
    read: {
      sql: callsSql(true),
      args: ['@s01.id', 2],
      shape: 'array',
      path: 'calls',
      fields: CALL_FIELDS,
      strict: true,
    },
  },
  {
    // since v1.2: the standalone span (seq 3); the interaction trace is unchanged.
    id: 'F25-session-delta-spans',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { since: 'v1.2' },
    expect: { status: 200, minRows: 1 },
    read: {
      sql: spansSql(true),
      args: ['@s01.id', 2],
      shape: 'array',
      path: 'spans',
      fields: SPAN_FIELDS,
      strict: true,
    },
  },
  {
    // DD-2: a cursor above the stored seq gets the full snapshot.
    id: 'F25-session-unknown-cursor',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { since: 'v1.999' },
    expect: { status: 200 },
    sameExpectedAs: 'F25-session-snapshot',
  },
  {
    // ... and so does a cursor of an unknown version.
    id: 'F25-session-unknown-cursor-version',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { since: 'v9.3' },
    expect: { status: 200 },
    sameExpectedAs: 'F25-session-snapshot',
  },
  {
    // A manager of restricted T2 viewing the owner's session gets the span attributes too
    // (2026-12-09; DD-22 masked them before).
    id: 'F25-session-team-manager',
    route: SESSION_OTEL,
    actor: 'manager',
    params: S01,
    query: { teamId: '@T2.id' },
    expect: {
      status: 200,
      minRows: 3,
      bodyMatches: { cursor: 'v1.3', status: s01Status() },
    },
    read: {
      sql: spansSql(false),
      args: ['@s01.id'],
      shape: 'array',
      path: 'spans',
      fields: SPAN_FIELDS,
      strict: true,
    },
  },
  {
    // The member's s06 is not in the owner's personal R1 scope: an empty answer, never 404.
    id: 'F25-session-out-of-scope',
    route: SESSION_OTEL,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s06.sessionId' },
    expect: { status: 200, bodyMatches: EMPTY_SESSION },
    noDb: true,
  },
  {
    // s02 is in scope but has no OTEL data: the same empty answer.
    id: 'F25-session-no-otel',
    route: SESSION_OTEL,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s02.sessionId' },
    expect: { status: 200, bodyMatches: EMPTY_SESSION },
    noDb: true,
  },
  {
    id: 'F25-session-foreign-repo',
    route: SESSION_OTEL,
    actor: 'outsider',
    params: S01,
    expect: { status: 404 },
  },
  {
    // DD-28 / DD-30: s02 has no OTEL data, but its hook reported none / project-only; no OTEL
    // call and a state that is not ok -> the computed cost leaves out the utility calls.
    id: 'F25-session-status-reported-no-data',
    route: SESSION_OTEL,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s02.sessionId' },
    expect: {
      status: 200,
      bodyMatches: { ...EMPTY_SESSION },
    },
    read: {
      sql: SESSION_OTEL_STATUS_SQL,
      args: ['@s02.id'],
      shape: 'object',
      path: 'status',
      fields: SESSION_OTEL_STATUS_FIELDS,
    },
  },
  {
    // DD-28 / DD-30: s04 has OTEL calls and reported ok -> a populated status, no marker.
    id: 'F25-session-status-reported-ok',
    route: SESSION_OTEL,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s04.sessionId' },
    expect: { status: 200, minRows: 1 },
    read: {
      sql: SESSION_OTEL_STATUS_SQL,
      args: ['@s04.id'],
      shape: 'object',
      path: 'status',
      fields: SESSION_OTEL_STATUS_FIELDS,
    },
  },
];

// -------------------------------------------------------------------------------------------
// Session OTEL coverage (2026-12-10 otel-loss-waf-heal, FR-5)

const SESSION_COVERAGE =
  'GET /api/v1/repositories/:repoId/sessions/:sessionId/otel-coverage' as const;

/**
 * The coverage facts of root `$1` (a `sessions.id`) from the documented rules: the call facts of
 * the root's and its children's `session_request_ids`, each priced at its own session's model as
 * of the root's first log date (USD per million tokens; web search per request), rounded to
 * micros; a call is confirmed with an `otel_calls` row with the chunk bit (2), seen with any row;
 * the OTEL start is the root's earliest `otel_calls.event_time`; failed chunks are the owner's
 * `otel_failed_chunks` records of the tree's session ids. World: s01's two calls carry facts;
 * `req_s01_1` (10:05) is confirmed, `req_s01_2` (10:30, 1.00 USD at world-model-a's 2026 rates)
 * has no OTEL row and is after the start (10:05).
 */
const COVERAGE_SQL = `
  WITH tree AS (
    SELECT id, session_id FROM sessions WHERE id = $1
    UNION
    SELECT c.id, c.session_id FROM sessions c
     WHERE NOT c.deleted
       AND c.parent_session_id = (SELECT session_id FROM sessions WHERE id = $1)
  ),
  calls AS (
    SELECT r.request_id, r.call_at,
           round((r.input_tokens * p.price_in + r.output_tokens * p.price_out
                  + r.cache_read_tokens * p.price_cache_r
                  + r.cache_write_5m_tokens * p.price_cache_w_5m
                  + r.cache_write_1h_tokens * p.price_cache_w_1h)
                 + r.web_search_requests * p.price_web_search * 1000000)::bigint AS cost,
           EXISTS (SELECT 1 FROM otel_calls o WHERE o.session_id = $1
                     AND o.request_id = r.request_id AND (o.source_mask & 2) <> 0) AS confirmed,
           EXISTS (SELECT 1 FROM otel_calls o WHERE o.session_id = $1
                     AND o.request_id = r.request_id) AS seen
      FROM session_request_ids r
      JOIN tree t ON t.id = r.session_id
      JOIN session_stats ss ON ss.session_id = r.session_id
      LEFT JOIN LATERAL (
        SELECT * FROM model_pricing mp
         WHERE mp.model_id = ss.model
           AND mp.effective_from <= (SELECT min(l.start_time)::date FROM logs l WHERE l.session_id = $1)
         ORDER BY mp.effective_from DESC LIMIT 1) p ON true
  ),
  start AS (SELECT min(event_time) AS t FROM otel_calls WHERE session_id = $1),
  failed AS (
    SELECT count(*) AS n FROM otel_failed_chunks f
     WHERE f.session_id IN (SELECT session_id FROM tree)
       AND f.user_id = (SELECT l.user_id FROM logs l WHERE l.session_id = $1
                          AND l.log_type = 'artisyn' LIMIT 1)
  ),
  sorted AS (
    SELECT c.*, (NOT c.seen AND ((SELECT t FROM start) IS NULL OR c.call_at < (SELECT t FROM start)))
             AS before
      FROM calls c
  ),
  agg AS (
    SELECT count(*) FILTER (WHERE before) AS b_calls,
           coalesce(sum(cost) FILTER (WHERE before), 0) AS b_cost,
           count(*) FILTER (WHERE NOT confirmed AND NOT before) AS a_calls,
           coalesce(sum(cost) FILTER (WHERE NOT confirmed AND NOT before), 0) AS a_cost,
           count(*) FILTER (WHERE seen AND NOT confirmed) AS u_calls,
           coalesce(sum(cost) FILTER (WHERE seen AND NOT confirmed), 0) AS u_cost,
           min(call_at) AS first_call
      FROM sorted
  )
  SELECT (SELECT t FROM start) AS otel_start, agg.first_call,
         jsonb_build_object(
           'beforeOtelStart', jsonb_build_object('calls', agg.b_calls, 'costUsdMicros', agg.b_cost::text),
           'afterOtelStart', jsonb_build_object('calls', agg.a_calls, 'costUsdMicros', agg.a_cost::text)
         ) AS missing,
         CASE WHEN agg.b_calls > 0 AND (SELECT n FROM failed) = 0 AND (SELECT t FROM start) IS NOT NULL
              THEN jsonb_build_object('otelStartAt', ${isoSql('(SELECT t FROM start)')},
                                      'firstCallAt', ${isoSql('agg.first_call')})
         END AS late,
         jsonb_build_object('calls', agg.u_calls, 'costUsdMicros', agg.u_cost::text) AS unconfirmed,
         (SELECT n FROM failed) AS failed
    FROM agg`;

const COVERAGE_READ: ReadSpec = {
  sql: COVERAGE_SQL,
  args: ['@s01.id'],
  shape: 'object',
  path: 'facts',
  fields: {
    otelStartAt: { col: 'otel_start', as: 'iso?' },
    firstTranscriptCallAt: { col: 'first_call', as: 'iso' },
    transcriptCallsMissingFromOtel: { col: 'missing', as: 'json' },
    otelStartedLate: { col: 'late', as: 'json' },
    unconfirmedRealtimeCalls: { col: 'unconfirmed', as: 'json' },
    failedOtelChunks: { col: 'failed', as: 'number' },
  },
  strict: true,
};

const coverageRows: ContractCase[] = [
  {
    // Shape fixture: one confirmed call, one transcript call OTEL never saw after the start.
    id: 'F25-session-coverage',
    route: SESSION_COVERAGE,
    actor: 'owner',
    params: S01,
    expect: {
      status: 200,
      bodyMatches: {
        facts: {
          otelStartAt: '2026-01-10T10:05:00.000Z',
          firstTranscriptCallAt: '2026-01-10T10:05:00.000Z',
          transcriptCallsMissingFromOtel: {
            beforeOtelStart: { calls: 0, costUsdMicros: '0' },
            afterOtelStart: { calls: 1, costUsdMicros: '1000000' },
          },
          otelStartedLate: null,
          unconfirmedRealtimeCalls: { calls: 0, costUsdMicros: '0' },
          failedOtelChunks: 0,
        },
      },
    },
    read: COVERAGE_READ,
  },
  {
    // A member of transparent T1 sees the owner's s01 in the team view: the same facts.
    id: 'F25-session-coverage-team-member',
    route: SESSION_COVERAGE,
    actor: 'member',
    params: S01,
    query: { teamId: '@T1.id' },
    expect: { status: 200 },
    read: COVERAGE_READ,
  },
  {
    // The manager of restricted T2 is a co-owner of the acknowledged owner's sessions.
    id: 'F25-session-coverage-team-manager',
    route: SESSION_COVERAGE,
    actor: 'manager',
    params: S01,
    query: { teamId: '@T2.id' },
    expect: { status: 200 },
    read: COVERAGE_READ,
  },
  {
    // The member's s06 is outside the owner's personal R1 scope: 404 (not the OTEL tab's empty
    // answer — without facts there is nothing to render).
    id: 'F25-session-coverage-out-of-scope',
    route: SESSION_COVERAGE,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s06.sessionId' },
    expect: { status: 404 },
  },
  {
    id: 'F25-session-coverage-foreign-repo',
    route: SESSION_COVERAGE,
    actor: 'outsider',
    params: S01,
    expect: { status: 404 },
  },
  {
    // s02's request id has no call time (written before migration 0110): no facts.
    id: 'F25-session-coverage-no-call-facts',
    route: SESSION_COVERAGE,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s02.sessionId' },
    expect: { status: 200, bodyMatches: { facts: null } },
    noDb: true,
  },
];

const TEAM_FACTS = 'GET /api/v1/teams/:teamId/otel/facts' as const;

const teamRows: ContractCase[] = [
  {
    // DD-29: T2's manager over R1's URL and Rdesert: the DISTINCT roots s01, s04 and s11 — s04
    // is linked to both repositories and counts once.
    id: 'F25-team-kpis',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      headers: GZIPPED,
      bodyMatches: { interval: '1d', hasOtel: true, hasOtelInPeriod: true },
    },
    read: {
      sql: kpiSql(teamRoots(true), '$2', '$3'),
      args: ['@T2.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'kpis',
      fields: KPI_FIELDS,
      // The team KPIs add the per-person cost and the repository counts (checked below).
      ignore: [
        'perActivePersonCostUsdMicros',
        'repositories',
        'repositoriesLive',
      ],
      strict: true,
    },
  },
  {
    // ...while each Repositories row counts a session in every repository it is linked to:
    // s04 is in both rows. A team repository is keyed by its lowest member repository id.
    id: 'F25-team-repositories',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: { status: 200, minRows: 2 },
    read: {
      sql: `WITH roots AS (${teamRoots(true)}),
        links AS (
          SELECT DISTINCT tr.repo_url,
                 (SELECT min(r2.id) FROM repositories r2
                   WHERE r2.repo_url = tr.repo_url
                     AND r2.user_id IN (SELECT user_id FROM team_members WHERE team_id = $1))
                   AS repo_id,
                 l.session_id, l.user_id
            FROM team_repositories tr
            JOIN repositories r ON r.repo_url = tr.repo_url
            JOIN log_repositories lr ON lr.repo_id = r.id
            JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn'
           WHERE tr.team_id = $1
             AND r.user_id IN (SELECT user_id FROM team_members WHERE team_id = $1)
             AND l.session_id IN (SELECT id FROM roots)),
        cost AS (
          SELECT session_id, sum(cost_usd_micros) AS c,
                 coalesce(sum(cost_usd_micros) FILTER (WHERE structure = 'hidden'), 0) AS h
            FROM otel_cost_buckets
           WHERE bucket_start >= $2::timestamptz AND bucket_start < $3::timestamptz
             AND calls <> 0
           GROUP BY session_id)
        SELECT links.repo_id, links.repo_url, count(DISTINCT links.user_id) AS people,
               count(DISTINCT links.session_id) AS sessions, sum(cost.c)::text AS cost,
               sum(cost.h)::text AS hidden, 0 AS live
          FROM links JOIN cost ON cost.session_id = links.session_id
         GROUP BY links.repo_id, links.repo_url
         ORDER BY sum(cost.c) DESC`,
      args: ['@T2.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'repositories',
      fields: {
        repoId: { col: 'repo_id', as: 'number' },
        repoUrl: 'repo_url',
        people: { col: 'people', as: 'number' },
        sessions: { col: 'sessions', as: 'number' },
        costUsdMicros: 'cost',
        hiddenCostUsdMicros: 'hidden',
        liveSessions: { col: 'live', as: 'number' },
      },
      strict: true,
    },
  },
  {
    // DD-29: the people picker keeps every person with data although the userId filter
    // narrows the tab to the member (transparent T1: owner and member are visible).
    id: 'F25-team-people-options',
    route: TEAM_FACTS,
    actor: 'owner',
    params: { teamId: '@T1.id' },
    query: { ...JAN, userId: ['@member.id'] },
    expect: { status: 200, minRows: 2 },
    read: {
      sql: `${bucketsOf(teamRoots(false), '$2', '$3')}
        SELECT DISTINCT u.id AS user_id, u.email
          FROM b
          JOIN logs l ON l.session_id = b.session_id AND l.log_type = 'artisyn'
          JOIN users u ON u.id = l.user_id
         ORDER BY u.email`,
      args: ['@T1.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'filterOptions.people',
      fields: { userId: { col: 'user_id', as: 'number' }, email: 'email' },
      strict: true,
    },
  },
  {
    // ...while the People table follows the filter: the member alone (s06).
    id: 'F25-team-people-filtered',
    route: TEAM_FACTS,
    actor: 'owner',
    params: { teamId: '@T1.id' },
    query: { ...JAN, userId: ['@member.id'] },
    expect: { status: 200, minRows: 1 },
    read: {
      sql: `${bucketsOf(teamRoots(false), '$2', '$3')}
        SELECT l.user_id, u.email, count(DISTINCT b.session_id) AS sessions,
               sum(b.cost_usd_micros)::text AS cost
          FROM b
          JOIN logs l ON l.session_id = b.session_id AND l.log_type = 'artisyn'
          JOIN users u ON u.id = l.user_id
         WHERE l.user_id = $4
         GROUP BY l.user_id, u.email`,
      args: ['@T1.id', JAN.from, JAN.to, '@member.id'],
      shape: 'array',
      path: 'people',
      fields: {
        userId: { col: 'user_id', as: 'number' },
        email: 'email',
        sessions: { col: 'sessions', as: 'number' },
        costUsdMicros: 'cost',
      },
    },
  },
  {
    // DD-29, team mixed: T2's manager sees the acknowledged members' roots s01, s02, s04 and s11
    // (s04 is linked to both team repositories and counts once); s02 has no OTEL data and
    // reported none / project-only.
    id: 'F25-team-coverage-mixed',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      bodyMatches: {
        coverage: {
          otelSessions: 3,
          totalSessions: 4,
          otelUsers: 1,
          reasons: [{ reason: 'project-only', count: 1 }],
        },
      },
    },
    read: {
      sql: coverageSql(teamRoots(true), '$2', '$3'),
      args: ['@T2.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'coverage',
      fields: COVERAGE_FIELDS,
      strict: true,
    },
  },
  {
    // DD-29, transparent T1 (owner + member, no acknowledgement filter) over its URLs: the
    // member's s06 (OTEL rows) counts next to the owner's roots — two people with OTEL data.
    id: 'F25-team-coverage-transparent',
    route: TEAM_FACTS,
    actor: 'owner',
    params: { teamId: '@T1.id' },
    query: { ...JAN },
    expect: { status: 200 },
    read: {
      sql: coverageSql(teamRoots(false), '$2', '$3'),
      args: ['@T1.id', JAN.from, JAN.to],
      shape: 'object',
      path: 'coverage',
      fields: COVERAGE_FIELDS,
      strict: true,
    },
  },
  {
    id: 'F25-team-plain-member',
    route: TEAM_FACTS,
    actor: 'member',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: { status: 403 },
  },
  {
    id: 'F25-team-trainer',
    route: TEAM_FACTS,
    actor: 'trainer',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: { status: 403 },
  },
  {
    id: 'F25-team-non-member',
    route: TEAM_FACTS,
    actor: 'outsider',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: { status: 404 },
  },
  {
    id: 'F25-team-bad-stack-by',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN, stackBy: 'galaxy' },
    expect: { status: 400 },
  },
];

// -------------------------------------------------------------------------------------------
// Cost attribution (2026-11-03 otel-cost-attribution)
//
// World: s01's hidden call ran in skill `adlc-lh:tracker` at effort `low`; s04's call used skill
// `deploy`, MCP server `github`, effort `medium`, speed `fast`; every other call reports none
// (`''`). s01's state row carries the account WORLD_V1_S01_PLAN; s04's and s11's carry none.

/** The four new `stackBy` values (DD-8) and the bucket column each groups by. */
const ATTRIBUTION_STACKS = [
  ['skill', 'skill'],
  ['mcpServer', 'mcp_server'],
  ['effort', 'effort'],
  ['speed', 'speed'],
] as const;

/**
 * The buckets of `roots` in `[from, to)` grouped by `column` (`daily`: the 1d interval in UTC;
 * otherwise 5m = the stored start). The rows come back only when the grouping is complete: a
 * `''` ("not reported") key is among them, and the keys' cost sums to the ungrouped total —
 * the roots' `otel_calls` of the window, a table the buckets are derived from. Otherwise the
 * SQL returns no row and the row fails on the element count.
 */
function attributionBucketsSql(
  roots: string,
  from: string,
  to: string,
  column: string,
  daily: boolean,
): string {
  const start = daily
    ? `date_trunc('day', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`
    : 'bucket_start';
  return `${bucketsOf(roots, from, to)},
  g AS (SELECT ${start} AS start, ${column} AS key, sum(calls) AS calls,
               sum(cost_usd_micros) AS cost_n,
               sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens)::text
                 AS tokens,
               (array_agg(change_kind ORDER BY seq DESC))[1] AS change_kind
          FROM b GROUP BY 1, 2)
  SELECT start, key, calls, cost_n::text AS cost, tokens, change_kind
    FROM g
   WHERE EXISTS (SELECT 1 FROM g WHERE key = '')
     AND (SELECT sum(cost_n) FROM g)
           = (SELECT sum(c.cost_usd_micros) FROM otel_calls c
               WHERE c.session_id IN (SELECT id FROM roots)
                 AND c.event_time >= ${from}::timestamptz AND c.event_time < ${to}::timestamptz)
   ORDER BY start, key`;
}

const BUCKET_FIELDS: ReadSpec['fields'] = {
  start: { col: 'start', as: 'iso' },
  key: 'key',
  calls: { col: 'calls', as: 'number' },
  costUsdMicros: 'cost',
  tokens: 'tokens',
  changeKind: 'change_kind',
};

/** The session route's root `$1` (a `sessions.id`) over every bucket it has. */
const SESSION_ROOT = 'SELECT $1::bigint AS id';
const ALL_TIME = {
  from: `'2000-01-01T00:00:00Z'`,
  to: `'2100-01-01T00:00:00Z'`,
};

const attributionRows: ContractCase[] = ATTRIBUTION_STACKS.flatMap(
  ([stackBy, column]): ContractCase[] => [
    {
      // R1, owner, January: s01 and s04; the keys sum to the total and include ''.
      id: `F25-repo-buckets-${stackBy}`,
      route: REPO_FACTS,
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...JAN, stackBy },
      expect: { status: 200, minRows: 2 },
      read: {
        sql: attributionBucketsSql(PERSONAL_ROOTS, '$3', '$4', column, true),
        args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
        shape: 'array',
        path: 'buckets',
        fields: BUCKET_FIELDS,
        strict: true,
      },
    },
    {
      // s01 alone (both buckets at 10:05 -> the 5m interval).
      id: `F25-session-buckets-${stackBy}`,
      route: SESSION_OTEL,
      actor: 'owner',
      params: S01,
      query: { stackBy },
      expect: { status: 200, minRows: 1, bodyMatches: { interval: '5m' } },
      read: {
        sql: attributionBucketsSql(
          SESSION_ROOT,
          ALL_TIME.from,
          ALL_TIME.to,
          column,
          false,
        ),
        args: ['@s01.id'],
        shape: 'array',
        path: 'buckets',
        fields: BUCKET_FIELDS,
        strict: true,
      },
    },
    {
      // T2's manager: s01, s04 and s11 — the keys are never masked.
      id: `F25-team-buckets-${stackBy}`,
      route: TEAM_FACTS,
      actor: 'manager',
      params: { teamId: '@T2.id' },
      query: { ...JAN, stackBy },
      expect: { status: 200, minRows: 2 },
      read: {
        sql: attributionBucketsSql(teamRoots(true), '$2', '$3', column, true),
        args: ['@T2.id', JAN.from, JAN.to],
        shape: 'array',
        path: 'buckets',
        fields: BUCKET_FIELDS,
        strict: true,
      },
    },
  ],
);

// -------------------------------------------------------------------------------------------
// Model × effort level (2026-12-11 effort-level-per-call): `stackBy=model_effort` on the three
// facts routes, `split=effort` on the cost-flow rows. World levels as in the attribution block
// above: s01's hidden call `low`, s04's call `medium`, every other call not reported.

/** The `model_effort` series key of a bucket row: `"<model> · <effort | not reported>"`. */
const MODEL_EFFORT_KEY = `(model || ' · ' || CASE WHEN effort = '' THEN 'not reported' ELSE effort END)`;

/**
 * Like {@link attributionBucketsSql} for the `model_effort` key: the rows come back only when a
 * not-reported key is among them and the keys' cost sums to the roots' `otel_calls` total.
 */
function modelEffortBucketsSql(
  roots: string,
  from: string,
  to: string,
  daily: boolean,
): string {
  const start = daily
    ? `date_trunc('day', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`
    : 'bucket_start';
  return `${bucketsOf(roots, from, to)},
  g AS (SELECT ${start} AS start, ${MODEL_EFFORT_KEY} AS key, sum(calls) AS calls,
               sum(cost_usd_micros) AS cost_n,
               sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens)::text
                 AS tokens,
               (array_agg(change_kind ORDER BY seq DESC))[1] AS change_kind
          FROM b GROUP BY 1, 2)
  SELECT start, key, calls, cost_n::text AS cost, tokens, change_kind
    FROM g
   WHERE EXISTS (SELECT 1 FROM g WHERE key LIKE '% · not reported')
     AND (SELECT sum(cost_n) FROM g)
           = (SELECT sum(c.cost_usd_micros) FROM otel_calls c
               WHERE c.session_id IN (SELECT id FROM roots)
                 AND c.event_time >= ${from}::timestamptz AND c.event_time < ${to}::timestamptz)
   ORDER BY start, key`;
}

/**
 * The repository route's flows with `split=effort`: one row per (model, level, user, branch) in
 * the route's order. The rows come back only when, per (model, user, branch), the levels' cost
 * equals the unsplit flow's cost (the split never moves money between flows).
 */
function repoEffortFlowSql(roots: string, from: string, to: string): string {
  return `${bucketsOf(roots, from, to)},
  fl AS (SELECT nullif(b.model, '') AS model, nullif(b.effort, '') AS effort, u.email,
                al.git_branch AS branch, b.session_id, b.cost_usd_micros, b.calls
           FROM b
           JOIN logs al ON al.session_id = b.session_id AND al.log_type = 'artisyn'
           JOIN users u ON u.id = al.user_id),
  split AS (SELECT model, effort, email, branch, sum(cost_usd_micros) AS cost_n,
                   sum(calls) AS calls, count(DISTINCT session_id) AS sessions
              FROM fl GROUP BY 1, 2, 3, 4),
  unsplit AS (SELECT model, email, branch, sum(cost_usd_micros) AS cost_n
                FROM fl GROUP BY 1, 2, 3)
  SELECT s.model, s.effort, s.email, s.branch, NULL::text AS repository, false AS other,
         s.cost_n::text AS cost, s.calls, s.sessions
    FROM split s
   WHERE NOT EXISTS (
           SELECT 1 FROM unsplit u
            WHERE u.cost_n <> (SELECT sum(s2.cost_n) FROM split s2
                                WHERE s2.model IS NOT DISTINCT FROM u.model
                                  AND s2.email IS NOT DISTINCT FROM u.email
                                  AND s2.branch IS NOT DISTINCT FROM u.branch))
   ORDER BY s.cost_n DESC, s.model, s.effort, s.email, s.branch`;
}

const modelEffortRows: ContractCase[] = [
  {
    // R1, owner, January: s01 and s04 by model × level; the keys sum to the total.
    id: 'F25-repo-buckets-model_effort',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN, stackBy: 'model_effort' },
    expect: { status: 200, minRows: 2 },
    read: {
      sql: modelEffortBucketsSql(PERSONAL_ROOTS, '$3', '$4', true),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'buckets',
      fields: BUCKET_FIELDS,
      strict: true,
    },
  },
  {
    // s01 alone: its main call not reported, its hidden call at `low`.
    id: 'F25-session-buckets-model_effort',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { stackBy: 'model_effort' },
    expect: { status: 200, minRows: 2, bodyMatches: { interval: '5m' } },
    read: {
      sql: modelEffortBucketsSql(
        SESSION_ROOT,
        ALL_TIME.from,
        ALL_TIME.to,
        false,
      ),
      args: ['@s01.id'],
      shape: 'array',
      path: 'buckets',
      fields: BUCKET_FIELDS,
      strict: true,
    },
  },
  {
    // T2's manager: s01, s04 and s11 by model × level.
    id: 'F25-team-buckets-model_effort',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN, stackBy: 'model_effort' },
    expect: { status: 200, minRows: 2 },
    read: {
      sql: modelEffortBucketsSql(teamRoots(true), '$2', '$3', true),
      args: ['@T2.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'buckets',
      fields: BUCKET_FIELDS,
      strict: true,
    },
  },
  {
    // `split=effort`: every flow row carries `effort` (null = not reported) and the levels of a
    // (model, user, branch) flow sum to its unsplit cost.
    id: 'F25-repo-flows-split-effort',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN, split: 'effort' },
    expect: { status: 200, minRows: 3 },
    read: {
      sql: repoEffortFlowSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'flows',
      fields: { ...FLOW_FIELDS, effort: 'effort' },
      strict: true,
    },
  },
  {
    // Only `effort` is a split.
    id: 'F25-repo-split-unknown',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN, split: 'model' },
    expect: { status: 400 },
  },
  {
    // The team route accepts the split too (its flows' values are checked on the repository
    // route above; this row checks the parameter is accepted).
    id: 'F25-team-flows-split-effort',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN, split: 'effort' },
    expect: { status: 200 },
    noDb: true,
  },
];

/** Root `$1`'s reported account (DD-10), base URL included for every caller. */
function sessionPlanSql(): string {
  return `SELECT plan, seat_type, provider, custom_base_url
            FROM otel_session_state
           WHERE session_id = $1
             AND coalesce(plan, seat_type, provider, custom_base_url) IS NOT NULL`;
}

const PLAN_FIELDS: ReadSpec['fields'] = {
  plan: 'plan',
  seatType: 'seat_type',
  provider: 'provider',
  customBaseUrl: 'custom_base_url',
};

/**
 * The plan mix of `roots` in `[from, to)` (DD-9): per reported plan (NULL = not reported) the
 * roots with buckets in the window and their cost; reported plans first, most expensive first.
 */
function planMixSql(roots: string, from: string, to: string): string {
  return `${bucketsOf(roots, from, to)},
  costed AS (SELECT DISTINCT session_id,
                    (SELECT sum(b2.cost_usd_micros) FROM b b2 WHERE b2.session_id = b.session_id)
                      AS cost
               FROM b),
  planned AS (SELECT c.cost,
                     (SELECT nullif(st.plan, '') FROM otel_session_state st
                       WHERE st.session_id = c.session_id) AS plan
                FROM costed c)
  SELECT plan, count(*) AS sessions, sum(cost)::text AS cost
    FROM planned
   GROUP BY plan
   ORDER BY plan IS NULL, sum(cost) DESC, plan`;
}

const PLAN_MIX_FIELDS: ReadSpec['fields'] = {
  plan: 'plan',
  sessions: { col: 'sessions', as: 'number' },
  costUsdMicros: 'cost',
};

const planRows: ContractCase[] = [
  {
    // s01 reported its account: every value as stored (the base URL sanitised on write).
    id: 'F25-session-plan',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    expect: {
      status: 200,
      minRows: 1,
      bodyMatches: { plan: { ...WORLD_V1_S01_PLAN } },
    },
    read: {
      sql: sessionPlanSql(),
      args: ['@s01.id'],
      shape: 'object',
      path: 'plan',
      fields: PLAN_FIELDS,
      strict: true,
    },
  },
  {
    // ... on a delta too (DD-10): the empty delta still carries it.
    id: 'F25-session-plan-empty-delta',
    route: SESSION_OTEL,
    actor: 'owner',
    params: S01,
    query: { since: 'v1.3' },
    expect: {
      status: 200,
      bodyMatches: { full: false, plan: { ...WORLD_V1_S01_PLAN } },
    },
    noDb: true,
  },
  {
    // s04's hook (2.28.0) reported no account: its state row has none of the four -> null.
    id: 'F25-session-no-plan',
    route: SESSION_OTEL,
    actor: 'owner',
    params: { repoId: '@R1.id', sessionId: '@s04.sessionId' },
    expect: { status: 200, bodyMatches: { plan: null } },
    noDb: true,
  },
  {
    // DD-10: T2's manager gets the whole account, base URL included (2026-12-09; DD-22
    // masked the base URL before).
    id: 'F25-session-plan-team-manager',
    route: SESSION_OTEL,
    actor: 'manager',
    params: S01,
    query: { teamId: '@T2.id' },
    expect: {
      status: 200,
      minRows: 1,
      bodyMatches: {
        plan: WORLD_V1_S01_PLAN,
      },
    },
    read: {
      sql: sessionPlanSql(),
      args: ['@s01.id'],
      shape: 'object',
      path: 'plan',
      fields: PLAN_FIELDS,
      strict: true,
    },
  },
  {
    // R1, owner, January: s01 on `max`, s04 not reported. Golden in bodyMatches.
    id: 'F25-repo-plan-mix',
    route: REPO_FACTS,
    actor: 'owner',
    params: { repoId: '@R1.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      minRows: 2,
      bodyMatches: {
        planMix: [
          { plan: 'max', sessions: 1, costUsdMicros: '720000' },
          { plan: null, sessions: 1, costUsdMicros: '500000' },
        ],
      },
    },
    read: {
      sql: planMixSql(PERSONAL_ROOTS, '$3', '$4'),
      args: ['@R1.id', '@owner.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'planMix',
      fields: PLAN_MIX_FIELDS,
      strict: true,
    },
  },
  {
    // T2's manager: s01 on `max`; s04 and s11 not reported. The plan
    // values are aggregates and stay unmasked.
    id: 'F25-team-plan-mix',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN },
    expect: {
      status: 200,
      minRows: 2,
      bodyMatches: {
        planMix: [
          { plan: 'max', sessions: 1, costUsdMicros: '720000' },
          { plan: null, sessions: 2, costUsdMicros: '600000' },
        ],
      },
    },
    read: {
      sql: planMixSql(teamRoots(true), '$2', '$3'),
      args: ['@T2.id', JAN.from, JAN.to],
      shape: 'array',
      path: 'planMix',
      fields: PLAN_MIX_FIELDS,
      strict: true,
    },
  },
  {
    // The skill keys are kept verbatim (DD-10): golden daily buckets of T2's manager — s01 on
    // Jan 10 ('' and adlc-lh:tracker), s04 on Jan 12 (deploy), s11 on Jan 15.
    id: 'F25-team-manager-skill-keys',
    route: TEAM_FACTS,
    actor: 'manager',
    params: { teamId: '@T2.id' },
    query: { ...JAN, stackBy: 'skill' },
    expect: { status: 200, minRows: 4 },
    read: {
      sql: `SELECT * FROM (VALUES
              ('2026-01-10T00:00:00.000Z', '', '700000'),
              ('2026-01-10T00:00:00.000Z', 'adlc-lh:tracker', '20000'),
              ('2026-01-12T00:00:00.000Z', 'deploy', '500000'),
              ('2026-01-15T00:00:00.000Z', '', '100000')
            ) AS g(start, key, cost)`,
      shape: 'array',
      path: 'buckets',
      fields: {
        start: { col: 'start', as: 'iso' },
        key: 'key',
        costUsdMicros: 'cost',
      },
    },
  },
];

// -------------------------------------------------------------------------------------------
// Live view (2026-11-04 otel-live-view): `GET /api/v1/otel/live/status` and `GET /api/v1/otel/live`.
// The world's OTEL activity is fixed to January 2026, far older than the 10-minute live rule and
// the 24-hour retention cap, so nothing is live and nothing is retained (AC-12): the answers are
// golden constants and the rows only read (noDb).

const ZERO_LIVE_TOTALS = {
  costUsdMicros: '0',
  inputTokens: '0',
  outputTokens: '0',
  cacheReadTokens: '0',
  cacheWriteTokens: '0',
  calls: 0,
  liveSessions: 0,
  liveAgents: 0,
  runningMs: 0,
  firstEventAt: null,
  lastActivityAt: null,
};

const LIVE_HOME_NODE = {
  key: 'home',
  type: 'home',
  parentKey: null,
  label: 'Home',
  live: false,
  inTree: true,
  restricted: false,
  teamId: null,
  repoId: null,
  rootId: null,
  sessionUuid: null,
  agentKey: null,
  userEmail: null,
  totals: ZERO_LIVE_TOTALS,
};

const liveRows: ContractCase[] = [
  {
    // The owner has OTEL sessions (s01, s04, s11) and team T2, but none is live.
    id: 'F25-live-status-idle',
    route: 'GET /api/v1/otel/live/status',
    actor: 'owner',
    expect: {
      status: 200,
      bodyMatches: {
        live: false,
        liveSessions: 0,
        liveAgents: 0,
        costUsdMicros: '0',
        // Header sparkline: 15 empty one-minute points.
        spark: {
          minutes: 15,
          tokens: new Array<number>(15).fill(0),
          costUsdMicros: new Array<string>(15).fill('0'),
        },
      },
    },
    noDb: true,
  },
  {
    // Nothing live: the tree is Home alone, the view is empty, no details without `panel`.
    id: 'F25-live-home-idle',
    route: 'GET /api/v1/otel/live',
    actor: 'owner',
    query: { node: 'home' },
    expect: {
      status: 200,
      bodyMatches: {
        selected: 'home',
        nodes: [LIVE_HOME_NODE],
        view: {
          costPerMinUsdMicros: '0',
          buckets: [],
          latency: [],
          hasSpans: false,
          breakdown: [],
          moreAgents: 0,
          calls: null,
          distinctFootnote: false,
          flows: [],
          rootSeries: [],
          editsByTool: [],
        },
        details: null,
      },
    },
    noDb: true,
  },
  {
    // A malformed node key (DD-3 grammar).
    id: 'F25-live-bad-node',
    route: 'GET /api/v1/otel/live',
    actor: 'owner',
    query: { node: 'bogus' },
    expect: { status: 400 },
  },
  {
    // `split=effort` (2026-12-11 effort-level-per-call): nothing is live, so the view is as
    // empty as without it.
    id: 'F25-live-home-split-effort',
    route: 'GET /api/v1/otel/live',
    actor: 'owner',
    query: { node: 'home', split: 'effort' },
    expect: {
      status: 200,
      bodyMatches: {
        selected: 'home',
        nodes: [LIVE_HOME_NODE],
        view: {
          costPerMinUsdMicros: '0',
          buckets: [],
          latency: [],
          hasSpans: false,
          breakdown: [],
          moreAgents: 0,
          calls: null,
          distinctFootnote: false,
          flows: [],
          rootSeries: [],
          editsByTool: [],
        },
        details: null,
      },
    },
    noDb: true,
  },
  {
    // Only `effort` is a split.
    id: 'F25-live-split-unknown',
    route: 'GET /api/v1/otel/live',
    actor: 'owner',
    query: { node: 'home', split: 'speed' },
    expect: { status: 400 },
  },
];

export const f25Otel: ContractFamily = {
  id: 'F25',
  name: 'otel',
  cases: [
    ...realtimeRows,
    ...repoRows,
    ...sessionRows,
    ...coverageRows,
    ...teamRows,
    ...attributionRows,
    ...modelEffortRows,
    ...planRows,
    ...liveRows,
  ],
};
