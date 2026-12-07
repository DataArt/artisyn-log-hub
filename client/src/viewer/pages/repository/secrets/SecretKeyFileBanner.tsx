import { AlertOctagon, AlertTriangle } from 'lucide-react';
import type { SecretKeyFilesResponse } from '../../../../models/secrets';
import { visibilityText } from './secret-exposure-ui';

/**
 * The loud part of key files in git, on top of the repository Secrets tab: a red PUBLIC banner
 * when an open key file is in a public repository, a red banner when one is in a repository with
 * a remote (with "is it public?" when visibility is unknown). Nothing for local-only, other
 * repositories or certificate bundles — those stay in the Key files tab.
 */
export function SecretKeyFileBanner({
  data,
  onOpen,
}: {
  data: SecretKeyFilesResponse | undefined;
  onOpen: () => void;
}) {
  const open = data?.files.filter((f) => !f.ok) ?? [];
  const pub = open.filter((f) => f.level === 'public');
  const remote = open.filter((f) => f.level === 'remote');
  if (!data?.repo || (pub.length === 0 && remote.length === 0)) return null;
  const repo = data.repo;
  const names = (pub.length > 0 ? pub : remote).map((f) => f.path).join(', ');
  if (pub.length > 0) {
    return (
      <div
        role="alert"
        className="flex items-start gap-3 rounded-md bg-red-700 px-4 py-3 text-white"
        data-testid="secrets-public-key-file-banner"
      >
        <AlertOctagon className="mt-0.5 size-5 shrink-0" />
        <div className="space-y-1 text-sm">
          <p className="font-semibold">
            PUBLIC repository: a key file is in git — once pushed, anyone can
            read it. Remove it from the index now and rotate the key.
          </p>
          <p className="font-mono text-xs opacity-90">
            {repo.display} · {names}
          </p>
          <button type="button" onClick={onOpen} className="text-xs underline">
            Key files in git →
          </button>
        </div>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-md bg-red-50 px-4 py-3 text-red-800 ring-1 ring-red-300"
      data-testid="secrets-remote-key-file-banner"
    >
      <AlertTriangle className="mt-0.5 size-5 shrink-0" />
      <div className="space-y-1 text-sm">
        <p className="font-semibold">
          A key file is in git of a repository with a remote ({repo.display}) —
          the next push sends it there.
        </p>
        <p className="font-mono text-xs">{names}</p>
        {repo.isPublic === null && (
          <p className="text-xs" data-testid="secrets-visibility-hint">
            Visibility: {visibilityText(repo)}. Is this repository public? Mark
            it in Settings › Secret files.
          </p>
        )}
        <button type="button" onClick={onOpen} className="text-xs underline">
          Key files in git →
        </button>
      </div>
    </div>
  );
}
