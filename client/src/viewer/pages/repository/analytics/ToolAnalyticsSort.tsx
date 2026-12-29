/**
 * Column sorting for the Tools table of Usage Ranking: click a header to sort by it (descending
 * first), click again to flip. Rows without a value (no resolved calls, no measured
 * duration) always sink to the bottom, whichever the direction.
 */
import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { TableHead } from '@/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip';
import type { ToolAnalyticsRow } from '../../../../models/repositories';

export type ToolSortKey =
  | 'tool'
  | 'calls'
  | 'successRate'
  | 'failures'
  | 'unresolved'
  | 'median'
  | 'max'
  | 'coverage';

export interface ToolSort {
  key: ToolSortKey;
  desc: boolean;
}

export const DEFAULT_TOOL_SORT: ToolSort = { key: 'calls', desc: true };

function sortValue(row: ToolAnalyticsRow, key: ToolSortKey): number | null {
  switch (key) {
    case 'calls':
      return row.calls;
    case 'successRate':
      return row.failureRate === null ? null : 1 - row.failureRate;
    case 'failures':
      return row.failures;
    case 'unresolved':
      return row.unresolved;
    case 'median':
      return row.durationP50Ms;
    case 'max':
      return row.durationMaxMs;
    case 'coverage':
      return row.calls > 0 ? row.durationCoveredCalls / row.calls : null;
    case 'tool':
      return null;
  }
}

export function sortToolRows(
  rows: ToolAnalyticsRow[],
  sort: ToolSort,
): ToolAnalyticsRow[] {
  const dir = sort.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (sort.key === 'tool') return a.tool.localeCompare(b.tool) * dir;
    const av = sortValue(a, sort.key);
    const bv = sortValue(b, sort.key);
    if (av === null && bv === null) return b.calls - a.calls;
    if (av === null) return 1;
    if (bv === null) return -1;
    if (av !== bv) return (av - bv) * dir;
    return b.calls - a.calls;
  });
}

export function nextToolSort(current: ToolSort, key: ToolSortKey): ToolSort {
  if (current.key === key) return { key, desc: !current.desc };
  // Text sorts A→Z first, numbers largest first.
  return { key, desc: key !== 'tool' };
}

/**
 * A header cell whose label is the sort button. With `tip`, the same button is also the
 * tooltip trigger (dotted underline), so hover explains and click sorts.
 */
export function SortableToolHead({
  sortKey,
  sort,
  onSort,
  label,
  tip,
  align = 'right',
}: {
  sortKey: ToolSortKey;
  sort: ToolSort;
  onSort: (key: ToolSortKey) => void;
  label: string;
  tip?: ReactNode;
  align?: 'left' | 'right';
}) {
  const active = sort.key === sortKey;
  const Arrow = sort.desc ? ArrowDown : ArrowUp;
  const button = (
    <button
      type="button"
      data-testid={`tool-analytics-sort-${sortKey}`}
      onClick={() => onSort(sortKey)}
      className={`inline-flex items-center gap-1 hover:text-foreground ${
        active ? 'text-foreground' : ''
      }`}
    >
      <span className={tip ? 'underline decoration-dotted' : undefined}>
        {label}
      </span>
      {active ? (
        <Arrow className="size-3" />
      ) : (
        <ArrowDown className="size-3 opacity-0 group-hover/head:opacity-40" />
      )}
    </button>
  );
  return (
    <TableHead
      className={`group/head ${align === 'right' ? 'text-right' : ''}`}
      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
    >
      {tip ? (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent className="max-w-[320px]">{tip}</TooltipContent>
        </Tooltip>
      ) : (
        button
      )}
    </TableHead>
  );
}
