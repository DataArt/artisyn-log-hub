/**
 * Writes `team_session_rules_queue` rows. A row hides from the team every session of the link above
 * its cursor, so it is written in the transaction that changes the rules or moves the sessions.
 *
 * Callers hold the `FOR UPDATE` lock of the `team_repositories` row: a recalculation batch takes the
 * same lock before it reads the queue row, so it never runs between the change and the new cursor.
 */
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';

/** Asks for a recalculation of the link from its first session, replacing a running one. */
export async function enqueueLinkRecalculation(
  tx: DrizzleDb,
  linkId: number,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO team_session_rules_queue AS q (team_repository_id)
    VALUES (${linkId})
    ON CONFLICT (team_repository_id) DO UPDATE
      SET status = 'pending', rules_version = q.rules_version + 1, cursor_session_id = 0,
          attempts = 0, last_error = NULL, next_attempt_at = now(), enqueued_at = now(),
          updated_at = now()
  `);
}

/** Drops the recalculation of a link that needs none: it is unfiltered or has no rules. */
export async function cancelLinkRecalculation(
  tx: DrizzleDb,
  linkId: number,
): Promise<void> {
  await tx.execute(
    sql`DELETE FROM team_session_rules_queue WHERE team_repository_id = ${linkId}`,
  );
}
