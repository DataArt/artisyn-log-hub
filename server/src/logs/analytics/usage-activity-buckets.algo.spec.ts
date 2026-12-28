/**
 * Table test for docs/knowledgebase/algorithms/usage-activity-buckets.md: the bucket axis, the
 * bucket of a session tree, and the per-bucket sums of the tool, MCP server and category rows.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import {
  buildFileCategories,
  buildToolAnalytics,
  type ToolActivitySqlRow,
  type ToolGroupSqlRow,
} from './tool-analytics.service';
import { activityAxis, activityBucketIndex } from './usage-activity-buckets';
import type { ActivityBuckets } from './usage-analytics.types';

type Input =
  | { kind: 'axis'; start: string; end: string }
  | { kind: 'index'; start: string; end: string; rootStart: string }
  | {
      kind: 'tables';
      count: number;
      calls: ['main' | 'sub', string, number, number][];
    }
  | {
      kind: 'categories';
      count: number;
      reads: [string, number, number, number][];
    };

const rows = loadExamples<Input, unknown>('usage-activity-buckets');

function axisOf(count: number): ActivityBuckets {
  return { start: '2026-03-01T00:00:00.000Z', bucketMs: 3_600_000, count };
}

/** The totals query's row for the calls of one tool on one agent side. */
function groupRow(row: ToolActivitySqlRow): ToolGroupSqlRow {
  return {
    is_main: row.is_main,
    tool_name: row.tool_name,
    calls: row.calls,
    failures: 0,
    unresolved: 0,
    covered: 0,
    total_ms: 0,
    max_ms: 0,
    parallel_calls: 0,
    histogram: null,
    by_source: null,
  };
}

function run(input: Input): unknown {
  switch (input.kind) {
    case 'axis':
      return activityAxis(new Date(input.start), new Date(input.end));
    case 'index':
      return activityBucketIndex(
        activityAxis(new Date(input.start), new Date(input.end)),
        input.rootStart,
      );
    case 'tables': {
      const activityRows = input.calls.map(
        ([side, tool, bucket, calls]): ToolActivitySqlRow => ({
          is_main: side === 'main',
          tool_name: tool,
          bucket,
          calls,
        }),
      );
      const result = buildToolAnalytics(activityRows.map(groupRow), {
        axis: axisOf(input.count),
        rows: activityRows,
      });
      const byTool = (table: { tool: string; activity?: number[] }[]) =>
        Object.fromEntries(table.map((r) => [r.tool, r.activity]));
      return {
        tools: byTool(result.tools),
        mainAgent: byTool(result.mainAgent),
        subAgent: byTool(result.subAgent),
        mcpServers: Object.fromEntries(
          result.mcpServers.map((r) => [r.server, r.activity]),
        ),
      };
    }
    case 'categories':
      return buildFileCategories(
        input.reads.map(([category, bucket, reads, chars]) => ({
          category_name: category,
          bucket,
          reads,
          chars,
        })),
        axisOf(input.count),
      );
  }
}

it.each(rows)('$id', ({ input, expected }) => {
  expect(run(input)).toEqual(expected);
});
