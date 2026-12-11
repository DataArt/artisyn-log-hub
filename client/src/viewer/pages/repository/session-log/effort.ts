/**
 * Effort level per call on the client (2026-12-11 effort-level-per-call): read from the
 * transcript the same way the server extractor does (`effort ?? perTurnEffort`, last line per
 * `message.id`), summed by (model, level). Level order, model defaults and the dominant level
 * come from `@loghub/pricing` so the icons agree with the server's list / analytics.
 */
import { compareEffort, dominantEffort } from '@loghub/pricing';
import type {
  AgentActivation,
  AgentEffort,
  AssistantEvent,
  EffortMixRow,
  TelemetryEvent,
} from './types';

/** Relative `Agent(effort)` values: the level depends on the parent's and is not known up front. */
const RELATIVE_EFFORTS = new Set(['lower', 'higher']);

/** The call's level: `effort`, falling back to `perTurnEffort`; `null` = not reported. */
export function callEffort(e: {
  effort?: unknown;
  perTurnEffort?: unknown;
}): string | null {
  if (typeof e.effort === 'string' && e.effort !== '') return e.effort;
  if (typeof e.perTurnEffort === 'string' && e.perTurnEffort !== '')
    return e.perTurnEffort;
  return null;
}

/** Model id without a `-YYYYMMDD` suffix, as everywhere in the session view. */
function modelKey(model: string | undefined): string | null {
  return model ? model.replace(/-\d{8}$/, '') : null;
}

function rowKey(model: string | null, effort: string | null): string {
  return `${model ?? ''}\u0000${effort ?? '\u0001'}`;
}

/** Rows sorted by model, then level order (unknown after `max`, not reported last). */
function sortRows(rows: EffortMixRow[]): EffortMixRow[] {
  return rows.sort(
    (a, b) =>
      (a.model ?? '￿').localeCompare(b.model ?? '￿') ||
      compareEffort(a.effort, b.effort),
  );
}

/** Adds rows of the same (model, level) together. */
export function mergeEffortMix(
  ...lists: readonly (readonly EffortMixRow[])[]
): EffortMixRow[] {
  const byKey = new Map<string, EffortMixRow>();
  for (const list of lists) {
    for (const r of list) {
      const k = rowKey(r.model, r.effort);
      const cur = byKey.get(k);
      if (cur) {
        cur.calls += r.calls;
        cur.outputTokens += r.outputTokens;
      } else byKey.set(k, { ...r });
    }
  }
  return sortRows([...byKey.values()]);
}

/**
 * Effort mix of the assistant calls in `events` (only those whose uuid is in `uuidSet`, when
 * given): one call per `message.id` (else uuid), read from its last usage-carrying line, as
 * the token sums do.
 */
export function effortMixOf(
  events: readonly TelemetryEvent[],
  uuidSet?: ReadonlySet<string>,
): EffortMixRow[] {
  const last = new Map<string, AssistantEvent>();
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    if (uuidSet && (!e.uuid || !uuidSet.has(e.uuid))) continue;
    const ae = e as AssistantEvent;
    if (!ae.message?.usage) continue;
    const key = ae.message.id ?? e.uuid;
    if (key === undefined) continue;
    last.set(key, ae);
  }
  const rows: EffortMixRow[] = [];
  for (const ae of last.values()) {
    rows.push({
      model: modelKey(ae.message?.model),
      effort: callEffort(ae),
      calls: 1,
      outputTokens: ae.message?.usage?.output_tokens ?? 0,
    });
  }
  return mergeEffortMix(rows);
}

/** Effort mix of a raw transcript (a sub-agent's own log). */
export function effortMixOfLog(
  raw: readonly Record<string, unknown>[],
): EffortMixRow[] {
  return effortMixOf(raw as unknown as TelemetryEvent[]);
}

/** One level of a mix, summed over models; `model` = the model with most output at that level. */
export interface EffortLevelSummary {
  effort: string | null;
  model: string | null;
  calls: number;
  outputTokens: number;
}

/** The mix by level, the dominant level first, then the others in level order. */
export function effortLevels(
  mix: readonly EffortMixRow[],
  dominant?: string | null,
): EffortLevelSummary[] {
  const byLevel = new Map<
    string | null,
    EffortLevelSummary & { modelOut: number }
  >();
  for (const r of mix) {
    const cur = byLevel.get(r.effort);
    if (!cur) {
      byLevel.set(r.effort, { ...r, modelOut: r.outputTokens });
      continue;
    }
    cur.calls += r.calls;
    cur.outputTokens += r.outputTokens;
    if (r.outputTokens > cur.modelOut) {
      cur.model = r.model;
      cur.modelOut = r.outputTokens;
    }
  }
  const top =
    dominant !== undefined
      ? dominant
      : dominantEffort(
          mix.map((r) => ({ effort: r.effort, outputTokens: r.outputTokens })),
        );
  return [...byLevel.values()]
    .map(({ effort, model, calls, outputTokens }) => ({
      effort,
      model,
      calls,
      outputTokens,
    }))
    .sort((a, b) =>
      a.effort === top
        ? -1
        : b.effort === top
          ? 1
          : compareEffort(a.effort, b.effort),
    );
}

/**
 * A sub-agent's level and where it came from. Source: an Agent call with an `effort` input →
 * `parent`; an Agent call without one → `session` (inherited); no Agent call (a workflow
 * script, a parent-map child) → `unknown-spawner`. Levels come from the agent's own log when
 * loaded; otherwise from the Agent input (an absolute value) or the spawning call's level
 * (inherited) — a relative `lower` / `higher` or an unknown spawner has no level until the
 * log loads.
 */
export function resolveAgentEffort(
  activation: AgentActivation | undefined,
  log: readonly Record<string, unknown>[] | undefined,
  model: string | null | undefined,
): AgentEffort {
  const spawnedByAgentCall = activation?.toolUseId !== undefined;
  const requested = activation?.effortRequested;
  const source: AgentEffort['source'] = !spawnedByAgentCall
    ? 'unknown-spawner'
    : requested !== undefined
      ? 'parent'
      : 'session';
  const base = {
    source,
    ...(source === 'parent' && requested !== undefined && { requested }),
  };
  if (log) return { ...base, mix: effortMixOfLog(log), predicted: false };
  let level: string | null = null;
  if (source === 'parent' && requested && !RELATIVE_EFFORTS.has(requested))
    level = requested;
  else if (source === 'session') level = activation?.spawnEffort ?? null;
  const mix: EffortMixRow[] =
    level === null
      ? []
      : [
          {
            model: modelKey(model ?? undefined),
            effort: level,
            calls: 0,
            outputTokens: activation?.tokens?.output ?? 0,
          },
        ];
  return { ...base, mix, predicted: true };
}

/** The dominant reported level of a mix with its model, or `null` when no level is reported. */
export function dominantReportedLevel(
  mix: readonly EffortMixRow[],
): (EffortLevelSummary & { effort: string }) | null {
  const top = effortLevels(mix)[0];
  return top && top.effort !== null ? { ...top, effort: top.effort } : null;
}

/** Tooltip text of an agent's level source. */
export function effortSourceText(effort: {
  source: AgentEffort['source'];
  requested?: string;
}): string {
  switch (effort.source) {
    case 'parent':
      return effort.requested !== undefined
        ? `set by parent Agent(effort: "${effort.requested}")`
        : 'set by parent Agent(effort)';
    case 'session':
      return 'inherited from session';
    default:
      return 'unknown spawner (e.g. a workflow script)';
  }
}
