import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import type { HookEditRecordIndex } from './artisyn-extractor';
import {
  loadSessionTreeEditRecords,
  resolveSessionRepoRoots,
} from './change-surface/changed-paths.sql';
import type { ExtractOkfAccessOptions } from './okf/okf-access-extractor';
import { loadOkfExtractOptions } from './okf/okf-access-writer';
import { resolveSessionTreeRepoUrls } from './session-file-stats-writer';
import { readTreeEditSha } from './tree-edit-sha';

/**
 * What the extraction of a transcript takes from its session tree, not from the session itself.
 * Every value is found by a walk up from the session.
 */
export interface TreeDerivedInputs {
  editRecords: HookEditRecordIndex;
  repoRoots: string[];
  repoUrls: string[];
  okf: Omit<ExtractOkfAccessOptions, 'isSubagentLog'>;
}

/** {@link TreeDerivedInputs} with the edit revision they belong to (`stats_edit_sha256`). */
export interface TreeDerivedEntry extends TreeDerivedInputs {
  editSha256: string;
}

/** The tree inputs of one session. */
export async function loadSessionDerivedInputs(
  tx: DrizzleDb,
  sessionRowId: number,
): Promise<TreeDerivedInputs> {
  return {
    editRecords: await loadSessionTreeEditRecords(tx, sessionRowId),
    repoRoots: await resolveSessionRepoRoots(tx, sessionRowId),
    repoUrls: await resolveSessionTreeRepoUrls(tx, sessionRowId),
    okf: await loadOkfExtractOptions(tx, sessionRowId),
  };
}

/**
 * The tree inputs of many sessions, loaded once per nearest `artisyn` ancestor-or-self. All of
 * them live on `artisyn` logs or on the top session, so a walk that starts at that ancestor finds
 * what a walk from the session finds: roots, URLs and OKF options may still come from a session
 * above it. A session without such an ancestor is resolved on its own.
 *
 * The caller holds the tree's ingest lock, so the values stay valid for its transaction.
 */
export async function loadTreeDerivedInputs(
  tx: DrizzleDb,
  sessionRowIds: readonly number[],
): Promise<Map<number, TreeDerivedEntry>> {
  const entries = new Map<number, TreeDerivedEntry>();
  if (sessionRowIds.length === 0) return entries;

  const startIds = await nearestArtisynAncestors(tx, sessionRowIds);
  const byStart = new Map<number, TreeDerivedEntry>();
  for (const sessionRowId of sessionRowIds) {
    const startId = startIds.get(sessionRowId) ?? sessionRowId;
    let entry = byStart.get(startId);
    if (entry === undefined) {
      entry = {
        editSha256: await readTreeEditSha(tx, startId),
        ...(await loadSessionDerivedInputs(tx, startId)),
      };
      byStart.set(startId, entry);
    }
    entries.set(sessionRowId, entry);
  }
  return entries;
}

/** Per session, the nearest ancestor-or-self that has an `artisyn` log; absent when none has. */
async function nearestArtisynAncestors(
  tx: DrizzleDb,
  sessionRowIds: readonly number[],
): Promise<Map<number, number>> {
  const result = await tx.execute<{
    start_id: number | string;
    id: number | string;
  }>(sql`
    WITH RECURSIVE ancestors AS (
      SELECT id AS start_id, id, parent_session_id, 0 AS depth
      FROM sessions
      WHERE id = ANY(${`{${sessionRowIds.join(',')}}`}::int[])
      UNION ALL
      SELECT a.start_id, p.id, p.parent_session_id, a.depth + 1
      FROM sessions p
      JOIN ancestors a ON a.parent_session_id = p.session_id
      WHERE a.depth < 50
    )
    SELECT DISTINCT ON (a.start_id) a.start_id, a.id
    FROM ancestors a
    JOIN logs l ON l.session_id = a.id AND l.log_type = 'artisyn'
    ORDER BY a.start_id, a.depth
  `);
  return new Map(
    result.rows.map((row) => [Number(row.start_id), Number(row.id)]),
  );
}
