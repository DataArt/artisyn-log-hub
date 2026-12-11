/**
 * The "Split by effort" switch next to a by-model breakdown (2026-12-11 effort-level-per-call,
 * FR-9): off = today's view, on = each model row / slice / series split by effort level.
 */
import { useId } from 'react';
import { Switch } from '@/ui/switch';
import { cn } from '@/lib/cn';
import { EFFORT_SESSION_COUNT_FOOTNOTE } from '../lib/effort-split';

interface Props {
  checked: boolean;
  onChange: (on: boolean) => void;
  testId?: string;
  className?: string;
}

export function EffortSplitToggle({
  checked,
  onChange,
  testId = 'effort-split-toggle',
  className,
}: Props) {
  const id = useId();
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs', className)}>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        data-testid={testId}
        aria-label="Split by effort"
      />
      <label htmlFor={id} className="cursor-pointer text-muted-foreground">
        Split by effort
      </label>
    </span>
  );
}

/** The footnote under a table / chart whose session counts are split by level. */
export function EffortSessionCountFootnote({
  className,
  testId = 'effort-count-footnote',
}: {
  className?: string;
  testId?: string;
}) {
  return (
    <p
      className={cn('text-xs text-muted-foreground', className)}
      data-testid={testId}
    >
      * {EFFORT_SESSION_COUNT_FOOTNOTE}
    </p>
  );
}
