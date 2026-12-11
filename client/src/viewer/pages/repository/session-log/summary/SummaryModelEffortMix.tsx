/**
 * Summary "Cache & models": the effort-level mix of one model (2026-12-11
 * effort-level-per-call, FR-9) — the dominant level's icon plus faded others, then each level
 * with its call count. Read from the transcript parse (`summary.effortMix`, same rows as the
 * header icons); a model with no reported level renders nothing.
 */
import { EffortIconGroup } from '../../../../components/EffortIcon';
import { effortLevels } from '../effort';
import { formatInt } from '../log-parser';
import type { EffortMixRow } from '../types';

export function ModelEffortMix({
  model,
  mix,
}: {
  model: string;
  mix: readonly EffortMixRow[];
}) {
  const rows = mix.filter((r) => r.model === model);
  if (!rows.some((r) => r.effort !== null)) return null;
  const levels = effortLevels(rows);
  return (
    <div
      className="ml-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
      data-testid="summary-model-effort"
      data-model={model}
    >
      <EffortIconGroup
        mix={rows}
        scope="this model"
        testId="summary-model-effort-icons"
      />
      <span className="font-mono">
        {levels
          .map((l) => `${l.effort ?? 'not reported'} ${formatInt(l.calls)}`)
          .join(' · ')}{' '}
        calls
      </span>
    </div>
  );
}
