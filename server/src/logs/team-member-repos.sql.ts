import { sql, type SQL } from 'drizzle-orm';
import { linkHidesRootSql } from './session-rules/session-rules.sql';
import type { TeamScope } from './team-scope';

/**
 * Tenant isolation in team reads (FR-1, FR-2): the SQL every team-context read shares.
 *
 * A team's **member repository rows** are the `repositories` rows that
 *
 * - have a URL linked to the team (`team_repositories`), and
 * - are owned by a **current** member of the team (`team_members`).
 *
 * Nothing here ever falls back to a caller-chosen `repositories.id`: a URL no current member
 * owns resolves to no rows, and every caller treats that as "no data". A member who leaves
 * the team takes their rows (and so their sessions) out of every team read at once.
 */

/**
 * `SELECT team_id, repo_id, user_id, repo_url, team_repository_id, team_repo_id` over the
 * member repository rows of the teams matched by `teamFilter` (a condition on the
 * `team_repositories tr` alias, e.g. ``sql`tr.team_id = ${teamId}` ``).
 *
 * `team_repo_id` is `MIN(repositories.id)` per team URL, the key
 * `TeamsService.getTeamRepositories` hands the team page.
 */
export function teamMemberRepoRowsSelect(teamFilter: SQL): SQL {
  return sql`SELECT tr.team_id,
         r.id AS repo_id,
         r.user_id,
         tr.repo_url,
         tr.id AS team_repository_id,
         MIN(r.id) OVER (PARTITION BY tr.team_id, tr.repo_url) AS team_repo_id
    FROM team_repositories tr
    JOIN team_members tm ON tm.team_id = tr.team_id
    JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.user_id
   WHERE ${teamFilter}`;
}

/** The part of a {@link TeamScope} that filters rows. */
export type TeamRowScope = Pick<
  TeamScope,
  'visibleUserIds' | 'filteredLinkIds'
>;

/** Emits no predicate: a personal route whose repository check already limits the rows. */
export const UNFILTERED_ROWS: TeamRowScope = {
  visibleUserIds: null,
  filteredLinkIds: [],
};

/** Columns of the caller's query that the session rules of a link are checked against. */
export interface SessionRulesColumns {
  /** `sessions.id` of the ROOT session; `logs.session_id` of an `artisyn` log is one. */
  rootId: SQL;
  /** `repositories.id` the root is read through, normally `log_repositories.repo_id`. */
  repoId: SQL;
}

export interface TeamSessionColumns extends SessionRulesColumns {
  /** Alias (or name) of the `logs` table whose `user_id` is the session's owner. */
  logsAlias: string;
}

/**
 * True for a (root, repository) pair that the session rules of the team's link do not hide;
 * `undefined` when the scope has no filtered link. Only for a read that must ignore the access mode;
 * every other team read uses {@link teamSessionFilterSql}.
 */
export function teamSessionRulesCondition(
  scope: Pick<TeamRowScope, 'filteredLinkIds'>,
  { rootId, repoId }: SessionRulesColumns,
): SQL | undefined {
  if (scope.filteredLinkIds.length === 0) return undefined;
  // `{…}::int[]`, not an array binding: drizzle expands an array into a parameter list.
  const linkIds = `{${scope.filteredLinkIds.join(',')}}`;
  return sql`NOT EXISTS (
    SELECT 1 FROM repositories rules_repo
      JOIN team_repositories rules_link ON rules_link.repo_url = rules_repo.repo_url
     WHERE rules_repo.id = ${repoId}
       AND rules_link.id = ANY(${linkIds}::int[])
       AND ${linkHidesRootSql(sql`rules_link.id`, rootId)}
  )`;
}

/**
 * The row filter of a team read, as a bare condition (`undefined` = no predicate):
 *
 * - access mode: the session's owner is in `visibleUserIds` (`null`, a transparent team: anyone);
 * - session rules: the team's link of the repository does not hide the root.
 */
export function teamSessionCondition(
  scope: TeamRowScope,
  columns: TeamSessionColumns,
): SQL | undefined {
  const rules = teamSessionRulesCondition(scope, columns);
  if (scope.visibleUserIds === null) return rules;
  const owner = sql`${sql.raw(columns.logsAlias)}.user_id = ANY(${`{${scope.visibleUserIds.join(',')}}`}::int[])`;
  return rules === undefined ? owner : sql`${owner} AND ${rules}`;
}

/** {@link teamSessionCondition} for a hand-written `WHERE`: `AND …`, or nothing at all. */
export function teamSessionFilterSql(
  scope: TeamRowScope,
  columns: TeamSessionColumns,
): SQL {
  const condition = teamSessionCondition(scope, columns);
  return condition === undefined ? sql`` : sql`AND ${condition}`;
}
