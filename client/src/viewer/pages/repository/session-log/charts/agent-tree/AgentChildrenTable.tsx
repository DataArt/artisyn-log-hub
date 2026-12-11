import { ChevronRight } from 'lucide-react';
import { formatCost, formatDuration } from '@/lib/format';
import type { AgentNode } from '../chart-data';

interface Props {
  title: string;
  nodes: AgentNode[];
  /** Opens the clicked agent's own details. */
  onSelect: (node: AgentNode) => void;
}

/**
 * Child agents of a workflow run or a parallel group in the Agent Tree detail
 * modal: one clickable row per agent (name, cost, duration), numbers
 * right-aligned so the columns line up even when a name wraps.
 */
export function AgentChildrenTable({ title, nodes, onSelect }: Props) {
  return (
    <div>
      <div className="mb-1 text-xs text-muted-foreground">{title}</div>
      <div className="max-h-[50vh] overflow-y-auto rounded border border-border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th className="px-2 py-1 text-left font-normal">Agent</th>
              <th className="px-2 py-1 text-right font-normal">Cost</th>
              <th className="px-2 py-1 text-right font-normal">Duration</th>
              <th className="w-6" aria-hidden />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {nodes.map((child) => (
              <tr
                key={child.agentId}
                tabIndex={0}
                role="button"
                aria-label={`Open details of ${child.slug}`}
                data-testid="agent-tree-child-row"
                onClick={() => onSelect(child)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(child);
                  }
                }}
                className="cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
              >
                <td className="break-words px-2 py-1 font-mono text-foreground">
                  {child.slug}
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums text-muted-foreground">
                  {formatCost(child.totalCost)}
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums text-muted-foreground">
                  {formatDuration(child.totalDurationMs)}
                </td>
                <td className="pr-1 text-muted-foreground">
                  <ChevronRight className="size-3.5" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
