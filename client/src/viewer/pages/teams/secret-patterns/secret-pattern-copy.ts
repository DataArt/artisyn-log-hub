/** Texts of the team Secret patterns section (FR-2b). */

/** Why a pattern cannot be saved, per server error code (`TeamPatternError` + duplicate name). */
export const PATTERN_ERROR_TEXT: Record<string, string> = {
  empty: 'The regex is empty.',
  'too-long': 'The regex is longer than 1000 characters.',
  'invalid-regex': 'The regex does not compile.',
  'nested-quantifier':
    'Unsafe: a repeated group contains another quantifier (nested quantifiers can run forever).',
  backreference: 'Unsafe: backreferences (\\1, \\k<name>) are not allowed.',
  'no-match-example': 'Add at least one example that must match.',
  'time-limit': 'The examples took longer than the time limit.',
  'example-failed': 'An example does not behave as expected.',
  'duplicate-name': 'The team already has a pattern with this name.',
};

export function patternErrorText(code: string | undefined): string {
  if (!code) return 'The pattern was rejected.';
  return PATTERN_ERROR_TEXT[code] ?? `The pattern was rejected (${code}).`;
}

/** Why a saved pattern is disabled, per `disabledReason`. */
export function disabledReasonText(reason: string): string {
  if (reason === 'time-limit') {
    return 'Disabled: hit the 50 ms per-transcript time limit (slow on long lines). Fix the regex and save to re-enable.';
  }
  return `Disabled: ${reason}. Edit and save to re-enable.`;
}

/** Ready examples to copy into Regex. */
export const PATTERN_TEMPLATES: { label: string; regex: string }[] = [
  { label: 'prefix + fixed length', regex: 'abc-[A-Za-z0-9]{32}' },
  { label: 'prefix + base64 range', regex: 'xyz_[A-Za-z0-9+/]{40,64}={0,2}' },
  { label: 'in an assignment', regex: 'ACME_TOKEN\\s*=\\s*[\\w-]{24,}' },
];
