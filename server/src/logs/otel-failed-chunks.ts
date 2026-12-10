import type { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { NO_LOG_MARKER } from '../common/sql-logger';
import type { DrizzleDb } from '../database/database.module';
import type { OtelFailedChunkReason } from '../database/schema/index';

/**
 * Durable records of failed OTEL chunk uploads (`otel_failed_chunks`, migration 0110, FR-4 of
 * 2026-12-10-otel-loss-waf-heal). Every `claude-otel` `upload_queue` row that becomes `failed` on
 * the server — the ingest catch (except `upload-full`), a content-hash mismatch, a quarantine —
 * leaves one record keyed by its queue row id, which outlives the queue row so the session OTEL
 * coverage can count the chunks lost on the server.
 *
 * No record is written for a tombstoned session (a `sessions.deleted = true` row or a
 * `deleted_session_log` row for its id): `claude-otel` rows carry the root session id, so the
 * direct check is enough, and records of a session tombstoned later are purged with its child
 * data. Writing a record must never fail or block the queue update: every caller wraps it.
 */

/** The only log type that gets a record. */
export const OTEL_LOG_TYPE = 'claude-otel';

/** `detail` keeps at most this many characters of the queue row's error message. */
export const OTEL_FAILED_CHUNK_DETAIL_MAX = 500;

/** Records older than this with no `sessions` row are swept (orphans of sessions never stored). */
export const OTEL_FAILED_CHUNK_ORPHAN_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Minimum gap between orphan sweeps per process. */
export const OTEL_FAILED_CHUNK_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * SQL predicate over a session id string expression: the session is not tombstoned.
 * Shared by the single-row writer and the quarantine CTE.
 */
export function notTombstonedSql(sessionIdExpr: SQL): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM sessions s WHERE s.session_id = ${sessionIdExpr} AND s.deleted = true)
    AND NOT EXISTS (SELECT 1 FROM deleted_session_log d WHERE d.session_id = ${sessionIdExpr})`;
}

/** The fields of a queue row the record needs. */
export interface FailedOtelChunkRow {
  id: number;
  user_id: number;
  session_id: string;
  log_type: string;
}

/**
 * Inserts the record of one failed queue row (`ON CONFLICT DO NOTHING`), only for a
 * `claude-otel` row of a session that is not tombstoned. Never throws: a failure is logged as a
 * warning, since the queue row's own update has already been written.
 */
export async function recordFailedOtelChunk(
  db: DrizzleDb,
  row: FailedOtelChunkRow,
  reason: OtelFailedChunkReason,
  detail: string | null,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  if (row.log_type !== OTEL_LOG_TYPE) return;
  try {
    const sessionId = sql`${row.session_id}::varchar`;
    await db.execute(
      sql`${sql.raw(NO_LOG_MARKER)}
          INSERT INTO otel_failed_chunks (queue_row_id, user_id, session_id, reason, detail)
          SELECT ${row.id}, ${row.user_id}, ${row.session_id}, ${reason},
                 ${detail === null ? null : detail.slice(0, OTEL_FAILED_CHUNK_DETAIL_MAX)}
          WHERE ${notTombstonedSql(sessionId)}
          ON CONFLICT (queue_row_id) DO NOTHING`,
    );
  } catch (err) {
    logger.warn(
      `Failed to record failed OTEL chunk (${reason}) for upload queue id=${row.id} sessionId=${row.session_id}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/**
 * Deletes the record of a queue row that has now completed (an admin reprocess of a failed
 * row). Never throws.
 */
export async function deleteFailedOtelChunkRecord(
  db: DrizzleDb,
  row: FailedOtelChunkRow,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  if (row.log_type !== OTEL_LOG_TYPE) return;
  try {
    await db.execute(
      sql`${sql.raw(NO_LOG_MARKER)}
          DELETE FROM otel_failed_chunks WHERE queue_row_id = ${row.id}`,
    );
  } catch (err) {
    logger.warn(
      `Failed to delete the failed OTEL chunk record of upload queue id=${row.id} sessionId=${row.session_id}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/**
 * Deletes records older than `cutoff` whose session id has no `sessions` row (a session that
 * was never stored, or was hard-purged). Returns the number of deleted records.
 */
export async function sweepOrphanFailedOtelChunks(
  db: DrizzleDb,
  cutoff: Date,
): Promise<number> {
  const res = await db.execute(
    sql`${sql.raw(NO_LOG_MARKER)}
        DELETE FROM otel_failed_chunks f
        WHERE f.failed_at < ${cutoff}
          AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.session_id = f.session_id)`,
  );
  return res.rowCount ?? 0;
}
