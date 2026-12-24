import type { SystemInfoLogBlocksMigration } from '../../../../models';
import { Card } from './system-card';

/**
 * Whether the card has anything to tell: bodies remain (the failed ones included), or the server
 * could not read the progress. An older server sends no progress at all.
 */
export function hasLogBlocksMigrationNews(
  migration: SystemInfoLogBlocksMigration | undefined,
): migration is SystemInfoLogBlocksMigration {
  return (
    migration !== undefined &&
    (migration.remaining > 0 || migration.lastError !== null)
  );
}

/** Admin System tab card for the background move of old log bodies to block storage. */
export function LogBlocksMigrationCard({
  migration,
}: {
  migration: SystemInfoLogBlocksMigration;
}) {
  const { moved, remaining, failed, lastError } = migration;
  const total = moved + remaining;
  // Rounded down: 100% only when nothing remains.
  const percent = total > 0 ? Math.floor((moved / total) * 100) : 0;

  return (
    <Card label="Log storage migration" testId="log-blocks-migration-card">
      {remaining > 0 && (
        <>
          <div
            className="mt-2 text-sm font-bold text-foreground"
            data-testid="log-blocks-migration-moved"
          >
            {moved.toLocaleString()} of {total.toLocaleString()} logs moved (
            {percent}%)
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-emerald-600"
              style={{ width: `${percent}%` }}
            />
          </div>
          <div
            className="mt-1.5 text-sm font-bold text-foreground"
            data-testid="log-blocks-migration-remaining"
          >
            {remaining.toLocaleString()} remaining ·{' '}
            <span className={failed > 0 ? 'text-red-600' : undefined}>
              {failed.toLocaleString()} failed
            </span>
          </div>
        </>
      )}
      {lastError !== null && (
        <div
          className="mt-1 text-xs text-red-500 break-words"
          data-testid="log-blocks-migration-error"
        >
          Last error: {lastError}
        </div>
      )}
      <div className="mt-1 text-[11px] text-muted-foreground">
        Logs of earlier versions move to the new storage in the background and
        stay readable meanwhile.
        {failed > 0 && ' Failed ones are tried again in the next pass.'}
      </div>
    </Card>
  );
}
