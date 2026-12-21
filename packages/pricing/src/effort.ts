/**
 * Effort-level rules shared by the server and the client
 * (`docs/knowledgebase/algorithms/effort-level.md`): the level order, the Claude Code default
 * level per model, the above-default test and the dominant level of a set of calls.
 *
 * A level is an attribution dimension, never a rate: it does not change a call's price.
 * Unknown level strings (a future Claude Code value) are kept as-is; they sort after `max`,
 * have no default comparison and never get an above-default mark.
 */

/** Known effort levels, lowest first. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** One of the known effort levels. */
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

/**
 * The level Claude Code uses when nobody sets one, per model id (without a `-YYYYMMDD`
 * suffix). `'unsupported'` = Claude Code does not offer effort for that model, so there is no
 * default to compare with. A model missing from the table is unknown — same outcome.
 *
 * Sources (checked 2026-12-21; the Claude Code column, not the API default):
 * - https://code.claude.com/docs/en/model-config — "Adjust effort level" ("Models not listed
 *   here do not support effort");
 * - https://platform.claude.com/docs/en/build-with-claude/effort
 * Rows marked unsupported for Claude Code are inferred from their absence in the first source.
 */
export const MODEL_DEFAULT_EFFORT: Readonly<
  Record<string, EffortLevel | 'unsupported'>
> = {
  'claude-fable-5-2': 'medium',
  'claude-opus-5-6': 'medium',
  'claude-sonnet-5-6': 'medium',
  'claude-opus-5-5': 'medium',
  'claude-sonnet-5-5': 'medium',
  'claude-haiku-5-5': 'medium',
  'claude-opus-5': 'high',
  'claude-sonnet-5': 'high',
  'claude-opus-4-8': 'high',
  'claude-opus-4-7': 'xhigh',
  'claude-opus-4-6': 'high',
  'claude-sonnet-4-6': 'high',
  'claude-fable-5-1': 'unsupported',
  'claude-fable-5': 'unsupported',
  'claude-opus-4-5': 'unsupported',
  'claude-haiku-4-5': 'unsupported',
  'claude-sonnet-4-5': 'unsupported',
  'claude-opus-4-1': 'unsupported',
};

const DATE_SUFFIX_RE = /-\d{8}$/;

/** Position of a known level in {@link EFFORT_LEVELS}, or -1. */
function levelIndex(effort: string): number {
  return (EFFORT_LEVELS as readonly string[]).indexOf(effort);
}

/** True when `effort` is one of {@link EFFORT_LEVELS}. */
export function isKnownEffort(effort: string | null): effort is EffortLevel {
  return effort != null && levelIndex(effort) >= 0;
}

/**
 * Sort order of levels: the known levels low → max, then unknown strings (alphabetically),
 * then `null` (not reported). Negative when `a` sorts before `b`.
 */
export function compareEffort(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const ia = levelIndex(a);
  const ib = levelIndex(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a < b ? -1 : 1;
}

/**
 * The Claude Code default level of `model`, after stripping a `-YYYYMMDD` suffix; `null` when
 * the model is unknown, does not support effort, or is `null`.
 */
export function modelDefaultEffort(model: string | null): EffortLevel | null {
  if (model == null) return null;
  const key = model.replace(DATE_SUFFIX_RE, '');
  if (!Object.prototype.hasOwnProperty.call(MODEL_DEFAULT_EFFORT, key)) {
    return null;
  }
  const value = MODEL_DEFAULT_EFFORT[key];
  return value === 'unsupported' ? null : value;
}

/**
 * Whether `effort` is above the default of `model`. `null` = cannot tell: level not reported or
 * unknown, or no known default for the model.
 */
export function isAboveDefault(
  effort: string | null,
  model: string | null,
): boolean | null {
  if (!isKnownEffort(effort)) return null;
  const def = modelDefaultEffort(model);
  if (def === null) return null;
  return levelIndex(effort) > levelIndex(def);
}

/**
 * The level with the most output tokens over `rows` (rows of the same level are summed first).
 * A tie goes to the higher level by {@link compareEffort}, except that `null` (not reported)
 * loses every tie. `null` when there are no rows.
 */
export function dominantEffort(
  rows: readonly { effort: string | null; outputTokens: number }[],
): string | null {
  const sums = new Map<string | null, number>();
  for (const r of rows) {
    sums.set(r.effort, (sums.get(r.effort) ?? 0) + r.outputTokens);
  }
  let best: string | null = null;
  let bestTokens = -Infinity;
  let first = true;
  for (const [effort, tokens] of sums) {
    if (first || tokens > bestTokens || (tokens === bestTokens && winsTie(effort, best))) {
      best = effort;
      bestTokens = tokens;
      first = false;
    }
  }
  return best;
}

function winsTie(candidate: string | null, current: string | null): boolean {
  if (candidate === null) return false;
  if (current === null) return true;
  return compareEffort(candidate, current) > 0;
}
