/**
 * Writes to `secret_scan_state` made outside the scan job (KB `secret-audit.md`): the ingest
 * mark and the invalidation helper. Every one is a single statement that sets `pending = true`
 * and clears `lease_until`. Clearing the lease is what tells a scan that is running right now on
 * the same transcript that its inputs changed: the scan writes its result only while the lease it
 * claimed is still there, so the transcript is scanned again instead of being marked clean.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import { topAncestorIdsSql } from '../logs/session-tree.sql';

/** Log types the secret audit scans (scope v1). */
export const SECRET_SCAN_LOG_TYPES = ['claude', 'claude-subagent'] as const;

export function isSecretScanLogType(logType: string): boolean {
  return (SECRET_SCAN_LOG_TYPES as readonly string[]).includes(logType);
}

/**
 * Ingest / import mark, inside the ingest transaction: the transcript `logId` is pending. A full
 * body write (`append = false`) resets `lines_scanned` to 0, so no earlier line is assumed
 * unchanged; an append keeps it and the scan reads only the new lines. A new upload gets a fresh
 * attempt budget.
 */
export async function markTranscriptScanPending(
  tx: DrizzleDb,
  logId: number,
  sessionRowId: number,
  append: boolean,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO secret_scan_state (log_id, session_id, pending, lines_scanned)
    VALUES (${logId}, ${sessionRowId}, true, 0)
    ON CONFLICT (log_id) DO UPDATE SET
      pending = true,
      lease_until = NULL,
      attempts = 0,
      session_id = excluded.session_id,
      lines_scanned = ${append ? sql`secret_scan_state.lines_scanned` : sql`0`}
  `);
}

/**
 * Every scanned transcript of one session restarts from line 0 (e.g. import reassigned the
 * session's logs to the importer, and findings carry the owner).
 */
export async function markSessionScanRestart(
  tx: DrizzleDb,
  sessionRowId: number,
): Promise<void> {
  await tx.execute(sql`
    UPDATE secret_scan_state
       SET pending = true, lease_until = NULL, lines_scanned = 0
     WHERE session_id = ${sessionRowId}
  `);
}

/**
 * Marks pending every scanned transcript of the session tree that holds `sessionRowId` (its top
 * ancestor and every live descendant). Used when an artisyn upload links the tree to a new
 * repository: the repo decides the team patterns and secret-file list, so the config key may
 * have changed. Lines already scanned stay scanned unless the key changed.
 */
export async function markTreeScanPending(
  tx: DrizzleDb,
  sessionRowId: number,
): Promise<void> {
  const idArr = sql`${`{${sessionRowId}}`}::bigint[]`;
  await tx.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(idArr)},
    tree AS (
      SELECT s.id, s.session_id, 0 AS depth
        FROM sessions s JOIN top_ancestors ta ON ta.top_id = s.id
      UNION ALL
      SELECT c.id, c.session_id, t.depth + 1
        FROM sessions c JOIN tree t ON c.parent_session_id = t.session_id
       WHERE t.depth < 50 AND c.deleted = false
    )
    UPDATE secret_scan_state SET pending = true, lease_until = NULL
     WHERE session_id IN (SELECT id FROM tree)
  `);
}

/**
 * The invalidation helper: one `UPDATE … SET pending = true` over the scanned transcripts of the
 * session trees linked (through their artisyn log) to the `repositories` rows matched by
 * `repoFilter`, a condition on the alias `r`. Returns the number of transcripts marked.
 */
async function markReposScanPending(
  db: DrizzleDb,
  repoFilter: SQL,
): Promise<number> {
  const result = await db.execute(sql`
    WITH RECURSIVE roots AS (
      SELECT DISTINCT l.session_id AS id
        FROM repositories r
        JOIN log_repositories lr ON lr.repo_id = r.id
        JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn'
       WHERE ${repoFilter}
    ),
    tree AS (
      SELECT s.id, s.session_id, 0 AS depth
        FROM sessions s JOIN roots ON roots.id = s.id
      UNION ALL
      SELECT c.id, c.session_id, t.depth + 1
        FROM sessions c JOIN tree t ON c.parent_session_id = t.session_id
       WHERE t.depth < 50 AND c.deleted = false
    )
    UPDATE secret_scan_state SET pending = true, lease_until = NULL
     WHERE session_id IN (SELECT id FROM tree)
  `);
  return result.rowCount ?? 0;
}

/**
 * A team contributes to a transcript's config key only once it has a pattern version above 0
 * (it had at least one pattern). Membership and repo changes of any other team change no key,
 * so they mark nothing.
 */
const teamHasPatterns = (teamId: number): SQL =>
  sql`EXISTS (SELECT 1 FROM team_secret_pattern_versions v
               WHERE v.team_id = ${teamId} AND v.version > 0)`;

/**
 * Team pattern create / update / delete / time-limit disable, and team deletion (call it before
 * the delete): current members' transcripts in the team's repos.
 */
export function invalidateTeamSecretScan(
  db: DrizzleDb,
  teamId: number,
): Promise<number> {
  return markReposScanPending(
    db,
    sql`${teamHasPatterns(teamId)}
      AND r.repo_url IN (SELECT tr.repo_url FROM team_repositories tr WHERE tr.team_id = ${teamId})
      AND r.user_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id = ${teamId})`,
  );
}

/** A member joined or left `teamId`: that user's transcripts in the team's repos. */
export function invalidateTeamMemberSecretScan(
  db: DrizzleDb,
  teamId: number,
  userId: number,
): Promise<number> {
  return markReposScanPending(
    db,
    sql`${teamHasPatterns(teamId)}
      AND r.user_id = ${userId}
      AND r.repo_url IN (SELECT tr.repo_url FROM team_repositories tr WHERE tr.team_id = ${teamId})`,
  );
}

/** `repoUrl` was added to or removed from `teamId`: current members' transcripts in that repo. */
export function invalidateTeamRepoSecretScan(
  db: DrizzleDb,
  teamId: number,
  repoUrl: string,
): Promise<number> {
  return markReposScanPending(
    db,
    sql`${teamHasPatterns(teamId)}
      AND r.repo_url = ${repoUrl}
      AND r.user_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id = ${teamId})`,
  );
}

/** The secret-file setting of `(userId, repoUrl)` was saved or reset: that repo's transcripts. */
export function invalidateRepoSecretFilesScan(
  db: DrizzleDb,
  userId: number,
  repoUrl: string,
): Promise<number> {
  return markReposScanPending(
    db,
    sql`r.user_id = ${userId} AND r.repo_url = ${repoUrl}`,
  );
}

/**
 * Bumps the team's pattern-set version (inserting the counter row at 1) and returns the new
 * version. Call it in the transaction that changes the team's patterns, then
 * {@link invalidateTeamSecretScan}.
 */
export async function bumpTeamSecretPatternVersion(
  db: DrizzleDb,
  teamId: number,
): Promise<number> {
  const result = await db.execute(sql`
    INSERT INTO team_secret_pattern_versions (team_id, version)
    VALUES (${teamId}, 1)
    ON CONFLICT (team_id) DO UPDATE
      SET version = team_secret_pattern_versions.version + 1
    RETURNING version
  `);
  const row = result.rows[0] as { version: number | string } | undefined;
  return Number(row?.version ?? 1);
}
