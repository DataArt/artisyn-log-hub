import { useQuery } from '@tanstack/react-query';
import { fetchSessionEffort } from '../../../api';

/**
 * The session effort split (`GET …/sessions/:sessionId/effort`, 2026-12-11
 * effort-level-per-call), shared by the Info tab and the header cost tooltip — one request per
 * session. `version` (the session's end time) refetches it when a live session grows. An older
 * server without the route answers 404: callers treat an error as "no split".
 */
export function useSessionEffort(
  repoId: number,
  sessionId: string,
  teamId: number | undefined,
  version: string | undefined,
) {
  return useQuery({
    queryKey: ['session-effort', repoId, sessionId, teamId, version],
    queryFn: () => fetchSessionEffort(repoId, sessionId, teamId),
    retry: false,
    staleTime: 60_000,
  });
}
