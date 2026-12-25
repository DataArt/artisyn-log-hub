import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  matchTagExpression,
  parseTagExpression,
  type TagPair,
  type TagSet,
} from '@loghub/session-rules';
import { runInTransaction } from '../../database/ambient-transaction';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import {
  OTEL_TAG_DENY_PREFIXES,
  OTEL_TAG_MAX_KEY,
  OTEL_TAG_MAX_VALUE,
} from '../otel/otel-facts.constants';
import {
  loadScopedRootIds,
  loadSessionTagValues,
  type RepoTagScope,
  type SessionTagValuesResponse,
} from '../session-tags.reader';
import { topAncestorIdsSql } from '../session-tree.sql';
import { teamMemberRepoRowsSelect } from '../team-member-repos.sql';
import {
  parseSessionRulesBody,
  type SessionRulesInput,
} from './session-rules-body';
import {
  loadOtelTagSets,
  matchLinkRules,
  type LinkRules,
  type SessionPolicy,
} from './session-rules-writer';
import { linkHidesRootSql } from './session-rules.sql';
import { TeamSessionRulesQueueService } from './team-session-rules-queue.service';

/** The period the preview counts sessions of. */
const PREVIEW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Which sessions of a repository a team sees. */
export interface SessionRules {
  /**
   * What the team sees of a session that no rule matches: `allow` shows it, `deny` hides it. A
   * session that a rule matches gets the opposite.
   */
  defaultPolicy: SessionPolicy;
  /** The rules in their order. */
  rules: {
    /** Id of the rule. A change of the policy or of any rule gives all rules new ids. */
    id: number;
    /** Condition on the tags of a session, such as `env=stand and not team.name=payments`. */
    expression: string;
  }[];
  /**
   * `applying` while Log Hub checks the existing sessions after a change; until then the team does
   * not see the sessions that are not checked yet. `failed` when that check failed; it is retried.
   */
  status: 'applied' | 'applying' | 'failed';
}

/** What unsaved rules would give for the sessions of the last 30 days. */
export interface SessionRulesPreview {
  total: number;
  visible: number;
  /** Those of `visible` that have no OTEL tag. */
  visibleUntagged: number;
}

export interface SessionRulesTagValues {
  /** The values of each key, the most frequent first. */
  tags: SessionTagValuesResponse['tags'];
  /** Log Hub never stores a tag whose key starts with one of these. */
  ignoredKeyPrefixes: readonly string[];
  /** Nor one with a longer key or value. */
  maxKeyLength: number;
  maxValueLength: number;
}

/** Why a session is visible to one team, or hidden from it, through one repository link. */
export interface TeamVisibilityEntry {
  teamId: number;
  teamName: string;
  repoUrl: string;
  visible: boolean;
  reason: 'rule' | 'default-policy' | 'not-checked-yet';
  /** The matching rule; null unless `reason` is `rule`. */
  expression: string | null;
  /** The tags that made the rule match; empty when it matches only because a tag is absent. */
  matchedTags: TagPair[];
  defaultPolicy: SessionPolicy;
  /** All rules of the link in their order, each checked against the tags the session has now. */
  rules: { expression: string; matched: boolean }[];
  /** The tags the rules are checked against, sorted: those from OpenTelemetry. */
  sessionTags: TagPair[];
}

/** Like `matchLinkRules`: a stored rule that does not parse must not show anything. */
function ruleMatches(
  expression: string,
  policy: SessionPolicy,
  tags: TagSet,
): boolean {
  const parsed = parseTagExpression(expression);
  return parsed.ok ? matchTagExpression(parsed.expr, tags) : policy === 'allow';
}

/** Whether a link hides any session at all. */
export function isFiltered(
  rules: Pick<SessionRules, 'defaultPolicy' | 'rules'>,
): boolean {
  return rules.defaultPolicy === 'deny' || rules.rules.length > 0;
}

function sameRules(stored: SessionRules, input: SessionRulesInput): boolean {
  return (
    stored.defaultPolicy === input.defaultPolicy &&
    stored.rules.length === input.rules.length &&
    stored.rules.every(
      ({ expression }, i) => expression === input.rules[i].expression,
    )
  );
}

function linkNotFound(): NotFoundException {
  return new NotFoundException('Repository not found');
}

/**
 * The session rules of a team's repository link: reading, saving, previewing and explaining them.
 * The callers check that the link belongs to the team and that the user may manage it.
 */
@Injectable()
export class TeamSessionRulesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly queue: TeamSessionRulesQueueService,
  ) {}

  async read(linkId: number): Promise<SessionRules> {
    const rules = (await this.readMany([linkId])).get(linkId);
    if (!rules) throw linkNotFound();
    return rules;
  }

  /** The rules by link id; an unknown link has no entry. */
  async readMany(
    linkIds: readonly number[],
  ): Promise<Map<number, SessionRules>> {
    const links = new Map<number, SessionRules>();
    if (linkIds.length === 0) return links;
    const result = await this.db.execute<{
      link_id: number;
      policy: SessionPolicy;
      queue_status: string | null;
      rule_id: number | null;
      expression: string | null;
    }>(sql`
      SELECT tr.id AS link_id, tr.session_policy AS policy, q.status AS queue_status,
             r.id AS rule_id, r.expression
        FROM team_repositories tr
        LEFT JOIN team_session_rules_queue q ON q.team_repository_id = tr.id
        LEFT JOIN team_repository_session_rules r ON r.team_repository_id = tr.id
       WHERE tr.id = ANY(${`{${linkIds.join(',')}}`}::int[])
       ORDER BY tr.id, r.position
    `);
    for (const row of result.rows) {
      let link = links.get(row.link_id);
      if (!link) {
        link = {
          defaultPolicy: row.policy,
          rules: [],
          status:
            row.queue_status === null
              ? 'applied'
              : row.queue_status === 'failed'
                ? 'failed'
                : 'applying',
        };
        links.set(row.link_id, link);
      }
      if (row.rule_id !== null && row.expression !== null) {
        link.rules.push({ id: row.rule_id, expression: row.expression });
      }
    }
    return links;
  }

  /**
   * The `sessionCount` of the team's repository list for filtered links: like the count of the other
   * links, without the sessions hidden from the team. A sub-agent's log follows its root session. A
   * link without a visible session has no entry.
   */
  async visibleSessionCounts(
    linkIds: readonly number[],
  ): Promise<Map<number, number>> {
    if (linkIds.length === 0) return new Map();
    const result = await this.db.execute<{
      link_id: number;
      count: number;
    }>(sql`
      WITH RECURSIVE linked AS (
        SELECT DISTINCT repo.team_repository_id AS link_id, l.id AS log_id, l.session_id
          FROM (${teamMemberRepoRowsSelect(
            sql`tr.id = ANY(${`{${linkIds.join(',')}}`}::int[])`,
          )}) repo
          JOIN log_repositories lr ON lr.repo_id = repo.repo_id
          JOIN logs l ON l.id = lr.log_id
      ),
      ${topAncestorIdsSql(sql`ARRAY(SELECT session_id FROM linked)`)}
      SELECT linked.link_id, COUNT(*)::int AS count
        FROM linked
        JOIN top_ancestors t ON t.id = linked.session_id
       WHERE NOT ${linkHidesRootSql(sql`linked.link_id`, sql`t.top_id`)}
       GROUP BY linked.link_id
    `);
    return new Map(result.rows.map((row) => [row.link_id, row.count]));
  }

  /**
   * Replaces the policy and all rules of the link. From the commit on, the team sees no session that
   * the new rules have not been checked against. Equal rules change nothing.
   */
  async save(
    linkId: number,
    body: unknown,
  ): Promise<{ value: SessionRules; changed: boolean }> {
    const input = parseSessionRulesBody(body);
    return runInTransaction(async () => {
      const link = await this.db.execute(
        sql`SELECT 1 FROM team_repositories WHERE id = ${linkId} FOR UPDATE`,
      );
      if (link.rows.length === 0) throw linkNotFound();
      const stored = await this.read(linkId);
      if (sameRules(stored, input)) return { value: stored, changed: false };

      await this.db.execute(sql`
        UPDATE team_repositories SET session_policy = ${input.defaultPolicy} WHERE id = ${linkId}
      `);
      // The matches of the old rules go with them.
      await this.db.execute(
        sql`DELETE FROM team_repository_session_rules WHERE team_repository_id = ${linkId}`,
      );
      if (input.rules.length > 0) {
        const expressions = input.rules.map((rule) => rule.expression);
        await this.db.execute(sql`
          INSERT INTO team_repository_session_rules (team_repository_id, position, expression)
          SELECT ${linkId}, e.n - 1, e.expression
            FROM jsonb_array_elements_text(${JSON.stringify(expressions)}::jsonb)
                 WITH ORDINALITY AS e(expression, n)
           ORDER BY e.n
        `);
        await this.queue.enqueue(this.db, linkId);
      } else {
        // Without rules the policy alone decides, so there is nothing to check.
        await this.queue.cancel(this.db, linkId);
      }
      return { value: await this.read(linkId), changed: true };
    });
  }

  /**
   * What the rules of `body` would show of the last 30 days' sessions of all current members. The
   * saved policy and rules of the link play no part.
   */
  async preview(linkId: number, body: unknown): Promise<SessionRulesPreview> {
    const { defaultPolicy, rules } = parseSessionRulesBody(body);
    const endDate = new Date();
    const rootIds = await loadScopedRootIds(this.db, {
      ...(await this.allMembersScope(linkId)),
      startDate: new Date(endDate.getTime() - PREVIEW_DAYS * DAY_MS),
      endDate,
    });
    const tagSets = await loadOtelTagSets(this.db, rootIds);
    const unsaved: LinkRules = {
      linkId,
      policy: defaultPolicy,
      rules: rules.map(({ expr }, id) => ({ id, expr })),
    };
    let visible = 0;
    let visibleUntagged = 0;
    for (const rootId of rootIds) {
      const tags = tagSets.get(rootId);
      const matches = matchLinkRules(unsaved, tags) !== null;
      if (matches === (defaultPolicy === 'allow')) continue;
      visible += 1;
      if (tags === undefined) visibleUntagged += 1;
    }
    return { total: rootIds.length, visible, visibleUntagged };
  }

  /** The OTEL tags of all current members' sessions, also of those the saved rules hide. */
  async tagValues(linkId: number): Promise<SessionRulesTagValues> {
    const { tags } = await loadSessionTagValues(
      this.db,
      await this.allMembersScope(linkId),
      { otelOnly: true },
    );
    return {
      tags,
      ignoredKeyPrefixes: OTEL_TAG_DENY_PREFIXES,
      maxKeyLength: OTEL_TAG_MAX_KEY,
      maxValueLength: OTEL_TAG_MAX_VALUE,
    };
  }

  /**
   * Why the root session is visible to, or hidden from, the teams the caller owns or manages: one
   * entry per filtered link through which a current member's session reaches the team.
   */
  async visibilityReasons(
    callerId: number,
    rootId: number,
  ): Promise<TeamVisibilityEntry[]> {
    const result = await this.db.execute<{
      team_id: number;
      team_name: string;
      repo_url: string;
      hidden: boolean;
      checked: boolean;
      expression: string | null;
      matched_tags: TagPair[] | null;
      policy: SessionPolicy;
      expressions: string[];
    }>(sql`
      SELECT t.id AS team_id, t.name AS team_name, link.repo_url,
             ${linkHidesRootSql(sql`link.id`, sql`s.id`)} AS hidden,
             NOT EXISTS (
               SELECT 1 FROM team_session_rules_queue q
                WHERE q.team_repository_id = link.id AND s.id > q.cursor_session_id
             ) AS checked,
             r.expression, m.matched_tags, link.session_policy AS policy,
             ARRAY(SELECT every_rule.expression FROM team_repository_session_rules every_rule
                    WHERE every_rule.team_repository_id = link.id
                    ORDER BY every_rule.position) AS expressions
        FROM sessions s
        CROSS JOIN team_repositories link
        JOIN teams t ON t.id = link.team_id
        LEFT JOIN team_repository_session_matches m
               ON m.team_repository_id = link.id AND m.session_id = s.id
        LEFT JOIN team_repository_session_rules r ON r.id = m.rule_id
       WHERE s.id = ${rootId}
         AND (t.owner_id = ${callerId} OR EXISTS (
               SELECT 1 FROM team_members manager
                WHERE manager.team_id = t.id AND manager.user_id = ${callerId}
                  AND manager.is_manager
             ))
         AND (link.session_policy = 'deny' OR EXISTS (
               SELECT 1 FROM team_repository_session_rules any_rule
                WHERE any_rule.team_repository_id = link.id
             ))
         AND EXISTS (
               SELECT 1
                 FROM logs l
                 JOIN log_repositories lr ON lr.log_id = l.id
                 JOIN repositories repo ON repo.id = lr.repo_id
                 JOIN team_members member
                   ON member.team_id = link.team_id AND member.user_id = repo.user_id
                WHERE l.session_id = s.id AND repo.repo_url = link.repo_url
             )
       ORDER BY t.name, t.id, link.repo_url
    `);
    if (result.rows.length === 0) return [];

    const tags: TagSet =
      (await loadOtelTagSets(this.db, [rootId])).get(rootId) ?? new Map();
    const sessionTags = [...tags.keys()]
      .sort()
      .flatMap((key) =>
        [...(tags.get(key) ?? [])].sort().map((value) => ({ key, value })),
      );
    return result.rows.map((row) => {
      const byRule = row.checked && row.expression !== null;
      return {
        teamId: row.team_id,
        teamName: row.team_name,
        repoUrl: row.repo_url,
        visible: !row.hidden,
        reason: !row.checked
          ? 'not-checked-yet'
          : byRule
            ? 'rule'
            : 'default-policy',
        expression: byRule ? row.expression : null,
        matchedTags: byRule ? (row.matched_tags ?? []) : [],
        defaultPolicy: row.policy,
        rules: row.expressions.map((expression) => ({
          expression,
          matched: ruleMatches(expression, row.policy, tags),
        })),
        sessionTags,
      };
    });
  }

  /** Every session of the link's current members, whatever the access mode of the team. */
  private async allMembersScope(linkId: number): Promise<RepoTagScope> {
    const result = await this.db.execute<{ repo_id: number }>(sql`
      SELECT DISTINCT s.repo_id
        FROM (${teamMemberRepoRowsSelect(sql`tr.id = ${linkId}`)}) s
    `);
    return {
      repoIds: result.rows.map((row) => row.repo_id),
      ownerFilter: sql``,
    };
  }
}
