/**
 * Shared bits of the "Split by effort" views (2026-12-11 effort-level-per-call, FR-6 / FR-9):
 * labels, level order and the non-additive session-count footnote used by Analytics, Spend,
 * Budget report, Executive Summary, OTEL and Live.
 */
import { compareEffort } from '@loghub/pricing';

/** URL param that turns a by-model view's split on (`split=effort`), one per page. */
export const EFFORT_SPLIT_PARAM = 'split';
export const EFFORT_SPLIT_VALUE = 'effort';

/** Shown for a level Claude Code did not record. */
export const EFFORT_NOT_REPORTED_LABEL = 'not reported';

/** Footnote wherever a session count is split by level. */
export const EFFORT_SESSION_COUNT_FOOTNOTE =
  'Per-level session counts do not sum to the total: a session that ran at several levels counts once in each.';

/** Display label of a level (null / '' = not reported). */
export function effortLabel(effort: string | null | undefined): string {
  return effort == null || effort === '' ? EFFORT_NOT_REPORTED_LABEL : effort;
}

/** The level of a display label (inverse of {@link effortLabel}). */
export function effortFromLabel(label: string): string | null {
  return label === EFFORT_NOT_REPORTED_LABEL ? null : label;
}

/** Level order: low … max, then unknown strings, then not reported. */
export function compareEffortLabels(a: string, b: string): number {
  return compareEffort(effortFromLabel(a), effortFromLabel(b));
}

/** Key separator of a (model, level) series / node: `"<model> · <level>"`. */
export const MODEL_EFFORT_SEPARATOR = ' · ';

/** `"<model> · <level|not reported>"` — the same shape as the server's `model_effort` series. */
export function modelEffortKey(model: string, effort: string | null): string {
  return `${model}${MODEL_EFFORT_SEPARATOR}${effortLabel(effort)}`;
}

/** Splits a {@link modelEffortKey} back; a key without the separator has no level part. */
export function parseModelEffortKey(key: string): {
  model: string;
  effort: string | null;
} | null {
  const i = key.lastIndexOf(MODEL_EFFORT_SEPARATOR);
  if (i < 0) return null;
  return {
    model: key.slice(0, i),
    effort: effortFromLabel(key.slice(i + MODEL_EFFORT_SEPARATOR.length)),
  };
}
