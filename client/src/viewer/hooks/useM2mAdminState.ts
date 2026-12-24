import { useQuery } from '@tanstack/react-query';
import { fetchM2mAdminState } from '../api';

export const M2M_STATE_KEY = ['admin', 'm2m', 'state'];

/**
 * State of the M2M API; it decides whether the admin M2M tab exists. Callers pass
 * `user?.role === 'admin'`, because the endpoint answers 403 to everyone else.
 */
export function useM2mAdminState(isAdmin: boolean) {
  return useQuery({
    queryKey: M2M_STATE_KEY,
    queryFn: fetchM2mAdminState,
    enabled: isAdmin,
  });
}
