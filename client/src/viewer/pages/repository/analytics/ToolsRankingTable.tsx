/**
 * The Tools table of Usage Ranking: outcome split, duration statistics and coverage per tool,
 * sortable by every column but Activity. The caller passes the rows of the chosen agent scope.
 */
import { useMemo } from 'react';
import {
  SortableToolHead,
  sortToolRows,
  type ToolSort,
  type ToolSortKey,
} from './ToolAnalyticsSort';
import { ActivityCell, ActivityHead } from './UsageRankingParts';
import { Badge } from '@/ui/badge';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip';
import {
  formatCount,
  formatCountOrDash,
  formatCoverage,
  formatDurationSources,
  formatSuccessRate,
  formatToolDuration,
  NO_VALUE,
} from '@/lib/usage-analytics-format';
import type {
  ActivityBuckets,
  ToolAnalyticsRow,
} from '../../../../models/repositories';

export function ToolsRankingTable({
  rows,
  buckets,
  sort,
  onSort,
}: {
  rows: ToolAnalyticsRow[];
  buckets: ActivityBuckets | undefined;
  sort: ToolSort;
  onSort: (key: ToolSortKey) => void;
}) {
  const sortedRows = useMemo(() => sortToolRows(rows, sort), [rows, sort]);
  const sortProps = { sort, onSort };

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableToolHead
              {...sortProps}
              sortKey="tool"
              label="Tool"
              align="left"
            />
            <SortableToolHead {...sortProps} sortKey="calls" label="Calls" />
            <SortableToolHead
              {...sortProps}
              sortKey="successRate"
              label="Success rate"
            />
            <SortableToolHead
              {...sortProps}
              sortKey="failures"
              label="Failures"
            />
            <SortableToolHead
              {...sortProps}
              sortKey="unresolved"
              label="Unresolved"
              tip="No matching tool result, or the call was rejected / permission-denied / interrupted. Excluded from the success-rate denominator — these say nothing about the tool."
            />
            <SortableToolHead
              {...sortProps}
              sortKey="median"
              label="Median"
              tip="Interpolated from fixed duration buckets at repository scope, so it is marked ≈. The session Usage tab shows an exact median."
            />
            <SortableToolHead {...sortProps} sortKey="max" label="Max" />
            <SortableToolHead
              {...sortProps}
              sortKey="coverage"
              label="Duration coverage"
              align="left"
              tip="How many of this tool's calls had a measurable duration, out of its total calls — some call records carry no timing data, so the stats to the left may be based on only part of the total."
            />
            {buckets && <ActivityHead unit="calls" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedRows.map((row) => (
            <TableRow key={row.tool}>
              <TableCell className="font-mono text-xs">
                <span className="flex flex-wrap items-center gap-1.5">
                  {/* Own element so the name is addressable on its own —
                            the badges beside it are part of the same cell. */}
                  <span>{row.tool}</span>
                  {row.mcpServer !== null && (
                    <Badge
                      variant="secondary"
                      className="text-[10px] font-normal"
                    >
                      {row.mcpServer}
                    </Badge>
                  )}
                  {row.parallelBatchCalls > 0 && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Badge
                          variant="outline"
                          className="text-[10px] font-normal"
                        >
                          overlapping
                        </Badge>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[320px]">
                        {formatCount(row.parallelBatchCalls)} of these calls
                        were issued in one batch and ran concurrently, so their
                        durations overlap in wall clock and must not be added
                        up.
                      </TooltipContent>
                    </Tooltip>
                  )}
                </span>
              </TableCell>
              <TableCell className="text-right font-mono">
                {formatCount(row.calls)}
              </TableCell>
              <TableCell className="text-right font-mono">
                {formatSuccessRate(row.failureRate)}
              </TableCell>
              <TableCell className="text-right font-mono">
                {formatCountOrDash(row.failures)}
              </TableCell>
              <TableCell className="text-right font-mono">
                {formatCountOrDash(row.unresolved)}
              </TableCell>
              <TableCell className="text-right font-mono">
                {formatToolDuration(row.durationP50Ms, row.durationApproximate)}
              </TableCell>
              <TableCell className="text-right font-mono">
                {formatToolDuration(row.durationMaxMs, false)}
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">
                {row.durationCoveredCalls > 0 ? (
                  <Tooltip>
                    <TooltipTrigger className="underline decoration-dotted">
                      {formatCoverage(row.durationCoveredCalls, row.calls)}
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[360px]">
                      Sources — {formatDurationSources(row.durationBySource)}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  NO_VALUE
                )}
              </TableCell>
              {buckets && (
                <ActivityCell
                  values={row.activity}
                  buckets={buckets}
                  unit="calls"
                />
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
