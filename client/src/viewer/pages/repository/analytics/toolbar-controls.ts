// Which toolbar controls an Analytics view has. One source for the toolbar itself
// (AnalyticsControls.tsx) and for the "works with" list of the view selector.

import { type AnalyticsState, isUsageAnalyticsView } from './analytics-state';

export type ToolbarControl =
  | 'time-window'
  | 'group-by'
  | 'branches'
  | 'users'
  | 'tags'
  | 'effort'
  | 'layout';

export interface ToolbarControlsContext {
  groupBy: AnalyticsState['groupBy'];
  /** At least one branch is known in the selected range. */
  hasBranches: boolean;
  /** Team view with at least one member who has a session in the selected range. */
  hasTeamUsers: boolean;
}

/** The views fed by `analytics/timeline` — the only ones that can group / filter by effort. */
export function isEffortTimelineView(view: AnalyticsState['view']): boolean {
  return (
    !isUsageAnalyticsView(view) &&
    view !== 'change-surface' &&
    view !== 'budget-burn'
  );
}

/** The controls shown for `view`, in a fixed order. */
export function toolbarControlsFor(
  view: AnalyticsState['view'],
  { groupBy, hasBranches, hasTeamUsers }: ToolbarControlsContext,
): ToolbarControl[] {
  // Budget burn always spans the budget period (no time window), draws one cumulative line
  // (no Group by, no layout toggle) and its route has no `tag=`; only Branches / Users apply.
  const isBudgetBurn = view === 'budget-burn';
  // The usage table views aggregate over the whole filtered set and are tables, so they have
  // neither Group by nor a second layout.
  const isGroupable = !isUsageAnalyticsView(view) && !isBudgetBurn;

  const controls: ToolbarControl[] = [];
  if (!isBudgetBurn) controls.push('time-window');
  if (isGroupable) controls.push('group-by');
  // Grouping by a dimension replaces its filter. Budget burn has no Group by, so a groupBy left
  // over from another view never hides its filters.
  if (hasBranches && (groupBy !== 'branch' || isBudgetBurn))
    controls.push('branches');
  if (hasTeamUsers && (groupBy !== 'user' || isBudgetBurn))
    controls.push('users');
  if (!isBudgetBurn) controls.push('tags');
  if (isEffortTimelineView(view)) controls.push('effort');
  if (isGroupable) controls.push('layout');
  return controls;
}
