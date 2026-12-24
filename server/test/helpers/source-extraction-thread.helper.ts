import { Injectable } from '@nestjs/common';
import { join } from 'path';
import type { WorkerOptions } from 'worker_threads';
import { ExtractionThread } from '../../src/logs/extraction/extraction-thread.service';

const SERVER_DIR = join(__dirname, '..', '..');

/**
 * The extraction thread started from the TypeScript sources: Jest runs them without a build, so
 * there is no `extract-worker.js` next to the service.
 */
@Injectable()
export class SourceExtractionThread extends ExtractionThread {
  protected override entry(): { file: string; options: WorkerOptions } {
    return {
      file: join(SERVER_DIR, 'src', 'logs', 'extraction', 'extract-worker.ts'),
      options: {
        execArgv: ['--require', join(SERVER_DIR, 'ts-cjs-register.cjs')],
      },
    };
  }
}
