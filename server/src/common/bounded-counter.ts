import { isIP } from 'net';
import type { Request } from 'express';
import { clientIp } from '../auth/client-ip';
import { resolveLimit } from './secure-config';

/**
 * Fixed-capacity per-source counter (public-deploy hardening, FR-33).
 *
 * Used by every counter that anonymous traffic can drive — the request-rate tracker, the
 * anonymous 401/404 log aggregation and the failed-API-key throttle — so that none of them
 * grows with the number of distinct callers:
 *
 * - at most `capacity` source keys per worker, least recently hit evicted first (an insertion-
 *   ordered `Map` re-inserted on every hit is the LRU);
 * - each key holds `windowMs / bucketMs` bucket counts aligned to the epoch, so a window
 *   expires on its own: a bucket older than the window is never counted and is reused in place;
 * - a key whose buckets have all expired is dropped when it is next touched, or when it is the
 *   oldest key at the time of another hit (amortised sweep, no timer).
 *
 * `bucketMs` defaults to `windowMs`: one fixed window per key, aligned to multiples of
 * `windowMs`. A smaller bucket turns it into a sliding window of `windowMs`.
 */
export interface BoundedCounterOptions {
  /** Length of the counting window, ms. */
  readonly windowMs: number;
  /** Bucket length, ms (defaults to `windowMs`, i.e. one fixed window). */
  readonly bucketMs?: number;
  /** Most source keys held at once (defaults to `RATE_TRACKER_MAX_SOURCES`). */
  readonly capacity?: number;
  /** Clock, for tests. */
  readonly now?: () => number;
}

export interface CounterReading {
  /** Hits inside the current window. */
  readonly count: number;
  /** Epoch ms at which the oldest counted bucket leaves the window. */
  readonly windowResetAt: number;
}

interface Entry {
  /** Bucket index (`floor(t / bucketMs)`) each slot currently holds. */
  readonly epochs: number[];
  readonly counts: number[];
}

export class BoundedCounter {
  private readonly entries = new Map<string, Entry>();
  private readonly bucketMs: number;
  private readonly slots: number;
  private readonly capacity: number;
  private readonly now: () => number;

  constructor(options: BoundedCounterOptions) {
    const windowMs = Math.max(1, Math.floor(options.windowMs));
    this.bucketMs = Math.max(
      1,
      Math.min(windowMs, Math.floor(options.bucketMs ?? windowMs)),
    );
    this.slots = Math.max(1, Math.ceil(windowMs / this.bucketMs));
    this.capacity = Math.max(
      1,
      Math.floor(options.capacity ?? resolveLimit('RATE_TRACKER_MAX_SOURCES')),
    );
    this.now = options.now ?? Date.now;
  }

  /** Counts one (or `n`) hits for `key` and returns the window's total. */
  hit(key: string, n = 1): CounterReading {
    const current = this.bucketIndex();
    let entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
    } else {
      entry = {
        epochs: new Array<number>(this.slots).fill(-Infinity),
        counts: new Array<number>(this.slots).fill(0),
      };
    }
    const slot = current % this.slots;
    if (entry.epochs[slot] !== current) {
      entry.epochs[slot] = current;
      entry.counts[slot] = 0;
    }
    entry.counts[slot] += n;
    this.entries.set(key, entry);
    this.evict(current);
    return this.read(entry, current);
  }

  /** The window's total for `key` without counting a hit, or `null` when it has none. */
  peek(key: string): CounterReading | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    const reading = this.read(entry, this.bucketIndex());
    return reading.count > 0 ? reading : null;
  }

  /** Source keys currently held (expired ones included until swept; never above capacity). */
  size(): number {
    return this.entries.size;
  }

  /** Every key with a non-zero count in the current window. */
  *readings(): IterableIterator<[string, CounterReading]> {
    const current = this.bucketIndex();
    for (const [key, entry] of this.entries) {
      const reading = this.read(entry, current);
      if (reading.count > 0) yield [key, reading];
    }
  }

  /** Forgets every key. */
  clear(): void {
    this.entries.clear();
  }

  private bucketIndex(): number {
    return Math.floor(this.now() / this.bucketMs);
  }

  private read(entry: Entry, current: number): CounterReading {
    let count = 0;
    let oldest = current;
    for (let i = 0; i < this.slots; i += 1) {
      const epoch = entry.epochs[i];
      if (epoch > current - this.slots && epoch <= current) {
        count += entry.counts[i];
        if (epoch < oldest) oldest = epoch;
      }
    }
    return { count, windowResetAt: (oldest + this.slots) * this.bucketMs };
  }

  private isExpired(entry: Entry, current: number): boolean {
    return entry.epochs.every((epoch) => epoch <= current - this.slots);
  }

  /** Drops the least recently hit keys over capacity, and the oldest one if it has expired. */
  private evict(current: number): void {
    let excess = this.entries.size - this.capacity;
    let checkedOldest = false;
    for (const [key, entry] of this.entries) {
      if (excess > 0) {
        this.entries.delete(key);
        excess -= 1;
        continue;
      }
      if (!checkedOldest && this.isExpired(entry, current)) {
        this.entries.delete(key);
      }
      checkedOldest = true;
      break;
    }
  }
}

/**
 * Normalises an address into a counter key: IPv4 (and IPv4-mapped IPv6) as is, IPv6 grouped by
 * its /64 prefix — one subscriber usually holds a whole /64, so per-address keys would let one
 * caller fill the counter. Anything that is not an IP address is kept as is (truncated).
 */
export function sourceKey(address: string): string {
  let ip = address.trim();
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1];
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return ip.slice(0, 64) || 'unknown';
  const groups = expandIpv6(ip);
  if (!groups) return ip.slice(0, 64);
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** The counter key of a request's source, through `TRUST_PROXY` (see `clientIp`). */
export function requestSourceKey(req: Request): string {
  return sourceKey(clientIp(req));
}

/** Eight lower-case hex groups of a valid IPv6 address (embedded IPv4 tail supported). */
function expandIpv6(ip: string): string[] | null {
  let text = ip.toLowerCase();
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text =
      text.slice(0, v4.index) +
      `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const groups = [...head, ...new Array<string>(missing).fill('0'), ...tail];
  return groups.map((group) => (parseInt(group, 16) || 0).toString(16));
}
