import { useQuery } from '@tanstack/react-query';
import { fetchProfilingState } from '../api';

/**
 * State of the server's profiling mode; it decides whether the admin Profiling tab exists. Callers
 * pass `user?.role === 'admin'`, because the endpoint answers 403 to everyone else.
 */
export function useProfilingState(isAdmin: boolean) {
  return useQuery({
    queryKey: ['admin', 'profiling'],
    queryFn: fetchProfilingState,
    enabled: isAdmin,
    // The page and the tab both read it: one request on a direct link, a fresh one on a later visit.
    staleTime: 10_000,
  });
}
