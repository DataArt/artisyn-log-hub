/**
 * Spend tab / Budget report "Slice by Model" with "Split by effort" on (2026-12-11
 * effort-level-per-call, FR-9, spend-reports-model-effort.svg): each model row (today's row,
 * unchanged) is followed by its level rows from the `split=effort` response, which sum to it.
 * Level session counts fan out (footnote under the table).
 */
import type { SpendSliceRow } from '../../../models/budgets';
import { cn } from '@/lib/cn';
import { EffortIcon } from '../../components/EffortIcon';
import { effortLabel } from '../../lib/effort-split';
import { formatUsdMicros } from '../budgets/budget-format';
import {
  levelRowsOf,
  modelDefaultLabel,
  SLICE_NOT_REPORTED_KEY,
} from './spend-format';

interface Props {
  model: SpendSliceRow;
  effortRows: readonly SpendSliceRow[];
  onModelClick?: () => void;
  onLevelClick?: (row: SpendSliceRow) => void;
}

/** One model row and its level rows (`<tr>`s for a 4-column Spend table). */
export function ModelEffortRows({
  model,
  effortRows,
  onModelClick,
  onLevelClick,
}: Props) {
  const levels = levelRowsOf(model.key, effortRows);
  const muted = model.key === SLICE_NOT_REPORTED_KEY;
  const def = modelDefaultLabel(model.key);
  return (
    <>
      <tr
        className={cn(
          'border-t border-border font-medium',
          onModelClick && 'cursor-pointer hover:bg-accent/50',
          muted && 'text-muted-foreground',
        )}
        onClick={onModelClick}
        data-testid="slice-row"
      >
        <td className="max-w-80 truncate py-1.5 pr-4" title={model.label}>
          {model.label}
          {def && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {def}
            </span>
          )}
        </td>
        <td className="py-1.5 pr-4 text-right tabular-nums">
          {model.sessions}
        </td>
        <td className="py-1.5 pr-4 text-right tabular-nums">
          {formatUsdMicros(model.micros)}
        </td>
        <td className="py-1.5 text-right tabular-nums">
          {(model.share * 100).toFixed(1)} %
        </td>
      </tr>
      {levels.map((l) => {
        const effort = l.effort ?? null;
        return (
          <tr
            key={effort ?? ''}
            className={cn(
              'text-xs',
              onLevelClick && 'cursor-pointer hover:bg-accent/50',
              effort === null && 'text-muted-foreground',
            )}
            onClick={onLevelClick ? () => onLevelClick(l) : undefined}
            data-testid="slice-effort-row"
            data-effort={effort ?? ''}
            data-model={model.key}
          >
            <td className="py-1 pr-4 pl-5">
              <span className="inline-flex items-center gap-1.5">
                {effort !== null && (
                  <EffortIcon
                    effort={effort}
                    model={model.key.startsWith('__') ? null : model.key}
                  />
                )}
                {effortLabel(effort)}
              </span>
            </td>
            <td className="py-1 pr-4 text-right tabular-nums">{l.sessions}*</td>
            <td className="py-1 pr-4 text-right tabular-nums">
              {formatUsdMicros(l.micros)}
            </td>
            <td className="py-1 text-right tabular-nums">
              {(l.share * 100).toFixed(1)} %
            </td>
          </tr>
        );
      })}
    </>
  );
}
