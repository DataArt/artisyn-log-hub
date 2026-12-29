import type { ActivityBuckets } from './usage-analytics.types';

/**
 * The time axis of the Usage Ranking activity charts. Rules and examples:
 * `docs/knowledgebase/algorithms/usage-activity-buckets.md`.
 */

const HOUR_MS = 3_600_000;
const MAX_BUCKETS = 100;

/** Whole-hour buckets over the period, at most 100; an empty or inverted period has one. */
export function activityAxis(startDate: Date, endDate: Date): ActivityBuckets {
  const windowMs = Math.max(0, endDate.getTime() - startDate.getTime());
  const bucketMs = Math.max(
    HOUR_MS,
    Math.ceil(windowMs / MAX_BUCKETS / HOUR_MS) * HOUR_MS,
  );
  return {
    start: startDate.toISOString(),
    bucketMs,
    count: Math.max(1, Math.ceil(windowMs / bucketMs)),
  };
}

/** Clamped, because the session filter includes the end of the period. */
export function activityBucketIndex(
  axis: ActivityBuckets,
  rootStart: string,
): number {
  const offsetMs = Date.parse(rootStart) - Date.parse(axis.start);
  return Math.min(axis.count - 1, Math.floor(offsetMs / axis.bucketMs));
}

/** Bucket-by-bucket sum as a new array; both arrays belong to the same axis. */
export function addActivity(
  sum: number[] | undefined,
  activity: number[],
): number[] {
  return activity.map((value, i) => value + (sum?.[i] ?? 0));
}
