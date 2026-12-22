import { useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { embedPanesHidden } from '../../lib/embed-mode';
import { X } from 'lucide-react';
import type {
  OtelReasonKey,
  RepositorySession,
} from '../../../models/repositories';
import type { ModelPricingMap } from '../../../models/pricing';
import type { SessionLogsQueryView } from './session-parts/useSessionLogParts';
import type { SessionPartsValue } from './session-parts/SessionPartsContext';
import { useDraggableWidth } from '../../hooks/useDraggableWidth';
import {
  SessionListPanel,
  type ViewMode,
} from './session-list/SessionListPanel';
import { SessionDetailPane } from './SessionDetailPane';
import { SessionNotFoundState } from './SessionNotFoundState';
import type { ParsedSession } from './session-log/types';
import type { SubagentMetaMap } from './session-log/log-parser';
import type { RepoConfig } from '../../../models/repositories';

import type { SessionTab } from './useRepositoryViewState';
import type { LensId } from './session-lenses';
import { otelReasonShortLabel, otelReasonTooltip } from './otel/otel.constants';

export interface RepositorySessionsPanelProps {
  sessions: RepositorySession[];
  sessionsLoading: boolean;
  sessionsError: Error | null;
  selectedSession: RepositorySession | null;
  /** The URL names a session that no settled query holds. */
  isSessionNotFound: boolean;
  /** Clears the URL session selection — used by the not-found pane's Close button. */
  onSessionClose: () => void;
  onSessionSelect: (
    session: RepositorySession,
    viaAdvisorBadge?: boolean,
  ) => void;
  repoId: number;
  teamId?: number;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  /**
   * The active sessions list `otelReason` filter, set by an OTEL tab coverage chip
   * (2026-10-30 otel-shared-receiver, DD-33); shown as a removable `OTEL: <reason> ×` chip.
   */
  otelReasonFilter?: OtelReasonKey | null;
  onOtelReasonFilterClear?: () => void;
  filterByUserEmail?: string;
  onShowAllUsers: () => void;
  sessionTab: SessionTab;
  onSessionTabChange: (tab: SessionTab) => void;
  /** The `lens` URL param (DD-7); `null` → remembered lens, then the default. */
  lensParam: LensId | null;
  /** Writes `lens` and its default tab in one URL update. */
  onLensSwitch: (lens: LensId, defaultTab: SessionTab) => void;
  isFavorite: boolean;
  favoriteMutationPending: boolean;
  onFavoriteToggle: (newValue: boolean) => void;
  showDeleteDialog: boolean;
  onDeleteRequest: () => void;
  onDeleteConfirm: () => void;
  onDeleteCancel: () => void;
  deleteLoading: boolean;
  logsQuery: SessionLogsQueryView;
  parsedLogs: ParsedSession | null;
  subagentLogsMap: Map<string, Record<string, unknown>[]>;
  agentParentMap: Map<string, string | null>;
  /** Every manifest sub-agent's `.meta.json` labels, loaded or not. */
  subagentMeta: SubagentMetaMap;
  /** Bare ids of every sub-agent in the manifest, loaded or not (DD-31). */
  knownAgentIds: ReadonlySet<string>;
  pricing: ModelPricingMap | null | undefined;
  repoConfig: RepoConfig | null;
  topN: number | null;
  onTopNChange: (n: number | null) => void;
  repoUrl: string | undefined;
  sessionCost: number | null;
  hideHookSessions: boolean;
  isBranchOpen: (key: string, index: number) => boolean;
  onToggleBranch: (key: string, index: number) => void;
  isReloadingUpdatedSession: boolean;
  /** On-demand loading of the selected session's log parts (DD-30a). */
  sessionParts: SessionPartsValue;
  /** The parts manifest's `derivedLagging` flag (DD-14). */
  derivedLagging: boolean;
  /** `tool_use` id of a Tools/MCP "Open in session" link (`tu` param, DD-19). */
  targetToolUseId?: string | null;
  onTargetToolUseConsumed?: () => void;
}

export function RepositorySessionsPanel({
  sessions,
  sessionsLoading,
  sessionsError,
  selectedSession,
  isSessionNotFound,
  onSessionClose,
  onSessionSelect,
  repoId,
  teamId,
  viewMode,
  onViewModeChange,
  otelReasonFilter = null,
  onOtelReasonFilterClear,
  filterByUserEmail,
  onShowAllUsers,
  sessionTab,
  onSessionTabChange,
  lensParam,
  onLensSwitch,
  isFavorite,
  favoriteMutationPending,
  onFavoriteToggle,
  showDeleteDialog,
  onDeleteRequest,
  onDeleteConfirm,
  onDeleteCancel,
  deleteLoading,
  logsQuery,
  parsedLogs,
  subagentLogsMap,
  agentParentMap,
  subagentMeta,
  knownAgentIds,
  pricing,
  repoConfig,
  topN,
  onTopNChange,
  repoUrl,
  sessionCost,
  hideHookSessions,
  isBranchOpen,
  onToggleBranch,
  isReloadingUpdatedSession,
  sessionParts,
  derivedLagging,
  targetToolUseId,
  onTargetToolUseConsumed,
}: RepositorySessionsPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // A session framed by the VS Code extension (`panes=0`): its native tree is the session list.
  const [searchParams] = useSearchParams();
  const panesHidden = embedPanesHidden(searchParams);
  const { width: sessionListWidth, onMouseDown: handleSessionListDragStart } =
    useDraggableWidth({
      storageKey: 'artisyn:sessionListWidth',
      defaultWidth: 300,
      minWidth: 150,
      getMaxWidth: () =>
        panelRef.current ? panelRef.current.offsetWidth * 0.8 : Infinity,
    });

  return (
    <div ref={panelRef} className="flex h-full overflow-hidden">
      {!panesHidden && (
        <>
          <div
            id="session-list"
            style={{ width: sessionListWidth }}
            className="shrink-0 flex flex-col overflow-hidden"
          >
            {otelReasonFilter !== null && (
              <div className="shrink-0 border-b border-border px-2 py-1.5">
                <button
                  type="button"
                  onClick={onOtelReasonFilterClear}
                  title={`Sessions without OTEL data for this reason: ${otelReasonTooltip(otelReasonFilter)} Click to clear the filter.`}
                  className="inline-flex max-w-full items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-xs text-primary-foreground hover:bg-primary/90"
                  data-testid="session-list-otel-reason-chip"
                  data-reason={otelReasonFilter}
                >
                  <span className="truncate">
                    OTEL: {otelReasonShortLabel(otelReasonFilter)}
                  </span>
                  <X
                    className="size-3 shrink-0"
                    aria-label="Clear OTEL filter"
                  />
                </button>
              </div>
            )}
            <SessionListPanel
              sessions={sessions}
              isLoading={sessionsLoading}
              error={sessionsError}
              selectedSession={selectedSession}
              onSelect={onSessionSelect}
              repoId={repoId}
              teamId={teamId}
              viewMode={viewMode}
              onViewModeChange={onViewModeChange}
              filterByUserEmail={filterByUserEmail}
              onShowAllUsers={onShowAllUsers}
              hideHookSessions={hideHookSessions}
              isBranchOpen={isBranchOpen}
              onToggleBranch={onToggleBranch}
            />
          </div>

          <div
            data-slot="resizable-handle"
            className="w-[5px] shrink-0 bg-border hover:bg-primary/30 transition-colors cursor-col-resize"
            onMouseDown={handleSessionListDragStart}
          />
        </>
      )}

      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {isSessionNotFound ? (
          <SessionNotFoundState onClose={onSessionClose} />
        ) : selectedSession === null ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-sm text-muted-foreground">
              Select a session to view details
            </p>
          </div>
        ) : (
          // Keyed by session: switching sessions remounts the pane, resetting all per-tab
          // local state.
          <SessionDetailPane
            key={selectedSession.sessionId}
            selectedSession={selectedSession}
            sessionTab={sessionTab}
            onSessionTabChange={onSessionTabChange}
            lensParam={lensParam}
            onLensSwitch={onLensSwitch}
            isFavorite={isFavorite}
            favoriteMutationPending={favoriteMutationPending}
            onFavoriteToggle={onFavoriteToggle}
            repoId={repoId}
            teamId={teamId}
            showDeleteDialog={showDeleteDialog}
            onDeleteRequest={onDeleteRequest}
            onDeleteConfirm={onDeleteConfirm}
            onDeleteCancel={onDeleteCancel}
            deleteLoading={deleteLoading}
            logsQuery={logsQuery}
            parsedLogs={parsedLogs}
            subagentLogsMap={subagentLogsMap}
            agentParentMap={agentParentMap}
            subagentMeta={subagentMeta}
            knownAgentIds={knownAgentIds}
            pricing={pricing}
            repoConfig={repoConfig}
            topN={topN}
            onTopNChange={onTopNChange}
            repoUrl={repoUrl}
            sessionCost={sessionCost}
            isReloadingUpdatedSession={isReloadingUpdatedSession}
            sessionParts={sessionParts}
            derivedLagging={derivedLagging}
            targetToolUseId={targetToolUseId}
            onTargetToolUseConsumed={onTargetToolUseConsumed}
          />
        )}
      </div>
    </div>
  );
}
