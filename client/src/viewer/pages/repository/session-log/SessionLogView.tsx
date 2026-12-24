import { useEffect, useMemo, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import type { SessionLogsData } from '../../../api';
import type { ModelPricingMap } from '../../../../models/pricing';
import type { RepoConfig } from '../../../../models/repositories';
import {
  computeWorkflowCostPerToken,
  parseSessionLogs,
  type SubagentMetaMap,
} from './log-parser';
import { PromptTurnList, isSystemOnlyTurn } from './PromptTurnList';
import { StartupContextLine } from './StartupContextLine';
import { NoPricingBadge } from '../../../components/NoPricingBadge';
import { getSessionLogsErrorMessage } from './session-logs-error';
import { resolveTurnAnchor } from './turn-anchor';
import { findTurnIndexForToolUse } from './tool-use-turn';
import { LogLoadBar, RetryLogButton } from '../session-parts/LogLoadBar';
import { useSessionParts } from '../session-parts/SessionPartsContext';
import { useSecretLogMarkers } from '../secrets/useSecretLogMarkers';
import { SecretLogMarkersProvider } from '../secrets/SecretLogMarkersContext';
import { SecretLogStrip } from '../secrets/SecretLogStrip';

interface Props {
  /** The complete logs; until they are in, the view shows the part that is (`partialLogs`). */
  logsData: SessionLogsData | undefined;
  isLoading: boolean;
  error: Error | null;
  /**
   * Every manifest sub-agent's parent, `.meta.json` labels and bare id — loaded or not
   * (`useSessionLogParts`): `logsData.subagents` holds the loaded parts only.
   */
  agentParentMap: Map<string, string | null>;
  subagentMeta: SubagentMetaMap;
  knownAgentIds: ReadonlySet<string>;
  pricing?: ModelPricingMap;
  repoConfig?: RepoConfig | null;
  /** Server-computed sub-agent cost (`costBreakdown.subagentCost`, D2.3). Used to derive the accurate workflow cost rate. */
  sessionSubagentCost?: number | null;
  /** Cross-tab turn target — a Summary-tab deep link to scroll to. */
  targetTurnIndex?: number | null;
  /** Called once the scroll effect has acted on `targetTurnIndex`, so a later manual visit does not re-scroll. */
  onTargetTurnConsumed?: () => void;
  /**
   * A `tool_use` id to jump to — the Tools/MCP tab's "Open in session" link (`tu` param,
   * DD-19). Once the logs parse, the turn holding it goes through `onTargetTurnResolved` and
   * the id is consumed, found or not.
   */
  targetToolUseId?: string | null;
  /** Receives the turn index resolved from `targetToolUseId` (sets the target-turn state). */
  onTargetTurnResolved?: (turnIndex: number) => void;
  /** Called once `targetToolUseId` has been acted on. */
  onTargetToolUseConsumed?: () => void;
  /** Opens the System context anatomy tab (the startup line's "View anatomy" link). */
  onOpenAnatomy?: () => void;
}

export function SessionLogView({
  logsData: completeLogs,
  isLoading,
  error,
  agentParentMap,
  subagentMeta,
  knownAgentIds,
  pricing,
  repoConfig,
  sessionSubagentCost,
  targetTurnIndex,
  onTargetTurnConsumed,
  targetToolUseId,
  onTargetTurnResolved,
  onTargetToolUseConsumed,
  onOpenAnatomy,
}: Props) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const { requestAll, allLoaded, partialLogs } = useSessionParts();
  const logsData = completeLogs ?? partialLogs;
  const isPartial = completeLogs === undefined && partialLogs !== undefined;
  const subagentLogsMap = useMemo(() => {
    const map = new Map<string, Record<string, unknown>[]>();
    for (const sa of logsData?.subagents ?? []) {
      const agentId = sa.sessionId.startsWith('agent-')
        ? sa.sessionId.slice('agent-'.length)
        : sa.sessionId;
      map.set(agentId, sa.logs);
    }
    return map;
  }, [logsData]);

  const parsed = useMemo(
    () =>
      logsData !== undefined
        ? parseSessionLogs(logsData.main, {
            repoConfig: repoConfig ?? null,
            subagentStats: logsData.subagentStats,
            workflows: logsData.workflows,
            subagentLogs: subagentLogsMap,
            pricing,
            harnessSnapshot: logsData.harnessSnapshot ?? null,
            subagentMeta,
            knownSubagentIds: knownAgentIds,
          })
        : null,
    [
      logsData,
      repoConfig,
      subagentLogsMap,
      pricing,
      subagentMeta,
      knownAgentIds,
    ],
  );

  // Same single filter `PromptTurnList` applies, so the anchor list and the rendered list
  // cannot diverge.
  const visibleTurns = useMemo(
    () => (parsed ? parsed.turns.filter((t) => !isSystemOnlyTurn(t)) : []),
    [parsed],
  );

  // The owner's secret findings at their lines (FR-17): strip, turn markers, red MCP cards.
  const secretMarkers = useSecretLogMarkers({
    turns: visibleTurns,
    mainLogs: logsData?.main,
    subagentLogsMap,
    agentParentMap,
    scrollContainerRef,
  });

  // Deep link to one tool call (DD-19): resolve the turn holding the `tool_use` id and hand it
  // to the target-turn state, which the scroll effect below then acts on. The call may sit in
  // any sub-agent's log, so every part loads first (impl-plan DD-33).
  const deepLinkLoadRequested = useRef<string | null>(null);
  useEffect(() => {
    if (!targetToolUseId) return;
    if (!allLoaded) {
      if (deepLinkLoadRequested.current !== targetToolUseId) {
        deepLinkLoadRequested.current = targetToolUseId;
        void requestAll();
      }
      return;
    }
    if (parsed === null) return;
    const turnIndex = findTurnIndexForToolUse(
      parsed.turns,
      targetToolUseId,
      subagentLogsMap,
      agentParentMap,
    );
    if (turnIndex !== null) onTargetTurnResolved?.(turnIndex);
    onTargetToolUseConsumed?.();
  }, [
    targetToolUseId,
    allLoaded,
    requestAll,
    parsed,
    subagentLogsMap,
    agentParentMap,
    onTargetTurnResolved,
    onTargetToolUseConsumed,
  ]);

  // Cross-tab scroll-to-turn. Returns immediately when there is no
  // target or the session hasn't parsed yet — otherwise this would fire on every Logs mount and
  // again after each consume. Once it acts, it always consumes the target so a later manual
  // return to Logs does not re-scroll.
  useEffect(() => {
    if (targetTurnIndex == null || parsed === null || isPartial) return;

    const container = scrollContainerRef.current;
    const anchor = resolveTurnAnchor(visibleTurns, targetTurnIndex);
    if (container) {
      if (anchor.kind === 'turn') {
        container
          .querySelector(`[data-turn-index="${anchor.index}"]`)
          ?.scrollIntoView({ block: 'start' });
      } else if (anchor.kind === 'top') {
        container.scrollTop = 0;
      }
    }
    onTargetTurnConsumed?.();
  }, [targetTurnIndex, parsed, isPartial, onTargetTurnConsumed]);

  // The session-level counterpart of the per-turn check in `TurnHeader`: the rates
  // are loaded but this session's model has no `model_pricing` row, so every cost in this
  // view (including `costPerToken` below, which returns null for exactly this reason) is
  // unknown rather than zero. Surfaced once at the top of the view instead of silently
  // dropping every figure.
  const unpricedModel = useMemo(() => {
    if (!parsed || !pricing) return null;
    const model = parsed.summary.model;
    return model && !pricing[model] ? model : null;
  }, [parsed, pricing]);

  // Per-token rate for workflow agent cost estimates — shared with the Summary tab's per-prompt
  // cost table via `computeWorkflowCostPerToken` (log-parser.ts) so the two never drift.
  const costPerToken = useMemo(() => {
    if (!parsed) return null;
    return computeWorkflowCostPerToken(
      parsed,
      pricing,
      sessionSubagentCost,
      subagentLogsMap,
      agentParentMap,
      logsData?.subagentStats,
    );
  }, [
    parsed,
    pricing,
    sessionSubagentCost,
    subagentLogsMap,
    agentParentMap,
    logsData?.subagentStats,
  ]);

  if (isLoading && !isPartial) {
    return (
      <div className="flex h-full flex-col">
        <LogLoadBar error={null} hasPrompts={false} />
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Loader2 className="animate-spin" />
        </div>
      </div>
    );
  }

  if (error && !isPartial) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted-foreground">
          {getSessionLogsErrorMessage(error)}
        </p>
        <RetryLogButton />
      </div>
    );
  }

  if (parsed === null) {
    return null;
  }

  return (
    <SecretLogMarkersProvider value={secretMarkers}>
      <div className="flex h-full flex-col overflow-hidden">
        {isPartial && (
          <LogLoadBar
            error={error === null ? null : getSessionLogsErrorMessage(error)}
            hasPrompts
          />
        )}
        {secretMarkers !== null && <SecretLogStrip markers={secretMarkers} />}
        <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-auto">
          {unpricedModel != null && (
            <div className="flex flex-wrap items-center gap-2 border-b border-warning/40 bg-warning/5 px-4 py-1.5 text-xs text-muted-foreground">
              <NoPricingBadge modelId={unpricedModel} />
              <span>
                Session and turn costs cannot be computed for this model.
              </span>
            </div>
          )}
          <StartupContextLine
            main={logsData?.main}
            onOpenAnatomy={onOpenAnatomy}
          />
          <PromptTurnList
            turns={parsed.turns}
            compactBoundaries={parsed.compactBoundaries}
            subagentLogsMap={subagentLogsMap}
            agentParentMap={agentParentMap}
            subagentMeta={subagentMeta}
            pricing={pricing}
            sessionModel={parsed?.summary.model}
            costPerToken={costPerToken}
            hasStopFailure={parsed.hasStopFailure}
            subagentStats={logsData?.subagentStats}
          />
          {isPartial && error === null && (
            <p className="p-4 text-center text-sm text-muted-foreground">
              Loading more…
            </p>
          )}
        </div>
      </div>
    </SecretLogMarkersProvider>
  );
}
