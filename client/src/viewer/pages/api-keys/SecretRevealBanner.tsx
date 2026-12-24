import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';

/** A new key or token in plaintext, shown once. */
export function SecretRevealBanner({
  title,
  value,
  testId,
  valueTestId,
  onDismiss,
}: {
  title: string;
  value: string;
  testId: string;
  valueTestId: string;
  onDismiss: () => void;
}) {
  const { copied, copy } = useCopyToClipboard(value, 2000);
  return (
    <div
      data-testid={testId}
      className="p-4 border border-amber-300 bg-amber-50 rounded-md flex flex-col gap-2"
    >
      <p className="text-sm font-medium text-amber-800">{title}</p>
      <div className="flex items-center gap-2">
        <code
          data-testid={valueTestId}
          className="flex-1 min-w-0 text-xs font-mono bg-background border border-border rounded px-2 py-1.5 overflow-x-auto whitespace-nowrap"
        >
          {value}
        </code>
        <button
          type="button"
          className="shrink-0 px-2 py-1.5 text-xs rounded border border-border bg-background hover:bg-accent transition-colors"
          onClick={copy}
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <button
        type="button"
        className="self-end text-xs text-muted-foreground hover:text-foreground transition-colors"
        onClick={onDismiss}
      >
        Dismiss
      </button>
    </div>
  );
}
