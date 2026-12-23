import type { Logger } from '@nestjs/common';
import { IngestProgress } from './ingest-progress';

/** Renewal checks per lease timeout. */
const CHECKS_PER_TIMEOUT = 4;

export interface UploadLeaseOptions {
  timeoutMs: number;
  /** Extends the lease in the database. `false` = the row is no longer this worker's. */
  renew: () => Promise<boolean>;
  logger: Logger;
  /** The row, for log messages. */
  ident: string;
}

/**
 * The lease of one queue row while this worker processes it. A timer renews it as long as
 * {@link progress} moves. A job that did not move for a whole timeout, or whose row was taken
 * away, loses the lease and is stopped, so that its transaction ends and a retry can start.
 */
export class UploadLease {
  readonly progress = new IngestProgress();
  private renewedAt = Date.now();
  private checking = false;
  private lostLease = false;
  private stopped = false;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly options: UploadLeaseOptions) {
    this.timer = setInterval(
      () => void this.check(),
      Math.max(1, Math.floor(options.timeoutMs / CHECKS_PER_TIMEOUT)),
    );
  }

  get lost(): boolean {
    return this.lostLease;
  }

  /** Call when the row is done, in a `finally`. */
  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
  }

  private async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      if (this.progress.moved()) {
        const startedAt = Date.now();
        if (await this.options.renew()) this.renewedAt = startedAt;
        else this.lose('the row was taken away');
      } else if (Date.now() - this.renewedAt > this.options.timeoutMs) {
        this.lose(`no progress for ${this.options.timeoutMs} ms`);
      }
    } catch (err) {
      this.options.logger.warn(
        `Upload queue lease was not renewed, trying again: ${this.options.ident}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      this.checking = false;
    }
  }

  private lose(reason: string): void {
    // A check that was still running when the row was completed finds no row either.
    if (this.stopped) return;
    this.lostLease = true;
    this.stop();
    this.progress.stop(new Error(`upload queue lease lost: ${reason}`));
  }
}
