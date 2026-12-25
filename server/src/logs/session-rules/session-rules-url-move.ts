/**
 * Keeps the teams' session rules safe when the startup backfill (`RepoBackfillService`) moves
 * sessions from one repository URL to another without an ingest. Call these functions in the
 * transaction that moves the sessions or rewrites the link.
 *
 * - The moved sessions were not checked against the rules of the link they reach, so every filtered
 *   link involved is recalculated from its first session and hides them until then.
 * - When a team links both URLs, the sessions leave the rules of one link for those of the other. The
 *   receiving link must not show what the old one hid, see {@link mergeLinkRules}.
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';
import {
  cancelLinkRecalculation,
  enqueueLinkRecalculation,
} from './session-rules-queue.sql';
import type { SessionPolicy } from './session-rules-writer';

const logger = new Logger('SessionRules');

export interface LockedLink {
  id: number;
  teamId: number;
  repoUrl: string;
}

interface StoredRules {
  policy: SessionPolicy;
  expressions: string[];
}

/** Locks the links of `repoUrls` (of one team, or of all) in id order and returns them. */
export async function lockLinksOfUrls(
  tx: DrizzleDb,
  repoUrls: readonly string[],
  teamId?: number,
): Promise<LockedLink[]> {
  const ofTeam = teamId === undefined ? sql`` : sql` AND team_id = ${teamId}`;
  const result = await tx.execute<{
    id: number;
    team_id: number;
    repo_url: string;
  }>(sql`
    SELECT id, team_id, repo_url
      FROM team_repositories
     WHERE repo_url = ANY(${sql.param(repoUrls)}::text[])${ofTeam}
     ORDER BY id
       FOR UPDATE
  `);
  return result.rows.map((row) => ({
    id: row.id,
    teamId: row.team_id,
    repoUrl: row.repo_url,
  }));
}

/**
 * After sessions moved from the repositories of `oldUrls` to `newUrl`: merges the rules of every team
 * that links both, then recalculates the filtered links of all these URLs, of any team.
 */
export async function applySessionUrlMove(
  tx: DrizzleDb,
  oldUrls: readonly string[],
  newUrl: string,
): Promise<void> {
  const links = await lockLinksOfUrls(tx, [...oldUrls, newUrl]);
  const receivers = new Map(
    links
      .filter((link) => link.repoUrl === newUrl)
      .map((link) => [link.teamId, link]),
  );
  for (const link of links) {
    const receiver = receivers.get(link.teamId);
    if (receiver && receiver.id !== link.id) {
      await mergeLinkRules(tx, link.id, receiver.id);
    }
  }
  await recalculateLinks(
    tx,
    links.map((link) => link.id),
  );
}

/**
 * Makes the link `toId` at least as strict as `fromId`, whose sessions it takes over. It keeps its own
 * rules when `fromId` is unfiltered or has the same ones, takes over those of `fromId` when it is
 * itself unfiltered, and otherwise becomes "deny all" without rules: two different rule lists cannot
 * be combined into one. The caller holds the lock of both links and recalculates `toId`.
 */
export async function mergeLinkRules(
  tx: DrizzleDb,
  fromId: number,
  toId: number,
): Promise<void> {
  const from = await readStoredRules(tx, fromId);
  const to = await readStoredRules(tx, toId);
  if (!isFiltered(from) || sameRules(from, to) || deniesAll(to)) return;

  if (!isFiltered(to)) {
    await tx.execute(
      sql`UPDATE team_repositories SET session_policy = ${from.policy} WHERE id = ${toId}`,
    );
    await tx.execute(sql`
      INSERT INTO team_repository_session_rules (team_repository_id, position, expression)
      SELECT ${toId}, position, expression
        FROM team_repository_session_rules
       WHERE team_repository_id = ${fromId}
    `);
    logger.log(
      `team repository #${toId} took over the session rules of #${fromId}, whose sessions it received`,
    );
    return;
  }

  await tx.execute(
    sql`UPDATE team_repositories SET session_policy = 'deny' WHERE id = ${toId}`,
  );
  await tx.execute(
    sql`DELETE FROM team_repository_session_rules WHERE team_repository_id = ${toId}`,
  );
  logger.warn(
    `team repository #${toId} received the sessions of #${fromId}, which has other session rules; it now hides every session until its rules are set again`,
  );
}

/** Recalculates those of `linkIds` that have rules; the others need no recalculation. */
export async function recalculateLinks(
  tx: DrizzleDb,
  linkIds: readonly number[],
): Promise<void> {
  for (const linkId of linkIds) {
    const { expressions } = await readStoredRules(tx, linkId);
    if (expressions.length > 0) await enqueueLinkRecalculation(tx, linkId);
    else await cancelLinkRecalculation(tx, linkId);
  }
}

async function readStoredRules(
  tx: DrizzleDb,
  linkId: number,
): Promise<StoredRules> {
  const result = await tx.execute<{
    policy: SessionPolicy;
    expressions: string[];
  }>(sql`
    SELECT tr.session_policy AS policy,
           ARRAY(SELECT r.expression
                   FROM team_repository_session_rules r
                  WHERE r.team_repository_id = tr.id
                  ORDER BY r.position) AS expressions
      FROM team_repositories tr
     WHERE tr.id = ${linkId}
  `);
  const row = result.rows[0];
  if (!row) throw new Error(`team repository #${linkId} not found`);
  return row;
}

function isFiltered(rules: StoredRules): boolean {
  return rules.policy === 'deny' || rules.expressions.length > 0;
}

function deniesAll(rules: StoredRules): boolean {
  return rules.policy === 'deny' && rules.expressions.length === 0;
}

/** The order of the rules only decides which match is recorded, not what is visible. */
function sameRules(a: StoredRules, b: StoredRules): boolean {
  const left = new Set(a.expressions);
  const right = new Set(b.expressions);
  return (
    a.policy === b.policy &&
    left.size === right.size &&
    [...left].every((expression) => right.has(expression))
  );
}
