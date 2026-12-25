/**
 * Shared SQL of the secret audit read routes (KB `secret-audit.md` › API). Reads only
 * `secret_findings`, `secret_ok_marks` and `secret_scan_state` plus the session / repo links —
 * never a transcript body.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  teamMemberRepoRowsSelect,
  teamSessionRulesCondition,
} from '../logs/team-member-repos.sql';

/** The scanned transcript log types (`SECRET_SCAN_LOG_TYPES`) as a SQL list. */
export const TRANSCRIPT_LOG_TYPES_SQL = sql.raw(
  `('claude', 'claude-subagent')`,
);

/** Categories a `file` OK mark can cover (findings tied to a path, with no value). */
export const FILE_MARK_CATEGORIES_SQL = sql.raw(
  `('key-file', 'secret-file-read')`,
);

/**
 * The OK test of the finding aliased `f`, against the marks of the finding's owner:
 * - `finding`: the same `occurrence_key`;
 * - `secret`: the same fingerprint AND the finding's source is one the secret had when it was
 *   marked (a new source re-opens it);
 * - `file`: a key-file / secret-file-read finding with the same path, in a repository whose URL
 *   satisfies `fileRepoCond` (a condition on `m.repo_url`).
 */
export function findingOkSql(fileRepoCond: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM secret_ok_marks m
     WHERE m.user_id = f.user_id
       AND (
         (m.scope = 'finding' AND m.occurrence_key = f.occurrence_key)
         OR (m.scope = 'secret' AND f.fingerprint IS NOT NULL
             AND m.fingerprint = f.fingerprint AND f.source = ANY(m.sources))
         OR (m.scope = 'file' AND f.category IN ${FILE_MARK_CATEGORIES_SQL}
             AND m.file_path = f.file_path AND ${fileRepoCond})
       )
  )`;
}

/**
 * CTEs (without `WITH RECURSIVE`) `own_roots(id, session_id)` and
 * `own_tree(id, session_id, root_id, root_sid)`: the caller's own session trees in repository
 * URL `repoUrl` — every live root session whose `artisyn` log, uploaded by `userId`, is linked to
 * a `repositories` row of that URL, and its live sub-agent sessions.
 */
export function ownRepoTreeCte(userId: number, repoUrl: string): SQL {
  return sql`own_roots AS (
    SELECT DISTINCT s.id, s.session_id
      FROM repositories r
      JOIN log_repositories lr ON lr.repo_id = r.id
      JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn' AND l.user_id = ${userId}
      JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
     WHERE r.repo_url = ${repoUrl}
  ),
  own_tree_walk AS (
    SELECT o.id, o.session_id, o.id AS root_id, o.session_id AS root_sid, 0 AS depth
      FROM own_roots o
    UNION ALL
    SELECT c.id, c.session_id, t.root_id, t.root_sid, t.depth + 1
      FROM sessions c JOIN own_tree_walk t ON c.parent_session_id = t.session_id
     WHERE t.depth < 50 AND NOT c.deleted
  ),
  own_tree AS (
    SELECT DISTINCT ON (id) id, session_id, root_id, root_sid
      FROM own_tree_walk
     ORDER BY id, depth, root_id
  )`;
}

/**
 * CTEs (without `WITH RECURSIVE`) `team_roots(id, session_id, user_id, urls)` and
 * `team_tree(id, root_id, user_id, urls)`: the session trees of the current members of `teamId`
 * in the team's repositories (`teamMemberRepoRowsSelect` semantics: a member's own
 * `repositories` row of a team URL, and only the member's own uploads). A repository whose link's
 * session rules hide the root does not count, also not in `urls`; `filteredLinkIds` comes from
 * `loadFilteredLinkIds`.
 */
export function teamTreeCte(teamId: number, filteredLinkIds: number[]): SQL {
  const rules = teamSessionRulesCondition(
    { filteredLinkIds },
    { rootId: sql`s.id`, repoId: sql`mr.repo_id` },
  );
  return sql`team_member_repos AS (${teamMemberRepoRowsSelect(sql`tr.team_id = ${teamId}`)}),
  team_roots AS (
    SELECT s.id, s.session_id, l.user_id, array_agg(DISTINCT mr.repo_url) AS urls
      FROM team_member_repos mr
      JOIN log_repositories lr ON lr.repo_id = mr.repo_id
      JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn' AND l.user_id = mr.user_id
      JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
     ${rules === undefined ? sql`` : sql`WHERE ${rules}`}
     GROUP BY s.id, s.session_id, l.user_id
  ),
  team_tree_walk AS (
    SELECT tr.id, tr.session_id, tr.id AS root_id, tr.user_id, tr.urls, 0 AS depth
      FROM team_roots tr
    UNION ALL
    SELECT c.id, c.session_id, t.root_id, t.user_id, t.urls, t.depth + 1
      FROM sessions c JOIN team_tree_walk t ON c.parent_session_id = t.session_id
     WHERE t.depth < 50 AND NOT c.deleted
  ),
  team_tree AS (
    SELECT DISTINCT ON (id) id, root_id, user_id, urls
      FROM team_tree_walk
     ORDER BY id, depth, root_id
  )`;
}

/**
 * A `text[]` parameter: the values as one Postgres array literal (every element quoted, `"` and
 * `\` escaped), bound as a single parameter — drizzle would spread a JS array into a list.
 */
export function textArraySql(values: readonly string[]): SQL {
  const literal = `{${values
    .map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`)
    .join(',')}}`;
  return sql`${literal}::text[]`;
}

/** A Postgres array literal of 64-hex fingerprints (anything else is dropped). */
export function fingerprintArraySql(fingerprints: readonly string[]): SQL {
  const safe = fingerprints.filter((fp) => /^[0-9a-f]{64}$/.test(fp));
  return sql`${`{${safe.join(',')}}`}::bpchar[]`;
}
