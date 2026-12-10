import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchSessionOtelCoverage } from '../api';
import type { OtelCoverageFacts } from '../../models/repositories';

/**
 * The session whose cost hints may fetch OTEL coverage facts (2026-12-10 otel-loss-waf-heal,
 * FR-6). Provided by the session detail pane around its header and tabs; outside it (the
 * session-list hover) there is no scope, nothing is fetched and the hint stays today's text.
 */
export interface SessionCoverageScope {
  repoId: number;
  sessionId: string;
  teamId?: number;
}

const Ctx = createContext<SessionCoverageScope | null>(null);

export function SessionCoverageProvider({
  value,
  children,
}: {
  value: SessionCoverageScope;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The facts are a read-time view; a few minutes keep every hint on the page on one request. */
const COVERAGE_STALE_MS = 5 * 60_000;

export const sessionOtelCoverageKey = (
  repoId: number,
  sessionId: string,
  teamId: number | undefined,
) => ['session-otel-coverage', repoId, sessionId, teamId ?? null] as const;

/**
 * `GET …/sessions/:sessionId/otel-coverage`, fetched only when `enabled` (a hint is rendered).
 * One cache key per session serves the header, the Summary and the Info hint. No retry: a 404
 * from an older server or any error simply keeps today's hint.
 */
export function useSessionOtelCoverageQuery(
  repoId: number,
  sessionId: string,
  teamId: number | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: sessionOtelCoverageKey(repoId, sessionId, teamId),
    queryFn: ({ signal }) =>
      fetchSessionOtelCoverage({ repoId, sessionId, teamId }, signal),
    enabled,
    retry: false,
    staleTime: COVERAGE_STALE_MS,
    refetchOnWindowFocus: false,
  });
}

/**
 * The coverage facts of the surrounding session for a hint that is rendered (`enabled`), or
 * `null` while loading, on 404 / error, with no facts or outside a session pane.
 */
export function useSessionCoverageFacts(
  enabled: boolean,
): OtelCoverageFacts | null {
  const scope = useContext(Ctx);
  const query = useSessionOtelCoverageQuery(
    scope?.repoId ?? 0,
    scope?.sessionId ?? '',
    scope?.teamId,
    enabled && scope !== null,
  );
  return query.isSuccess ? query.data.facts : null;
}
