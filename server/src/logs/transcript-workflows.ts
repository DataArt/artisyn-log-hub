import { Inject, Injectable, Logger } from '@nestjs/common';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { LogBodyReader } from './body-blocks/log-body-reader';
import {
  ExtractionThread,
  ExtractionThreadCrash,
} from './extraction/extraction-thread.service';
import { readStoredWorkflows } from './stored-workflows';
import { TranscriptExtraction } from './transcript-extraction';
import type { WorkflowRun } from './workflow-extractor';

/**
 * Workflow runs of the root of a session tree, without the linkage to its agents
 * (`resolveWorkflowAgentLinkage`).
 */
@Injectable()
export class TranscriptWorkflows {
  private readonly logger = new Logger(TranscriptWorkflows.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly bodyReader: LogBodyReader,
    private readonly extractionThread: ExtractionThread,
  ) {}

  /**
   * The runs stored at ingest, or extracted now while the backfill has not reached the session. A
   * transcript that cannot be extracted gives an empty list, so its session still opens.
   */
  async read(rootRowId: number): Promise<WorkflowRun[]> {
    const stored = await readStoredWorkflows(this.db, rootRowId);
    if (stored !== null) return stored;
    try {
      return await this.extract(rootRowId);
    } catch (err: unknown) {
      this.logFailure(rootRowId, err);
      return [];
    }
  }

  /**
   * Extracts the runs from the stored transcript, read in a snapshot of its own. Empty for a
   * malformed transcript; a crash of the extraction thread is thrown.
   */
  async extract(sessionRowId: number): Promise<WorkflowRun[]> {
    const extraction = new TranscriptExtraction(
      this.bodyReader,
      this.extractionThread,
    );
    const [log] = await this.bodyReader.logsOf(
      this.db,
      [sessionRowId],
      ['claude'],
    );
    if (log === undefined) return [];
    return extraction.withTranscript(this.db, [log.logId], async (file) => {
      try {
        return await extraction.run('workflows', file, null);
      } catch (err: unknown) {
        if (err instanceof ExtractionThreadCrash) throw err;
        this.logFailure(sessionRowId, err);
        return [];
      }
    });
  }

  private logFailure(sessionRowId: number, err: unknown): void {
    this.logger.error(
      `Workflows of session ${sessionRowId} could not be extracted: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
