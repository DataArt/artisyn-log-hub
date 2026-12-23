import type { DrizzleDb } from '../database/database.module';
import type { LineFile } from './body-blocks/line-source';
import type { LogBodyReader } from './body-blocks/log-body-reader';
import type {
  ExtractionInputs,
  ExtractionOp,
  ExtractionResult,
} from './extraction/extraction-ops';
import type { ExtractionThread } from './extraction/extraction-thread.service';
import { IngestProgress } from './ingest-progress';
import { lightTranscriptLine } from './light-line';

/** The stored transcript of one tree node. */
export interface NodeTranscript {
  /** `sessions.id` of the node. */
  sessionRowId: number;
  /** `sessions.session_id` of the node. */
  sessionId: string;
  /** Normally one log. The lines of several are read as one transcript, oldest log first. */
  logIds: number[];
  /** The first log is a `claude-subagent` one. */
  isSubagentLog: boolean;
}

/**
 * Extraction from stored logs for the jobs that go over a session tree. A job reads one node after
 * another: its lines come block by block into a temporary file, and the extractors walk that file
 * in the extraction thread, so neither thread ever holds a whole transcript.
 *
 * On the plain database handle each log is read in a snapshot of its own. Inside a transaction
 * the caller must hold the tree's ingest lock (see `LogBodyReader.blocks`).
 */
export class TranscriptExtraction {
  constructor(
    private readonly reader: LogBodyReader,
    private readonly thread: ExtractionThread,
    private readonly progress: IngestProgress = new IngestProgress(),
  ) {}

  /** The nodes among `sessionRowIds` that have a stored transcript. */
  async transcriptsOf(
    db: DrizzleDb,
    sessionRowIds: readonly number[],
  ): Promise<NodeTranscript[]> {
    const nodes = new Map<number, NodeTranscript>();
    for (const log of await this.reader.logsOf(db, sessionRowIds, [
      'claude',
      'claude-subagent',
    ])) {
      const node = nodes.get(log.sessionRowId);
      if (node === undefined) {
        nodes.set(log.sessionRowId, {
          sessionRowId: log.sessionRowId,
          sessionId: log.sessionId,
          logIds: [log.logId],
          isSubagentLog: log.logType === 'claude-subagent',
        });
      } else {
        node.logIds.push(log.logId);
      }
    }
    return [...nodes.values()];
  }

  /**
   * Runs `fn` with the lines of a transcript as the extractors need them; the file is removed
   * afterwards. Lines that are not objects are left out.
   */
  withTranscript<T>(
    db: DrizzleDb,
    logIds: readonly number[],
    fn: (file: LineFile) => Promise<T>,
  ): Promise<T> {
    return this.withLines(
      db,
      logIds,
      (line) =>
        line !== null && typeof line === 'object'
          ? JSON.stringify(lightTranscriptLine(line))
          : null,
      fn,
    );
  }

  /** The same for logs of another type, with all their lines unchanged. */
  withLog<T>(
    db: DrizzleDb,
    logIds: readonly number[],
    fn: (file: LineFile) => Promise<T>,
  ): Promise<T> {
    return this.withLines(db, logIds, JSON.stringify, fn);
  }

  /** Runs one operation of the extraction thread. */
  run<K extends ExtractionOp>(
    op: K,
    file: LineFile,
    inputs: ExtractionInputs<K>,
  ): Promise<ExtractionResult<K>> {
    return this.progress.track((onProgress, signal) =>
      this.thread.run(op, file, inputs, onProgress, signal),
    );
  }

  private async withLines<T>(
    db: DrizzleDb,
    logIds: readonly number[],
    serialize: (line: object) => string | null,
    fn: (file: LineFile) => Promise<T>,
  ): Promise<T> {
    const body = await this.reader.spool(db, logIds, {
      serialize: (line) => {
        this.progress.advance();
        return serialize(line);
      },
    });
    try {
      return await fn(body.file);
    } finally {
      await body.dispose();
    }
  }
}
