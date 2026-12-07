import { Check } from 'lucide-react';
import { cn } from '../../../lib/cn';
import { severityClass, sourceClass } from './secret-ui';
import { sourceWords } from './secret-rule-info';

export function SeverityChip({
  severity,
  reason,
}: {
  severity: string;
  /** Why this level (`severityReason`), as the tooltip. */
  reason?: string;
}) {
  return (
    <span
      title={reason}
      className={cn(
        'inline-block rounded px-1.5 py-0.5 text-[11px] font-medium',
        severityClass(severity),
      )}
    >
      {severity}
    </span>
  );
}

/** A source (`prompt`, `into:mcp`, …) with the tool or MCP server when known. */
export function SourceChip({
  source,
  detail,
}: {
  source: string;
  detail?: string | null;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]',
        sourceClass(source),
      )}
      title={`source ${source}${detail ? ` · ${detail}` : ''}`}
      data-source={source}
    >
      {sourceWords(source)}
      {detail ? <span className="opacity-75">{detail}</span> : null}
    </span>
  );
}

/** The green "✓ OK, …" action (FR-15). */
export function OkButton({
  label,
  onClick,
  disabled,
  testId,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  testId: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-50 disabled:opacity-50"
    >
      <Check className="size-3" />
      {label}
    </button>
  );
}

/** A mask as the API sends it (never a value), in monospace. */
export function MaskText({ mask }: { mask: string }) {
  return <span className="font-mono text-xs">{mask}</span>;
}
