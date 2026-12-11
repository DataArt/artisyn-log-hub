/**
 * Effort-level colours and bar counts (2026-12-11 effort-level-per-call). The colour of a level
 * is the same in every view (icons, tables, charts) — grep `EFFORT_LEVEL_COLORS` for every
 * consumer before changing one.
 */
import { EFFORT_LEVELS, type EffortLevel } from '@loghub/pricing';

/** Fill colour per known level (light theme; slate → blue → amber → orange → red). */
export const EFFORT_LEVEL_COLORS: Readonly<Record<EffortLevel, string>> = {
  low: '#475569',
  medium: '#1d4ed8',
  high: '#d97706',
  xhigh: '#ea580c',
  max: '#dc2626',
};

/** Neutral colour of an unknown level string (a future Claude Code value). */
export const EFFORT_UNKNOWN_COLOR = '#6b7280';

/** Colour of an empty bar. */
export const EFFORT_EMPTY_BAR_COLOR = '#e5e7eb';

/** The above-default dot (amber). */
export const EFFORT_ABOVE_DEFAULT_COLOR = '#f59e0b';

/** Filled bars of a level (low = 1 … max = 5); 0 for an unknown level. */
export function effortBarCount(effort: string): number {
  return (EFFORT_LEVELS as readonly string[]).indexOf(effort) + 1;
}

/** Colour of a level; the neutral grey for an unknown one. */
export function effortColor(effort: string | null): string {
  if (effort === null) return EFFORT_UNKNOWN_COLOR;
  const i = (EFFORT_LEVELS as readonly string[]).indexOf(effort);
  return i >= 0 ? EFFORT_LEVEL_COLORS[EFFORT_LEVELS[i]] : EFFORT_UNKNOWN_COLOR;
}

/** Shown on every effort tooltip: Log Hub cannot tell why a level was chosen. */
export const EFFORT_WHY_TEXT = 'not recorded by Claude Code';

/** Shown on every effort tooltip: the ways to change the level. */
export const EFFORT_HOW_TO_CHANGE_TEXT = '/effort, effortLevel, Agent(effort)';
