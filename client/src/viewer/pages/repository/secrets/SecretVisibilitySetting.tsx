import { useMutation, useQueryClient } from '@tanstack/react-query';
import { saveSecretVisibility } from '../../../api';
import type { RepoExposure } from '../../../../models/secrets';
import { secretQueryKeys } from './secret-ui';
import { visibilityText } from './secret-exposure-ui';

type Choice = 'auto' | 'public' | 'private';

/**
 * Settings › Secret files › Repository visibility: what the automatic check found (public /
 * private / unknown with its reason) and the owner's override "This repository is public /
 * private", which wins over the check (self-hosted hosts, offline installs). It sets how loud a
 * key file in git is: a public repository gets the red PUBLIC banner.
 */
export function SecretVisibilitySetting({
  repoId,
  teamId,
  visibility,
  canEdit,
}: {
  repoId: number;
  teamId?: number;
  visibility: RepoExposure;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (isPublic: boolean | null) =>
      saveSecretVisibility(repoId, isPublic),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: secretQueryKeys.all });
    },
  });
  const choice: Choice =
    visibility.source === 'manual'
      ? visibility.isPublic
        ? 'public'
        : 'private'
      : 'auto';
  const probe = visibility.probe;
  const auto =
    probe === null
      ? 'not checked'
      : `${probe.visibility}${probe.checkedAt ? `, checked ${probe.checkedAt.slice(0, 10)}` : ''}`;

  return (
    <div
      className="max-w-2xl space-y-1.5 rounded-md border border-border p-3"
      data-testid="secret-visibility"
    >
      <p className="text-sm font-medium">Repository visibility</p>
      <p className="text-xs" data-testid="secret-visibility-current">
        <span className="font-mono">{visibility.display}</span> —{' '}
        {visibilityText(visibility)}
      </p>
      {visibility.kind === 'local' ? (
        <p className="text-xs text-muted-foreground">
          This repository has no remote: a key file in git stays on this machine
          unless a remote is added.
        </p>
      ) : (
        <>
          <label className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">This repository is</span>
            <select
              className="rounded border border-border bg-background px-2 py-1 text-xs"
              value={choice}
              disabled={!canEdit || save.isPending}
              data-testid="secret-visibility-select"
              onChange={(e) => {
                const v = e.target.value as Choice;
                save.mutate(v === 'auto' ? null : v === 'public');
              }}
            >
              <option value="auto">detect automatically ({auto})</option>
              <option value="public">public</option>
              <option value="private">private</option>
            </select>
          </label>
          <p className="text-[11px] text-muted-foreground">
            Log Hub asks github.com, gitlab.com or bitbucket.org anonymously (at
            most once a day) whether the repository is public; your choice here
            wins. A key file in git of a public repository is shown as a red
            PUBLIC alert — except a certificate bundle (a .pem named bundle, ca,
            chain or cert), which normally holds only public certificates.
            {teamId !== undefined &&
              ' Only the repository owner can change it.'}
          </p>
          {save.error && (
            <p className="text-xs text-destructive">Could not save.</p>
          )}
        </>
      )}
    </div>
  );
}
