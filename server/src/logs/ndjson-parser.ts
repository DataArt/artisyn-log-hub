import { ownString } from './own-string';

// Matches the U+0000 code point via a hex escape so no raw null byte
// lives in the source file.
// eslint-disable-next-line no-control-regex
const NULL_CHAR_RE = /\x00/g;

// PostgreSQL JSONB cannot store the U+0000 code point. Strip real null
// characters from decoded values (and object keys) AFTER parsing — never from
// the raw text, where a JSON-escaped null character mentioned in message
// content is a legitimate double-escaped string, not a null byte, and
// scrubbing it there corrupts the JSON.
//
// Used by the async upload-queue processor, the only ingest path since the v1
// upload route was removed (open-source readiness).
export function stripNullChars<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(NULL_CHAR_RE, '') as T;
  }
  if (Array.isArray(value)) {
    return value.map(stripNullChars) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      out[key.replace(NULL_CHAR_RE, '')] = stripNullChars(
        (value as Record<string, unknown>)[key],
      );
    }
    return out as T;
  }
  return value;
}

/** One malformed line that was left out. `lineNo` is 1-based. */
export interface DroppedNdjsonLine {
  lineNo: number;
  chars: number;
  reason: string;
}

/**
 * Default share of non-blank lines the upload-queue processor may drop as
 * malformed and still ingest the rest of the file.
 *
 * Hooks older than 2.15.0 upload a session `.jsonl` as-is, and on filesystems
 * without atomic cross-process appends (WSL `/mnt/<drive>`) concurrent hook
 * processes tear a few records per session — on dev that was 57 of 4,410
 * lines across 8 sessions, at most 1.6% of any one file. All-or-nothing
 * parsing threw those whole sessions away. Above this share the body is not a
 * lightly torn log but garbage, and it still fails as before.
 */
export const MAX_DROPPED_LINE_RATIO = 0.1;

/**
 * The rules of the tolerant parse, one line at a time: which lines are kept, and whether the body
 * as a whole is accepted. With the ratio 0 one malformed line rejects the body, as in a zip import;
 * the lines after it are not parsed. The messages of its errors reach the user (hook warning text,
 * the queue row's `errorMessage`, the import job).
 */
export class NdjsonTolerance {
  readonly dropped: DroppedNdjsonLine[] = [];
  private kept = 0;

  constructor(
    private readonly maxDroppedRatio: number = MAX_DROPPED_LINE_RATIO,
  ) {}

  /** The value of the line, or `undefined` when it is blank or malformed (then in `dropped`). */
  parse(lineNo: number, text: string): object | undefined {
    const trimmed = text.trim();
    if (!trimmed || this.isRejected) return undefined;
    try {
      const line = stripNullChars(JSON.parse(trimmed) as object);
      this.kept += 1;
      return line;
    } catch (err) {
      // V8 appends "(line 1 column N)" relative to the single parsed line,
      // which would contradict the file-level line number reported here.
      const reason = (err instanceof Error ? err.message : String(err)).replace(
        /\s*\(line \d+ column \d+\)$/,
        '',
      );
      this.dropped.push({
        lineNo,
        chars: trimmed.length,
        reason: ownString(reason),
      });
      return undefined;
    }
  }

  /** No later line can change the verdict. */
  private get isRejected(): boolean {
    return this.maxDroppedRatio <= 0 && this.dropped.length > 0;
  }

  /** Call after the last line. Throws when the body has too many malformed lines or no valid one. */
  finish(totalLines: number): void {
    const { dropped, kept } = this;
    if (
      dropped.length > 0 &&
      dropped.length > (kept + dropped.length) * this.maxDroppedRatio
    ) {
      const first = dropped[0];
      // Keeps the v1 message as a prefix (hooks just display it) and appends
      // the 1-based line number and the parser's reason, so an admin can
      // locate the broken line in the downloaded staged file.
      throw new Error(
        `Malformed NDJSON: invalid JSON line ${first.lineNo} of ${totalLines} (${first.chars} chars): ${first.reason.slice(0, 300)}`,
      );
    }
    if (kept === 0) throw new Error('Body contains no valid NDJSON lines');
  }
}
