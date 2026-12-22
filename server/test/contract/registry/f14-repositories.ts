// F14 — repositories: list, card, settings, hook state (docs/qaa-overview/scenarios/05 §F14).
//
// Access ("scope"): the repository's owner; a user whose logs are linked to it; with `?teamId=`
// a member of a team that links the URL. Anyone else gets 404, the same answer as an unknown id
// (2026-12-04 public-deploy-hardening FR-6: a foreign id must not be told apart from a missing
// one). Values computed from the latest-hook-version baseline (latestVersion, outdated) depend on
// the checkout's build state and are not compared. FR-28: that baseline is the bundled
// `installer-version.json` only; a stale `latest-hook-version.json` (once written by the
// installer route from an anonymous `?v=`) is ignored — see F14-hook-state and @S-HOOK-09.
import type { ContractFamily } from '../types';
import { listedRootsSql } from './oracle-sql';

/** The team layer of R1's config in world-v1 (T1's team_repo_config row, link id 1). */
const R1_TEAM_CONFIG = {
  fileCategories: [{ name: 'Source', patterns: ['^src/'] }],
  highCacheCreationThreshold: 50000,
  turnEndCostAdvisor: { enabled: true, minSessionCostUsd: 1 },
  sessionAttribution: {
    enabled: true,
    attributes: [
      {
        key: 'ticket',
        label: 'Ticket',
        type: 'string',
        prompt: 'Which ticket is this session about?',
      },
    ],
  },
};

/** The owner's personal layer of R1 in world-v1 (repo_config). */
const R1_OWNER_CONFIG = {
  fileCategories: [{ name: 'Docs', patterns: ['^docs/'] }],
};

/**
 * Settings oracle: the team layer of team_repositories link $3 (team_repo_config) and the
 * caller's ($2) personal layer for the URL of repository $1 (repo_config, lowest repo_id).
 */
const F14_SETTINGS_SQL = `SELECT
    (SELECT config FROM team_repo_config WHERE team_repository_id = $3) AS team_config,
    (SELECT rc.config FROM repo_config rc
       JOIN repositories r ON r.id = rc.repo_id
      WHERE r.repo_url = (SELECT repo_url FROM repositories WHERE id = $1)
        AND rc.user_id = $2
      ORDER BY rc.repo_id
      LIMIT 1) AS user_config`;

export const f14Repositories: ContractFamily = {
  id: 'F14',
  name: 'repositories',
  cases: [
    {
      // Own rows plus rows the caller's logs are linked to; R2 has no logs and still shows.
      id: 'F14-list',
      route: 'GET /api/v1/repositories',
      actor: 'owner',
      expect: { status: 200, minRows: 2 },
      read: {
        sql: `SELECT r.id, r.repo_url FROM repositories r
               WHERE r.user_id = $1
                  OR EXISTS (SELECT 1 FROM log_repositories lr JOIN logs l ON l.id = lr.log_id
                              WHERE lr.repo_id = r.id AND l.user_id = $1)
               ORDER BY r.repo_url, r.id`,
        args: ['@owner.id'],
        shape: 'array',
        fields: { id: 'id', repoUrl: 'repo_url' },
        strict: true,
      },
    },
    {
      id: 'F14-list-author',
      route: 'GET /api/v1/repositories',
      actor: 'author',
      expect: { status: 200, minRows: 1 },
      read: {
        sql: `SELECT r.id, r.repo_url FROM repositories r
               WHERE r.user_id = $1
                  OR EXISTS (SELECT 1 FROM log_repositories lr JOIN logs l ON l.id = lr.log_id
                              WHERE lr.repo_id = r.id AND l.user_id = $1)
               ORDER BY r.repo_url, r.id`,
        args: ['@author.id'],
        shape: 'array',
        fields: { id: 'id', repoUrl: 'repo_url' },
        strict: true,
      },
    },
    {
      // Folder → repoId (2026-12-19 vscode-extension): the raw SSH remote the hook would send
      // is normalised as ingest does (normalizeRepoUrl) and found among the caller's own rows.
      id: 'F14-lookup',
      route: 'GET /api/v1/repositories/lookup',
      actor: 'owner',
      query: { repo: 'git@github.com:arrakis/spice-harvester.git' },
      expect: { status: 200, bodyMatches: { repoId: '@R1.id' } },
      noDb: true,
    },
    {
      // Repository rows are per user: the author gets their own row for the same URL.
      id: 'F14-lookup-author',
      route: 'GET /api/v1/repositories/lookup',
      actor: 'author',
      query: { repo: 'https://github.com/arrakis/spice-harvester' },
      expect: { status: 200, bodyMatches: { repoId: '@R1author.id' } },
      noDb: true,
    },
    {
      // The list route's visibility: a URL the caller has no row or log for answers null.
      id: 'F14-lookup-outsider',
      route: 'GET /api/v1/repositories/lookup',
      actor: 'outsider',
      query: { repo: 'https://github.com/arrakis/spice-harvester' },
      expect: { status: 200, bodyMatches: { repoId: null } },
      noDb: true,
    },
    {
      id: 'F14-lookup-missing-repo',
      route: 'GET /api/v1/repositories/lookup',
      actor: 'owner',
      expect: { status: 400 },
    },
    {
      id: 'F14-lookup-anon',
      route: 'GET /api/v1/repositories/lookup',
      actor: 'anon',
      query: { repo: 'https://github.com/arrakis/spice-harvester' },
      expect: { status: 401 },
    },
    {
      // Repositories a hook has reported from. issueCount = recommendations + (outdated) +
      // (an error line in the log tail); R1 has one recommendation and a clean tail.
      id: 'F14-hooks',
      route: 'GET /api/v1/repositories/hooks',
      actor: 'owner',
      expect: { status: 200, minRows: 1 },
      read: {
        sql: `SELECT id, repo_url, hook_version,
                     jsonb_array_length(coalesce(hook_recommendations, '[]'::jsonb)) AS issue_count
                FROM repositories
               WHERE user_id = $1 AND hook_version IS NOT NULL
               ORDER BY repo_url`,
        args: ['@owner.id'],
        shape: 'array',
        fields: {
          id: 'id',
          repoUrl: 'repo_url',
          hookVersion: 'hook_version',
        },
        strict: true,
        // issueCount folds in `outdated` (see hook-state.service.ts computeIssueCount), which
        // itself depends on the checkout's build-state baseline (installer-version.json; FR-28:
        // never latest-hook-version.json) — not reproducible from the DB alone, so neither is
        // compared.
        ignore: ['outdated', 'issueCount'],
      },
    },
    {
      // Without ?teamId the card carries the caller's own (user-layer) config.
      id: 'F14-get',
      route: 'GET /api/v1/repositories/:repoId',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200 },
      read: {
        sql: `SELECT r.id, r.repo_url, c.config
                FROM repositories r
                LEFT JOIN repo_config c ON c.repo_id = r.id AND c.user_id = $2
               WHERE r.id = $1`,
        args: ['@R1.id', '@owner.id'],
        shape: 'object',
        fields: {
          id: 'id',
          repoUrl: 'repo_url',
          repoConfig: { col: 'config', as: 'json' },
        },
        strict: true,
      },
    },
    {
      id: 'F14-get-outsider',
      route: 'GET /api/v1/repositories/:repoId',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-get-unknown',
      route: 'GET /api/v1/repositories/:repoId',
      actor: 'owner',
      params: { repoId: 999 },
      expect: { status: 404 },
    },
    {
      id: 'F14-hook-state',
      route: 'GET /api/v1/repositories/:repoId/hook-state',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200 },
      read: {
        sql: `SELECT repo_url, hook_version, hook_last_activity, hook_log_tail,
                     hook_non_uploadable_logs, hook_recommendations
                FROM repositories WHERE id = $1`,
        args: ['@R1.id'],
        shape: 'object',
        fields: {
          repoUrl: 'repo_url',
          hookVersion: 'hook_version',
          lastActivity: { col: 'hook_last_activity', as: 'iso?' },
          logTail: { col: 'hook_log_tail', as: 'json' },
          nonUploadableLogs: { col: 'hook_non_uploadable_logs', as: 'json' },
          recommendations: { col: 'hook_recommendations', as: 'json' },
        },
        strict: true,
        ignore: ['latestVersion', 'outdated', 'errors'],
      },
    },
    {
      id: 'F14-hook-state-outsider',
      route: 'GET /api/v1/repositories/:repoId/hook-state',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      // The team layer verbatim from team_repo_config, the user layer from repo_config. The
      // effective config is a golden value, as the merge rule resolves it in personal view:
      // fileCategories from the user layer, sessionAttribution from the team layer (the team's
      // advisor/threshold keys do not reach it).
      id: 'F14-settings',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: {
        status: 200,
        bodyMatches: {
          teamId: 1,
          canEditTeamConfig: true,
          effectiveConfig: {
            fileCategories: [{ name: 'Docs', patterns: ['^docs/'] }],
            sessionAttribution: R1_TEAM_CONFIG.sessionAttribution,
          },
        },
      },
      read: {
        sql: F14_SETTINGS_SQL,
        args: ['@R1.id', '@owner.id', 1],
        shape: 'object',
        fields: {
          teamConfig: { col: 'team_config', as: 'json' },
          userConfig: { col: 'user_config', as: 'json' },
        },
      },
    },
    {
      // Team view: a T1 member (not its owner) reads the owner's R1 row through the team. The
      // effective config is T1's alone; userConfig is the member's own (none in world-v1).
      id: 'F14-settings-team',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: {
        status: 200,
        bodyMatches: {
          teamId: 1,
          canEditTeamConfig: false,
          effectiveConfig: R1_TEAM_CONFIG,
        },
      },
      read: {
        sql: F14_SETTINGS_SQL,
        args: ['@R1.id', '@member.id', 1],
        shape: 'object',
        fields: {
          teamConfig: { col: 'team_config', as: 'json' },
          userConfig: { col: 'user_config', as: 'json' },
        },
      },
    },
    {
      // 2026-12-09: T2's manager may edit T2's config of R1's URL (link id 2, no config yet).
      id: 'F14-settings-team-manager',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'manager',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T2.id' },
      expect: {
        status: 200,
        bodyMatches: { teamId: 2, canEditTeamConfig: true },
      },
      read: {
        sql: F14_SETTINGS_SQL,
        args: ['@R1.id', '@manager.id', 2],
        shape: 'object',
        fields: {
          teamConfig: { col: 'team_config', as: 'json' },
          userConfig: { col: 'user_config', as: 'json' },
        },
      },
    },
    {
      // An ADLC trainer without the manager flag reads it, but may not edit it.
      id: 'F14-settings-team-trainer',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'trainer',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T2.id' },
      expect: {
        status: 200,
        bodyMatches: { teamId: 2, canEditTeamConfig: false },
      },
      read: {
        sql: F14_SETTINGS_SQL,
        args: ['@R1.id', '@trainer.id', 2],
        shape: 'object',
        fields: {
          teamConfig: { col: 'team_config', as: 'json' },
          userConfig: { col: 'user_config', as: 'json' },
        },
      },
    },
    {
      id: 'F14-settings-team-outsider',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-settings-team-zero',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { teamId: 0 },
      expect: { status: 400 },
    },
    {
      id: 'F14-settings-outsider',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-put-team-settings',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: {
        config: { ...R1_TEAM_CONFIG, highCacheCreationThreshold: 80000 },
      },
      expect: { status: 200 },
      write: {
        watch: ['team_repo_config'],
        // A config change re-derives the per-session file categories and cache-creation causes.
        derived: ['session_file_stats', 'session_cause_stats'],
        delta: {
          updated: [
            {
              table: 'team_repo_config',
              where: 'team_repository_id = 1',
              changed: {
                config: {
                  ...R1_TEAM_CONFIG,
                  highCacheCreationThreshold: 80000,
                },
              },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      // Team view: T1's owner writes exactly T1's single config (link id 1).
      id: 'F14-put-team-settings-team',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      body: {
        config: { ...R1_TEAM_CONFIG, highCacheCreationThreshold: 90000 },
      },
      expect: { status: 200 },
      write: {
        watch: ['team_repo_config'],
        // A config change re-derives the per-session file categories and cache-creation causes.
        derived: ['session_file_stats', 'session_cause_stats'],
        delta: {
          updated: [
            {
              table: 'team_repo_config',
              where: 'team_repository_id = 1',
              changed: {
                config: {
                  ...R1_TEAM_CONFIG,
                  highCacheCreationThreshold: 90000,
                },
              },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      // 2026-12-09: T2's manager writes T2's first config of R1's URL (link id 2).
      id: 'F14-put-team-settings-team-manager',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'manager',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T2.id' },
      body: {
        config: { fileCategories: [{ name: 'Source', patterns: ['^src/'] }] },
      },
      expect: { status: 200, bodyMatches: { canEditTeamConfig: true } },
      write: {
        watch: ['team_repo_config'],
        // A config change re-derives the per-session file categories and cache-creation causes.
        derived: ['session_file_stats', 'session_cause_stats'],
        delta: {
          inserted: [
            {
              table: 'team_repo_config',
              where: 'team_repository_id = 2',
              check: [`config -> 'fileCategories' -> 0 ->> 'name' = 'Source'`],
            },
          ],
        },
      },
    },
    {
      id: 'F14-put-team-settings-team-trainer',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'trainer',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T2.id' },
      body: { config: R1_TEAM_CONFIG },
      expect: { status: 403 },
    },
    {
      // A T1 member who does not own T1 cannot write its config.
      id: 'F14-put-team-settings-team-member',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      body: { config: R1_TEAM_CONFIG },
      expect: { status: 403 },
    },
    {
      id: 'F14-put-user-settings',
      route: 'PUT /api/v1/repositories/:repoId/settings/user',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: {
        config: { fileCategories: [{ name: 'Tests', patterns: ['^test/'] }] },
      },
      expect: { status: 200 },
      write: {
        watch: ['repo_config'],
        keys: { repo_config: ['repo_id', 'user_id'] },
        // A config change re-derives the per-session file categories and cache-creation causes.
        derived: ['session_file_stats', 'session_cause_stats'],
        delta: {
          updated: [
            {
              table: 'repo_config',
              where: 'repo_id = @R1.id AND user_id = @owner.id',
              changed: {
                config: {
                  fileCategories: [{ name: 'Tests', patterns: ['^test/'] }],
                },
              },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      // `config: null` removes the user layer altogether; the team layer stays.
      id: 'F14-clear-user-settings',
      route: 'PUT /api/v1/repositories/:repoId/settings/user',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: { config: null },
      expect: { status: 200 },
      write: {
        watch: ['repo_config'],
        keys: { repo_config: ['repo_id', 'user_id'] },
        // A config change re-derives the per-session file categories and cache-creation causes.
        derived: ['session_file_stats', 'session_cause_stats'],
        delta: {
          deleted: [
            {
              table: 'repo_config',
              where: 'repo_id = @R1.id AND user_id = @owner.id',
            },
          ],
        },
      },
    },
    {
      // OKF tab minimal (2026-11-21, DD-16): `okf` is no longer a setting. A PUT body that
      // carries one is accepted, and the stored row keeps the `okf` it had — R1's owner layer
      // has none, so the key is dropped. The rest of the config is unchanged, so the save skips
      // the recompute: no derived table may change.
      id: 'F14-put-user-settings-okf',
      route: 'PUT /api/v1/repositories/:repoId/settings/user',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: {
        config: {
          ...R1_OWNER_CONFIG,
          okf: { routingMinSearches: 4, codeRoots: ['src', 'lib/'] },
        },
      },
      expect: {
        status: 200,
        bodyMatches: { userConfig: R1_OWNER_CONFIG },
      },
      write: {
        watch: ['repo_config'],
        keys: { repo_config: ['repo_id', 'user_id'] },
        delta: {
          updated: [
            {
              table: 'repo_config',
              where: 'repo_id = @R1.id AND user_id = @owner.id',
              changed: { config: R1_OWNER_CONFIG },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      // Team view: T1's owner sends an `okf` section with T1's config; the stored team layer
      // has none and keeps none (DD-16), and nothing is recomputed.
      id: 'F14-put-team-settings-okf',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      body: {
        config: { ...R1_TEAM_CONFIG, okf: { routingMinAgents: 2 } },
      },
      expect: {
        status: 200,
        bodyMatches: { teamConfig: R1_TEAM_CONFIG },
      },
      write: {
        watch: ['team_repo_config'],
        delta: {
          updated: [
            {
              table: 'team_repo_config',
              where: 'team_repository_id = 1',
              changed: { config: R1_TEAM_CONFIG },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      // DD-16: the section is not validated any more — a value that used to be a 400 (a count
      // threshold below 1) is accepted and, like any `okf`, not stored.
      id: 'F14-put-user-settings-okf-invalid',
      route: 'PUT /api/v1/repositories/:repoId/settings/user',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      body: {
        config: { ...R1_OWNER_CONFIG, okf: { routingMinSearches: 0 } },
      },
      expect: {
        status: 200,
        bodyMatches: { userConfig: R1_OWNER_CONFIG },
      },
      write: {
        watch: ['repo_config'],
        keys: { repo_config: ['repo_id', 'user_id'] },
        delta: {
          updated: [
            {
              table: 'repo_config',
              where: 'repo_id = @R1.id AND user_id = @owner.id',
              changed: { config: R1_OWNER_CONFIG },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      id: 'F14-put-team-settings-outsider',
      route: 'PUT /api/v1/repositories/:repoId/settings/team',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      body: { config: {} },
      expect: { status: 404 },
    },
    {
      // Distinct sessions with an artisyn log in the repository. Soft-deleted sessions are not
      // filtered (current code, 05 §F14) — w1-s05 has no logs left, so it cannot show.
      id: 'F14-summary',
      route: 'GET /api/v1/repositories/:repoId/summary',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200 },
      read: {
        sql: `SELECT count(DISTINCT l.session_id) AS session_count,
                     count(DISTINCT l.user_id) AS user_count
                FROM logs l JOIN log_repositories lr ON lr.log_id = l.id
               WHERE lr.repo_id = $1 AND l.log_type = 'artisyn'`,
        args: ['@R1.id'],
        shape: 'object',
        fields: {
          sessionCount: { col: 'session_count', as: 'number' },
          userCount: { col: 'user_count', as: 'number' },
        },
        strict: true,
      },
    },
    {
      // Team view (T1 is transparent): every T1 member's repository row of R1's URL, not
      // only the row the request names.
      id: 'F14-summary-team',
      route: 'GET /api/v1/repositories/:repoId/summary',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 200 },
      read: {
        sql: `SELECT count(DISTINCT l.session_id) AS session_count,
                     count(DISTINCT l.user_id) AS user_count
                FROM logs l
                JOIN log_repositories lr ON lr.log_id = l.id
                JOIN repositories r ON r.id = lr.repo_id
                JOIN team_members tm ON tm.user_id = r.user_id AND tm.team_id = $2
               WHERE r.repo_url = (SELECT repo_url FROM repositories WHERE id = $1)
                 AND l.log_type = 'artisyn'`,
        args: ['@R1.id', '@T1.id'],
        shape: 'object',
        fields: {
          sessionCount: { col: 'session_count', as: 'number' },
          userCount: { col: 'user_count', as: 'number' },
        },
        strict: true,
      },
    },
    {
      id: 'F14-summary-outsider',
      route: 'GET /api/v1/repositories/:repoId/summary',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      // 2026-11-24 otel-session-tags: the legacy pairs now come from `session_tags` of the
      // listed root sessions, each (key, value) once whatever its source(s), sorted.
      id: 'F14-contexts',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200, minRows: 5 },
      read: {
        sql: `SELECT DISTINCT st.key, st.value
                FROM ${listedRootsSql('$1')} r
                JOIN session_tags st ON st.session_id = r.id
               ORDER BY st.key, st.value`,
        args: ['@R1.id'],
        shape: 'array',
        fields: { key: 'key', value: 'value' },
        strict: true,
      },
    },
    {
      // Golden of the same answer: s01 (feature, team.name, jira twice), s02, s04.
      id: 'F14-contexts-golden',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      expect: { status: 200, minRows: 5 },
      read: {
        sql: `SELECT * FROM (VALUES ('feature', 'billing'), ('feature', 'checkout'),
                                    ('jira', 'ARR-1'), ('jira', 'ARR-2'),
                                    ('team.name', 'Fremen')) AS g(key, value)`,
        shape: 'array',
        fields: { key: 'key', value: 'value' },
        strict: true,
      },
    },
    {
      // Optional period: only s04 (12 January) is in scope.
      id: 'F14-contexts-period',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: {
        startDate: '2026-01-12T00:00:00.000Z',
        endDate: '2026-01-12T23:59:59.999Z',
      },
      expect: { status: 200, minRows: 2 },
      read: {
        sql: `SELECT * FROM (VALUES ('feature', 'billing'), ('jira', 'ARR-2')) AS g(key, value)`,
        shape: 'array',
        fields: { key: 'key', value: 'value' },
        strict: true,
      },
    },
    {
      // AC-10a: transparent T1 — the member sees every member's pairs, their own s06's
      // jira=ARR-6 included.
      id: 'F14-contexts-team-transparent',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'member',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 200, minRows: 6 },
      read: {
        sql: `SELECT * FROM (VALUES ('feature', 'billing'), ('feature', 'checkout'),
                                    ('jira', 'ARR-1'), ('jira', 'ARR-2'), ('jira', 'ARR-6'),
                                    ('team.name', 'Fremen')) AS g(key, value)`,
        shape: 'array',
        fields: { key: 'key', value: 'value' },
        strict: true,
      },
    },
    {
      // AC-10a: restricted T2 — the manager does not see the member's s06 (disclosure never
      // acknowledged), so jira=ARR-6 is not listed although s06 is in R1's URL.
      id: 'F14-contexts-team-restricted-manager',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'manager',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T2.id' },
      expect: { status: 200, minRows: 5 },
      read: {
        sql: `SELECT * FROM (VALUES ('feature', 'billing'), ('feature', 'checkout'),
                                    ('jira', 'ARR-1'), ('jira', 'ARR-2'),
                                    ('team.name', 'Fremen')) AS g(key, value)`,
        shape: 'array',
        fields: { key: 'key', value: 'value' },
        strict: true,
      },
    },
    {
      id: 'F14-contexts-bad-period',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'owner',
      params: { repoId: '@R1.id' },
      query: { startDate: '2026-01-12T00:00:00.000Z' },
      expect: { status: 400 },
    },
    {
      id: 'F14-contexts-outsider',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'outsider',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      // The admin role grants no data access (2026-10-21-private-repo-visibility). Personal route: only the repositories row owner (R1 is owner's, R3 outsider's).
      id: 'F14-get-admin',
      route: 'GET /api/v1/repositories/:repoId',
      actor: 'admin',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-get-admin-r3',
      route: 'GET /api/v1/repositories/:repoId',
      actor: 'admin',
      params: { repoId: '@R3.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-summary-admin',
      route: 'GET /api/v1/repositories/:repoId/summary',
      actor: 'admin',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-summary-admin-r3',
      route: 'GET /api/v1/repositories/:repoId/summary',
      actor: 'admin',
      params: { repoId: '@R3.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-contexts-admin',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'admin',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
    {
      id: 'F14-contexts-admin-r3',
      route: 'GET /api/v1/repositories/:repoId/contexts',
      actor: 'admin',
      params: { repoId: '@R3.id' },
      expect: { status: 404 },
    },
    {
      // Team route: a non-member admin is an outsider to T1.
      id: 'F14-settings-team-admin',
      route: 'GET /api/v1/repositories/:repoId/settings',
      actor: 'admin',
      params: { repoId: '@R1.id' },
      query: { teamId: '@T1.id' },
      expect: { status: 404 },
    },
    {
      // The member removes their own row of R1's URL. The owner and the author still have the
      // URL, so only the member's share goes: R1member, its log links, the member's sessions
      // s06 and s10 with their logs. R1, R1author and the team links stay.
      id: 'F14-remove-own-shared',
      route: 'DELETE /api/v1/repositories/:repoId',
      actor: 'member',
      params: { repoId: '@R1member.id' },
      expect: { status: 200, bodyMatches: { removed: 'own-data' } },
      write: {
        watch: [
          'repositories',
          'log_repositories',
          'logs',
          'sessions',
          'otel_calls',
          'otel_cost_buckets',
          'otel_session_state',
          'secret_findings',
          'secret_scan_state',
          'session_costs',
          'session_effort_costs',
          'session_request_ids',
          'session_stats',
          'session_tags',
          'session_tool_usage',
        ],
        delta: {
          deleted: [
            { table: 'repositories', where: 'id = @R1member.id' },
            {
              table: 'log_repositories',
              where: 'repo_id = @R1member.id',
              count: 'all',
            },
            {
              table: 'logs',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            { table: 'sessions', where: 'id IN (@s06.id, @s10.id)', count: 2 },
            {
              table: 'otel_calls',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'otel_cost_buckets',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'otel_session_state',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'secret_findings',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'secret_scan_state',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'session_costs',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'session_effort_costs',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'session_request_ids',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'session_stats',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'session_tags',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
            {
              table: 'session_tool_usage',
              where: 'session_id IN (@s06.id, @s10.id)',
              count: 'all',
            },
          ],
        },
      },
    },
    {
      // The outsider is R3's URL's only owner: the whole repository goes, as the admin Remove.
      id: 'F14-remove-own-exclusive',
      route: 'DELETE /api/v1/repositories/:repoId',
      actor: 'outsider',
      params: { repoId: '@R3.id' },
      expect: { status: 200, bodyMatches: { removed: 'repository' } },
      write: {
        watch: [
          'repositories',
          'log_repositories',
          'logs',
          'sessions',
          'session_costs',
          'session_effort_costs',
          'session_request_ids',
          'session_stats',
          'session_tool_usage',
        ],
        delta: {
          deleted: [
            { table: 'repositories', where: 'id = @R3.id' },
            {
              table: 'log_repositories',
              where: 'repo_id = @R3.id',
              count: 'all',
            },
            { table: 'logs', where: 'session_id = @s08.id', count: 'all' },
            { table: 'sessions', where: 'id = @s08.id' },
            {
              table: 'session_costs',
              where: 'session_id IN (@s08.id)',
              count: 'all',
            },
            {
              table: 'session_effort_costs',
              where: 'session_id IN (@s08.id)',
              count: 'all',
            },
            {
              table: 'session_request_ids',
              where: 'session_id IN (@s08.id)',
              count: 'all',
            },
            {
              table: 'session_stats',
              where: 'session_id IN (@s08.id)',
              count: 'all',
            },
            {
              table: 'session_tool_usage',
              where: 'session_id IN (@s08.id)',
              count: 'all',
            },
          ],
        },
      },
    },
    {
      // Somebody else's repository — the same 404 as an unknown id; nothing changes.
      id: 'F14-remove-foreign',
      route: 'DELETE /api/v1/repositories/:repoId',
      actor: 'member',
      params: { repoId: '@R1.id' },
      expect: { status: 404 },
    },
  ],
};
