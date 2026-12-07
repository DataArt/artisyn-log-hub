import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Plus, X } from 'lucide-react';
import {
  fetchSecretFiles,
  isNoAccessError,
  resetSecretFiles,
  saveSecretFiles,
} from '../../../api';
import type { SecretFilesResponse } from '../../../../models/secrets';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import { RepoSecretPatternsSection } from './RepoSecretPatternsSection';
import { SecretVisibilitySetting } from './SecretVisibilitySetting';
import { secretQueryKeys, sessionLabelText } from './secret-ui';

const MAX_PATTERNS = 200;
const MAX_PATTERN_LENGTH = 500;

interface Props {
  repoId: number;
  teamId?: number;
}

/** The first hook version that reports the project's permissions.deny Read(...) rules. */
const DENY_RULES_HOOK_VERSION = [3, 6, 0];

/** "3.6.0 — reports deny rules" / "3.4.0 — too old, update the hook to get the default list". */
function hookVersionNote(version: string): string {
  const parts = version.split(/[.-]/).map((p) => Number.parseInt(p, 10));
  let newEnough = true;
  for (let i = 0; i < DENY_RULES_HOOK_VERSION.length; i++) {
    const v = Number.isFinite(parts[i]) ? parts[i] : 0;
    if (v !== DENY_RULES_HOOK_VERSION[i]) {
      newEnough = v > DENY_RULES_HOOK_VERSION[i];
      break;
    }
  }
  return newEnough
    ? `hook ${version} — reports deny rules`
    : `hook ${version} — too old, update the hook to get the default list`;
}

function Heading({ data }: { data: SecretFilesResponse }) {
  if (data.source === 'custom') {
    return (
      <p className="text-sm font-medium" data-testid="secret-files-source">
        Explicit list (saved for this repository)
      </p>
    );
  }
  if (data.source === 'deny-rules') {
    return (
      <div data-testid="secret-files-source">
        <p className="text-sm font-medium">
          Default from permissions.deny (no explicit list saved)
        </p>
        <p className="text-xs text-muted-foreground">
          {data.fromSessionId && (
            <>
              from session{' '}
              <span title={`session ${data.fromSessionId}`}>
                {sessionLabelText(data.fromSessionId, data.fromSession)}
              </span>
            </>
          )}
          {data.hookVersion && ` · ${hookVersionNote(data.hookVersion)}`}
        </p>
      </div>
    );
  }
  return (
    <div data-testid="secret-files-source">
      <p className="text-sm font-medium">No rules reported</p>
      <p className="text-xs text-muted-foreground">
        The list is empty: no session in this repository reported
        permissions.deny Read(...) rules. Hooks before the deny-rules release do
        not send them — update the hook, or the repository simply has no deny
        rules.
        {data.hookVersion &&
          ` Last reported hook: ${hookVersionNote(data.hookVersion)}.`}
      </p>
    </div>
  );
}

/**
 * Settings › Secrets (tab id `secret-files`; FR-12, wireframe `secret-audit-settings.svg`): the
 * repository visibility, the path patterns whose read is reported as an informational "secret
 * file read" (with no saved list the default is the permissions.deny Read(...) rules the hook
 * reported; editing saves an explicit list and "Reset to default" drops it) and the repository's
 * own key formats with the team ones that also apply. The repository owner edits all of it from
 * any view, personal or team (`canEdit` from the server, 2026-12-08 secret-settings-layout).
 */
export function SecretFilesSettings({ repoId, teamId }: Props) {
  const queryClient = useQueryClient();
  const queryKey = secretQueryKeys.secretFiles(repoId, teamId);
  const query = useQuery({
    queryKey,
    queryFn: () => fetchSecretFiles(repoId, teamId),
  });
  const [draft, setDraft] = useState<string[] | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  // The server says whether the caller owns this repository row (personal or team view alike);
  // an older server without the field keeps the old rule (personal view only).
  const canEdit = query.data?.canEdit ?? teamId === undefined;

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: secretQueryKeys.all });
  const save = useMutation({
    mutationFn: (patterns: string[]) => saveSecretFiles(repoId, patterns),
    onSuccess: (result) => {
      queryClient.setQueryData(queryKey, result);
      setDraft(null);
      void refresh();
    },
  });
  const reset = useMutation({
    mutationFn: () => resetSecretFiles(repoId),
    onSuccess: () => {
      setConfirmReset(false);
      setDraft(null);
      void refresh();
    },
  });

  if (query.isLoading) {
    return <Loader2 className="size-5 animate-spin text-muted-foreground" />;
  }
  if (query.error || !query.data) {
    return (
      <p className="text-sm text-muted-foreground">
        {isNoAccessError(query.error) ? 'No access' : 'Error'}
      </p>
    );
  }
  const data = query.data;
  const cleaned = (draft ?? []).map((p) => p.trim()).filter((p) => p !== '');
  const tooLong = cleaned.some((p) => p.length > MAX_PATTERN_LENGTH);
  const tooMany = cleaned.length > MAX_PATTERNS;

  return (
    <div className="flex flex-col gap-4" data-testid="secret-files-settings">
      {data.visibility && (
        <SecretVisibilitySetting
          repoId={repoId}
          teamId={teamId}
          visibility={data.visibility}
          canEdit={canEdit}
        />
      )}

      <div>
        <h3
          className="text-sm font-semibold"
          data-testid="secret-files-heading"
        >
          Files Claude must not read
        </h3>
        <p className="text-xs text-muted-foreground">
          A read of a matching file is listed as "secret file read" (info).
          Reading a file is never a finding by itself unless a secret shows up
          in the transcript.
        </p>
      </div>
      <Heading data={data} />

      {draft === null ? (
        <>
          {data.patterns.length > 0 && (
            <ul
              className="flex flex-col gap-1 rounded-md border border-border p-2 font-mono text-xs"
              data-testid="secret-files-list"
            >
              {data.patterns.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                data-testid="secret-files-edit"
                onClick={() => setDraft([...data.patterns, ''])}
              >
                {data.patterns.length > 0 ? (
                  <>
                    <Pencil className="size-3.5" /> Edit list
                  </>
                ) : (
                  <>
                    <Plus className="size-3.5" /> Add pattern
                  </>
                )}
              </Button>
              {data.source === 'custom' && (
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="secret-files-reset"
                  onClick={() => setConfirmReset(true)}
                >
                  Reset to default
                </Button>
              )}
              <span className="text-xs text-muted-foreground">
                Editing saves an explicit list; "Reset to default" returns to
                permissions.deny.
              </span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Read-only: the repository owner edits this list.
            </p>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2" data-testid="secret-files-editor">
          {draft.map((p, i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                className="w-full max-w-xl rounded border border-border bg-background px-2 py-1 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                value={p}
                placeholder="Read(./.env)"
                data-testid="secret-files-input"
                onChange={(e) =>
                  setDraft(draft.map((x, j) => (j === i ? e.target.value : x)))
                }
              />
              <button
                type="button"
                aria-label="Remove pattern"
                className="rounded p-1 text-muted-foreground hover:bg-accent"
                onClick={() => setDraft(draft.filter((_, j) => j !== i))}
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          <div>
            <Button
              size="sm"
              variant="ghost"
              data-testid="secret-files-add"
              onClick={() => setDraft([...draft, ''])}
            >
              <Plus className="size-3.5" /> Add pattern
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Patterns use Claude Code Read(...) glob syntax, so a deny rule can
            be pasted as is.
          </p>
          {(tooLong || tooMany) && (
            <p className="text-xs text-destructive">
              At most {MAX_PATTERNS} patterns of up to {MAX_PATTERN_LENGTH}{' '}
              characters each.
            </p>
          )}
          {save.error && <p className="text-xs text-destructive">Error</p>}
          <div className="flex gap-2">
            <Button
              size="sm"
              data-testid="secret-files-save"
              disabled={save.isPending || tooLong || tooMany}
              onClick={() => save.mutate(cleaned)}
            >
              Save
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {reset.error && <p className="text-xs text-destructive">Error</p>}
      <ConfirmDialog
        open={confirmReset}
        header="Reset to default?"
        message="The saved list is dropped and the repository goes back to the permissions.deny Read(...) rules its sessions report. Sessions are re-scanned."
        confirmLabel="Reset"
        onConfirm={() => reset.mutate()}
        onCancel={() => setConfirmReset(false)}
      />

      <div className="border-t border-border pt-4">
        <RepoSecretPatternsSection repoId={repoId} teamId={teamId} />
      </div>
    </div>
  );
}
