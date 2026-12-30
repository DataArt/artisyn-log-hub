// The tree of the Analytics view selector: groups → views → metrics, built from the definitions
// (VIEW_OPTIONS and the metric lists), so a new view or metric shows up here by itself.

import {
  type AnalyticsState,
  VIEW_GROUPS,
  VIEW_OPTIONS,
  type ViewExplain,
} from './analytics-state';
import { CHANGE_SURFACE_METRICS } from './change-surface-metrics';
import {
  type FilesMetricDef,
  isCategoryMetricKey,
  PRODUCTIVITY_METRICS,
  VISION_METRICS,
} from './metrics';
import type { ViewTreeNode } from './view-tree-filter';

type AnalyticsView = AnalyticsState['view'];

export interface GroupNode extends ViewTreeNode {
  kind: 'group';
  children: ViewNode[];
}

export interface ViewNode extends ViewTreeNode {
  kind: 'view';
  view: AnalyticsView;
  explain: ViewExplain;
  /** Absent for a view without a metric choice. */
  children?: MetricNode[];
}

export interface MetricNode extends ViewTreeNode {
  kind: 'metric';
  view: AnalyticsView;
  viewLabel: string;
  metric: string;
  explain: ViewExplain;
  children?: undefined;
}

export type SelectorNode = GroupNode | ViewNode | MetricNode;

interface MetricDef {
  key: string;
  label: string;
  description: string;
  explain: ViewExplain;
}

export function viewNodeId(view: AnalyticsView): string {
  return `view:${view}`;
}

export function metricNodeId(view: AnalyticsView, metric: string): string {
  return `metric:${view}/${metric}`;
}

function metricsOf(
  view: AnalyticsView,
  filesMetrics: readonly FilesMetricDef[],
): readonly MetricDef[] {
  switch (view) {
    case 'files':
      // The fixed metrics first: the list of categories can be long.
      return [
        ...filesMetrics.filter((m) => !isCategoryMetricKey(m.key)),
        ...filesMetrics.filter((m) => isCategoryMetricKey(m.key)),
      ];
    case 'vision':
      return VISION_METRICS;
    case 'productivity':
      return PRODUCTIVITY_METRICS;
    case 'change-surface':
      return CHANGE_SURFACE_METRICS;
    default:
      return [];
  }
}

/** `filesMetrics` is the result of `buildFilesMetrics` for the categories of the loaded data. */
export function buildViewTree(
  filesMetrics: readonly FilesMetricDef[],
): GroupNode[] {
  return VIEW_GROUPS.map((group) => ({
    kind: 'group',
    id: `group:${group.value}`,
    label: group.label,
    description: '',
    synonyms: [],
    children: VIEW_OPTIONS.filter((v) => v.group === group.value).map(
      (v): ViewNode => {
        const metrics = metricsOf(v.value, filesMetrics);
        return {
          kind: 'view',
          id: viewNodeId(v.value),
          label: v.label,
          description: v.description,
          synonyms: v.synonyms,
          view: v.value,
          explain: v.explain,
          children:
            metrics.length === 0
              ? undefined
              : metrics.map((m) => ({
                  kind: 'metric',
                  id: metricNodeId(v.value, m.key),
                  label: m.label,
                  description: m.description,
                  synonyms: [],
                  view: v.value,
                  viewLabel: v.label,
                  metric: m.key,
                  explain: m.explain,
                })),
        };
      },
    ),
  }));
}

export interface SelectorRow {
  node: SelectorNode;
  depth: number;
  parentId: string | null;
  isExpandable: boolean;
  isOpen: boolean;
}

/** The rows on screen, top to bottom: the visible nodes whose ancestors are all open. */
export function flattenViewTree(
  tree: readonly SelectorNode[],
  visible: ReadonlySet<string>,
  isOpen: (node: SelectorNode) => boolean,
): SelectorRow[] {
  const rows: SelectorRow[] = [];
  const visit = (
    nodes: readonly SelectorNode[],
    depth: number,
    parentId: string | null,
  ) => {
    for (const node of nodes) {
      if (!visible.has(node.id)) continue;
      const isExpandable = node.children !== undefined;
      const open = isExpandable && isOpen(node);
      rows.push({ node, depth, parentId, isExpandable, isOpen: open });
      if (open && node.children) visit(node.children, depth + 1, node.id);
    }
  };
  visit(tree, 0, null);
  return rows;
}
