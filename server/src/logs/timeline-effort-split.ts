import { compareEffort, dominantEffort } from '@loghub/pricing';
import type { TreeEffortSplitRow } from './session-effort.sql';

/**
 * `GET :repoId/analytics/timeline?groupBy=effort` (2026-12-11 effort-level-per-call): one
 * session's figures split per effort level, from its `tree_effort_split` rows.
 *
 * - `calls`, `inputTokens`, `outputTokens` and `cost` sum every part of the level (lead,
 *   sub-agents, utility calls, the old-sub-agent OTEL excess);
 * - `cacheReadTokens` / `cacheWriteTokens` sum the lead's rows (the unsplit row's root-only
 *   figures), `descendantCache*` the sub-agents' rows;
 * - whatever the split does not cover (`unsplit − Σ levels`) goes to the not-reported level, so
 *   every figure of a session's level rows sums to its unsplit row exactly;
 * - figures that are not per call (work time, files, images, MCP calls, log lines, web-search
 *   requests, fast-token subsets) are not split: `carriesSessionMetrics` marks the one row that
 *   keeps them whole — the dominant level's ({@link dominantEffort}), else the first.
 *
 * A null unsplit cost makes every level's cost null (a partial sum would under-report).
 */

/** The unsplit figures of one timeline row that the level rows must sum to. */
export interface TimelineEffortUnsplit {
  totalCost: number | null;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  descendantCacheReadTokens: number;
  descendantCacheWriteTokens: number;
}

/** One level row of a session. */
export interface TimelineEffortLevel {
  /** null = not reported. */
  effort: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  descendantCacheReadTokens: number;
  descendantCacheWriteTokens: number;
  cost: number | null;
  /** True on exactly one row: it keeps the session's figures that are not split per call. */
  carriesSessionMetrics: boolean;
}

/** Below this a cost remainder is float noise and is folded into an existing level. */
const COST_EPSILON = 1e-9;

export function splitTimelineByEffort(
  rows: readonly TreeEffortSplitRow[],
  unsplit: TimelineEffortUnsplit,
): TimelineEffortLevel[] {
  const levels = new Map<string, TimelineEffortLevel>();
  const level = (effort: string): TimelineEffortLevel => {
    let l = levels.get(effort);
    if (!l) {
      l = {
        effort: effort === '' ? null : effort,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        descendantCacheReadTokens: 0,
        descendantCacheWriteTokens: 0,
        cost: 0,
        carriesSessionMetrics: false,
      };
      levels.set(effort, l);
    }
    return l;
  };

  for (const row of rows) {
    const l = level(row.effort);
    l.calls += row.calls;
    l.inputTokens += row.inputTokens;
    l.outputTokens += row.outputTokens;
    l.cost = (l.cost ?? 0) + (row.cost ?? 0);
    if (row.part === 'lead') {
      l.cacheReadTokens += row.cacheReadTokens;
      l.cacheWriteTokens += row.cacheWriteTokens;
    } else if (row.part === 'subagent') {
      l.descendantCacheReadTokens += row.cacheReadTokens;
      l.descendantCacheWriteTokens += row.cacheWriteTokens;
    }
  }

  // Token remainders go to the not-reported level.
  const sum = (pick: (l: TimelineEffortLevel) => number): number => {
    let s = 0;
    for (const l of levels.values()) s += pick(l);
    return s;
  };
  const tokenKeys = [
    'cacheReadTokens',
    'cacheWriteTokens',
    'descendantCacheReadTokens',
    'descendantCacheWriteTokens',
  ] as const;
  for (const key of tokenKeys) {
    const rest = unsplit[key] - sum((l) => l[key]);
    if (rest !== 0) level('')[key] += rest;
  }

  if (unsplit.totalCost == null) {
    if (levels.size === 0) level('');
    for (const l of levels.values()) l.cost = null;
  } else {
    const rest = unsplit.totalCost - sum((l) => l.cost ?? 0);
    if (levels.size === 0 || Math.abs(rest) > COST_EPSILON) {
      const l = level('');
      l.cost = (l.cost ?? 0) + rest;
    } else if (rest !== 0) {
      const first = levels.values().next().value as TimelineEffortLevel;
      first.cost = (first.cost ?? 0) + rest;
    }
  }

  const out = [...levels.values()].sort((a, b) =>
    compareEffort(a.effort, b.effort),
  );
  const dominant = dominantEffort(
    rows
      .filter((r) => r.part === 'lead' || r.part === 'subagent')
      .map((r) => ({
        effort: r.effort === '' ? null : r.effort,
        outputTokens: r.outputTokens,
      })),
  );
  const carrier = out.find((l) => l.effort === dominant) ?? out[0];
  carrier.carriesSessionMetrics = true;
  return out;
}
