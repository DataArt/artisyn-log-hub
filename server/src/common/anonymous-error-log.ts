import { BoundedCounter } from './bounded-counter';

/** Longest URL written to a log line (FR-32). */
export const MAX_LOGGED_URL_LENGTH = 512;

/** C0, DEL, C1 and the Unicode line/paragraph separators: everything that can split a line. */
function isControlCharacter(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029
  );
}

function escapeControl(code: number): string {
  return code <= 0xff
    ? `\\x${code.toString(16).padStart(2, '0')}`
    : `\\u${code.toString(16).padStart(4, '0')}`;
}

/** Window of one aggregated anonymous 401/404 log line (FR-32). */
export const ANONYMOUS_ERROR_WINDOW_MS = 60_000;

/**
 * Makes caller-controlled text safe for a single log line (FR-32): control characters (CR, LF,
 * ESC, DEL, C1, …) become `\xNN` / `\uNNNN` escapes, so a request cannot forge or split log
 * lines, and the result is cut at `maxLength` characters with a `…(+N)` marker.
 */
export function safeLogText(
  text: string,
  maxLength = MAX_LOGGED_URL_LENGTH,
): string {
  const cut = text.length > maxLength ? text.slice(0, maxLength) : text;
  let escaped = '';
  for (let i = 0; i < cut.length; i += 1) {
    const code = cut.charCodeAt(i);
    escaped += isControlCharacter(code) ? escapeControl(code) : cut[i];
  }
  return text.length > maxLength
    ? `${escaped}…(+${text.length - maxLength})`
    : escaped;
}

interface WindowTotals {
  status401: number;
  status404: number;
  sampleUrl: string | null;
}

/**
 * Anonymous 401/404 answers are counted, not logged one per request (FR-32): per worker, one
 * line per {@link ANONYMOUS_ERROR_WINDOW_MS} window with the totals, the number of distinct
 * sources, the busiest source and one sample URL. Per-source counts live in a
 * {@link BoundedCounter}, so neither memory nor log volume grows with the traffic.
 */
export class AnonymousErrorLog {
  private readonly sources: BoundedCounter;
  private totals: WindowTotals = this.emptyTotals();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly write: (line: string) => void,
    private readonly windowMs = ANONYMOUS_ERROR_WINDOW_MS,
  ) {
    // The flush runs every window and clears the counter, so a key never needs to outlive one.
    // A sliding window (small buckets) twice the flush interval: a single epoch-aligned fixed
    // window would expire every hit made before its boundary, so a flush right after that
    // boundary reported "0 source(s)" for a window that did have 401s.
    this.sources = new BoundedCounter({
      windowMs: windowMs * 2,
      bucketMs: Math.max(1, Math.floor(windowMs / 6)),
    });
  }

  record(status: 401 | 404, source: string, url: string): void {
    if (status === 401) this.totals.status401 += 1;
    else this.totals.status404 += 1;
    this.totals.sampleUrl ??= safeLogText(url);
    this.sources.hit(source);
    if (this.timer === null) {
      this.timer = setInterval(() => this.flush(), this.windowMs);
      this.timer.unref();
    }
  }

  /** Writes the window's line (when anything was counted) and starts a new window. */
  flush(): void {
    const { status401, status404, sampleUrl } = this.totals;
    if (status401 + status404 === 0) {
      if (this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
      }
      return;
    }
    let sources = 0;
    let top: [string, number] | null = null;
    for (const [key, reading] of this.sources.readings()) {
      sources += 1;
      if (top === null || reading.count > top[1]) top = [key, reading.count];
    }
    const seconds = Math.round(this.windowMs / 1000);
    this.write(
      `Anonymous errors in the last ${seconds}s: 401×${status401}, 404×${status404} from ` +
        `${sources} source(s)${top ? `, most from ${safeLogText(top[0], 64)} (${top[1]})` : ''}` +
        `${sampleUrl ? `, e.g. ${sampleUrl}` : ''}`,
    );
    this.totals = this.emptyTotals();
    this.sources.clear();
  }

  private emptyTotals(): WindowTotals {
    return { status401: 0, status404: 0, sampleUrl: null };
  }
}
