import { ArrowLeft, Bot, GitBranch, MessageSquare, Zap } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/ui/dialog';
import { formatCost, formatDuration, formatTokens } from '@/lib/format';
import type { AgentNode } from '../chart-data';
import { agentNodeEffort } from './agent-node-effort';
import { AgentChildrenTable } from './AgentChildrenTable';

interface Props {
  node: AgentNode;
  onClose: () => void;
  /** Opens a child agent's details (rows of the Direct agents / group table). */
  onSelectNode: (node: AgentNode) => void;
  /** Set when this modal was opened from a parent's table: returns to it. */
  onBack?: () => void;
}

function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex gap-3 text-xs">
      <span className="w-28 shrink-0 text-muted-foreground">{label}</span>
      <span
        className={
          mono ? 'break-all font-mono text-foreground' : 'text-foreground'
        }
      >
        {value}
      </span>
    </div>
  );
}

function TitleIcon({ node }: { node: AgentNode }) {
  if (node.agentId === 'main') return <MessageSquare className="size-4" />;
  if (node.isWorkflow) return <Zap className="size-4" />;
  if (node.isGroup) return <GitBranch className="size-4" />;
  return <Bot className="size-4" />;
}

export function AgentTreeNodeDetailModal({
  node,
  onClose,
  onSelectNode,
  onBack,
}: Props) {
  const effort = agentNodeEffort(node);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              data-testid="agent-tree-detail-back"
              className="mb-1 flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              Back
            </button>
          )}
          <DialogTitle className="flex items-center gap-2 font-mono text-base">
            <TitleIcon node={node} />
            {node.slug}
          </DialogTitle>
          <DialogDescription>
            {node.agentId === 'main'
              ? 'Root session'
              : node.isWorkflow
                ? 'Workflow run'
                : node.isGroup
                  ? 'Parallel agent group'
                  : 'Agent'}{' '}
            details
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 rounded border border-border bg-muted/40 p-3">
          {node.agentName && <Row label="Agent" value={node.agentName} mono />}
          <Row label="Agent ID" value={node.agentId} mono />
          {!node.isGroup && node.model && (
            <Row label="Model" value={node.model} mono />
          )}
          {effort && (
            <>
              {/* Several levels: one line per level with its calls. */}
              {effort.levels.map((l, i) => (
                <Row
                  key={l.effort}
                  label={i === 0 ? 'Effort' : ''}
                  value={[l.effort, l.callsText, `(${l.defaultText})`]
                    .filter(Boolean)
                    .join(' · ')}
                  mono
                />
              ))}
              <Row label="Effort source" value={effort.source} />
            </>
          )}
          <Row label="Duration" value={formatDuration(node.totalDurationMs)} />
          {node.isWorkflow ? (
            <Row
              label="Agents spawned"
              value={`${node.turnCount} agent${node.turnCount === 1 ? '' : 's'}`}
            />
          ) : node.isGroup ? (
            <Row label="Parallel agents" value={String(node.children.length)} />
          ) : (
            <>
              <Row label="Cost" value={formatCost(node.totalCost)} />
              <Row label="Tokens in" value={formatTokens(node.inputTokens)} />
              <Row label="Tokens out" value={formatTokens(node.outputTokens)} />
            </>
          )}
          {node.prompt && (
            <div className="pt-2">
              <div className="mb-1 text-xs text-muted-foreground">Prompt</div>
              <p className="whitespace-pre-wrap break-words text-xs text-foreground">
                {node.prompt}
              </p>
            </div>
          )}
        </div>

        {(node.isGroup || node.isWorkflow) && node.children.length > 0 && (
          <AgentChildrenTable
            title={node.isGroup ? 'Agents in this group' : 'Direct agents'}
            nodes={node.children}
            onSelect={onSelectNode}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
