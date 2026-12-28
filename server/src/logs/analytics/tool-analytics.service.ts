import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import { descendantSessionsCte } from '../session-tree.sql';
import {
  computeFailureRate,
  DURATION_BUCKET_COUNT,
  emptyDurationBySource,
  interpolateHistogramPercentile,
  mcpServerOfTool,
  type DurationSource,
} from '../tool-stats';
import {
  loadScopedRootSessions,
  num,
  sessionIdsArray,
  type AnalyticsScope,
  type ScopedRootSession,
} from './scoped-sessions.sql';
import {
  activityAxis,
  activityBucketIndex,
  addActivity,
} from './usage-activity-buckets';
import type {
  ActivityBuckets,
  FileCategoryRow,
  McpServerRow,
  ToolAnalyticsResponse,
  ToolAnalyticsRow,
} from './usage-analytics.types';

/**
 * One `(agent side, tool)` group as aggregated by Postgres. `is_main` is `true` for the root
 * session's own calls (descendant depth 0) and `false` for sub-agent calls (depth > 0).
 */
export interface ToolGroupSqlRow {
  is_main: boolean;
  tool_name: string;
  calls: string | number | null;
  failures: string | number | null;
  unresolved: string | number | null;
  covered: string | number | null;
  total_ms: string | number | null;
  max_ms: string | number | null;
  parallel_calls: string | number | null;
  histogram: number[] | null;
  by_source: Record<string, number | string> | null;
}

/** Calls of one `(agent side, tool)` group in one bucket of the activity axis. */
export interface ToolActivitySqlRow {
  is_main: boolean;
  tool_name: string;
  bucket: number;
  calls: string | number | null;
}

/** Reads of one file category in one bucket; `bucket` is 0 when no activity is asked for. */
export interface FileCategorySqlRow {
  category_name: string;
  bucket: number;
  reads: string | number | null;
  chars: string | number | null;
}

/** The per-bucket tool calls with the axis their `bucket` refers to. */
export interface ToolActivity {
  axis: ActivityBuckets;
  rows: ToolActivitySqlRow[];
}

/** The mutable accumulator a `ToolAnalyticsRow` is folded up in. */
interface ToolAccumulator {
  tool: string;
  calls: number;
  failures: number;
  unresolved: number;
  durationCoveredCalls: number;
  durationMsTotal: number;
  durationMaxMs: number;
  parallelBatchCalls: number;
  histogram: number[];
  bySource: Record<DurationSource, number>;
  /** Calls per bucket; `null` when no activity is asked for. */
  activity: number[] | null;
}

@Injectable()
export class ToolAnalyticsService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /**
   * `activity: false` (the report) skips the bucketing: no `activityBuckets`, no `activity`
   * on any row, file categories with their totals only.
   */
  async build(
    repoIds: number[],
    scope: AnalyticsScope,
    opts: { activity: boolean },
  ): Promise<ToolAnalyticsResponse> {
    const axis = opts.activity
      ? activityAxis(scope.startDate, scope.endDate)
      : null;
    const roots = await loadScopedRootSessions(this.db, repoIds, scope);
    if (roots.length === 0) return emptyResponse(axis);

    const rootIds = roots.map((r) => r.sessionRowId);
    const rootBuckets = axis === null ? null : rootBucketsCte(roots, axis);
    const [groups, activityRows, categoryRows] = await Promise.all([
      this.loadToolGroups(rootIds),
      rootBuckets === null ? [] : this.loadToolActivity(rootIds, rootBuckets),
      this.loadFileCategories(rootIds, rootBuckets, scope),
    ]);

    return {
      ...buildToolAnalytics(
        groups,
        axis === null ? null : { axis, rows: activityRows },
      ),
      fileCategories: buildFileCategories(categoryRows, axis),
      ...(axis === null ? {} : { activityBuckets: axis }),
    };
  }

  /**
   * Phase B — per-tool aggregation over the whole session tree, split by agent side.
   *
   * Everything is summed inside Postgres rather than shipping one row per
   * `(session, tool)`: a busy repository holds tens of thousands of those, and the response
   * only ever needs ~50 groups. `session_tool_stats` is read directly — no `logs.body` is
   * touched, which is the performance requirement for this route.
   *
   * The histogram and `duration_by_source` jsonb columns are summed elementwise via
   * `WITH ORDINALITY` / `jsonb_each_text` and re-aggregated into one array/object per group.
   */
  private async loadToolGroups(rootIds: number[]): Promise<ToolGroupSqlRow[]> {
    const idsArray = sessionIdsArray(rootIds);

    const result = await this.db.execute(sql`
      WITH RECURSIVE ${descendantSessionsCte(idsArray)},
      scoped AS (
        SELECT ds.id AS session_id, (ds.depth = 0) AS is_main
        FROM descendant_sessions ds
      ),
      base AS (
        SELECT
          sc.is_main                            AS is_main,
          sts.tool_name                         AS tool_name,
          SUM(sts.calls)                        AS calls,
          SUM(sts.failures)                     AS failures,
          SUM(sts.unresolved)                   AS unresolved,
          SUM(sts.duration_covered_calls)       AS covered,
          SUM(sts.duration_ms_total)            AS total_ms,
          MAX(sts.duration_ms_max)              AS max_ms,
          SUM(sts.parallel_batch_calls)         AS parallel_calls
        FROM scoped sc
        JOIN session_tool_stats sts ON sts.session_id = sc.session_id
        GROUP BY sc.is_main, sts.tool_name
      ),
      hist AS (
        SELECT
          sc.is_main            AS is_main,
          sts.tool_name         AS tool_name,
          h.idx                 AS idx,
          SUM(h.value::bigint)  AS n
        FROM scoped sc
        JOIN session_tool_stats sts ON sts.session_id = sc.session_id
        CROSS JOIN LATERAL jsonb_array_elements_text(sts.duration_ms_histogram)
          WITH ORDINALITY AS h(value, idx)
        GROUP BY sc.is_main, sts.tool_name, h.idx
      ),
      hist_agg AS (
        SELECT is_main, tool_name, jsonb_agg(n ORDER BY idx) AS histogram
        FROM hist GROUP BY is_main, tool_name
      ),
      src AS (
        SELECT
          sc.is_main            AS is_main,
          sts.tool_name         AS tool_name,
          k.key                 AS key,
          SUM(k.value::bigint)  AS n
        FROM scoped sc
        JOIN session_tool_stats sts ON sts.session_id = sc.session_id
        CROSS JOIN LATERAL jsonb_each_text(sts.duration_by_source) AS k(key, value)
        GROUP BY sc.is_main, sts.tool_name, k.key
      ),
      src_agg AS (
        SELECT is_main, tool_name, jsonb_object_agg(key, n) AS by_source
        FROM src GROUP BY is_main, tool_name
      )
      SELECT
        b.is_main, b.tool_name, b.calls, b.failures, b.unresolved,
        b.covered, b.total_ms, b.max_ms, b.parallel_calls,
        ha.histogram AS histogram,
        sa.by_source AS by_source
      FROM base b
      LEFT JOIN hist_agg ha
        ON ha.is_main = b.is_main AND ha.tool_name = b.tool_name
      LEFT JOIN src_agg sa
        ON sa.is_main = b.is_main AND sa.tool_name = b.tool_name
    `);

    return result.rows as unknown as ToolGroupSqlRow[];
  }

  /**
   * Calls per `(agent side, tool, bucket)` over the same tree as {@link loadToolGroups}. A
   * separate query, so that the jsonb sums there are not multiplied by the buckets.
   */
  private async loadToolActivity(
    rootIds: number[],
    rootBuckets: SQL,
  ): Promise<ToolActivitySqlRow[]> {
    const result = await this.db.execute(sql`
      WITH RECURSIVE ${descendantSessionsCte(sessionIdsArray(rootIds))},
      ${rootBuckets}
      SELECT
        (ds.depth = 0)  AS is_main,
        sts.tool_name   AS tool_name,
        rb.bucket       AS bucket,
        SUM(sts.calls)  AS calls
      FROM descendant_sessions ds
      JOIN root_buckets rb ON rb.root_id = ds.root_id
      JOIN session_tool_stats sts ON sts.session_id = ds.id
      GROUP BY 1, 2, 3
    `);

    return result.rows as unknown as ToolActivitySqlRow[];
  }

  /**
   * Reads per file category (and per bucket when `rootBuckets` is given) over the whole session
   * tree. `session_file_stats` holds one row set per team and one per user, so exactly one of
   * them is read, by the same rule as the timeline route: the team's in team view, else the
   * caller's own.
   */
  private async loadFileCategories(
    rootIds: number[],
    rootBuckets: SQL | null,
    scope: AnalyticsScope,
  ): Promise<FileCategorySqlRow[]> {
    const scopeFilter =
      scope.teamId !== undefined
        ? sql`sfs.team_id = ${scope.teamId}`
        : sql`sfs.user_id = ${scope.requesterUserId}`;

    const result = await this.db.execute(sql`
      WITH RECURSIVE ${descendantSessionsCte(sessionIdsArray(rootIds))}
      ${rootBuckets === null ? sql`` : sql`, ${rootBuckets}`}
      SELECT
        sfs.category_name    AS category_name,
        ${rootBuckets === null ? sql`0` : sql`rb.bucket`} AS bucket,
        SUM(sfs.file_count)  AS reads,
        SUM(sfs.byte_count)  AS chars
      FROM descendant_sessions ds
      ${rootBuckets === null ? sql`` : sql`JOIN root_buckets rb ON rb.root_id = ds.root_id`}
      JOIN session_file_stats sfs ON sfs.session_id = ds.id
      WHERE ${scopeFilter}
        AND sfs.file_count > 0
      GROUP BY 1, 2
    `);

    return result.rows as unknown as FileCategorySqlRow[];
  }
}

/**
 * The CTE `root_buckets(root_id, bucket)`. The buckets are computed here from Phase A's start
 * times: `sessions` has no start time, and joining `logs` again could repeat a root. Phase A
 * itself can return a root more than once (one row per matching log), so each root is kept once,
 * at its earliest start; a repeated root would double its calls.
 */
function rootBucketsCte(
  roots: ScopedRootSession[],
  axis: ActivityBuckets,
): SQL {
  const bucketByRoot = new Map<number, number>();
  for (const root of roots) {
    const bucket = activityBucketIndex(axis, root.startTime);
    const known = bucketByRoot.get(root.sessionRowId);
    if (known === undefined || bucket < known) {
      bucketByRoot.set(root.sessionRowId, bucket);
    }
  }
  const ids = `{${[...bucketByRoot.keys()].join(',')}}`;
  const buckets = `{${[...bucketByRoot.values()].join(',')}}`;
  return sql`root_buckets AS (
    SELECT root_id, bucket
    FROM unnest(${ids}::bigint[], ${buckets}::int[]) AS rb(root_id, bucket)
  )`;
}

// --- Pure assembly (exported for the algorithm test) -------------------------------------

function emptyResponse(axis: ActivityBuckets | null): ToolAnalyticsResponse {
  return {
    tools: [],
    mainAgent: [],
    subAgent: [],
    mcpServers: [],
    totalCalls: 0,
    parallelBatchCalls: 0,
    fileCategories: [],
    ...(axis === null ? {} : { activityBuckets: axis }),
  };
}

/**
 * Folds the SQL groups into the three ranked tables plus the MCP-per-server rollup.
 *
 * `tools` is the combined ranking, `mainAgent`/`subAgent` the same rows split by agent side.
 * Every median here is interpolated from a bucket histogram, so all three tables are flagged
 * `durationApproximate: true` — per-session medians cannot be averaged, and session scope
 * computes its exact median client-side instead.
 *
 * With `activity` every row also gets its calls per bucket, see the algorithm doc
 * `usage-activity-buckets.md`.
 */
export function buildToolAnalytics(
  groups: ToolGroupSqlRow[],
  activity: ToolActivity | null,
): ToolAnalyticsResponse {
  const combined = new Map<string, ToolAccumulator>();
  const main = new Map<string, ToolAccumulator>();
  const sub = new Map<string, ToolAccumulator>();

  for (const group of groups) {
    const side = group.is_main ? main : sub;
    accumulate(combined, group, activity);
    accumulate(side, group, activity);
  }
  for (const row of activity?.rows ?? []) {
    const calls = num(row.calls);
    for (const table of [combined, row.is_main ? main : sub]) {
      const buckets = table.get(row.tool_name)?.activity;
      if (buckets) buckets[row.bucket] += calls;
    }
  }

  const tools = rank(combined);
  const totalCalls = tools.reduce((sum, row) => sum + row.calls, 0);
  const parallelBatchCalls = tools.reduce(
    (sum, row) => sum + row.parallelBatchCalls,
    0,
  );

  return {
    tools,
    mainAgent: rank(main),
    subAgent: rank(sub),
    mcpServers: rollupMcpServers(tools),
    totalCalls,
    parallelBatchCalls,
  };
}

function accumulate(
  target: Map<string, ToolAccumulator>,
  group: ToolGroupSqlRow,
  activity: ToolActivity | null,
): void {
  let acc = target.get(group.tool_name);
  if (acc === undefined) {
    acc = {
      tool: group.tool_name,
      calls: 0,
      failures: 0,
      unresolved: 0,
      durationCoveredCalls: 0,
      durationMsTotal: 0,
      durationMaxMs: 0,
      parallelBatchCalls: 0,
      histogram: new Array<number>(DURATION_BUCKET_COUNT).fill(0),
      bySource: emptyDurationBySource(),
      activity:
        activity === null
          ? null
          : new Array<number>(activity.axis.count).fill(0),
    };
    target.set(group.tool_name, acc);
  }

  acc.calls += num(group.calls);
  acc.failures += num(group.failures);
  acc.unresolved += num(group.unresolved);
  acc.durationCoveredCalls += num(group.covered);
  acc.durationMsTotal += num(group.total_ms);
  acc.durationMaxMs = Math.max(acc.durationMaxMs, num(group.max_ms));
  acc.parallelBatchCalls += num(group.parallel_calls);

  if (group.histogram !== null) {
    for (let i = 0; i < DURATION_BUCKET_COUNT; i++) {
      acc.histogram[i] += num(group.histogram[i]);
    }
  }
  if (group.by_source !== null) {
    for (const [key, value] of Object.entries(group.by_source)) {
      if (key in acc.bySource) {
        acc.bySource[key as DurationSource] += num(value);
      }
    }
  }
}

/** Ranked by call count descending, with the tool name as a stable tie-break. */
function rank(accumulators: Map<string, ToolAccumulator>): ToolAnalyticsRow[] {
  return [...accumulators.values()]
    .map(toRow)
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool));
}

function toRow(acc: ToolAccumulator): ToolAnalyticsRow {
  const successes = acc.calls - acc.failures - acc.unresolved;
  return {
    tool: acc.tool,
    mcpServer: mcpServerOfTool(acc.tool),
    calls: acc.calls,
    successes,
    failures: acc.failures,
    unresolved: acc.unresolved,
    failureRate: computeFailureRate(successes, acc.failures),
    durationCoveredCalls: acc.durationCoveredCalls,
    durationP50Ms:
      acc.durationCoveredCalls > 0
        ? interpolateHistogramPercentile(acc.histogram, 0.5)
        : null,
    durationMaxMs: acc.durationCoveredCalls > 0 ? acc.durationMaxMs : null,
    durationMeanMs:
      acc.durationCoveredCalls > 0
        ? acc.durationMsTotal / acc.durationCoveredCalls
        : null,
    durationApproximate: true,
    durationBySource: acc.bySource,
    parallelBatchCalls: acc.parallelBatchCalls,
    ...(acc.activity === null ? {} : { activity: acc.activity }),
  };
}

/** MCP tools additionally rolled up per server, derived from the `mcp__<server>__` prefix. */
function rollupMcpServers(rows: ToolAnalyticsRow[]): McpServerRow[] {
  const byServer = new Map<string, McpServerRow>();

  for (const row of rows) {
    if (row.mcpServer === null) continue;
    const entry = byServer.get(row.mcpServer) ?? {
      server: row.mcpServer,
      calls: 0,
      failures: 0,
      unresolved: 0,
    };
    entry.calls += row.calls;
    entry.failures += row.failures;
    entry.unresolved += row.unresolved;
    if (row.activity) {
      entry.activity = addActivity(entry.activity, row.activity);
    }
    byServer.set(row.mcpServer, entry);
  }

  return [...byServer.values()].sort(
    (a, b) => b.calls - a.calls || a.server.localeCompare(b.server),
  );
}

/** File categories ranked by reads, then by name; their totals are the sums of the buckets. */
export function buildFileCategories(
  rows: FileCategorySqlRow[],
  axis: ActivityBuckets | null,
): FileCategoryRow[] {
  const byCategory = new Map<string, FileCategoryRow>();

  for (const row of rows) {
    const reads = num(row.reads);
    const entry = byCategory.get(row.category_name) ?? {
      category: row.category_name,
      reads: 0,
      chars: 0,
      ...(axis === null
        ? {}
        : { activity: new Array<number>(axis.count).fill(0) }),
    };
    entry.reads += reads;
    entry.chars += num(row.chars);
    if (entry.activity) entry.activity[row.bucket] += reads;
    byCategory.set(row.category_name, entry);
  }

  return [...byCategory.values()].sort(
    (a, b) => b.reads - a.reads || a.category.localeCompare(b.category),
  );
}
