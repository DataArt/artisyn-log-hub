import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { TeamRepository } from '../../../../models/teams';
import {
  addTeamRepository,
  fetchMyRepositories,
  fetchTeamRepositories,
  unlinkTeamRepository,
} from '../../../api';
import { LATE_LIST_STALE_MS } from '../../../lib/list-stale-time';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import {
  areSessionRulesPending,
  isSessionFiltered,
  SessionRulesStatus,
  SessionRulesSummary,
} from './SessionRulesSummary';
import { SessionRulesDialog } from './session-rules/SessionRulesDialog';

interface TeamRepositoriesTabProps {
  teamId: number;
  canManage: boolean;
}

export function TeamRepositoriesTab({
  teamId,
  canManage,
}: TeamRepositoriesTabProps) {
  const queryClient = useQueryClient();
  const [repoUrl, setRepoUrl] = useState('');
  const [repoError, setRepoError] = useState('');
  // FR-4: the only action on a link is Unlink; no data of any user is deleted.
  const [repoToUnlink, setRepoToUnlink] = useState<TeamRepository | null>(null);
  const [unlinkError, setUnlinkError] = useState('');
  const [repoToFilter, setRepoToFilter] = useState<TeamRepository | null>(null);

  const { data: repos = [] } = useQuery({
    queryKey: ['team-repos', teamId],
    queryFn: () => fetchTeamRepositories(teamId),
    staleTime: LATE_LIST_STALE_MS,
    // After a change of the session rules the session count grows until they are applied. The
    // background recompute of a new repository's statistics is not shown: it can take minutes and
    // changes nothing in this list.
    refetchInterval: (query) =>
      query.state.data?.some((r) => areSessionRulesPending(r.sessionRules))
        ? 3000
        : false,
  });

  const { data: myRepos = [] } = useQuery({
    queryKey: ['my-repos'],
    queryFn: fetchMyRepositories,
    staleTime: LATE_LIST_STALE_MS,
  });

  const addRepoMut = useMutation({
    mutationFn: (url: string) => addTeamRepository(teamId, url),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team-repos', teamId] });
      setRepoUrl('');
      setRepoError('');
    },
    onError: (err: unknown) => {
      setRepoError(
        err instanceof Error ? err.message : 'Failed to add repository',
      );
    },
  });

  const unlinkRepoMut = useMutation({
    mutationFn: (repoId: number) => unlinkTeamRepository(teamId, repoId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team-repos', teamId] });
      setUnlinkError('');
    },
    onError: (err: unknown) => {
      setUnlinkError(
        err instanceof Error ? err.message : 'Failed to unlink repository',
      );
    },
  });

  return (
    <div className="flex flex-col gap-4">
      {repos.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No repositories added yet.
        </p>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground text-left">
                <th className="pb-2 font-medium">URL</th>
                <th className="pb-2 font-medium">Visible sessions</th>
                <th className="pb-2 font-medium w-20 text-right">Sessions</th>
                {canManage && (
                  <th className="pb-2 font-medium text-right">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {repos.map((r: TeamRepository) => {
                // Rules can hide every session, so a filtered link with none is no orphan.
                const isOrphan =
                  r.sessionCount === 0 && !isSessionFiltered(r.sessionRules);
                return (
                  <tr
                    key={r.id}
                    data-testid="team-repo-row"
                    className={`border-b border-border align-top ${
                      isOrphan
                        ? 'border-l-2 border-l-orange-500 bg-orange-50 dark:bg-orange-950/20'
                        : ''
                    }`}
                  >
                    <td className="py-2 pl-2 pr-4">
                      <span className="block max-w-xs truncate">
                        {r.repoUrl}
                      </span>
                      <SessionRulesStatus rules={r.sessionRules} />
                    </td>
                    <td className="py-2 pr-4">
                      <SessionRulesSummary rules={r.sessionRules} />
                    </td>
                    <td className="py-2 text-right w-20 tabular-nums">
                      {r.sessionCount}
                    </td>
                    {canManage && (
                      <td className="space-x-2 whitespace-nowrap py-2 pl-4 text-right">
                        {/* An older server has no session rules to edit. */}
                        {r.sessionRules && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-xs"
                            onClick={() => setRepoToFilter(r)}
                            data-testid="team-repo-edit-rules"
                          >
                            Edit rules
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-xs"
                          onClick={() => setRepoToUnlink(r)}
                        >
                          Unlink
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {unlinkError && (
            <p className="text-xs text-destructive">{unlinkError}</p>
          )}
        </>
      )}

      {canManage && (
        <>
          {/* Manual URL input */}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (repoUrl.trim()) addRepoMut.mutate(repoUrl.trim());
            }}
          >
            <input
              className="flex-1 border border-border rounded px-3 py-1.5 text-sm bg-background focus:outline-none focus:ring-1 focus:ring-ring"
              placeholder="Paste repository URL… (recommended way - attach repo via My API Keys -> Full Auto Install and pick repo from list)"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={addRepoMut.isPending}>
              {addRepoMut.isPending ? 'Adding…' : 'Add'}
            </Button>
          </form>
          {addRepoMut.isPending && (
            <p
              className="flex items-center gap-2 text-xs text-muted-foreground"
              data-testid="team-repo-adding"
            >
              <Loader2 className="size-3 animate-spin" />
              Adding {addRepoMut.variables}…
            </p>
          )}
          {repoError && (
            // A 409 names the reason (FR-3: no current member has uploaded sessions for the URL).
            <p
              className="text-xs text-destructive"
              role="alert"
              data-testid="team-repo-add-error"
            >
              {repoError}
            </p>
          )}

          {/* My repos not yet in this team */}
          {(() => {
            const teamUrls = new Set(
              repos.map((r: TeamRepository) => r.repoUrl),
            );
            const available = myRepos.filter((r) => !teamUrls.has(r.repoUrl));
            if (available.length === 0) return null;
            return (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  My repositories
                </p>
                <ul className="flex flex-col gap-1">
                  {available.map((r) => {
                    const adding =
                      addRepoMut.isPending &&
                      addRepoMut.variables === r.repoUrl;
                    return (
                      <li
                        key={r.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 border border-border rounded-md bg-card/50 ${
                          addRepoMut.isPending
                            ? 'cursor-default opacity-60'
                            : 'hover:bg-accent/30 cursor-pointer'
                        }`}
                        aria-disabled={addRepoMut.isPending}
                        onClick={() => {
                          if (!addRepoMut.isPending)
                            addRepoMut.mutate(r.repoUrl);
                        }}
                      >
                        <span className="text-sm truncate">{r.repoUrl}</span>
                        <span className="flex items-center gap-1 text-xs text-muted-foreground shrink-0">
                          {adding && (
                            <Loader2 className="size-3 animate-spin" />
                          )}
                          {adding ? 'Adding…' : '+ Add'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}
        </>
      )}

      {repoToFilter?.sessionRules && (
        <SessionRulesDialog
          teamId={teamId}
          linkId={repoToFilter.id}
          repoUrl={repoToFilter.repoUrl}
          saved={repoToFilter.sessionRules}
          onClose={() => setRepoToFilter(null)}
        />
      )}

      <ConfirmDialog
        open={repoToUnlink !== null}
        header={`Unlink ${repoToUnlink?.repoUrl ?? ''}?`}
        message="The team stops seeing sessions for this URL. No repository, session, log, tag or budget of any user is deleted."
        confirmLabel="Unlink"
        onConfirm={() => {
          if (repoToUnlink) unlinkRepoMut.mutate(repoToUnlink.id);
          setRepoToUnlink(null);
        }}
        onCancel={() => setRepoToUnlink(null)}
      />
    </div>
  );
}
