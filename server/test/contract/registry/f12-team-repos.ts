// F12 — teams: repositories (docs/qaa-overview/scenarios/05 §F12). A team repository is a URL
// (`team_repositories.repo_url`); per-user `repositories` rows carry the data.
import type { ContractFamily } from '../types';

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
                       AS recompute_pending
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
  ],
};
