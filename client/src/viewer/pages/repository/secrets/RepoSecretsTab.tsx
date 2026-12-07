import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import {
  fetchSecretKeyFiles,
  fetchSecretOkMarks,
  fetchSecretReport,
  fetchTeams,
  isNoAccessError,
} from '../../../api';
import { cn } from '../../../lib/cn';
import { SecretFindingsView } from './SecretFindingsView';
import { SecretKeyFileBanner } from './SecretKeyFileBanner';
import { SecretKeyFilesView } from './SecretKeyFilesView';
import { SecretMarkedOkView } from './SecretMarkedOkView';
import { TeamSecretAggregates } from './TeamSecretAggregates';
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
 * repository. Sub-tabs Findings / Marked OK / Key files in git live in the `stab` URL param. In a
 * team context the team aggregates (FR-14) come first.
 */
export function RepoSecretsTab({ repoId, teamId }: Props) {
  const { subTab, setSubTab } = useSecretSubTab();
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
      </div>

      <SecretKeyFileBanner data={kf} onOpen={() => setSubTab('key-files')} />

      {team && <TeamSecretAggregates team={team} />}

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
