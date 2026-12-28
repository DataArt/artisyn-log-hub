import { type AnalyticsState, DEFAULT_STATE } from './analytics-state';
import { DEFAULT_METRIC, isMetricOfView, isMetricView } from './view-metrics';
import {
  parseTagParams,
  TAG_PARAM,
  tagFiltersToParams,
} from '../../../lib/session-tags';

/** URL param of the analytics effort-level filter (repeatable; empty value = not reported). */
export const EFFORT_FILTER_PARAM = 'aeff';

/** URL param of the current view's metric (absent = the view's default metric). */
export const METRIC_PARAM = 'am';

/**
 * `metric` when it is a non-default metric of `view`, else undefined. A `cat:*` key is kept as it
 * is: the file categories are known only once the timeline data has loaded.
 */
function nonDefaultMetric(
  view: AnalyticsState['view'],
  metric: string | null | undefined,
): string | undefined {
  if (!metric || !isMetricView(view)) return undefined;
  if (metric === DEFAULT_METRIC[view]) return undefined;
  return isMetricOfView(view, metric) ? metric : undefined;
}

// Builds Partial<AnalyticsState> from the current URL search params.
export function analyticsFromParams(
  p: URLSearchParams,
): Partial<AnalyticsState> {
  const out: Partial<AnalyticsState> = {};
  const ar = p.get('ar');
  if (ar) out.range = ar as AnalyticsState['range'];
  const af = p.get('af');
  if (af) out.customFrom = af;
  const at = p.get('at');
  if (at) out.customTo = at;
  const ag = p.get('ag');
  // `attr:<key>` round-trips the same way report-url.ts's `groupBy`
  // parsing does — an empty key after the prefix falls back like any other value.
  if (ag === 'branch' || ag === 'user' || ag === 'effort') out.groupBy = ag;
  else if (ag != null && ag.startsWith('attr:') && ag.length > 5)
    out.groupBy = ag as `attr:${string}`;
  // `tag:<key>` (otel-session-tags) round-trips the same way.
  else if (ag != null && ag.startsWith('tag:') && ag.length > 4)
    out.groupBy = ag as `tag:${string}`;
  // Repeatable `tag=<key>` / `tag=<key>:<value>` — shared with the session list and Reports.
  const tags = parseTagParams(p.getAll(TAG_PARAM));
  if (tags.length > 0) out.tags = tags;
  // Repeatable `aeff=<level>` (2026-12-11 effort-level-per-call); an empty value = not reported.
  const efforts = p.getAll(EFFORT_FILTER_PARAM);
  if (efforts.length > 0)
    out.efforts = efforts.map((e) => (e === '' ? null : e));
  const abs = p.get('abs');
  if (abs) out.branches = abs.split(',').map(decodeURIComponent);
  const aus = p.get('aus');
  if (aus) out.users = aus.split(',').map(decodeURIComponent);
  const av = p.get('av');
  // Keep this whitelist in sync with `applyAnalyticsToParams` below and with
  // `AnalyticsState['view']`: a value written to `av` but missing here silently
  // falls back to `work-time` (that was the case for `log-lines`).
  if (
    av === 'work-time' ||
    av === 'cost' ||
    av === 'files' ||
    av === 'vision' ||
    av === 'mcp' ||
    av === 'productivity' ||
    av === 'log-lines' ||
    av === 'cache-read-ratio' ||
    // usage analytics
    av === 'tools' ||
    av === 'tokens' ||
    av === 'productivity-counters' ||
    av === 'active-sessions' ||
    // change surface
    av === 'change-surface' ||
    // budgets
    av === 'budget-burn'
  )
    out.view = av;
  const metric = nonDefaultMetric(
    out.view ?? DEFAULT_STATE.view,
    p.get(METRIC_PARAM),
  );
  if (metric !== undefined) out.metric = metric;
  const al = p.get('al');
  if (al === 'horizontal') out.layout = 'horizontal';
  return out;
}

// Writes AnalyticsState fields into a URLSearchParams, keeping other params intact.
export function applyAnalyticsToParams(
  state: AnalyticsState,
  p: URLSearchParams,
): void {
  p.set('mtab', 'analytics');
  if (state.range !== '1d') p.set('ar', state.range);
  else p.delete('ar');
  if (state.customFrom) p.set('af', state.customFrom);
  else p.delete('af');
  if (state.customTo) p.set('at', state.customTo);
  else p.delete('at');
  if (state.groupBy && state.groupBy !== 'none') p.set('ag', state.groupBy);
  else p.delete('ag');
  // Values are joined raw, not pre-encoded: URLSearchParams already
  // percent-encodes when serialized to a string, so calling encodeURIComponent
  // here first would double-encode (e.g. "dt@x.com" -> "dt%2540x.com" instead
  // of "dt%40x.com"). decodeURIComponent on read is a safe no-op either way.
  if (state.branches.length > 0) p.set('abs', state.branches.join(','));
  else p.delete('abs');
  if (state.users.length > 0) p.set('aus', state.users.join(','));
  else p.delete('aus');
  p.delete(TAG_PARAM);
  for (const t of tagFiltersToParams(state.tags)) p.append(TAG_PARAM, t);
  p.delete(EFFORT_FILTER_PARAM);
  for (const e of state.efforts) p.append(EFFORT_FILTER_PARAM, e ?? '');
  if (state.view && state.view !== 'work-time') p.set('av', state.view);
  else p.delete('av');
  // A metric left over from another view is not written.
  const metric = nonDefaultMetric(state.view, state.metric);
  if (metric !== undefined) p.set(METRIC_PARAM, metric);
  else p.delete(METRIC_PARAM);
  if (state.layout === 'horizontal') p.set('al', 'horizontal');
  else p.delete('al');
}
