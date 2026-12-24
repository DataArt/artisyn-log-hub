import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import { compressBlockText, type GzipPart, joinedGzipBytes } from './join-gzip';
import { type DrizzleTx, LogBodyReader } from './log-body-reader';

/** Changes the JSON text of an array of lines, line by line. */
export type LinesProjection = (arrayText: string) => string;

/** A stored body at the moment an answer starts to read it. */
export interface StoredBodyHead {
  logId: number;
  /** `body_rev`, or `u` and `updated_at` in microseconds for a row that has none. */
  rev: string;
  /** False for an old body that is a JSON value other than an array; it has no lines. */
  isArray: boolean;
  /** Number of stored blocks; `null` when the body has not moved to blocks yet. */
  blockCount: number | null;
}

/** One stored block as the manifest of the logs lists it. */
export interface BlockInfo {
  checksum: string;
  lineCount: number;
  bytes: number;
}

/** The blocks of a moved body and the revision they belong to. */
export interface BlockList {
  bodyRev: string | null;
  blocks: BlockInfo[];
}

interface GzipColumns {
  gz: Buffer | null;
  gzCrc32: string | null;
  gzTextBytes: number | null;
  /** The JSON array of the lines; null when the gzip part is there and is used. */
  text: string | null;
}

/** The gzip part of a block: the stored one, or its text compressed now. */
async function gzipPartOf(
  row: GzipColumns,
  project?: LinesProjection,
): Promise<GzipPart> {
  if (row.text !== null) {
    return compressBlockText(project ? project(row.text) : row.text);
  }
  if (row.gz === null || row.gzCrc32 === null || row.gzTextBytes === null) {
    throw new Error('A stored block has neither text nor a gzip part');
  }
  return {
    gz: row.gz,
    // `bigint` comes as text from the driver.
    gzCrc32: Number(row.gzCrc32),
    gzTextBytes: row.gzTextBytes,
  };
}

/**
 * Stored bodies as the read routes send them: JSON text or parts of one gzip stream, one block in
 * memory at a time. The text of the pieces joined is the `jsonb` text of the whole array.
 *
 * Methods with a `tx` parameter run in a transaction of {@link snapshot}.
 */
@Injectable()
export class LogBodyText {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly reader: LogBodyReader,
  ) {}

  /**
   * Runs `fn` in a read-only transaction that sees one state of the database, so an answer never
   * mixes two versions of a body. It takes a connection until `fn` settles: `fn` must fail when
   * its client is gone or stops reading.
   */
  snapshot<T>(fn: (tx: DrizzleTx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn, {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  /** `null` when the log is gone or has no body. */
  async head(tx: DrizzleTx, logId: number): Promise<StoredBodyHead | null> {
    const [row] = (
      await tx.execute(sql`
        SELECT COALESCE(body_rev::text,
            'u' || ((extract(epoch from updated_at) * 1e6)::bigint)::text) AS rev,
          (body IS NULL OR jsonb_typeof(body) = 'array') AS "isArray",
          body_block_count AS "blockCount"
        FROM logs
        WHERE id = ${logId} AND (body IS NOT NULL OR body_block_count IS NOT NULL)
      `)
    ).rows as unknown as Omit<StoredBodyHead, 'logId'>[];
    return row === undefined ? null : { logId, ...row };
  }

  /** The whole text of a body that is not an array. */
  async valueText(tx: DrizzleTx, logId: number): Promise<string> {
    const [row] = (
      await tx.execute(
        sql`SELECT body::text AS text FROM logs WHERE id = ${logId}`,
      )
    ).rows as { text: string | null }[];
    return row?.text ?? 'null';
  }

  /** The text of an array body in pieces, without its outer brackets. */
  async *innerText(
    tx: DrizzleTx,
    logId: number,
    project?: LinesProjection,
  ): AsyncGenerator<string> {
    yield* this.joined(this.reader.blocks(tx, logId), project);
  }

  /** The same for the lines from index `fromLine` up to, not including, `toLine`. */
  async *innerTextOfLines(
    tx: DrizzleTx,
    logId: number,
    fromLine: number,
    toLine: number,
    project?: LinesProjection,
  ): AsyncGenerator<string> {
    yield* this.joined(this.reader.lines(tx, logId, fromLine, toLine), project);
  }

  private async *joined(
    blocks: AsyncIterable<{ text: string }>,
    project?: LinesProjection,
  ): AsyncGenerator<string> {
    let separator = '';
    for await (const { text } of blocks) {
      yield separator + (project ? project(text) : text).slice(1, -1);
      separator = ', ';
    }
  }

  /**
   * Size of the gzip stream of an array body, or `null` when a block still has to be compressed.
   * Reads no part.
   */
  async readyGzipBytes(tx: DrizzleTx, logId: number): Promise<number | null> {
    const [row] = (
      await tx.execute(sql`
        SELECT count(*)::int AS parts, count(b.gz)::int AS ready,
          COALESCE(sum(octet_length(b.gz)), 0)::text AS "gzBytes"
        FROM log_blocks b WHERE b.log_id = ${logId}
      `)
    ).rows as { parts: number; ready: number; gzBytes: string }[];
    if (row === undefined || row.parts === 0 || row.ready < row.parts) {
      return null;
    }
    return joinedGzipBytes(row.parts, Number(row.gzBytes));
  }

  /**
   * The parts of an array body for `joinGzip`. A block without a stored part, every block of a
   * body that has not moved yet and every block with a projection are compressed here.
   */
  async *gzipParts(
    tx: DrizzleTx,
    { logId, blockCount }: StoredBodyHead,
    project?: LinesProjection,
  ): AsyncGenerator<GzipPart> {
    if (project !== undefined || blockCount === null) {
      for await (const { text } of this.reader.blocks(tx, logId)) {
        yield await compressBlockText(project ? project(text) : text);
      }
      return;
    }
    for (let blockNo = 0; blockNo < blockCount; blockNo++) {
      const [row] = (
        await tx.execute(sql`
          SELECT gz, gz_crc32 AS "gzCrc32", gz_text_bytes AS "gzTextBytes",
            CASE WHEN gz IS NULL THEN body::text END AS text
          FROM log_blocks WHERE log_id = ${logId} AND block_no = ${blockNo}
        `)
      ).rows as unknown as GzipColumns[];
      if (row === undefined) {
        throw new Error(`Block ${blockNo} of log ${logId} is missing`);
      }
      yield await gzipPartOf(row);
    }
  }

  /** The blocks of those of the given logs that have moved to blocks. Reads no body. */
  async blockLists(logIds: readonly number[]): Promise<Map<number, BlockList>> {
    const lists = new Map<number, BlockList>();
    if (logIds.length === 0) return lists;
    // One statement, so the revision and the blocks are of the same version.
    const { rows } = await this.db.execute(sql`
      SELECT l.id AS "logId", l.body_rev::text AS "bodyRev", b.checksum,
        b.line_count AS "lineCount", b.bytes
      FROM logs l LEFT JOIN log_blocks b ON b.log_id = l.id
      WHERE l.id = ANY(${`{${logIds.join(',')}}`}::int[])
        AND l.body IS NULL AND l.body_block_count IS NOT NULL
      ORDER BY l.id, b.block_no
    `);
    for (const row of rows as unknown as ({
      logId: number;
      bodyRev: string | null;
    } & (BlockInfo | Record<keyof BlockInfo, null>))[]) {
      let list = lists.get(row.logId);
      if (list === undefined) {
        list = { bodyRev: row.bodyRev, blocks: [] };
        lists.set(row.logId, list);
      }
      if (row.checksum !== null) {
        const { checksum, lineCount, bytes } = row;
        list.blocks.push({ checksum, lineCount, bytes });
      }
    }
    return lists;
  }

  /** Checksum of one block; `null` when there is no such block or the body has not moved yet. */
  async blockChecksum(logId: number, blockNo: number): Promise<string | null> {
    const { rows } = await this.db.execute(sql`
      SELECT checksum FROM log_blocks WHERE log_id = ${logId} AND block_no = ${blockNo}
    `);
    return (rows as { checksum: string }[])[0]?.checksum ?? null;
  }

  /** One block as JSON text with its current checksum. */
  async blockText(
    logId: number,
    blockNo: number,
    project?: LinesProjection,
  ): Promise<{ checksum: string; text: string } | null> {
    const { rows } = await this.db.execute(sql`
      SELECT checksum, body::text AS text FROM log_blocks
      WHERE log_id = ${logId} AND block_no = ${blockNo}
    `);
    const [row] = rows as { checksum: string; text: string }[];
    if (row === undefined) return null;
    return project ? { ...row, text: project(row.text) } : row;
  }

  /** One block as the only part of a gzip stream, with its current checksum. */
  async blockGzip(
    logId: number,
    blockNo: number,
    project?: LinesProjection,
  ): Promise<{ checksum: string; part: GzipPart } | null> {
    const usePart = project === undefined ? sql`gz IS NOT NULL` : sql`false`;
    const { rows } = await this.db.execute(sql`
      SELECT checksum, CASE WHEN ${usePart} THEN gz END AS gz,
        gz_crc32 AS "gzCrc32", gz_text_bytes AS "gzTextBytes",
        CASE WHEN ${usePart} THEN NULL ELSE body::text END AS text
      FROM log_blocks WHERE log_id = ${logId} AND block_no = ${blockNo}
    `);
    const [row] = rows as unknown as (GzipColumns & { checksum: string })[];
    if (row === undefined) return null;
    return { checksum: row.checksum, part: await gzipPartOf(row, project) };
  }
}
