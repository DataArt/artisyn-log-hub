/**
 * Sub-metric definitions for the Analytics "Change Surface" view.
 *
 * Same shape as the other selectors in `analytics/metrics.ts` (`key` / `label` /
 * `shortLabel` / `description` / `format` / `yLabel`), plus one extra flag: `bounded`.
 * `concentration` is a bounded 0-100 score and therefore renders on a **fixed** axis with
 * the fixed band legend, while the three volume metrics are
 * open-ended counts that keep the usual data-scaled axis and `zoneColor` treatment.
 *
 * Values come straight off a `ChangeSurfaceBucket` — every bucket is a fresh union
 * recomputation on the server, never a sum of the sessions in it, so nothing here
 * aggregates.
 */
import type { ChangeSurfaceBucket } from '../../../../models/repositories';
import type { ViewExplain } from './analytics-state';
import {
  CHANGE_SURFACE_NA,
  formatConcentration,
} from '../../../lib/change-surface-ui';

export type ChangeSurfaceMetricKey =
  | 'concentration'
  | 'files'
  | 'folders'
  | 'modules';

export interface ChangeSurfaceMetricDef {
  key: ChangeSurfaceMetricKey;
  label: string;
  shortLabel: string;
  description: string;
  format: (v: number) => string;
  yLabel: string;
  explain: ViewExplain;
  /**
   * `true` -> fixed 0-100 axis and the three-band legend; `false` -> data-scaled axis
   * with the shared zone colours.
   */
  bounded: boolean;
}

export const CHANGE_SURFACE_METRICS: ChangeSurfaceMetricDef[] = [
  {
    key: 'concentration',
    label: 'Concentration (spread)',
    shortLabel: 'Concentration',
    description:
      'How tightly the changed files of the bucket sit together — 100 is one folder, 0 is everywhere at once',
    format: (v) => formatConcentration(v),
    yLabel: 'score',
    explain: {
      shows: 'A score of how close together the changed files are.',
      questions: [
        'Were the changes focused or scattered?',
        'When did the work spread over many places?',
      ],
      howToRead:
        'One bar per hour, day or week, depending on the length of the period. The score goes from 0 to 100: from 60 the changes are focused, below 40 they are scattered. "n/a" means that no file was changed. Sub-agents are included.',
    },
    bounded: true,
  },
  {
    key: 'files',
    label: 'Changed files',
    shortLabel: 'Files',
    description:
      'Distinct in-repo files changed in the bucket — a file two sessions both touched counts once',
    format: (v) => v.toLocaleString(),
    yLabel: 'files',
    explain: {
      shows:
        'The number of different files of the repository that were changed.',
      questions: [
        'When were the most files changed?',
        'How large are the changes of a day or week?',
      ],
      howToRead:
        'One bar per hour, day or week, depending on the length of the period. A file changed several times within a bar counts once, so bars cannot be added up. Sub-agents are included.',
    },
    bounded: false,
  },
  {
    key: 'folders',
    label: 'Folders touched',
    shortLabel: 'Folders',
    description:
      'Distinct folders holding at least one changed file in the bucket',
    format: (v) => v.toLocaleString(),
    yLabel: 'folders',
    explain: {
      shows: 'The number of different folders with at least one changed file.',
      questions: [
        'Over how many folders did the changes spread?',
        'When did the work touch the most folders?',
      ],
      howToRead:
        'One bar per hour, day or week, depending on the length of the period. A folder counts once per bar, so bars cannot be added up. Sub-agents are included.',
    },
    bounded: false,
  },
  {
    key: 'modules',
    label: 'Top-level modules touched',
    shortLabel: 'Modules',
    description:
      'Distinct first path segments (top-level modules) the changed files fall under',
    format: (v) => v.toLocaleString(),
    yLabel: 'modules',
    explain: {
      shows:
        'The number of different top-level folders of the repository with at least one changed file.',
      questions: [
        'How many parts of the repository did the work touch?',
        'When did changes cross module borders?',
      ],
      howToRead:
        'One bar per hour, day or week, depending on the length of the period. A module is the first part of the file path and counts once per bar, so bars cannot be added up. Sub-agents are included.',
    },
    bounded: false,
  },
];

/**
 * The bucket's value for a metric. `null` only ever means "genuinely absent": a bucket
 * that changed no file has no concentration at all and must render as `n/a` with no bar,
 * never as a `0` score. A real `0` count stays `0`.
 */
export function resolveChangeSurfaceValue(
  bucket: ChangeSurfaceBucket,
  key: ChangeSurfaceMetricKey,
): number | null {
  switch (key) {
    case 'concentration':
      return bucket.concentration;
    case 'files':
      return bucket.changedFiles;
    case 'folders':
      return bucket.foldersTouched;
    case 'modules':
      return bucket.topLevelModules;
  }
}

/** The metric's own formatting, with the shared `n/a` for an absent value. */
export function formatChangeSurfaceValue(
  value: number | null,
  metric: ChangeSurfaceMetricDef,
): string {
  return value === null ? CHANGE_SURFACE_NA : metric.format(value);
}

export function resolveChangeSurfaceMetric(
  key: ChangeSurfaceMetricKey,
): ChangeSurfaceMetricDef {
  return (
    CHANGE_SURFACE_METRICS.find((m) => m.key === key) ??
    CHANGE_SURFACE_METRICS[0]
  );
}
