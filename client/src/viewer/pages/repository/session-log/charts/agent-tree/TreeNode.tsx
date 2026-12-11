import { Bot, GitBranch, MessageSquare, Zap } from 'lucide-react';
import { modelColor } from '@/lib/chart-colors';
import { cn } from '@/lib/cn';
import {
  formatCost,
  formatDuration,
  shortModelName,
  truncate,
} from '@/lib/format';
import { isAboveDefault } from '@loghub/pricing';
import { EffortBars } from '@/components/EffortIcon';
import type { AgentNode } from '../chart-data';
import { dominantReportedLevel } from '../../effort';
import { GROUP_PAD, type LayoutNode, NODE_HEIGHT, NODE_WIDTH } from './layout';

const ICON_SIZE = 11;

function NodeIcon({ node }: { node: AgentNode }) {
  if (node.agentId === 'main') return <MessageSquare size={ICON_SIZE} />;
  if (node.isWorkflow) return <Zap size={ICON_SIZE} />;
  if (node.isGroup) return <GitBranch size={ICON_SIZE} />;
  return <Bot size={ICON_SIZE} />;
}

/** Cards a parent draws connectors to: its children, with groups replaced by their members. */
function connectionTargets(children: LayoutNode[]): LayoutNode[] {
  return children.flatMap((c) =>
    c.node.isGroup ? connectionTargets(c.children) : [c],
  );
}

interface TreeNodeProps {
  layout: LayoutNode;
  onSelectAgent?: (agentId: string) => void;
  onHover: (node: AgentNode, e: React.MouseEvent) => void;
  onLeave: () => void;
  selectedAgentId?: string;
}

function GroupContainer({
  layout,
  onSelectAgent,
  onHover,
  onLeave,
  selectedAgentId,
}: TreeNodeProps) {
  // The frame wraps the members' own cards (laid out in one column by
  // `computeLayout`); members' sub-agents extend to the right of it.
  const minX = layout.x;
  const minY = layout.y - GROUP_PAD;
  const pad = GROUP_PAD;

  return (
    <>
      <rect
        aria-label={`Group: ${layout.node.slug}`}
        data-testid="agent-tree-node"
        data-agent-id={layout.node.agentId}
        x={minX - pad}
        y={minY}
        width={layout.width + pad * 2}
        height={layout.height + pad * 2}
        rx={8}
        fill="none"
        stroke="hsl(var(--border))"
        strokeWidth={1}
        strokeDasharray="6 3"
        className={cn(onSelectAgent && 'cursor-pointer')}
        onClick={() => onSelectAgent?.(layout.node.agentId)}
        onMouseEnter={(e) => onHover(layout.node, e)}
        onMouseMove={(e) => onHover(layout.node, e)}
        onMouseLeave={onLeave}
      />
      <g
        transform={`translate(${minX - pad + 4}, ${minY - 14})`}
        className="text-muted-foreground"
      >
        <NodeIcon node={layout.node} />
      </g>
      <text
        x={minX - pad + 18}
        y={minY - 4}
        className="fill-muted-foreground text-[9px]"
      >
        {layout.node.slug}
      </text>
      {layout.children.map((child) => (
        <TreeNode
          key={child.node.agentId}
          layout={child}
          onSelectAgent={onSelectAgent}
          onHover={onHover}
          onLeave={onLeave}
          selectedAgentId={selectedAgentId}
        />
      ))}
    </>
  );
}

export function TreeNode({
  layout,
  onSelectAgent,
  onHover,
  onLeave,
  selectedAgentId,
}: TreeNodeProps) {
  const { node } = layout;

  if (node.isGroup) {
    return (
      <GroupContainer
        layout={layout}
        onSelectAgent={onSelectAgent}
        onHover={onHover}
        onLeave={onLeave}
        selectedAgentId={selectedAgentId}
      />
    );
  }

  // Workflow nodes get a fixed purple identity (matching WorkflowNode's pill
  // color) instead of the per-model color — a workflow run isn't tied to one
  // model.
  const color = node.isWorkflow
    ? 'hsl(270 60% 55%)'
    : `hsl(${modelColor(node.model)})`;
  const nodeY = layout.y + Math.max(0, (layout.height - NODE_HEIGHT) / 2);
  const isSelected = node.agentId === selectedAgentId;
  // Workflow and group nodes never carry `effort`, so they get no icon.
  const effortTop =
    !node.isWorkflow && node.effort
      ? dominantReportedLevel(node.effort.mix)
      : null;
  const effortAbove =
    effortTop !== null &&
    isAboveDefault(effortTop.effort, effortTop.model ?? node.model) === true;

  return (
    <>
      {connectionTargets(layout.children).map((child) => {
        // Every child is this node's own direct child — all connectors originate
        // from `layout` itself, never from a previous sibling (siblings are
        // independent branches, not a chain). A parallel group is not a hop of
        // its own: each member gets its own connector from this node.
        const sourceRight = layout.x + NODE_WIDTH;
        const sourceCy = nodeY + NODE_HEIGHT / 2;

        const childCy = child.y + NODE_HEIGHT / 2;
        const childLeft = child.x;
        const midX = sourceRight + (childLeft - sourceRight) / 2;

        return (
          <path
            key={child.node.agentId}
            aria-label={`Connection from ${layout.node.slug} to ${child.node.slug}`}
            d={`M ${sourceRight} ${sourceCy} C ${midX} ${sourceCy}, ${midX} ${childCy}, ${childLeft} ${childCy}`}
            fill="none"
            stroke="hsl(var(--border))"
            strokeWidth={1.5}
          />
        );
      })}

      <g
        aria-label={`Agent node: ${node.slug}`}
        data-testid="agent-tree-node"
        data-agent-id={node.agentId}
        data-selected={isSelected ? 'true' : undefined}
        className={cn(onSelectAgent && !node.isGroup && 'cursor-pointer')}
        onClick={() => onSelectAgent?.(node.agentId)}
        onMouseEnter={(e) => onHover(node, e)}
        onMouseMove={(e) => onHover(node, e)}
        onMouseLeave={onLeave}
      >
        {isSelected && (
          <rect
            x={layout.x - 3}
            y={nodeY - 3}
            width={NODE_WIDTH + 6}
            height={NODE_HEIGHT + 6}
            rx={8}
            fill="none"
            stroke="hsl(var(--primary))"
            strokeWidth={2}
          />
        )}
        <rect
          x={layout.x}
          y={nodeY}
          width={NODE_WIDTH}
          height={NODE_HEIGHT}
          rx={6}
          fill={color}
          fillOpacity={0.15}
          stroke={color}
          strokeWidth={1.5}
          strokeDasharray={node.isBackground ? '4 3' : undefined}
        />
        <g
          transform={`translate(${layout.x + 6}, ${nodeY + 5})`}
          style={{ color }}
        >
          <NodeIcon node={node} />
        </g>
        {node.agentName ? (
          // Named agent (like Claude Code's own agent list): name, then the
          // description, then cost · duration · model on one line.
          <>
            <text
              x={layout.x + NODE_WIDTH / 2}
              y={nodeY + 15}
              textAnchor="middle"
              className="fill-foreground text-[11px] font-semibold"
              data-testid="agent-tree-node-name"
            >
              {truncate(node.agentName, 16)}
            </text>
            <text
              x={layout.x + NODE_WIDTH / 2}
              y={nodeY + 27}
              textAnchor="middle"
              className="fill-foreground text-[9px]"
            >
              {truncate(node.slug, 22)}
            </text>
            <text
              x={layout.x + NODE_WIDTH / 2}
              y={nodeY + 39}
              textAnchor="middle"
              className="fill-muted-foreground text-[8px]"
            >
              {[
                formatCost(node.totalCost),
                formatDuration(node.totalDurationMs),
                node.model ? shortModelName(node.model) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </text>
          </>
        ) : (
          <>
            <text
              x={layout.x + NODE_WIDTH / 2}
              y={nodeY + 19}
              textAnchor="middle"
              className="fill-foreground text-[11px] font-medium"
            >
              {truncate(node.slug, 16)}
            </text>
            <text
              x={layout.x + NODE_WIDTH / 2}
              y={nodeY + 31}
              textAnchor="middle"
              className="fill-muted-foreground text-[9px]"
            >
              {node.isWorkflow
                ? `${node.turnCount} agent${node.turnCount === 1 ? '' : 's'} · ${formatDuration(node.totalDurationMs)}`
                : `${formatCost(node.totalCost)} · ${formatDuration(node.totalDurationMs)}`}
            </text>
          </>
        )}
        {effortTop && (
          // Effort icon (dominant level, icon only) in the card's top-right corner;
          // ⇣ = set by the parent's Agent(effort). Text lives in the tooltip / modal.
          <g
            data-testid="agent-tree-node-effort"
            data-effort={effortTop.effort}
            data-above-default={effortAbove ? 'true' : undefined}
            data-set-by-parent={
              node.effort?.source === 'parent' ? 'true' : undefined
            }
          >
            {node.effort?.source === 'parent' && (
              <text
                x={layout.x + NODE_WIDTH - 22}
                y={nodeY + 13}
                textAnchor="end"
                className="fill-violet-700 text-[9px]"
              >
                ⇣
              </text>
            )}
            <EffortBars
              effort={effortTop.effort}
              aboveDefault={effortAbove}
              x={layout.x + NODE_WIDTH - 21}
              y={nodeY + 3}
              scale={0.8}
            />
          </g>
        )}
        {!node.agentName && !node.isWorkflow && node.model && (
          <text
            x={layout.x + NODE_WIDTH / 2}
            y={nodeY + 42}
            textAnchor="middle"
            className="fill-muted-foreground text-[8px]"
          >
            {shortModelName(node.model)}
          </text>
        )}
      </g>

      {layout.children.map((child) => (
        <TreeNode
          key={child.node.agentId}
          layout={child}
          onSelectAgent={onSelectAgent}
          onHover={onHover}
          onLeave={onLeave}
          selectedAgentId={selectedAgentId}
        />
      ))}
    </>
  );
}
