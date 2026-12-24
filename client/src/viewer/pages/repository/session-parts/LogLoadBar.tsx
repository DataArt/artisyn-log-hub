import { useSyncExternalStore } from 'react';
import { cn } from '../../../lib/cn';
import { Button } from '../../../ui/button';
import type { LogLoadStore } from './log-load-store';
import { useSessionParts } from './SessionPartsContext';

const MB = 1024 * 1024;

const noSubscription = (): (() => void) => () => undefined;
const noProgress = (): null => null;

function useLogLoadProgress(store: LogLoadStore | null) {
  return useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    store?.getProgress ?? noProgress,
  );
}

/** Loads the parts that failed again. */
export function RetryLogButton() {
  const { retry } = useSessionParts();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={retry}
      data-testid="session-log-retry"
    >
      Retry
    </Button>
  );
}

/**
 * The bar above the Logs tab while a log of several blocks loads. With `error` it says that the
 * prompts below are only a part of the log and offers a retry. Renders nothing for a log that
 * loads with one request.
 */
export function LogLoadBar({
  error,
  hasPrompts,
}: {
  error: string | null;
  /** Prompts of the loaded part are shown below the bar. */
  hasPrompts: boolean;
}) {
  const { logLoad } = useSessionParts();
  const progress = useLogLoadProgress(logLoad);
  if (progress === null) return null;

  const { loadedBlocks, totalBlocks, loadedBytes, totalBytes } = progress;
  const failed = error !== null;
  const loadedMb = Math.floor(loadedBytes / MB);
  const totalMb = Math.round(totalBytes / MB);
  const pct = totalBytes > 0 ? (loadedBytes / totalBytes) * 100 : 0;
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-x-8 gap-y-2 border-b px-4 py-2 text-xs',
        failed
          ? 'border-red-200 bg-red-50 text-red-700'
          : 'border-amber-300 bg-amber-50 text-amber-700',
      )}
      role={failed ? 'alert' : undefined}
      data-testid="session-log-load-bar"
    >
      <div className="min-w-80">
        <p className="text-sm font-semibold">
          {failed
            ? `The log is not complete: ${loadedMb} of ${totalMb} MB loaded`
            : `Loading the log: ${loadedMb} of ${totalMb} MB`}
        </p>
        <p>
          {failed
            ? `${error}${hasPrompts ? ' The prompts below are only the first part of the log.' : ''}`
            : `Block ${loadedBlocks} of ${totalBlocks}. Prompts appear as they load.`}
        </p>
      </div>
      {failed ? (
        <RetryLogButton />
      ) : (
        <div
          className="h-2 w-60 max-w-full overflow-hidden rounded-full bg-amber-200"
          role="progressbar"
          aria-label="Loading the log"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(pct)}
        >
          <div
            className="h-full rounded-full bg-amber-600 transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}
