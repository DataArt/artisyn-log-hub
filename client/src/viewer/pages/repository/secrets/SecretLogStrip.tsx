import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, KeyRound, Trash2 } from 'lucide-react';
import { cn } from '../../../lib/cn';
import type { SecretLogMarkers } from './SecretLogMarkersContext';
import { useSessionSecretsScope } from './SessionSecretsContext';
import { repoSecretsHref } from './secret-ui';

/**
 * The strip above the session log (FR-17, wireframe `secret-audit-session-logs.svg`): every
 * finding of the session as `line · source · rule` (grey once marked OK), prev / next to step
 * through their markers, the repo report link and "Delete session…". Owner only — it is rendered
 * only when `useSecretLogMarkers` returned markers.
 */
export function SecretLogStrip({ markers }: { markers: SecretLogMarkers }) {
  const scope = useSessionSecretsScope();
  const { findings, focusedKey, focus } = markers;
  const current = findings.findIndex((f) => f.findingKey === focusedKey);
  const openCount = findings.filter((f) => !f.ok).length;
  const step = (delta: number) => {
    const from = current < 0 ? (delta > 0 ? -1 : 0) : current;
    const next = (from + delta + findings.length) % findings.length;
    focus(findings[next].findingKey);
  };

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
        {findings.length} secret{' '}
        {findings.length === 1 ? 'finding' : 'findings'} in this session
        {openCount < findings.length &&
          ` · ${findings.length - openCount} marked OK`}
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {findings.map((f) => (
          <button
            key={f.findingKey}
            type="button"
            onClick={() => focus(f.findingKey)}
            data-testid="secret-log-strip-item"
            data-ok={f.ok ? 'true' : 'false'}
            className={cn(
              'rounded px-1.5 py-0.5 font-mono ring-1',
              f.ok
                ? 'bg-slate-50 text-slate-500 ring-slate-200'
                : 'bg-background text-red-700 ring-red-200',
              f.findingKey === focusedKey && 'ring-2 ring-primary',
            )}
          >
            line {f.line} · {f.source} · {f.ruleId}
          </button>
        ))}
      </div>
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
