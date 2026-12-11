/**
 * Analytics "Effort" filter (2026-12-11 effort-level-per-call, FR-6, analytics-effort.svg):
 * keeps the sessions whose dominant level (most output tokens over the tree) is one of the
 * picked levels; "not reported" picks sessions without a recorded level. A kept session is
 * shown whole — every call at every level.
 */
import { ChevronDown } from 'lucide-react';
import { compareEffort, EFFORT_LEVELS } from '@loghub/pricing';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { EffortIcon } from '../../../components/EffortIcon';
import { effortLabel } from '../../../lib/effort-split';

interface Props {
  value: readonly (string | null)[];
  /** Level strings seen in the data that Log Hub does not know (offered as their own option). */
  extraLevels: readonly string[];
  onChange: (next: (string | null)[]) => void;
}

export function EffortFilterControl({ value, extraLevels, onChange }: Props) {
  const options: (string | null)[] = Array.from(
    new Set<string | null>([
      ...EFFORT_LEVELS,
      ...extraLevels,
      ...value.filter((v): v is string => v !== null),
      null,
    ]),
  ).sort(compareEffort);

  function toggle(level: string | null) {
    onChange(
      value.includes(level)
        ? value.filter((v) => v !== level)
        : [...value, level].sort(compareEffort),
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="flex h-9 items-center gap-1 rounded-md border border-input bg-background px-3 text-sm shadow-xs hover:bg-accent/50"
          data-testid="analytics-effort-filter"
        >
          Effort
          {value.length > 0 && (
            <span className="ml-1 max-w-40 truncate rounded bg-primary px-1.5 py-0.5 text-xs text-primary-foreground">
              {value.map(effortLabel).join(', ')}
            </span>
          )}
          <ChevronDown className="size-4 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Effort level
        </div>
        <div className="flex flex-col gap-0.5">
          {options.map((level) => (
            <label
              key={level ?? ''}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent/50"
              data-testid="analytics-effort-option"
              data-effort={level ?? ''}
            >
              <input
                type="checkbox"
                checked={value.includes(level)}
                onChange={() => toggle(level)}
                className="size-4"
              />
              <span className="inline-flex w-6 justify-center">
                {level !== null && <EffortIcon effort={level} model={null} />}
              </span>
              <span className={level === null ? 'text-muted-foreground' : ''}>
                {effortLabel(level)}
              </span>
            </label>
          ))}
        </div>
        <p className="mt-2 px-2 text-xs text-muted-foreground">
          Keeps sessions where most output tokens ran at a picked level; each is
          shown whole, at every level it ran at.
        </p>
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="mt-1 px-2 text-xs text-blue-600 hover:underline"
            data-testid="analytics-effort-clear"
          >
            Clear
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
