/**
 * Series keys and colours of a grouped analytics chart. Branch / user / attribute / tag groups
 * sort by name in the Tableau palette; effort-level groups (2026-12-11 effort-level-per-call,
 * `groupBy=effort`) sort low … max, unknown values, not reported, in the level colours used by
 * every effort icon and table.
 */
import * as d3 from 'd3';
import type { TimelineSession } from '../../../../models/repositories';
import {
  compareEffortLabels,
  effortFromLabel,
} from '../../../lib/effort-split';
import { effortColor } from '../../../lib/effort-ui';
import type { AnalyticsState } from './analytics-state';

export type AnalyticsGroupBy = AnalyticsState['groupBy'];

/** Colour of the "not reported" level series. */
const EFFORT_NOT_REPORTED_SERIES_COLOR = '#cbd5e1';

/** The distinct series keys of `sessions` (`'unknown'` for a missing group). */
export function analyticsGroupKeys(
  sessions: readonly Pick<TimelineSession, 'group'>[],
  groupBy: AnalyticsGroupBy,
): string[] {
  if (groupBy === 'none') return [];
  const keys = Array.from(new Set(sessions.map((s) => s.group ?? 'unknown')));
  return groupBy === 'effort' ? keys.sort(compareEffortLabels) : keys.sort();
}

/** The colour scale over `keys`. */
export function analyticsGroupColorScale(
  keys: readonly string[],
  groupBy: AnalyticsGroupBy,
): d3.ScaleOrdinal<string, string> {
  const scale = d3.scaleOrdinal<string>().domain(keys);
  if (groupBy !== 'effort') return scale.range(d3.schemeTableau10);
  return scale.range(
    keys.map((k) => {
      const effort = effortFromLabel(k);
      return effort === null
        ? EFFORT_NOT_REPORTED_SERIES_COLOR
        : effortColor(effort);
    }),
  );
}
