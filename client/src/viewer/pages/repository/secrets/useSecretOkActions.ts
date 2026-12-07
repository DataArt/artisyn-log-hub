import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addSecretOkMark, deleteSecretOkMark } from '../../../api';
import type { SecretOkMarkInput } from '../../../../models/secrets';
import { secretQueryKeys } from './secret-ui';

/**
 * The "OK" actions of the secret audit (FR-15 / FR-16): add a mark (this finding / this secret /
 * this file) and undo one. Both refresh every secret query, since a mark changes the report, the
 * key files, the Marked OK list and the session Secrets tab at once.
 */
export function useSecretOkActions(repoId: number, teamId?: number) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: secretQueryKeys.all });

  const add = useMutation({
    mutationFn: (input: SecretOkMarkInput) =>
      addSecretOkMark(repoId, input, teamId),
    onSuccess: refresh,
  });
  const undo = useMutation({
    mutationFn: (markId: number) => deleteSecretOkMark(repoId, markId, teamId),
    onSuccess: refresh,
  });

  return {
    markOk: (input: SecretOkMarkInput) => add.mutate(input),
    undo: (markId: number) => undo.mutate(markId),
    pending: add.isPending || undo.isPending,
    error: add.error ?? undo.error,
  };
}
