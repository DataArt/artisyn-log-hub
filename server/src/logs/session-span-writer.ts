import { and, eq, sql } from 'drizzle-orm';
import { logs, sessionStats } from '../database/schema/index';
import type { ArtisynTimeSpan } from './artisyn-extractor';
import type { DrizzleTx } from './body-blocks/log-body-reader';
import { sessionPriceDateSql } from './cost.sql';
import { INGEST_VERSION } from './ingest-version';
import { recomputeSessionCosts } from './session-cost/session-cost-writer';
import { combineSessionSpan } from './session-time-span';
import { topAncestorIdsSql } from './session-tree.sql';
import type { TranscriptExtraction } from './transcript-extraction';

/**
 * Writes `logs.start_time` / `end_time` of the session's `artisyn` row from both logs of the
 * session, by the rule of `docs/knowledgebase/algorithms/session-time-span.md`. It does nothing
 * without an `artisyn` row.
 *
 * `freshSpan` is the span of the stored `artisyn` body when the caller has just read it. Without it
 * the saved values are used. A value that is not saved (`NULL`) is read from the stored log of this
 * session and then saved. When the `artisyn` log gives no span, the stored pair stays.
 *
 * A session whose price date no longer matches its start is priced again. `logs.updated_at` does not
 * move, because no log data changed.
 *
 * The caller holds the tree's ingest lock.
 */
export async function refreshSessionSpan(
  tx: DrizzleTx,
  extraction: TranscriptExtraction,
  sessionRowId: number,
  freshSpan?: ArtisynTimeSpan,
): Promise<void> {
  const [stored] = await tx
    .select({
      logId: logs.id,
      startTime: logs.startTime,
      endTime: logs.endTime,
      activityEndTime: logs.activityEndTime,
      lastAnswerAt: sessionStats.lastAnswerAt,
    })
    .from(logs)
    .leftJoin(sessionStats, eq(sessionStats.sessionId, logs.sessionId))
    .where(and(eq(logs.sessionId, sessionRowId), eq(logs.logType, 'artisyn')));
  if (stored === undefined) return;

  const span =
    freshSpan ??
    savedSpan(stored) ??
    (await readArtisynSpan(tx, extraction, stored.logId));
  const lastAnswer =
    stored.lastAnswerAt?.toISOString() ??
    (await readLastAnswer(tx, extraction, sessionRowId));

  const { startTime, endTime } = combineSessionSpan(span, lastAnswer);
  if (startTime === null && endTime === null) return;

  const next = {
    startTime: dateOrNull(startTime),
    endTime: dateOrNull(endTime),
    activityEndTime: dateOrNull(span.activityEndTime),
  };
  if (
    !sameTime(next.startTime, stored.startTime) ||
    !sameTime(next.endTime, stored.endTime) ||
    !sameTime(next.activityEndTime, stored.activityEndTime)
  ) {
    await tx.update(logs).set(next).where(eq(logs.id, stored.logId));
  }
  await repriceIfDateMoved(tx, sessionRowId);
}

/**
 * Clears a saved last answer that may be older than the stored transcript, so that the next
 * {@link refreshSessionSpan} reads it again. A server from before the column (a downgrade) replaces
 * the transcript and its `ingest_version` but leaves the column as it was.
 */
export async function forgetOutdatedLastAnswer(
  tx: DrizzleTx,
  sessionRowId: number,
): Promise<void> {
  await tx.execute(sql`
    UPDATE session_stats SET last_answer_at = NULL
     WHERE session_id = ${sessionRowId}
       AND last_answer_at IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM logs l
          WHERE l.session_id = ${sessionRowId} AND l.log_type = 'claude'
            AND COALESCE(l.ingest_version, 0) < ${INGEST_VERSION}
       )
  `);
}

/**
 * The span as the last refresh saved it, `null` when it has to be read from the log. With an
 * activity end the saved start was never clamped: it is the time of an activity line itself.
 */
function savedSpan(stored: {
  startTime: Date | null;
  activityEndTime: Date | null;
}): ArtisynTimeSpan | null {
  if (stored.activityEndTime === null) return null;
  return {
    startTime: stored.startTime?.toISOString() ?? null,
    activityEndTime: stored.activityEndTime.toISOString(),
    // Not used when there is an activity end.
    lifecycleEndTime: null,
  };
}

async function readArtisynSpan(
  tx: DrizzleTx,
  extraction: TranscriptExtraction,
  logId: number,
): Promise<ArtisynTimeSpan> {
  const { timeSpan } = await extraction.withLog(tx, [logId], (file) =>
    extraction.run('artisyn-recompute', file, null),
  );
  return timeSpan;
}

/** The last answer from the stored `claude` transcript, saved for the next refresh. */
async function readLastAnswer(
  tx: DrizzleTx,
  extraction: TranscriptExtraction,
  sessionRowId: number,
): Promise<string | null> {
  const [transcript] = await extraction.transcriptsOf(tx, [sessionRowId]);
  if (transcript === undefined || transcript.isSubagentLog) return null;
  const lastAnswer = await extraction.withTranscript(
    tx,
    transcript.logIds,
    (file) => extraction.run('last-answer', file, null),
  );
  if (lastAnswer !== null) {
    await tx
      .update(sessionStats)
      .set({ lastAnswerAt: new Date(lastAnswer) })
      .where(eq(sessionStats.sessionId, sessionRowId));
  }
  return lastAnswer;
}

async function repriceIfDateMoved(
  tx: DrizzleTx,
  sessionRowId: number,
): Promise<void> {
  const { rows } = await tx.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(sql`ARRAY[${sessionRowId}]::int[]`)}
    SELECT 1
      FROM session_costs sc
      JOIN top_ancestors ta ON ta.id = sc.session_id
     WHERE sc.session_id = ${sessionRowId}
       AND sc.price_date IS DISTINCT FROM ${sessionPriceDateSql(sql`ta.top_id`)}
  `);
  if (rows.length > 0) await recomputeSessionCosts(tx, [sessionRowId]);
}

function dateOrNull(iso: string | null): Date | null {
  return iso === null ? null : new Date(iso);
}

function sameTime(a: Date | null, b: Date | null): boolean {
  return a?.getTime() === b?.getTime();
}
