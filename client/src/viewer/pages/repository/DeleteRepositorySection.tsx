import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { removeMyRepository } from '../../api';
import { routes } from '../../hooks/useHashRoute';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/confirm-dialog';

// ---------------------------------------------------------------------------
// DeleteRepositorySection — the owner removes the repository from their list
// ---------------------------------------------------------------------------

export function DeleteRepositorySection({ repoId }: { repoId: number }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setError(null);
    setLoading(true);
    try {
      await removeMyRepository(repoId);
      setOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['my-repos'] }),
        queryClient.invalidateQueries({ queryKey: ['team-repos'] }),
      ]);
      void navigate(routes.main);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete repository');
      setLoading(false);
    }
  }

  return (
    <div>
      <h3 className="text-sm font-medium">Delete repository</h3>
      <p className="mt-1 mb-3 text-xs text-muted-foreground">
        Removes this repository from your list together with all your sessions
        and data in it. Other users who have the same repository keep it and
        their sessions; if nobody else has it, the repository is deleted
        entirely. A hook still installed in this repository will upload new
        sessions again.
      </p>
      <Button
        size="sm"
        variant="destructive"
        disabled={loading}
        onClick={() => setOpen(true)}
      >
        {loading ? 'Deleting…' : 'Delete repository'}
      </Button>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <ConfirmDialog
        open={open}
        header="Delete repository"
        message="Permanently delete this repository from your list with all your sessions and data in it? This cannot be undone."
        confirmLabel={loading ? 'Deleting…' : 'Delete'}
        cancelLabel="Cancel"
        destructive
        requiresTyping="confirm"
        onConfirm={() => void handleConfirm()}
        onCancel={() => {
          if (!loading) setOpen(false);
        }}
      />
    </div>
  );
}
