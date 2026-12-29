import { Inject, Injectable } from '@nestjs/common';
import { compareEffort } from '@loghub/pricing';
import { eq, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import * as schema from '../../database/schema';
import { num, textList } from '../analytics/scoped-sessions.sql';
import { teamSessionFilterSql } from '../team-member-repos.sql';
import {
  attributeFilterSql,
  type ParsedAttributeFilter,
} from '../attribute-filter.sql';
import { descendantSessionsCte } from '../session-tree.sql';
import {
  loadTreeDominantEffort,
  loadTreeEffortSplit,
  type TreeEffortSplitRow,
} from '../session-effort.sql';
import { tagFilterSql, type TagFilter } from '../tag-filter.sql';
import {
  readTreeCost,
  TREE_COST_COLUMNS_SQL,
  treeCostCtes,
  type SessionTreeCost,
  type TreeCostSqlRow,
} from '../session-tree-cost.sql';
import {
  SESSION_TREE_METRICS_CTE,
  mapTreeMetricsRow,
  treeMetricsCte,
  withOwnFallback,
  type SessionTreeMetrics,
  type TreeMetricsSqlRow,
} from '../session-tree-metrics.sql';
import type { TeamScope } from '../team-scope';

/** One week of the period. */
export interface ExecutiveSummaryWeekBucket {
  /** First day of the week in UTC, as `YYYY-MM-DD`: a Monday, or the first day of the period. */
  weekStart: string;
  /** Number of sessions that started in the week. */
  sessionCount: number;
  /** Their cost in US dollars. */
  totalCost: number;
}

/** Sessions of one model. */
export interface ExecutiveSummaryModelMixEntry {
  /**
   * Id of the first model that the session itself used. The whole session counts for it, also when
   * it switched models or its sub-agents used others. `unknown` when it is not known.
   */
  model: string;
  /**
   * Number of sessions with this model; with `split=effort`, those that ran at the level of the
   * row.
   */
  sessionCount: number;
  /** `sessionCount` divided by all sessions, 0 to 1. */
  share: number;
  /**
   * Cost of these sessions in US dollars, including their sub-agents of other models; with
   * `split=effort`, only the part of the level.
   */
  cost: number;
  /** `cost` divided by the whole cost, 0 to 1. */
  costShare: number;
  // Only under `split=effort` (2026-12-11 effort-level-per-call): the effort level of this
  // (root model, level) row; null = not reported. A session counts once per level its tree ran
  // at, so `sessionCount` / `share` do not sum to the total (`sessionCountNonAdditive`); the
  // per-level costs of a model sum to its unsplit cost.
  /** Only with `split=effort`: the effort level of the row. Null when it was not reported. */
  effort?: string | null;
}

/** One of the most expensive sessions. */
export interface ExecutiveSummaryTopSession {
  /**
   * When the session started, as a date and time with the offset from UTC, in the text format of
   * PostgreSQL rather than ISO 8601.
   */
  startTime: string;
  /** Email address of the user who recorded the session. */
  userEmail: string;
  /** Git branch of the session. Null when it is unknown. */
  branch: string | null;
  /** Time in milliseconds from each prompt to the end of its answer, added up. */
  workTimeMs: number;
  /** Cost in US dollars, sub-agents included. 0 when it is unknown, see `costUnavailableReason`. */
  cost: number;
  /** Id of the first model that the session itself used. Null when it is unknown. */
  model: string | null;
  /** Input tokens, without the prompt cache and without sub-agents. */
  inputTokens: number;
  /** Output tokens, without sub-agents. */
  outputTokens: number;
  /** Tokens read from the prompt cache, without sub-agents. */
  cacheReadTokens: number;
  /** Tokens written to the prompt cache, without sub-agents. */
  cacheWriteTokens: number;
  // `'unknown-model'` when this session reports a model that has no `model_pricing` row,
  // so the report and its PDF can show the no-pricing badge on the row instead of a
  // figure that silently omits this session's spend. `null` whenever the cost is trustworthy
  // — including a session with no stats at all, which has nothing to price.
  //
  // Independent of the report-level `excludedSessionCount` / `excludedModels`, which stay the
  // aggregate disclosure over the same underlying signal.
  /**
   * `unknown-model` when some model of the session, sub-agents included, has no price in Log Hub,
   * so `cost` is 0. Null otherwise.
   */
  costUnavailableReason: 'unknown-model' | null;
  /**
   * Ids of the models without a price in Log Hub, in alphabetical order. Empty when all have one.
   */
  unpricedModels: string[];
  /**
   * The effort level with the most output tokens, sub-agents included. Null when it was not
   * reported.
   */
  dominantEffort: string | null;
}

/** Sessions of one user. */
export interface ExecutiveSummaryEngineerEntry {
  /** Email address of the user. */
  userEmail: string;
  /** Number of sessions of the user. */
  sessionCount: number;
  /** Share of the whole cost, 0 to 1. Not a share of the sessions. */
  share: number;
  /** Cost of these sessions in US dollars, sub-agents included. */
  totalCost: number;
  /** `totalCost` divided by `sessionCount`. */
  avgCostPerSession: number;
  /**
   * Average work time of a session in milliseconds, without the pauses between an answer and the
   * next prompt.
   */
  avgSessionLengthMs: number;
  /**
   * Cost in US dollars per changed line, sub-agents included. Added and removed lines count
   * together, by the recorded differences of the file tools and of shell commands. 0 when there
   * are none.
   */
  costPerLine: number;
  /** The same changed lines per hour of work time. 0 without work time. */
  linesPerHour: number;
  /** Average number of sub-agents in a session. */
  subAgentsPerSession: number;
}

// Previous-period window is [startDate - windowLengthMs,
// startDate - 1ms], i.e. the immediately preceding window of equal length.
// Populated with the same four headline metrics the KPI tiles compare
// against; `null` on the report exactly when this window has 0 sessions.
/** The period of the same length just before the requested one. */
export interface ExecutiveSummaryPreviousPeriod {
  /** Cost in US dollars, sub-agents included. */
  totalCost: number;
  /** Number of sessions. */
  totalSessions: number;
  /** Number of users with a session. */
  activeUsers: number;
  /** `totalCost` divided by `totalSessions`. */
  avgCostPerSession: number;
}

// Sits alongside (not inside) totalCost — its own KPI
// tile, scoped by joining `turn_end_advisor_runs.session_id` directly to sessions/logs
// for the same branch/user/date filters the rest of the report uses, no marker scan.
/**
 * What the automatic cost reviews of sessions cost. They are not in `totalCost`, and the `attr` and
 * `tag` filters do not apply to them.
 */
export interface ExecutiveSummaryAdvisorSpend {
  /** Number of reviews, failed ones included. */
  evaluationCount: number;
  /** Number of sessions that were reviewed. */
  distinctInvokingSessions: number;
  /** Cost of the reviews in US dollars. */
  costUsd: number;
}

// Sibling KPI tile to `advisorSpend`, never
// merged into one figure. Unlike the advisor, `session_attribution_runs.session_id` is the
// invoking session directly too, but the section's contract is defined in terms of the
// `hook_service` marker's own `invoking_session_id` field (the spawned eval session has no
// branch/user of its own) — `invoking_session_id` on the run row is the same string,
// stored there purely so this query can use it without re-scanning `logs.body`
// (`docs/knowledgebase/db-tables.md`'s `session_attribution_runs` entry). A run row with no
// `invoking_session_id` (a marker written before the field existed) is excluded rather than
// guessed at.
/**
 * What the evaluations of session attributes cost. They are not in `totalCost`, and the `attr` and
 * `tag` filters do not apply to them.
 */
export interface ExecutiveSummaryAttributionSpend {
  /** Number of evaluations, failed ones included. */
  evaluationCount: number;
  /** Number of sessions that were evaluated. */
  distinctInvokingSessions: number;
  /** Cost of the evaluations in US dollars. */
  costUsd: number;
}

/** Cost and use of Claude Code in a repository. */
export interface ExecutiveSummaryReport {
  /**
   * Cost of the sessions in US dollars, sub-agents included. Sessions without a known cost add
   * nothing, see `excludedSessionCount`.
   */
  totalCost: number;
  /** Number of sessions, sub-agents not counted. */
  totalSessions: number;
  /** Number of users with a session. */
  activeUsers: number;
  /** Number of members of the team, whether they had a session or not. Null without `teamId`. */
  teamSize: number | null;
  /** `totalCost` divided by `totalSessions`. 0 without sessions. */
  avgCostPerSession: number;
  /**
   * Lines written by edits of files, sub-agents included: the length of the new text, not a
   * difference. No other field uses it.
   */
  totalLinesChanged: number;
  /**
   * Lines added by the file tools and by shell commands, by the recorded differences. Sub-agents
   * included.
   */
  totalLinesAdded: number;
  /** Lines removed, by the same differences. Sub-agents included. */
  totalLinesRemoved: number;
  /** `totalCost` divided by the added and removed lines together. 0 when there are none. */
  avgCostPerLine: number;
  /** Added and removed lines together per hour of work time. 0 without work time. */
  avgLinesPerHour: number;
  /**
   * Average work time of a session in milliseconds, without the pauses between an answer and the
   * next prompt.
   */
  avgSessionLengthMs: number;
  /** Number of sessions whose cost is unknown. They count as 0 in every cost here. */
  excludedSessionCount: number;
  /**
   * Ids of the models without a price in Log Hub that cause this. `unknown` stands for a session
   * whose model is not known.
   */
  excludedModels: string[];
  /** The period of the same length just before this one. Null when it has no sessions. */
  previousPeriod: ExecutiveSummaryPreviousPeriod | null;
  /**
   * The period by weeks, in order of time, also the weeks without sessions. The first and the last
   * can be shorter.
   */
  weeklyBuckets: ExecutiveSummaryWeekBucket[];
  /** Sessions by model, the most used first. */
  modelMix: ExecutiveSummaryModelMixEntry[];
  /** The 5 most expensive sessions. */
  topSessions: ExecutiveSummaryTopSession[];
  /** Sessions by user, the most expensive first. */
  engineerBreakdown: ExecutiveSummaryEngineerEntry[];
  /** What the automatic cost reviews of sessions cost. */
  advisorSpend: ExecutiveSummaryAdvisorSpend;
  /** What the evaluations of session attributes cost. */
  attributionSpend: ExecutiveSummaryAttributionSpend;
  /**
   * Only with `split=effort`: a reminder that a session counts in every level it ran at, so the
   * session counts of `modelMix` add up to more than `totalSessions`.
   */
  sessionCountNonAdditive?: true;
}

export interface ExecutiveSummaryOptions {
  teamId?: number;
  requesterUserId: number;
  /** The caller's resolved team access-mode scope — see `AnalyticsScope.scope`. */
  scope: TeamScope;
  startDate: Date;
  endDate: Date;
  branches: string[];
  users: string[];
  /** Applied to Phase A only (both windows). */
  attributeFilters?: ParsedAttributeFilter[];
  /** `tag=` filters (otel-session-tags); applied to Phase A only (both windows), like `attr=`. */
  tagFilters?: TagFilter[];
  /** `split=effort`: split each Model Mix row by effort level (2026-12-11). */
  splitEffort?: boolean;
}

// Raw Phase A row shape, straight off the eligibility SELECT. The cost comes from
// Phase B (the complete computed tree cost).
interface SessionRow {
  session_row_id: string;
  start_time: string;
  user_email: string;
  model: string | null;
  branch: string | null;
  lines_changed: string | null;
  work_time_ms: string | null;
  input_tokens: string | null;
  output_tokens: string | null;
  cache_read_tokens: string | null;
  cache_write_tokens: string | null;
}

// Phase B rollup row — per-root sub-agent cost SUM and descendant-session
// COUNT, keyed by Phase A's `session_row_id`.
//
// The same query now also carries the `session_tree_metrics` columns (the
// tree-scoped `session_stats` rollup, root included), so `lines_changed` can be made
// tree-scoped without a second round trip. Every tree column is nullable here because
// `session_tree_metrics` is one arm of a FULL OUTER JOIN — `root_counted !== null`
// is the test for "this root had a tree row at all".
interface SubagentRollupRow
  extends
    Omit<TreeMetricsSqlRow, 'root_id'>,
    Omit<TreeCostSqlRow, 'session_row_id'> {
  session_row_id: string;
}

// Raw row off the Advisor Spend join — `turn_end_advisor_runs`
// straight to `sessions`/`logs`, no marker scan.
interface AdvisorSpendRow {
  evaluation_count: string | number | null;
  distinct_invoking_sessions: string | number | null;
  cost_usd: string | number | null;
}

// Raw row off the Attribution Spend join — same shape as
// `AdvisorSpendRow`, `session_attribution_runs` joined through its own `invoking_session_id`
// to `sessions`/`logs`.
interface AttributionSpendRow {
  evaluation_count: string | number | null;
  distinct_invoking_sessions: string | number | null;
  cost_usd: string | number | null;
}

// Merged row consumed by every downstream builder. `total_cost` is the complete
// computed tree cost, resolved once (0 for an unpriced session, which
// `cost_unavailable_reason` marks), so every aggregate downstream reads this single value.
interface SessionAggRow {
  /** The root `sessions.id` (Phase A's `session_row_id`). */
  session_row_id: number;
  /** The tree cost resolved to a number (total_cost is 0 otherwise). */
  cost_known: boolean;
  start_time: string;
  user_email: string;
  model: string | null;
  branch: string | null;
  // Tree-scoped (root + every sub-agent at any depth), resolved once in the merge
  // below via `withOwnFallback`, hence a plain number — never re-parse it.
  lines_changed: number;
  // Diff-based, tree-scoped. No own fallback: a root outside the rollup has no diff data.
  lines_added: number;
  lines_removed: number;
  work_time_ms: string | null;
  total_cost: number;
  cost_unavailable_reason: 'unknown-model' | null;
  unpriced_models: string[];
  input_tokens: string | null;
  output_tokens: string | null;
  cache_read_tokens: string | null;
  cache_write_tokens: string | null;
  subagentCount: number;
}

// ISO week (Monday–Sunday, UTC) end for the week containing `d`.
function isoWeekEndUTC(d: Date): Date {
  const day = d.getUTCDay();
  const isoDay = day === 0 ? 7 : day;
  const end = new Date(d);
  end.setUTCDate(d.getUTCDate() + (7 - isoDay));
  end.setUTCHours(23, 59, 59, 999);
  return end;
}

function dateOnlyUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// Splits [startDate, endDate] into ISO weeks; edge weeks that don't fully fall
// inside the range are shortened to the range boundary, per the "partial edge
// weeks included as short buckets, labeled by their start date" convention.
function buildWeeklyBuckets(
  startDate: Date,
  endDate: Date,
  rows: SessionAggRow[],
): ExecutiveSummaryWeekBucket[] {
  const buckets: {
    start: Date;
    end: Date;
    sessionCount: number;
    totalCost: number;
  }[] = [];

  let cursor = new Date(startDate);
  while (cursor <= endDate) {
    const weekEnd = new Date(
      Math.min(isoWeekEndUTC(cursor).getTime(), endDate.getTime()),
    );
    buckets.push({
      start: new Date(cursor),
      end: weekEnd,
      sessionCount: 0,
      totalCost: 0,
    });
    cursor = new Date(weekEnd.getTime() + 1);
  }

  for (const row of rows) {
    const t = new Date(row.start_time).getTime();
    const bucket = buckets.find(
      (b) => t >= b.start.getTime() && t <= b.end.getTime(),
    );
    if (bucket) {
      bucket.sessionCount += 1;
      bucket.totalCost += row.total_cost;
    }
  }

  return buckets.map((b) => ({
    weekStart: dateOnlyUTC(b.start),
    sessionCount: b.sessionCount,
    totalCost: b.totalCost,
  }));
}

// Model Mix cost/cost-share is keyed by the row's own
// (first-observed) model — a root session's rolled-up total, including its
// sub-agents' cost, is attributed whole to that one model, same as
// share/sessionCount already are.
function buildModelMix(
  rows: SessionAggRow[],
  totalSessions: number,
  totalCost: number,
): ExecutiveSummaryModelMixEntry[] {
  const counts = new Map<string, number>();
  const costs = new Map<string, number>();
  for (const row of rows) {
    const model = row.model ?? 'unknown';
    counts.set(model, (counts.get(model) ?? 0) + 1);
    costs.set(model, (costs.get(model) ?? 0) + row.total_cost);
  }
  return Array.from(counts.entries())
    .map(([model, sessionCount]) => ({
      model,
      sessionCount,
      share: totalSessions > 0 ? sessionCount / totalSessions : 0,
      cost: costs.get(model) ?? 0,
      costShare: totalCost > 0 ? (costs.get(model) ?? 0) / totalCost : 0,
    }))
    .sort((a, b) => b.sessionCount - a.sessionCount);
}

/**
 * A tree's cost per effort level (`''` = not reported), summing to its `total_cost`: the
 * stored split's per-level costs, with whatever they leave over (a sub-agent without stats, a
 * tree with no split rows) in `''`. Levels with no calls, tokens or cost are dropped. An
 * unpriced tree (`total_cost` 0) keeps its levels at cost 0, so its session still counts in them.
 */
function treeLevelCosts(
  row: SessionAggRow,
  splitRows: readonly TreeEffortSplitRow[],
): Map<string, number> {
  const levels = new Map<string, number>();
  const priced = row.cost_known;
  for (const r of splitRows) {
    const empty =
      r.calls === 0 &&
      r.inputTokens === 0 &&
      r.outputTokens === 0 &&
      r.cacheReadTokens === 0 &&
      r.cacheWriteTokens === 0 &&
      (r.cost ?? 0) === 0;
    if (empty) continue;
    levels.set(
      r.effort,
      (levels.get(r.effort) ?? 0) + (priced ? (r.cost ?? 0) : 0),
    );
  }
  let assigned = 0;
  for (const c of levels.values()) assigned += c;
  const diff = row.total_cost - assigned;
  if (levels.size === 0) {
    levels.set('', row.total_cost);
  } else if (Math.abs(diff) > 1e-6) {
    levels.set('', (levels.get('') ?? 0) + diff);
  } else if (diff !== 0) {
    // Float rounding only: fold it into the largest level so the levels sum to the total.
    let top = '';
    let topCost = -Infinity;
    for (const [e, c] of levels) {
      if (c > topCost) {
        top = e;
        topCost = c;
      }
    }
    levels.set(top, topCost + diff);
  }
  return levels;
}

/**
 * The Model Mix split by effort level (`split=effort`, 2026-12-11 effort-level-per-call): one
 * row per (root model, level), the model rule unchanged (the root's own model), cost per level
 * from the tree's stored split ({@link treeLevelCosts}) — so a model's level rows sum to its
 * unsplit cost. A session counts once in each level row it ran at (fan-out).
 */
function buildModelMixByEffort(
  rows: SessionAggRow[],
  splitByRoot: Map<number, TreeEffortSplitRow[]>,
  totalSessions: number,
  totalCost: number,
): ExecutiveSummaryModelMixEntry[] {
  const entries = new Map<
    string,
    { model: string; effort: string; sessionCount: number; cost: number }
  >();
  const modelSessions = new Map<string, number>();
  for (const row of rows) {
    const model = row.model ?? 'unknown';
    modelSessions.set(model, (modelSessions.get(model) ?? 0) + 1);
    const levels = treeLevelCosts(
      row,
      splitByRoot.get(row.session_row_id) ?? [],
    );
    for (const [effort, cost] of levels) {
      const key = `${model}\u0000${effort}`;
      const e = entries.get(key) ?? { model, effort, sessionCount: 0, cost: 0 };
      e.sessionCount += 1;
      e.cost += cost;
      entries.set(key, e);
    }
  }
  return [...entries.values()]
    .sort(
      (a, b) =>
        (modelSessions.get(b.model) ?? 0) - (modelSessions.get(a.model) ?? 0) ||
        a.model.localeCompare(b.model) ||
        compareEffort(
          a.effort === '' ? null : a.effort,
          b.effort === '' ? null : b.effort,
        ),
    )
    .map((e) => ({
      model: e.model,
      effort: e.effort === '' ? null : e.effort,
      sessionCount: e.sessionCount,
      share: totalSessions > 0 ? e.sessionCount / totalSessions : 0,
      cost: e.cost,
      costShare: totalCost > 0 ? e.cost / totalCost : 0,
    }));
}

/** The 5 costliest root sessions, costliest first (feeds {@link buildTopSessions}). */
function pickTopRows(rows: SessionAggRow[]): SessionAggRow[] {
  return [...rows].sort((a, b) => b.total_cost - a.total_cost).slice(0, 5);
}

// Top 5 sessions by cost — date/engineer/branch/duration/cost/model/tokens,
// no prompt text, matching the "Top 5 Sessions by Cost" table in the
// tmp/exec-report/img_1.png mockup. `total_cost` is always numeric here
// (an unpriced session is 0 and carries `cost_unavailable_reason`).
function buildTopSessions(
  topRows: SessionAggRow[],
  dominantByRoot: Map<number, string | null>,
): ExecutiveSummaryTopSession[] {
  return topRows.map((r) => ({
    startTime: r.start_time,
    userEmail: r.user_email,
    branch: r.branch,
    workTimeMs: r.work_time_ms != null ? parseFloat(r.work_time_ms) : 0,
    cost: r.total_cost,
    model: r.model,
    inputTokens: r.input_tokens != null ? parseFloat(r.input_tokens) : 0,
    outputTokens: r.output_tokens != null ? parseFloat(r.output_tokens) : 0,
    cacheReadTokens:
      r.cache_read_tokens != null ? parseFloat(r.cache_read_tokens) : 0,
    cacheWriteTokens:
      r.cache_write_tokens != null ? parseFloat(r.cache_write_tokens) : 0,
    costUnavailableReason: r.cost_unavailable_reason,
    unpricedModels: r.unpriced_models,
    dominantEffort: dominantByRoot.get(r.session_row_id) ?? null,
  }));
}

// Per-engineer breakdown, grouped by user_email (no display-name lookup
// available). costPerLine/linesPerHour
// use the exact same formulas as the report-level avgCostPerLine/avgLinesPerHour.
// subAgentsPerSession = sum(descendant-session count
// across that engineer's root sessions) / engineer.sessionCount.
function buildEngineerBreakdown(
  rows: SessionAggRow[],
  totalCost: number,
): ExecutiveSummaryEngineerEntry[] {
  const groups = new Map<
    string,
    {
      sessionCount: number;
      totalCost: number;
      diffLines: number;
      workTimeMs: number;
      subagentCount: number;
    }
  >();

  for (const row of rows) {
    const entry = groups.get(row.user_email) ?? {
      sessionCount: 0,
      totalCost: 0,
      diffLines: 0,
      workTimeMs: 0,
      subagentCount: 0,
    };
    entry.sessionCount += 1;
    entry.totalCost += row.total_cost;
    entry.diffLines += row.lines_added + row.lines_removed;
    entry.workTimeMs +=
      row.work_time_ms != null ? parseFloat(row.work_time_ms) : 0;
    entry.subagentCount += row.subagentCount;
    groups.set(row.user_email, entry);
  }

  return Array.from(groups.entries())
    .map(([userEmail, g]) => ({
      userEmail,
      sessionCount: g.sessionCount,
      share: totalCost > 0 ? g.totalCost / totalCost : 0,
      totalCost: g.totalCost,
      avgCostPerSession: g.sessionCount > 0 ? g.totalCost / g.sessionCount : 0,
      avgSessionLengthMs:
        g.sessionCount > 0 ? g.workTimeMs / g.sessionCount : 0,
      costPerLine: g.diffLines > 0 ? g.totalCost / g.diffLines : 0,
      linesPerHour:
        g.workTimeMs > 0 ? g.diffLines / (g.workTimeMs / 3_600_000) : 0,
      subAgentsPerSession:
        g.sessionCount > 0 ? g.subagentCount / g.sessionCount : 0,
    }))
    .sort((a, b) => b.totalCost - a.totalCost);
}

// Phase A + Phase B (plus the own + sub-agent cost merge and
// excluded-session computation) are extracted into this
// one reusable method so it can be called twice per report load — once for
// the requested range, once for the previous-period range — keeping the
// endpoint at a small, fixed number of round trips regardless of session
// count.
interface PeriodAggregates {
  aggRows: SessionAggRow[];
  totalCost: number;
  totalSessions: number;
  activeUsers: number;
  avgCostPerSession: number;
  excludedSessionCount: number;
  excludedModels: string[];
}

@Injectable()
export class ExecutiveSummaryService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  private async computePeriodAggregates(
    repoIdsLiteral: string,
    startDate: Date,
    endDate: Date,
    ownerFilter: SQL,
    branchFilter: SQL,
    userFilter: SQL,
    attrFilter: SQL,
  ): Promise<PeriodAggregates> {
    // Phase A: eligibility and each root's own figures (the cost comes from Phase B).
    const result = await this.db.execute(sql`
      SELECT
        s.id               AS session_row_id,
        l.start_time      AS start_time,
        u.email            AS user_email,
        l.git_branch       AS branch,
        ss.model           AS model,
        ss.lines_changed   AS lines_changed,
        ss.work_time_ms    AS work_time_ms,
        ss.input_tokens    AS input_tokens,
        ss.output_tokens   AS output_tokens,
        ss.cache_read_tokens  AS cache_read_tokens,
        ss.cache_write_tokens AS cache_write_tokens
      FROM sessions s
      INNER JOIN logs l ON l.session_id = s.id
      INNER JOIN log_repositories lr ON lr.log_id = l.id
      INNER JOIN users u ON u.id = l.user_id
      LEFT JOIN session_stats ss ON ss.session_id = s.id
      WHERE lr.repo_id = ANY(${repoIdsLiteral}::int[])
        AND l.log_type = 'artisyn'
        AND l.first_prompt IS NOT NULL
        AND s.deleted = false
        AND EXISTS (
          SELECT 1 FROM logs cl
          WHERE cl.session_id = l.session_id AND cl.log_type = 'claude'
        )
        AND l.start_time >= ${startDate}
        AND l.start_time <= ${endDate}
        ${ownerFilter}
        ${branchFilter}
        ${userFilter}
        ${attrFilter}
    `);

    const rows = result.rows as unknown as SessionRow[];

    // Phase B: the complete computed tree cost (own + sub-agents + utility calls,
    // session-tree-cost.sql.ts) and the descendant COUNT, keyed off Phase A's
    // session_row_ids, plus the per-root tree rollup of session_stats from the same round
    // trip.
    const treeCostByRow = new Map<number, SessionTreeCost>();
    const treeMetricsByRow = new Map<number, SessionTreeMetrics>();
    if (rows.length > 0) {
      const sessionRowIds = rows.map((r) => r.session_row_id);
      const idsLiteral = `{${sessionRowIds.join(',')}}`;
      const idsArray = sql`${idsLiteral}::bigint[]`;
      const modelByRow = new Map(
        rows.map((r) => [Number(r.session_row_id), r.model]),
      );
      const rollupResult = await this.db.execute(sql`
        WITH RECURSIVE ${descendantSessionsCte(idsArray)},
        ${treeMetricsCte()},
        ${treeCostCtes(idsArray)}
        SELECT
          tc.session_row_id,
          ${TREE_COST_COLUMNS_SQL},
          tm.lines_changed,
          tm.files_edited_written,
          tm.lines_added,
          tm.lines_removed,
          tm.diff_lines_covered_calls,
          tm.diff_lines_total_calls,
          tm.shell_calls,
          tm.shell_change_calls,
          tm.shell_lines_added,
          tm.shell_lines_removed,
          tm.shell_files_without_lines,
          tm.image_count,
          tm.mcp_calls_total,
          tm.root_counted,
          tm.descendant_count
        -- tree_costs has exactly one row per Phase A root; session_tree_metrics only one
        -- for a root that counted anything at all.
        FROM tree_costs tc
        LEFT JOIN ${sql.raw(SESSION_TREE_METRICS_CTE)} tm ON tm.root_id = tc.session_row_id
      `);
      for (const row of rollupResult.rows as unknown as SubagentRollupRow[]) {
        const rowId = Number(row.session_row_id);
        treeCostByRow.set(
          rowId,
          readTreeCost(row, modelByRow.get(rowId) ?? null),
        );
        if (row.root_counted != null) {
          treeMetricsByRow.set(
            rowId,
            mapTreeMetricsRow({ ...row, root_id: row.session_row_id }),
          );
        }
      }
    }

    // excludedSessionCount/excludedModels: the sessions whose complete computed cost is
    // null because some model of the tree (root, sub-agent or utility call) has no price,
    // and those model ids. Such a session adds nothing to any sum below — it is disclosed
    // as excluded, never counted as a $0 session.
    const excludedModelsSet = new Set<string>();
    let excludedSessionCount = 0;
    for (const r of rows) {
      const tree = treeCostByRow.get(Number(r.session_row_id));
      if (tree?.total == null) {
        excludedSessionCount += 1;
        const models = tree?.unpricedModels ?? [];
        if (models.length === 0) excludedModelsSet.add(r.model ?? 'unknown');
        for (const m of models) excludedModelsSet.add(m);
      }
    }
    const excludedModels = Array.from(excludedModelsSet);

    // total_cost is the complete computed tree cost (session-tree-cost.sql.ts), defined
    // once here; every downstream aggregate (totalCost, weekly buckets, model-mix cost,
    // top sessions, engineer totals) reads this single value. An unpriced session is 0
    // here so it adds nothing, and cost_unavailable_reason marks it.
    const aggRows: SessionAggRow[] = rows.map((r) => {
      const rowId = Number(r.session_row_id);
      const tree = treeCostByRow.get(rowId);
      // The tree rollup already contains the root whenever it
      // had a counted session_stats row, so Phase A's own value is a *fallback*, added
      // only when the root is absent from the rollup — never on top of it.
      const treeLinesChanged = withOwnFallback(treeMetricsByRow.get(rowId), {
        linesChanged: r.lines_changed != null ? parseFloat(r.lines_changed) : 0,
        filesEditedWritten: 0,
      }).linesChanged;
      return {
        session_row_id: rowId,
        cost_known: tree?.total != null,
        start_time: r.start_time,
        user_email: r.user_email,
        model: r.model,
        branch: r.branch,
        lines_changed: treeLinesChanged,
        lines_added: treeMetricsByRow.get(rowId)?.linesAdded ?? 0,
        lines_removed: treeMetricsByRow.get(rowId)?.linesRemoved ?? 0,
        work_time_ms: r.work_time_ms,
        total_cost: tree?.total ?? 0,
        // 'unknown-model' only when some model of the tree has no price. A session with
        // no `session_stats` row and no model has nothing to price, so its reason stays
        // null — the missing figure there is "no stats yet".
        cost_unavailable_reason: tree?.costUnavailableReason ?? null,
        unpriced_models: tree?.unpricedModels ?? [],
        input_tokens: r.input_tokens,
        output_tokens: r.output_tokens,
        cache_read_tokens: r.cache_read_tokens,
        cache_write_tokens: r.cache_write_tokens,
        subagentCount: tree?.subagentCount ?? 0,
      };
    });

    const totalSessions = aggRows.length;
    const totalCost = aggRows.reduce((sum, r) => sum + r.total_cost, 0);
    const activeUsers = new Set(aggRows.map((r) => r.user_email)).size;
    const avgCostPerSession = totalSessions > 0 ? totalCost / totalSessions : 0;

    return {
      aggRows,
      totalCost,
      totalSessions,
      activeUsers,
      avgCostPerSession,
      excludedSessionCount,
      excludedModels,
    };
  }

  // Advisor Spend section. Joins
  // `turn_end_advisor_runs.session_id` directly to `sessions`/`logs` for the SAME
  // repo/date/owner/branch/user scope Phase A above applies (the advisor's
  // run table already stores the invoking session directly, so unlike the
  // Attribution Spend there is no `hook_service` marker to scan for first). Counts every
  // run row in scope regardless of `outcome` — rows only ever exist for actual evaluation
  // attempts, so a `'failed'` attempt's own incurred cost still
  // belongs in this section's total. Never touches `totalCost` / `computePeriodAggregates`.
  private async computeAdvisorSpend(
    repoIdsLiteral: string,
    startDate: Date,
    endDate: Date,
    ownerFilter: SQL,
    branchFilter: SQL,
    userFilter: SQL,
  ): Promise<ExecutiveSummaryAdvisorSpend> {
    const result = await this.db.execute(sql`
      SELECT
        COUNT(*)                AS evaluation_count,
        COUNT(DISTINCT s.id)     AS distinct_invoking_sessions,
        COALESCE(SUM(tear.cost_usd), 0) AS cost_usd
      FROM turn_end_advisor_runs tear
      INNER JOIN sessions s ON s.session_id = tear.session_id
      INNER JOIN logs l ON l.session_id = s.id
      INNER JOIN log_repositories lr ON lr.log_id = l.id
      INNER JOIN users u ON u.id = l.user_id
      WHERE lr.repo_id = ANY(${repoIdsLiteral}::int[])
        AND l.log_type = 'artisyn'
        -- Only runs recorded by the session
        -- owner count; a NULL user_id never matches.
        AND tear.user_id = l.user_id
        AND l.first_prompt IS NOT NULL
        AND s.deleted = false
        AND l.start_time >= ${startDate}
        AND l.start_time <= ${endDate}
        ${ownerFilter}
        ${branchFilter}
        ${userFilter}
    `);

    const row = result.rows[0] as unknown as AdvisorSpendRow | undefined;
    return {
      evaluationCount: num(row?.evaluation_count ?? null),
      distinctInvokingSessions: num(row?.distinct_invoking_sessions ?? null),
      costUsd: num(row?.cost_usd ?? null),
    };
  }

  // Attribution Spend section, the sibling
  // KPI tile to `advisorSpend` above — never merged into one figure. Unlike the advisor's run
  // table, `session_attribution_runs.session_id` is the attribution run's own invoking session too, but
  // the section is defined in terms of the `hook_service` marker's `invoking_session_id`
  // field (the spawned eval session carries no branch/user of its own); `invoking_session_id`
  // is stored as its own column on the run row precisely so this query can use it directly
  // instead of re-scanning `logs.body` for the marker on every report load
  // (`docs/knowledgebase/db-tables.md`'s `session_attribution_runs` entry) — both copies are
  // written from the same hook-side value (the Executive Summary's Attribution Spend section).
  // `session_attribution_runs` is itself the exclusively `session-attribution` population
  // (the Turn-End Cost Advisor never writes to this table), so no extra
  // `hook_service_type` discriminator is needed here the way a combined marker scan across
  // all three sub-types would require. A run row with `invoking_session_id IS NULL` is a
  // marker written before the field existed (or never resolved) and is excluded, per the
  // Hook API backward-compatibility rule. Counts every run row in scope regardless of
  // `outcome` (rows only exist for actual evaluation attempts) and never touches `totalCost`
  // / `computePeriodAggregates`.
  private async computeAttributionSpend(
    repoIdsLiteral: string,
    startDate: Date,
    endDate: Date,
    ownerFilter: SQL,
    branchFilter: SQL,
    userFilter: SQL,
  ): Promise<ExecutiveSummaryAttributionSpend> {
    const result = await this.db.execute(sql`
      SELECT
        COUNT(*)                AS evaluation_count,
        COUNT(DISTINCT inv.id)   AS distinct_invoking_sessions,
        COALESCE(SUM(sar.cost_usd), 0) AS cost_usd
      FROM session_attribution_runs sar
      INNER JOIN sessions inv ON inv.session_id = sar.invoking_session_id
      INNER JOIN logs l ON l.session_id = inv.id
      INNER JOIN log_repositories lr ON lr.log_id = l.id
      INNER JOIN users u ON u.id = l.user_id
      WHERE sar.invoking_session_id IS NOT NULL
        AND lr.repo_id = ANY(${repoIdsLiteral}::int[])
        AND l.log_type = 'artisyn'
        AND l.first_prompt IS NOT NULL
        AND inv.deleted = false
        AND l.start_time >= ${startDate}
        AND l.start_time <= ${endDate}
        ${ownerFilter}
        ${branchFilter}
        ${userFilter}
    `);

    const row = result.rows[0] as unknown as AttributionSpendRow | undefined;
    return {
      evaluationCount: num(row?.evaluation_count ?? null),
      distinctInvokingSessions: num(row?.distinct_invoking_sessions ?? null),
      costUsd: num(row?.cost_usd ?? null),
    };
  }

  async build(
    repoIds: number[],
    opts: ExecutiveSummaryOptions,
  ): Promise<ExecutiveSummaryReport> {
    const repoIdsLiteral = `{${repoIds.join(',')}}`;
    // Team access mode and session rules; nothing at all in a `transparent` team without rules.
    // Every section's query aliases `logs` as `l` and reads its `artisyn` row, i.e. the root.
    const ownerFilter = teamSessionFilterSql(opts.scope, {
      logsAlias: 'l',
      rootId: sql`l.session_id`,
      repoId: sql`lr.repo_id`,
    });
    // `IN (list of bound params)` rather than `= ANY($n::text[])`: drizzle expands an
    // array placeholder into a comma-separated *parameter list*, so the `::text[]` form
    // reaches Postgres as `($6)::text[]` with a plain string bound to it and fails with
    // `malformed array literal`. Each value stays a bound parameter here, so a branch or
    // e-mail containing a quote or a comma is still handled safely. Same fix already
    // applied in `cache-read-ratio.service.ts` and `scoped-sessions.sql.ts`.
    const branchFilter =
      opts.branches.length > 0
        ? sql`AND COALESCE(l.git_branch, 'no branch') IN (${textList(opts.branches)})`
        : sql``;
    const userFilter =
      opts.users.length > 0
        ? sql`AND u.email IN (${textList(opts.users)})`
        : sql``;
    // Applied to Phase A only — Phase B's sub-agent rollup is keyed
    // off Phase A's own session_row_ids, so a root excluded here never has its descendants
    // rolled up either.
    const attrCondition = attributeFilterSql(
      opts.attributeFilters ?? [],
      sql`s.id`,
    );
    // `tag=` (otel-session-tags) rides along in the same Phase A fragment — same windows,
    // same "a root excluded here has no descendants rolled up" rule.
    const tagFilters = opts.tagFilters ?? [];
    const tagFilter =
      tagFilters.length > 0
        ? sql`AND ${tagFilterSql(tagFilters, sql`s.id`)}`
        : sql``;
    const attrFilter = attrCondition
      ? sql`AND ${attrCondition} ${tagFilter}`
      : tagFilter;

    const {
      aggRows,
      totalCost,
      totalSessions,
      activeUsers,
      avgCostPerSession,
      excludedSessionCount,
      excludedModels,
    } = await this.computePeriodAggregates(
      repoIdsLiteral,
      opts.startDate,
      opts.endDate,
      ownerFilter,
      branchFilter,
      userFilter,
      attrFilter,
    );

    const totalLinesChanged = aggRows.reduce(
      (sum, r) => sum + r.lines_changed,
      0,
    );
    const totalLinesAdded = aggRows.reduce((sum, r) => sum + r.lines_added, 0);
    const totalLinesRemoved = aggRows.reduce(
      (sum, r) => sum + r.lines_removed,
      0,
    );
    const diffLines = totalLinesAdded + totalLinesRemoved;
    const totalWorkTimeMs = aggRows.reduce(
      (sum, r) =>
        sum + (r.work_time_ms != null ? parseFloat(r.work_time_ms) : 0),
      0,
    );
    const avgCostPerLine = diffLines > 0 ? totalCost / diffLines : 0;
    const avgLinesPerHour =
      totalWorkTimeMs > 0 ? diffLines / (totalWorkTimeMs / 3_600_000) : 0;
    const avgSessionLengthMs =
      totalSessions > 0 ? totalWorkTimeMs / totalSessions : 0;

    let teamSize: number | null = null;
    if (opts.teamId !== undefined) {
      const [row] = await this.db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(schema.teamMembers)
        .where(eq(schema.teamMembers.teamId, opts.teamId));
      teamSize = row?.count ?? 0;
    }

    // Previous-period window = [startDate -
    // windowLengthMs, startDate - 1ms] — the immediately preceding window of
    // equal length, using the same repo/owner/branch/user filters. `null`
    // exactly when that window's session count is 0.
    const windowLengthMs = opts.endDate.getTime() - opts.startDate.getTime();
    const previousEndDate = new Date(opts.startDate.getTime() - 1);
    const previousStartDate = new Date(
      opts.startDate.getTime() - windowLengthMs,
    );
    const previousAggregates = await this.computePeriodAggregates(
      repoIdsLiteral,
      previousStartDate,
      previousEndDate,
      ownerFilter,
      branchFilter,
      userFilter,
      attrFilter,
    );
    const previousPeriod: ExecutiveSummaryPreviousPeriod | null =
      previousAggregates.totalSessions === 0
        ? null
        : {
            totalCost: previousAggregates.totalCost,
            totalSessions: previousAggregates.totalSessions,
            activeUsers: previousAggregates.activeUsers,
            avgCostPerSession: previousAggregates.avgCostPerSession,
          };

    const advisorSpend = await this.computeAdvisorSpend(
      repoIdsLiteral,
      opts.startDate,
      opts.endDate,
      ownerFilter,
      branchFilter,
      userFilter,
    );

    const attributionSpend = await this.computeAttributionSpend(
      repoIdsLiteral,
      opts.startDate,
      opts.endDate,
      ownerFilter,
      branchFilter,
      userFilter,
    );

    // 2026-12-11 effort-level-per-call: the top sessions' dominant level (always), and the
    // stored per-level split of every root only under `split=effort`.
    const topRows = pickTopRows(aggRows);
    const dominantByRoot = await loadTreeDominantEffort(
      this.db,
      topRows.map((r) => r.session_row_id),
    );
    const modelMix = opts.splitEffort
      ? buildModelMixByEffort(
          aggRows,
          await loadTreeEffortSplit(
            this.db,
            aggRows.map((r) => r.session_row_id),
          ),
          totalSessions,
          totalCost,
        )
      : buildModelMix(aggRows, totalSessions, totalCost);

    return {
      totalCost,
      totalSessions,
      activeUsers,
      teamSize,
      avgCostPerSession,
      totalLinesChanged,
      totalLinesAdded,
      totalLinesRemoved,
      avgCostPerLine,
      avgLinesPerHour,
      avgSessionLengthMs,
      excludedSessionCount,
      excludedModels,
      previousPeriod,
      weeklyBuckets: buildWeeklyBuckets(opts.startDate, opts.endDate, aggRows),
      modelMix,
      topSessions: buildTopSessions(topRows, dominantByRoot),
      engineerBreakdown: buildEngineerBreakdown(aggRows, totalCost),
      advisorSpend,
      attributionSpend,
      ...(opts.splitEffort ? { sessionCountNonAdditive: true as const } : {}),
    };
  }
}
