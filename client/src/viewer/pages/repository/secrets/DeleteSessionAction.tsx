import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { deleteSession } from '../../../api';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import { secretQueryKeys } from './secret-ui';

interface Props {
  sessionId: string;
  repoId: number;
  teamId?: number;
}

/**
 * "Delete session…" of a finding's occurrence row (FR-17a): the existing session delete with the
 * same confirmation as the session pane. Deleting the session is the only way to remove a secret
 * from the server copy; it also deletes the session's findings.
 */
export function DeleteSessionAction({ sessionId, repoId, teamId }: Props) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => deleteSession(sessionId),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: secretQueryKeys.all });
      void queryClient.invalidateQueries({
        queryKey: ['repo-sessions', repoId, teamId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['repo-sessions-branch', repoId, teamId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['repo-summary', repoId, teamId],
      });
    },
  });

  return (
    <>
      <button
        type="button"
        data-testid="secret-delete-session"
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-red-700 hover:bg-red-50"
        onClick={() => setOpen(true)}
        disabled={mutation.isPending}
      >
        <Trash2 className="size-3" />
        Delete session…
      </button>
      {mutation.isError && (
        <span className="text-xs text-destructive">Error</span>
      )}
      <ConfirmDialog
        open={open}
        header="Remove Session?"
        message="This will permanently delete all logs and data for this session, including its secret findings. This action cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive={true}
        onConfirm={() => mutation.mutate()}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
