import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import type { SecretOccurrence } from '../../../../models/secrets';
import { DeleteSessionAction } from './DeleteSessionAction';
import { OkButton, SourceChip } from './SecretChips';
import { FoundInCell } from './SecretDiagnosis';
import {
  formatSecretTime,
  secretLineHref,
  sessionLabelText,
} from './secret-ui';

/** Tool or MCP server + tool of an occurrence, for its source chip. */
export function occurrenceDetail(o: SecretOccurrence): string | null {
  if (o.mcpServer) {
    const tool = o.toolName?.split('__').pop() ?? '';
    return `${o.mcpServer}__${tool}`;
  }
  return o.toolName;
}

/**
 * The occurrences of one report secret, oldest first (the first is the origin): when, session,
 * source, "Found in" (a short command, a file base name, the prompt — never a local path) and the
 * row actions "OK, this finding", "Delete session…" and Open ↗ (the line link).
 */
export function SecretOccurrencesTable({
  occurrences,
  repoId,
  teamId,
  okPending,
  onOkFinding,
}: {
  occurrences: SecretOccurrence[];
  repoId: number;
  teamId?: number;
  okPending: boolean;
  onOkFinding: (findingKey: string) => void;
}) {
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted-foreground">
        <tr>
          <th className="py-1 pr-2 font-normal">When</th>
          <th className="py-1 pr-2 font-normal">Session</th>
          <th className="py-1 pr-2 font-normal">Source</th>
          <th className="py-1 pr-2 font-normal">Found in</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {occurrences.map((o, i) => (
          <tr
            key={o.findingKey}
            className="border-t border-border/60 align-top"
            data-testid="secret-occurrence"
            data-ok={o.ok ? 'true' : 'false'}
          >
            <td className="py-1 pr-2 whitespace-nowrap">
              {i === 0 && !o.seenAgain && (
                <span className="mr-1 rounded bg-slate-100 px-1 text-[10px] uppercase text-slate-600">
                  origin
                </span>
              )}
              {formatSecretTime(o.at)}
              {o.seenAgain && i === 0 && (
                <span
                  className="ml-1 rounded bg-amber-50 px-1 text-[10px] text-amber-800 ring-1 ring-amber-200"
                  data-testid="secret-seen-elsewhere"
                  title="The same value was first seen in another session or repository, outside this list"
                >
                  first seen elsewhere
                </span>
              )}
              {o.seenAgain && i > 0 && (
                <span
                  className="ml-1 rounded bg-amber-50 px-1 text-[10px] text-amber-800 ring-1 ring-amber-200"
                  data-testid="secret-seen-again"
                  title="The same value was in an earlier session of yours"
                >
                  seen again
                </span>
              )}
            </td>
            <td className="max-w-xs py-1 pr-2" title={`session ${o.sessionId}`}>
              {sessionLabelText(o.sessionId, o.session)}
            </td>
            <td className="py-1 pr-2">
              <SourceChip source={o.source} detail={occurrenceDetail(o)} />
            </td>
            <td className="py-1 pr-2">
              <FoundInCell occurrence={o} />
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
  );
}
