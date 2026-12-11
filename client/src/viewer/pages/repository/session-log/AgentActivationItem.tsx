import { useMemo, useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import type { AgentActivation, PromptTurn } from './types';
import {
  formatCompact,
  formatDuration,
  formatInt,
  getPromptText,
  parseSessionLogs,
  stripSystemBlocks,
} from './log-parser';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '../../../ui/collapsible';
import type { ModelPricingMap } from '../../../../models/pricing';
import { computeCost, formatCost } from '../../../lib/format';
import { CostBreakdownTooltip } from '../../../components/CostBreakdownTooltip';
import { cn } from '../../../lib/cn';
import type { SubagentMetaMap } from './log-parser';
import { agentDescriptionText } from './workflow-agent-rows';
import { useSessionParts } from '../session-parts/SessionPartsContext';
import { EffortIconGroup } from '../../../components/EffortIcon';
import { effortSourceText, resolveAgentEffort } from './effort';

interface AgentActivationItemProps {
  activation: AgentActivation;
  subagentLogsMap?: Map<string, Record<string, unknown>[]>;
  pricing?: ModelPricingMap;
  sessionModel?: string;
  /** Per-agent `.meta.json` labels; the description is the label fallback when the activation has none. */
  subagentMeta?: SubagentMetaMap;
  /**
   * Server-chosen OTEL cost of this agent — `subagentStats[*].otelCostUsd` of its stats entry
   * (FR-6). When non-null it replaces `computeCost(tokens)`, with a "from OTEL" hint.
   */
  otelCostUsd?: number | null;
  /** The agent's model from `session_stats`, for its level icon before its log loads. */
  statsModel?: string | null;
  renderSubTurn: (turn: PromptTurn) => React.ReactNode;
}

export function AgentActivationItem({
  activation,
  subagentLogsMap,
  pricing,
  sessionModel,
  subagentMeta,
  otelCostUsd,
  statsModel,
  renderSubTurn,
}: AgentActivationItemProps) {
  const [open, setOpen] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const { requestAgent } = useSessionParts();
  const [requested, setRequested] = useState(false);
  const [loading, setLoading] = useState(false);

  // The agent's log part loads on first open (with its descendants, which its nested
  // activations render), and is parsed only while open.
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && !requested) {
      setRequested(true);
      setLoading(true);
      void requestAgent(activation.agentId, true).finally(() =>
        setLoading(false),
      );
    }
  };

  const subLogs = subagentLogsMap?.get(activation.agentId);
  const parsedSubagent = useMemo(
    () =>
      open && subLogs ? parseSessionLogs(subLogs, { isSubagent: true }) : null,
    [open, subLogs],
  );
  const awaitingLog = loading && subLogs === undefined;
  // Level icon: from the agent's own log once loaded, else the level it was asked for or
  // inherits (resolveAgentEffort).
  const effort = useMemo(
    () => resolveAgentEffort(activation, subLogs, statsModel ?? null),
    [activation, subLogs, statsModel],
  );

  const visibleTurns = useMemo(
    () =>
      parsedSubagent?.turns.filter(
        (t) =>
          stripSystemBlocks(getPromptText(t))
            .replace(/<[^>]+>/g, '')
            .trim() !== '',
      ) ?? [],
    [parsedSubagent],
  );

  const label =
    activation.description ??
    agentDescriptionText(
      subagentMeta?.get(activation.agentId)?.agentDescription,
    ) ??
    `agent-${activation.agentId}`;

  return (
    <Collapsible open={open} onOpenChange={handleOpenChange}>
      <CollapsibleTrigger className="flex w-full items-center gap-1.5 py-1 text-left text-xs hover:text-foreground">
        <ChevronRight
          className={cn(
            'size-3 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
        <span className="font-medium text-foreground">{label}</span>
        <EffortIconGroup
          mix={effort.mix}
          scope="this sub-agent"
          source={effortSourceText(effort)}
          setByParent={effort.source === 'parent'}
          predicted={effort.predicted}
          testId="agent-effort"
        />
        {activation.durationMs !== undefined && (
          <span className="font-mono text-muted-foreground">
            {formatDuration(activation.durationMs)}
          </span>
        )}
        {activation.totalTokens !== undefined && (
          <span className="font-mono text-muted-foreground">
            {formatCompact(activation.totalTokens)} tok
          </span>
        )}
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="ml-4 mt-1 flex flex-col gap-1 pb-2">
          <p className="font-mono text-[10px] text-muted-foreground/60">
            agent-{activation.agentId}
          </p>

          {/* Output — collapsed by default */}
          {activation.resultText && (
            <Collapsible open={resultOpen} onOpenChange={setResultOpen}>
              <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                <ChevronRight
                  className={cn(
                    'size-3 shrink-0 transition-transform',
                    resultOpen && 'rotate-90',
                  )}
                />
                <span className="font-semibold">Output</span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="ml-4 mt-1 rounded-md bg-muted/40 p-2">
                  <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
                    {activation.resultText}
                  </p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* Token breakdown + cost */}
          {activation.tokens && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs">
              <span className="flex items-center gap-1">
                <span className="text-emerald-600 dark:text-emerald-400">
                  In
                </span>
                <span className="text-foreground">
                  {formatInt(activation.tokens.input)}
                </span>
              </span>
              <span className="flex items-center gap-1">
                <span className="text-rose-600 dark:text-rose-400">Out</span>
                <span className="text-foreground">
                  {formatInt(activation.tokens.output)}
                </span>
              </span>
              <span className="flex items-center gap-1">
                <span className="text-sky-600 dark:text-sky-400">Cache↑</span>
                <span className="text-foreground">
                  {formatInt(activation.tokens.cacheRead)}
                </span>
              </span>
              <span className="flex items-center gap-1">
                <span className="text-indigo-600 dark:text-indigo-400">
                  Cache↓
                </span>
                <span className="text-foreground">
                  {formatInt(activation.tokens.cacheWrite)}
                </span>
              </span>
              {otelCostUsd != null ? (
                <span className="flex items-center gap-1">
                  <span className="text-violet-600 dark:text-violet-400">
                    Cost
                  </span>
                  <span className="font-medium">{formatCost(otelCostUsd)}</span>
                  <span className="font-sans text-muted-foreground">
                    from OTEL
                  </span>
                </span>
              ) : (
                pricing &&
                sessionModel &&
                pricing[sessionModel] && (
                  <CostBreakdownTooltip
                    breakdown={activation.tokens}
                    pricing={pricing[sessionModel]}
                  >
                    <span className="flex cursor-help items-center gap-1">
                      <span className="text-violet-600 dark:text-violet-400">
                        Cost
                      </span>
                      <span className="font-medium">
                        {formatCost(
                          computeCost(activation.tokens, pricing[sessionModel]),
                        )}
                      </span>
                    </span>
                  </CostBreakdownTooltip>
                )
              )}
            </div>
          )}

          {awaitingLog && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              Loading agent log…
            </p>
          )}

          {/* Sub-agent turns — rendered via renderSubTurn prop to avoid circular import */}
          {visibleTurns.length > 0 && (
            <div className="mt-2 divide-y divide-border rounded-md border border-border/50">
              {visibleTurns.map((t) => renderSubTurn(t))}
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
