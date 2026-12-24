import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { setImmediate as nextTurn } from 'timers/promises';
import { compressBlockText } from './join-gzip';
import { FileLineSource, type LineFile } from './line-source';
import type { DrizzleTx } from './log-body-reader';
import { splitBlocks } from './split-blocks';

export interface WriteBodyOptions {
  /**
   * The spooled lines start at the first line of this stored block; the blocks before it stay.
   * For an append: the last stored block (`body_block_count - 1`), and its lines followed by the
   * new ones. Default: the spooled lines are the whole body.
   */
  fromBlock?: number;
  /**
   * Keeps `body_rev`: the body only moves from the old column and is not a new version. By
   * default every write takes a new revision, also when no block changed.
   */
  keepRevision?: boolean;
  /** Called after each block, written or not. An error thrown here ends the write. */
  onBlock?: () => void;
}

export interface WriteBodyResult {
  /** Blocks of the whole body after the write. */
  blocks: number;
  /** Blocks whose content was written. */
  written: number;
}

/** Primary key of a stored block. */
export interface BlockKey {
  logId: number;
  blockNo: number;
}

/** Stores bodies in `log_blocks`. */
@Injectable()
export class LogBodyWriter {
  /**
   * Splits a file of canonical lines (`canonicalJson`) into blocks and stores those whose
   * checksum differs from the stored one, then removes the blocks after the last one, sets
   * `body_block_count` and clears the old columns. `body_sha256` and the other columns of the
   * upload are the caller's. Runs in the caller's transaction and locks the `logs` row, so take
   * the tree lock before it.
   */
  async write(
    tx: DrizzleTx,
    logId: number,
    spooledBody: LineFile,
    options: WriteBodyOptions = {},
  ): Promise<WriteBodyResult> {
    const fromBlock = options.fromBlock ?? 0;
    const [log] = (
      await tx.execute(sql`
        SELECT body_block_count AS "blockCount" FROM logs WHERE id = ${logId} FOR UPDATE
      `)
    ).rows as { blockCount: number | null }[];
    if (log === undefined) throw new Error(`Log ${logId} does not exist`);

    const stored = new Map(
      (
        (
          await tx.execute(sql`
            SELECT block_no AS "blockNo", first_line AS "firstLine", checksum
            FROM log_blocks WHERE log_id = ${logId} AND block_no >= ${fromBlock}
          `)
        ).rows as { blockNo: number; firstLine: number; checksum: string }[]
      ).map((row) => [row.blockNo, row]),
    );
    const firstLine = fromBlock === 0 ? 0 : stored.get(fromBlock)?.firstLine;
    if (firstLine === undefined) {
      throw new Error(`Log ${logId} has no block ${fromBlock} to write from`);
    }

    let blocks = fromBlock;
    let written = 0;
    const lines = new FileLineSource(spooledBody);
    try {
      for (const block of splitBlocks(lines.texts())) {
        const blockNo = fromBlock + block.index;
        const first = firstLine + block.firstLine;
        const old = stored.get(blockNo);
        blocks = blockNo + 1;
        if (old?.checksum !== block.checksum) {
          await tx.execute(sql`
            INSERT INTO log_blocks
              (log_id, block_no, first_line, line_count, bytes, checksum, body)
            VALUES (${logId}, ${blockNo}, ${first}, ${block.lineCount}, ${block.bytes},
              ${block.checksum}, ${block.json}::jsonb)
            ON CONFLICT (log_id, block_no) DO UPDATE SET
              first_line = excluded.first_line, line_count = excluded.line_count,
              bytes = excluded.bytes, checksum = excluded.checksum, body = excluded.body,
              gz = NULL, gz_crc32 = NULL, gz_text_bytes = NULL
          `);
          written += 1;
        } else if (old.firstLine !== first) {
          // Same lines, but the blocks before it have another number of lines now.
          await tx.execute(sql`
            UPDATE log_blocks SET first_line = ${first}
            WHERE log_id = ${logId} AND block_no = ${blockNo}
          `);
        } else {
          // Nothing to wait for: other work of the process gets its turn between the blocks.
          await nextTurn();
        }
        options.onBlock?.();
      }
    } finally {
      lines.close();
    }

    await tx.execute(sql`
      DELETE FROM log_blocks WHERE log_id = ${logId} AND block_no >= ${blocks}
    `);
    const revision =
      options.keepRevision === true
        ? sql`body_rev`
        : sql`nextval('logs_body_rev_seq')`;
    await tx.execute(sql`
      UPDATE logs
      SET body = NULL, body_gz = NULL, body_gz_rev = NULL,
        body_block_count = ${blocks}, body_rev = ${revision}
      WHERE id = ${logId}
    `);
    return { blocks, written };
  }

  /**
   * Locks a block without its gzip part, of the newest log first, and returns its key, or `null`
   * when there is none. Blocks locked by others and those in `skip` are passed over.
   */
  async claimUncompressed(
    tx: DrizzleTx,
    skip: readonly BlockKey[],
  ): Promise<BlockKey | null> {
    const skipLogs = `{${skip.map((key) => key.logId).join(',')}}`;
    const skipBlocks = `{${skip.map((key) => key.blockNo).join(',')}}`;
    const [key] = (
      await tx.execute(sql`
        SELECT b.log_id AS "logId", b.block_no AS "blockNo" FROM log_blocks b
        WHERE b.gz IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM unnest(${skipLogs}::int[], ${skipBlocks}::int[]) AS k(log_id, block_no)
            WHERE k.log_id = b.log_id AND k.block_no = b.block_no
          )
        ORDER BY b.log_id DESC, b.block_no DESC
        LIMIT 1
        FOR UPDATE OF b SKIP LOCKED
      `)
    ).rows as unknown as BlockKey[];
    return key ?? null;
  }

  /** Stores the gzip part of a block that this transaction has locked. */
  async compress(tx: DrizzleTx, { logId, blockNo }: BlockKey): Promise<void> {
    const [block] = (
      await tx.execute(sql`
        SELECT body::text AS text FROM log_blocks
        WHERE log_id = ${logId} AND block_no = ${blockNo}
      `)
    ).rows as { text: string }[];
    if (block === undefined) {
      throw new Error(`Log ${logId} has no block ${blockNo}`);
    }
    const part = await compressBlockText(block.text);
    await tx.execute(sql`
      UPDATE log_blocks
      SET gz = ${part.gz}, gz_crc32 = ${part.gzCrc32}, gz_text_bytes = ${part.gzTextBytes}
      WHERE log_id = ${logId} AND block_no = ${blockNo}
    `);
  }
}
