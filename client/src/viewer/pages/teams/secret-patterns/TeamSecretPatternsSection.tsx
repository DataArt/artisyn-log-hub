import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  deleteTeamSecretPattern,
  fetchTeamSecretPatterns,
  isNoAccessError,
  teamSecretPatternApi,
} from '../../../api';
import type { TeamSecretPatternRow } from '../../../../models/secrets';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import { SeverityChip } from '../../repository/secrets/SecretChips';
import { secretQueryKeys } from '../../repository/secrets/secret-ui';
import { disabledReasonText } from './secret-pattern-copy';
import { TeamSecretPatternForm } from './TeamSecretPatternForm';

interface Props {
  teamId: number;
  canManage: boolean;
}

/**
 * Team › Settings › Secret patterns (FR-2b, wireframe `secret-audit-team-patterns.svg`): the
 * team's own key formats as regexes, scanned on top of the built-in rules in every session of
 * the team's repositories. The owner and managers add, edit and delete them; members see them read-only.
 * A disabled pattern shows why, and the header shows the re-scan progress.
 */
export function TeamSecretPatternsSection({ teamId, canManage }: Props) {
  const queryClient = useQueryClient();
  const queryKey = secretQueryKeys.teamPatterns(teamId);
  const query = useQuery({
    queryKey,
    queryFn: () => fetchTeamSecretPatterns(teamId),
    // Keep the re-scan progress moving while sessions are pending.
    refetchInterval: (q) => {
      const r = q.state.data?.rescan;
      return r && r.done < r.total ? 10_000 : false;
    },
  });
  // `null` = no form; `'new'` = add form; a row = edit form.
  const [editing, setEditing] = useState<TeamSecretPatternRow | 'new' | null>(
    null,
  );
  const [deleting, setDeleting] = useState<TeamSecretPatternRow | null>(null);

  const done = () => {
    setEditing(null);
    void queryClient.invalidateQueries({ queryKey: secretQueryKeys.all });
  };
  const remove = useMutation({
    mutationFn: (id: number) => deleteTeamSecretPattern(teamId, id),
    onSuccess: () => {
      setDeleting(null);
      done();
    },
  });

  const data = query.data;

  return (
    <section className="flex flex-col gap-3" data-testid="team-secret-patterns">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-base font-semibold">Secret patterns</h2>
        {data && (
          <span
            className="text-xs text-muted-foreground"
            data-testid="team-secret-patterns-version"
          >
            pattern version {data.version} · re-scan {data.rescan.done} /{' '}
            {data.rescan.total} sessions
          </span>
        )}
      </div>
      <p className="max-w-3xl text-xs text-muted-foreground">
        Your team's own key formats, scanned on top of the built-in rules in
        every session of this team's repositories (members' sessions only). Only
        a mask and an HMAC fingerprint are stored, never the value.{' '}
        {canManage
          ? 'You manage the team and edit these patterns.'
          : 'Read-only: the team owner and managers edit these patterns.'}
      </p>

      {query.isLoading ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : query.error || !data ? (
        <p className="text-sm text-muted-foreground">
          {isNoAccessError(query.error) ? 'No access' : 'Error'}
        </p>
      ) : data.patterns.length === 0 ? (
        <p className="text-sm text-muted-foreground">No team patterns yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-2 font-normal">Severity</th>
                <th className="py-1 pr-2 font-normal">Name</th>
                <th className="py-1 pr-2 font-normal">Regex</th>
                <th className="py-1 pr-2 font-normal">Examples</th>
                <th className="py-1 pr-2 font-normal">State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.patterns.map((p) => (
                <Fragment key={p.id}>
                  <tr
                    className="border-t border-border align-top"
                    data-testid="team-secret-pattern-row"
                    data-state={p.disabledReason ? 'disabled' : 'active'}
                  >
                    <td className="py-1.5 pr-2">
                      <SeverityChip severity={p.severity} />
                    </td>
                    <td className="py-1.5 pr-2">{p.name}</td>
                    <td className="py-1.5 pr-2 break-all font-mono text-xs">
                      {p.regex}
                    </td>
                    <td className="py-1.5 pr-2 text-xs whitespace-nowrap">
                      {p.examplesMatch.length} match
                      {p.examplesNoMatch.length > 0 &&
                        ` · ${p.examplesNoMatch.length} no match`}
                    </td>
                    <td className="py-1.5 pr-2 text-xs">
                      {p.disabledReason ? (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 ring-1 ring-amber-200">
                          disabled
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 ring-1 ring-emerald-100">
                          active
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-1 text-right whitespace-nowrap">
                      {canManage && (
                        <>
                          <Button
                            size="xs"
                            variant="ghost"
                            data-testid="team-secret-pattern-edit"
                            onClick={() => setEditing(p)}
                          >
                            <Pencil /> Edit
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label="Delete pattern"
                            data-testid="team-secret-pattern-delete"
                            onClick={() => setDeleting(p)}
                          >
                            <Trash2 />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                  {p.disabledReason && (
                    <tr data-testid="team-secret-pattern-disabled">
                      <td />
                      <td
                        colSpan={5}
                        className="pb-2 pr-2 text-xs text-amber-800"
                      >
                        <span className="inline-flex items-start gap-1">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          {disabledReasonText(p.disabledReason)}
                        </span>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canManage && editing === null && (
        <div>
          <Button
            size="sm"
            variant="outline"
            data-testid="team-secret-pattern-add"
            onClick={() => setEditing('new')}
          >
            <Plus /> Add pattern
          </Button>
        </div>
      )}
      {canManage && editing !== null && (
        <TeamSecretPatternForm
          key={editing === 'new' ? 'new' : editing.id}
          api={teamSecretPatternApi(teamId)}
          pattern={editing === 'new' ? undefined : editing}
          onDone={done}
        />
      )}

      <p className="max-w-3xl text-[11px] text-muted-foreground">
        Findings of a team pattern look like any other (rule = pattern name,
        mask, HMAC, both OK actions). A single repository, in a team or not, can
        add its own key formats in its Settings › Secrets. Safety: a regex with
        nested quantifiers or backreferences is rejected on save; each pattern
        runs with a 50 ms per-transcript time limit, and a pattern that hits it
        is disabled and shown with the reason.
      </p>

      {remove.error && <p className="text-xs text-destructive">Error</p>}
      <ConfirmDialog
        open={deleting !== null}
        header="Delete pattern?"
        message={`“${deleting?.name ?? ''}” stops being scanned and its findings are removed when the team's sessions are re-scanned.`}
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
