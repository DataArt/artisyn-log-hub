/**
 * Executive Summary "Model Mix" split by effort (2026-12-11 effort-level-per-call, FR-9,
 * spend-reports-model-effort.svg): today's model rows (unsplit response) each followed by
 * their (model, level) rows from the `split=effort` response. Shared by the on-page chart and
 * table and the PDF. A pure module: no React imports.
 */
import { compareEffort } from '@loghub/pricing';
import { formatCost } from '@/lib/format';
import type { ExecutiveSummaryModelMixEntry } from '../../../../../models/repositories';
import { effortLabel } from '../../../../lib/effort-split';
import { effortColor } from '../../../../lib/effort-ui';

/** Model colours of the Model Mix donut (page and PDF). */
export const MODEL_MIX_COLORS = [
  '#60a5fa',
  '#c4b5fd',
  '#5eead4',
  '#fca5a5',
  '#fcd34d',
  '#a3e635',
];

/** Outer-ring colour of a level; not reported = light slate. */
export function effortRingColor(effort: string | null): string {
  return effort === null ? '#cbd5e1' : effortColor(effort);
}

export interface ModelEffortMixGroup {
  model: ExecutiveSummaryModelMixEntry;
  /** The model's level rows in level order (low … max, unknown, not reported). */
  levels: ExecutiveSummaryModelMixEntry[];
}

export function buildModelEffortMix(
  modelMix: readonly ExecutiveSummaryModelMixEntry[],
  splitMix: readonly ExecutiveSummaryModelMixEntry[],
): ModelEffortMixGroup[] {
  return modelMix.map((model) => ({
    model,
    levels: splitMix
      .filter((l) => l.model === model.model)
      .sort((a, b) => compareEffort(a.effort ?? null, b.effort ?? null)),
  }));
}

export const MODEL_EFFORT_MIX_COLUMNS = [
  'Model · level',
  'Sessions*',
  'Cost',
  'Share of cost',
];

/** Table rows (model row, then `· <level>` rows) — on-page legend and PDF. */
export function modelEffortMixRows(
  groups: readonly ModelEffortMixGroup[],
): { cells: string[]; effort: string | null; isLevel: boolean }[] {
  return groups.flatMap(({ model, levels }) => [
    {
      cells: [
        model.model,
        String(model.sessionCount),
        formatCost(model.cost),
        `${(model.costShare * 100).toFixed(1)}%`,
      ],
      effort: null,
      isLevel: false,
    },
    ...levels.map((l) => ({
      cells: [
        `    · ${effortLabel(l.effort ?? null)}`,
        `${l.sessionCount}*`,
        formatCost(l.cost),
        `${(l.costShare * 100).toFixed(1)}%`,
      ],
      effort: l.effort ?? null,
      isLevel: true,
    })),
  ]);
}

/**
 * The outer-ring slices: each model's arc (its inner-ring value) divided between its levels in
 * proportion to the level values. Cost levels sum to the model exactly; session counts fan out,
 * so their slices are scaled to fit the model's arc (the table shows the real counts).
 */
export function outerRingSlices(
  groups: readonly ModelEffortMixGroup[],
  basis: 'sessions' | 'cost',
): { name: string; model: string; effort: string | null; value: number }[] {
  return groups.flatMap(({ model, levels }) => {
    const modelValue = basis === 'cost' ? model.cost : model.sessionCount;
    const values = levels.map((l) =>
      basis === 'cost' ? l.cost : l.sessionCount,
    );
    const sum = values.reduce((s, v) => s + v, 0);
    if (levels.length === 0 || sum <= 0) {
      return [
        {
          name: model.model,
          model: model.model,
          effort: null,
          value: modelValue,
        },
      ];
    }
    return levels.map((l, i) => ({
      name: `${model.model} · ${effortLabel(l.effort ?? null)}`,
      model: model.model,
      effort: l.effort ?? null,
      value: (values[i] / sum) * modelValue,
    }));
  });
}
