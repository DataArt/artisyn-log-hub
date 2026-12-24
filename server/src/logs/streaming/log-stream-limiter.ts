/**
 * Per-worker limit on concurrent session-log body streams (impl-plan DD-3 of
 * 2026-11-23-session-logs-streaming).
 *
 * A semaphore with `SESSION_LOGS_MAX_CONCURRENT_STREAMS` permits (default 2). A request
 * that finds no free permit waits in line (FIFO), without a timeout, and leaves the line when its
 * request closes (`signal` aborts). Callers acquire after the access checks and the metadata
 * query, before the first byte, and call the returned release function exactly once when the
 * response is finished or failed (extra calls are ignored).
 *
 * Requests with a personal access token (PAT) share the permits with the UI, but may hold all of
 * them only when there is just one, and wait behind every other request: slow scripts must not stop
 * people from opening sessions.
 */
import { Injectable } from '@nestjs/common';
import { readPositiveIntEnv } from '../../common/env-int';
import { StreamAbortedError } from './response-stream';

/** Permits per worker when `SESSION_LOGS_MAX_CONCURRENT_STREAMS` is unset or invalid. */
export const DEFAULT_SESSION_LOGS_MAX_CONCURRENT_STREAMS = 2;

/** `SESSION_LOGS_MAX_CONCURRENT_STREAMS` when it is a positive integer, else the default. */
export function resolveMaxConcurrentLogStreams(): number {
  return readPositiveIntEnv(
    'SESSION_LOGS_MAX_CONCURRENT_STREAMS',
    DEFAULT_SESSION_LOGS_MAX_CONCURRENT_STREAMS,
  );
}

interface Waiter {
  readonly pat: boolean;
  grant: () => void;
}

@Injectable()
export class LogStreamLimiter {
  private readonly permits = resolveMaxConcurrentLogStreams();
  private readonly patPermits = Math.max(1, this.permits - 1);
  private active = 0;
  private activePat = 0;
  private readonly queue: Waiter[] = [];

  /**
   * Resolves with a release function once a permit is held. Rejects with `StreamAbortedError`
   * when `signal` is (or becomes, while queued) aborted; a rejected call holds no permit.
   */
  acquire(signal: AbortSignal, { pat }: { pat: boolean }): Promise<() => void> {
    if (signal.aborted) {
      return Promise.reject(new StreamAbortedError());
    }
    if (this.hasPermit(pat)) {
      return Promise.resolve(this.take(pat));
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        pat,
        grant: () => {
          signal.removeEventListener('abort', onAbort);
          resolve(this.take(pat));
        },
      };
      const onAbort = (): void => {
        const index = this.queue.indexOf(waiter);
        if (index >= 0) {
          this.queue.splice(index, 1);
        }
        reject(new StreamAbortedError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.queue.push(waiter);
    });
  }

  private hasPermit(pat: boolean): boolean {
    return (
      this.active < this.permits && (!pat || this.activePat < this.patPermits)
    );
  }

  /** Takes a permit and returns its one-shot release, which lets the next waiter in. */
  private take(pat: boolean): () => void {
    this.active += 1;
    if (pat) this.activePat += 1;
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.active -= 1;
      if (pat) this.activePat -= 1;
      this.grantNext();
    };
  }

  /** One release frees one permit, so at most one waiter can go. */
  private grantNext(): void {
    const next = this.queue.find((waiter) => !waiter.pat) ?? this.queue.at(0);
    if (next === undefined || !this.hasPermit(next.pat)) return;
    this.queue.splice(this.queue.indexOf(next), 1);
    next.grant();
  }
}
