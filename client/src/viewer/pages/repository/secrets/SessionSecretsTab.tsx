import { Link } from 'react-router-dom';
import { CheckCircle2, Hourglass, Loader2, Trash2 } from 'lucide-react';
import {
  useSessionSecretsQuery,
  useSessionSecretsScope,
} from './SessionSecretsContext';
import {
  SESSION_SECRET_COLUMN_CLASS,
  SESSION_SECRET_COLUMNS,
  SessionSecretRow,
} from './SessionSecretRow';
import {
  groupSessionFindings,
  openCountText,
  openOkSummary,
  repoSecretsHref,
} from './secret-ui';
import { useSecretOkActions } from './useSecretOkActions';

function MarkedOkLink({
  count,
  repoId,
  teamId,
}: {
  count: number;
  repoId: number;
  teamId?: number;
}) {
  if (count === 0) return null;
  return (
    <Link
      to={repoSecretsHref(repoId, teamId, 'ok')}
      data-testid="session-secrets-marked-ok"
      className="text-primary hover:underline"
    >
      {count} marked OK ↗
    </Link>
  );
}

/**
 * Session › Secrets (FR-17b, wireframe `secret-audit-session-tab.svg`), the session owner only:
 * open findings with rule, source, mask, the line link to Logs, both OK actions and "Delete
 * session…"; or "No leaks found" (with "N marked OK ↗" and the rule-set version); or "Not scanned
 * yet". Only masks and value-free locations are shown, never a value.
 */
export function SessionSecretsTab() {
  const scope = useSessionSecretsScope();
  const isOwner = scope?.isOwner === true;
  const query = useSessionSecretsQuery(scope?.sessionId ?? '', isOwner);
  const ok = useSecretOkActions(scope?.repoId ?? 0, scope?.teamId);

  if (!scope || !isOwner) return null;
  if (query.isLoading) {
    return (
      <div className="flex h-32 items-center justify-center">
        <Loader2 className="animate-spin" />
      </div>
    );
  }
  if (query.error || !query.data) {
    return (
      <p className="p-4 text-sm text-destructive">
        Could not load the secret findings of this session.
      </p>
    );
  }
  const data = query.data;
  const { repoId, teamId } = scope;
  const groups = groupSessionFindings(data.findings);
  const summary = openOkSummary(groups);
  const open = groups.filter((g) => !g.finding.ok);

  if (open.length === 0) {
    return (
      <div className="space-y-2 p-4 text-sm" data-testid="session-secrets">
        {data.status === 'pending' ? (
          <p
            className="flex items-center gap-2 text-muted-foreground"
            data-testid="session-secrets-pending"
          >
            <Hourglass className="size-4" />
            Not scanned yet — the background scan has not reached this session.
          </p>
        ) : (
          <p
            className="flex flex-wrap items-center gap-2"
            data-testid="session-secrets-clean"
          >
            <CheckCircle2 className="size-4 text-emerald-600" />
            <span className="font-medium">No leaks found</span>
            {summary.ok > 0 && <span className="text-muted-foreground">·</span>}
            <MarkedOkLink count={summary.ok} repoId={repoId} teamId={teamId} />
          </p>
        )}
        {data.status === 'scanned' && (
          <p className="text-xs text-muted-foreground">
            Scanned with rule set v{data.ruleSetVersion}.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4" data-testid="session-secrets">
      <div>
        <h3
          className="text-sm font-semibold"
          data-testid="session-secrets-heading"
        >
          {openCountText(open.map((g) => g.finding))} in this session
          {summary.ok > 0 && ` · ${summary.ok} marked OK`}
        </h3>
        <p className="text-xs text-muted-foreground">
          Log Hub never stores the secret itself — only a masked preview.
          {data.status === 'pending' &&
            ' Part of this session is not scanned yet.'}
        </p>
      </div>
      <table className="w-full table-fixed text-left">
        <thead className="text-xs text-muted-foreground">
          <tr>
            {SESSION_SECRET_COLUMNS.map((c, i) => (
              <th
                key={c}
                className={`${i === 0 ? 'px-2 py-1 font-normal' : 'py-1 pr-2 font-normal'} ${SESSION_SECRET_COLUMN_CLASS[i]}`}
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {open.map(({ finding: f, note }) => (
            <SessionSecretRow
              key={f.findingKey}
              f={f}
              groupNote={note}
              repo={data.repo ?? null}
              sameKeyElsewhere={
                f.secretId === null
                  ? 0
                  : data.findings.filter(
                      (g) =>
                        g.secretId === f.secretId &&
                        g.findingKey !== f.findingKey,
                    ).length
              }
              repoId={repoId}
              teamId={teamId}
              ok={ok}
            />
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <MarkedOkLink count={summary.ok} repoId={repoId} teamId={teamId} />
        <button
          type="button"
          onClick={scope.onDeleteSession}
          data-testid="secret-delete-session"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-red-700 hover:bg-red-50"
        >
          <Trash2 className="size-3" />
          Delete session…
        </button>
        {open.some((g) => g.finding.secretId !== null) && (
          <span className="text-muted-foreground">
            The only way to remove the value from the server — asks for
            confirmation.
          </span>
        )}
        <Link
          to={repoSecretsHref(repoId, teamId)}
          className="text-primary hover:underline"
        >
          Repo report ↗
        </Link>
      </div>
    </div>
  );
}
