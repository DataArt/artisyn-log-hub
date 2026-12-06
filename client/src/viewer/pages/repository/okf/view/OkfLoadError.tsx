/**
 * The error state of both OKF tabs: "No access" for a 403 or 404 (FR-6), one fixed line for anything else.
 */
import { isNoAccessError } from '../../../../api';

export function OkfLoadError({ error }: { error: Error }) {
  const text = isNoAccessError(error)
    ? 'No access'
    : 'Error — KB usage could not be loaded.';
  return (
    <div
      data-testid="okf-error"
      className="rounded-md border border-border bg-card p-6 text-center text-sm text-muted-foreground"
    >
      {text}
    </div>
  );
}
