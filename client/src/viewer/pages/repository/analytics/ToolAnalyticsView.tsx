/**
 * The Usage Ranking view (repository scope): every tool used, the MCP servers and the file
 * categories read, each ranked and with an activity chart over the selected range.
 *
 * Three deliberate display rules from the requirements:
 *  - the ranking population is EVERY `tool_use` block, including Read/Edit/Write/Glob/Skill
 *    and Task — not `log-parser.ts`'s SKIP set;
 *  - `unresolved` (no result, or rejected/permission-denied) is its own column and is excluded
 *    from the success-rate denominator, so an abandoned call never inflates a failure rate;
 *  - there is no summed "total tool time" anywhere — parallel batches overlap in wall clock,
 *    and rows containing such calls are badged instead.
 */
import { useState } from 'react';
import { FileCategoriesSection } from './FileCategoriesSection';
import { McpServersSection } from './McpServersSection';
import {
  DEFAULT_TOOL_SORT,
  nextToolSort,
  type ToolSort,
} from './ToolAnalyticsSort';
import { ToolsRankingTable } from './ToolsRankingTable';
import { TooltipProvider } from '@/ui/tooltip';
import { ToggleGroup, ToggleGroupItem } from '@/ui/toggle-group';
import { formatCount } from '@/lib/usage-analytics-format';
import type {
  ToolAnalyticsResponse,
  ToolAnalyticsRow,
} from '../../../../models/repositories';

type AgentScope = 'all' | 'main' | 'sub';

const AGENT_SCOPE_LABELS: { value: AgentScope; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'main', label: 'Main agent' },
  { value: 'sub', label: 'Sub-agents' },
];

function rowsForScope(
  data: ToolAnalyticsResponse,
  scope: AgentScope,
): ToolAnalyticsRow[] {
  if (scope === 'main') return data.mainAgent;
  if (scope === 'sub') return data.subAgent;
  return data.tools;
}

/** Per-chart empty block, per `docs/knowledgebase/ui-principles.md`. */
function NoToolActivity({ scope }: { scope: AgentScope }) {
  const what =
    scope === 'main'
      ? 'main-agent tool activity'
      : scope === 'sub'
        ? 'sub-agent tool activity'
        : 'tool activity';
  return (
    <div className="flex items-center justify-center h-40 text-sm text-muted-foreground border border-dashed rounded-md">
      No {what} in the selected range.
    </div>
  );
}

export function ToolAnalyticsView({ data }: { data: ToolAnalyticsResponse }) {
  const [scope, setScope] = useState<AgentScope>('all');
  const [sort, setSort] = useState<ToolSort>(DEFAULT_TOOL_SORT);
  const rows = rowsForScope(data, scope);

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-4" data-testid="tool-analytics-view">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <ToggleGroup
            type="single"
            value={scope}
            onValueChange={(v) => {
              if (v) setScope(v as AgentScope);
            }}
            className="shrink-0"
          >
            {AGENT_SCOPE_LABELS.map((opt) => (
              <ToggleGroupItem
                key={opt.value}
                value={opt.value}
                className="text-xs px-3"
              >
                {opt.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <div className="text-xs text-muted-foreground">
            {formatCount(data.totalCalls)} tool calls
            {data.parallelBatchCalls > 0 && (
              <>
                {' · '}
                {formatCount(data.parallelBatchCalls)} ran in an overlapping
                batch
              </>
            )}
          </div>
        </div>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Tools</h3>
          {rows.length === 0 ? (
            <NoToolActivity scope={scope} />
          ) : (
            <ToolsRankingTable
              rows={rows}
              buckets={data.activityBuckets}
              sort={sort}
              onSort={(key) => setSort((s) => nextToolSort(s, key))}
            />
          )}
        </section>

        <McpServersSection
          servers={data.mcpServers}
          buckets={data.activityBuckets}
        />
        <FileCategoriesSection
          categories={data.fileCategories ?? []}
          buckets={data.activityBuckets}
        />
      </div>
    </TooltipProvider>
  );
}
