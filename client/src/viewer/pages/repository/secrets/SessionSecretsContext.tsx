import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchSessionSecrets } from '../../../api';
import type { SessionSecretsResponse } from '../../../../models/secrets';
import type { SecretsPlacement } from '../session-lenses';
import { secretQueryKeys } from './secret-ui';

/**
 * The session the secret views of the session pane belong to (session Secrets tab, Logs markers,
 * the red MCP call card). `isOwner` gates everything: the findings route is owner-only (FR-13),
 * so nothing is fetched or drawn for any other viewer.
 */
export interface SessionSecretsScope {
  sessionId: string;
  repoId: number;
  teamId?: number;
  isOwner: boolean;
  /** Opens the session pane's own "Remove Session?" confirmation (FR-17a). */
  onDeleteSession: () => void;
}

const Ctx = createContext<SessionSecretsScope | null>(null);

export function SessionSecretsProvider({
  value,
  children,
}: {
  value: SessionSecretsScope;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The scope, or null outside a session pane. */
export function useSessionSecretsScope(): SessionSecretsScope | null {
  return useContext(Ctx);
}

/** Poll a not-yet-scanned session, so the tab moves once the background scan reaches it. */
const PENDING_POLL_MS = 30_000;

/**
 * The session's findings (`GET /sessions/:id/secrets`), fetched only for the owner. The query
 * key is the one every OK action invalidates, so the tab, its position and the markers follow a
 * mark at once.
 */
export function useSessionSecretsQuery(sessionId: string, isOwner: boolean) {
  return useQuery({
    queryKey: secretQueryKeys.session(sessionId),
    queryFn: () => fetchSessionSecrets(sessionId),
    enabled: isOwner,
    refetchInterval: (q) =>
      q.state.data?.status === 'pending' ? PENDING_POLL_MS : false,
  });
}

/**
 * Where the Secrets tab goes (FR-17b): `open` with an open finding (even while part of the tree
 * is still pending), `pending` while not scanned or still loading, `clean` otherwise.
 */
export function secretsPlacementOf(
  data: SessionSecretsResponse | undefined,
): SecretsPlacement {
  if (data === undefined) return 'pending';
  // Only an open finding that needs attention puts the tab up front with the red dot; an open
  // 'info' one (an expired token, a GitHub image link) is neutral.
  if (data.findings.some((f) => !f.ok && f.severity !== 'info')) return 'open';
  return data.status === 'pending' ? 'pending' : 'clean';
}
