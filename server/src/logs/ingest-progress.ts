/** What a job in the extraction thread reports to and is stopped by (`ExtractionThread.run`). */
export type TrackedRun<T> = (
  onProgress: (lines: number) => void,
  signal: AbortSignal,
) => Promise<T>;

/**
 * How far one ingest has come. The queue worker renews the lease of its row only while this moves
 * or the ingest waits for its turn (`UploadLease`), so a hung ingest still loses its lease.
 */
export class IngestProgress {
  private readonly controller = new AbortController();
  private steps = 0;
  private seenSteps = 0;
  private waits = 0;

  /** Counts a finished piece of work: a line, a block, a statement. Throws once the job is stopped. */
  advance(): void {
    this.controller.signal.throwIfAborted();
    this.steps += 1;
  }

  /** Work that only waits for others, such as a lock held by the ingest of a sibling session. */
  async waitFor<T>(work: Promise<T>): Promise<T> {
    this.waits += 1;
    try {
      return await work;
    } finally {
      this.waits -= 1;
      this.steps += 1;
    }
  }

  /** Runs a job of the extraction thread: it waits until the first report, then has to move. */
  async track<T>(run: TrackedRun<T>): Promise<T> {
    let queued = true;
    this.waits += 1;
    const start = (): void => {
      if (queued) this.waits -= 1;
      queued = false;
    };
    try {
      return await run(() => {
        start();
        // Not `advance`: an error thrown here would not reach the job.
        this.steps += 1;
      }, this.controller.signal);
    } finally {
      start();
    }
  }

  /** `true` when the ingest waits or has moved since the last call. */
  moved(): boolean {
    const moved = this.waits > 0 || this.steps !== this.seenSteps;
    this.seenSteps = this.steps;
    return moved;
  }

  /** Stops the job at its next step, also one that hangs in the extraction thread. */
  stop(reason: Error): void {
    this.controller.abort(reason);
  }
}
