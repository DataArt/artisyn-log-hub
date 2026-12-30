// F27 — the secret audit API (2026-12-06 transcript-secret-audit): repository report, key files,
// OK marks, secret-file setting, session findings, team aggregates and team patterns.
//
// World (fixtures/world-v1.sql.ts, `secretAuditStatements` / `WORLD_V1_SECRETS`): the owner's
// `fpA` travels prompt (s01) -> into:shell (s01) -> into:mcp (s02), `fpB` is tool output in s02's
// sub-agent s03, s01 also holds the key file `certs/pat.key` and a read of `.env`; the member
// holds `fpA` and `fpC` (s06), the author `fpA` (s07, no team shared with the owner). The owner
// marked `fpA` for `prompt` only, the into:shell finding, `fpB` and R1's `.env`; the member `fpC`.
// T1 has two patterns and version 0; Rdesert has a custom secret-file list, R1 defaults to the
// `denyReadRules` of s04's harness snapshot.
//
// Oracle rules, written from the design, not from the service's SQL: "own sessions" = root
// sessions whose artisyn log the caller uploaded, linked to a repository row of the URL, plus
// their sub-agents; a finding is OK when the caller's mark names its occurrence, its fingerprint
// with its source, or (key file / secret-file read) its path in that repository.
//
// A pattern write or a secret-file PUT marks the affected transcripts pending and nudges the scan
// drain: those rows settle until nothing is pending and declare the scan's tables `derived`.
//
// Like the rest of registry/, nothing here imports from src/**.
import {
  WORLD_V1,
  WORLD_V1_LOG_IDS,
  WORLD_V1_SECRETS,
} from '../fixtures/world-v1.sql';
import type { ContractFamily, FieldMap, SettleSpec } from '../types';

const R1_URL = WORLD_V1.repos.R1.url;
const RDESERT_URL = WORLD_V1.repos.Rdesert.url;

/** `$1` user, `$2` repo URL: the user's own trees `tree(id, session_id, root_id, root_sid)`. */
const OWN_TREE = `
  WITH RECURSIVE tree AS (
    SELECT s.id, s.session_id, s.id AS root_id, s.session_id AS root_sid
      FROM sessions s
     WHERE NOT s.deleted
       AND s.id IN (SELECT l.session_id
                      FROM logs l
                      JOIN log_repositories lr ON lr.log_id = l.id
                      JOIN repositories r ON r.id = lr.repo_id
                     WHERE l.log_type = 'artisyn' AND l.user_id = $1 AND r.repo_url = $2)
    UNION ALL
    SELECT c.id, c.session_id, t.root_id, t.root_sid
      FROM sessions c JOIN tree t ON c.parent_session_id = t.session_id
     WHERE NOT c.deleted
  )`;

/** OK test of finding `f` against its owner's marks; `$2` is the repository URL. */
const OK_IN_REPO = `(
  EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'finding'
            AND m.occurrence_key = f.occurrence_key)
  OR EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'secret'
            AND m.fingerprint = f.fingerprint AND f.source = ANY(m.sources))
  OR EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'file'
            AND m.repo_url = $2 AND m.file_path = f.file_path
            AND f.category IN ('key-file', 'secret-file-read')))`;

/**
 * `seen_again` of finding alias `a` (with `root_id`): the same user had the same fingerprint
 * earlier in a session that is not in `a`'s tree (another root, or outside the read's trees).
 */
const SEEN_AGAIN = (a: string) => `EXISTS (
  SELECT 1 FROM secret_findings g LEFT JOIN tree tg ON tg.id = g.session_id
   WHERE ${a}.fingerprint IS NOT NULL AND g.fingerprint = ${a}.fingerprint
     AND g.user_id = ${a}.user_id AND g.occurred_at < ${a}.occurred_at
     AND tg.root_id IS DISTINCT FROM ${a}.root_id)`;

/** The sub-agent part of a session label (null unless the finding is in a sub-agent). */
const AGENT = (a: string) => `CASE WHEN ${a}.session_id <> ${a}.root_id THEN (
    SELECT jsonb_build_object('sessionId', s2.session_id, 'description', s2.agent_description,
             'phase', s2.workflow_phase,
             'startedAt', (SELECT to_char(l2.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                             FROM logs l2 WHERE l2.id = ${a}.log_id))
      FROM sessions s2 WHERE s2.id = ${a}.session_id) END`;

/**
 * Where a repeated value was first seen (`firstSeenElsewhere`): the earliest earlier finding of
 * the same user and fingerprint outside `a`'s tree — time, its root session and the owner's
 * repository row of that session; null when there is none.
 */
const FIRST_SEEN = (a: string, sameTree: string) => `(
    SELECT jsonb_build_object(
             'at', to_char(g.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'sessionId', rs.session_id, 'repoId', rr.id, 'repoUrl', rr.repo_url)
      FROM secret_findings g
      JOIN sessions gs ON gs.id = g.session_id
      LEFT JOIN sessions rs ON rs.session_id = COALESCE(gs.parent_session_id, gs.session_id)
      LEFT JOIN LATERAL (
        SELECT r.id, r.repo_url FROM logs al
          JOIN log_repositories lr ON lr.log_id = al.id
          JOIN repositories r ON r.id = lr.repo_id AND r.user_id = g.user_id
         WHERE al.session_id = rs.id AND al.log_type = 'artisyn'
         ORDER BY r.id LIMIT 1) rr ON true
     WHERE ${a}.fingerprint IS NOT NULL AND g.fingerprint = ${a}.fingerprint
       AND g.user_id = ${a}.user_id AND g.occurred_at < ${a}.occurred_at
       AND ${sameTree}
     ORDER BY g.occurred_at, g.id LIMIT 1)`;

/**
 * The session label of finding alias `a` (with `root_id`): the root session's artisyn log —
 * first prompt, branch, start — and whether the finding is in a sub-agent.
 */
const SESSION_LABEL = (
  a: string,
) => `(SELECT jsonb_build_object('title', al.first_prompt, 'branch', al.git_branch,
            'startedAt', to_char(al.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'subAgent', ${a}.session_id <> ${a}.root_id,
            'agent', ${AGENT(a)})
           FROM logs al WHERE al.session_id = ${a}.root_id AND al.log_type = 'artisyn'
          ORDER BY al.id LIMIT 1)`;

/** The caller's findings in the repository, with `ok` and the root session id. */
const MINE = `${OWN_TREE},
  mine AS (
    SELECT f.*, t.root_id, t.root_sid, ${OK_IN_REPO} AS ok
      FROM secret_findings f JOIN tree t ON t.id = f.session_id
     WHERE f.user_id = $1
  )`;

/**
 * Report secrets with a value (the world has no open path-only group): one row per fingerprint
 * with an open occurrence; `others` counts other users who share a team linking the URL with
 * the caller, over their root sessions in that URL.
 */
const REPORT_SECRETS_SQL = `${MINE}
  SELECT left(g.fingerprint, 16) AS secret_id,
         (SELECT x.rule_id FROM mine x WHERE x.fingerprint = g.fingerprint
           ORDER BY x.occurred_at, x.line LIMIT 1) AS rule_id,
         (SELECT x.category FROM mine x WHERE x.fingerprint = g.fingerprint
           ORDER BY x.occurred_at, x.line LIMIT 1) AS category,
         (SELECT x.mask FROM mine x WHERE x.fingerprint = g.fingerprint
           ORDER BY x.occurred_at, x.line LIMIT 1) AS mask,
         (SELECT x.context FROM mine x WHERE x.fingerprint = g.fingerprint
           ORDER BY x.occurred_at, x.line LIMIT 1) AS context,
         (SELECT x.severity FROM mine x WHERE x.fingerprint = g.fingerprint
           ORDER BY array_position(ARRAY['critical','high','medium','low','info'], x.severity::text)
           LIMIT 1) AS severity,
         (SELECT jsonb_agg(y.source ORDER BY y.first_at)
            FROM (SELECT x.source, min(x.occurred_at) AS first_at FROM mine x
                   WHERE x.fingerprint = g.fingerprint GROUP BY x.source) y) AS sources,
         (SELECT jsonb_build_object('people', count(DISTINCT o.user_id),
                                    'sessions', count(DISTINCT o.session_id))
            FROM secret_findings o
           WHERE o.fingerprint = g.fingerprint AND o.user_id <> $1
             AND EXISTS (SELECT 1 FROM team_repositories tr
                           JOIN team_members a ON a.team_id = tr.team_id AND a.user_id = $1
                           JOIN team_members b ON b.team_id = tr.team_id AND b.user_id = o.user_id
                          WHERE tr.repo_url = $2)
             AND o.session_id IN (SELECT l.session_id FROM logs l
                                    JOIN log_repositories lr ON lr.log_id = l.id
                                    JOIN repositories r ON r.id = lr.repo_id
                                   WHERE l.log_type = 'artisyn' AND l.user_id = o.user_id
                                     AND r.repo_url = $2)) AS others
    FROM (SELECT DISTINCT fingerprint FROM mine
           WHERE fingerprint IS NOT NULL AND category <> 'key-file' AND NOT ok) g
   ORDER BY 1`;

const REPORT_SECRETS_FIELDS: Record<string, FieldMap> = {
  secretId: 'secret_id',
  ruleId: 'rule_id',
  category: 'category',
  severity: 'severity',
  mask: 'mask',
  context: { col: 'context', as: 'json' },
  sources: { col: 'sources', as: 'json' },
  others: { col: 'others', as: 'json' },
};

/** The occurrences of fingerprint `$3`, oldest first. */
const OCCURRENCES_SQL = `${MINE}
  SELECT occurrence_key, root_sid, log_id, line, message_id, tool_use_id, tool_name,
         mcp_server, source, severity, location, file_path, context, occurred_at, ok,
         ${SEEN_AGAIN('x')} AS seen_again, ${SESSION_LABEL('x')} AS session,
         ${FIRST_SEEN('x', 'NOT EXISTS (SELECT 1 FROM tree tg WHERE tg.id = g.session_id AND tg.root_id = x.root_id)')} AS first_seen_elsewhere
    FROM mine x WHERE fingerprint = $3
   ORDER BY occurred_at, root_sid, log_id, line`;

const OCCURRENCE_FIELDS: Record<string, FieldMap> = {
  findingKey: 'occurrence_key',
  sessionId: 'root_sid',
  logId: { col: 'log_id', as: 'number' },
  line: { col: 'line', as: 'number' },
  messageId: 'message_id',
  toolUseId: 'tool_use_id',
  toolName: 'tool_name',
  mcpServer: 'mcp_server',
  source: 'source',
  severity: 'severity',
  location: 'location',
  context: { col: 'context', as: 'json' },
  filePath: 'file_path',
  at: { col: 'occurred_at', as: 'iso?' },
  ok: 'ok',
  seenAgain: 'seen_again',
  session: { col: 'session', as: 'json' },
  firstSeenElsewhere: { col: 'first_seen_elsewhere', as: 'json' },
};

/** Root counts of the caller's trees: total, pending (a transcript unscanned or pending). */
const SCAN_SQL = `${OWN_TREE}
  SELECT 4 AS rule_set_version,
         count(DISTINCT root_id) AS total,
         count(DISTINCT root_id) FILTER (WHERE pending) AS pending,
         count(DISTINCT root_id) - count(DISTINCT root_id) FILTER (WHERE pending) AS scanned
    FROM (SELECT t.root_id,
                 EXISTS (SELECT 1 FROM logs l
                          WHERE l.session_id = t.id AND l.log_type IN ('claude', 'claude-subagent')
                            AND NOT EXISTS (SELECT 1 FROM secret_scan_state st
                                             WHERE st.log_id = l.id AND NOT st.pending)) AS pending
            FROM tree t) per_node`;

/** Key files per path; first / latest occurrence by time. */
const KEY_FILES_SQL = `${MINE}
  SELECT k.file_path AS path,
         (SELECT x.location FROM mine x WHERE x.category = 'key-file' AND x.file_path = k.file_path
           ORDER BY x.occurred_at DESC LIMIT 1) AS status,
         (SELECT x.mask FROM mine x WHERE x.category = 'key-file' AND x.file_path = k.file_path
           ORDER BY x.occurred_at DESC LIMIT 1) AS looks_like,
         (SELECT jsonb_build_object('sessionId', x.root_sid, 'at', to_char(x.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'session', ${SESSION_LABEL('x')})
            FROM mine x WHERE x.category = 'key-file' AND x.file_path = k.file_path
           ORDER BY x.occurred_at LIMIT 1) AS first_seen,
         (SELECT jsonb_build_object('sessionId', x.root_sid, 'at', to_char(x.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'session', ${SESSION_LABEL('x')})
            FROM mine x WHERE x.category = 'key-file' AND x.file_path = k.file_path
           ORDER BY x.occurred_at DESC LIMIT 1) AS still_in_git_in,
         (SELECT count(DISTINCT x.root_id) FROM mine x
           WHERE x.category = 'key-file' AND x.file_path = k.file_path) AS sessions,
         bool_and(k.ok) AS ok,
         (array_agg(k.context->>'repoDir'))[1] AS repo_dir,
         coalesce((array_agg((k.context->>'certBundle')::boolean))[1], false) AS cert_bundle,
         CASE WHEN (array_agg((k.context->>'certBundle')::boolean))[1] THEN 'cert-bundle'
              WHEN (array_agg(k.context->>'repoDir'))[1] IS NOT NULL THEN 'other-repo'
              ELSE 'remote' END AS level,
         CASE WHEN (array_agg((k.context->>'certBundle')::boolean))[1] THEN 'low'
              WHEN (array_agg(k.context->>'repoDir'))[1] IS NOT NULL THEN 'high'
              ELSE 'critical' END AS severity,
         (SELECT x.occurrence_key FROM mine x
           WHERE x.category = 'key-file' AND x.file_path = k.file_path AND NOT x.ok
           ORDER BY x.occurred_at DESC LIMIT 1) AS finding_key
    FROM mine k WHERE k.category = 'key-file'
   GROUP BY k.file_path
   ORDER BY k.file_path`;

/**
 * The caller's marks shown for the repository: `file` marks of the URL; other marks that match a
 * finding of the caller's in the repository, or none of the caller's findings at all.
 */
const OK_MARKS_SQL = `${MINE}
  SELECT m.id, m.scope, m.file_path, m.created_at,
         (SELECT x.rule_id FROM mine x
           WHERE (m.scope = 'finding' AND x.occurrence_key = m.occurrence_key)
              OR (m.scope = 'secret' AND x.fingerprint = m.fingerprint)
              OR (m.scope = 'file' AND m.repo_url = $2 AND x.file_path = m.file_path
                  AND x.category IN ('key-file', 'secret-file-read'))
           ORDER BY x.id DESC LIMIT 1) AS rule_id,
         (SELECT x.mask FROM mine x
           WHERE (m.scope = 'finding' AND x.occurrence_key = m.occurrence_key)
              OR (m.scope = 'secret' AND x.fingerprint = m.fingerprint)
              OR (m.scope = 'file' AND m.repo_url = $2 AND x.file_path = m.file_path
                  AND x.category IN ('key-file', 'secret-file-read'))
           ORDER BY x.id DESC LIMIT 1) AS mask,
         (SELECT x.file_path FROM mine x
           WHERE (m.scope = 'finding' AND x.occurrence_key = m.occurrence_key)
              OR (m.scope = 'secret' AND x.fingerprint = m.fingerprint)
              OR (m.scope = 'file' AND m.repo_url = $2 AND x.file_path = m.file_path
                  AND x.category IN ('key-file', 'secret-file-read'))
           ORDER BY x.id DESC LIMIT 1) AS finding_file_path,
         (SELECT count(DISTINCT x.root_id) FROM mine x
           WHERE (m.scope = 'finding' AND x.occurrence_key = m.occurrence_key)
              OR (m.scope = 'secret' AND x.fingerprint = m.fingerprint AND x.source = ANY(m.sources))
              OR (m.scope = 'file' AND m.repo_url = $2 AND x.file_path = m.file_path
                  AND x.category IN ('key-file', 'secret-file-read'))) AS sessions
    FROM secret_ok_marks m
   WHERE m.user_id = $1
     AND CASE WHEN m.scope = 'file' THEN m.repo_url = $2
              ELSE EXISTS (SELECT 1 FROM mine x
                            WHERE x.occurrence_key = m.occurrence_key OR x.fingerprint = m.fingerprint)
                   OR NOT EXISTS (SELECT 1 FROM secret_findings y
                                   WHERE y.user_id = $1
                                     AND (y.occurrence_key = m.occurrence_key
                                          OR y.fingerprint = m.fingerprint))
         END
   ORDER BY m.created_at DESC, m.id DESC`;

const OK_MARK_FIELDS: Record<string, FieldMap> = {
  id: { col: 'id', as: 'number' },
  scope: 'scope',
  ruleId: 'rule_id',
  mask: 'mask',
  filePath: 'file_path',
  findingFilePath: 'finding_file_path',
  sessions: { col: 'sessions', as: 'number' },
  createdAt: { col: 'created_at', as: 'iso' },
};

/**
 * One session tree's findings (`$1` owner, `$2` root `sessions.id`); file marks count for the
 * repository URLs the root's artisyn log is linked to.
 */
const SESSION_FINDINGS_SQL = `
  WITH RECURSIVE tree AS (
    SELECT s.id, s.session_id, s.session_id AS root_sid FROM sessions s WHERE s.id = $2
    UNION ALL
    SELECT c.id, c.session_id, t.root_sid
      FROM sessions c JOIN tree t ON c.parent_session_id = t.session_id WHERE NOT c.deleted
  )
  SELECT f.occurrence_key, t.root_sid, f.log_id, f.line, f.message_id, f.tool_use_id, f.tool_name,
         f.mcp_server, f.source,
         CASE WHEN f.category = 'key-file' THEN 'critical' ELSE f.severity END AS severity,
         CASE WHEN f.category = 'key-file' THEN 'remote' END AS key_file_level,
         EXISTS (SELECT 1 FROM secret_findings g LEFT JOIN tree tg ON tg.id = g.session_id
                  WHERE f.fingerprint IS NOT NULL AND g.fingerprint = f.fingerprint
                    AND g.user_id = f.user_id AND g.occurred_at < f.occurred_at
                    AND tg.id IS NULL) AS seen_again,
         ${FIRST_SEEN('f', 'NOT EXISTS (SELECT 1 FROM tree tg WHERE tg.id = g.session_id)')} AS first_seen_elsewhere,
         f.location, f.file_path, f.context, f.occurred_at,
         (SELECT jsonb_build_object('title', al.first_prompt, 'branch', al.git_branch,
            'startedAt', to_char(al.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'subAgent', f.session_id <> $2,
            'agent', CASE WHEN f.session_id <> $2 THEN (SELECT jsonb_build_object('sessionId', s2.session_id,
              'description', s2.agent_description, 'phase', s2.workflow_phase,
              'startedAt', (SELECT to_char(l2.start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM logs l2 WHERE l2.id = f.log_id))
              FROM sessions s2 WHERE s2.id = f.session_id) END)
           FROM logs al WHERE al.session_id = $2 AND al.log_type = 'artisyn'
          ORDER BY al.id LIMIT 1) AS session,
         left(f.fingerprint, 16) AS secret_id, f.rule_id, f.category, f.mask,
         (EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'finding'
                    AND m.occurrence_key = f.occurrence_key)
          OR EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'secret'
                    AND m.fingerprint = f.fingerprint AND f.source = ANY(m.sources))
          OR EXISTS (SELECT 1 FROM secret_ok_marks m
                       JOIN repositories r ON r.repo_url = m.repo_url
                       JOIN log_repositories lr ON lr.repo_id = r.id
                       JOIN logs al ON al.id = lr.log_id AND al.log_type = 'artisyn' AND al.session_id = $2
                      WHERE m.user_id = f.user_id AND m.scope = 'file' AND m.file_path = f.file_path
                        AND f.category IN ('key-file', 'secret-file-read'))) AS ok
    FROM secret_findings f JOIN tree t ON t.id = f.session_id
   WHERE f.user_id = $1
   ORDER BY f.occurred_at, f.log_id, f.line, f.id`;

const SESSION_FINDING_FIELDS: Record<string, FieldMap> = {
  ...OCCURRENCE_FIELDS,
  secretId: 'secret_id',
  ruleId: 'rule_id',
  category: 'category',
  mask: 'mask',
  keyFileLevel: 'key_file_level',
};

/**
 * T1's member findings (`$1` team): root sessions of current members' own uploads linked to
 * their own repository row of a team URL, plus their direct sub-agents (the world's depth).
 */
const TEAM_FINDINGS = `
  WITH member_roots AS (
    SELECT DISTINCT l.session_id AS id, l.user_id
      FROM team_members tm
      JOIN repositories r ON r.user_id = tm.user_id
      JOIN team_repositories tr ON tr.team_id = tm.team_id AND tr.repo_url = r.repo_url
      JOIN log_repositories lr ON lr.repo_id = r.id
      JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn' AND l.user_id = tm.user_id
      JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
     WHERE tm.team_id = $1
  ),
  nodes AS (
    SELECT id, user_id FROM member_roots
    UNION
    SELECT c.id, mr.user_id
      FROM member_roots mr
      JOIN sessions p ON p.id = mr.id
      JOIN sessions c ON c.parent_session_id = p.session_id AND NOT c.deleted
  ),
  tf AS (
    SELECT f.user_id, f.rule_id, f.source, f.fingerprint,
           (EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'finding'
                      AND m.occurrence_key = f.occurrence_key)
            OR EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'secret'
                      AND m.fingerprint = f.fingerprint AND f.source = ANY(m.sources))
            OR EXISTS (SELECT 1 FROM secret_ok_marks m WHERE m.user_id = f.user_id AND m.scope = 'file'
                      AND m.file_path = f.file_path AND f.category IN ('key-file', 'secret-file-read')
                      AND m.repo_url IN (SELECT repo_url FROM team_repositories WHERE team_id = $1))) AS ok
      FROM secret_findings f JOIN nodes n ON n.id = f.session_id AND n.user_id = f.user_id
  )`;

const TEAM_ROWS_SQL = `${TEAM_FINDINGS}
  SELECT rule_id, source, count(*) AS findings, count(DISTINCT fingerprint) AS distinct_secrets,
         sum(CASE WHEN ok THEN 1 ELSE 0 END) AS marked_ok, count(DISTINCT user_id) AS people
    FROM tf GROUP BY rule_id, source
   ORDER BY count(*) DESC, rule_id, source`;

const TEAM_PEOPLE_SQL = `${TEAM_FINDINGS}
  SELECT u.id AS user_id, coalesce(u.display_name, u.email) AS display_name,
         (SELECT count(*) FROM tf WHERE tf.user_id = u.id) AS findings,
         (SELECT count(DISTINCT fingerprint) FROM tf WHERE tf.user_id = u.id) AS distinct_secrets,
         (SELECT count(*) FROM tf WHERE tf.user_id = u.id AND tf.ok) AS marked_ok
    FROM users u
   WHERE u.id IN (SELECT user_id FROM team_members WHERE team_id = $1)
   ORDER BY u.id`;

const PATTERNS_SQL = `
  SELECT id, name, regex, severity, to_jsonb(examples_match) AS examples_match,
         to_jsonb(examples_no_match) AS examples_no_match, disabled_reason, updated_at
    FROM team_secret_patterns WHERE team_id = $1 ORDER BY id`;

/** The drain has scanned whatever the call marked pending. */
const SCAN_SETTLED: SettleSpec = {
  until: 'NOT EXISTS (SELECT 1 FROM secret_scan_state WHERE pending)',
  timeoutMs: 30_000,
};
/** What the drain rewrites after a call marked transcripts pending. */
const SCAN_TABLES = ['secret_scan_state', 'secret_findings'];

/** `$1` user, `$2` repo URL: that repository's own patterns, as the list route returns them. */
const REPO_PATTERNS_SQL = `
  SELECT id, name, regex, severity, to_jsonb(examples_match) AS examples_match,
         to_jsonb(examples_no_match) AS examples_no_match, disabled_reason, updated_at
    FROM repo_secret_patterns
   WHERE user_id = $1 AND repo_url = $2
   ORDER BY id`;

/** The member's repository without a remote, known by its folder name `sietch`. */
const MEMBER_LOCAL_URL = 'member@arrakis.test/home/member/sietch';
/**
 * The member's s06 shows key files of R1, of the member's own `sietch` folder and of a folder no
 * repository matches. The owner calls R1 public, the member calls the same URL private.
 */
const KEY_FILES_TWO_OWNERS_SQL = `
  INSERT INTO repositories (repo_url, user_id) VALUES ('${MEMBER_LOCAL_URL}', 3);
  INSERT INTO repo_visibility_settings (user_id, repo_url, is_public, updated_at) VALUES
    (2, '${R1_URL}', true, '2026-01-20T12:00:00.000Z'),
    (3, '${R1_URL}', false, '2026-01-20T12:00:00.000Z');
  INSERT INTO secret_findings
    (log_id, session_id, user_id, occurrence_key, rule_id, category, severity, source, line,
     occurred_at, location, file_path, mask, context)
  SELECT ${WORLD_V1_LOG_IDS.s06.claude}, ${WORLD_V1.sessions.s06.id}, 3, repeat(v.k, 64),
         'key-file', 'key-file', 'high', 'attachment', 0, '2026-01-13T08:00:00.000Z', 'A',
         v.path, '*.pem', v.context::jsonb
    FROM (VALUES ('a', 'main.pem', NULL),
                 ('b', 'side.pem', '{"repoDir":"sietch"}'),
                 ('c', 'far.pem', '{"repoDir":"unknown-folder"}')) AS v(k, path, context)`;

const VALID_PATTERN = {
  name: 'Dune key',
  regex: 'DUNE-[A-Z0-9]{10}',
  severity: 'high',
  examplesMatch: ['key DUNE-7QX2M9KD4P end'],
  examplesNoMatch: ['DUNE-12'],
};

export const f27SecretAudit: ContractFamily = {
  id: 'F27',
  name: 'secret-audit',
  cases: [
    // --- repository report ---
    {
      id: 'F27-report-secrets',
      route: 'GET /api/v1/repositories/:repoId/secrets/report',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: {
        status: 200,
        minRows: 1,
        // Open findings: only fpA's into:mcp (s02) — high, sent into a tool. OK: fpA's prompt
        // (its secret mark), the into:shell finding, fpB (s03) and the `.env` read.
        bodyMatches: {
          tiles: {
            critical: 0,
            sentIntoTool: 1,
            outOfTool: 0,
            keyword: 0,
            info: 0,
          },
          okCount: 4,
        },
      },
      read: {
        sql: REPORT_SECRETS_SQL,
        args: ['@owner.id', R1_URL],
        path: 'secrets',
        shape: 'array',
        fields: REPORT_SECRETS_FIELDS,
        ignore: ['origin', 'occurrences'],
        strict: true,
      },
    },
    {
      id: 'F27-report-occurrences',
      route: 'GET /api/v1/repositories/:repoId/secrets/report',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: {
        status: 200,
        minRows: 3,
        bodyMatches: {
          secrets: [
            {
              secretId: WORLD_V1_SECRETS.fpA.slice(0, 16),
              ruleId: 'github-pat',
              category: 'preset',
              severity: 'critical',
              mask: 'ghp_…5A (len 40)',
              context: null,
              origin: {
                source: 'prompt',
                sessionId: WORLD_V1.sessions.s01.sessionId,
                line: 0,
                at: '2026-01-10T10:00:00.000Z',
              },
              sources: ['prompt', 'into:shell', 'into:mcp'],
              occurrences: [
                {
                  findingKey: WORLD_V1_SECRETS.findingKeys[0],
                  sessionId: WORLD_V1.sessions.s01.sessionId,
                  logId: WORLD_V1_LOG_IDS.s01.claude,
                  line: 0,
                  messageId: null,
                  toolUseId: null,
                  toolName: null,
                  mcpServer: null,
                  source: 'prompt',
                  severity: 'critical',
                  location: null,
                  context: null,
                  filePath: null,
                  at: '2026-01-10T10:00:00.000Z',
                  ok: true,
                  seenAgain: false,
                  firstSeenElsewhere: null,
                  session: {
                    title: 'Add a spice-yield endpoint',
                    branch: 'main',
                    startedAt: '2026-01-10T10:00:00.000Z',
                    subAgent: false,
                    agent: null,
                  },
                },
                {
                  findingKey: WORLD_V1_SECRETS.findingKeys[1],
                  sessionId: WORLD_V1.sessions.s01.sessionId,
                  logId: WORLD_V1_LOG_IDS.s01.claude,
                  line: 1,
                  messageId: null,
                  toolUseId: 'toolu_w1_bash',
                  toolName: 'Bash',
                  mcpServer: null,
                  source: 'into:shell',
                  severity: 'high',
                  location: 'gh auth login --with-token [SECRET]',
                  context: {
                    key: 'with-token',
                    container: 'cli-flag',
                    shape: { len: 40, charset: 'base64url' },
                  },
                  filePath: null,
                  at: '2026-01-10T10:05:00.000Z',
                  ok: true,
                  seenAgain: false,
                  firstSeenElsewhere: null,
                  session: {
                    title: 'Add a spice-yield endpoint',
                    branch: 'main',
                    startedAt: '2026-01-10T10:00:00.000Z',
                    subAgent: false,
                    agent: null,
                  },
                },
                {
                  findingKey: WORLD_V1_SECRETS.findingKeys[2],
                  sessionId: WORLD_V1.sessions.s02.sessionId,
                  logId: WORLD_V1_LOG_IDS.s02.claude,
                  line: 1,
                  messageId: null,
                  toolUseId: 'toolu_w1_mcp',
                  toolName: 'mcp__github__create_pr',
                  mcpServer: 'github',
                  source: 'into:mcp',
                  severity: 'high',
                  location: null,
                  context: null,
                  filePath: null,
                  at: '2026-01-11T09:05:00.000Z',
                  ok: false,
                  seenAgain: true,
                  firstSeenElsewhere: {
                    at: '2026-01-10T10:00:00.000Z',
                    sessionId: WORLD_V1.sessions.s01.sessionId,
                    repoId: WORLD_V1.repos.R1.id,
                    repoUrl: R1_URL,
                  },
                  session: {
                    title: 'Refactor the harvester scheduler',
                    branch: 'main',
                    startedAt: '2026-01-11T09:00:00.000Z',
                    subAgent: false,
                    agent: null,
                  },
                },
              ],
              others: { people: 1, sessions: 1 },
            },
          ],
        },
      },
      read: {
        sql: OCCURRENCES_SQL,
        args: ['@owner.id', R1_URL, '@secrets.fpA'],
        path: 'secrets.0.occurrences',
        shape: 'array',
        fields: OCCURRENCE_FIELDS,
        strict: true,
      },
    },
    {
      // s01 and s02 (with its sub-agent s03) are scanned; s04's transcript has no state row.
      id: 'F27-report-scan',
      route: 'GET /api/v1/repositories/:repoId/secrets/report',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200 },
      read: {
        sql: SCAN_SQL,
        args: ['@owner.id', R1_URL],
        path: 'scan',
        shape: 'object',
        fields: {
          ruleSetVersion: { col: 'rule_set_version', as: 'number' },
          totalSessions: { col: 'total', as: 'number' },
          pendingSessions: { col: 'pending', as: 'number' },
          scannedSessions: { col: 'scanned', as: 'number' },
        },
        strict: true,
      },
    },
    {
      // The member in T1's view of R1: details only from the member's own s06 (fpA open, fpC
      // marked OK); fpA's `others` is the owner (shares T1) with two sessions, never the author.
      id: 'F27-report-member-team',
      route: 'GET /api/v1/repositories/:repoId/secrets/report',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 200, minRows: 1, bodyMatches: { okCount: 1 } },
      read: {
        sql: REPORT_SECRETS_SQL,
        args: ['@member.id', R1_URL],
        path: 'secrets',
        shape: 'array',
        fields: REPORT_SECRETS_FIELDS,
        ignore: ['origin', 'occurrences'],
        strict: true,
      },
    },
    {
      id: 'F27-report-outsider',
      route: 'GET /api/v1/repositories/:repoId/secrets/report',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F27-report-admin',
      route: 'GET /api/v1/repositories/:repoId/secrets/report',
      actor: 'admin',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },

    // --- key files ---
    {
      id: 'F27-key-files',
      route: 'GET /api/v1/repositories/:repoId/secrets/key-files',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: {
        status: 200,
        minRows: 1,
        bodyMatches: {
          sessionsWithGitStatus: 1,
          totalSessions: 3,
          patterns: [
            '*.key',
            '*.pem',
            '*.p12',
            '*.pfx',
            '*.jks',
            '*.keystore',
            '*.ppk',
            'id_rsa',
            'id_dsa',
            'id_ecdsa',
            'id_ed25519',
            'pat.*',
          ],
        },
      },
      read: {
        sql: KEY_FILES_SQL,
        args: ['@owner.id', R1_URL],
        path: 'files',
        shape: 'array',
        fields: {
          path: 'path',
          status: 'status',
          looksLike: 'looks_like',
          firstSeen: { col: 'first_seen', as: 'json' },
          stillInGitIn: { col: 'still_in_git_in', as: 'json' },
          sessions: { col: 'sessions', as: 'number' },
          ok: 'ok',
          findingKey: 'finding_key',
          repoDir: 'repo_dir',
          certBundle: 'cert_bundle',
          level: 'level',
          severity: 'severity',
        },
        strict: true,
      },
    },
    {
      // R1 has a remote and its visibility check failed: the key file is critical (PANIC), the
      // failure reason is shown, no manual setting.
      id: 'F27-key-files-repo',
      route: 'GET /api/v1/repositories/:repoId/secrets/key-files',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: {
        status: 200,
        bodyMatches: {
          repo: {
            kind: 'remote',
            display: 'github.com/arrakis/spice-harvester',
            isPublic: null,
            source: null,
            probe: {
              visibility: 'unknown',
              reason: 'timeout',
              checkedAt: '2026-01-20T09:00:00.000Z',
            },
          },
        },
      },
      read: {
        sql: `SELECT visibility, reason, checked_at FROM repo_visibility_probes
               WHERE repo_url = $1`,
        args: [R1_URL],
        path: 'repo.probe',
        shape: 'object',
        fields: {
          visibility: 'visibility',
          reason: 'reason',
          checkedAt: { col: 'checked_at', as: 'iso' },
        },
        strict: true,
      },
    },
    {
      // The member opens the owner's R1 through T1: the visibility of R1 is what its owner set
      // (public), not the member's own setting for the URL; the other folder is looked up among
      // the member's repositories (`sietch`, no remote: low).
      id: 'F27-key-files-two-owners',
      route: 'GET /api/v1/repositories/:repoId/secrets/key-files',
      actor: 'member',
      arrange: { sql: KEY_FILES_TWO_OWNERS_SQL },
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: {
        status: 200,
        minRows: 3,
        bodyMatches: {
          repo: {
            kind: 'remote',
            display: 'github.com/arrakis/spice-harvester',
            isPublic: true,
            source: 'manual',
            probe: {
              visibility: 'unknown',
              reason: 'timeout',
              checkedAt: '2026-01-20T09:00:00.000Z',
            },
          },
        },
      },
      read: {
        sql: `SELECT f.file_path, f.context->>'repoDir' AS repo_dir, x.level,
                     CASE x.level WHEN 'public' THEN 'critical' WHEN 'remote' THEN 'critical'
                                  WHEN 'other-repo' THEN 'high' ELSE 'low' END AS severity
                FROM secret_findings f
                CROSS JOIN LATERAL (SELECT CASE
                  WHEN f.context->>'repoDir' IS NULL THEN
                    CASE WHEN (SELECT s.is_public FROM repo_visibility_settings s
                                WHERE s.user_id = $2 AND s.repo_url = $3)
                         THEN 'public' ELSE 'remote' END
                  WHEN EXISTS (SELECT 1 FROM repositories r
                                WHERE r.user_id = $1
                                  AND r.repo_url LIKE '%@%/' || (f.context->>'repoDir'))
                    THEN 'other-repo-local'
                  ELSE 'other-repo' END AS level) x
               WHERE f.user_id = $1 AND f.category = 'key-file'`,
        args: ['@member.id', '@owner.id', R1_URL],
        path: 'files',
        shape: 'array',
        sortBy: 'path',
        fields: {
          path: 'file_path',
          repoDir: 'repo_dir',
          level: 'level',
          severity: 'severity',
        },
      },
    },
    {
      id: 'F27-key-files-outsider',
      route: 'GET /api/v1/repositories/:repoId/secrets/key-files',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },

    // --- OK marks ---
    {
      id: 'F27-ok-marks',
      route: 'GET /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200, minRows: 4 },
      read: {
        sql: OK_MARKS_SQL,
        args: ['@owner.id', R1_URL],
        shape: 'array',
        fields: OK_MARK_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F27-ok-marks-member-team',
      route: 'GET /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 200, minRows: 1 },
      read: {
        sql: OK_MARKS_SQL,
        args: ['@member.id', R1_URL],
        shape: 'array',
        fields: OK_MARK_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F27-ok-marks-outsider',
      route: 'GET /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      // "OK, this finding" on fpA's open into:mcp occurrence (s02).
      id: 'F27-ok-mark-add-finding',
      route: 'POST /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { scope: 'finding', findingKey: '@secrets.key3' },
      expect: { status: 201 },
      write: {
        watch: ['secret_ok_marks'],
        delta: {
          inserted: [
            {
              table: 'secret_ok_marks',
              where: `occurrence_key = '${WORLD_V1_SECRETS.findingKeys[2]}'`,
              check: [
                'id = $id',
                'user_id = @owner.id',
                `scope = 'finding'`,
                'fingerprint IS NULL',
              ],
            },
          ],
        },
      },
    },
    {
      // "OK, this secret" on fpA, already marked for `prompt`: the mark takes every source the
      // owner's fpA findings have now (into:mcp re-opened it), no second mark.
      id: 'F27-ok-mark-add-secret',
      route: 'POST /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { scope: 'secret', secretId: '@secrets.secretIdA' },
      expect: { status: 201, bodyMatches: { id: 1 } },
      write: {
        watch: ['secret_ok_marks'],
        delta: {
          updated: [
            {
              table: 'secret_ok_marks',
              where: 'id = 1',
              changed: { sources: ['into:mcp', 'into:shell', 'prompt'] },
            },
          ],
        },
      },
    },
    {
      // "OK, this file always" on the staged key file.
      id: 'F27-ok-mark-add-file',
      route: 'POST /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { scope: 'file', filePath: 'certs/pat.key' },
      expect: { status: 201 },
      write: {
        watch: ['secret_ok_marks'],
        delta: {
          inserted: [
            {
              table: 'secret_ok_marks',
              where: `file_path = 'certs/pat.key'`,
              check: [
                'id = $id',
                'user_id = @owner.id',
                `scope = 'file'`,
                `repo_url = '${R1_URL}'`,
              ],
            },
          ],
        },
      },
    },
    {
      // The member's finding is not in the owner's sessions.
      id: 'F27-ok-mark-add-foreign',
      route: 'POST /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { scope: 'finding', findingKey: '@secrets.key7' },
      expect: { status: 404 },
    },
    {
      id: 'F27-ok-mark-add-mismatch',
      route: 'POST /api/v1/repositories/:repoId/secrets/ok-marks',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { scope: 'secret', findingKey: '@secrets.key3' },
      expect: { status: 400 },
    },
    {
      id: 'F27-ok-mark-delete',
      route: 'DELETE /api/v1/repositories/:repoId/secrets/ok-marks/:markId',
      actor: 'owner',
      params: { repoId: '@R1.id', markId: 2 },
      expect: { status: 204 },
      write: {
        watch: ['secret_ok_marks'],
        delta: { deleted: [{ table: 'secret_ok_marks', where: 'id = 2' }] },
      },
    },
    {
      // Mark 5 is the member's.
      id: 'F27-ok-mark-delete-foreign',
      route: 'DELETE /api/v1/repositories/:repoId/secrets/ok-marks/:markId',
      actor: 'owner',
      params: { repoId: '@R1.id', markId: 5 },
      expect: { status: 404 },
    },

    // --- secret-file setting ---
    {
      // No custom list: the default is every `Read(...)` rule of s04's snapshot.
      id: 'F27-secret-files-default',
      route: 'GET /api/v1/repositories/:repoId/secret-files',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: {
        status: 200,
        bodyMatches: {
          source: 'deny-rules',
          canEdit: true,
          fromSessionId: WORLD_V1.sessions.s04.sessionId,
          hookVersion: '2.20.0',
          visibility: {
            kind: 'remote',
            display: 'github.com/arrakis/spice-harvester',
            isPublic: null,
            source: null,
            probe: {
              visibility: 'unknown',
              reason: 'timeout',
              checkedAt: '2026-01-20T09:00:00.000Z',
            },
          },
        },
      },
      read: {
        sql: `SELECT jsonb_path_query_array(body, '$.denyReadRules[*].rule') AS patterns
                FROM harness_snapshots WHERE snapshot_id = $1`,
        args: ['@harnessSnapshotId'],
        shape: 'object',
        fields: { patterns: { col: 'patterns', as: 'json' } },
        ignore: [
          'source',
          'fromSessionId',
          'fromSession',
          'hookVersion',
          'visibility',
          'canEdit',
        ],
        strict: true,
      },
    },
    {
      // A team member reading the owner's default sees only the `project` rule.
      id: 'F27-secret-files-team-member',
      route: 'GET /api/v1/repositories/:repoId/secret-files',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: {
        status: 200,
        bodyMatches: { source: 'deny-rules', canEdit: false },
      },
      read: {
        sql: `SELECT jsonb_path_query_array(body, '$.denyReadRules[*] ? (@.source == "project").rule')
                     AS patterns
                FROM harness_snapshots WHERE snapshot_id = $1`,
        args: ['@harnessSnapshotId'],
        shape: 'object',
        fields: { patterns: { col: 'patterns', as: 'json' } },
        ignore: [
          'source',
          'fromSessionId',
          'fromSession',
          'hookVersion',
          'visibility',
          'canEdit',
        ],
        strict: true,
      },
    },
    {
      id: 'F27-secret-files-custom',
      route: 'GET /api/v1/repositories/:repoId/secret-files',
      actor: 'owner',
      params: { repoId: '@Rdesert.id' },
      expect: {
        status: 200,
        bodyMatches: {
          source: 'custom',
          fromSessionId: undefined,
          visibility: {
            kind: 'remote',
            display: 'github.com/arrakis/deep-desert',
            isPublic: true,
            source: 'manual',
            probe: null,
          },
        },
      },
      read: {
        sql: `SELECT to_jsonb(patterns) AS patterns FROM repo_secret_files
               WHERE user_id = $1 AND repo_url = $2`,
        args: ['@owner.id', RDESERT_URL],
        shape: 'object',
        fields: { patterns: { col: 'patterns', as: 'json' } },
        ignore: [
          'source',
          'hookVersion',
          'visibility',
          'fromSession',
          'canEdit',
        ],
        strict: true,
      },
    },
    {
      id: 'F27-secret-files-outsider',
      route: 'GET /api/v1/repositories/:repoId/secret-files',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      // A custom list for R1 (de-duplicated, trimmed); R1's scanned transcripts are re-scanned.
      id: 'F27-secret-files-put',
      route: 'PUT /api/v1/repositories/:repoId/secret-files',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { patterns: ['Read(./.env)', ' config/*.pem ', 'Read(./.env)'] },
      expect: {
        status: 200,
        bodyMatches: {
          patterns: ['Read(./.env)', 'config/*.pem'],
          source: 'custom',
        },
      },
      settle: SCAN_SETTLED,
      write: {
        watch: ['repo_secret_files'],
        derived: SCAN_TABLES,
        delta: {
          inserted: [
            {
              table: 'repo_secret_files',
              where: `user_id = @owner.id AND repo_url = '${R1_URL}'`,
              check: [
                `patterns = ARRAY['Read(./.env)', 'config/*.pem']::text[]`,
                'updated_by = @owner.id',
              ],
            },
          ],
        },
      },
    },
    {
      // Without a team the member does not own R1.
      id: 'F27-secret-files-put-member',
      route: 'PUT /api/v1/repositories/:repoId/secret-files',
      actor: 'member',
      params: { repoId: '@R1.id' },
      body: { patterns: ['Read(./.env)'] },
      expect: { status: 404 },
    },
    {
      id: 'F27-secret-files-put-invalid',
      route: 'PUT /api/v1/repositories/:repoId/secret-files',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { patterns: 'Read(./.env)' },
      expect: { status: 400 },
    },
    {
      // Reset to default. Rdesert's sessions hold no scan state, so nothing is re-scanned.
      id: 'F27-secret-files-delete',
      route: 'DELETE /api/v1/repositories/:repoId/secret-files',
      actor: 'owner',
      params: { repoId: '@Rdesert.id' },
      expect: { status: 204 },
      write: {
        watch: ['repo_secret_files', 'secret_scan_state'],
        delta: {
          deleted: [
            {
              table: 'repo_secret_files',
              where: `user_id = @owner.id AND repo_url = '${RDESERT_URL}'`,
            },
          ],
        },
      },
    },
    {
      // The owner marks R1 public by hand: wins over the probe (unknown / timeout).
      id: 'F27-secret-visibility-put',
      route: 'PUT /api/v1/repositories/:repoId/secret-visibility',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { isPublic: true },
      expect: {
        status: 200,
        bodyMatches: {
          visibility: {
            kind: 'remote',
            display: 'github.com/arrakis/spice-harvester',
            isPublic: true,
            source: 'manual',
            probe: {
              visibility: 'unknown',
              reason: 'timeout',
              checkedAt: '2026-01-20T09:00:00.000Z',
            },
          },
        },
      },
      write: {
        watch: ['repo_visibility_settings'],
        delta: {
          inserted: [
            {
              table: 'repo_visibility_settings',
              where: `user_id = @owner.id AND repo_url = '${R1_URL}'`,
              check: ['is_public = true'],
            },
          ],
        },
      },
    },
    {
      // null clears the manual setting: back to the automatic check.
      id: 'F27-secret-visibility-clear',
      route: 'PUT /api/v1/repositories/:repoId/secret-visibility',
      actor: 'owner',
      params: { repoId: '@Rdesert.id' },
      body: { isPublic: null },
      expect: {
        status: 200,
        bodyMatches: {
          visibility: {
            kind: 'remote',
            display: 'github.com/arrakis/deep-desert',
            isPublic: null,
            source: null,
            probe: null,
          },
        },
      },
      write: {
        watch: ['repo_visibility_settings'],
        delta: {
          deleted: [
            {
              table: 'repo_visibility_settings',
              where: `user_id = @owner.id AND repo_url = '${RDESERT_URL}'`,
            },
          ],
        },
      },
    },
    {
      id: 'F27-secret-visibility-put-invalid',
      route: 'PUT /api/v1/repositories/:repoId/secret-visibility',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { isPublic: 'yes' },
      expect: { status: 400 },
    },
    {
      // Without a team the member does not own R1.
      id: 'F27-secret-visibility-put-member',
      route: 'PUT /api/v1/repositories/:repoId/secret-visibility',
      actor: 'member',
      params: { repoId: '@R1.id' },
      body: { isPublic: true },
      expect: { status: 404 },
    },
    {
      id: 'F27-secret-files-delete-outsider',
      route: 'DELETE /api/v1/repositories/:repoId/secret-files',
      actor: 'outsider',
      params: { repoId: '@Rdesert.id' },
      expect: { status: 404 },
    },

    // --- session findings ---
    {
      // s01: fpA prompt (OK), into:shell (OK), the key file (open), the `.env` read (OK).
      id: 'F27-session',
      route: 'GET /api/v1/sessions/:sessionId/secrets',
      actor: 'owner',
      params: { sessionId: '@s01.sessionId' },
      expect: {
        status: 200,
        minRows: 4,
        bodyMatches: {
          status: 'scanned',
          ruleSetVersion: 4,
          openCount: 1,
          okCount: 3,
          repo: {
            kind: 'remote',
            display: 'github.com/arrakis/spice-harvester',
            isPublic: null,
            source: null,
            probe: {
              visibility: 'unknown',
              reason: 'timeout',
              checkedAt: '2026-01-20T09:00:00.000Z',
            },
          },
        },
      },
      read: {
        sql: SESSION_FINDINGS_SQL,
        args: ['@owner.id', '@s01.id'],
        path: 'findings',
        shape: 'array',
        fields: SESSION_FINDING_FIELDS,
        strict: true,
      },
    },
    {
      // The s02 tree: fpA's into:mcp (open) and its sub-agent s03's fpB (OK), both under s02.
      id: 'F27-session-tree',
      route: 'GET /api/v1/sessions/:sessionId/secrets',
      actor: 'owner',
      params: { sessionId: '@s02.sessionId' },
      expect: {
        status: 200,
        minRows: 2,
        bodyMatches: { status: 'scanned', openCount: 1, okCount: 1 },
      },
      read: {
        sql: SESSION_FINDINGS_SQL,
        args: ['@owner.id', '@s02.id'],
        path: 'findings',
        shape: 'array',
        fields: SESSION_FINDING_FIELDS,
        strict: true,
      },
    },
    {
      // Admin › System › Secret scan card: counts only, no user / session / mask data.
      // The totals move while the drain runs, so only the stable part is matched here; the
      // counts are checked against the stand's DB in @S-SECRETS-01 step 16.
      id: 'F27-admin-secret-scan',
      route: 'GET /api/v1/admin/secret-scan',
      actor: 'admin',
      expect: { status: 200, bodyMatches: { ruleSetVersion: 4 } },
      noDb: true,
    },
    {
      id: 'F27-admin-secret-scan-member',
      route: 'GET /api/v1/admin/secret-scan',
      actor: 'member',
      expect: { status: 403 },
    },
    {
      // s04's transcript was never scanned.
      id: 'F27-session-pending',
      route: 'GET /api/v1/sessions/:sessionId/secrets',
      actor: 'owner',
      params: { sessionId: '@s04.sessionId' },
      expect: {
        status: 200,
        bodyMatches: {
          status: 'pending',
          openCount: 0,
          okCount: 0,
          findings: [],
        },
      },
      noDb: true,
    },
    {
      id: 'F27-session-not-owner',
      route: 'GET /api/v1/sessions/:sessionId/secrets',
      actor: 'member',
      params: { sessionId: '@s01.sessionId' },
      expect: { status: 404 },
    },
    {
      id: 'F27-session-admin',
      route: 'GET /api/v1/sessions/:sessionId/secrets',
      actor: 'admin',
      params: { sessionId: '@s01.sessionId' },
      expect: { status: 404 },
    },

    // --- team aggregates ---
    {
      id: 'F27-team-aggregates-member',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'member',
      params: { teamId: '@T1.id' },
      expect: {
        status: 200,
        minRows: 5,
        bodyMatches: { perPerson: undefined },
      },
      read: {
        sql: TEAM_ROWS_SQL,
        args: ['@T1.id'],
        path: 'rows',
        shape: 'array',
        fields: {
          ruleId: 'rule_id',
          source: 'source',
          findings: { col: 'findings', as: 'number' },
          distinctSecrets: { col: 'distinct_secrets', as: 'number' },
          markedOk: { col: 'marked_ok', as: 'number' },
          people: { col: 'people', as: 'number' },
        },
        strict: true,
      },
    },
    {
      id: 'F27-team-aggregates-owner',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'owner',
      params: { teamId: '@T1.id' },
      expect: { status: 200, minRows: 2 },
      read: {
        sql: TEAM_PEOPLE_SQL,
        args: ['@T1.id'],
        path: 'perPerson',
        shape: 'array',
        fields: {
          userId: { col: 'user_id', as: 'number' },
          displayName: 'display_name',
          findings: { col: 'findings', as: 'number' },
          distinctSecrets: { col: 'distinct_secrets', as: 'number' },
          markedOk: { col: 'marked_ok', as: 'number' },
        },
        strict: true,
      },
    },
    {
      // 2026-12-09: in a restricted team the owner and the managers get the aggregates and the
      // per-person table (it was 404 for everyone).
      id: 'F27-team-aggregates-restricted-owner',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'owner',
      params: { teamId: '@T2.id' },
      expect: { status: 200, minRows: 6 },
      read: {
        sql: TEAM_PEOPLE_SQL,
        args: ['@T2.id'],
        path: 'perPerson',
        shape: 'array',
        fields: {
          userId: { col: 'user_id', as: 'number' },
          displayName: 'display_name',
          findings: { col: 'findings', as: 'number' },
          distinctSecrets: { col: 'distinct_secrets', as: 'number' },
          markedOk: { col: 'marked_ok', as: 'number' },
        },
        strict: true,
      },
    },
    {
      id: 'F27-team-aggregates-restricted-manager',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'manager',
      params: { teamId: '@T2.id' },
      expect: { status: 200 },
      sameExpectedAs: 'F27-team-aggregates-restricted-owner',
    },
    {
      // An ADLC trainer without the manager flag, and a plain member, still get 404.
      id: 'F27-team-aggregates-restricted-trainer',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'trainer',
      params: { teamId: '@T2.id' },
      expect: { status: 404 },
    },
    {
      id: 'F27-team-aggregates-restricted-member',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'member',
      params: { teamId: '@T2.id' },
      expect: { status: 404 },
    },
    {
      id: 'F27-team-aggregates-admin',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'admin',
      params: { teamId: '@T1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F27-team-aggregates-outsider',
      route: 'GET /api/v1/teams/:teamId/secrets/aggregates',
      actor: 'outsider',
      params: { teamId: '@T1.id' },
      expect: { status: 404 },
    },

    // --- team patterns ---
    {
      // Members read; T1 has no version row yet (0). Rescan: the five scanned transcripts of
      // T1's members in its repositories (s01, s02, s03's two, s06), all done.
      id: 'F27-patterns-list',
      route: 'GET /api/v1/teams/:teamId/secret-patterns',
      actor: 'member',
      params: { teamId: '@T1.id' },
      expect: {
        status: 200,
        minRows: 2,
        bodyMatches: { version: 0, rescan: { done: 5, total: 5 } },
      },
      read: {
        sql: PATTERNS_SQL,
        args: ['@T1.id'],
        path: 'patterns',
        shape: 'array',
        fields: {
          id: { col: 'id', as: 'number' },
          name: 'name',
          regex: 'regex',
          severity: 'severity',
          examplesMatch: { col: 'examples_match', as: 'json' },
          examplesNoMatch: { col: 'examples_no_match', as: 'json' },
          disabledReason: 'disabled_reason',
          updatedAt: { col: 'updated_at', as: 'iso' },
        },
        strict: true,
      },
    },
    {
      id: 'F27-patterns-list-outsider',
      route: 'GET /api/v1/teams/:teamId/secret-patterns',
      actor: 'outsider',
      params: { teamId: '@T1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F27-pattern-test',
      route: 'POST /api/v1/teams/:teamId/secret-patterns/test',
      actor: 'owner',
      params: { teamId: '@T1.id' },
      body: VALID_PATTERN,
      expect: {
        status: 200,
        bodyMatches: {
          ok: true,
          results: [
            {
              example: 'key DUNE-7QX2M9KD4P end',
              expected: 'match',
              matched: true,
              mask: 'DUNE…4P (len 15)',
            },
            {
              example: 'DUNE-12',
              expected: 'no-match',
              matched: false,
              mask: null,
            },
          ],
        },
      },
      noDb: true,
    },
    {
      id: 'F27-pattern-test-unsafe',
      route: 'POST /api/v1/teams/:teamId/secret-patterns/test',
      actor: 'owner',
      params: { teamId: '@T1.id' },
      body: { ...VALID_PATTERN, regex: '(DUNE+)+X' },
      expect: {
        status: 200,
        bodyMatches: { ok: false, error: 'nested-quantifier', results: [] },
      },
      noDb: true,
    },
    {
      // 2026-12-09: a manager writes the team's patterns like the owner...
      id: 'F27-pattern-test-manager',
      route: 'POST /api/v1/teams/:teamId/secret-patterns/test',
      actor: 'manager',
      params: { teamId: '@T2.id' },
      body: VALID_PATTERN,
      expect: { status: 200 },
      sameExpectedAs: 'F27-pattern-test',
    },
    {
      // ...an ADLC trainer without the manager flag gets the plain member's 404.
      id: 'F27-pattern-test-trainer',
      route: 'POST /api/v1/teams/:teamId/secret-patterns/test',
      actor: 'trainer',
      params: { teamId: '@T2.id' },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      id: 'F27-pattern-create-manager',
      route: 'POST /api/v1/teams/:teamId/secret-patterns',
      actor: 'manager',
      params: { teamId: '@T2.id' },
      body: VALID_PATTERN,
      expect: { status: 201, bodyMatches: { version: 1 } },
      settle: SCAN_SETTLED,
      write: {
        watch: ['team_secret_patterns', 'team_secret_pattern_versions'],
        derived: SCAN_TABLES,
        delta: {
          inserted: [
            {
              table: 'team_secret_patterns',
              where: `name = 'Dune key'`,
              check: [
                'id = $id',
                'team_id = @T2.id',
                'created_by = @manager.id',
              ],
            },
            {
              table: 'team_secret_pattern_versions',
              where: 'team_id = @T2.id',
              check: ['version = 1'],
            },
          ],
        },
      },
    },
    {
      id: 'F27-pattern-test-member',
      route: 'POST /api/v1/teams/:teamId/secret-patterns/test',
      actor: 'member',
      params: { teamId: '@T1.id' },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      // Version 0 -> 1; T1's members' scanned transcripts in its repositories are re-scanned.
      id: 'F27-pattern-create',
      route: 'POST /api/v1/teams/:teamId/secret-patterns',
      actor: 'owner',
      params: { teamId: '@T1.id' },
      body: VALID_PATTERN,
      expect: { status: 201, bodyMatches: { version: 1 } },
      settle: SCAN_SETTLED,
      write: {
        watch: ['team_secret_patterns', 'team_secret_pattern_versions'],
        derived: SCAN_TABLES,
        delta: {
          inserted: [
            {
              table: 'team_secret_patterns',
              where: `name = 'Dune key'`,
              check: [
                'id = $id',
                'team_id = @T1.id',
                'created_by = @owner.id',
                `severity = 'high'`,
                'disabled_reason IS NULL',
              ],
            },
            {
              table: 'team_secret_pattern_versions',
              where: 'team_id = @T1.id',
              check: ['version = 1'],
            },
          ],
        },
      },
    },
    {
      id: 'F27-pattern-create-unsafe',
      route: 'POST /api/v1/teams/:teamId/secret-patterns',
      actor: 'owner',
      params: { teamId: '@T1.id' },
      body: { ...VALID_PATTERN, regex: '(DUNE+)+X' },
      expect: {
        status: 400,
        bodyMatches: { error: 'nested-quantifier', results: [] },
      },
    },
    {
      // An example that the regex does not match: 400 with the per-example results.
      id: 'F27-pattern-create-example-fails',
      route: 'POST /api/v1/teams/:teamId/secret-patterns',
      actor: 'owner',
      params: { teamId: '@T1.id' },
      body: { ...VALID_PATTERN, examplesMatch: ['no key here'] },
      expect: { status: 400, bodyMatches: { error: 'example-failed' } },
    },
    {
      id: 'F27-pattern-create-member',
      route: 'POST /api/v1/teams/:teamId/secret-patterns',
      actor: 'member',
      params: { teamId: '@T1.id' },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      // Saving the time-limited pattern again clears its disabled reason.
      id: 'F27-pattern-update',
      route: 'PUT /api/v1/teams/:teamId/secret-patterns/:patternId',
      actor: 'owner',
      params: { teamId: '@T1.id', patternId: '@patternDisabled.id' },
      body: {
        name: WORLD_V1_SECRETS.patternDisabled.name,
        regex: 'SCH-[a-z]{8}',
        severity: 'medium',
        examplesMatch: ['code SCH-qwrtzpld'],
      },
      expect: { status: 200, bodyMatches: { id: 2, version: 1 } },
      settle: SCAN_SETTLED,
      write: {
        watch: ['team_secret_patterns', 'team_secret_pattern_versions'],
        derived: SCAN_TABLES,
        delta: {
          updated: [
            {
              table: 'team_secret_patterns',
              where: 'id = @patternDisabled.id',
              changed: {
                disabled_reason: null,
                examples_match: ['code SCH-qwrtzpld'],
              },
              anyChange: ['updated_at'],
            },
          ],
          inserted: [
            {
              table: 'team_secret_pattern_versions',
              where: 'team_id = @T1.id',
              check: ['version = 1'],
            },
          ],
        },
      },
    },
    {
      id: 'F27-pattern-update-unknown',
      route: 'PUT /api/v1/teams/:teamId/secret-patterns/:patternId',
      actor: 'owner',
      params: { teamId: '@T1.id', patternId: 999 },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      id: 'F27-pattern-delete',
      route: 'DELETE /api/v1/teams/:teamId/secret-patterns/:patternId',
      actor: 'owner',
      params: { teamId: '@T1.id', patternId: '@patternActive.id' },
      expect: { status: 204 },
      settle: SCAN_SETTLED,
      write: {
        watch: ['team_secret_patterns', 'team_secret_pattern_versions'],
        derived: SCAN_TABLES,
        delta: {
          deleted: [
            { table: 'team_secret_patterns', where: 'id = @patternActive.id' },
          ],
          inserted: [
            {
              table: 'team_secret_pattern_versions',
              where: 'team_id = @T1.id',
              check: ['version = 1'],
            },
          ],
        },
      },
    },
    {
      id: 'F27-pattern-delete-member',
      route: 'DELETE /api/v1/teams/:teamId/secret-patterns/:patternId',
      actor: 'member',
      params: { teamId: '@T1.id', patternId: '@patternActive.id' },
      expect: { status: 404 },
    },

    // --- repository patterns (2026-12-08 secret-settings-layout) ---
    {
      // The owner's own pattern on Rdesert; no team holds Rdesert, so no team patterns apply.
      id: 'F27-repo-patterns-list',
      route: 'GET /api/v1/repositories/:repoId/secret-patterns',
      actor: 'owner',
      params: { repoId: '@Rdesert.id' },
      expect: { status: 200, bodyMatches: { canEdit: true } },
      read: {
        sql: REPO_PATTERNS_SQL,
        args: ['@owner.id', RDESERT_URL],
        path: 'patterns',
        shape: 'array',
        fields: {
          id: { col: 'id', as: 'number' },
          name: 'name',
          regex: 'regex',
          severity: 'severity',
          examplesMatch: { col: 'examples_match', as: 'json' },
          examplesNoMatch: { col: 'examples_no_match', as: 'json' },
          disabledReason: 'disabled_reason',
          updatedAt: { col: 'updated_at', as: 'iso' },
        },
        strict: true,
      },
    },
    {
      // R1 in T1: the owner has no R1 patterns; T1's two patterns apply (the owner is a member).
      id: 'F27-repo-patterns-team-inherited',
      route: 'GET /api/v1/repositories/:repoId/secret-patterns',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 200, bodyMatches: { canEdit: false, patterns: [] } },
      read: {
        sql: `SELECT p.team_id, t.name AS team_name, p.name, p.regex, p.severity,
                     p.disabled_reason
                FROM team_secret_patterns p JOIN teams t ON t.id = p.team_id
               WHERE p.team_id = $1
               ORDER BY p.id`,
        args: ['@T1.id'],
        path: 'teamPatterns',
        shape: 'array',
        fields: {
          teamId: { col: 'team_id', as: 'number' },
          teamName: 'team_name',
          name: 'name',
          regex: 'regex',
          severity: 'severity',
          disabledReason: 'disabled_reason',
        },
        strict: true,
      },
    },
    {
      id: 'F27-repo-patterns-outsider',
      route: 'GET /api/v1/repositories/:repoId/secret-patterns',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F27-repo-pattern-test',
      route: 'POST /api/v1/repositories/:repoId/secret-patterns/test',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: VALID_PATTERN,
      expect: { status: 200, bodyMatches: { ok: true } },
      noDb: true,
    },
    {
      // Without a team the member does not own R1.
      id: 'F27-repo-pattern-test-member',
      route: 'POST /api/v1/repositories/:repoId/secret-patterns/test',
      actor: 'member',
      params: { repoId: '@R1.id' },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      // A pattern for R1; the owner's scanned R1 transcripts are re-scanned.
      id: 'F27-repo-pattern-create',
      route: 'POST /api/v1/repositories/:repoId/secret-patterns',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: VALID_PATTERN,
      expect: { status: 201 },
      settle: SCAN_SETTLED,
      write: {
        watch: ['repo_secret_patterns'],
        derived: SCAN_TABLES,
        delta: {
          inserted: [
            {
              table: 'repo_secret_patterns',
              where: `name = 'Dune key'`,
              check: [
                'id = $id',
                'user_id = @owner.id',
                `repo_url = '${R1_URL}'`,
                `severity = 'high'`,
                'disabled_reason IS NULL',
              ],
            },
          ],
        },
      },
    },
    {
      id: 'F27-repo-pattern-create-duplicate',
      route: 'POST /api/v1/repositories/:repoId/secret-patterns',
      actor: 'owner',
      params: { repoId: '@Rdesert.id' },
      body: { ...VALID_PATTERN, name: WORLD_V1_SECRETS.repoPattern.name },
      expect: { status: 400, bodyMatches: { error: 'duplicate-name' } },
    },
    {
      id: 'F27-repo-pattern-create-member',
      route: 'POST /api/v1/repositories/:repoId/secret-patterns',
      actor: 'member',
      params: { repoId: '@R1.id' },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      // Rdesert's sessions hold no scan state, so nothing is re-scanned.
      id: 'F27-repo-pattern-update',
      route: 'PUT /api/v1/repositories/:repoId/secret-patterns/:patternId',
      actor: 'owner',
      params: { repoId: '@Rdesert.id', patternId: '@repoPattern.id' },
      body: {
        name: WORLD_V1_SECRETS.repoPattern.name,
        regex: 'SPX-[0-9]{8}',
        severity: 'critical',
        examplesMatch: ['permit SPX-20260120'],
      },
      expect: { status: 200, bodyMatches: { id: 1 } },
      write: {
        watch: ['repo_secret_patterns', 'secret_scan_state'],
        delta: {
          updated: [
            {
              table: 'repo_secret_patterns',
              where: 'id = @repoPattern.id',
              changed: { severity: 'critical' },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      id: 'F27-repo-pattern-update-unknown',
      route: 'PUT /api/v1/repositories/:repoId/secret-patterns/:patternId',
      actor: 'owner',
      params: { repoId: '@R1.id', patternId: '@repoPattern.id' },
      body: VALID_PATTERN,
      expect: { status: 404 },
    },
    {
      id: 'F27-repo-pattern-delete',
      route: 'DELETE /api/v1/repositories/:repoId/secret-patterns/:patternId',
      actor: 'owner',
      params: { repoId: '@Rdesert.id', patternId: '@repoPattern.id' },
      expect: { status: 204 },
      write: {
        watch: ['repo_secret_patterns', 'secret_scan_state'],
        delta: {
          deleted: [
            { table: 'repo_secret_patterns', where: 'id = @repoPattern.id' },
          ],
        },
      },
    },
    {
      id: 'F27-repo-pattern-delete-member',
      route: 'DELETE /api/v1/repositories/:repoId/secret-patterns/:patternId',
      actor: 'member',
      params: { repoId: '@Rdesert.id', patternId: '@repoPattern.id' },
      expect: { status: 404 },
    },
  ],
};
