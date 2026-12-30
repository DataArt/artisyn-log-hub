import { useQuery } from '@tanstack/react-query';
import { Loader2, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  fetchSecretKeyFiles,
  fetchSecretOkMarks,
  fetchSecretReport,
  fetchTeams,
  isNoAccessError,
} from '../../../api';
import { routes } from '../../../hooks/useHashRoute';
import { cn } from '../../../lib/cn';
import { LATE_LIST_STALE_MS } from '../../../lib/list-stale-time';
import { SecretFindingsView } from './SecretFindingsView';
import { SecretKeyFileBanner } from './SecretKeyFileBanner';
import { SecretKeyFilesView } from './SecretKeyFilesView';
import { SecretMarkedOkView } from './SecretMarkedOkView';
import {
  secretQueryKeys,
  useSecretSubTab,
  type SecretSubTab,
} from './secret-ui';
import { useSecretOkActions } from './useSecretOkActions';

interface Props {
  repoId: number;
  teamId?: number;
}

function QueryState({ error }: { error: unknown }) {
  return (
    <p className="text-sm text-muted-foreground">
      {isNoAccessError(error) ? 'No access' : 'Error'}
    </p>
  );
}

/**
 * Repository › Secrets (FR-13 – FR-16): the secret leak audit of the caller's own sessions of this
 * repository. Sub-tabs Findings / Marked OK / Key files in git live in the `stab` URL param. It
 * shows only this repository in every context; the team aggregates (FR-14) live on the team page's
 * Secrets tab, which a team context links to (2026-12-08 secret-settings-layout).
 */
export function RepoSecretsTab({ repoId, teamId }: Props) {
  const { subTab, setSubTab } = useSecretSubTab();
  const navigate = useNavigate();
  const ok = useSecretOkActions(repoId, teamId);

  const report = useQuery({
    queryKey: secretQueryKeys.report(repoId, teamId),
    queryFn: () => fetchSecretReport(repoId, teamId),
  });
  const keyFiles = useQuery({
    queryKey: secretQueryKeys.keyFiles(repoId, teamId),
    queryFn: () => fetchSecretKeyFiles(repoId, teamId),
  });
  const marks = useQuery({
    queryKey: secretQueryKeys.okMarks(repoId, teamId),
    queryFn: () => fetchSecretOkMarks(repoId, teamId),
  });
  const { data: teams = [] } = useQuery({
    queryKey: ['teams'],
    queryFn: fetchTeams,
    staleTime: LATE_LIST_STALE_MS,
    enabled: teamId !== undefined,
  });
  const team =
    teamId !== undefined ? teams.find((t) => t.id === teamId) : undefined;

  const subTabs: { id: SecretSubTab; label: string }[] = [
    { id: 'findings', label: 'Findings' },
    {
      id: 'ok',
      label: marks.data ? `Marked OK (${marks.data.length})` : 'Marked OK',
    },
    { id: 'key-files', label: 'Key files in git' },
  ];

  const scan = report.data?.scan;
  const kf = keyFiles.data;

  return (
    <div
      className="h-full overflow-auto p-4 flex flex-col gap-4"
      data-testid="repo-secrets-tab"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-2">
        <div className="flex gap-1" role="tablist">
          {subTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              data-testid={`secrets-subtab-${t.id}`}
              onClick={() => setSubTab(t.id)}
              className={cn(
                'rounded px-2.5 py-1 text-sm',
                subTab === t.id
                  ? 'bg-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent/50',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {subTab === 'key-files' && kf ? (
          <span
            className="text-xs text-muted-foreground"
            data-testid="secrets-git-status-known"
          >
            Git status known for {kf.sessionsWithGitStatus} of{' '}
            {kf.totalSessions} sessions (
            {kf.totalSessions - kf.sessionsWithGitStatus} had none)
          </span>
        ) : scan ? (
          <span
            className="text-xs text-muted-foreground"
            data-testid="secrets-scan-status"
          >
            Rule set v{scan.ruleSetVersion} · scanned {scan.scannedSessions} /{' '}
            {scan.totalSessions} sessions
            {scan.pendingSessions > 0 && ` · ${scan.pendingSessions} pending`}
          </span>
        ) : null}
        <span
          className="flex items-center gap-2 text-xs text-muted-foreground"
          data-testid="secrets-repo-scope"
        >
          This repository · your own sessions
          {team && (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-primary hover:underline"
              data-testid="secrets-open-team"
              onClick={() => {
                void navigate(routes.team(team.id), {
                  state: { teamTab: 'secrets' },
                });
              }}
            >
              <Users className="size-3" />
              Team “{team.name}” totals
            </button>
          )}
        </span>
      </div>

      <SecretKeyFileBanner data={kf} onOpen={() => setSubTab('key-files')} />

      {subTab === 'findings' &&
        (report.isLoading ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : report.error ? (
          <QueryState error={report.error} />
        ) : report.data ? (
          <SecretFindingsView
            report={report.data}
            keyFiles={kf}
            repoId={repoId}
            teamId={teamId}
            ok={ok}
            onSubTab={setSubTab}
          />
        ) : null)}

      {subTab === 'ok' &&
        (marks.isLoading ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : marks.error ? (
          <QueryState error={marks.error} />
        ) : marks.data ? (
          <SecretMarkedOkView marks={marks.data} ok={ok} />
        ) : null)}

      {subTab === 'key-files' &&
        (keyFiles.isLoading ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : keyFiles.error ? (
          <QueryState error={keyFiles.error} />
        ) : kf ? (
          <SecretKeyFilesView
            data={kf}
            repoId={repoId}
            teamId={teamId}
            ok={ok}
            onSubTab={setSubTab}
          />
        ) : null)}
    </div>
  );
}
