import { useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type {
  SecretKeyFilesResponse,
  SecretReportResponse,
} from '../../../../models/secrets';
import { cn } from '../../../lib/cn';
import { SecretRow } from './SecretRow';
import { SECRET_SEVERITIES, type SecretSubTab } from './secret-ui';
import type { useSecretOkActions } from './useSecretOkActions';

interface Props {
  report: SecretReportResponse;
  keyFiles: SecretKeyFilesResponse | undefined;
  repoId: number;
  teamId?: number;
  ok: ReturnType<typeof useSecretOkActions>;
  onSubTab: (tab: SecretSubTab) => void;
}

function Tile({
  label,
  value,
  hint,
  tone,
  onClick,
  testId,
}: {
  label: string;
  value: number | string;
  hint: string;
  tone: 'red' | 'amber' | 'slate' | 'sky';
  onClick?: () => void;
  testId: string;
}) {
  const toneClass = {
    red: 'text-red-700',
    amber: 'text-amber-700',
    slate: 'text-slate-700',
    sky: 'text-sky-700',
  }[tone];
  const body = (
    <>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('text-xl font-semibold tabular-nums', toneClass)}>
        {value}
      </div>
      <div className="text-[11px] text-muted-foreground">{hint}</div>
    </>
  );
  const cls =
    'min-w-36 rounded-md border border-border bg-background px-3 py-2 text-left';
  return onClick ? (
    <button
      type="button"
      className={cn(cls, 'hover:bg-accent/40')}
      onClick={onClick}
      data-testid={testId}
    >
      {body}
    </button>
  ) : (
    <div className={cls} data-testid={testId}>
      {body}
    </div>
  );
}

const selectCls =
  'rounded border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring';

/**
 * Repo Secrets › Findings (FR-13, wireframe `secret-audit-report.svg`): tiles of open findings,
 * filters, one row per secret with its travel and both OK actions, and the line counting what is
 * marked OK with a link to Marked OK (FR-15: nothing OK disappears without a count).
 */
export function SecretFindingsView({
  report,
  keyFiles,
  repoId,
  teamId,
  ok,
  onSubTab,
}: Props) {
  const [severity, setSeverity] = useState<string>('all');
  const [source, setSource] = useState<string>('all');
  const [rule, setRule] = useState<string>('all');

  const allSources = useMemo(
    () => [...new Set(report.secrets.flatMap((s) => s.sources))].sort(),
    [report.secrets],
  );
  const allRules = useMemo(
    () => [...new Set(report.secrets.map((s) => s.ruleId))].sort(),
    [report.secrets],
  );
  const shown = report.secrets.filter(
    (s) =>
      (severity === 'all' || s.severity === severity) &&
      (source === 'all' || s.sources.includes(source)) &&
      (rule === 'all' || s.ruleId === rule),
  );
  const openKeyFiles = keyFiles?.files.filter((f) => !f.ok).length;

  return (
    <div className="flex flex-col gap-4" data-testid="secrets-findings">
      <div className="flex flex-wrap gap-2">
        <Tile
          label="Critical"
          value={report.tiles.critical}
          hint="open findings · critical"
          tone="red"
          testId="secrets-tile-critical"
        />
        <Tile
          label="Sent into a tool"
          value={report.tiles.sentIntoTool}
          hint="shell · MCP · file write · web"
          tone="red"
          testId="secrets-tile-into"
        />
        <Tile
          label="Tool output"
          value={report.tiles.outOfTool}
          hint="came back from a tool"
          tone="amber"
          testId="secrets-tile-out"
        />
        <Tile
          label="Keyword / context"
          value={report.tiles.keyword}
          hint="a value next to a secret-like name"
          tone="slate"
          testId="secrets-tile-keyword"
        />
        <Tile
          label="Secret file read"
          value={report.tiles.info}
          hint="info — seen in a file read"
          tone="sky"
          testId="secrets-tile-info"
        />
        <Tile
          label="Key files in git"
          value={openKeyFiles ?? '…'}
          hint="see the tab"
          tone="amber"
          testId="secrets-tile-key-files"
          onClick={() => onSubTab('key-files')}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="text-muted-foreground">Severity</span>
        <div className="flex gap-1" role="group">
          {['all', ...SECRET_SEVERITIES].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSeverity(s)}
              data-testid={`secrets-filter-severity-${s}`}
              className={cn(
                'rounded px-2 py-0.5 capitalize ring-1 ring-border',
                severity === s ? 'bg-accent font-medium' : 'hover:bg-accent/50',
              )}
            >
              {s}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1">
          <span className="text-muted-foreground">Source</span>
          <select
            className={selectCls}
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="all">Any source</option>
            {allSources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-muted-foreground">Rule</span>
          <select
            className={selectCls}
            value={rule}
            onChange={(e) => setRule(e.target.value)}
          >
            <option value="all">Any rule</option>
            {allRules.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>

      {report.secrets.length === 0 ? (
        <div
          className="flex items-center gap-2 text-sm text-emerald-700"
          data-testid="secrets-none"
        >
          <CheckCircle2 className="size-4" />
          No open findings in your sessions of this repository.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-6" />
                <th className="py-1 pr-2 font-normal">Severity</th>
                <th className="py-1 pr-2 font-normal">Rule</th>
                <th className="py-1 pr-2 font-normal">Secret (mask)</th>
                <th className="py-1 pr-2 font-normal">
                  Travel: origin → where it went
                </th>
                <th className="py-1 pr-2 text-right font-normal">Your sess.</th>
                <th className="py-1 pr-2 text-right font-normal">Others</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((s, i) => (
                <SecretRow
                  key={
                    s.secretId ??
                    `${s.ruleId}:${s.occurrences[0]?.findingKey ?? i}`
                  }
                  secret={s}
                  repoId={repoId}
                  teamId={teamId}
                  okPending={ok.pending}
                  defaultOpen={i === 0}
                  onOkSecret={(secretId) =>
                    ok.markOk({ scope: 'secret', secretId })
                  }
                  onOkFinding={(findingKey) =>
                    ok.markOk({ scope: 'finding', findingKey })
                  }
                  onOkFile={(filePath) =>
                    ok.markOk({ scope: 'file', filePath })
                  }
                />
              ))}
              {shown.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="py-3 text-center text-xs text-muted-foreground"
                  >
                    No secret matches these filters ({report.secrets.length} in
                    total).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {report.okCount > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800 ring-1 ring-emerald-100"
          data-testid="secrets-ok-count"
        >
          <span>
            {report.okCount} {report.okCount === 1 ? 'finding' : 'findings'}{' '}
            marked OK by you {report.okCount === 1 ? 'is' : 'are'} not listed
            here.
          </span>
          <button
            type="button"
            className="font-medium underline-offset-2 hover:underline"
            onClick={() => onSubTab('ok')}
            data-testid="secrets-ok-count-link"
          >
            View marked OK →
          </button>
        </div>
      )}

      {ok.error && (
        <p className="text-xs text-destructive">Error: the OK mark failed.</p>
      )}

      <p className="max-w-4xl text-[11px] text-muted-foreground">
        One row = one secret (HMAC fingerprint) = one or more findings. "OK,
        this secret" covers all its findings, also future ones in the same
        sources; "OK, this finding" covers one. "Others" counts the same secret
        in other people's sessions of a team you share — counts only, never
        their details. "Delete session…" is the only way to remove a secret from
        the server copy.
      </p>
    </div>
  );
}
