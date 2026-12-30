// F20 — analytics: timeline, work time, tools, tokens, productivity, active sessions, Claude
// versions (docs/qaa-overview/scenarios/05 §F20). Owner on R1, January 2026: the listed root
// sessions w1-s01 (10th), w1-s02 (11th, with its child w1-s03) and w1-s04 (12th).
//
// Token and line totals cover the session TREE (root + sub-agent children); work time and
// turns are the root's own (sub-agents run inside the root's wall-clock span).
import type { ContractFamily, ReadSpec } from '../types';
import {
  listedRootsSql,
  treeCostSql,
  treeCostWithOtelSubagentsSql,
} from './oracle-sql';

export const MONTH = { startDate: '2026-01-01', endDate: '2026-01-31' };

/**
 * `roots`: the listed root sessions of repo `$1` started in January 2026; `tree`: every member
 * (root and sub-agent children) of each root's tree, tagged with `root_id`.
 */
export const ROOTS_AND_TREES = `
  WITH RECURSIVE roots AS (SELECT * FROM ${listedRootsSql('$1')} r
                            WHERE r.start_time >= '2026-01-01' AND r.start_time < '2026-02-01'),
       tree AS (SELECT r.id AS root_id, r.id, r.session_id FROM roots r
                UNION ALL
                SELECT t.root_id, c.id, c.session_id
                  FROM sessions c JOIN tree t ON c.parent_session_id = t.session_id)`;

/** `tools` of repo `$1` in January, per tool over the trees. */
export const TOOLS_READ: ReadSpec = {
  sql: `${ROOTS_AND_TREES}
        SELECT ts.tool_name, sum(ts.calls) AS calls, sum(ts.failures) AS failures,
               sum(ts.unresolved) AS unresolved,
               sum(ts.calls - ts.failures - ts.unresolved) AS successes,
               sum(ts.duration_covered_calls) AS covered, max(ts.duration_ms_max) AS max_ms,
               sum(ts.parallel_batch_calls) AS parallel
          FROM tree t JOIN session_tool_stats ts ON ts.session_id = t.id
         GROUP BY ts.tool_name`,
  args: ['@R1.id'],
  shape: 'array',
  path: 'tools',
  sortBy: 'tool',
  fields: {
    tool: 'tool_name',
    calls: { col: 'calls', as: 'number' },
    successes: { col: 'successes', as: 'number' },
    failures: { col: 'failures', as: 'number' },
    unresolved: { col: 'unresolved', as: 'number' },
    durationCoveredCalls: { col: 'covered', as: 'number' },
    durationMaxMs: { col: 'max_ms', as: 'number' },
    parallelBatchCalls: { col: 'parallel', as: 'number' },
  },
};

/** Zero-based 8 h bucket of January in which the root `r` started. */
const ACTIVITY_BUCKET =
  "floor(extract(epoch FROM r.start_time - timestamptz '2026-01-01 00:00Z') / 28800)";

/** The 90 sums of `value` per bucket as a JSON array; `rows` has the columns `bucket`, `value`. */
function activitySql(rows: string): string {
  return `(SELECT jsonb_agg(coalesce((SELECT sum(x.value) FROM (${rows}) x WHERE x.bucket = b), 0)
                           ORDER BY b)
            FROM generate_series(0, 89) b)`;
}

/** File reads per category over the trees, from the rows of one owner (`scope`: a filter on `f`). */
export function fileCategoriesSql(scope: string): string {
  return `${ROOTS_AND_TREES}
        SELECT f.category_name, sum(f.file_count) AS reads, sum(f.byte_count) AS chars,
               ${activitySql(`SELECT ${ACTIVITY_BUCKET} AS bucket, f2.file_count AS value
                                FROM roots r JOIN tree t2 ON t2.root_id = r.id
                                JOIN session_file_stats f2 ON f2.session_id = t2.id
                               WHERE f2.category_name = f.category_name
                                 AND f2.team_id IS NOT DISTINCT FROM f.team_id
                                 AND f2.user_id IS NOT DISTINCT FROM f.user_id`)} AS activity
          FROM tree t JOIN session_file_stats f ON f.session_id = t.id
         WHERE ${scope}
         GROUP BY f.category_name, f.team_id, f.user_id
         ORDER BY reads DESC, f.category_name`;
}

export const f20Analytics: ContractFamily = {
  id: 'F20',
  name: 'analytics',
  cases: [
    {
      id: 'F20-timeline',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, r.start_time, r.end_time, r.first_prompt, r.git_branch,
                     (SELECT email FROM users WHERE id = r.user_id) AS user_email,
                     NULL::text AS grp,
                     ss.work_time_ms, ${treeCostSql('r.id')} AS total_cost,
                     '[]'::jsonb AS unpriced_models,
                     ss.files_edited_written, ss.cache_read_tokens, ss.cache_write_tokens,
                     (SELECT sum(k.lines_changed) FROM tree t JOIN session_stats k ON k.session_id = t.id
                       WHERE t.root_id = r.id) AS lines_changed,
                     (SELECT sum(k.lines_added) FROM tree t JOIN session_stats k ON k.session_id = t.id
                       WHERE t.root_id = r.id) AS lines_added,
                     (SELECT sum(k.lines_removed) FROM tree t JOIN session_stats k ON k.session_id = t.id
                       WHERE t.root_id = r.id) AS lines_removed,
                     (SELECT jsonb_array_length(c.body) FROM logs c
                       WHERE c.session_id = r.id AND c.log_type = 'claude') AS log_lines,
                     coalesce((SELECT jsonb_object_agg(f.category_name,
                                        jsonb_build_object('files', f.file_count, 'bytes', f.byte_count))
                                 FROM session_file_stats f
                                WHERE f.session_id = r.id AND f.user_id = $2 AND f.team_id IS NULL),
                              '{}'::jsonb) AS file_stats,
                     EXISTS (SELECT 1 FROM user_favorite_sessions fs
                              WHERE fs.session_id = r.id AND fs.user_id = $2) AS is_favorite
                FROM roots r JOIN session_stats ss ON ss.session_id = r.id
               ORDER BY r.start_time`,
        args: ['@R1.id', '@owner.id'],
        shape: 'array',
        fields: {
          sessionId: 'session_id',
          startTime: { col: 'start_time', as: 'iso' },
          endTime: { col: 'end_time', as: 'iso' },
          firstPrompt: 'first_prompt',
          gitBranch: 'git_branch',
          userEmail: 'user_email',
          group: 'grp',
          workTimeMs: { col: 'work_time_ms', as: 'number' },
          totalCost: { col: 'total_cost', as: 'numeric' },
          unpricedModels: { col: 'unpriced_models', as: 'json' },
          filesEditedWritten: 'files_edited_written',
          linesChanged: { col: 'lines_changed', as: 'number' },
          linesAdded: { col: 'lines_added', as: 'number' },
          linesRemoved: { col: 'lines_removed', as: 'number' },
          logLineCount: 'log_lines',
          fileStatsByCategory: { col: 'file_stats', as: 'json' },
          cacheReadTokens: { col: 'cache_read_tokens', as: 'number' },
          cacheWriteTokens: { col: 'cache_write_tokens', as: 'number' },
          isFavorite: 'is_favorite',
        },
      },
    },
    {
      id: 'F20-timeline-group-by-user',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'user' },
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, (SELECT email FROM users WHERE id = r.user_id) AS grp
                FROM roots r ORDER BY r.start_time`,
        args: ['@R1.id'],
        shape: 'array',
        fields: { sessionId: 'session_id', group: 'grp' },
      },
    },
    {
      // 2026-11-24 otel-session-tags: `tag=jira` (any value) keeps the roots holding the key —
      // s01 and s04, not the untagged-by-jira s02.
      id: 'F20-timeline-tag-filter',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, tag: 'jira' },
      expect: { status: 200, minRows: 2 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, ${treeCostSql('r.id')} AS total_cost
                FROM roots r
               WHERE EXISTS (SELECT 1 FROM session_tags st
                              WHERE st.session_id = r.id AND st.key = 'jira')
               ORDER BY r.start_time`,
        args: ['@R1.id'],
        shape: 'array',
        fields: {
          sessionId: 'session_id',
          totalCost: { col: 'total_cost', as: 'numeric' },
        },
      },
    },
    {
      // `groupBy=tag:<key>` fans out: s02 holds feature=billing AND feature=checkout, so it is
      // one full row per value (values in order); a root without the key would be `__untagged__`.
      id: 'F20-timeline-group-by-tag',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'tag:feature' },
      expect: { status: 200, minRows: 4 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, coalesce(v.value, '__untagged__') AS grp,
                     ${treeCostSql('r.id')} AS total_cost
                FROM roots r
                LEFT JOIN LATERAL (SELECT DISTINCT st.value FROM session_tags st
                                    WHERE st.session_id = r.id AND st.key = 'feature') v ON true
               ORDER BY r.start_time, v.value`,
        args: ['@R1.id'],
        shape: 'array',
        fields: {
          sessionId: 'session_id',
          group: 'grp',
          totalCost: { col: 'total_cost', as: 'numeric' },
        },
      },
    },
    {
      // A root without the grouped key lands in `__untagged__` (s02 has no jira tag).
      id: 'F20-timeline-group-by-tag-untagged',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'tag:jira' },
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `SELECT * FROM (VALUES ('w1-s01-plain', 'ARR-1'), ('w1-s02-parent', '__untagged__'),
                                    ('w1-s04-favorite', 'ARR-2')) AS g(session_id, grp)`,
        shape: 'array',
        fields: { sessionId: 'session_id', group: 'grp' },
      },
    },
    {
      // The same key grouped and filtered is refused, as for `attr:`.
      id: 'F20-timeline-group-by-tag-conflict',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'tag:feature', tag: 'feature:billing' },
      expect: { status: 400 },
    },
    {
      // 2026-12-11 effort-level-per-call: `groupBy=effort` returns each root once per level it
      // ran at. No world transcript reports a level, so each root is one not-reported row
      // (group null) holding its whole unsplit figures — the per-level rows sum to the
      // unsplit row — and flagged as a non-additive session count.
      id: 'F20-timeline-group-by-effort',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'effort' },
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, NULL::text AS grp, true AS non_additive,
                     ${treeCostSql('r.id')} AS total_cost,
                     ss.work_time_ms, ss.cache_read_tokens, ss.cache_write_tokens
                FROM roots r JOIN session_stats ss ON ss.session_id = r.id
               ORDER BY r.start_time`,
        args: ['@R1.id'],
        shape: 'array',
        fields: {
          sessionId: 'session_id',
          group: 'grp',
          groupLabel: 'grp',
          sessionCountNonAdditive: 'non_additive',
          totalCost: { col: 'total_cost', as: 'numeric' },
          workTimeMs: { col: 'work_time_ms', as: 'number' },
          cacheReadTokens: { col: 'cache_read_tokens', as: 'number' },
          cacheWriteTokens: { col: 'cache_write_tokens', as: 'number' },
        },
      },
    },
    {
      // `effort=none` keeps the roots whose dominant level is "not reported" — every world
      // root (no level recorded) — each returned whole.
      id: 'F20-timeline-effort-filter-none',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, effort: 'none' },
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, ${treeCostSql('r.id')} AS total_cost
                FROM roots r ORDER BY r.start_time`,
        args: ['@R1.id'],
        shape: 'array',
        fields: {
          sessionId: 'session_id',
          totalCost: { col: 'total_cost', as: 'numeric' },
        },
      },
    },
    {
      // `effort=high` keeps no world root (none ran at a recorded level), also combined with
      // `groupBy=effort` — which, unlike branch/user, is allowed.
      id: 'F20-timeline-effort-filter-high',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'effort', effort: 'high' },
      expect: { status: 200 },
      read: {
        sql: `SELECT NULL::text AS session_id WHERE false`,
        shape: 'array',
        fields: { sessionId: 'session_id' },
      },
    },
    {
      // An empty `effort=` value is refused.
      id: 'F20-timeline-effort-filter-empty',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, effort: '' },
      expect: { status: 400 },
    },
    {
      // FR-6 (2026-11-03 otel-cost-attribution): Rtwins' old-CC root w1-s12 (16th) counts its
      // sub-agent at the OTEL cost (0.37 USD); the new-CC root w1-s14 (17th) keeps the
      // transcript (0.18 USD). See F17's FR-6 rows for the world.
      id: 'F20-timeline-subagent-otel-cost',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'owner',
      params: { repoId: '@Rtwins.id' },
      query: MONTH,
      expect: { status: 200, minRows: 2 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, ${treeCostWithOtelSubagentsSql('r.id')} AS total_cost
                FROM roots r ORDER BY r.start_time`,
        args: ['@Rtwins.id'],
        shape: 'array',
        fields: {
          sessionId: 'session_id',
          totalCost: { col: 'total_cost', as: 'numeric' },
        },
      },
    },
    {
      id: 'F20-timeline-outsider',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 404 },
    },
    {
      // Minutes of listed-root wall-clock time per UTC day, every day of the range (zero-filled).
      id: 'F20-work-time',
      route: 'GET /api/v1/repositories/:repoId/analytics/work-time',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200, minRows: 31 },
      read: {
        sql: `WITH roots AS (SELECT * FROM ${listedRootsSql('$1')} r),
                   days AS (SELECT generate_series(timestamptz '2026-01-01 00:00Z',
                                                   timestamptz '2026-01-31 00:00Z',
                                                   interval '1 day') AS day)
              SELECT d.day, NULL::text AS grp,
                     coalesce((SELECT sum(extract(epoch FROM
                                        least(r.end_time, d.day + interval '1 day')
                                        - greatest(r.start_time, d.day)) / 60)
                                 FROM roots r
                                WHERE r.start_time < d.day + interval '1 day'
                                  AND r.end_time > d.day), 0) AS minutes
                FROM days d ORDER BY d.day`,
        args: ['@R1.id'],
        shape: 'array',
        fields: {
          day: { col: 'day', as: 'iso' },
          group: 'grp',
          workTimeMinutes: { col: 'minutes', as: 'numeric' },
        },
        strict: true,
      },
    },
    {
      id: 'F20-work-time-bad-group',
      route: 'GET /api/v1/repositories/:repoId/analytics/work-time',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, groupBy: 'planet' },
      expect: { status: 400 },
    },
    {
      // Per tool over the trees: successes = calls - failures - unresolved. Percentiles and
      // means come from the duration histogram (algorithm) and are not compared.
      id: 'F20-tools',
      route: 'GET /api/v1/repositories/:repoId/analytics/tools',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: {
        status: 200,
        minRows: 3,
        bodyMatches: { totalCalls: 4, parallelBatchCalls: 0 },
      },
      read: TOOLS_READ,
    },
    {
      // 30 days = 720 h: buckets of ceil(7.2) = 8 h, 90 of them. A tree counts in the bucket of
      // its root's start.
      id: 'F20-tools-activity',
      route: 'GET /api/v1/repositories/:repoId/analytics/tools',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: {
        status: 200,
        minRows: 3,
        bodyMatches: {
          activityBuckets: {
            start: '2026-01-01T00:00:00.000Z',
            bucketMs: 28_800_000,
            count: 90,
          },
        },
      },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT ts.tool_name,
                     ${activitySql(`SELECT ${ACTIVITY_BUCKET} AS bucket, ts2.calls AS value
                                      FROM roots r JOIN tree t2 ON t2.root_id = r.id
                                      JOIN session_tool_stats ts2 ON ts2.session_id = t2.id
                                     WHERE ts2.tool_name = ts.tool_name`)} AS activity
                FROM tree t JOIN session_tool_stats ts ON ts.session_id = t.id
               GROUP BY ts.tool_name`,
        args: ['@R1.id'],
        shape: 'array',
        path: 'tools',
        sortBy: 'tool',
        fields: {
          tool: 'tool_name',
          activity: { col: 'activity', as: 'json' },
        },
      },
    },
    {
      // Personal view: the caller's own rows, the most read category first. Source was read by
      // the sub-agent s03 only.
      id: 'F20-tools-file-categories',
      route: 'GET /api/v1/repositories/:repoId/analytics/tools',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200, minRows: 2 },
      read: {
        sql: fileCategoriesSql('f.user_id = $2 AND f.team_id IS NULL'),
        args: ['@R1.id', '@owner.id'],
        shape: 'array',
        path: 'fileCategories',
        fields: {
          category: 'category_name',
          reads: { col: 'reads', as: 'number' },
          chars: { col: 'chars', as: 'number' },
          activity: { col: 'activity', as: 'json' },
        },
        strict: true,
      },
    },
    {
      // Team view: the rows of the team's own categories, none of the caller's.
      id: 'F20-tools-file-categories-team',
      route: 'GET /api/v1/repositories/:repoId/analytics/tools',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, teamId: '@T1.id' },
      expect: { status: 200, minRows: 1 },
      read: {
        sql: fileCategoriesSql('f.team_id = $2'),
        args: ['@R1.id', '@T1.id'],
        shape: 'array',
        path: 'fileCategories',
        fields: {
          category: 'category_name',
          reads: { col: 'reads', as: 'number' },
          chars: { col: 'chars', as: 'number' },
          activity: { col: 'activity', as: 'json' },
        },
        strict: true,
      },
    },
    {
      // No session in the period: empty tables, the axis is still there.
      id: 'F20-tools-empty',
      route: 'GET /api/v1/repositories/:repoId/analytics/tools',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { startDate: '2020-01-01', endDate: '2020-01-31' },
      expect: {
        status: 200,
        bodyMatches: {
          tools: [],
          fileCategories: [],
          activityBuckets: {
            start: '2020-01-01T00:00:00.000Z',
            bucketMs: 28_800_000,
            count: 90,
          },
        },
      },
      noDb: true,
    },
    {
      id: 'F20-tokens-totals',
      route: 'GET /api/v1/repositories/:repoId/analytics/tokens',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT sum(k.input_tokens) AS input, sum(k.output_tokens) AS output,
                     sum(k.cache_read_tokens) AS cache_read, sum(k.cache_write_tokens) AS cache_write,
                     sum(k.cache_write_5m_tokens) AS w5m, sum(k.cache_write_1h_tokens) AS w1h
                FROM tree t JOIN session_stats k ON k.session_id = t.id`,
        args: ['@R1.id'],
        shape: 'object',
        path: 'totals',
        fields: {
          input: { col: 'input', as: 'number' },
          output: { col: 'output', as: 'number' },
          cacheRead: { col: 'cache_read', as: 'number' },
          cacheCreation: { col: 'cache_write', as: 'number' },
          cacheWrite5m: { col: 'w5m', as: 'number' },
          cacheWrite1h: { col: 'w1h', as: 'number' },
        },
        strict: true,
      },
    },
    {
      id: 'F20-tokens-buckets',
      route: 'GET /api/v1/repositories/:repoId/analytics/tokens',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT to_char(r.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS bucket,
                     sum(k.input_tokens) AS input, sum(k.output_tokens) AS output,
                     sum(k.cache_read_tokens) AS cache_read, sum(k.cache_write_tokens) AS cache_write,
                     sum(k.cache_write_5m_tokens) AS w5m, sum(k.cache_write_1h_tokens) AS w1h
                FROM roots r JOIN tree t ON t.root_id = r.id
                JOIN session_stats k ON k.session_id = t.id
               GROUP BY 1 ORDER BY 1`,
        args: ['@R1.id'],
        shape: 'array',
        path: 'buckets',
        fields: {
          bucket: 'bucket',
          input: { col: 'input', as: 'number' },
          output: { col: 'output', as: 'number' },
          cacheRead: { col: 'cache_read', as: 'number' },
          cacheCreation: { col: 'cache_write', as: 'number' },
          cacheWrite5m: { col: 'w5m', as: 'number' },
          cacheWrite1h: { col: 'w1h', as: 'number' },
        },
        strict: true,
      },
    },
    {
      id: 'F20-productivity',
      route: 'GET /api/v1/repositories/:repoId/analytics/productivity',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT sum(k.lines_added) AS added, sum(k.lines_removed) AS removed,
                     sum(k.commit_count) AS commits, sum(k.pr_count) AS prs,
                     sum(k.diff_lines_covered_calls) AS covered,
                     sum(k.diff_lines_total_calls) AS total,
                     sum(k.shell_calls) AS shell_calls,
                     sum(k.shell_change_calls) AS shell_change_calls,
                     sum(k.shell_lines_added) AS shell_added,
                     sum(k.shell_lines_removed) AS shell_removed,
                     sum(k.shell_files_without_lines) AS shell_files
                FROM tree t JOIN session_stats k ON k.session_id = t.id`,
        args: ['@R1.id'],
        shape: 'object',
        path: 'totals',
        fields: {
          linesAdded: { col: 'added', as: 'number' },
          linesRemoved: { col: 'removed', as: 'number' },
          commits: { col: 'commits', as: 'number' },
          pullRequests: { col: 'prs', as: 'number' },
          diffCoveredCalls: { col: 'covered', as: 'number' },
          shellCalls: { col: 'shell_calls', as: 'number' },
          shellChangeCalls: { col: 'shell_change_calls', as: 'number' },
          shellLinesAdded: { col: 'shell_added', as: 'number' },
          shellLinesRemoved: { col: 'shell_removed', as: 'number' },
          shellFilesWithoutLines: { col: 'shell_files', as: 'number' },
          diffTotalCalls: { col: 'total', as: 'number' },
        },
        strict: true,
      },
    },
    {
      id: 'F20-productivity-buckets',
      route: 'GET /api/v1/repositories/:repoId/analytics/productivity',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200, minRows: 3 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT to_char(r.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS bucket,
                     sum(k.lines_added) AS added, sum(k.lines_removed) AS removed,
                     sum(k.commit_count) AS commits, sum(k.pr_count) AS prs
                FROM roots r JOIN tree t ON t.root_id = r.id
                JOIN session_stats k ON k.session_id = t.id
               GROUP BY 1 ORDER BY 1`,
        args: ['@R1.id'],
        shape: 'array',
        path: 'buckets',
        fields: {
          bucket: 'bucket',
          linesAdded: { col: 'added', as: 'number' },
          linesRemoved: { col: 'removed', as: 'number' },
          commits: { col: 'commits', as: 'number' },
          pullRequests: { col: 'prs', as: 'number' },
        },
        strict: true,
      },
    },
    {
      // Newest activity first. Tokens and lines cover the tree; work time and turns the root.
      id: 'F20-active-sessions',
      route: 'GET /api/v1/repositories/:repoId/analytics/active-sessions',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: {
        status: 200,
        minRows: 3,
        bodyMatches: { limit: 100, truncated: false },
      },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.session_id, r.first_prompt, r.git_branch, r.end_time,
                     (SELECT email FROM users WHERE id = r.user_id) AS user_email,
                     ss.work_time_ms, ss.turn_count, ${treeCostSql('r.id')} AS total_cost,
                     CASE WHEN ${treeCostSql('r.id')} IS NULL THEN 'unknown-model' END
                       AS cost_unavailable_reason,
                     CASE WHEN ${treeCostSql('r.id')} IS NULL THEN jsonb_build_array(ss.model)
                          ELSE '[]'::jsonb END AS unpriced_models,
                     (SELECT sum(k.input_tokens + k.output_tokens + k.cache_read_tokens
                                 + k.cache_write_tokens)
                        FROM tree t JOIN session_stats k ON k.session_id = t.id
                       WHERE t.root_id = r.id) AS tokens,
                     (SELECT coalesce(sum(ts.calls), 0)
                        FROM tree t JOIN session_tool_stats ts ON ts.session_id = t.id
                       WHERE t.root_id = r.id) AS tool_calls,
                     (SELECT ts.tool_name
                        FROM tree t JOIN session_tool_stats ts ON ts.session_id = t.id
                       WHERE t.root_id = r.id ORDER BY ts.calls DESC, ts.tool_name LIMIT 1) AS top_tool,
                     (SELECT sum(k.lines_added) FROM tree t JOIN session_stats k ON k.session_id = t.id
                       WHERE t.root_id = r.id) AS added,
                     (SELECT sum(k.lines_removed) FROM tree t JOIN session_stats k ON k.session_id = t.id
                       WHERE t.root_id = r.id) AS removed
                FROM roots r JOIN session_stats ss ON ss.session_id = r.id
               ORDER BY r.end_time DESC`,
        args: ['@R1.id'],
        shape: 'array',
        path: 'sessions',
        fields: {
          sessionId: 'session_id',
          firstPrompt: 'first_prompt',
          userEmail: 'user_email',
          gitBranch: 'git_branch',
          lastActivity: { col: 'end_time', as: 'iso' },
          workTimeMs: { col: 'work_time_ms', as: 'number' },
          turns: 'turn_count',
          totalTokens: { col: 'tokens', as: 'number' },
          totalCost: { col: 'total_cost', as: 'numeric' },
          unpricedModels: { col: 'unpriced_models', as: 'json' },
          costUnavailableReason: 'cost_unavailable_reason',
          toolCalls: { col: 'tool_calls', as: 'number' },
          linesAdded: { col: 'added', as: 'number' },
          linesRemoved: { col: 'removed', as: 'number' },
          topTool: 'top_tool',
        },
        strict: true,
      },
    },
    {
      // `limit` caps the list and flags the cut.
      id: 'F20-active-sessions-limit',
      route: 'GET /api/v1/repositories/:repoId/analytics/active-sessions',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { ...MONTH, limit: 1 },
      expect: {
        status: 200,
        minRows: 1,
        bodyMatches: { limit: 1, truncated: true },
      },
      read: {
        sql: `SELECT 'w1-s04-favorite' AS session_id`,
        shape: 'array',
        path: 'sessions',
        fields: { sessionId: 'session_id' },
      },
    },
    {
      // Sessions on a Claude version older than the stable one known at the time count as
      // outdated; the world's 2.1.99 never is.
      id: 'F20-claude-versions',
      route: 'GET /api/v1/repositories/:repoId/analytics/claude-versions',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 200, minRows: 1 },
      read: {
        sql: `${ROOTS_AND_TREES}
              SELECT r.user_id, u.email, count(*) AS checked, 0 AS outdated
                FROM roots r JOIN users u ON u.id = r.user_id
                JOIN session_stats ss ON ss.session_id = r.id
               WHERE coalesce(ss.claude_version, ss.claude_version_otel) IS NOT NULL
               GROUP BY r.user_id, u.email`,
        args: ['@R1.id'],
        shape: 'array',
        path: 'rows',
        fields: {
          userId: 'user_id',
          userEmail: 'email',
          sessionsChecked: { col: 'checked', as: 'number' },
          outdatedSessions: 'outdated',
        },
        strict: true,
      },
    },
    {
      id: 'F20-claude-versions-outsider',
      route: 'GET /api/v1/repositories/:repoId/analytics/claude-versions',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 404 },
    },
    {
      // The admin role grants no data access (2026-10-21-private-repo-visibility).
      id: 'F20-timeline-admin',
      route: 'GET /api/v1/repositories/:repoId/analytics/timeline',
      actor: 'admin',
      params: { repoId: '@R1.id' },
      query: MONTH,
      expect: { status: 404 },
    },
  ],
};
