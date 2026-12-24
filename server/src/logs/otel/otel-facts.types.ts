// Request and response types of the OTEL facts feature (2026-10-30 otel-tabs-traces):
// the hook route `POST /api/v2/otel-realtime` and the UI routes
// `GET /api/v1/repositories/:repoId/otel/facts`,
// `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel` and
// `GET /api/v1/teams/:teamId/otel/facts`.
//
// Micro-USD amounts travel as decimal strings: JSON has no BigInt and a large micro total
// would lose precision as a float.

import type {
  OTEL_NO_STATUS_REASON,
  OTEL_REASON_KEYS,
  OTEL_STATES,
} from './otel-facts.constants';

// ---------------------------------------------------------------------------
// Shared vocabulary
// ---------------------------------------------------------------------------

/**
 * Why a root has no (or only partial) OTEL data (2026-10-30 otel-shared-receiver, DD-15, DD-31):
 * a reason the hook reported in its `otel-status` event, or `no-status` for a root whose hook
 * never sent one (an older hook).
 */
export type OtelReasonKey =
  | (typeof OTEL_REASON_KEYS)[number]
  | typeof OTEL_NO_STATUS_REASON;

/** `session_stats.otel_state` (DD-28): an unknown hook value is stored as `unknown`. */
export type OtelStateKey = (typeof OTEL_STATES)[number];

/** How many sessions have OpenTelemetry data, and why the others do not. */
export interface OtelCoverage {
  /** Sessions with OpenTelemetry data, or whose hook reported that it received some. */
  otelSessions: number;
  /**
   * All sessions that were running at some time in the period, with or without such data. The
   * filters `model`, `ccVersion` and `calls` do not apply here; `repoId` and `userId` of a team do.
   */
  totalSessions: number;
  /** Different users who ran the sessions in `otelSessions`. */
  otelUsers: number;
  /** Why the remaining sessions have no data, the most frequent reason first. */
  reasons: {
    /**
     * What the Log Hub hook reported: `receiver-down` (its local receiver could not be reached),
     * `managed-disabled` (telemetry is off in the managed settings of Claude Code),
     * `managed-endpoint` (the managed settings send it elsewhere), `project-only` (it is set up
     * in the project settings only), `not-configured`, `unknown`; or `no-status` when the hook
     * reported nothing, as older ones do.
     */
    reason: OtelReasonKey;
    /** Sessions with this reason. */
    count: number;
  }[];
}

/** What the Log Hub hook last reported about receiving OpenTelemetry data in a session. */
export interface OtelStatusDto {
  /**
   * `ok`: it receives data. `partial`: only a part of it. `none`: nothing. `unknown`: the hook sent
   * a state this server does not know.
   */
  state: OtelStateKey;
  /** Why there is no data or only a part of it. Null when the hook gave no reason. */
  reason: Exclude<OtelReasonKey, 'no-status'> | null;
  /** Further explanation of the hook in words, null when there is none. */
  detail: string | null;
  /** What the hook has received from Claude Code in this session. */
  received: {
    /** Number of log records. */
    logs: number;
    /** Number of metric records. */
    metrics: number;
    /** Number of trace spans. */
    spans: number;
    /** Time the first of them arrived, ISO 8601. Null when nothing has. */
    firstAt: string | null;
  };
  /** Version of Claude Code, null when not reported. */
  claudeVersion: string | null;
  /** Version of the Log Hub hook, null when not reported. */
  hookVersion: string | null;
  /**
   * Version of the hook's local receiver, which can be older than the hook. Null when not reported.
   */
  receiverVersion: string | null;
  /**
   * Whether the receiver also passes the data on to another OpenTelemetry endpoint: `ok`,
   * `degraded` (with losses) or `off`. Null when not reported.
   */
  forward: 'ok' | 'degraded' | 'off' | null;
}

/**
 * Why a span, call or bucket row last changed (DD-3):
 * - `new` — first insert by realtime, or by a chunk while the session has no realtime data;
 * - `update` — a value changed (cost, end time, rollup);
 * - `confirm` — a chunk confirmed a realtime row (only `source_mask` changed);
 * - `fill` — first insert by a chunk while the session already has realtime data;
 * - `reclass` — changed only by reclassification.
 */
export type OtelChangeKind = 'new' | 'update' | 'confirm' | 'fill' | 'reclass';

/** Call structure (DD-4): main thread, sub-agent thread, or a hidden (utility) call. */
export type OtelStructure = 'main' | 'subagent' | 'hidden';

/** A resolved chart interval (DD-18). */
export type OtelInterval = '5m' | '1h' | '1d';

/** Which scope `pickOtelInterval` resolves `auto` for (DD-18); the team tab uses `repository`. */
export type OtelIntervalScope = 'repository' | 'session';

/** `calls=` filter: `transcript` = structure main/subagent, `hidden` = structure hidden. */
export type OtelCallsFilter = 'all' | 'hidden' | 'transcript';

/**
 * Cost-attribution groupings (2026-11-03 otel-cost-attribution, DD-8): the `''` key is
 * "not reported" (the call carried no such attribute).
 */
export type OtelAttributionStackBy = 'skill' | 'mcpServer' | 'effort' | 'speed';

/**
 * Model × effort level stack (2026-12-11 effort-level-per-call): series key
 * `"<model> · <effort | not reported>"`, from `otel_cost_buckets.model` / `.effort`.
 */
export type OtelModelEffortStackBy = 'model_effort';

/** Opt-in effort split of the cost-flow rows (2026-12-11 effort-level-per-call). */
export type OtelSplit = 'effort';

export type RepoOtelStackBy =
  | 'structure'
  | 'querySource'
  | 'model'
  | 'ccVersion'
  | OtelModelEffortStackBy
  | OtelAttributionStackBy;
export type SessionOtelStackBy =
  | 'structure'
  | 'querySource'
  | 'model'
  | OtelModelEffortStackBy
  | OtelAttributionStackBy;
export type TeamOtelStackBy =
  | 'person'
  | 'repository'
  | 'structure'
  | 'model'
  | 'querySource'
  | OtelModelEffortStackBy
  | OtelAttributionStackBy;

/** The calls made under one Anthropic plan. */
export interface OtelPlanMixRow {
  /** Name of the plan as Claude Code reported it, null when it reported none. */
  plan: string | null;
  /** Sessions with calls in the period. */
  sessions: number;
  /** Reported cost in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
}

/** The account under which a session ran, as Claude Code reported it. */
export interface OtelSessionPlan {
  /** Name of the Anthropic plan, null when not reported. */
  plan: string | null;
  /** Type of the user's seat in the plan, null when not reported. */
  seatType: string | null;
  /**
   * Where the models run, such as the Anthropic API or a cloud provider. Null when not reported.
   */
  provider: string | null;
  /**
   * Address of the API when it is not the standard one, without credentials and query. Null when it
   * is, or when not reported.
   */
  customBaseUrl: string | null;
}

/** Why a session's OTEL data updates slowly (DD-15). */
export type OtelSlowReason = 'old-hook' | 'realtime-off';

// ---------------------------------------------------------------------------
// Hook route: POST /api/v2/otel-realtime
// ---------------------------------------------------------------------------

/**
 * One realtime batch. `lines` are the exact chunk-line objects the receiver writes to its chunk
 * files: `{ signal, receivedAt, resource, scope, record, hookVersion }` (DD-13).
 */
export interface OtelRealtimeRequest {
  sessionId: string;
  hookVersion: string;
  /** Random id the receiver makes at start; a restart starts a new one. */
  receiverId: string;
  /** Increases per session and receiver; a repeated value is a replay (DD-14). */
  batchSeq: number;
  /** Lines the receiver dropped (queue overflow, oversize line); > 0 marks a gap. */
  droppedLines: number;
  lines: Record<string, unknown>[];
}

export interface OtelRealtimeResponse {
  accepted: { calls: number; spans: number };
  cursor: string;
  /** The hook never sends more often than this (env `OTEL_REALTIME_MIN_INTERVAL_MS`). */
  minIntervalMs: number;
  /** Set when the session is soft-deleted: nothing was written. */
  ignored?: 'deleted';
}

// ---------------------------------------------------------------------------
// UI routes: query parameters (already validated / parsed)
// ---------------------------------------------------------------------------

/** `GET /api/v1/repositories/:repoId/otel/facts`. */
export interface RepoOtelFactsQuery {
  from: Date;
  to: Date;
  models: string[];
  ccVersions: string[];
  calls: OtelCallsFilter;
  interval: 'auto' | OtelInterval;
  stackBy: RepoOtelStackBy;
  /** IANA name, default `UTC`. */
  tz: string;
  /** Present in a team context (DD-6). */
  teamId: number | null;
  /** `split=effort`: cost-flow rows carry `effort`; null = unsplit (the default). */
  split: OtelSplit | null;
}

/** `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel`. */
export interface SessionOtelQuery {
  interval: 'auto' | '5m' | '1h';
  stackBy: SessionOtelStackBy;
  tz: string;
  /** The previous response's `cursor` (`v1.<seq>`), or null for a snapshot. */
  since: string | null;
  teamId: number | null;
}

/** `GET /api/v1/teams/:teamId/otel/facts` (DD-29). */
export interface TeamOtelFactsQuery extends Omit<
  RepoOtelFactsQuery,
  'stackBy' | 'teamId'
> {
  repoIds: number[];
  userIds: number[];
  stackBy: TeamOtelStackBy;
}

// ---------------------------------------------------------------------------
// UI routes: response rows
// ---------------------------------------------------------------------------

/** One value of the chart: a time bucket for one of the things it is split by. */
export interface OtelBucket {
  /**
   * Start of the time bucket, ISO 8601. Buckets are aligned to the requested time zone; those
   * without calls are left out.
   */
  start: string;
  /**
   * What the bucket is for, according to `stackBy`: `main`, `subagent` or `hidden` for `structure`,
   * a user id for `person`, a repository id for `repository`, otherwise the value itself, such as
   * the model. Empty when Claude Code did not report it.
   */
  key: string;
  /** API calls. Can be 0 in an answer with `since`, when the calls have moved to another bucket. */
  calls: number;
  /** Reported cost of these calls in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /**
   * Tokens of these calls as a decimal string: input, output, cache read and cache write together.
   */
  tokens: string;
  /**
   * What the newest data did to it. `new`: seen for the first time. `update`: a value changed, such
   * as the cost. `confirm`: the final upload confirmed what the live channel had sent. `fill`: the
   * final upload brought something the live channel had missed. `reclass`: only its classification
   * changed.
   */
  changeKind: OtelChangeKind;
}

/** Totals over the period, with the filters applied. */
export interface OtelRepoKpis {
  /** Reported cost of all calls in millionths of a US dollar, as a decimal string. */
  totalCostUsdMicros: string;
  /** Days with at least one call, in the requested time zone. */
  activeDays: number;
  /**
   * Cost per active day in millionths of a US dollar, as a decimal string. Null when there was
   * none.
   */
  perDayCostUsdMicros: string | null;
  /**
   * Average cost per session in millionths of a US dollar, as a decimal string. Null without
   * sessions.
   */
  perSessionCostUsdMicros: string | null;
  /**
   * Median cost of a session in millionths of a US dollar, as a decimal string. Null without
   * sessions.
   */
  medianSessionCostUsdMicros: string | null;
  /** Number of API calls, sub-agents and utility calls included. */
  apiCalls: number;
  /** Number of different models used. */
  modelCount: number;
  /**
   * Cost of utility calls, which Claude Code makes beside the conversation, for example to name a
   * session, in millionths of a US dollar, as a decimal string. They are not in the transcript.
   */
  hiddenCostUsdMicros: string;
  /** Number of these utility calls. */
  hiddenCalls: number;
  /** Part of the cost that went to utility calls, 0 to 1. 0 when the cost is 0. */
  hiddenShare: number;
  /** Sessions with calls in the period; sub-agents are not counted separately. */
  sessions: number;
  /** Different users with calls in the period. */
  users: number;
  /**
   * Average cost per user in millionths of a US dollar, as a decimal string. Null without users.
   */
  perUserCostUsdMicros: string | null;
  /** Input tokens as a decimal string, without those read from or written to the cache. */
  inputTokens: string;
  /** Output tokens as a decimal string. */
  outputTokens: string;
  /** Tokens read from the prompt cache, as a decimal string. */
  cacheReadTokens: string;
  /** Tokens written to the prompt cache, as a decimal string. */
  cacheWriteTokens: string;
}

/** The calls with the same model, user and branch. */
export interface OtelFlowRow {
  /** Model, null when not reported and in the row `other`. */
  model: string | null;
  /** Email address of the user, null in the row `other`. */
  userEmail: string | null;
  /** Git branch of the session, null when unknown and in the row `other`. */
  branch: string | null;
  /**
   * URL of the repository. Only in the facts of a team; null in those of a repository and in the
   * row `other`.
   */
  repository: string | null;
  /**
   * Effort level of the calls, null when not reported and in the row `other`. Present only with
   * `split=effort`.
   */
  effort?: string | null;
  /**
   * True for the last row, which adds up everything beyond the 500 costliest rows. False for all
   * others.
   */
  other: boolean;
  /** Reported cost of these calls in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /** Number of API calls. */
  calls: number;
  /** Sessions with such calls. A session can be in several rows. */
  sessions: number;
}

/** The calls that one part of Claude Code made. */
export interface OtelQuerySourceRow {
  /**
   * Name that Claude Code gives the source, such as `repl_main_thread` for the conversation,
   * `agent:<name>` for a sub-agent or `generate_session_title`. Empty when not reported.
   */
  querySource: string;
  /** What the source is, in words. Null when Log Hub does not know it. */
  description: string | null;
  /** False for a source that Log Hub does not know yet, as after an update of Claude Code. */
  known: boolean;
  /**
   * True for a source of utility calls, which are not in the transcript. A source that Log Hub does
   * not know normally counts as one.
   */
  hidden: boolean;
  /** Number of API calls. */
  calls: number;
  /** Sessions with such calls. */
  sessions: number;
  /** Reported cost of these calls in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /** Part of the cost of all sources, 0 to 1. */
  share: number;
  /** Part of this source's own cost that went to utility calls, 0 to 1. */
  hiddenShare: number;
  /**
   * Tokens sent per token of output: input, cache read and cache write tokens divided by output
   * tokens. Null when there was no output.
   */
  contextToOutput: number | null;
  /** Models this source used, in alphabetical order. */
  models: string[];
}

/** A session with OpenTelemetry data in the period. */
export interface OtelSessionRow {
  /** Id that Claude Code gave the session. */
  sessionId: string;
  /**
   * Start of the session, ISO 8601; when that is unknown, the start of the 5 minutes with its first
   * matching call in the period.
   */
  startedAt: string;
  /** First prompt of the session, null when unknown. */
  firstPrompt: string | null;
  /** Email address of the user who ran the session, null when unknown. */
  userEmail: string | null;
  /**
   * Version of Claude Code, the highest one when it changed during the session. Null when not
   * reported.
   */
  ccVersion: string | null;
  /** API calls of the session and its sub-agents in the period that match the filters. */
  calls: number;
  /** Reported cost of these calls in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /**
   * Part of that cost that went to utility calls, in millionths of a US dollar, as a decimal
   * string.
   */
  hiddenCostUsdMicros: string;
  /** Whether the session also has trace spans, see the OpenTelemetry data of the session. */
  hasTraces: boolean;
  /** True when OpenTelemetry data arrived in the last 10 minutes. */
  live: boolean;
  /**
   * Calls of the whole session that only the live channel has sent; the final upload has not
   * confirmed them yet.
   */
  unconfirmedCalls: number;
}

/**
 * State of the live channel, which sends data while a session runs. Covers sessions with data since
 * the start of the period. The filters `model`, `ccVersion` and `calls` do not apply; `repoId` and
 * `userId` of a team do.
 */
export interface OtelRealtimeCounts {
  /** API calls that the final upload has not confirmed yet. */
  unconfirmedCalls: number;
  /** Sessions that sent live data in the last 10 minutes. */
  realtimeSessions: number;
  /**
   * Sessions whose final upload is more than 10 minutes behind their live data, or has not come at
   * all in that time.
   */
  chunkDelayedSessions: number;
  /** Sessions in which the live channel lost data. The final upload normally fills the gap. */
  gapSessions: number;
}

/** OpenTelemetry facts of a repository. */
export interface RepoOtelFactsResponse {
  /** Length of one chart bucket: the requested one, or what `auto` resolved to. */
  interval: OtelInterval;
  /** The time zone of the request, `UTC` when it had none. */
  tz: string;
  /** Time of the answer, ISO 8601. */
  generatedAt: string;
  /**
   * Whether any session that started before the end of the period has OpenTelemetry data, also from
   * before the period. When false, the lists are empty and the totals 0; only `coverage`, the hook
   * version and, for a team, the repositories in `filterOptions` still say something. The filters
   * `repoId` and `userId` of a team do not apply to it.
   */
  hasOtel: boolean;
  /** Whether there is data in the period, before the filters are applied. */
  hasOtelInPeriod: boolean;
  /**
   * True when the hook version is unknown or below 2.29.0. Such a hook has no live channel, so data
   * of running sessions arrives late.
   */
  slowUpdates: boolean;
  /**
   * Version of the Log Hub hook that last reported to the repository. With several members or
   * repositories, which happens with `teamId` and for a team, the highest of their versions. Null
   * when unknown.
   */
  hookVersion: string | null;
  /** State of the live channel. */
  realtime: OtelRealtimeCounts;
  /** The chart: calls, cost and tokens by time and by `stackBy`. */
  buckets: OtelBucket[];
  /** Totals over the period. */
  kpis: OtelRepoKpis;
  /**
   * The same totals for the period of the same length right before this one. Null when it has no
   * data.
   */
  kpisPrev: OtelRepoKpis | null;
  /**
   * Cost by model, user and branch, costliest first: at most 500 rows and one more that adds up the
   * rest.
   */
  flows: OtelFlowRow[];
  /** Cost by the part of Claude Code that made the calls, costliest first. */
  querySources: OtelQuerySourceRow[];
  /** Values that the filters can take, from the calls of the period before filtering. */
  filterOptions: {
    /** Models, in alphabetical order. */
    models: string[];
    /** Versions of Claude Code, the newest first. */
    ccVersions: string[];
  };
  /** Sessions with calls in the period, newest first, at most 200. */
  sessions: OtelSessionRow[];
  /** How many of the sessions active in the period have OpenTelemetry data. */
  coverage: OtelCoverage;
  /** Cost by Anthropic plan, costliest first; calls without a reported plan come last. */
  planMix?: OtelPlanMixRow[];
}

/** One API call. */
export interface OtelCallRow {
  /** Identifies the call within the session. */
  callKey: string;
  /** Request id of the Anthropic API, null when not reported. */
  requestId: string | null;
  /**
   * Which part of Claude Code made the call, such as `repl_main_thread`. Null when not reported.
   */
  querySource: string | null;
  /** Model, null when not reported. */
  model: string | null;
  /** Time Claude Code reported the call, ISO 8601. */
  eventTime: string;
  /**
   * `main`: the conversation. `subagent`: a sub-agent. `hidden`: a utility call that is not in the
   * transcript, for example to name the session.
   */
  structure: OtelStructure;
  /** True while the transcript has not caught up with the call; `structure` may still change. */
  provisional: boolean;
  /** Whether the final upload holds the call. False: only the live channel has sent it so far. */
  confirmed: boolean;
  /** Reported cost in millionths of a US dollar, as a decimal string. Null when not reported. */
  costUsdMicros: string | null;
  /** Input tokens, without those read from or written to the cache. */
  inputTokens: number;
  /** Output tokens. */
  outputTokens: number;
  /** Tokens read from the prompt cache. */
  cacheReadTokens: number;
  /** Tokens written to the prompt cache. */
  cacheWriteTokens: number;
  /** Id of the sub-agent that made the call. Null for the main thread and when not reported. */
  agentId: string | null;
  /** Id shared by all calls that answer the same user prompt, null when not reported. */
  promptId: string | null;
  /** Effort level of the call, null when not reported. */
  effort: string | null;
  /**
   * What the newest data did to it. `new`: seen for the first time. `update`: a value changed, such
   * as the cost. `confirm`: the final upload confirmed what the live channel had sent. `fill`: the
   * final upload brought something the live channel had missed. `reclass`: only its classification
   * changed.
   */
  changeKind: OtelChangeKind;
}

/**
 * One span of an OpenTelemetry trace: a timed step, such as an API request or the run of a tool.
 */
export interface OtelSpanRow {
  /** OpenTelemetry id of the trace. */
  traceId: string;
  /** OpenTelemetry id of the span. */
  spanId: string;
  /** The span this one is a part of, null for the first span of a trace. */
  parentSpanId: string | null;
  /**
   * Kind of step: `claude_code.interaction` (one prompt and everything it caused),
   * `claude_code.llm_request`, `claude_code.tool` with its parts `claude_code.tool.blocked_on_user`
   * (waiting for permission) and `claude_code.tool.execution`, or another name that Claude Code
   * reports.
   */
  name: string;
  /** Start of the step, ISO 8601. */
  startTime: string;
  /** End of the step, ISO 8601. Null when it has not finished. */
  endTime: string | null;
  /**
   * Request id of the Anthropic API, for an API request; matches `requestId` of a call. Null
   * otherwise.
   */
  requestId: string | null;
  /** Id of the sub-agent that did the step, null for the main thread and when not reported. */
  agentId: string | null;
  /** Which part of Claude Code made the API request. Null when not reported. */
  querySource: string | null;
  /**
   * The span attribute `llm_request.context`: in which context Claude Code made the API request.
   * Null when not reported.
   */
  context: string | null;
  /**
   * Reported cost of the API request itself in millionths of a US dollar, as a decimal string. Null
   * for a span without a matching call.
   */
  costUsdMicros: string | null;
  /**
   * Cost of the span together with all spans below it, in millionths of a US dollar, as a decimal
   * string. Null when none of them has a cost.
   */
  rollupCostUsdMicros: string | null;
  /**
   * Whether it belongs to a utility call that is not in the transcript. Null when the span has no
   * matching call.
   */
  hidden: boolean | null;
  /** Whether the final upload holds the span. False: only the live channel has sent it so far. */
  confirmed: boolean;
  /**
   * All attributes of the span under the names Claude Code gave them, null when it has none.
   * Attributes of more than 64 KiB are replaced by `_truncated` and `_bytes`, their size.
   */
  attributes: Record<string, unknown> | null;
  /**
   * What the newest data did to it. `new`: seen for the first time. `update`: a value changed, such
   * as the cost. `confirm`: the final upload confirmed what the live channel had sent. `fill`: the
   * final upload brought something the live channel had missed. `reclass`: only its classification
   * changed.
   */
  changeKind: OtelChangeKind;
}

/**
 * State of the live channel, which sends data while the session runs. The final upload brings the
 * same data again and confirms it.
 */
export interface OtelSessionRealtimeStatus {
  /** True when live data arrived in the last 10 minutes. */
  active: boolean;
  /** API calls that the final upload has not confirmed yet. */
  unconfirmedCalls: number;
  /** Trace spans that the final upload has not confirmed yet. */
  unconfirmedSpans: number;
  /**
   * Reported cost of the unconfirmed calls in millionths of a US dollar, as a decimal string.
   * Missing when the session has no OpenTelemetry data.
   */
  unconfirmedCostUsdMicros?: string;
  /** Time live data last arrived, ISO 8601. Null when it never did. */
  lastRealtimeAt: string | null;
  /** Time of the last upload of the final data, ISO 8601. Null when there was none. */
  lastChunkAt: string | null;
  /**
   * True when the final upload is more than 10 minutes behind the live data, or has not come at all
   * in that time.
   */
  chunkDelayed: boolean;
  /** True when the live channel lost data. The final upload normally fills the gap. */
  gap: boolean;
}

/** Which OpenTelemetry data the session has and how current it is. */
export interface OtelSessionStatus {
  /**
   * Whether there is any OpenTelemetry data. When false, the lists of the answer are empty and
   * `kpis`, `querySources` and `plan` are null; `otelStatus` can still say why there is none.
   */
  hasOtel: boolean;
  /** Whether there are trace spans; Claude Code sends them only when tracing is on. */
  hasSpans: boolean;
  /** True when data arrived in the last 10 minutes. */
  live: boolean;
  /** True when the session has never sent live data, so its data arrives late. */
  slowUpdates: boolean;
  /**
   * Why: `old-hook` (the version of the Log Hub hook has no live channel) or `realtime-off` (the
   * hook has one, but no live data came). Null when `slowUpdates` is false.
   */
  slowReason: OtelSlowReason | null;
  /** Version of the Log Hub hook that sent the data, null when unknown. */
  otelHookVersion: string | null;
  /** Always false. Kept for older clients. */
  attributesMasked: boolean;
  /** State of the live channel. */
  realtime: OtelSessionRealtimeStatus;
  /** What the hook last reported about receiving the data, null when it never reported anything. */
  otelStatus: OtelStatusDto | null;
  /**
   * True when Log Hub has no OpenTelemetry calls of this session and `otelStatus.state` is not
   * `ok`. The cost Log Hub computes from the transcript then leaves out the utility calls, because
   * a transcript does not hold them. False for a session you may not see.
   */
  costExcludesUtilityCalls: boolean;
}

/** Totals over the whole session, sub-agents included. */
export interface OtelSessionKpis {
  /** Reported cost of all calls in millionths of a US dollar, as a decimal string. */
  totalCostUsdMicros: string;
  /**
   * Cost of utility calls, which Claude Code makes beside the conversation, for example to name a
   * session, in millionths of a US dollar, as a decimal string.
   */
  hiddenCostUsdMicros: string;
  /** Number of these utility calls. */
  hiddenCalls: number;
  /** Number of API calls, sub-agents and utility calls included. */
  apiCalls: number;
  /** Cost of the sub-agents' calls in millionths of a US dollar, as a decimal string. */
  subagentCostUsdMicros: string;
  /** Part of the cost that went to sub-agents, 0 to 1. 0 when the cost is 0. */
  subagentShare: number;
}

/** OpenTelemetry data of a session. */
export interface SessionOtelResponse {
  /** Pass it as `since` in the next request to get only what has changed after this answer. */
  cursor: string;
  /**
   * True when the answer holds everything, false when it holds only the changes since the cursor of
   * the request.
   */
  full: boolean;
  /** Length of one chart bucket: the requested one, or what `auto` resolved to. */
  interval: '5m' | '1h';
  /** Which data there is and how current it is. Always complete. */
  status: OtelSessionStatus;
  /**
   * The chart: calls, cost and tokens by time and by `stackBy`. With `since`: only changed buckets,
   * each with its full new value.
   */
  buckets: OtelBucket[];
  /** API calls by time, oldest first. With `since`: only new and changed ones, each complete. */
  calls: OtelCallRow[];
  /**
   * Trace spans by start time, oldest first. With `since`: only new and changed ones, each
   * complete.
   */
  spans: OtelSpanRow[];
  /**
   * Totals over the whole session, also with `since`. Null when there is no data, or when nothing
   * has changed since the cursor.
   */
  kpis: OtelSessionKpis | null;
  /**
   * Cost of the whole session by the part of Claude Code that made the calls, costliest first. Null
   * in the same cases as `kpis`.
   */
  querySources: OtelQuerySourceRow[] | null;
  /** The account under which the session ran, null when Claude Code reported none. */
  plan?: OtelSessionPlan | null;
}

// ---------------------------------------------------------------------------
// Team route (DD-29)
// ---------------------------------------------------------------------------

/** Totals over the period, with the filters applied. */
export interface OtelTeamKpis extends OtelRepoKpis {
  /** The same number as `perUserCostUsdMicros`. */
  perActivePersonCostUsdMicros: string | null;
  /** Repositories of the team with calls in the period. */
  repositories: number;
  /** Repositories with a session that sent data in the last 10 minutes. */
  repositoriesLive: number;
}

/** The calls of one person in the period. */
export interface OtelTeamPersonRow {
  /** Id of the user, for the filter `userId`. */
  userId: number;
  /** Email address of the user. */
  email: string;
  /** Sessions with calls in the period; sub-agents are not counted separately. */
  sessions: number;
  /** Reported cost in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /**
   * Part of that cost that went to utility calls, in millionths of a US dollar, as a decimal
   * string.
   */
  hiddenCostUsdMicros: string;
  /** Input tokens as a decimal string, without those read from or written to the cache. */
  inputTokens: string;
  /** Tokens read from the prompt cache, as a decimal string. */
  cacheReadTokens: string;
  /** Tokens written to the prompt cache, as a decimal string. */
  cacheWriteTokens: string;
  /** Models the person used. */
  models: string[];
  /** In how many repositories of the team the person had calls in the period. */
  repositories: number;
  /** True when one of the person's sessions sent data in the last 10 minutes. */
  live: boolean;
  /**
   * Cost in US dollars over the period: one number for each time bucket that occurs in the chart,
   * oldest first, 0 when the person had no calls in it.
   */
  trend: number[];
}

/** The calls in one repository of the team in the period. */
export interface OtelTeamRepositoryRow {
  /** Id of the repository, for the filter `repoId`. */
  repoId: number;
  /** Git remote URL of the repository. */
  repoUrl: string;
  /** Different users with calls in the period. */
  people: number;
  /** Sessions with calls in the period. A session in two repositories counts in both. */
  sessions: number;
  /**
   * Reported cost in millionths of a US dollar, as a decimal string. That of a session in two
   * repositories counts in both.
   */
  costUsdMicros: string;
  /**
   * Part of that cost that went to utility calls, in millionths of a US dollar, as a decimal
   * string.
   */
  hiddenCostUsdMicros: string;
  /** Sessions that sent data in the last 10 minutes. */
  liveSessions: number;
}

/** OpenTelemetry facts of a team. */
export interface TeamOtelFactsResponse extends Omit<
  RepoOtelFactsResponse,
  'sessions' | 'filterOptions' | 'kpis' | 'kpisPrev'
> {
  /** Totals over the period. */
  kpis: OtelTeamKpis;
  /**
   * The same totals for the period of the same length right before this one. Null when it has no
   * data.
   */
  kpisPrev: OtelTeamKpis | null;
  /** Values that the filters can take, whatever the filters of this request are. */
  filterOptions: {
    /** Models used in the period, in alphabetical order. */
    models: string[];
    /** Versions of Claude Code used in the period, the newest first. */
    ccVersions: string[];
    /** Users with calls in the period, by email address. */
    people: {
      /** Value for the filter `userId`. */
      userId: number;
      /** Email address of the user. */
      email: string;
    }[];
    /** All repositories of the team, also those without calls. */
    repositories: {
      /** Value for the filter `repoId`. */
      repoId: number;
      /** Git remote URL of the repository. */
      repoUrl: string;
    }[];
  };
  /** Users with calls in the period, costliest first. */
  people: OtelTeamPersonRow[];
  /** Repositories with calls in the period, costliest first. */
  repositories: OtelTeamRepositoryRow[];
}
