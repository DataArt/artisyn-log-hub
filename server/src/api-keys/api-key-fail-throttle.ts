import { Logger } from '@nestjs/common';
import { BoundedCounter, CounterReading } from '../common/bounded-counter';
import { safeLogText } from '../common/anonymous-error-log';
import { resolveLimit } from '../common/secure-config';

/** The FR-29 counting window: failed key attempts per source per 10 minutes. */
export const API_KEY_FAIL_WINDOW_MS = 10 * 60_000;

/** What {@link ApiKeyFailThrottle.recordFailure} decided for one failed attempt. */
export interface FailedAttemptVerdict {
  /** The source is over `API_KEY_FAIL_LIMIT` in this window: answer 429 instead of 401. */
  throttled: boolean;
  /** Seconds until the source's window ends (`Retry-After`), at least 1. */
  retryAfterSeconds: number;
}

interface WindowTotals {
  failures: number;
  throttled: number;
}

/**
 * Failed-API-key throttle (FR-29). Counts only attempts whose key failed validation, per source
 * (client IP through `TRUST_PROXY`, IPv6 by /64 — `requestSourceKey`), in a fixed 10-minute window
 * held by a {@link BoundedCounter}, so memory is bounded by `RATE_TRACKER_MAX_SOURCES` (FR-33).
 * A source over `API_KEY_FAIL_LIMIT` gets 429 with `Retry-After` for its failed attempts. A request
 * whose key validates is never counted and never throttled, so one stale key behind an office NAT
 * cannot lock colleagues out.
 *
 * Logging: one aggregated line per window (failures, 429s, sources over the limit, the busiest
 * source) instead of a line per attempt; the 429 answers themselves are not logged per request.
 * Per worker, like every bounded counter.
 */
export class ApiKeyFailThrottle {
  private counter: BoundedCounter | null = null;
  private limit = 0;
  private totals: WindowTotals = { failures: 0, throttled: 0 };
  private timer: NodeJS.Timeout | null = null;

  /** `subject` names the counted credential in the log line. */
  constructor(
    private readonly write: (line: string) => void,
    private readonly subject = 'API keys',
    private readonly windowMs = API_KEY_FAIL_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one failed attempt from `source` and says whether to answer 429. */
  recordFailure(source: string): FailedAttemptVerdict {
    const reading = this.ensureCounter().hit(source);
    this.totals.failures += 1;
    const throttled = reading.count > this.limit;
    if (throttled) this.totals.throttled += 1;
    if (this.timer === null) {
      this.timer = setInterval(() => this.flush(), this.windowMs);
      this.timer.unref();
    }
    return { throttled, retryAfterSeconds: this.retryAfter(reading) };
  }

  /** Writes the window's line (when anything was counted) and starts a new log window. */
  flush(): void {
    const { failures, throttled } = this.totals;
    if (failures === 0) {
      if (this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
      }
      return;
    }
    let sources = 0;
    let over = 0;
    let top: [string, number] | null = null;
    for (const [key, reading] of this.ensureCounter().readings()) {
      sources += 1;
      if (reading.count > this.limit) over += 1;
      if (top === null || reading.count > top[1]) top = [key, reading.count];
    }
    const minutes = Math.round(this.windowMs / 60_000);
    this.write(
      `Failed ${this.subject} in the last ${minutes} min: ${failures} attempt(s), ${throttled} answered 429, ` +
        `${sources} source(s) counted, ${over} over the limit of ${this.limit}` +
        `${top ? `, most from ${safeLogText(top[0], 64)} (${top[1]})` : ''}`,
    );
    this.totals = { failures: 0, throttled: 0 };
  }

  private ensureCounter(): BoundedCounter {
    if (this.counter === null) {
      this.limit = resolveLimit('API_KEY_FAIL_LIMIT');
      this.counter = new BoundedCounter({
        windowMs: this.windowMs,
        now: this.now,
      });
    }
    return this.counter;
  }

  private retryAfter(reading: CounterReading): number {
    return Math.max(1, Math.ceil((reading.windowResetAt - this.now()) / 1000));
  }
}

const logger = new Logger('ApiKeyThrottle');

/**
 * The per-worker throttle shared by every API-key-authenticated route. M2M tokens have an instance
 * of their own (`m2m/m2m-auth.middleware.ts`).
 */
export const apiKeyFailThrottle = new ApiKeyFailThrottle((line) =>
  logger.warn(line),
);
