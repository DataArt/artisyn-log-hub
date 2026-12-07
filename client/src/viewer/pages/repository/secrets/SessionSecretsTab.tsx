import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Hourglass, Loader2, Trash2 } from 'lucide-react';
import type { SessionSecretFinding } from '../../../../models/secrets';
import { MaskText, SeverityChip, SourceChip } from './SecretChips';
import { SecretFindingActions, type SecretOkApi } from './SecretFindingActions';
import { isMcpLeak, McpLeakExplanation } from './SecretMcpCallCard';
import {
  useSessionSecretsQuery,
  useSessionSecretsScope,
} from './SessionSecretsContext';
import { repoSecretsHref, secretLineHref } from './secret-ui';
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

function FindingRow({
  f,
  repoId,
  teamId,
  ok,
}: {
  f: SessionSecretFinding;
  repoId: number;
  teamId?: number;
  ok: SecretOkApi;
}) {
  const mcp = isMcpLeak(f);
  const rowCls = mcp ? 'bg-red-50 text-red-900' : '';
  return (
    <Fragment>
      {mcp && (
        <tr className="border-t border-red-200 bg-red-50 text-red-800">
          <td colSpan={6} className="px-2 pt-2">
            <McpLeakExplanation finding={f} />
          </td>
        </tr>
      )}
      <tr
        className={`border-t border-border align-top ${rowCls}`}
        data-testid="session-secret-row"
        data-source={f.source}
        data-rule={f.ruleId}
      >
        <td className="px-2 py-1.5">
          <SeverityChip severity={f.severity} />
        </td>
        <td className="py-1.5 pr-2 text-sm">{f.ruleId}</td>
        <td className="py-1.5 pr-2">
          <SourceChip source={f.source} detail={f.mcpServer ?? f.toolName} />
        </td>
        <td className="py-1.5 pr-2">
          <MaskText mask={f.mask} />
        </td>
        <td className="py-1.5 pr-2 text-xs">
          <Link
            to={secretLineHref(repoId, teamId, f)}
            data-testid="session-secret-line-link"
            className="text-primary hover:underline"
          >
            Logs · line {f.line} ↗
          </Link>
          {f.location && (
            <div className="mt-0.5 break-all font-mono text-muted-foreground">
              {f.location}
            </div>
          )}
        </td>
        <td className="py-1.5 pr-2">
          <SecretFindingActions finding={f} ok={ok} />
        </td>
      </tr>
    </Fragment>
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
  const open = data.findings.filter((f) => !f.ok);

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
            {data.okCount > 0 && (
              <span className="text-muted-foreground">·</span>
            )}
            <MarkedOkLink
              count={data.okCount}
              repoId={repoId}
              teamId={teamId}
            />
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
        <h3 className="text-sm font-semibold">
          {open.length} secret {open.length === 1 ? 'finding' : 'findings'} in
          this session
        </h3>
        <p className="text-xs text-muted-foreground">
          Only rule, source, location, mask and an HMAC fingerprint are stored —
          never the value.
          {data.status === 'pending' &&
            ' Part of this session is not scanned yet.'}
        </p>
      </div>
      <table className="w-full max-w-5xl text-left">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="px-2 py-1 font-normal">Severity</th>
            <th className="py-1 pr-2 font-normal">Rule</th>
            <th className="py-1 pr-2 font-normal">Source</th>
            <th className="py-1 pr-2 font-normal">Mask</th>
            <th className="py-1 pr-2 font-normal">Where</th>
            <th className="py-1 pr-2 font-normal">Actions</th>
          </tr>
        </thead>
        <tbody>
          {open.map((f) => (
            <FindingRow
              key={f.findingKey}
              f={f}
              repoId={repoId}
              teamId={teamId}
              ok={ok}
            />
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <MarkedOkLink count={data.okCount} repoId={repoId} teamId={teamId} />
        <button
          type="button"
          onClick={scope.onDeleteSession}
          data-testid="secret-delete-session"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-red-700 hover:bg-red-50"
        >
          <Trash2 className="size-3" />
          Delete session…
        </button>
        <span className="text-muted-foreground">
          The only way to remove the value from the server — asks for
          confirmation.
        </span>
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
