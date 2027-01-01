/**
 * One session tag (2026-11-24 otel-session-tags): a `key=value` pair on the root session, read
 * from the OTEL resource attributes (`otel`) or migrated from the old hook-config context
 * (`config`). Mirrors the server's `SessionTag` (`server/src/logs/session-tags.reader.ts`).
 * Deduped server-side: a pair with both sources is reported once, as `otel`.
 */
export interface SessionTag {
  key: string;
  value: string;
  source: 'otel' | 'config';
}

/**
 * FR-10 junk-tag verdict of one session, derived at read time by the server: keys with more than
 * 10 distinct values in the session, and whether the session hit the 500-pair cap.
 */
export interface SessionTagNoise {
  noisyKeys: { key: string; values: number }[];
  atLimit: boolean;
}

/** One value bucket of a tag key, as `GET :repoId/session-tags/values` returns it. */
export interface SessionTagValueBucket {
  value: string;
  sessionCount: number;
}

/** Response of `GET :repoId/session-tags/values` (FR-8 tag discovery). */
export interface SessionTagValues {
  tags: Record<string, SessionTagValueBucket[]>;
  /** Keys noisy on at least one session in scope (FR-10). */
  noisyKeys: string[];
}

export interface FileCategory {
  name: string;
  patterns: string[];
}

export interface RepoConfig {
  fileCategories: FileCategory[];
  /**
   * Per-turn cache-creation token count at or above which a turn is attributed
   * to a cause (compaction / file re-read). Optional: absent means
   * `DEFAULT_HIGH_CACHE_CREATION_THRESHOLD` (`viewer/lib/cache-ratio-ui.ts`). Team- and
   * user-scoped configs may each carry their own value; resolution is
   * user row -> team row -> default, mirrored in `effectiveConfig`.
   */
  highCacheCreationThreshold?: number;
  /**
   * Turn-End Cost Advisor: an LLM-based per-turn nudge that fires once a
   * session's cumulative cost (root + descendants) crosses `minSessionCostUsd`. Absent
   * `minSessionCostUsd` (while `enabled: true`) means "use the server's built-in default"
   * (`0.1`, mirrored in `turn-end-cost-advisor.service.ts`) — the same dual-scope
   * (user -> team -> default) resolution as `highCacheCreationThreshold` above.
   */
  turnEndCostAdvisor?: { enabled: boolean; minSessionCostUsd?: number };
  /**
   * AI Session Attribution: team-only, never present on a
   * user-scoped `RepoConfig`. `attributes` uses the same `SessionAttributionAttributeDef` shape
   * declared below (identical to the API's `AttributeDef`). Absent means "no team override
   * saved yet" — the settings tab and the resolved gate both treat it as
   * `{ enabled: false, attributes: [] }` (nothing is evaluated until the team saves its own).
   */
  sessionAttribution?: {
    enabled: boolean;
    attributes: SessionAttributionAttributeDef[];
  };
}

export interface RepositoryDetail {
  id: number;
  repoUrl: string;
  repoConfig: RepoConfig;
}

/**
 * One AI Session Attribution attribute definition, as resolved server-side
 * (team-only) and returned by both the combined `post-turn-analysis`
 * config GET (hook-facing) and the browser-facing endpoints below. `prompt` is carried
 * through even though the client never displays it directly — it is the one field the
 * settings-tab editor round-trips back on save.
 */
export interface SessionAttributionAttributeDef {
  key: string;
  label: string;
  type: 'string' | 'string[]' | 'boolean' | 'number';
  prompt: string;
}

/** Keyed by attribute `key`; `null` means "not determined" for that attribute. */
export type SessionAttributionValues = Record<
  string,
  string | string[] | boolean | number | null
>;

/** The outcome of one evaluation attempt — mirrors `session_attribution_runs.outcome`. */
export type SessionAttributionRunOutcome =
  | 'applied'
  | 'ignored_stale'
  | 'failed';

export interface SessionAttributionLastRun {
  outcome: SessionAttributionRunOutcome;
  finishedAt: string;
  failureReason: string | null;
}

/**
 * One concrete value bucket for an attribute, as returned by
 * `GET :repoId/session-attribution/values` (keyed by attribute `key` in the response record).
 * Feeds `AttributeFilterPopover.tsx`'s clickable value list; `null` ("not determined") is never
 * a bucket here — the popover offers it as its own `isnull` toggle instead.
 */
export interface SessionAttributionValueBucket {
  value: string | boolean | number;
  sessionCount: number;
}

/**
 * Per-session cost parts, mirroring the server's `CostBreakdown`
 * (`server/src/logs/otel-cost.sql.ts`). All amounts are USD.
 * - `mainCost` is the root session's own token×price cost; `null` when its main model is unpriced.
 * - `subagentCost` is the summed cost of every descendant sub-agent session (0 when none).
 * - `utilityCost` is the cost of telemetry API calls absent from every transcript in the tree
 *   (prompt suggestions, titles, …); 0 without telemetry.
 * - `calculatedCost` = main + sub-agents + utility; `null` as soon as the main thread, a
 *   sub-agent or a utility call is unpriced (it is the session's shown cost, `totalCost`).
 * - `telemetryCost` is the OTEL-reported cost; `null` without telemetry. A cross-check only.
 * - `mismatch` is true when both totals are present and differ by at least $0.50 and 1%.
 * - `utilityPricingMissing` / `subagentPricingMissing` are true when some utility call's /
 *   sub-agent's model has no price row.
 * - `unpricedModels` lists the model ids with no price in Log Hub (sorted). The last two
 *   fields are absent from older servers.
 */
export interface CostBreakdown {
  mainCost: number | null;
  subagentCost: number;
  utilityCost: number;
  calculatedCost: number | null;
  telemetryCost: number | null;
  mismatch: boolean;
  utilityPricingMissing: boolean;
  subagentPricingMissing?: boolean;
  unpricedModels?: string[];
  /**
   * The root session has no OTEL API-call rows and its OTEL state is not `ok`, so the shown cost
   * leaves out Claude Code utility calls (2026-10-30 otel-shared-receiver, DD-30). Absent from
   * older servers.
   */
  costExcludesUtilityCalls?: boolean;
  /**
   * At least one sub-agent's cost in `subagentCost` comes from OTEL (`otel_calls` of the root,
   * matched by agent id) rather than its transcript, because its Claude Code version predates
   * the sub-agent transcript cost fix and OTEL reports more (FR-6). Absent from older servers.
   */
  subagentCostFromOtel?: boolean;
}

export interface RepositorySession {
  sessionId: string;
  /**
   * `null` only ever means "masked": in a restricted team a `manager` sees
   * every member's sessions but never their prompt text.
   * Every listed session passed the server's `first_prompt IS NOT NULL`
   * root-session discriminator, so in a personal view this is never null.
   */
  firstPrompt: string | null;
  startTime: string;
  endTime: string;
  /** When Log Hub last stored the session's hook log. Absent from an older server. */
  updatedAt?: string;
  gitBranch?: string;
  userEmail?: string;
  totalCost?: number | null;
  /** Token×price cost of the whole tree (main thread + sub-agents + utility calls), or null
   * when any part is unpriced. Equals `costBreakdown.calculatedCost` and `totalCost`. */
  computedCost?: number | null;
  /**
   * The parts of this session's calculated cost, next to its telemetry cost (D2.2). Always
   * sent by the server for a listed session — see {@link CostBreakdown}.
   */
  costBreakdown: CostBreakdown;
  /** True when this session has both an OTEL cost and a computed cost and they differ
   * by 33%+ relative — see `otelComputedDiscrepancy` (server/src/logs/otel-cost.sql.ts). */
  hasCostDiscrepancy?: boolean;
  /**
   * `'unknown-model'` when some model of the session tree (main thread, sub-agent or
   * utility call) has no `model_pricing` row — which is *why* `totalCost` is null — and
   * `null` whenever the cost is trustworthy, including a session with no stats extracted
   * yet. Drives the `$???` marker, so a missing rate is never rendered as `$0.00` or a dash.
   */
  costUnavailableReason?: 'unknown-model' | null;
  isFavorite?: boolean;
  userId?: number;
  isHookService?: boolean;
  hasWorkflow?: boolean;
  /** True when this session's latest submitted Turn-End Cost Advisor run
   * has a non-empty `harnessAdvice` array. Drives the session-list "advice available" bulb. */
  hasAdvisorAdvice?: boolean;
  /**
   * `null` when the session has no attribution row at all; the server has
   * already stripped any orphaned entry before this ever reaches the
   * client, so every key present here is safe to render against the repo's current
   * definitions. A session with no attribution row renders no chips at all (Visual/UX
   * notes) — never an empty-chip placeholder.
   */
  attribution?: {
    values: SessionAttributionValues;
    promptWatermark: number;
    updatedAt: string;
  } | null;
  /**
   * The most recent evaluation attempt's outcome for this session,
   * independent of whether it actually changed `attribution` (a `failed` or `ignored_stale`
   * run leaves `attribution` exactly as it was).
   */
  lastRun?: SessionAttributionLastRun | null;
  /**
   * Highest Claude Code version recorded for the session — the transcript value, falling
   * back to the OTEL `service.version`. `null` when unknown. Optional so object literals
   * built client-side (exports, test fixtures) need not set it.
   */
  claudeVersion?: string | null;
  /**
   * The root session's tags (2026-11-24 otel-session-tags); a sub-agent row carries its root's
   * tags. `[]` when untagged; absent from an older server.
   */
  tags?: SessionTag[];
  /**
   * The session tree's transcript calls by (model, effort level) (2026-12-11
   * effort-level-per-call); `[]` when nothing is stored (ingested before the upgrade); absent
   * from an older server. `null` model / effort = unknown model / not reported.
   */
  effortMix?: SessionEffortMixEntry[];
  /** The level with the most output tokens over `effortMix`; `null` = not reported / none. */
  dominantEffort?: string | null;
}

/** One `effortMix` entry of a session list row. */
export interface SessionEffortMixEntry {
  model: string | null;
  effort: string | null;
  outputTokens: number;
  calls: number;
}

// `GET /api/v1/repositories/:repoId/sessions/:sessionId/effort` (2026-12-11
// effort-level-per-call): mirrors `server/src/logs/session-effort.service.ts`.

/** Calls, tokens and cost of one part (lead / sub-agents / total) of a level. */
export interface SessionEffortPart {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** USD; null when the session's total cost is null (some part unpriced). */
  cost: number | null;
}

/** One effort level of the session tree; `effort: null` = not reported. */
export interface SessionEffortLevel {
  effort: string | null;
  lead: SessionEffortPart;
  subagents: SessionEffortPart;
  /** lead + subagents + utility calls + the old-sub-agent OTEL excess. */
  total: SessionEffortPart;
}

/** One (model, level) row of the session tree. */
export interface SessionEffortModelRow {
  model: string | null;
  effort: string | null;
  calls: number;
  outputTokens: number;
  cost: number | null;
}

/** One stream above its model's default. */
export interface SessionEffortStream {
  kind: 'lead' | 'subagent';
  model: string | null;
  effort: string;
  defaultEffort: string | null;
}

/** The above-default hint: measured numbers of the calls above their model's default. */
export interface SessionEffortAboveDefault {
  outputTokens: number;
  cost: number | null;
  outputShare: number;
  costShare: number | null;
  /** Distinct levels above default, low → max. */
  levels: string[];
  streams: SessionEffortStream[];
}

export interface SessionEffortResponse {
  total: { cost: number | null; calls: number; outputTokens: number };
  dominantEffort: string | null;
  levels: SessionEffortLevel[];
  models: SessionEffortModelRow[];
  aboveDefault: SessionEffortAboveDefault | null;
}

export interface RepositorySummary {
  sessionCount: number;
  userCount: number;
}

export interface TimelineSession {
  sessionId: string;
  startTime: string;
  endTime: string;
  firstPrompt: string | null;
  gitBranch: string | null;
  userEmail: string | null;
  group: string | null;
  workTimeMs: number;
  totalCost: number | null;
  fileStatsByCategory: Record<string, { files: number; bytes: number }>;
  /**
   * **Tree-scoped**: `Edit`/`Write`/`MultiEdit` calls of this session **and every
   * recursive descendant sub-agent session**. This is a count of calls, not of distinct files.
   */
  filesEditedWritten: number;
  /**
   * **Tree-scoped**: lines added by the recorded diffs of the file tools and of shell commands,
   * in this session **and every recursive descendant sub-agent session**.
   */
  linesAdded: number;
  /** Lines removed, same scope and source as {@link TimelineSession.linesAdded}. */
  linesRemoved: number;
  /**
   * Root-only counterpart of {@link TimelineSession.filesEditedWritten} — the root
   * transcript's own `Edit`/`Write`/`MultiEdit` calls, excluding every descendant sub-agent.
   * Optional so a client build served against an older server degrades to "unknown"
   * rather than to a wrong `0`.
   */
  filesEditedWrittenOwn?: number;
  imageCount: number;
  imageTotalBytes: number;
  mcpCallsTotal: number;
  mcpCallsByServer: Record<string, number>;
  logLineCount: number;
  /** Cache-read tokens of the root session only. Always present, `0` when unknown. */
  cacheReadTokens: number;
  /** Cache-creation tokens of the root session only. Always present, `0` when unknown. */
  cacheWriteTokens: number;
  /** Cache-read tokens summed over all recursive descendant sessions (depth > 0). */
  descendantCacheReadTokens: number;
  /** Cache-creation tokens summed over all recursive descendant sessions (depth > 0). */
  descendantCacheWriteTokens: number;
  /**
   * Billed web-search requests of the root session. Priced **per request**, so it
   * is never divided by a million and never summed into a token total.
   */
  webSearchRequests: number;
  /** Fast-mode **subset** of the root session's input tokens, not extra tokens. */
  inputTokensFast: number;
  /** Fast-mode **subset** of the root session's output tokens, not extra tokens. */
  outputTokensFast: number;
  /**
   * `'unknown-model'` when some model of the session tree has no `model_pricing` row,
   * explaining a null `totalCost`; `null` when the cost is trustworthy.
   */
  costUnavailableReason?: 'unknown-model' | null;
  /** The model ids with no price in Log Hub (sorted); absent from older servers. */
  unpricedModels?: string[];
  isFavorite?: boolean;
}

export interface WorkTimeBucket {
  day: string;
  group: string | null;
  workTimeMinutes: number;
}

export interface BranchSummary {
  branch: string | null;
  sessionCount: number;
  latestEndTime: string;
  /**
   * Wall-clock work time of the branch's root sessions. Already the correct tree value and
   * deliberately left root-only: sub-agents run inside their
   * root's span, so summing descendants here would double-count time.
   */
  totalWorkTimeMs: number;
  /**
   * **Tree-scoped**: lines added by the recorded diffs across the branch's sessions **and every
   * recursive descendant sub-agent session** of each.
   */
  totalLinesAdded: number;
  /** Lines removed, same scope and source as {@link BranchSummary.totalLinesAdded}. */
  totalLinesRemoved: number;
  totalCost: number | null;
}

export interface ExecutiveSummaryWeekBucket {
  weekStart: string;
  sessionCount: number;
  totalCost: number;
}

export interface ExecutiveSummaryModelMixEntry {
  model: string;
  sessionCount: number;
  share: number;
  cost: number;
  costShare: number;
  /**
   * Only under `split=effort` (2026-12-11 effort-level-per-call): the level of this
   * (model, level) row; null = not reported. Session counts then fan out.
   */
  effort?: string | null;
}

export interface ExecutiveSummaryTopSession {
  /** The level with the most output tokens over the tree; null = not reported. Newer servers. */
  dominantEffort?: string | null;
  startTime: string;
  userEmail: string;
  branch: string | null;
  workTimeMs: number;
  cost: number;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /**
   * `'unknown-model'` when this row's model has no `model_pricing` row, so the
   * report and its PDF can badge the row instead of showing a `cost` that silently omits
   * this session's spend; `null` when the figure is trustworthy.
   *
   * Independent of the report-level `excludedSessionCount` / `excludedModels`, which stay
   * the aggregate disclosure over the same signal.
   */
  costUnavailableReason?: 'unknown-model' | null;
  /** The model ids of this session's tree with no price in Log Hub; absent from older servers. */
  unpricedModels?: string[];
}

export interface ExecutiveSummaryEngineerEntry {
  userEmail: string;
  sessionCount: number;
  share: number;
  totalCost: number;
  avgCostPerSession: number;
  avgSessionLengthMs: number;
  costPerLine: number;
  linesPerHour: number;
  subAgentsPerSession: number;
}

// Previous-period window is [startDate - windowLengthMs,
// startDate - 1ms], i.e. the immediately preceding window of equal length.
// `null` on the report exactly when that window has 0 sessions (suppresses
// every KPI tile delta pill at once).
export interface ExecutiveSummaryPreviousPeriod {
  totalCost: number;
  totalSessions: number;
  activeUsers: number;
  avgCostPerSession: number;
}

// Sits alongside (not inside) totalCost — its own KPI
// tile, scoped by joining `turn_end_advisor_runs.session_id` directly to sessions/logs for
// the same branch/user/date filters the rest of the report uses, no marker scan.
export interface ExecutiveSummaryAdvisorSpend {
  evaluationCount: number;
  distinctInvokingSessions: number;
  costUsd: number;
}

// Sibling KPI tile to `advisorSpend`, never merged
// into one figure — scoped via the `hook_service` marker's `invoking_session_id`.
export interface ExecutiveSummaryAttributionSpend {
  evaluationCount: number;
  distinctInvokingSessions: number;
  costUsd: number;
}

export interface ExecutiveSummaryReportData {
  totalCost: number;
  totalSessions: number;
  activeUsers: number;
  teamSize: number | null;
  avgCostPerSession: number;
  totalLinesAdded: number;
  totalLinesRemoved: number;
  avgCostPerLine: number;
  avgLinesPerHour: number;
  avgSessionLengthMs: number;
  excludedSessionCount: number;
  excludedModels: string[];
  previousPeriod: ExecutiveSummaryPreviousPeriod | null;
  weeklyBuckets: ExecutiveSummaryWeekBucket[];
  modelMix: ExecutiveSummaryModelMixEntry[];
  /** `split=effort` only: the per-level `modelMix` session counts fan out. */
  sessionCountNonAdditive?: true;
  topSessions: ExecutiveSummaryTopSession[];
  engineerBreakdown: ExecutiveSummaryEngineerEntry[];
  advisorSpend: ExecutiveSummaryAdvisorSpend;
  attributionSpend: ExecutiveSummaryAttributionSpend;
}

// ---------------------------------------------------------------------------
// Cache Read Ratio report — GET :repoId/reports/cache-read-ratio.
// Mirrors `server/src/logs/reports/cache-read-ratio.service.ts`; every
// aggregate is reported for both scopes (root only / root + all recursive
// descendants).
// ---------------------------------------------------------------------------

export interface CacheRatioTokens {
  sessionCount: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  /** Ratio-of-sums; `null` when read + write === 0. */
  ratio: number | null;
}

export interface CacheRatioScopeTotals extends CacheRatioTokens {
  /** `null` when no session in scope had a `model_pricing` match. */
  cacheReadCost: number | null;
  cacheWriteCost: number | null;
  undefinedRatioSessionCount: number;
}

export interface CacheRatioCauseEntry {
  turns: number;
  creationTokens: number;
  share: number;
}

export interface CacheRatioBucket {
  /** UTC `YYYY-MM-DD` day key. */
  bucket: string;
  root: CacheRatioTokens;
  withDescendants: CacheRatioTokens;
}

export interface CacheRatioGroup {
  group: string;
  root: CacheRatioScopeTotals;
  withDescendants: CacheRatioScopeTotals;
}

/** Where the effective per-turn threshold came from. */
export type CacheThresholdSource = 'user' | 'team' | 'default';

export interface CacheRatioCauses {
  /** Always root-only — deliberately unlike the dual-scope ratio above. */
  scope: 'root';
  thresholdTokens: number;
  thresholdSource: CacheThresholdSource;
  /** Sessions whose stored cause row was computed with a different threshold. */
  staleSessionCount: number;
  /** Sessions with no `session_cause_stats` row for the resolved config scope. */
  sessionsWithoutCauseData: number;
  totalCreationTokens: number;
  compaction: CacheRatioCauseEntry;
  fileReread: CacheRatioCauseEntry;
  unattributed: CacheRatioCauseEntry;
}

export interface CacheReadRatioReportData {
  root: CacheRatioScopeTotals;
  withDescendants: CacheRatioScopeTotals;
  buckets: CacheRatioBucket[];
  /** Present only when `groupBy !== 'none'`. */
  groups?: CacheRatioGroup[];
  causes: CacheRatioCauses;
}

// ---------------------------------------------------------------------------
// Attribution Breakdown report —
// GET :repoId/reports/attribution-breakdown. Mirrors
// `server/src/logs/reports/attribution-breakdown.service.ts`.
// ---------------------------------------------------------------------------

export interface AttributionBreakdownRow {
  /** The stringified attribute value, or one of the fixed labels `'Other'` /
   * `'Not determined'` / `'Unattributed'`. */
  value: string;
  sessionCount: number;
  /** Against the report's total in-scope session count, never this attribute's own total —
   * a `string[]` section's rows can legitimately sum above 1 when `fanOut` is `true`. */
  share: number;
  costUsd: number;
}

export interface AttributionBreakdownSection {
  key: string;
  label: string;
  type: SessionAttributionAttributeDef['type'];
  /** `true` only for `string[]` — one session can land in several rows. */
  fanOut: boolean;
  rows: AttributionBreakdownRow[];
}

export interface AttributionBreakdownReportData {
  totalSessionCount: number;
  totalCostUsd: number;
  /** Sessions in scope carrying at least one orphaned attribute value —
   * a report-level disclosure count, independent of the per-section "Not determined" rows. */
  orphanedSessionCount: number;
  sections: AttributionBreakdownSection[];
}

// ---------------------------------------------------------------------------
// Attribution Usage report —
// GET :repoId/reports/attribution-usage. Mirrors
// `server/src/logs/reports/attribution-usage.service.ts`. `supportsAttributeFilter: false`
// — population is evaluation runs, not sessions.
// ---------------------------------------------------------------------------

export interface AttributionUsageOutcomeRow {
  outcome: SessionAttributionRunOutcome;
  count: number;
  costUsd: number;
}

export interface AttributionUsageDayPoint {
  /** UTC `YYYY-MM-DD`. */
  date: string;
  count: number;
}

export interface AttributionUsageTopSession {
  /** `sessions.session_id` — the invoking session's own transcript id. */
  sessionId: string;
  evaluationCount: number;
  costUsd: number;
}

export interface AttributionUsageReportData {
  /** Every run row in scope, i.e. every evaluation ATTEMPT — including `failed` ones.
   * `evaluationCount >= distinctSessionCount` is expected and normal: a session is
   * re-evaluated at each new prompt watermark. */
  evaluationCount: number;
  /** Distinct invoking sessions among those runs — always `<= evaluationCount`. */
  distinctSessionCount: number;
  totalCostUsd: number;
  /** `totalCostUsd / evaluationCount`, `0` when there are no runs in scope. */
  avgCostUsd: number;
  /** Always all 3 fixed outcomes, `count: 0` for one with no runs in scope. */
  outcomeBreakdown: AttributionUsageOutcomeRow[];
  /** Ascending by date; only days with at least one run appear (no gap-filling). */
  byDay: AttributionUsageDayPoint[];
  /** Top 10 sessions by evaluation count, ties broken by cost desc. */
  topReevaluatedSessions: AttributionUsageTopSession[];
}

// --- Usage analytics ----------------------------------------------------------------
//
// Mirrors `server/src/logs/analytics/usage-analytics.types.ts`. The four `analytics/*` routes
// and the four `reports/*` routes return these same shapes from the same services, so a
// report and its analytics view can never disagree.

/** Which source produced a tool call's duration. Displayed, never inferred. */
export type DurationSource =
  | 'backgroundTask'
  | 'toolUseResult'
  | 'taskTotal'
  | 'timestampDelta';

export interface ToolAnalyticsRow {
  tool: string;
  /** `'postgres'` for an `mcp__` tool, else `null`. */
  mcpServer: string | null;
  calls: number;
  successes: number;
  failures: number;
  /** No `tool_result`, or rejected / permission-denied / interrupted. */
  unresolved: number;
  /** `failures / (successes + failures)`; `null` when nothing resolved. */
  failureRate: number | null;
  durationCoveredCalls: number;
  durationP50Ms: number | null;
  durationMaxMs: number | null;
  durationMeanMs: number | null;
  /** `true` at repository scope (histogram-interpolated), `false` at session scope. */
  durationApproximate: boolean;
  durationBySource: Record<DurationSource, number>;
  /** Calls that ran in a wall-clock-overlapping batch. No summed tool time exists. */
  parallelBatchCalls: number;
  /** Calls per bucket of `activityBuckets`. Absent from older servers and from the report route. */
  activity?: number[];
}

export interface McpServerRow {
  server: string;
  calls: number;
  failures: number;
  unresolved: number;
  /** Calls per bucket of `activityBuckets`. Absent from older servers and from the report route. */
  activity?: number[];
}

export interface FileCategoryRow {
  category: string;
  /** `Read` calls over the session tree; a file read twice counts twice. */
  reads: number;
  /** Characters of the text the reads returned. */
  chars: number;
  /** Reads per bucket of `activityBuckets`. Absent from the report route. */
  activity?: number[];
}

/** The time axis shared by every `activity` array of one response. */
export interface ActivityBuckets {
  /** ISO 8601 start of the first bucket. */
  start: string;
  bucketMs: number;
  count: number;
}

export interface ToolAnalyticsResponse {
  tools: ToolAnalyticsRow[];
  /** Descendant depth 0 — the root session's own calls. */
  mainAgent: ToolAnalyticsRow[];
  /** Descendant depth > 0 — sub-agent calls. */
  subAgent: ToolAnalyticsRow[];
  mcpServers: McpServerRow[];
  totalCalls: number;
  parallelBatchCalls: number;
  /** Ranked by reads. Absent from older servers. */
  fileCategories?: FileCategoryRow[];
  /** Absent from older servers and from the report route. */
  activityBuckets?: ActivityBuckets;
}

export interface TokenTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  /** Reported separately from `cacheWrite1h` and never summed with it. */
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface TokenAnalyticsResponse {
  totals: TokenTotals;
  /** Includes the `'unknown'` bucket for messages with no `service_tier`. */
  byServiceTier: ({ tier: string } & TokenTotals)[];
  buckets: ({ bucket: string } & TokenTotals)[];
}

/** File changes made by shell commands, next to those of the file tools. */
export interface ShellChangeCounts {
  /** `Bash` / `PowerShell` calls. */
  shellCalls: number;
  /** Those of them with recorded file changes. */
  shellChangeCalls: number;
  /** The part of the added / removed lines that shell commands made. */
  shellLinesAdded: number;
  shellLinesRemoved: number;
  /** Files changed by shell commands whose lines are unknown. */
  shellFilesWithoutLines: number;
}

export interface ProductivityTotals extends ShellChangeCounts {
  /** By the recorded diffs of the file tools and of shell commands. */
  linesAdded: number;
  linesRemoved: number;
  commits: number;
  pullRequests: number;
  /** Diff coverage of the file tools only ("N of M Edit/Write calls"). */
  diffCoveredCalls: number;
  diffTotalCalls: number;
}

export interface ProductivityBucket {
  bucket: string;
  linesAdded: number;
  linesRemoved: number;
  commits: number;
  pullRequests: number;
}

export interface ProductivityAnalyticsResponse {
  totals: ProductivityTotals;
  buckets: ProductivityBucket[];
}

export interface ActiveSessionRow {
  sessionId: string;
  firstPrompt: string | null;
  userEmail: string;
  gitBranch: string | null;
  lastActivity: string;
  workTimeMs: number;
  turns: number;
  totalTokens: number;
  /**
   * The tree's complete computed cost (root + sub-agents + utility calls), the sessions list's
   * figure; `null` when it cannot be computed — see `costUnavailableReason`.
   */
  totalCost: number | null;
  /** Model ids of the tree with no price in Log Hub. Absent from older servers. */
  unpricedModels?: string[];
  /** `'unknown-model'` when `totalCost` is null because a model has no price. */
  costUnavailableReason?: 'unknown-model' | null;
  toolCalls: number;
  linesAdded: number;
  linesRemoved: number;
  topTool: string | null;
}

export interface ActiveSessionsResponse {
  /** Last activity descending. */
  sessions: ActiveSessionRow[];
  limit: number;
  truncated: boolean;
}

// --- Change surface ------------------------------------------------------------------
//
// Mirrors `server/src/logs/change-surface/change-surface.types.ts` exactly — the four routes
// return these shapes verbatim. `computed: false` is the "never recomputed / repo root
// unknown" state and every surface must render it as *no data*, never as `0`;
// likewise a `null` metric is `n/a`, never a `0` bar.

/**
 * Fixed, cross-repository file taxonomy — deliberately not the per-repo
 * `RepoConfig.fileCategories`, so this axis is comparable between repositories.
 */
export type FileKind = 'source' | 'test' | 'config' | 'docs' | 'other';

/** Concentration bands: `focused >= 60`, `mixed 40-59`, `scattered < 40`. */
export type ChangeBand = 'focused' | 'mixed' | 'scattered';

/** How a path came to be touched; `deleted` is not emitted yet (forward compatibility). */
export type ChangeKind = 'added' | 'modified' | 'deleted';

/** The granularities `analytics/change-surface` may be bucketed at. */
export type ChangeSurfaceTimelineBucket = 'hour' | 'day' | 'week';

/** One row of the display-only raw-extension axis. */
export interface ChangeSurfaceExtensionRow {
  /** Lowercased, no dot; `''` for a file with no extension. */
  extension: string;
  files: number;
  linesAdded: number;
  linesRemoved: number;
}

/** One row of the fixed file-kind axis. */
export interface ChangeSurfaceFileKindRow {
  kind: FileKind;
  files: number;
  /** `files / changedFiles`, in `[0, 1]`. */
  share: number;
  linesAdded: number;
  linesRemoved: number;
}

/** One row of the touched-folder distribution. */
export interface ChangeSurfaceFolderRow {
  /** Display folder path; `'.'` for the repo root. */
  folder: string;
  files: number;
  linesAdded: number;
  linesRemoved: number;
}

/**
 * Everything one scope's change surface renders from — a session tree, a report period, a
 * chart bucket or a group inside one. Never a sum across scopes: the server recomputes the
 * union for every level, because two sessions that touched the same file hold one file
 * between them, not two.
 */
export interface ChangeSurfaceAggregate {
  /** `false` -> render "no data" everywhere; never substitute `0`. */
  computed: boolean;
  /** `false` when no repo root was ever learned, so nothing could be normalised. */
  repoRootKnown: boolean;
  /** Distinct in-repo changed paths. */
  changedFiles: number;
  foldersTouched: number;
  /** Display names of the distinct top-level modules, sorted. */
  topLevelModules: string[];
  /** 0-100; `null` when `changedFiles === 0`. */
  concentration: number | null;
  band: ChangeBand | null;
  filesPerFolder: number | null;
  /** `max(n_i) / F`, in `[0, 1]`. */
  largestFolderShare: number | null;
  /** Raw normalised entropy `H / ln(K)`, in `[0, 1]`; `0` when one folder was touched. */
  folderEntropyNorm: number | null;
  /** Mean *raw* hop distance between touched folders. */
  meanPathDistanceHops: number | null;
  singleFileFolders: number;
  commonAncestorDepth: number | null;
  /** In-repo only; the out-of-repo rows are reported separately below. */
  linesAdded: number;
  linesRemoved: number;
  /** In-repo files with at least one diff-covered edit call. */
  diffCoveredFiles: number;
  outsideRepoFiles: number;
  outsideRepoLinesAdded: number;
  outsideRepoLinesRemoved: number;
  byExtension: ChangeSurfaceExtensionRow[];
  byFileKind: ChangeSurfaceFileKindRow[];
  byChangeKind: { added: number; modified: number; deleted: number };
  folderDistribution: ChangeSurfaceFolderRow[];
}

/**
 * One path in the tab's file listing. `relPath === null` means the row could not be
 * normalised (outside the repo, or recorded before any repo root was known) — the tree groups
 * those under an explicit "Outside repo / unnormalised" node rather than dropping them.
 */
export interface ChangeSurfaceFileRow {
  rawPath: string;
  relPath: string | null;
  /** `'.'` for a file sitting directly at the repo root. */
  folder: string | null;
  fileKind: FileKind | null;
  extension: string | null;
  changeKind: ChangeKind;
  editCalls: number;
  diffCoveredCalls: number;
  linesAdded: number;
  linesRemoved: number;
  outsideRepo: boolean;
}

/**
 * `GET :repoId/sessions/:sessionId/change-surface/files`. `truncated` means the tree is
 * showing the first `files.length` of `total` paths and must say so.
 */
export interface ChangeSurfaceFilesResponse {
  files: ChangeSurfaceFileRow[];
  total: number;
  truncated: boolean;
}

/** One point of the analytics timeline / the report's weekly series. */
export interface ChangeSurfaceBucket {
  /** ISO timestamp of the bucket's boundary. */
  bucketStart: string;
  sessions: number;
  /** Drives the bar -> `SessionModal` click-through. */
  sessionIds: string[];
  concentration: number | null;
  changedFiles: number;
  foldersTouched: number;
  topLevelModules: number;
  linesAdded: number;
  linesRemoved: number;
}

/** `GET :repoId/analytics/change-surface`. */
export interface ChangeSurfaceTimeline {
  bucket: ChangeSurfaceTimelineBucket;
  buckets: ChangeSurfaceBucket[];
  groups:
    | { key: string; label: string; buckets: ChangeSurfaceBucket[] }[]
    | null;
}

/** Exact (lower) medians over the sessions that actually changed something. */
export interface ChangeSurfaceMedians {
  changedFiles: number;
  foldersTouched: number;
  concentration: number | null;
  filesPerFolder: number;
  topLevelModules: number;
  folderEntropyNorm: number;
  singleFileFolderShare: number;
}

/** The `repo_code_inventory` snapshot the report's `%` indicators divide by. */
export interface ChangeSurfaceInventory {
  capturedAt: string;
  branch: string | null;
  trackedFiles: number;
  trackedLines: number;
  trackedBinaryFiles: number;
}

/** `GET :repoId/reports/change-surface`. */
export interface ChangeSurfaceReportData {
  repo: ChangeSurfaceAggregate;
  sessionsWithChanges: number;
  noChangeSessions: number;
  perSessionMedian: ChangeSurfaceMedians | null;
  inventory: ChangeSurfaceInventory | null;
  /** `null` -> render "n/a - denominator unavailable", never `0%`. */
  shareOfTrackedFiles: number | null;
  shareOfTrackedLines: number | null;
  groups:
    | {
        key: string;
        label: string;
        sessions: number;
        aggregate: ChangeSurfaceAggregate;
        shareOfTrackedFiles: number | null;
      }[]
    | null;
  buckets: {
    bucketStart: string;
    sessions: number;
    concentration: number | null;
  }[];
  /** `true` -> the period hit the row cap; say "narrow the date range", never present a
   * partial union as a whole one. */
  truncated: boolean;
}

// ── OKF tab: summary line and four views (2026-11-21 okf-tab-minimal) ──────────────────
//
// Mirrors the tab types of `server/src/logs/okf/okf-usage.types.ts`: one `OkfUsageResponse` for
// both `GET /api/v1/repositories/:repoId/reports/okf-usage` and
// `GET /api/v1/repositories/:repoId/sessions/:sessionId/okf-usage`. Tokens are bytes / 4 (done
// by the server, not rounded); costs are USD.

export type OkfUsageUnit = 'sessions' | 'agents';

export type OkfFormatProblem =
  | 'no_front_matter'
  | 'no_type'
  | 'v01_timestamp'
  | 'deprecated'
  | 'past_stale_after';

export interface OkfUsageFile {
  /**
   * Deepest bundle root above the file: a repo-relative root, or for an external KB its
   * normalised absolute root (the external key, or a nested bundle's absolute root).
   */
  bundle: string;
  /** Repo-relative path, or `ext:<absolute bundle root>/<path in bundle>` for an external KB. */
  path: string;
  inSnapshot: boolean;
  /** `index.md` / `log.md`: left out of hot files and of the format checks. */
  index: boolean;
  /** Distinct sessions (repo route) / agents (session route) with a read; 0 = never opened. */
  units: number;
  reads: number;
  /** Bytes returned / 4, not rounded. */
  tokens: number;
  /** USD; null = it has reads and none has a cost. */
  cost: number | null;
}

/** Folder-level searches on exactly one folder. */
export interface OkfUsageFolderSearch {
  units: number;
  reads: number;
  tokens: number;
  cost: number | null;
}

export interface OkfUsageFolder {
  bundle: string;
  /** Folder key ending in `/`; a bundle root is listed too. */
  path: string;
  units: number;
  /** Folder-level searches on exactly this folder. */
  search: OkfUsageFolderSearch | null;
}

export interface OkfUsageVersionRow {
  root: string;
  files: number;
  /** Declared `okf_version`; null = not declared. */
  okfVersion: string | null;
  older: boolean;
  /** Gitignored bundle (owner-only; never present in a team view). */
  ignored: boolean;
  /**
   * The bundle lives outside the session repository (an external KB; `root` is its absolute
   * root). Absent for in-repo rows.
   */
  external?: true;
}

/** Stub reason of an external KB whose files were left out by the hook. */
export type OkfExternalOmittedReason = 'max-files' | 'max-bundles';

/** One external KB root of the view (`OkfUsageResponse.externalBundles`). */
export interface OkfUsageExternalBundle {
  /** Normalised absolute root, `/` separators (also the label and the `bundle` filter value). */
  key: string;
  /** `takenAt` of the reference snapshot of this key. */
  takenAt: string;
  /** Not tracked in git per the author's machine (gitignored, or a plain non-git folder). */
  ignored: boolean;
  /** Left out by the hook: no files listed (`max-files` / `max-bundles`). */
  omitted?: OkfExternalOmittedReason;
}

export interface OkfUsageFormatFile {
  path: string;
  supersededBy?: string;
}

export interface OkfUsageFormat {
  articles: number;
  indexFiles: number;
  /** Distinct articles with at least one problem. */
  withProblems: number;
  groups: {
    problem: OkfFormatProblem;
    files: OkfUsageFormatFile[];
  }[];
}

export interface OkfUsageSnapshot {
  branch: string | null;
  /** ISO timestamp of the snapshot. */
  takenAt: string;
  /** False for a snapshot from a hook that sends no article metadata. */
  hasMeta: boolean;
}

export interface OkfUsageSummary {
  unitsRead: number;
  unitsTotal: number;
  reads: number;
  tokens: number;
  cost: number | null;
  readsWithoutCost: number;
  /** Total cost of the same sessions; null = unknown. */
  spend: number | null;
}

export interface OkfUsageResponse {
  unit: OkfUsageUnit;
  /** null = no KB snapshot: the tab is one line and every other field is empty / zero. */
  snapshot: OkfUsageSnapshot | null;
  /** Every visible in-repo bundle root, also with a `bundle` filter (external roots: never). */
  bundleRoots: string[];
  /**
   * Every visible external KB root, by `key` ascending, also with a `bundle` filter; `[]` when
   * none. Team views list only tracked, non-stub ones.
   */
  externalBundles: OkfUsageExternalBundle[];
  /** External roots the hook only counted (past its stub cap); 0 in team views. */
  externalBundlesDropped: number;
  /** The current OKF format version. */
  currentFormat: string;
  summary: OkfUsageSummary;
  /** [] when `snapshot.hasMeta` is false. */
  versions: OkfUsageVersionRow[];
  /** null when `snapshot.hasMeta` is false. */
  format: OkfUsageFormat | null;
  files: OkfUsageFile[];
  folders: OkfUsageFolder[];
  notInSnapshotUnits: number;
}

// --- OTEL tabs (2026-10-30 otel-tabs-traces) ----------------------------------------
//
// Responses of `GET /api/v1/repositories/:repoId/otel/facts` and
// `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel` (mirrors the server's
// `otel-facts.types.ts`). Micro-USD amounts travel as decimal strings.

/** Why a span, call or bucket row last changed (DD-3). */
export type OtelChangeKind = 'new' | 'update' | 'confirm' | 'fill' | 'reclass';

/** Call structure (DD-4): main thread, sub-agent thread, or a hidden (utility) call. */
export type OtelStructure = 'main' | 'subagent' | 'hidden';

/** A resolved chart interval (DD-18). */
export type OtelInterval = '5m' | '1h' | '1d';

/** `calls=` filter: `transcript` = structure main/subagent, `hidden` = structure hidden. */
export type OtelCallsFilter = 'all' | 'hidden' | 'transcript';

export type RepoOtelStackBy =
  | 'structure'
  | 'querySource'
  | 'model'
  | 'ccVersion'
  | OtelModelEffortStackBy
  | OtelAttributionStackBy;
/** Stack-bys over the 2026-11-03 attribution grain columns ('' = not reported). */
export type OtelAttributionStackBy = 'skill' | 'mcpServer' | 'effort' | 'speed';
/**
 * Model × effort level stack (2026-12-11 effort-level-per-call): series key
 * `"<model> · <effort | not reported>"`.
 */
export type OtelModelEffortStackBy = 'model_effort';
export type SessionOtelStackBy =
  | 'structure'
  | 'querySource'
  | 'model'
  | OtelModelEffortStackBy
  | OtelAttributionStackBy;

/** Why a session's OTEL data updates slowly (DD-15). */
export type OtelSlowReason = 'old-hook' | 'realtime-off';

/**
 * Why a root has no (or only partial) OTEL data (2026-10-30 otel-shared-receiver, DD-15, DD-31):
 * a reason the hook reported in its `otel-status` event, or `no-status` for a root whose hook
 * never sent one. Mirrors `server/src/logs/otel/otel-facts.types.ts`.
 */
export type OtelReasonKey =
  | 'managed-endpoint'
  | 'managed-disabled'
  | 'not-configured'
  | 'project-only'
  | 'receiver-down'
  | 'unknown'
  | 'no-status';

/** `session_stats.otel_state` of a root (DD-28). */
export type OtelStateKey = 'ok' | 'partial' | 'none' | 'unknown';

/**
 * OTEL coverage of a repository / team scope (DD-29): roots with OTEL data out of every root in
 * scope, the distinct users of the covered roots, and the other roots grouped by reason, most
 * frequent first.
 */
export interface OtelCoverage {
  otelSessions: number;
  totalSessions: number;
  otelUsers: number;
  reasons: { reason: OtelReasonKey; count: number }[];
}

/** The latest `otel-status` event of a root (DD-16, DD-28), as the session route returns it. */
export interface OtelStatusDto {
  state: OtelStateKey;
  reason: Exclude<OtelReasonKey, 'no-status'> | null;
  detail: string | null;
  received: {
    logs: number;
    metrics: number;
    spans: number;
    firstAt: string | null;
  };
  claudeVersion: string | null;
  hookVersion: string | null;
  receiverVersion: string | null;
  forward: 'ok' | 'degraded' | 'off' | null;
}

/** One rolled chart bucket of one stack key. */
export interface OtelBucket {
  /** ISO start of the rolled bucket. */
  start: string;
  /** The stack-by value (`''` for a NULL dimension). */
  key: string;
  calls: number;
  costUsdMicros: string;
  /** input + output + cache read + cache write. */
  tokens: string;
  /** Kind of the newest (max-`seq`) underlying row (DD-20). */
  changeKind: OtelChangeKind;
}

export interface OtelRepoKpis {
  totalCostUsdMicros: string;
  activeDays: number;
  perDayCostUsdMicros: string | null;
  perSessionCostUsdMicros: string | null;
  medianSessionCostUsdMicros: string | null;
  apiCalls: number;
  modelCount: number;
  hiddenCostUsdMicros: string;
  hiddenCalls: number;
  /** Hidden cost / total cost, 0..1. */
  hiddenShare: number;
  sessions: number;
  users: number;
  /** Total / users; null when `users` = 0 (DD-28). */
  perUserCostUsdMicros: string | null;
  inputTokens: string;
  outputTokens: string;
  cacheReadTokens: string;
  cacheWriteTokens: string;
}

/** One cost-flow row (DD-28; `repository` is filled by the team route only). */
export interface OtelFlowRow {
  model: string | null;
  userEmail: string | null;
  branch: string | null;
  repository: string | null;
  /** Effort level, null = not reported; only with `split=effort` (2026-12-11). */
  effort?: string | null;
  /** The folded remainder beyond the server's flow limit. */
  other: boolean;
  costUsdMicros: string;
  calls: number;
  sessions: number;
}

export interface OtelQuerySourceRow {
  querySource: string;
  description: string | null;
  /** False for a name the server's dictionary does not know ("new" chip, DD-21). */
  known: boolean;
  hidden: boolean;
  calls: number;
  sessions: number;
  costUsdMicros: string;
  share: number;
  hiddenShare: number;
  contextToOutput: number | null;
  models: string[];
}

export interface OtelSessionRow {
  sessionId: string;
  startedAt: string;
  firstPrompt: string | null;
  userEmail: string | null;
  ccVersion: string | null;
  calls: number;
  costUsdMicros: string;
  hiddenCostUsdMicros: string;
  hasTraces: boolean;
  live: boolean;
  unconfirmedCalls: number;
}

/** Realtime status counts of the scoped sessions (DD-14). */
export interface OtelRealtimeCounts {
  unconfirmedCalls: number;
  realtimeSessions: number;
  chunkDelayedSessions: number;
  gapSessions: number;
}

export interface RepoOtelFactsResponse {
  interval: OtelInterval;
  tz: string;
  generatedAt: string;
  /** false → empty state A; true with `hasOtelInPeriod` false → empty state C. */
  hasOtel: boolean;
  hasOtelInPeriod: boolean;
  slowUpdates: boolean;
  hookVersion: string | null;
  realtime: OtelRealtimeCounts;
  buckets: OtelBucket[];
  kpis: OtelRepoKpis;
  /** The same KPIs over the previous period of equal length; null when it has no data. */
  kpisPrev: OtelRepoKpis | null;
  flows: OtelFlowRow[];
  querySources: OtelQuerySourceRow[];
  filterOptions: { models: string[]; ccVersions: string[] };
  /** Newest first, capped by the server. */
  sessions: OtelSessionRow[];
  /** OTEL coverage of the roots active in the period (DD-29). */
  coverage: OtelCoverage;
  /**
   * Cost of the scoped roots grouped by reported plan (2026-11-03 otel-cost-attribution, DD-9);
   * absent from older servers.
   */
  planMix?: OtelPlanMixRow[];
}

/**
 * Cost of the scoped roots grouped by their reported plan (DD-9); `plan` null = not reported.
 * Mirrors `server/src/logs/otel/otel-facts.types.ts`.
 */
export interface OtelPlanMixRow {
  plan: string | null;
  sessions: number;
  costUsdMicros: string;
}

/**
 * The account a session's OTEL data reports (DD-10). `customBaseUrl` is null when masked for the
 * caller.
 */
export interface OtelSessionPlan {
  plan: string | null;
  seatType: string | null;
  provider: string | null;
  customBaseUrl: string | null;
}

/** One OTEL API call of a session. */
export interface OtelCallRow {
  callKey: string;
  requestId: string | null;
  querySource: string | null;
  model: string | null;
  eventTime: string;
  structure: OtelStructure;
  provisional: boolean;
  /** Confirmed by the hook's regular (chunk) upload; false = realtime only. */
  confirmed: boolean;
  costUsdMicros: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  agentId: string | null;
  promptId: string | null;
  /** `otel_calls.effort`, null = not reported; absent from older servers (2026-12-11). */
  effort?: string | null;
  changeKind: OtelChangeKind;
}

/** One trace span of a session. */
export interface OtelSpanRow {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  startTime: string;
  endTime: string | null;
  requestId: string | null;
  agentId: string | null;
  querySource: string | null;
  context: string | null;
  costUsdMicros: string | null;
  rollupCostUsdMicros: string | null;
  /** The matching call is hidden; null when the span has no call. */
  hidden: boolean | null;
  confirmed: boolean;
  /** Null when masked for the caller (`status.attributesMasked`). */
  attributes: Record<string, unknown> | null;
  changeKind: OtelChangeKind;
}

export interface OtelSessionRealtimeStatus {
  active: boolean;
  unconfirmedCalls: number;
  unconfirmedSpans: number;
  /**
   * OTEL-reported cost of the unconfirmed calls, integer USD micros as a decimal string
   * (2026-12-10 otel-loss-waf-heal, FR-7). Absent from older servers.
   */
  unconfirmedCostUsdMicros?: string;
  lastRealtimeAt: string | null;
  lastChunkAt: string | null;
  chunkDelayed: boolean;
  gap: boolean;
}

/** Count and transcript-priced cost (USD micros, decimal string) of a group of calls. */
export interface OtelCoverageBucket {
  calls: number;
  costUsdMicros: string;
}

/**
 * OTEL coverage facts of one session tree
 * (`GET …/sessions/:sessionId/otel-coverage`, 2026-12-10 otel-loss-waf-heal, FR-5).
 */
export interface OtelCoverageFacts {
  otelStartAt: string | null;
  firstTranscriptCallAt: string;
  transcriptCallsMissingFromOtel: {
    beforeOtelStart: OtelCoverageBucket;
    afterOtelStart: OtelCoverageBucket;
  };
  /** Only when calls before the OTEL start are missing and no OTEL chunk failed. */
  otelStartedLate: { otelStartAt: string; firstCallAt: string } | null;
  /** Realtime-only calls; a subset of `afterOtelStart`, never added to it again. */
  unconfirmedRealtimeCalls: OtelCoverageBucket;
  failedOtelChunks: number;
}

export interface SessionOtelCoverageResponse {
  /** Null when the tree has no request ids or one of them has no call time. */
  facts: OtelCoverageFacts | null;
}

export interface OtelSessionStatus {
  hasOtel: boolean;
  hasSpans: boolean;
  live: boolean;
  slowUpdates: boolean;
  slowReason: OtelSlowReason | null;
  otelHookVersion: string | null;
  attributesMasked: boolean;
  realtime: OtelSessionRealtimeStatus;
  /** The root's latest `otel-status` event (DD-28); null when no hook ever reported one. */
  otelStatus: OtelStatusDto | null;
  /** The root has no OTEL API-call rows and its state is not `ok` (DD-30). */
  costExcludesUtilityCalls: boolean;
}

export interface OtelSessionKpis {
  totalCostUsdMicros: string;
  hiddenCostUsdMicros: string;
  hiddenCalls: number;
  apiCalls: number;
  subagentCostUsdMicros: string;
  subagentShare: number;
}

export interface SessionOtelResponse {
  /** `v1.<seq>` — pass back as `since` for a delta (DD-2). */
  cursor: string;
  /** True for a snapshot; false for a `since` delta. */
  full: boolean;
  interval: '5m' | '1h';
  status: OtelSessionStatus;
  buckets: OtelBucket[];
  calls: OtelCallRow[];
  spans: OtelSpanRow[];
  /** Null in an empty delta. */
  kpis: OtelSessionKpis | null;
  querySources: OtelQuerySourceRow[] | null;
  /**
   * The reported account (2026-11-03 otel-cost-attribution, DD-10), on snapshots and deltas;
   * null when nothing was reported. Absent from older servers.
   */
  plan?: OtelSessionPlan | null;
}

/** Query of the repository OTEL facts route. */
export interface RepoOtelFactsParams {
  repoId: number;
  teamId?: number;
  /** ISO bounds, `to > from`. */
  from: string;
  to: string;
  models?: string[];
  ccVersions?: string[];
  calls?: OtelCallsFilter;
  interval?: 'auto' | OtelInterval;
  stackBy?: RepoOtelStackBy;
  /** IANA name; the server defaults to `UTC`. */
  tz?: string;
  /** `split=effort`: cost-flow rows carry `effort` (2026-12-11 effort-level-per-call). */
  splitEffort?: boolean;
}

/** Query of the session OTEL route. */
export interface SessionOtelParams {
  repoId: number;
  sessionId: string;
  teamId?: number;
  interval?: 'auto' | '5m' | '1h';
  stackBy?: SessionOtelStackBy;
  tz?: string;
  /** The previous response's `cursor`; absent → a snapshot. */
  since?: string | null;
}
