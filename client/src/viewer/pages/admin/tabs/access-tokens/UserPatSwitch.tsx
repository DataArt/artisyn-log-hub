import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AdminUser } from '../../../../../models/admin';
import { setUserPatAllowed } from '../../../../api';
import { Switch } from '../../../../ui/switch';
import { ADMIN_PAT_KEY } from './pat-queries';

const USERS_KEY = ['admin-users'];

/** Allows one user to create and use personal access tokens (Users tab). */
export function UserPatSwitch({
  user,
  onError,
}: {
  user: AdminUser;
  onError: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (allowed: boolean) => setUserPatAllowed(user.id, allowed),
    onSuccess: async (_, allowed) => {
      // A user list that was requested before the change must not bring the old value back.
      await queryClient.cancelQueries({ queryKey: USERS_KEY });
      queryClient.setQueryData<AdminUser[]>(USERS_KEY, (list) =>
        list?.map((u) =>
          u.id === user.id ? { ...u, patAllowed: allowed } : u,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ADMIN_PAT_KEY });
    },
    onError: () =>
      onError(`Could not change "PATs allowed" for ${user.email}.`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: USERS_KEY }),
  });

  return (
    <Switch
      checked={user.patAllowed}
      disabled={mutation.isPending}
      onCheckedChange={(allowed) => mutation.mutate(allowed)}
      title="Off rejects the user's personal access tokens without revoking them"
      aria-label={`PATs allowed for ${user.email}`}
      data-testid="admin-user-pat-allowed"
    />
  );
}
