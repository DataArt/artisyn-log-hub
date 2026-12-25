// F12 — teams: repositories (docs/qaa-overview/scenarios/05 §F12). A team repository is a URL
// (`team_repositories.repo_url`); per-user `repositories` rows carry the data.
import type { Actor, CallCase, ContractFamily } from '../types';
import { failedRulesRunSql, sessionRuleStateSql } from './oracle-sql';

// --- session rules of a link (2026-12-22-team-repo-tag-subset) -------------------------------

const RULES = '/api/v1/teams/:teamId/repositories/:linkId/session-rules';
const T1_R1 = { teamId: '@T1.id', linkId: 1 };
const T2_R1 = { teamId: '@T2.id', linkId: 2 };
const RULE_TABLES = [
  'team_repositories',
  'team_repository_session_rules',
  'team_repository_session_matches',
  'team_session_rules_queue',
];

const ALLOW_ALL = { defaultPolicy: 'allow', rules: [] };
/** Only s02 and s04 carry `feature=billing`; the `jira` tag of s06 comes from the hook settings. */
const BILLING = 'feature=billing or jira=ARR-6';
const DENY_BUT_BILLING = {
  defaultPolicy: 'deny',
  rules: [{ expression: BILLING }],
};

/** The routes under `session-rules`, each refused for everyone but the owner and the managers. */
const ruleRefusals: CallCase[] = (
  [
    ['put', `PUT ${RULES}`, ALLOW_ALL],
    ['preview', `POST ${RULES}/preview`, ALLOW_ALL],
    ['tag-values', `GET ${RULES}/tag-values`, undefined],
  ] as const
).flatMap(([name, route, body]) =>
  (
    [
      ['member', T1_R1, 403],
      ['trainer', T2_R1, 403],
      ['outsider', T1_R1, 404],
      ['admin', T1_R1, 404],
      ['anon', T1_R1, 401],
      // The link belongs to the other team of the owner.
      ['owner', { teamId: '@T1.id', linkId: 2 }, 404],
    ] satisfies [Actor, CallCase['params'], number][]
  ).map(([actor, params, status]) => ({
    id: `F12-session-rules-${name}-refused-${actor}`,
    route,
    actor,
    params,
    ...(body ? { body } : {}),
    expect: { status },
  })),
);

const sessionRulesCases: CallCase[] = [
  {
    // T1's link of R1 shows only the checked sessions a rule matches; T1's other links stay as they
    // are. The failed run has not reached s02, so s01 alone is counted (its artisyn and claude log).
    id: 'F12-list-filtered',
    route: 'GET /api/v1/teams/:teamId/repositories',
    actor: 'member',
    params: { teamId: '@T1.id' },
    arrange: {
      sql:
        sessionRuleStateSql(1, 'deny', 'feature=checkout', [
          [1, [{ key: 'feature', value: 'checkout' }]],
          [2, [{ key: 'feature', value: 'checkout' }]],
        ]) + failedRulesRunSql(1, 1),
    },
    expect: { status: 200, minRows: 3 },
    read: {
      sql: `SELECT * FROM (VALUES
               (1, '{"defaultPolicy":"deny","status":"failed",
                     "rules":[{"id":901,"expression":"feature=checkout"}]}'::jsonb,
                (SELECT count(*) FROM logs WHERE session_id = 1)),
               (3, '{"defaultPolicy":"allow","status":"applied","rules":[]}'::jsonb, 0),
               (4, '{"defaultPolicy":"allow","status":"applied","rules":[]}'::jsonb,
                (SELECT count(*) FROM logs WHERE session_id = 9))
             ) AS g(id, rules, log_count)`,
      shape: 'array',
      sortBy: 'id',
      fields: {
        id: 'id',
        sessionRules: { col: 'rules', as: 'json' },
        sessionCount: { col: 'log_count', as: 'number' },
      },
    },
  },
  {
    // The answer is made when the rules are saved; the check of the sessions follows it. The stand
    // runs that check before it answers, so the matches are there and the queue is empty again.
    id: 'F12-session-rules-put',
    route: `PUT ${RULES}`,
    actor: 'owner',
    params: T1_R1,
    body: DENY_BUT_BILLING,
    expect: {
      status: 200,
      bodyMatches: { defaultPolicy: 'deny', status: 'applying' },
    },
    write: {
      watch: RULE_TABLES,
      delta: {
        updated: [
          {
            table: 'team_repositories',
            where: 'id = 1',
            changed: { session_policy: 'deny' },
          },
        ],
        inserted: [
          {
            table: 'team_repository_session_rules',
            where: 'id > 1000',
            check: [
              'team_repository_id = 1',
              'position = 0',
              `expression = '${BILLING}'`,
              `$rules::jsonb = jsonb_build_array(jsonb_build_object('id', id, 'expression', expression))`,
            ],
          },
          {
            table: 'team_repository_session_matches',
            where: 'session_id IN (@s02.id, @s04.id)',
            count: 2,
            check: [
              'team_repository_id = 1',
              'rule_id > 1000',
              `matched_tags = '[{"key":"feature","value":"billing"}]'`,
            ],
          },
        ],
      },
    },
  },
  {
    // Equal rules change nothing: the rule keeps its id and nothing is checked again.
    id: 'F12-session-rules-put-same',
    route: `PUT ${RULES}`,
    actor: 'owner',
    params: T1_R1,
    arrange: {
      sql: sessionRuleStateSql(1, 'deny', BILLING, [
        [2, [{ key: 'feature', value: 'billing' }]],
      ]),
    },
    body: DENY_BUT_BILLING,
    expect: {
      status: 200,
      bodyMatches: {
        defaultPolicy: 'deny',
        rules: [{ id: 901, expression: BILLING }],
        status: 'applied',
      },
    },
    noDb: true,
  },
  {
    // Back to "allow all": the rule and its match go, and there is nothing to check.
    id: 'F12-session-rules-put-manager-clear',
    route: `PUT ${RULES}`,
    actor: 'manager',
    params: T2_R1,
    arrange: {
      sql:
        sessionRuleStateSql(2, 'deny', BILLING, [
          [2, [{ key: 'feature', value: 'billing' }]],
        ]) + failedRulesRunSql(2, 2),
    },
    body: ALLOW_ALL,
    expect: { status: 200, bodyMatches: { ...ALLOW_ALL, status: 'applied' } },
    write: {
      watch: RULE_TABLES,
      delta: {
        updated: [
          {
            table: 'team_repositories',
            where: 'id = 2',
            changed: { session_policy: 'allow' },
          },
        ],
        deleted: [
          { table: 'team_repository_session_rules', where: 'id = 902' },
          { table: 'team_repository_session_matches', where: 'rule_id = 902' },
          {
            table: 'team_session_rules_queue',
            where: 'team_repository_id = 2',
          },
        ],
      },
    },
  },
  ...(
    [
      ['put', `PUT ${RULES}`],
      ['preview', `POST ${RULES}/preview`],
    ] as const
  ).flatMap(([name, route]): CallCase[] => [
    {
      // Which rule is wrong and at which character, both from 0.
      id: `F12-session-rules-${name}-invalid`,
      route,
      actor: 'owner',
      params: T1_R1,
      body: {
        defaultPolicy: 'allow',
        rules: [{ expression: 'feature=*' }, { expression: 'env=dev or not' }],
      },
      expect: { status: 400, bodyMatches: { ruleIndex: 1, position: 14 } },
    },
    {
      id: `F12-session-rules-${name}-bad-policy`,
      route,
      actor: 'owner',
      params: T1_R1,
      body: { defaultPolicy: 'some', rules: [] },
      expect: { status: 400 },
    },
  ]),
  {
    // The current members' s01, s02 and s06 are moved into the last 30 days, s04 stays older. The
    // deny rule matches s02; s06 has a tag from the hook settings only, so it counts as untagged. The
    // saved "deny all" and the member's missing disclosure in T2 play no part.
    id: 'F12-session-rules-preview',
    route: `POST ${RULES}/preview`,
    actor: 'manager',
    params: T2_R1,
    arrange: {
      sql: `UPDATE team_repositories SET session_policy = 'deny' WHERE id = 2;
            UPDATE logs SET start_time = now() - interval '2 days', end_time = now() - interval '1 day'
             WHERE session_id IN (1, 2, 6);`,
    },
    body: { defaultPolicy: 'allow', rules: [{ expression: BILLING }] },
    expect: {
      status: 200,
      bodyMatches: { total: 3, visible: 2, visibleUntagged: 1 },
    },
    noDb: true,
  },
  {
    // Only OTEL tags are offered, also those of sessions the saved rules hide.
    id: 'F12-session-rules-tag-values',
    route: `GET ${RULES}/tag-values`,
    actor: 'manager',
    params: T2_R1,
    arrange: {
      sql: `UPDATE team_repositories SET session_policy = 'deny' WHERE id = 2;`,
    },
    expect: {
      status: 200,
      minRows: 3,
      bodyMatches: {
        ignoredKeyPrefixes: [
          'artisyn.',
          'service.',
          'telemetry.',
          'host.',
          'os.',
          'process.',
          'anthropic.',
          'wsl.',
          'user.',
          'session.',
          'organization.',
          'terminal.',
          'deployment.',
          'k8s.',
          'cloud.',
          'container.',
          'device.',
          'faas.',
          'aws.',
          'gcp.',
          'azure.',
        ],
        maxKeyLength: 64,
        maxValueLength: 256,
      },
    },
    read: {
      sql: `SELECT v.key, jsonb_agg(jsonb_build_object('value', v.value, 'sessionCount', v.n)
                                    ORDER BY v.n DESC, v.value) AS entries
              FROM (SELECT st.key, st.value, count(*) AS n
                      FROM session_tags st
                     WHERE st.source = 'otel'
                       AND st.session_id IN (1, 2, 4, 6)
                     GROUP BY st.key, st.value) v
             GROUP BY v.key`,
      shape: 'map',
      path: 'tags',
      mapKey: 'key',
      mapValue: { col: 'entries', as: 'json' },
    },
  },
  ...ruleRefusals,
];

export const f12TeamRepos: ContractFamily = {
  id: 'F12',
  name: 'team-repos',
  cases: [
    {
      // repositoryId: the lowest id among the members' own rows for that URL.
      // sessionCount: KNOWN DISCREPANCY, pinned as the code behaves today — it is
      // countDistinct(log_repositories.log_id), i.e. the number of LOGS of the members in that
      // repository, not of sessions (R1 for T1: 6 sessions, 10 logs). Reported with chunk 23.
      id: 'F12-list',
      route: 'GET /api/v1/teams/:teamId/repositories',
      actor: 'member',
      params: { teamId: '@T1.id' },
      expect: { status: 200, minRows: 2 },
      read: {
        sql: `SELECT tr.id, tr.team_id, tr.repo_url, tr.added_at,
                     (SELECT min(r.id) FROM repositories r
                       WHERE r.repo_url = tr.repo_url
                         AND r.user_id IN (SELECT user_id FROM team_members WHERE team_id = tr.team_id))
                       AS repository_id,
                     (SELECT count(*) FROM log_repositories lr
                       WHERE lr.repo_id IN (SELECT r.id FROM repositories r
                                             WHERE r.repo_url = tr.repo_url
                                               AND r.user_id IN (SELECT user_id FROM team_members
                                                                  WHERE team_id = tr.team_id)))
                       AS log_count,
                     EXISTS (SELECT 1 FROM team_repo_recompute_queue q
                              WHERE q.team_repository_id = tr.id
                                AND q.status IN ('pending', 'processing'))
                       AS recompute_pending,
                     '{"defaultPolicy":"allow","rules":[],"status":"applied"}'::jsonb
                       AS session_rules
                FROM team_repositories tr
               WHERE tr.team_id = $1
               ORDER BY tr.repo_url`,
        args: ['@T1.id'],
        shape: 'array',
        fields: {
          id: 'id',
          teamId: 'team_id',
          repoUrl: 'repo_url',
          addedAt: { col: 'added_at', as: 'iso' },
          repositoryId: 'repository_id',
          sessionCount: { col: 'log_count', as: 'number' },
          recomputePending: 'recompute_pending',
          sessionRules: { col: 'session_rules', as: 'json' },
        },
        strict: true,
      },
    },
    {
      id: 'F12-list-outsider',
      route: 'GET /api/v1/teams/:teamId/repositories',
      actor: 'outsider',
      params: { teamId: '@T1.id' },
      expect: { status: 404 },
    },
    {
      // The URL is normalised (`.git` dropped) before it is stored, and the new link gets its
      // single team_repo_config seeded (the owner has no personal config there → the default).
      id: 'F12-add',
      route: 'POST /api/v1/teams/:teamId/repositories',
      actor: 'owner',
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'https://github.com/arrakis/empty-sietch.git' },
      expect: { status: 201 },
      write: {
        watch: [
          'team_repositories',
          'repositories',
          'repo_config',
          'team_repo_config',
        ],
        delta: {
          inserted: [
            {
              table: 'team_repositories',
              where: 'team_id = @T2.id AND id > 1000',
              check: [`repo_url = 'https://github.com/arrakis/empty-sietch'`],
            },
            {
              table: 'team_repo_config',
              where: 'team_repository_id > 1000',
              check: [`config -> 'fileCategories' -> 0 ->> 'name' = 'docs'`],
            },
          ],
        },
      },
    },
    {
      // FR-3: a URL no current member of T2 has uploaded data for (R3 is the outsider's) cannot
      // be linked — a team owner cannot pull a stranger's repository in by typing its URL.
      id: 'F12-add-foreign-url',
      route: 'POST /api/v1/teams/:teamId/repositories',
      actor: 'owner',
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'https://github.com/harkonnen/foreign' },
      expect: { status: 409 },
    },
    {
      // 2026-12-09: a manager links a repository like the owner (TeamManagerGuard).
      id: 'F12-add-manager',
      route: 'POST /api/v1/teams/:teamId/repositories',
      actor: 'manager',
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'https://github.com/arrakis/empty-sietch' },
      expect: { status: 201 },
      write: {
        watch: [
          'team_repositories',
          'repositories',
          'repo_config',
          'team_repo_config',
        ],
        delta: {
          inserted: [
            {
              table: 'team_repositories',
              where: 'team_id = @T2.id AND id > 1000',
              check: [`repo_url = 'https://github.com/arrakis/empty-sietch'`],
            },
            {
              table: 'team_repo_config',
              where: 'team_repository_id > 1000',
            },
          ],
        },
      },
    },
    {
      // An ADLC trainer without the manager flag cannot link repositories.
      id: 'F12-add-trainer',
      route: 'POST /api/v1/teams/:teamId/repositories',
      actor: 'trainer',
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'https://github.com/arrakis/empty-sietch' },
      expect: { status: 403 },
    },
    {
      id: 'F12-add-member',
      route: 'POST /api/v1/teams/:teamId/repositories',
      actor: 'member',
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'https://github.com/arrakis/empty-sietch' },
      expect: { status: 403 },
    },
    {
      // Only the link goes; the repository rows and their data stay.
      id: 'F12-unlink',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId/link',
      actor: 'owner',
      params: { teamId: '@T1.id', repoId: 3 },
      expect: { status: 204 },
      write: {
        watch: ['team_repositories', 'repositories', 'logs'],
        delta: {
          deleted: [{ table: 'team_repositories', where: 'id = 3' }],
        },
      },
    },
    {
      // 2026-12-09: a manager unlinks T2's Rdesert (link id 5) like the owner; the data stays.
      id: 'F12-unlink-manager',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId/link',
      actor: 'manager',
      params: { teamId: '@T2.id', repoId: 5 },
      expect: { status: 204 },
      write: {
        watch: ['team_repositories', 'repositories', 'logs'],
        delta: {
          deleted: [{ table: 'team_repositories', where: 'id = 5' }],
        },
      },
    },
    {
      id: 'F12-unlink-trainer',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId/link',
      actor: 'trainer',
      params: { teamId: '@T2.id', repoId: 5 },
      expect: { status: 403 },
    },
    {
      // The same through the older remove route (unlink-only since 2026-12-04).
      id: 'F12-remove-manager',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'manager',
      params: { teamId: '@T2.id', repoId: 5 },
      expect: { status: 204 },
      write: {
        watch: [
          'team_repositories',
          'repositories',
          'logs',
          'log_repositories',
        ],
        delta: {
          deleted: [{ table: 'team_repositories', where: 'id = 5' }],
        },
      },
    },
    {
      id: 'F12-remove-trainer',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'trainer',
      params: { teamId: '@T2.id', repoId: 5 },
      expect: { status: 403 },
    },
    {
      id: 'F12-unlink-member',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId/link',
      actor: 'member',
      params: { teamId: '@T1.id', repoId: 3 },
      expect: { status: 403 },
    },
    {
      // 2026-12-04 public-deploy-hardening FR-4: the route is unlink-only now (same effect as
      // `…/link`). R2 is linked by no other team, yet its repository row stays: removing a link
      // never deletes a member's uploaded data.
      id: 'F12-remove',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'owner',
      params: { teamId: '@T1.id', repoId: 3 },
      expect: { status: 204 },
      write: {
        watch: [
          'team_repositories',
          'repositories',
          'logs',
          'log_repositories',
        ],
        delta: {
          deleted: [{ table: 'team_repositories', where: 'id = 3' }],
        },
      },
    },
    {
      // Another team still links R1's URL (T2), so removing it from T1 keeps the data.
      id: 'F12-remove-still-linked',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'owner',
      params: { teamId: '@T1.id', repoId: 1 },
      expect: { status: 204 },
      write: {
        watch: [
          'team_repositories',
          'repositories',
          'logs',
          'log_repositories',
          'team_repo_config',
          'team_repo_tool_monitor_config',
        ],
        delta: {
          deleted: [
            { table: 'team_repositories', where: 'id = 1' },
            // T1's config of R1 goes with its link by FK cascade.
            { table: 'team_repo_config', where: 'team_repository_id = 1' },
            // ...and so does T1's monitored-tools list of R1 (T-26).
            {
              table: 'team_repo_tool_monitor_config',
              where: 'team_repository_id = 1',
            },
          ],
        },
      },
    },
    {
      // 2026-12-04 public-deploy-hardening FR-4 (was DD-11, 05 §F12 chunk 13): T1 is Rorphan's
      // only link, and w1-s09-orphan lives only there, yet unlinking deletes no data any more —
      // the repository, its log, session s09 and the harness snapshot s09 is bound to all stay.
      id: 'F12-remove-orphaned-sessions',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'owner',
      params: { teamId: '@T1.id', repoId: 4 },
      expect: { status: 204 },
      write: {
        watch: [
          'team_repositories',
          'repositories',
          'logs',
          'log_repositories',
          'sessions',
          'harness_snapshots',
        ],
        delta: {
          deleted: [{ table: 'team_repositories', where: 'id = 4' }],
        },
      },
    },
    {
      id: 'F12-remove-outsider',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'outsider',
      params: { teamId: '@T1.id', repoId: 3 },
      expect: { status: 404 },
    },
    {
      // The admin role grants no data access (2026-10-21-private-repo-visibility). A non-member admin cannot read or change a team's links.
      id: 'F12-list-admin',
      route: 'GET /api/v1/teams/:teamId/repositories',
      actor: 'admin',
      params: { teamId: '@T1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F12-unlink-admin',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId/link',
      actor: 'admin',
      params: { teamId: '@T1.id', repoId: 3 },
      expect: { status: 404 },
    },
    {
      id: 'F12-remove-admin',
      route: 'DELETE /api/v1/teams/:teamId/repositories/:repoId',
      actor: 'admin',
      params: { teamId: '@T1.id', repoId: 3 },
      expect: { status: 404 },
    },
    ...sessionRulesCases,
  ],
};
