import { inArray, sql, type SQL } from 'drizzle-orm';
import { logs } from '../database/schema/index';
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

/**
 * The access-mode row filter of a resolved scope on the `logs` table (drizzle):
 * `logs.user_id IN visibleUserIds`, or `undefined` in a transparent team (every member's rows).
 */
export function teamLogsCondition(scope: TeamScope): SQL | undefined {
  return scope.visibleUserIds === null
    ? undefined
    : inArray(logs.userId, scope.visibleUserIds);
}

/**
 * Raw-SQL form of {@link teamLogsCondition} for queries that alias `logs` (default `l`):
 * `AND <alias>.user_id = ANY('{…}'::int[])` (restricted team), or nothing at all.
 */
export function teamLogsFilterSql(scope: TeamScope, logsAlias = 'l'): SQL {
  return scope.visibleUserIds === null
    ? sql``
    : sql`AND ${sql.raw(logsAlias)}.user_id = ANY(${`{${scope.visibleUserIds.join(',')}}`}::int[])`;
}
