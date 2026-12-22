/**
 * `#/embed/sessions?repo=<id>[&repo=<id>…][&name=<name>…]` (2026-12-19 vscode-extension): the
 * repository session list as a bare page for the VS Code extension's Sessions view — the web list
 * itself (`SessionListPanel`: its view modes, tag / attribute / user filters and grouping), with no
 * app shell and no detail pane. With several `repo` params (the window's connected folders) a
 * select picks one; `name` params, in the same order, label it.
 *
 * Embed contract: clicking a session posts `open` with `/repos/<id>?session=<id>&panes=0` (the
 * extension opens it in its panel without the left panes — twin of `sessionPath` in
 * `vscode-extension/src/view-sessions.ts`) instead of navigating in the frame; a change of the
 * shown repository posts `selection`. Lives in the repository-tabs lazy chunk, next to the Live page.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { fetchRepositorySessions } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { postEmbedMessage } from '../../lib/embed-mode';
import { routes } from '../../hooks/useHashRoute';
import { isTagViewMode } from './session-list/tag-view-mode';
import { SessionListPanel } from './session-list/SessionListPanel';
import { useOpenBranches } from './useOpenBranches';
import { useSessionListPrefs } from './useSessionListPrefs';

/** How often the list is read again while the page is open (the native tree polled as often). */
const EMBED_SESSIONS_POLL_MS = 30_000;

/** The `repo` params that are positive integers, in order, each once. */
function repoIdsOf(params: URLSearchParams): number[] {
  const ids = params
    .getAll('repo')
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)];
}

/** The panel route of one session, without the web UI's left panes (`panes=0`). */
export function embedSessionPath(repoId: number, sessionId: string): string {
  return `${routes.repo(repoId)}?session=${encodeURIComponent(sessionId)}&panes=0`;
}

export function EmbedSessionsPage() {
  const [params] = useSearchParams();
  const repoIds = repoIdsOf(params);
  const names = params.getAll('name');
  const [picked, setPicked] = useState<number | null>(null);
  const repoId =
    picked !== null && repoIds.includes(picked) ? picked : (repoIds[0] ?? null);

  useEffect(() => {
    postEmbedMessage({ type: 'selection', repoId });
  }, [repoId]);

  if (repoId === null) {
    return (
      <div
        className="p-3 text-sm text-muted-foreground bg-background font-sans"
        data-testid="embed-sessions"
      >
        No repository to show.
      </div>
    );
  }

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-background text-foreground font-sans"
      data-testid="embed-sessions"
    >
      {repoIds.length > 1 && (
        <div className="shrink-0 border-b px-2 py-1.5">
          <select
            className="w-full rounded border bg-background px-1.5 py-1 text-sm"
            value={repoId}
            onChange={(e) => setPicked(Number(e.target.value))}
            aria-label="Repository"
            data-testid="embed-sessions-repo"
          >
            {repoIds.map((id, i) => (
              <option key={id} value={id}>
                {names[i] ?? `Repository ${id}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {/* Keyed by repository: its preferences, open branches and filters start fresh. */}
      <EmbedSessionList key={repoId} repoId={repoId} />
    </div>
  );
}

function EmbedSessionList({ repoId }: { repoId: number }) {
  const { user } = useAuth();
  const { viewMode, handleViewModeChange, hideHookSessions } =
    useSessionListPrefs(repoId);
  const { isBranchOpen, toggleBranch } = useOpenBranches();
  const [showAllUsers, setShowAllUsers] = useState(false);
  // As the repository page: a personal repository shows the owner's own sessions until asked.
  const filterByUserEmail = showAllUsers
    ? undefined
    : (user?.email ?? undefined);

  // Same key as the repository page's list (`useRepositoryData`), so the two share the cache.
  const sessionsQuery = useQuery({
    queryKey: ['repo-sessions', repoId, undefined],
    queryFn: () => fetchRepositorySessions(repoId),
    enabled:
      viewMode === 'plain' ||
      viewMode === 'date' ||
      viewMode === 'user' ||
      isTagViewMode(viewMode),
    refetchInterval: EMBED_SESSIONS_POLL_MS,
    retry: false,
  });

  return (
    // A flex column, as on the repository page: SessionListPanel returns a fragment whose list
    // (`flex-1 overflow-y-auto`) only scrolls when its parent is a flex column of bounded height.
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <SessionListPanel
        sessions={sessionsQuery.data}
        isLoading={sessionsQuery.isLoading}
        error={sessionsQuery.error}
        selectedSession={null}
        onSelect={(s) =>
          postEmbedMessage({
            type: 'open',
            path: embedSessionPath(repoId, s.sessionId),
          })
        }
        repoId={repoId}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        filterByUserEmail={filterByUserEmail}
        onShowAllUsers={() => setShowAllUsers(true)}
        hideHookSessions={hideHookSessions}
        isBranchOpen={isBranchOpen}
        onToggleBranch={toggleBranch}
      />
    </div>
  );
}
