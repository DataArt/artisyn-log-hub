/**
 * Team secret patterns (FR-2b) of the secret audit (algorithm doc
 * `docs/knowledgebase/algorithms/secret-detection.md`, Rules › 8): the save-time safety check,
 * the example run, and the time-limited runner the scan uses.
 *
 * A team regex is untrusted input. It runs only inside a fresh `node:vm` context with a
 * `timeout`, so a catastrophic pattern that slips past the safety check is stopped and reported
 * instead of blocking the worker.
 */
import { Script, createContext } from 'vm';
import { isPlaceholder, maskValue } from './secret-mask';

/** Per-transcript (per-call) time limit of one team pattern, in ms. */
export const TEAM_PATTERN_TIMEOUT_MS = 50;
/** Longest regex accepted. */
export const TEAM_PATTERN_MAX_LENGTH = 1000;
/** Most matches one pattern returns per call (a breakage guard far above honest use). */
export const TEAM_PATTERN_MAX_HITS = 10000;
/** `disabled_reason` written when a pattern hits the time limit. */
export const TEAM_PATTERN_TIME_LIMIT_REASON = 'time-limit';

/** Why a pattern cannot be saved. */
export type TeamPatternError =
  | 'empty'
  | 'too-long'
  | 'invalid-regex'
  | 'nested-quantifier'
  | 'backreference'
  | 'no-match-example'
  | 'time-limit'
  | 'example-failed';

/**
 * The safety check: `backreference` for `\1`…`\9` or `\k<name>` outside a character class,
 * `nested-quantifier` for a group repeated by `*`, `+` or `{n,…}` / `{n}` with n ≥ 2 that
 * contains a repeating quantifier (`*`, `+`, any `{…}`), at any depth. `?` is never counted.
 * Returns null when the regex is safe.
 */
export function teamPatternSafetyError(
  regex: string,
): 'nested-quantifier' | 'backreference' | null {
  /** Per open group: does it contain a repeating quantifier. */
  const stack: boolean[] = [];
  let top = false;
  let i = 0;
  const n = regex.length;

  /** Reads a quantifier at `pos`: 'repeat' (*, +, {n,} {n,m≥2} {n≥2}), 'brace' ({…} that only fixes 0/1), '?' or null. */
  const quantAt = (
    pos: number,
  ): { kind: 'repeat' | 'brace' | 'opt' | null; len: number } => {
    const c = regex[pos];
    if (c === '*' || c === '+') return { kind: 'repeat', len: 1 };
    if (c === '?') return { kind: 'opt', len: 1 };
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(regex.slice(pos));
      if (m) {
        const lo = Number(m[1]);
        const hasComma = m[2] !== undefined;
        const hi = hasComma ? (m[3] === '' ? Infinity : Number(m[3])) : lo;
        return { kind: hi >= 2 ? 'repeat' : 'brace', len: m[0].length };
      }
    }
    return { kind: null, len: 0 };
  };

  /** Skips a quantifier after an atom; marks the enclosing group. Returns the new index. */
  const afterAtom = (pos: number): number => {
    const q = quantAt(pos);
    if (q.kind === null) return pos;
    if (q.kind === 'repeat' || q.kind === 'brace') top = true;
    let next = pos + q.len;
    if (regex[next] === '?') next++; // lazy modifier
    return next;
  };

  while (i < n) {
    const c = regex[i];
    if (c === '\\') {
      const d = regex[i + 1];
      if (d !== undefined && /[1-9]/.test(d)) return 'backreference';
      if (d === 'k' && regex[i + 2] === '<') return 'backreference';
      i = afterAtom(i + 2);
      continue;
    }
    if (c === '[') {
      let j = i + 1;
      if (regex[j] === '^') j++;
      if (regex[j] === ']') j++;
      while (j < n && regex[j] !== ']') j += regex[j] === '\\' ? 2 : 1;
      i = afterAtom(j + 1);
      continue;
    }
    if (c === '(') {
      stack.push(top);
      top = false;
      i++;
      if (regex[i] === '?') {
        // (?: (?= (?! (?<= (?<! (?<name>
        i++;
        if (regex[i] === '<' && regex[i + 1] !== '=' && regex[i + 1] !== '!') {
          const close = regex.indexOf('>', i);
          i = close < 0 ? n : close + 1;
        } else if (regex[i] === '<') {
          i += 2;
        } else {
          i++;
        }
      }
      continue;
    }
    if (c === ')') {
      const inner = top;
      top = stack.pop() ?? false;
      const q = quantAt(i + 1);
      if (q.kind === 'repeat' && inner) return 'nested-quantifier';
      // The group's own content counts for the enclosing group too.
      if (inner) top = true;
      i = afterAtom(i + 1);
      continue;
    }
    i = afterAtom(i + 1);
  }
  return null;
}

const RUNNER = new Script(`(function () {
  var re = new RegExp(source, 'g');
  var out = [];
  for (var i = 0; i < texts.length; i++) {
    var t = texts[i];
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(t)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push(i, m.index, m.index + m[0].length);
      if (out.length >= maxHits * 3) return out;
    }
  }
  return out;
})()`);

/** One match of a team pattern: `[start, end)` in `texts[textIndex]`. */
export interface TeamPatternMatch {
  textIndex: number;
  start: number;
  end: number;
}

export type TeamPatternRun =
  | { status: 'ok'; matches: TeamPatternMatch[] }
  | { status: 'time-limit' }
  | { status: 'invalid-regex' };

function isTimeout(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === 'object' &&
    (err as { code?: unknown }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
  );
}

/**
 * Runs one team regex once over all `texts` (one transcript, or the new lines of one) in a fresh
 * `vm` context with `timeoutMs`. Zero-length matches are skipped. On a timeout no match is
 * returned: the transcript is finished without the pattern.
 */
export function runTeamPattern(
  regex: string,
  texts: readonly string[],
  timeoutMs: number = TEAM_PATTERN_TIMEOUT_MS,
): TeamPatternRun {
  const context = createContext({
    source: regex,
    texts,
    maxHits: TEAM_PATTERN_MAX_HITS,
  });
  let raw: unknown;
  try {
    raw = RUNNER.runInContext(context, { timeout: timeoutMs });
  } catch (err) {
    if (isTimeout(err)) return { status: 'time-limit' };
    return { status: 'invalid-regex' };
  }
  const flat = raw as ArrayLike<number>;
  const matches: TeamPatternMatch[] = [];
  for (let k = 0; k + 2 < flat.length; k += 3) {
    matches.push({ textIndex: flat[k], start: flat[k + 1], end: flat[k + 2] });
  }
  return { status: 'ok', matches };
}

export interface TeamPatternInput {
  regex: string;
  examplesMatch: readonly string[];
  examplesNoMatch?: readonly string[];
}

export interface TeamPatternExampleResult {
  example: string;
  expected: 'match' | 'no-match';
  /** A non-placeholder value matched (what the scan would report). */
  matched: boolean;
  /** Mask of the first such value; never the value. */
  mask: string | null;
}

export interface TeamPatternValidation {
  ok: boolean;
  error?: TeamPatternError;
  results: TeamPatternExampleResult[];
}

/**
 * The save check of a team pattern: length, syntax, the safety check, then every example run
 * through {@link runTeamPattern} with the placeholder filter the scan applies. `ok` only when
 * nothing failed and every example matched as expected. Results carry masks, never values.
 */
export function validateTeamPattern(
  input: TeamPatternInput,
): TeamPatternValidation {
  const fail = (
    error: TeamPatternError,
    results: TeamPatternExampleResult[] = [],
  ): TeamPatternValidation => ({ ok: false, error, results });
  const regex = input.regex;
  if (regex.trim().length === 0) return fail('empty');
  if (regex.length > TEAM_PATTERN_MAX_LENGTH) return fail('too-long');
  try {
    new RegExp(regex, 'g');
  } catch {
    return fail('invalid-regex');
  }
  const unsafe = teamPatternSafetyError(regex);
  if (unsafe !== null) return fail(unsafe);

  const examples: { example: string; expected: 'match' | 'no-match' }[] = [
    ...input.examplesMatch.map((example) => ({
      example,
      expected: 'match' as const,
    })),
    ...(input.examplesNoMatch ?? []).map((example) => ({
      example,
      expected: 'no-match' as const,
    })),
  ];
  const run = runTeamPattern(
    regex,
    examples.map((e) => e.example),
  );
  if (run.status !== 'ok') return fail(run.status);

  const results = examples.map(({ example, expected }, idx) => {
    const hit = run.matches.find(
      (m) =>
        m.textIndex === idx && !isPlaceholder(example.slice(m.start, m.end)),
    );
    return {
      example,
      expected,
      matched: hit !== undefined,
      mask:
        hit === undefined
          ? null
          : maskValue(example.slice(hit.start, hit.end), 'team'),
    };
  });
  if (input.examplesMatch.length === 0)
    return fail('no-match-example', results);
  if (results.some((r) => r.matched !== (r.expected === 'match')))
    return fail('example-failed', results);
  return { ok: true, results };
}
