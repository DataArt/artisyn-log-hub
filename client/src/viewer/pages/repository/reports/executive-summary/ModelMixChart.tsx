import { Cell, Legend, Pie, PieChart, Tooltip } from 'recharts';
import { formatCost } from '@/lib/format';
import { cn } from '@/lib/cn';
import { ChartResponsiveContainer } from '../../../../components/ChartResponsiveContainer';
import { EffortIcon } from '../../../../components/EffortIcon';
import { EffortSessionCountFootnote } from '../../../../components/EffortSplitToggle';
import type { ExecutiveSummaryModelMixEntry } from '../../../../../models/repositories';
import {
  effortRingColor,
  MODEL_MIX_COLORS,
  MODEL_EFFORT_MIX_COLUMNS,
  modelEffortMixRows,
  outerRingSlices,
  type ModelEffortMixGroup,
} from './model-effort-mix';

interface Props {
  modelMix: ExecutiveSummaryModelMixEntry[];
  /** Which value the doughnut/legend/tooltip show — session counts (default)
   * or cost. See wireframes/model-mix-toggle.svg. */
  basis?: 'sessions' | 'cost';
  /**
   * "Split by effort" on (2026-12-11 effort-level-per-call): an outer ring of the levels
   * within each model and a Model · level table instead of the legend.
   */
  effortGroups?: ModelEffortMixGroup[];
}

export function ModelMixChart({
  modelMix,
  basis = 'sessions',
  effortGroups,
}: Props) {
  const isCost = basis === 'cost';
  const data = modelMix.map((m) => ({
    name: m.model,
    value: isCost ? m.cost : m.sessionCount,
    share: isCost ? m.costShare : m.share,
  }));
  const outer = effortGroups ? outerRingSlices(effortGroups, basis) : null;

  return (
    <div data-testid="model-mix-chart">
      <div className="h-56 w-full">
        <ChartResponsiveContainer>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius={outer ? 40 : 50}
              outerRadius={outer ? 64 : 80}
            >
              {data.map((entry, i) => (
                <Cell
                  key={entry.name}
                  fill={MODEL_MIX_COLORS[i % MODEL_MIX_COLORS.length]}
                />
              ))}
            </Pie>
            {outer && (
              <Pie
                data={outer}
                dataKey="value"
                nameKey="name"
                innerRadius={67}
                outerRadius={84}
              >
                {outer.map((entry) => (
                  <Cell key={entry.name} fill={effortRingColor(entry.effort)} />
                ))}
              </Pie>
            )}
            <Tooltip
              formatter={(value, name, item) => {
                const share = (item.payload as { share?: number }).share;
                const valueLabel = isCost
                  ? formatCost(Number(value))
                  : `${Number(value)} sessions`;
                return share === undefined
                  ? [isCost ? valueLabel : '', String(name)]
                  : [
                      `${valueLabel} (${(share * 100).toFixed(0)}%)`,
                      String(name),
                    ];
              }}
            />
            {!outer && <Legend />}
          </PieChart>
        </ChartResponsiveContainer>
      </div>
      {effortGroups && <ModelEffortMixTable groups={effortGroups} />}
    </div>
  );
}

/** The Model · level table under the split donut (its legend). */
function ModelEffortMixTable({
  groups,
}: {
  groups: readonly ModelEffortMixGroup[];
}) {
  const rows = modelEffortMixRows(groups);
  let modelIndex = -1;
  return (
    <div className="mt-2" data-testid="model-effort-mix">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {MODEL_EFFORT_MIX_COLUMNS.map((c, i) => (
              <th
                key={c}
                className={cn(
                  'py-1 font-semibold',
                  i === 0 ? 'text-left' : 'pl-3 text-right',
                )}
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => {
            if (!r.isLevel) modelIndex += 1;
            const model = groups[modelIndex]?.model.model ?? null;
            return (
              <tr
                key={ri}
                className={cn(
                  r.isLevel
                    ? 'text-muted-foreground'
                    : 'border-t border-border font-medium text-foreground',
                )}
                data-testid={
                  r.isLevel
                    ? 'model-effort-mix-level'
                    : 'model-effort-mix-model'
                }
                data-effort={r.isLevel ? (r.effort ?? '') : undefined}
              >
                {r.cells.map((c, ci) => (
                  <td
                    key={ci}
                    className={cn(
                      'py-0.5 tabular-nums',
                      ci === 0 ? 'text-left' : 'pl-3 text-right',
                    )}
                  >
                    {ci === 0 && !r.isLevel ? (
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <span
                          className="inline-block size-2 rounded-sm"
                          style={{
                            backgroundColor:
                              MODEL_MIX_COLORS[
                                modelIndex % MODEL_MIX_COLORS.length
                              ],
                          }}
                        />
                        {c}
                      </span>
                    ) : ci === 0 ? (
                      <span className="inline-flex items-center gap-1.5 pl-4">
                        {r.effort !== null && (
                          <EffortIcon effort={r.effort} model={model} />
                        )}
                        {c.trim().replace(/^· /, '')}
                      </span>
                    ) : (
                      c
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <EffortSessionCountFootnote className="mt-1" />
    </div>
  );
}
