import { shortModelName } from '../../lib/format';
import { EffortIconGroup } from '../../components/EffortIcon';
import type { EffortMixRow } from './session-log/types';

/**
 * The session header's effort icons (2026-12-11 effort-level-per-call, FR-2): one icon group
 * per model of the tree, right after the model name — the main model's next to the header's
 * model chip, every other model (e.g. a sub-agent's) as a short name with its own icons. Rows
 * of an unknown model count toward the main model. Built from the same transcript parse as the
 * Logs rows (`summary.effortMix`).
 */
export function SessionHeaderEffort({
  mix,
  mainModel,
  part,
}: {
  mix: readonly EffortMixRow[];
  mainModel: string | null;
  /** `main` = the main model's icons; `others` = the other models with their names. */
  part: 'main' | 'others';
}) {
  const byModel = new Map<string | null, EffortMixRow[]>();
  for (const r of mix) {
    const key = r.model ?? mainModel;
    const list = byModel.get(key);
    if (list) list.push(r);
    else byModel.set(key, [r]);
  }
  if (part === 'main') {
    const rows = byModel.get(mainModel) ?? [];
    return rows.length > 0 ? (
      <EffortIconGroup
        mix={rows}
        scope="this model"
        testId="header-effort"
        className="ml-1"
      />
    ) : null;
  }
  const others = [...byModel.entries()].filter(
    (e): e is [string, EffortMixRow[]] =>
      e[0] !== mainModel &&
      e[0] !== null &&
      e[1].some((r) => r.effort !== null),
  );
  if (others.length === 0) return null;
  return (
    <>
      {others.map(([model, rows]) => (
        <span
          key={model}
          data-testid="header-effort-model"
          data-model={model}
          className="ml-2 inline-flex items-center gap-1 font-normal text-muted-foreground"
          title={model}
        >
          {shortModelName(model)}
          <EffortIconGroup
            mix={rows}
            scope="this model"
            testId="header-effort"
          />
        </span>
      ))}
    </>
  );
}
