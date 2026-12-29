/** Types of `aggregate-findings.cjs` for its TypeScript test. Keep in sync with the `.cjs` exports. */

export interface Finding {
  fingerprint: string;
  rule: string;
  unit: string;
  detail: string;
  /** ISO 8601. */
  firstSeen: string;
  /** ISO 8601. */
  lastSeen: string;
  count: number;
  example: object | null;
}

/** Merges raw lines of any number of finding files; a line that cannot be used is skipped. */
export function mergeFindings(lines: Iterable<string>): Finding[];

/** Merges every `findings-*.jsonl` of a `logs/perf` folder; a missing folder gives `[]`. */
export function readFindings(dir: string): Finding[];
