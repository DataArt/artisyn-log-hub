import { cn } from '@/lib/cn';
import { formatCost, formatDuration } from '@/lib/format';
import type { AgentNode } from '../chart-data';
import { CHART_TOOLTIP_CLASS } from '../chart-tooltip-class';
import { agentNodeEffort } from './agent-node-effort';

export interface TooltipInfo {
  node: AgentNode;
  x: number;
  y: number;
}

export function AgentTreeTooltip({ info }: { info: TooltipInfo }) {
  const { node } = info;
  const effort = agentNodeEffort(node);
  return (
    <div
      className={cn(CHART_TOOLTIP_CLASS, 'max-w-xs')}
      style={{ left: info.x + 12, top: info.y - 10 }}
    >
      {node.agentName && <div className="font-semibold">{node.agentName}</div>}
      <div className="mb-1 font-medium">{node.slug}</div>
      {node.isWorkflow ? (
        <>
          <div>Agents: {node.turnCount}</div>
          <div>Duration: {formatDuration(node.totalDurationMs)}</div>
        </>
      ) : node.isGroup ? (
        <>
          <div>Total cost: {formatCost(node.totalCost)}</div>
          <div>Total agents: {node.children.length}</div>
        </>
      ) : (
        <>
          {node.prompt && (
            <div className="mb-1 line-clamp-3 text-muted-foreground">
              {node.prompt}
            </div>
          )}
          {node.totalCost != null && node.totalCost > 0 && (
            <div>Cost: {formatCost(node.totalCost)}</div>
          )}
          <div>Duration: {formatDuration(node.totalDurationMs)}</div>
          {node.model && <div>Model: {node.model}</div>}
          {effort && (
            <>
              {effort.levels.map((l) => (
                <div key={l.effort} data-testid="agent-tree-tooltip-effort">
                  Effort: {l.effort}{' '}
                  <span className="text-muted-foreground">
                    ({l.defaultText}
                    {l.callsText ? ` · ${l.callsText}` : ''})
                  </span>
                </div>
              ))}
              <div data-testid="agent-tree-tooltip-effort-source">
                Source: {effort.source}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
