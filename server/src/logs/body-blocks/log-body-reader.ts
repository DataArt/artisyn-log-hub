import { Injectable } from '@nestjs/common';
import { is, sql } from 'drizzle-orm';
import { PgTransaction } from 'drizzle-orm/pg-core';
import type { DrizzleDb } from '../../database/database.module';
import { IngestTempFiles, type TempScope } from './ingest-temp-files.service';
import { FileLineSource, lineKind, type LineFile } from './line-source';
import { logLineCountText } from './log-body.sql';
import { ArrayFill } from './split-blocks';

/** The Drizzle handle of an open transaction. */
export type DrizzleTx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** One block of a stored body. */
export interface StoredBlock {
  /** For a body that has not moved yet: the number of its piece, not of a stored block. */
  blockNo: number;
  /** 0-based index in the whole body of the block's first line. */
  firstLine: number;
  lineCount: number;
  /** JSON array of the lines, exactly the slice of the whole array's `jsonb` text. */
  text: string;
}

/** The lines of a stored body in a temporary file. `dispose` closes and removes it. */
export class SpooledBody<T extends object = object> extends FileLineSource<T> {
  constructor(
    file: LineFile,
    private readonly scope: TempScope,
  ) {
    super(file);
  }

  async dispose(): Promise<void> {
    this.close();
    await this.scope.dispose();
  }
}

export interface SpoolOptions {
  /**
   * JSON text of a line as it goes to the file, or `null` to leave the line out; default
   * `JSON.stringify`. `canonicalJson` makes a file for `LogBodyWriter`; an extractor can leave out
   * fields that it does not read.
   */
  serialize?: (line: object) => string | null;
}

/** Where to start reading a body; default: at its first block. */
export interface BlockRange {
  fromBlock?: number;
  /** Start with the block that holds this line. No block is read when the body has no such line. */
  fromLine?: number;
}

/** A stored log whose body has lines. */
export interface StoredLog {
  logId: number;
  /** `sessions.id`. */
  sessionRowId: number;
  /** `sessions.session_id`. */
  sessionId: string;
  logType: string;
  userId: number;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Makes the names of two cursors of one transaction differ. */
let cursorSeq = 0;

/**
 * Reads stored bodies block by block, whether they are in `log_blocks` or still in the old column
 * `logs.body`. A body that is not a JSON array has no lines and gives no blocks.
 */
@Injectable()
export class LogBodyReader {
  constructor(private readonly tempFiles: IngestTempFiles) {}

  /**
   * The blocks of a body in order, one in memory at a time. An old body comes through a cursor in
   * pieces of about 4 MB: its text as one value can take the database down.
   *
   * On an open transaction the reads run in it; unless that is `REPEATABLE READ`, the caller must
   * hold a lock that keeps the body from changing. On the plain handle the reader opens a
   * read-only `REPEATABLE READ` transaction of its own, so the blocks are always of one version;
   * it takes a connection until the iteration ends.
   */
  async *blocks(
    db: DrizzleDb | DrizzleTx,
    logId: number,
    range: BlockRange = {},
  ): AsyncGenerator<StoredBlock> {
    if (is(db, PgTransaction)) {
      yield* this.read(db as DrizzleTx, logId, range);
      return;
    }

    // The transaction stays open in a callback of its own while the consumer iterates.
    const opened = deferred<DrizzleTx>();
    const finished = deferred<void>();
    const transaction = db.transaction(
      async (tx) => {
        opened.resolve(tx);
        await finished.promise;
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    transaction.catch(opened.reject);
    const tx = await opened.promise;
    let failure: { error: unknown } | null = null;
    try {
      yield* this.read(tx, logId, range);
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      if (failure === null) {
        finished.resolve();
        await transaction;
      } else {
        finished.reject(failure.error);
        await transaction.catch(() => undefined);
      }
    }
  }

  /**
   * Number of lines of a stored body, or `null` when it is not a JSON array. Reads no block, only
   * its line numbers. The caller holds a lock that keeps the body from changing.
   */
  async lineCount(
    db: DrizzleDb | DrizzleTx,
    logId: number,
  ): Promise<number | null> {
    const [row] = (
      await db.execute(sql`
        SELECT ${sql.raw(logLineCountText('l'))} AS "lineCount"
        FROM logs l WHERE l.id = ${logId}
      `)
    ).rows as { lineCount: number | null }[];
    return row?.lineCount ?? null;
  }

  /**
   * The logs of these types of the given sessions (`sessions.id`), oldest first. A log whose body
   * is not a JSON array is left out.
   */
  async logsOf(
    db: DrizzleDb | DrizzleTx,
    sessionRowIds: readonly number[],
    logTypes: readonly string[],
  ): Promise<StoredLog[]> {
    if (sessionRowIds.length === 0) return [];
    const { rows } = await db.execute(sql`
      SELECT l.id AS "logId", l.session_id AS "sessionRowId", s.session_id AS "sessionId",
        l.log_type AS "logType", l.user_id AS "userId"
      FROM logs l
      JOIN sessions s ON s.id = l.session_id
      WHERE l.session_id = ANY(${`{${sessionRowIds.join(',')}}`}::int[])
        AND l.log_type = ANY(${`{${logTypes.join(',')}}`}::text[])
        AND (l.body IS NULL
          OR (l.body_block_count IS NULL AND jsonb_typeof(l.body) = 'array'))
      ORDER BY l.id
    `);
    return rows as unknown as StoredLog[];
  }

  /**
   * Copies a body to a temporary file, so that it can be walked several times. Several logs go to
   * one file, one after the other.
   */
  async spool<T extends object = object>(
    db: DrizzleDb | DrizzleTx,
    logIds: number | readonly number[],
    options: SpoolOptions = {},
  ): Promise<SpooledBody<T>> {
    const serialize = options.serialize ?? JSON.stringify;
    const scope = this.tempFiles.scope();
    try {
      const writer = await scope.newSpool();
      for (const logId of typeof logIds === 'number' ? [logIds] : logIds) {
        for await (const block of this.blocks(db, logId)) {
          for (const line of JSON.parse(block.text) as object[]) {
            const json = serialize(line);
            if (json !== null) await writer.push(json, lineKind(line));
          }
        }
      }
      return new SpooledBody<T>(await writer.finish(), scope);
    } catch (err) {
      await scope.dispose();
      throw err;
    }
  }

  /**
   * The lines from index `fromLine` up to, not including, `toLine`, as pieces that hold no other
   * lines. The database cuts the first and the last block, so a few lines at the end of a body
   * cost a few lines of traffic. `blockNo` counts the pieces of this call. The transaction is
   * `REPEATABLE READ`, or the caller holds a lock that keeps the body from changing.
   */
  async *lines(
    tx: DrizzleTx,
    logId: number,
    fromLine: number,
    toLine: number,
  ): AsyncGenerator<StoredBlock> {
    if (toLine <= fromLine) return;
    const log = await this.place(tx, logId);
    if (log === undefined) return;
    if (log.blockCount === null) {
      if (log.oldType !== 'array') return;
      const counts = await this.oldPieces(tx, logId, fromLine, toLine);
      yield* this.fetchOld(tx, logId, counts, 0, fromLine);
      return;
    }
    const blocks = (
      await tx.execute(sql`
        SELECT block_no AS "blockNo", first_line AS "firstLine", line_count AS "lineCount"
        FROM log_blocks
        WHERE log_id = ${logId} AND first_line < ${toLine}
          AND first_line + line_count > ${fromLine}
        ORDER BY block_no
      `)
    ).rows as unknown as Omit<StoredBlock, 'text'>[];
    for (const [index, block] of blocks.entries()) {
      const skip = Math.max(0, fromLine - block.firstLine);
      const end = Math.min(block.lineCount, toLine - block.firstLine);
      const text =
        skip === 0 && end === block.lineCount
          ? sql`b.body::text`
          : sql`(
              SELECT jsonb_agg(e.line ORDER BY e.no)::text
              FROM jsonb_array_elements(b.body) WITH ORDINALITY AS e(line, no)
              WHERE e.no > ${skip} AND e.no <= ${end}
            )`;
      const [row] = (
        await tx.execute(sql`
          SELECT ${text} AS text FROM log_blocks b
          WHERE b.log_id = ${logId} AND b.block_no = ${block.blockNo}
        `)
      ).rows as { text: string }[];
      if (row === undefined) {
        throw new Error(`Block ${block.blockNo} of log ${logId} is missing`);
      }
      yield {
        blockNo: index,
        firstLine: block.firstLine + skip,
        lineCount: end - skip,
        text: row.text,
      };
    }
  }

  /** Where a body is: its number of stored blocks, or the JSON type of a body not moved yet. */
  private async place(
    tx: DrizzleTx,
    logId: number,
  ): Promise<
    { blockCount: number | null; oldType: string | null } | undefined
  > {
    const { rows } = await tx.execute(sql`
      SELECT body_block_count AS "blockCount",
        CASE WHEN body_block_count IS NULL THEN jsonb_typeof(body) END AS "oldType"
      FROM logs WHERE id = ${logId}
    `);
    return (rows as { blockCount: number | null; oldType: string | null }[])[0];
  }

  private async *read(
    tx: DrizzleTx,
    logId: number,
    range: BlockRange,
  ): AsyncGenerator<StoredBlock> {
    const log = await this.place(tx, logId);
    if (log === undefined) return;
    if (log.blockCount === null) {
      if (log.oldType === 'array') yield* this.readOld(tx, logId, range);
      return;
    }
    let fromBlock = range.fromBlock ?? 0;
    if (range.fromLine !== undefined) {
      const [start] = (
        await tx.execute(sql`
          SELECT block_no AS "blockNo" FROM log_blocks
          WHERE log_id = ${logId} AND first_line + line_count > ${range.fromLine}
          ORDER BY block_no LIMIT 1
        `)
      ).rows as { blockNo: number }[];
      if (start === undefined) return;
      fromBlock = Math.max(fromBlock, start.blockNo);
    }
    for (let blockNo = fromBlock; blockNo < log.blockCount; blockNo++) {
      const [block] = (
        await tx.execute(sql`
          SELECT block_no AS "blockNo", first_line AS "firstLine",
            line_count AS "lineCount", body::text AS text
          FROM log_body_blocks
          WHERE log_id = ${logId} AND block_no = ${blockNo}
        `)
      ).rows as unknown as StoredBlock[];
      if (block === undefined) {
        // Never pass a body with a gap for a complete one.
        throw new Error(
          `Block ${blockNo} of ${log.blockCount} of log ${logId} is missing`,
        );
      }
      yield block;
    }
  }

  private async *readOld(
    tx: DrizzleTx,
    logId: number,
    range: BlockRange,
  ): AsyncGenerator<StoredBlock> {
    const counts = await this.oldPieces(tx, logId);
    const { fromLine = 0 } = range;
    let fromBlock = 0;
    let firstLine = 0;
    while (
      fromBlock < counts.length &&
      (fromBlock < (range.fromBlock ?? 0) ||
        firstLine + counts[fromBlock] <= fromLine)
    ) {
      firstLine += counts[fromBlock];
      fromBlock += 1;
    }
    yield* this.fetchOld(tx, logId, counts, fromBlock, firstLine);
  }

  /**
   * Splits lines of an old body into pieces of about 4 MB and returns the number of lines of
   * each. The lengths of the lines are read first, so every fetch takes exactly the lines of one
   * piece, however uneven they are.
   */
  private async oldPieces(
    tx: DrizzleTx,
    logId: number,
    fromLine = 0,
    toLine = Number.MAX_SAFE_INTEGER,
  ): Promise<number[]> {
    const [row] = (
      await tx.execute(sql`
        SELECT array_agg(length(e.line::text) ORDER BY e.no) AS lengths
        FROM logs l
        CROSS JOIN LATERAL jsonb_array_elements(l.body) WITH ORDINALITY AS e(line, no)
        WHERE l.id = ${logId} AND e.no > ${fromLine} AND e.no <= ${toLine}
      `)
    ).rows as { lengths: number[] | null }[];
    const counts: number[] = [];
    // `jsonb` text puts ", " between the items of an array.
    const fill = new ArrayFill(2);
    for (const length of row?.lengths ?? []) {
      const startsPiece = fill.add(length);
      if (startsPiece || counts.length === 0) counts.push(0);
      counts[counts.length - 1] += 1;
    }
    return counts;
  }

  /** Reads the pieces from `fromBlock` on through a cursor; `fromLine` is the first line of it. */
  private async *fetchOld(
    tx: DrizzleTx,
    logId: number,
    counts: readonly number[],
    fromBlock: number,
    fromLine: number,
  ): AsyncGenerator<StoredBlock> {
    if (fromBlock >= counts.length) return;
    let firstLine = fromLine;

    // DECLARE takes no parameters; both values are integers made here or checked.
    if (!Number.isSafeInteger(logId)) throw new Error('Invalid log id');
    const cursor = sql.raw(`log_body_${++cursorSeq}`);
    await tx.execute(sql`
      DECLARE ${cursor} NO SCROLL CURSOR FOR
      SELECT e.line::text AS line
      FROM logs l CROSS JOIN LATERAL jsonb_array_elements(l.body) AS e(line)
      WHERE l.id = ${sql.raw(String(logId))}
    `);
    try {
      if (firstLine > 0) {
        await tx.execute(
          sql`MOVE FORWARD ${sql.raw(String(firstLine))} FROM ${cursor}`,
        );
      }
      for (let blockNo = fromBlock; blockNo < counts.length; blockNo++) {
        const lineCount = counts[blockNo];
        const lines = (
          await tx.execute(
            sql`FETCH FORWARD ${sql.raw(String(lineCount))} FROM ${cursor}`,
          )
        ).rows as { line: string }[];
        if (lines.length !== lineCount) {
          throw new Error(`Log ${logId} changed while it was read`);
        }
        yield {
          blockNo,
          firstLine,
          lineCount,
          text: `[${lines.map((row) => row.line).join(', ')}]`,
        };
        firstLine += lineCount;
      }
    } finally {
      // The caller's transaction can go on for long. After an error it only waits for its
      // rollback, which closes the cursor too.
      await tx.execute(sql`CLOSE ${cursor}`).catch(() => undefined);
    }
  }
}
