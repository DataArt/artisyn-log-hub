import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, KeyRound, Trash2 } from 'lucide-react';
import { cn } from '../../../lib/cn';
import type { SecretLogMarkers } from './SecretLogMarkersContext';
import { useSessionSecretsScope } from './SessionSecretsContext';
import {
  findingHeadline,
  groupSessionFindings,
  openOkSummary,
  plainText,
  repoSecretsHref,
  secretDiagnosis,
  transcriptLabelText,
} from './secret-ui';

/**
 * The strip above the session log (FR-17, wireframe `secret-audit-session-logs.svg`): every
 * finding of the session as `line N · <what> — <where>` with the full diagnosis as its tooltip
 * (grey once marked OK), sorted by line and stable; identical key-file findings of the session
 * and its sub-agents are one item (×N). The counts are those of the Secrets tab (open · marked
 * OK). At most about three rows show until "Show all"; a click scrolls to and highlights the
 * marker. Prev / next step through the markers. Owner only — it is rendered only when
 * `useSecretLogMarkers` returned markers, and hidden when no finding is open (all marked OK).
 */
export function SecretLogStrip({ markers }: { markers: SecretLogMarkers }) {
  const scope = useSessionSecretsScope();
  const { findings, focusedKey, focus } = markers;
  const [expanded, setExpanded] = useState(false);
  const groups = useMemo(
    () =>
      groupSessionFindings(
        [...findings].sort(
          (a, b) =>
            (a.at ?? '').localeCompare(b.at ?? '') ||
            a.logId - b.logId ||
            a.line - b.line,
        ),
      ),
    [findings],
  );
  const summary = openOkSummary(groups);
  const manyTranscripts = new Set(findings.map((f) => f.logId)).size > 1;
  // Red only for an open finding that needs attention; info / low ones are neutral.
  const openCount = groups.filter(
    (g) =>
      !g.finding.ok &&
      g.finding.severity !== 'info' &&
      g.finding.severity !== 'low',
  ).length;
  const current = groups.findIndex((g) =>
    g.members.some((m) => m.findingKey === focusedKey),
  );
  const step = (delta: number) => {
    const from = current < 0 ? (delta > 0 ? -1 : 0) : current;
    const next = (from + delta + groups.length) % groups.length;
    focus(groups[next].finding.findingKey);
  };

  // Nothing open: no strip. Marked-OK findings stay greyed at their lines and on the Secrets tab.
  if (summary.open === 0) return null;

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2 text-xs',
        openCount > 0
          ? 'border-red-200 bg-red-50/70 dark:bg-red-950/20'
          : 'border-border bg-muted/30',
      )}
      data-testid="secret-log-strip"
    >
      <span className="inline-flex items-center gap-1.5 font-medium">
        <KeyRound
          className={cn(
            'size-3.5',
            openCount > 0 ? 'text-red-600' : 'text-muted-foreground',
          )}
        />
        {summary.open} open secret {summary.open === 1 ? 'finding' : 'findings'}{' '}
        in this session
        {summary.ok > 0 && ` · ${summary.ok} marked OK`}
      </span>
      <div
        className={cn(
          'flex w-full flex-wrap items-center gap-1',
          !expanded && 'max-h-[4.75rem] overflow-hidden',
        )}
        data-testid="secret-log-strip-items"
      >
        {groups.map(({ finding: f, members }) => (
          <button
            key={f.findingKey}
            type="button"
            onClick={() => focus(f.findingKey)}
            data-testid="secret-log-strip-item"
            data-ok={f.ok ? 'true' : 'false'}
            title={`${plainText(secretDiagnosis({ ...f, repo: markers.repo }))}\n(rule ${f.ruleId} · source ${f.source})`}
            aria-current={
              members.some((m) => m.findingKey === focusedKey)
                ? 'true'
                : undefined
            }
            className={cn(
              'rounded px-1.5 py-0.5 text-left ring-1',
              f.ok
                ? 'bg-slate-50 text-slate-500 ring-slate-200'
                : f.severity === 'info' || f.severity === 'low'
                  ? 'bg-background text-slate-700 ring-slate-300'
                  : 'bg-background text-red-700 ring-red-200',
              members.some((m) => m.findingKey === focusedKey) &&
                'ring-2 ring-primary',
            )}
          >
            <span className="text-muted-foreground">line {f.line} · </span>
            {manyTranscripts && (
              <span className="text-muted-foreground">
                {transcriptLabelText(f.session)} ·{' '}
              </span>
            )}
            {findingHeadline(f)}
            {members.length > 1 && (
              <span className="ml-1 font-medium">×{members.length}</span>
            )}
          </button>
        ))}
      </div>
      {groups.length > 4 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          data-testid="secret-log-strip-toggle"
          className="text-primary hover:underline"
        >
          {expanded ? 'Show fewer' : `Show all ${groups.length}`}
        </button>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => step(-1)}
          data-testid="secret-log-prev"
          className="inline-flex items-center rounded px-1.5 py-0.5 hover:bg-accent"
        >
          <ChevronLeft className="size-3.5" />
          prev
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          data-testid="secret-log-next"
          className="inline-flex items-center rounded px-1.5 py-0.5 hover:bg-accent"
        >
          next
          <ChevronRight className="size-3.5" />
        </button>
      </div>
      <Link
        to={repoSecretsHref(markers.repoId, markers.teamId)}
        className="text-primary hover:underline"
      >
        Repo report ↗
      </Link>
      {scope && (
        <button
          type="button"
          onClick={scope.onDeleteSession}
          data-testid="secret-log-delete-session"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-red-700 hover:bg-red-50"
        >
          <Trash2 className="size-3" />
          Delete session…
        </button>
      )}
    </div>
  );
}
