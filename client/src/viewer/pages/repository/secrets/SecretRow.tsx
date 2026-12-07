import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import type {
  SecretOccurrence,
  SecretReportSecret,
} from '../../../../models/secrets';
import { DeleteSessionAction } from './DeleteSessionAction';
import { MaskText, OkButton, SeverityChip, SourceChip } from './SecretChips';
import { formatSecretTime, secretLineHref, shortSessionId } from './secret-ui';

interface Props {
  secret: SecretReportSecret;
  repoId: number;
  teamId?: number;
  okPending: boolean;
  onOkSecret: (secretId: string) => void;
  onOkFinding: (findingKey: string) => void;
  onOkFile: (filePath: string) => void;
  defaultOpen?: boolean;
}

/** Tool or MCP server + tool of an occurrence, for its source chip. */
function occurrenceDetail(o: SecretOccurrence): string | null {
  if (o.mcpServer) {
    const tool = o.toolName?.split('__').pop() ?? '';
    return `${o.mcpServer}__${tool}`;
  }
  return o.toolName;
}

/**
 * One secret of the report (one HMAC fingerprint, or one secret file for a value-less finding):
 * the travel from origin to every source it reached, "OK, this secret" (or "OK, this file
 * always"), and its occurrences — only the caller's own — with "OK, this finding", Open ↗ and
 * "Delete session…".
 */
export function SecretRow({
  secret,
  repoId,
  teamId,
  okPending,
  onOkSecret,
  onOkFinding,
  onOkFile,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const secretId = secret.secretId;
  const sessions = new Set(secret.occurrences.map((o) => o.sessionId)).size;
  const openOccurrences = secret.occurrences.filter((o) => !o.ok);
  // A value-less finding (secret file read) is grouped by path; its location is that path.
  const filePath =
    secret.secretId === null ? (secret.occurrences[0]?.location ?? null) : null;
  const firstBySource = new Map<string, SecretOccurrence>();
  for (const o of secret.occurrences)
    if (!firstBySource.has(o.source)) firstBySource.set(o.source, o);

  return (
    <Fragment>
      <tr
        className="border-t border-border align-top"
        data-testid="secret-row"
        data-rule={secret.ruleId}
      >
        <td className="py-2 pl-2 pr-1">
          <button
            type="button"
            aria-label={open ? 'Collapse' : 'Expand'}
            onClick={() => setOpen((v) => !v)}
            className="rounded p-0.5 text-muted-foreground hover:bg-accent"
            data-testid="secret-row-toggle"
          >
            {open ? (
              <ChevronDown className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
          </button>
        </td>
        <td className="py-2 pr-2">
          <SeverityChip severity={secret.severity} />
        </td>
        <td className="py-2 pr-2">
          <div className="text-sm font-medium">{secret.ruleId}</div>
          <div className="text-xs text-muted-foreground">
            {secret.occurrences.length}{' '}
            {secret.occurrences.length === 1 ? 'finding' : 'findings'}
            {openOccurrences.length < secret.occurrences.length &&
              ` · ${secret.occurrences.length - openOccurrences.length} OK`}
          </div>
        </td>
        <td className="py-2 pr-2">
          {secret.secretId !== null ? (
            <MaskText mask={secret.mask} />
          ) : (
            <span className="text-xs text-muted-foreground">
              — (no value in transcript)
            </span>
          )}
        </td>
        <td className="py-2 pr-2">
          <div className="flex flex-wrap items-center gap-1">
            {secret.sources.map((s, i) => (
              <Fragment key={s}>
                {i > 0 && (
                  <ArrowRight className="size-3 text-muted-foreground" />
                )}
                <SourceChip
                  source={s}
                  detail={(() => {
                    const o = firstBySource.get(s);
                    return o ? occurrenceDetail(o) : null;
                  })()}
                />
              </Fragment>
            ))}
          </div>
        </td>
        <td className="py-2 pr-2 text-right tabular-nums text-sm">
          {sessions}
        </td>
        <td
          className="py-2 pr-2 text-right tabular-nums text-sm"
          data-testid="secret-row-others"
          title="The same secret in other people's sessions: counts only"
        >
          {secret.others.people > 0
            ? `${secret.others.people} pers. · ${secret.others.sessions} sess.`
            : '—'}
        </td>
        <td className="py-2 pr-2 text-right">
          {secretId !== null ? (
            <OkButton
              label="OK, this secret"
              testId="secret-ok-secret"
              disabled={okPending}
              onClick={() => onOkSecret(secretId)}
            />
          ) : filePath !== null ? (
            <OkButton
              label="OK, this file always"
              testId="secret-ok-file"
              disabled={okPending}
              onClick={() => onOkFile(filePath)}
            />
          ) : null}
        </td>
      </tr>
      {open && (
        <tr className="bg-muted/30" data-testid="secret-occurrences">
          <td />
          <td colSpan={7} className="pb-3 pr-2">
            <div className="mb-1 text-xs text-muted-foreground">
              Occurrences of this secret in your sessions, oldest first — the
              first row is the origin.
            </div>
            <table className="w-full text-xs">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 font-normal">When</th>
                  <th className="py-1 pr-2 font-normal">Session</th>
                  <th className="py-1 pr-2 font-normal">Source</th>
                  <th className="py-1 pr-2 font-normal">
                    Where (value replaced)
                  </th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {secret.occurrences.map((o, i) => (
                  <tr
                    key={o.findingKey}
                    className="border-t border-border/60 align-top"
                    data-testid="secret-occurrence"
                    data-ok={o.ok ? 'true' : 'false'}
                  >
                    <td className="py-1 pr-2 whitespace-nowrap">
                      {i === 0 && (
                        <span className="mr-1 rounded bg-slate-100 px-1 text-[10px] uppercase text-slate-600">
                          origin
                        </span>
                      )}
                      {formatSecretTime(o.at)}
                    </td>
                    <td className="py-1 pr-2 font-mono">
                      {shortSessionId(o.sessionId)}
                    </td>
                    <td className="py-1 pr-2">
                      <SourceChip
                        source={o.source}
                        detail={occurrenceDetail(o)}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <span className="text-muted-foreground">
                        line {o.line}
                      </span>
                      {o.location && (
                        <span className="ml-1 break-all font-mono">
                          · {o.location}
                        </span>
                      )}
                    </td>
                    <td className="py-1 pr-1">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {o.ok ? (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                            OK
                          </span>
                        ) : (
                          <OkButton
                            label="OK, this finding"
                            testId="secret-ok-finding"
                            disabled={okPending}
                            onClick={() => onOkFinding(o.findingKey)}
                          />
                        )}
                        <DeleteSessionAction
                          sessionId={o.sessionId}
                          repoId={repoId}
                          teamId={teamId}
                        />
                        <Link
                          to={secretLineHref(repoId, teamId, o)}
                          data-testid="secret-open-line"
                          className="inline-flex items-center gap-0.5 text-primary hover:underline"
                        >
                          Open
                          <ExternalLink className="size-3" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Your sessions only. Stored per finding: rule, source, location,
              mask and an HMAC fingerprint — never the value.
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}
