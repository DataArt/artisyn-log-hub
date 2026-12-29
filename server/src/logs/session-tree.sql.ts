import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';

/**
 * Recursive descendant-session lookup.
 *
 * `sessions.parent_session_id` (varchar) now stores the TRUE immediate parent of a
 * sub-agent session — its spawning session/agent `session_id` string — rather than
 * always the root session. A 3+ level agent tree (root -> agent A -> agent B) means a
 * single-level `WHERE parent_session_id = X` match only finds direct children; it
 * misses grandchildren and deeper descendants. Every call site that needs "all
 * sub-agent sessions under this session, at any depth" must use this recursive
 * lookup instead.
 *
 * `parent_session_id` has no FK constraint and no cycle check, so the recursive
 * branch caps at `depth < 50` to guard against a corrupted/cyclic chain — without
 * this cap, an unguarded `UNION ALL` recursive CTE would loop indefinitely.
 */

/**
 * Returns a raw SQL fragment defining the `descendant_sessions` CTE body (without the
 * `WITH RECURSIVE` keyword or trailing comma), for embedding inside a larger
 * `WITH RECURSIVE <this>, other_cte AS (...), ...` clause. Postgres requires the
 * `RECURSIVE` keyword once for the whole `WITH` clause, so callers must prefix their
 * own `WITH` with `WITH RECURSIVE` when using this fragment.
 *
 * Each output row carries:
 * - `id` / `session_id` / `parent_session_id`: the descendant session's own columns
 * - `root_id`: the `sessions.id` (from `rootIdsArray`) this row descends from
 * - `depth`: 0 for the root rows themselves, 1 for direct children, 2 for
 *   grandchildren, etc.
 *
 * `rootIdsArray` must be a `sql` fragment producing a Postgres array of `sessions.id`
 * values (e.g. `sql\`${'{1,2,3}'}::bigint[]\``).
 *
 * Descendants are live only (`deleted = false`, DD-28 of 2026-11-23-session-logs-streaming):
 * a deleted sub-agent and everything under it drop out of the tree, while the root rows are
 * returned as given. `opts.includeDeleted` walks deleted descendants too — for the hard-delete
 * paths (retention purge, repository removal) that must remove every row of a family.
 */
export function descendantSessionsCte(
  rootIdsArray: SQL,
  opts: { includeDeleted?: boolean } = {},
): SQL {
  const liveOnly = opts.includeDeleted ? sql`` : sql` AND s.deleted = false`;
  return sql`descendant_sessions AS (
    SELECT id, session_id, parent_session_id, id AS root_id, 0 AS depth
    FROM sessions
    WHERE id = ANY(${rootIdsArray})
    UNION ALL
    SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + 1
    FROM sessions s
    JOIN descendant_sessions d ON s.parent_session_id = d.session_id
    WHERE d.depth < 50${liveOnly}
  )`;
}

/**
 * Returns a raw SQL fragment defining two CTEs (without the `WITH RECURSIVE` keyword or a
 * trailing comma) — the upward twin of {@link descendantSessionsCte}:
 *
 * - `ancestor_walk(start_id, cur_id, parent_session_id, depth)` walks each session in
 *   `idsArray` up its `parent_session_id` chain (same join as the descendant CTE, reversed);
 * - `top_ancestors(id, top_id)` gives, per input `sessions.id`, its TOP ancestor — the
 *   deepest row of the walk. A top-level session (or one whose parent row is missing) is its
 *   own top.
 *
 * The walk caps at depth 50 (a cyclic chain therefore stops at an arbitrary member of the
 * cycle), and when a duplicate `sessions.session_id` makes the walk branch, `DISTINCT ON
 * (start_id) … ORDER BY depth DESC, cur_id` picks one top deterministically. Mirrors the
 * frozen copy in migration 0074's backfill.
 *
 * Callers must prefix their own `WITH` with `WITH RECURSIVE` and read `top_ancestors`.
 *
 * `idsArray` must be a `sql` fragment producing a Postgres array of `sessions.id` values.
 */
export function topAncestorIdsSql(idsArray: SQL): SQL {
  return sql`ancestor_walk AS (
    SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, 0 AS depth
    FROM sessions s
    WHERE s.id = ANY(${idsArray})
    UNION ALL
    SELECT a.start_id, p.id, p.parent_session_id, a.depth + 1
    FROM ancestor_walk a
    JOIN sessions p ON p.session_id = a.parent_session_id
    WHERE a.depth < 50
  ),
  top_ancestors AS (
    SELECT DISTINCT ON (start_id) start_id AS id, cur_id AS top_id
    FROM ancestor_walk
    ORDER BY start_id, depth DESC, cur_id
  )`;
}

interface DescendantRow {
  id: string | number;
  root_id: string | number;
}

/**
 * Plain TypeScript helper on top of {@link descendantSessionsCte} for call sites using
 * Drizzle query builders rather than raw SQL (e.g. the `sessions.service.ts` delete
 * cascade). Returns a map of root `sessions.id` -> all its descendant `sessions.id`
 * values at any depth (the root ids themselves are NOT included in their own value
 * array — only true descendants, i.e. `depth > 0`).
 *
 * Correct for the common zero-nesting case (returns an empty array per root) and for
 * mixed depths within the same batch of root ids.
 */
export async function getDescendantSessionIds(
  db: DrizzleDb,
  rootIds: number[],
  opts: { includeDeleted?: boolean } = {},
): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (rootIds.length === 0) {
    return map;
  }

  const idsLiteral = `{${rootIds.join(',')}}`;
  const idsArray = sql`${idsLiteral}::bigint[]`;

  const result = await db.execute(sql`
    WITH RECURSIVE ${descendantSessionsCte(idsArray, opts)}
    SELECT id, root_id FROM descendant_sessions WHERE depth > 0
  `);

  for (const row of result.rows as unknown as DescendantRow[]) {
    const rootId = Number(row.root_id);
    const descendantId = Number(row.id);
    const existing = map.get(rootId);
    if (existing) {
      existing.push(descendantId);
    } else {
      map.set(rootId, [descendantId]);
    }
  }

  return map;
}

/**
 * The no-op part of a `sessions` upsert: `ON CONFLICT DO UPDATE` needs at least one assignment to
 * return the id of an existing row. It must be a non-key column. Assigning `session_id` (unique)
 * takes the row `FOR UPDATE` instead of `FOR NO KEY UPDATE`, which blocks the foreign-key check of
 * every other writer of the session; an upload and the OTEL reclassification then deadlocked on
 * the `sessions` row and the `otel_reclass_queue` row.
 */
export const KEEP_SESSION_ROW = { deleted: sql`sessions.deleted` };

/**
 * Takes the per-tree ingest lock: a transaction-scoped advisory lock keyed by the `session_id`
 * of the tree's top ancestor, released at commit/rollback.
 *
 * Without it, two cluster workers ingesting uploads of the same tree at once deadlock: the
 * artisyn upload re-normalises the changed paths of every node (delete + insert per node, then
 * the node's `session_stats` counters), while a sub-agent upload writes the same node's rows in
 * the opposite order. Holding one lock per tree serialises them. Call it at the very start of
 * the ingest transaction, right after the session-owner lock, so every transaction takes the
 * two locks in the same order.
 *
 * The walk starts at `parentSessionId` for a sub-agent upload (its own row may not exist yet)
 * and at `sessionId` otherwise, and climbs `parent_session_id` with the same `depth < 50` guard
 * as the lookups above. A parent not uploaded yet ends the walk there; that only makes the
 * lock finer, and the upload queue retries the rare deadlock that can still slip through.
 */
export async function lockSessionTreeForIngest(
  tx: DrizzleDb,
  sessionId: string,
  parentSessionId: string | undefined,
): Promise<void> {
  const start = parentSessionId ?? sessionId;
  await tx.execute(sql`
    WITH RECURSIVE walk AS (
      SELECT ${start}::varchar AS cur, 0 AS depth
      UNION ALL
      SELECT s.parent_session_id, w.depth + 1
      FROM walk w
      JOIN sessions s ON s.session_id = w.cur
      WHERE s.parent_session_id IS NOT NULL AND w.depth < 50
    )
    SELECT pg_advisory_xact_lock(hashtextextended('session-tree:' || cur, 0))
    FROM (SELECT cur FROM walk ORDER BY depth DESC LIMIT 1) top
  `);
}
