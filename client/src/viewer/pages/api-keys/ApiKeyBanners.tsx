import { Copy } from 'lucide-react';
import { useState } from 'react';
import type { CreatedApiKey } from '../../api';
import { copyText } from '../../lib/copyText';

/** What the reveal banner shows: a freshly created key. */
export interface RevealedKey {
  key: CreatedApiKey;
}

function CopyableLine({ text, testId }: { text: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code
        data-testid={testId}
        className="flex-1 min-w-0 text-xs font-mono bg-background border border-border rounded px-2 py-1.5 overflow-x-auto whitespace-nowrap"
      >
        {text}
      </code>
      <button
        className="shrink-0 px-2 py-1.5 text-xs rounded border border-border hover:bg-accent transition-colors"
        onClick={() => {
          void copyText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        {copied ? 'Copied!' : <Copy className="size-3.5" />}
      </button>
    </div>
  );
}

/** The plaintext key, shown once. */
export function ApiKeyRevealBanner({
  revealed,
  onDismiss,
}: {
  revealed: RevealedKey;
  onDismiss: () => void;
}) {
  return (
    <div
      data-testid="api-key-revealed"
      className="p-4 border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700 rounded-md flex flex-col gap-2 max-w-4xl"
    >
      <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
        Save this key — it won&apos;t be shown again.
      </p>
      <CopyableLine text={revealed.key.key} testId="api-key-revealed-key" />
      <button
        className="self-end text-xs text-muted-foreground hover:text-foreground transition-colors"
        onClick={onDismiss}
      >
        Dismiss
      </button>
    </div>
  );
}

/** FR-29: says that some keys are in the old, shorter format. They keep working. */
export function OldFormatKeysBanner({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div
      data-testid="api-keys-old-format-banner"
      className="flex flex-col gap-1 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm max-w-4xl"
    >
      <p className="font-medium text-amber-800">
        {count === 1
          ? '1 key uses the old, shorter format'
          : `${count} keys use the old, shorter format`}
      </p>
      <p className="text-amber-900">They still work.</p>
    </div>
  );
}
