import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';

/**
 * Whether the team-repository link `linkId` hides the root session `rootId` from its team: a boolean
 * SQL condition, read live from the link's policy, its recalculation cursor and the root's match.
 *
 * - A root above the cursor of a running recalculation is hidden: its match is not checked yet.
 * - Otherwise `allow` hides the matching roots and `deny` hides the others.
 *
 * A link without rules under `allow` hides nothing. Both arguments are column references of the
 * caller's query, e.g. ``sql`tr.id` `` and ``sql`s.id` ``; the aliases used here start with `hide_`
 * so that they cannot capture them.
 */
export function linkHidesRootSql(linkId: SQL, rootId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM team_repositories hide_link
     WHERE hide_link.id = ${linkId}
       AND (
         EXISTS (
           SELECT 1 FROM team_session_rules_queue hide_queue
            WHERE hide_queue.team_repository_id = hide_link.id
              AND ${rootId} > hide_queue.cursor_session_id
         )
         OR (hide_link.session_policy = 'allow') = EXISTS (
           SELECT 1 FROM team_repository_session_matches hide_match
            WHERE hide_match.team_repository_id = hide_link.id
              AND hide_match.session_id = ${rootId}
         )
       )
  )`;
}

/** Whether the link `tr` (`team_repositories`) is filtered: policy `deny` or at least one rule. */
export const FILTERED_LINK_CONDITION: SQL = sql`(tr.session_policy = 'deny' OR EXISTS (
         SELECT 1 FROM team_repository_session_rules r WHERE r.team_repository_id = tr.id
       ))`;

/** The filtered repository links of a team (`FILTERED_LINK_CONDITION`). */
export async function loadFilteredLinkIds(
  db: DrizzleDb,
  teamId: number,
): Promise<number[]> {
  const result = await db.execute<{ id: number }>(sql`
    SELECT tr.id
      FROM team_repositories tr
     WHERE tr.team_id = ${teamId}
       AND ${FILTERED_LINK_CONDITION}
     ORDER BY tr.id
  `);
  return result.rows.map((row) => row.id);
}
