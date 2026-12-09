import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  deleteRepoSecretPattern,
  fetchRepoSecretPatterns,
  isNoAccessError,
  repoSecretPatternApi,
} from '../../../api';
import type { TeamSecretPatternRow } from '../../../../models/secrets';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import { SeverityChip } from './SecretChips';
import { secretQueryKeys } from './secret-ui';
import { disabledReasonText } from '../../teams/secret-patterns/secret-pattern-copy';
import { TeamSecretPatternForm } from '../../teams/secret-patterns/TeamSecretPatternForm';

interface Props {
  repoId: number;
  teamId?: number;
}

function StateChip({ disabledReason }: { disabledReason: string | null }) {
  return disabledReason ? (
    <span
      className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 ring-1 ring-amber-200"
      title={disabledReasonText(disabledReason)}
    >
      disabled
    </span>
  ) : (
    <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 ring-1 ring-emerald-100">
      active
    </span>
  );
}

/**
 * Settings › Secrets › Key formats of this repository (2026-12-08 secret-settings-layout): the
 * repository owner's own regex patterns, scanned in the owner's sessions of this repository in
 * a team or not, and below them the team patterns that also apply (read-only; edited in
 * Team › Settings). Only a regex is stored, never a key.
 */
export function RepoSecretPatternsSection({ repoId, teamId }: Props) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: secretQueryKeys.repoPatterns(repoId, teamId),
    queryFn: () => fetchRepoSecretPatterns(repoId, teamId),
  });
  const [editing, setEditing] = useState<TeamSecretPatternRow | 'new' | null>(
    null,
  );
  const [deleting, setDeleting] = useState<TeamSecretPatternRow | null>(null);

  const done = () => {
    setEditing(null);
    void queryClient.invalidateQueries({ queryKey: secretQueryKeys.all });
  };
  const remove = useMutation({
    mutationFn: (id: number) => deleteRepoSecretPattern(repoId, id),
    onSuccess: () => {
      setDeleting(null);
      done();
    },
  });

  const data = query.data;
  const canEdit = data?.canEdit === true;

  return (
    <section className="flex flex-col gap-3" data-testid="repo-secret-patterns">
      <div>
        <h3 className="text-sm font-semibold">
          Key formats of this repository
        </h3>
        <p className="text-xs text-muted-foreground">
          Your own key formats as regular expressions, scanned on top of the
          built-in rules in your sessions of this repository — in a team or not.
          A finding stores only a mask and an HMAC fingerprint; the key itself
          is never stored here, only the regex you write.
        </p>
      </div>

      {query.isLoading ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : query.error || !data ? (
        <p className="text-sm text-muted-foreground">
          {isNoAccessError(query.error) ? 'No access' : 'Error'}
        </p>
      ) : (
        <>
          {data.patterns.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No key formats for this repository yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-normal">Severity</th>
                    <th className="py-1 pr-3 font-normal">Name</th>
                    <th className="py-1 pr-3 font-normal">Regex</th>
                    <th className="py-1 pr-3 font-normal">State</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.patterns.map((p) => (
                    <tr
                      key={p.id}
                      className="border-t border-border align-top"
                      data-testid="repo-secret-pattern-row"
                    >
                      <td className="py-1.5 pr-3">
                        <SeverityChip severity={p.severity} />
                      </td>
                      <td className="py-1.5 pr-3">{p.name}</td>
                      <td className="max-w-md py-1.5 pr-3 break-all font-mono text-xs">
                        {p.regex}
                      </td>
                      <td className="py-1.5 pr-3 text-xs">
                        <StateChip disabledReason={p.disabledReason} />
                      </td>
                      <td className="py-1.5 whitespace-nowrap">
                        {canEdit && (
                          <>
                            <Button
                              size="xs"
                              variant="ghost"
                              data-testid="repo-secret-pattern-edit"
                              onClick={() => setEditing(p)}
                            >
                              <Pencil /> Edit
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              aria-label="Delete key format"
                              data-testid="repo-secret-pattern-delete"
                              onClick={() => setDeleting(p)}
                            >
                              <Trash2 />
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canEdit && editing === null && (
            <div>
              <Button
                size="sm"
                variant="outline"
                data-testid="repo-secret-pattern-add"
                onClick={() => setEditing('new')}
              >
                <Plus /> Add key format
              </Button>
            </div>
          )}
          {canEdit && editing !== null && (
            <TeamSecretPatternForm
              key={editing === 'new' ? 'new' : editing.id}
              api={repoSecretPatternApi(repoId)}
              pattern={editing === 'new' ? undefined : editing}
              onDone={done}
            />
          )}
          {!canEdit && (
            <p className="text-xs text-muted-foreground">
              Read-only: the repository owner edits these.
            </p>
          )}

          <div
            className="flex flex-col gap-1"
            data-testid="repo-secret-team-patterns"
          >
            <h4 className="text-xs font-semibold">
              Team key formats that also apply
            </h4>
            {data.teamPatterns.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                None — no team that holds this repository has secret patterns.
              </p>
            ) : (
              <>
                <ul className="flex flex-col gap-1 text-xs">
                  {data.teamPatterns.map((p) => (
                    <li
                      key={`${p.teamId}\u0000${p.name}`}
                      className="flex flex-wrap items-center gap-2"
                      data-testid="repo-secret-team-pattern"
                    >
                      <SeverityChip severity={p.severity} />
                      <span>{p.name}</span>
                      <span className="break-all font-mono text-muted-foreground">
                        {p.regex}
                      </span>
                      <span className="text-muted-foreground">
                        · team “{p.teamName}”
                      </span>
                      {p.disabledReason && (
                        <StateChip disabledReason={p.disabledReason} />
                      )}
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-muted-foreground">
                  Edited by the team owner and managers in Team › Settings ›
                  Secret patterns.
                </p>
              </>
            )}
          </div>
        </>
      )}

      {remove.error && (
        <p className="flex items-center gap-1 text-xs text-destructive">
          <AlertTriangle className="size-3.5" /> Error
        </p>
      )}
      <ConfirmDialog
        open={deleting !== null}
        header="Delete key format?"
        message={`“${deleting?.name ?? ''}” stops being scanned and its findings are removed when this repository's sessions are re-scanned.`}
        confirmLabel="Delete"
        destructive={true}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id);
        }}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}
