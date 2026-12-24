/**
 * The OKF writer — the ONLY code that writes `session_okf_access` and the
 * `sessions.okf_extract_version` / `okf_events_truncated` marker (FR-3, impl-plan DD-9 of the
 * OKF tab; DD-11 of the OKF value-signals task). `session_okf_event` and `session_okf_pointer`
 * are no longer written since 2026-11-21: rows already there are left alone (the session delete
 * still removes them) until a follow-up task drops both tables.
 *
 * Called from every place `replaceSessionFileStats` is called, with the same repo roots:
 * ingest (`LogsService.upsert()` Step 3b), import (`LogsService.writeImportedLog()`), the
 * claude-before-artisyn heal (`rewriteSessionTreeFileStats`) and the scope-independent backfill
 * (`RepositoriesService.recomputeAllSessionStats()`). It is NOT called from
 * the per-file-category-scope recompute: OKF rows have no scope, one row set per node. Each caller
 * passes its own db / tx handle, which also reads the root's bound snapshot
 * (`loadSnapshotForNode`), so an import sees the snapshot its own transaction bound.
 *
 * Writer contract: per node, `DELETE` its rows, then insert the new set. The insert keeps
 * `ON CONFLICT … DO UPDATE` on the table's unique key, because the heal touches descendant
 * nodes it never locks and the backfill runs outside a transaction — a concurrent writer for the
 * same node must not hit a unique violation.
 */
import { eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';
import { sessionOkfAccess, sessions } from '../../database/schema/index';
import type { LineFile } from '../body-blocks/line-source';
import type { OkfNodeAccess } from '../claude-derived-extract';
import { topAncestorIdsSql } from '../session-tree.sql';
import type {
  NodeTranscript,
  TranscriptExtraction,
} from '../transcript-extraction';
import type {
  ExtractOkfAccessOptions,
  OkfAccessRow,
  OkfSnapshotFileInfo,
} from './okf-access-extractor';
import { OKF_EXTRACT_VERSION } from './okf-constants';
import type { OkfExternalSnapshotBody } from './okf-external-snapshot';
import { normaliseSnapshot } from './okf-snapshot';

/** Rows per INSERT statement (at most 10 parameters each, far below the Postgres parameter cap). */
const INSERT_CHUNK = 1000;

/** What the extractor needs from the node's bound snapshot (DD-P6). */
export interface OkfNodeSnapshot {
  /** Files keyed by repo-relative path → `{ size, hash }`. */
  files: ReadonlyMap<string, OkfSnapshotFileInfo>;
  /** `root` of every bundle (pointer resolution against the article's bundle root). */
  bundleRoots: string[];
}

/**
 * Files and bundle roots of the snapshot bound to the node's tree ROOT (DD-21 of the OKF tab;
 * DD-P6). The body is the one stored for the root's uploader. `undefined` when the root has no
 * bound or stored snapshot — the extractor then uses the even byte split, treats every `.md`
 * file as a KB article and resolves rooted pointers against the repo root (DD-5, DD-7, DD-P4).
 */
export async function loadSnapshotForNode(
  db: DrizzleDb,
  sessionDbId: number,
): Promise<OkfNodeSnapshot | undefined> {
  const result = await db.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(sql`${`{${sessionDbId}}`}::bigint[]`)}
    SELECT os.body
    FROM top_ancestors t
    JOIN sessions s ON s.id = t.top_id
    JOIN okf_snapshots os ON os.snapshot_id = s.okf_snapshot_id
    WHERE s.okf_snapshot_id IS NOT NULL
      AND os.user_id IN (SELECT l.user_id FROM logs l WHERE l.session_id = s.id)
    LIMIT 1
  `);
  const row = result.rows[0] as { body: unknown } | undefined;
  const body = row === undefined ? null : normaliseSnapshot(row.body);
  if (body === null) return undefined;
  const files = new Map<string, OkfSnapshotFileInfo>();
  for (const bundle of body.bundles) {
    for (const f of bundle.files) {
      if (files.has(f.path)) continue;
      files.set(f.path, {
        size: Number.isFinite(f.size) && f.size >= 0 ? f.size : null,
        hash: f.hash === '' ? null : f.hash,
      });
    }
  }
  return { files, bundleRoots: body.bundles.map((b) => b.root) };
}

/**
 * Bodies of the external OKF snapshots bound to the node's tree ROOT (FR-9 of the external-KB
 * task), in bundle-key order; empty when the root has none (old hooks, sessions without external
 * KBs — the extraction is then exactly as before). A binding whose row is gone is left out.
 */
export async function loadExternalSnapshotsForNode(
  db: DrizzleDb,
  sessionDbId: number,
): Promise<OkfExternalSnapshotBody[]> {
  const result = await db.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(sql`${`{${sessionDbId}}`}::bigint[]`)}
    SELECT oes.body
    FROM top_ancestors t
    JOIN session_okf_external_bundles b ON b.session_id = t.top_id
    JOIN okf_external_snapshots oes
      ON oes.user_id = b.user_id AND oes.id = b.snapshot_id
    ORDER BY b.bundle_key
  `);
  return (result.rows as { body: unknown }[])
    .map((r) => r.body)
    .filter(
      (body): body is OkfExternalSnapshotBody =>
        body !== null &&
        typeof body === 'object' &&
        typeof (body as { key?: unknown }).key === 'string',
    );
}

/** Replaces the `session_okf_access` rows of one tree node with `rows`. */
export async function writeSessionOkfAccess(
  db: DrizzleDb,
  sessionDbId: number,
  rows: readonly OkfAccessRow[],
): Promise<void> {
  await db
    .delete(sessionOkfAccess)
    .where(eq(sessionOkfAccess.sessionId, sessionDbId));
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK);
    await db
      .insert(sessionOkfAccess)
      .values(
        chunk.map((r) => ({
          sessionId: sessionDbId,
          pathKey: r.pathKey,
          op: r.op,
          afterOwnEdit: r.afterOwnEdit,
          bytes: r.bytes,
          calls: r.calls,
          seq: r.seq,
          rangedCalls: r.rangedCalls,
          rangedBytes: r.rangedBytes,
          searchHits: r.searchHits,
        })),
      )
      .onConflictDoUpdate({
        target: [
          sessionOkfAccess.sessionId,
          sessionOkfAccess.pathKey,
          sessionOkfAccess.op,
          sessionOkfAccess.afterOwnEdit,
        ],
        set: {
          bytes: sql`excluded.bytes`,
          calls: sql`excluded.calls`,
          seq: sql`excluded.seq`,
          rangedCalls: sql`excluded.ranged_calls`,
          rangedBytes: sql`excluded.ranged_bytes`,
          searchHits: sql`excluded.search_hits`,
        },
      });
  }
}

/** DD-11: marks the node as extracted at {@link OKF_EXTRACT_VERSION}, even with zero rows. */
async function writeOkfExtractMarker(
  db: DrizzleDb,
  sessionDbId: number,
  truncated: boolean,
): Promise<void> {
  await db
    .update(sessions)
    .set({
      okfExtractVersion: OKF_EXTRACT_VERSION,
      okfEventsTruncated: truncated,
    })
    .where(eq(sessions.id, sessionDbId));
}

/** Extracts the OKF rows of one node from its spooled transcript and writes them. */
export async function rebuildNodeOkfAccess(
  db: DrizzleDb,
  extraction: TranscriptExtraction,
  { sessionRowId, isSubagentLog }: NodeTranscript,
  file: LineFile,
  repoRoots: readonly string[],
): Promise<void> {
  const access = await extraction.run('okf-access', file, {
    isSubagentLog,
    repoRoots,
    okf: await loadOkfExtractOptions(db, sessionRowId),
  });
  await writeOkfNodeAccess(db, sessionRowId, access);
}

/** What `extractOkfDetail` needs from the snapshots bound to the node's tree root. */
export async function loadOkfExtractOptions(
  db: DrizzleDb,
  sessionDbId: number,
): Promise<Omit<ExtractOkfAccessOptions, 'isSubagentLog'>> {
  const snapshot = await loadSnapshotForNode(db, sessionDbId);
  return {
    snapshotFiles: snapshot?.files,
    bundleRoots: snapshot?.bundleRoots,
    externalSnapshots: await loadExternalSnapshotsForNode(db, sessionDbId),
  };
}

/** Writes the access rows of one node and its extraction marker. */
export async function writeOkfNodeAccess(
  db: DrizzleDb,
  sessionDbId: number,
  { access, truncated }: OkfNodeAccess,
): Promise<void> {
  await writeSessionOkfAccess(db, sessionDbId, access);
  await writeOkfExtractMarker(db, sessionDbId, truncated);
}
