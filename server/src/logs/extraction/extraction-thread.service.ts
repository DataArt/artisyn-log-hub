import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import * as path from 'node:path';
import * as v8 from 'node:v8';
import { Worker, type WorkerOptions } from 'node:worker_threads';
import type { LineFile } from '../body-blocks/line-source';
import type { ExtractionReply, ExtractionRequest } from './extraction-messages';
import type {
  ExtractionInputs,
  ExtractionOp,
  ExtractionResult,
} from './extraction-ops';

const MB = 1024 * 1024;
const MIN_HEAP_MB = 256;

/** The thread died (a crash or its heap limit) while it ran this job. */
export class ExtractionThreadCrash extends Error {
  constructor(reason: string, options?: ErrorOptions) {
    super(`The extraction thread stopped: ${reason}`, options);
    this.name = 'ExtractionThreadCrash';
  }
}

interface Job {
  request: ExtractionRequest;
  onProgress?: (lines: number) => void;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
  /** Why the caller stopped the job while it ran. */
  stopReason?: Error;
}

/**
 * The thread's own heap limit. It is the limit of the server process, so a line that the server
 * could parse can be parsed in the thread too, but going over it ends only the thread. Node lets
 * an explicit `--max-old-space-size` win over it.
 */
function heapLimitMb(): number {
  const { heap_size_limit: limit } = v8.getHeapStatistics();
  return Math.max(MIN_HEAP_MB, Math.floor(limit / MB));
}

/**
 * Runs the synchronous extractors in one worker thread per server process, so a long transcript
 * does not block HTTP and lease renewal. The thread starts with the first job and stays alive;
 * jobs run one after another. After a crash the running job fails with
 * {@link ExtractionThreadCrash} and the next job starts a new thread.
 */
@Injectable()
export class ExtractionThread implements OnApplicationShutdown {
  private readonly logger = new Logger(ExtractionThread.name);
  private readonly waiting: Job[] = [];
  private running: Job | null = null;
  private worker: Worker | null = null;
  private closed = false;

  /**
   * Runs one operation over a line file. The file must stay until the promise settles.
   * `onProgress` gets the number of lines read so far, over all passes; it grows as long as the
   * extraction moves on. Its first call, with 0, tells that the job has left the queue.
   *
   * `signal` stops the job: a waiting one is not started, a running one ends with the thread, also
   * when it hangs in an endless loop.
   */
  run<K extends ExtractionOp>(
    op: K,
    file: LineFile,
    inputs: ExtractionInputs<K>,
    onProgress?: (lines: number) => void,
    signal?: AbortSignal,
  ): Promise<ExtractionResult<K>> {
    // One signal can serve many jobs, so a settled job must not stay referenced by it.
    const settled = new AbortController();
    return new Promise<ExtractionResult<K>>((resolve, reject) => {
      if (this.closed) {
        reject(new Error('The extraction thread is closed'));
        return;
      }
      if (signal?.aborted) {
        reject(signal.reason as Error);
        return;
      }
      const job: Job = {
        request: { op, file, inputs },
        onProgress,
        resolve: (result) => resolve(result as ExtractionResult<K>),
        reject,
      };
      signal?.addEventListener('abort', () => this.cancel(job, signal), {
        once: true,
        signal: settled.signal,
      });
      this.waiting.push(job);
      this.startNext();
    }).finally(() => settled.abort());
  }

  /** After the module-destroy hooks, in which the background jobs finish their current unit. */
  async onApplicationShutdown(): Promise<void> {
    this.closed = true;
    for (const job of this.waiting.splice(0)) {
      job.reject(new Error('The extraction thread is closed'));
    }
    await this.worker?.terminate();
  }

  /** Does nothing for a job that has ended. */
  private cancel(job: Job, signal: AbortSignal): void {
    const position = this.waiting.indexOf(job);
    if (position !== -1) {
      this.waiting.splice(position, 1);
      job.reject(signal.reason);
    } else if (this.running === job) {
      // The exit handler fails the job and starts the next one in a new thread.
      job.stopReason = signal.reason as Error;
      void this.worker?.terminate();
    }
  }

  private startNext(): void {
    while (this.running === null) {
      const job = this.waiting.shift();
      if (job === undefined) {
        // An idle thread does not keep the process alive.
        this.worker?.unref();
        return;
      }
      try {
        this.worker ??= this.startWorker();
        this.worker.postMessage(job.request);
        this.worker.ref();
        this.running = job;
        job.onProgress?.(0);
      } catch (err) {
        job.reject(err);
      }
    }
  }

  /** The compiled thread file, next to this one. The contract tests run the sources instead. */
  protected entry(): { file: string; options?: WorkerOptions } {
    return { file: path.join(__dirname, 'extract-worker.js') };
  }

  private startWorker(): Worker {
    const { file, options } = this.entry();
    const worker = new Worker(file, {
      ...options,
      name: 'extraction',
      resourceLimits: { maxOldGenerationSizeMb: heapLimitMb() },
    });
    let failure: Error | null = null;
    worker.on('message', (reply: ExtractionReply) => this.onReply(reply));
    worker.on('messageerror', (err) => {
      failure = err;
      void worker.terminate();
    });
    worker.on('error', (err: unknown) => {
      failure = err instanceof Error ? err : new Error(String(err));
    });
    // Comes last, also after `error`: nothing of this thread arrives any more.
    worker.on('exit', (code) => {
      this.worker = null;
      const cause = failure ?? this.running?.stopReason;
      const reason = cause?.message ?? `exit code ${code}`;
      if (!this.closed) {
        this.logger.error(`The extraction thread stopped: ${reason}`);
      }
      this.finish((job) =>
        job.reject(new ExtractionThreadCrash(reason, { cause })),
      );
    });
    return worker;
  }

  private onReply(reply: ExtractionReply): void {
    switch (reply.kind) {
      case 'progress':
        this.running?.onProgress?.(reply.lines);
        return;
      case 'done':
        this.finish((job) => job.resolve(reply.result));
        return;
      case 'failed':
        this.finish((job) => job.reject(reply.error));
    }
  }

  private finish(settle: (job: Job) => void): void {
    const job = this.running;
    this.running = null;
    if (job !== null) settle(job);
    this.startNext();
  }
}
