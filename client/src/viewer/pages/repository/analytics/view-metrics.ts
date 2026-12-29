// The views that have a metric choice: their default metric and which metric keys they accept.

import type { AnalyticsState } from './analytics-state';
import {
  buildFilesMetrics,
  type FilesMetricKey,
  isCategoryMetricKey,
  PRODUCTIVITY_METRICS,
  type ProductivityMetricKey,
  VISION_METRICS,
  type VisionMetricKey,
} from './metrics';
import {
  CHANGE_SURFACE_METRICS,
  type ChangeSurfaceMetricKey,
} from './change-surface-metrics';

export interface ViewMetricKeys {
  files: FilesMetricKey;
  vision: VisionMetricKey;
  productivity: ProductivityMetricKey;
  'change-surface': ChangeSurfaceMetricKey;
}

export type MetricView = keyof ViewMetricKeys;

/** The metric a view shows when none was chosen (no `am` in the URL). */
export const DEFAULT_METRIC: ViewMetricKeys = {
  files: 'linesChanged',
  vision: 'imageCount',
  productivity: 'linesPerHour',
  'change-surface': 'concentration',
};

export function isMetricView(view: AnalyticsState['view']): view is MetricView {
  return view in DEFAULT_METRIC;
}

/**
 * Whether `key` is a metric of `view`. The per-category file metrics depend on the loaded data:
 * without `fileCategories` (not loaded yet) every well-formed `cat:*` key is accepted, with it
 * only the keys of these categories.
 */
export function isMetricOfView(
  view: MetricView,
  key: string,
  fileCategories?: string[],
): boolean {
  switch (view) {
    case 'files':
      if (fileCategories === undefined && isCategoryMetricKey(key)) return true;
      return buildFilesMetrics(fileCategories ?? []).some((m) => m.key === key);
    case 'vision':
      return VISION_METRICS.some((m) => m.key === key);
    case 'productivity':
      return PRODUCTIVITY_METRICS.some((m) => m.key === key);
    case 'change-surface':
      return CHANGE_SURFACE_METRICS.some((m) => m.key === key);
  }
}

/**
 * The metric each metric view renders: the chosen one for the view on screen, the default for the
 * others and for a key the view does not have (see `isMetricOfView` for `fileCategories`).
 */
export function resolveMetrics(
  view: AnalyticsState['view'],
  metric: string | undefined,
  fileCategories?: string[],
): ViewMetricKeys {
  const out = { ...DEFAULT_METRIC };
  if (metric === undefined) return out;
  switch (view) {
    case 'files':
      if (isMetricOfView('files', metric, fileCategories)) out.files = metric;
      break;
    case 'vision':
      out.vision =
        VISION_METRICS.find((m) => m.key === metric)?.key ?? out.vision;
      break;
    case 'productivity':
      out.productivity =
        PRODUCTIVITY_METRICS.find((m) => m.key === metric)?.key ??
        out.productivity;
      break;
    case 'change-surface':
      out['change-surface'] =
        CHANGE_SURFACE_METRICS.find((m) => m.key === metric)?.key ??
        out['change-surface'];
      break;
  }
  return out;
}
