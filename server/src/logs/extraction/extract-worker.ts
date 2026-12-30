/**
 * Entry of the extraction thread (`ExtractionThread` starts it). It is compiled next to the host
 * in development and built as `extract-worker.js` next to the server bundle by
 * `scripts/build-extract-worker.js` and the Dockerfile.
 */
import { parentPort } from 'node:worker_threads';
import { FileLineSource, type LineKind } from '../body-blocks/line-source';
import type { ExtractionReply, ExtractionRequest } from './extraction-messages';
import { EXTRACTION_OPS, type ExtractionOp } from './extraction-ops';

const PROGRESS_INTERVAL_MS = 250;

/** Reports how many lines were read, all passes over the file together. */
class ReportingLineSource extends FileLineSource {
  private lines = 0;
  private reportedAt = Date.now();

  override at(index: number): object | undefined {
    this.count();
    return super.at(index);
  }

  override *walk(
    kinds: ReadonlySet<LineKind> | null,
    from?: number,
  ): Generator<[number, object]> {
    for (const entry of super.walk(kinds, from)) {
      this.count();
      yield entry;
    }
  }

  private count(): void {
    this.lines += 1;
    const now = Date.now();
    if (now - this.reportedAt < PROGRESS_INTERVAL_MS) return;
    this.reportedAt = now;
    reply({ kind: 'progress', lines: this.lines });
  }
}

function reply(message: ExtractionReply): void {
  parentPort?.postMessage(message);
}

async function runJob<K extends ExtractionOp>(
  job: ExtractionRequest<K>,
): Promise<void> {
  try {
    const source = new ReportingLineSource(job.file);
    try {
      const result = await EXTRACTION_OPS[job.op](source, job.inputs);
      reply({ kind: 'done', result });
    } finally {
      source.close();
    }
  } catch (err) {
    reply({
      kind: 'failed',
      error: err instanceof Error ? err : new Error(String(err)),
    });
  }
}

parentPort?.on('message', (job: ExtractionRequest) => void runJob(job));
