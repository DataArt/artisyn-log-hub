/**
 * Session Info tab — the model × effort table and the above-default hint (2026-12-11
 * effort-level-per-call, FR-7 / FR-9). Server numbers only (`GET …/sessions/:sessionId/effort`):
 * each model's subtotal is its share of the session cost, split by level inside it. The hint
 * names measured numbers and the three ways to change the level — never an estimate "at default".
 */
import { isAboveDefault, modelDefaultEffort } from '@loghub/pricing';
import type {
  SessionEffortAboveDefault,
  SessionEffortModelRow,
  SessionEffortResponse,
} from '../../../../models/repositories';
import { formatCost, shortModelName } from '../../../lib/format';
import { cn } from '../../../lib/cn';
import { EffortIcon } from '../../../components/EffortIcon';
import { formatInt } from './log-parser';

/** Level cell: icon plus the level name ("not reported" for null); ▲ when above default. */
export function EffortLevelCell({
  effort,
  model,
  above,
}: {
  effort: string | null;
  model: string | null;
  above: boolean;
}) {
  if (effort === null)
    return <span className="text-muted-foreground">not reported</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <EffortIcon effort={effort} model={model} />
      <span>{effort}</span>
      {above && (
        <span
          className="text-amber-600 dark:text-amber-400"
          title="Above the model's Claude Code default"
        >
          ▲
        </span>
      )}
    </span>
  );
}

const th = 'font-medium pb-1 pr-3';
const num = 'py-0.5 pr-3 text-right text-sm font-mono';

function shareOf(
  cost: number | null,
  outputTokens: number,
  total: SessionEffortResponse['total'],
): string {
  if (cost !== null && total.cost !== null && total.cost > 0)
    return `${((cost / total.cost) * 100).toFixed(1)}%`;
  if (total.outputTokens > 0)
    return `${((outputTokens / total.outputTokens) * 100).toFixed(1)}%`;
  return '—';
}

interface ModelGroup {
  model: string | null;
  calls: number;
  outputTokens: number;
  cost: number | null;
  rows: SessionEffortModelRow[];
}

function groupByModel(
  rows: readonly SessionEffortModelRow[],
  priced: boolean,
): ModelGroup[] {
  const groups: ModelGroup[] = [];
  for (const r of rows) {
    let g = groups.find((x) => x.model === r.model);
    if (!g) {
      g = {
        model: r.model,
        calls: 0,
        outputTokens: 0,
        cost: priced ? 0 : null,
        rows: [],
      };
      groups.push(g);
    }
    g.calls += r.calls;
    g.outputTokens += r.outputTokens;
    if (g.cost !== null) g.cost += r.cost ?? 0;
    g.rows.push(r);
  }
  return groups;
}

export function SessionInfoEffortModels({
  data,
}: {
  data: SessionEffortResponse;
}) {
  const groups = groupByModel(data.models, data.total.cost !== null);
  if (groups.length === 0)
    return <p className="text-xs text-muted-foreground">No calls recorded.</p>;
  return (
    <table className="w-full border-collapse" data-testid="info-effort-models">
      <thead>
        <tr className="border-b border-border text-xs text-muted-foreground">
          <th className={cn(th, 'text-left')}>Model / level</th>
          <th className={cn(th, 'text-right')}>Calls</th>
          <th className={cn(th, 'text-right')}>Output tok</th>
          <th className={cn(th, 'text-right')}>Cost</th>
          <th className={cn(th, 'text-right pr-0')}>Share</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => {
          const def = modelDefaultEffort(g.model);
          const single = g.rows.length === 1 ? g.rows[0] : null;
          return [
            <tr
              key={`m-${g.model ?? ''}`}
              className="hover:bg-muted/30"
              data-testid="info-effort-model-row"
              data-model={g.model ?? ''}
              data-effort={single ? (single.effort ?? '') : undefined}
            >
              <td className="py-0.5 pr-3 text-xs">
                <span className="inline-flex flex-wrap items-center gap-x-2">
                  <span className="font-medium" title={g.model ?? undefined}>
                    {g.model !== null
                      ? shortModelName(g.model)
                      : 'unknown model'}
                  </span>
                  <span className="text-muted-foreground">
                    {def !== null ? `default ${def}` : 'default unknown'}
                  </span>
                  {single && (
                    <EffortLevelCell
                      effort={single.effort}
                      model={g.model}
                      above={isAboveDefault(single.effort, g.model) === true}
                    />
                  )}
                </span>
              </td>
              <td className={num}>{formatInt(g.calls)}</td>
              <td className={num}>{formatInt(g.outputTokens)}</td>
              <td className={num}>
                {g.cost !== null ? formatCost(g.cost) : '—'}
              </td>
              <td className={cn(num, 'pr-0')}>
                {shareOf(g.cost, g.outputTokens, data.total)}
              </td>
            </tr>,
            ...(single
              ? []
              : g.rows.map((r) => (
                  <tr
                    key={`l-${g.model ?? ''}-${r.effort ?? ''}`}
                    className="hover:bg-muted/30"
                    data-testid="info-effort-model-level-row"
                    data-model={g.model ?? ''}
                    data-effort={r.effort ?? ''}
                  >
                    <td className="py-0.5 pl-4 pr-3 text-xs">
                      <EffortLevelCell
                        effort={r.effort}
                        model={g.model}
                        above={isAboveDefault(r.effort, g.model) === true}
                      />
                    </td>
                    <td className={num}>{formatInt(r.calls)}</td>
                    <td className={num}>{formatInt(r.outputTokens)}</td>
                    <td className={num}>
                      {r.cost !== null ? formatCost(r.cost) : '—'}
                    </td>
                    <td className={cn(num, 'pr-0')}>
                      {shareOf(r.cost, r.outputTokens, data.total)}
                    </td>
                  </tr>
                ))),
          ];
        })}
      </tbody>
    </table>
  );
}

const code = 'rounded bg-muted px-1 font-mono text-[11px]';

/** FR-7: the session ran above its model's default — measured numbers and the fixes. */
export function EffortAboveDefaultHint({
  data,
  aboveDefault: a,
}: {
  data: SessionEffortResponse;
  aboveDefault: SessionEffortAboveDefault;
}) {
  const defaults = [
    ...new Map(
      a.streams
        .filter((s) => s.defaultEffort !== null)
        .map((s) => [`${s.model ?? ''}|${s.defaultEffort}`, s]),
    ).values(),
  ];
  const fixLevel = defaults[0]?.defaultEffort ?? 'medium';
  return (
    <div
      className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
      data-testid="info-effort-hint"
    >
      <p className="mb-1 text-sm font-semibold">
        ⚑ This session ran above its model default
      </p>
      <p data-testid="info-effort-hint-numbers">
        {(a.outputShare * 100).toFixed(0)}% of this session's output tokens (
        {formatInt(a.outputTokens)} of {formatInt(data.total.outputTokens)})
        {a.cost !== null && data.total.cost !== null && (
          <>
            {' '}
            and {formatCost(a.cost)} of {formatCost(data.total.cost)}
          </>
        )}{' '}
        were at <span className="font-semibold">{a.levels.join(', ')}</span>
        {defaults.length > 0 && (
          <>
            ;{' '}
            {defaults
              .map(
                (s) =>
                  `default for ${s.model !== null ? shortModelName(s.model) : 'this model'} is ${s.defaultEffort}`,
              )
              .join('; ')}
          </>
        )}
        .
      </p>
      <p className="mt-1">
        Fix: <code className={code}>/effort {fixLevel}</code> in the session,{' '}
        <code className={code}>effortLevel</code> in settings.json, or{' '}
        <code className={code}>Agent(effort: "{fixLevel}")</code> for
        sub-agents.
      </p>
      <p className="mt-1 text-amber-800/80 dark:text-amber-300/80">
        Measured numbers only. Claude Code does not record why the session
        started at this level.
      </p>
    </div>
  );
}
