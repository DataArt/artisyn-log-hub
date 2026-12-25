/**
 * Writes `team_repository_session_matches`: which root sessions match a tag rule of a team's
 * repository link. The rules are evaluated here, in Node, by `@loghub/session-rules`, never in SQL.
 *
 * Lock order of every writer, after all locks the caller already holds: the advisory lock
 * `session-rules:<rootId>`, then the `team_repositories` rows in id order. A writer evaluates after
 * its own insert, so whichever of two concurrent writers comes second sees both changes.
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  firstMatch,
  parseTagExpression,
  type TagExpr,
  type TagPair,
  type TagSet,
} from '@loghub/session-rules';
import type { DrizzleDb } from '../../database/database.module';

const logger = new Logger('SessionRules');

export type SessionPolicy = 'allow' | 'deny';

interface LinkRule {
  id: number;
  /** Null when the stored text does not parse. */
  expr: TagExpr | null;
}

/** The session rules of one team-repository link, ready to evaluate. */
export interface LinkRules {
  linkId: number;
  policy: SessionPolicy;
  /** In list order. */
  rules: LinkRule[];
}

export interface RuleMatch {
  ruleId: number;
  tags: TagPair[];
}

export interface SessionMatch extends RuleMatch {
  linkId: number;
  rootId: number;
}

const NO_TAGS: TagSet = new Map();

function intArrayLiteral(ids: readonly number[]): string {
  return `{${ids.join(',')}}`;
}

/** The rules of those of `linkIds` that are filtered: policy `deny` or at least one rule. */
export async function loadFilteredLinkRules(
  tx: DrizzleDb,
  linkIds: readonly number[],
): Promise<LinkRules[]> {
  if (linkIds.length === 0) return [];
  const result = await tx.execute<{
    link_id: number;
    policy: SessionPolicy;
    rule_id: number | null;
    expression: string | null;
  }>(sql`
    SELECT tr.id AS link_id, tr.session_policy AS policy, r.id AS rule_id, r.expression
      FROM team_repositories tr
      LEFT JOIN team_repository_session_rules r ON r.team_repository_id = tr.id
     WHERE tr.id = ANY(${intArrayLiteral(linkIds)}::int[])
       AND (tr.session_policy = 'deny' OR r.id IS NOT NULL)
     ORDER BY tr.id, r.position
  `);
  const links = new Map<number, LinkRules>();
  for (const row of result.rows) {
    let link = links.get(row.link_id);
    if (!link) {
      link = { linkId: row.link_id, policy: row.policy, rules: [] };
      links.set(row.link_id, link);
    }
    if (row.rule_id === null || row.expression === null) continue;
    const parsed = parseTagExpression(row.expression);
    if (!parsed.ok) {
      logger.warn(
        `session rule #${row.rule_id} of team repository #${row.link_id} cannot be read, its sessions stay hidden: ${parsed.message}`,
      );
    }
    link.rules.push({ id: row.rule_id, expr: parsed.ok ? parsed.expr : null });
  }
  return [...links.values()];
}

/** The `source = 'otel'` tags of each root; a root without such tags has no entry. */
export async function loadOtelTagSets(
  tx: DrizzleDb,
  rootIds: readonly number[],
): Promise<Map<number, TagSet>> {
  const sets = new Map<number, Map<string, Set<string>>>();
  if (rootIds.length === 0) return sets;
  const result = await tx.execute<{
    session_id: number;
    key: string;
    value: string;
  }>(sql`
    SELECT session_id, key, value
      FROM session_tags
     WHERE session_id = ANY(${intArrayLiteral(rootIds)}::int[]) AND source = 'otel'
  `);
  for (const { session_id, key, value } of result.rows) {
    let tags = sets.get(session_id);
    if (!tags) {
      tags = new Map<string, Set<string>>();
      sets.set(session_id, tags);
    }
    const values = tags.get(key);
    if (values) values.add(value);
    else tags.set(key, new Set([value]));
  }
  return sets;
}

/**
 * The first rule of the link that matches the tags, or null.
 *
 * A stored rule that does not parse must not show anything: under `allow` it counts as matching every
 * session (they are hidden), under `deny` as matching none.
 */
export function matchLinkRules(
  link: LinkRules,
  tags: TagSet = NO_TAGS,
): RuleMatch | null {
  const readable: { id: number; expr: TagExpr }[] = [];
  let unreadableId: number | null = null;
  for (const { id, expr } of link.rules) {
    if (expr !== null) readable.push({ id, expr });
    else unreadableId ??= id;
  }
  const match = firstMatch(
    readable.map((rule) => rule.expr),
    tags,
  );
  if (match) return { ruleId: readable[match.index].id, tags: match.tags };
  return unreadableId !== null && link.policy === 'allow'
    ? { ruleId: unreadableId, tags: [] }
    : null;
}

/** Inserts match rows; the caller removed the old ones. A deleted session gets none. */
export async function insertSessionMatches(
  tx: DrizzleDb,
  matches: readonly SessionMatch[],
): Promise<void> {
  if (matches.length === 0) return;
  await tx.execute(sql`
    INSERT INTO team_repository_session_matches
           (team_repository_id, session_id, rule_id, matched_tags)
    SELECT m."linkId", m."rootId", m."ruleId", m.tags
      FROM jsonb_to_recordset(${JSON.stringify(matches)}::jsonb)
           AS m("linkId" int, "rootId" int, "ruleId" int, tags jsonb)
      JOIN sessions s ON s.id = m."rootId" AND s.deleted = false
  `);
}

/**
 * Replaces the match rows of one root session: every filtered link of its repositories' URLs, of any
 * team, whether or not the uploader is a member. Call it in the transaction that added a tag or a
 * repository to the root, after that insert.
 */
export async function evaluateRootSessionRules(
  tx: DrizzleDb,
  rootId: number,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${'session-rules:' + rootId}, 0))`,
  );
  // Locks unfiltered links too, so a rule save cannot slip in between. The rules are read by later
  // statements: this one may have waited, and its snapshot is older than the wait.
  const locked = await tx.execute<{ id: number }>(sql`
    SELECT tr.id
      FROM team_repositories tr
     WHERE tr.repo_url IN (
             SELECT r.repo_url
               FROM logs l
               JOIN log_repositories lr ON lr.log_id = l.id
               JOIN repositories r ON r.id = lr.repo_id
              WHERE l.session_id = ${rootId}
           )
     ORDER BY tr.id
       FOR SHARE OF tr
  `);
  const links = await loadFilteredLinkRules(
    tx,
    locked.rows.map((row) => row.id),
  );

  await tx.execute(
    sql`DELETE FROM team_repository_session_matches WHERE session_id = ${rootId}`,
  );
  if (links.length === 0) return;
  const tags = (await loadOtelTagSets(tx, [rootId])).get(rootId);
  await insertSessionMatches(
    tx,
    links.flatMap((link) => {
      const match = matchLinkRules(link, tags);
      return match ? [{ linkId: link.linkId, rootId, ...match }] : [];
    }),
  );
}
