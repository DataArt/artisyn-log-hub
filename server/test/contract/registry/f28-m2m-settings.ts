// F28 — the settings routes of the M2M API: a team, a team's repository, a user's repository.
import { CONTRACT_M2M_TOKEN_ID } from '../fixtures/m2m-token';
import type {
  CallCase,
  FieldMap,
  RouteKey,
  SettleSpec,
  SqlArg,
  WriteSpec,
} from '../types';
import { M2M_HEADERS, callRecord, failedCall } from './f28-m2m-calls';
import { sessionRuleStateSql } from './oracle-sql';

const TEAM = '/api/m2m/v1/teams/:teamId';
const TEAM_REPO = `${TEAM}/repositories/:id`;
const USER_REPO = '/api/m2m/v1/users/:userId/repositories/:repoId';

const R1_URL = 'https://github.com/arrakis/spice-harvester';
const DESERT_URL = 'https://github.com/arrakis/deep-desert';
const T1_R1 = `T1 Fremen → ${R1_URL}`;
const T2_R1 = `T2 Atreides → ${R1_URL}`;
/** The link nobody has a repository row for. */
const T2_UNSEEN = 'T2 Atreides → https://github.com/arrakis/unseen-sietch';
const OWNER_R1 = `owner@arrakis.test → ${R1_URL}`;
const OWNER_DESERT = `owner@arrakis.test → ${DESERT_URL}`;

const T1_R1_PARAMS = { teamId: '@T1.id', id: 1 };
const T2_R1_PARAMS = { teamId: '@T2.id', id: 2 };
const T2_UNSEEN_PARAMS = { teamId: '@T2.id', id: 6 };
const OWNER_R1_PARAMS = { userId: '@owner.id', repoId: '@R1.id' };
const OWNER_DESERT_PARAMS = { userId: '@owner.id', repoId: 7 };

function call(
  id: string,
  route: RouteKey,
  params: Record<string, SqlArg>,
  rest: Omit<CallCase, 'id' | 'route' | 'params' | 'actor' | 'headers'>,
): CallCase {
  return {
    id: `F28-${id}`,
    route,
    actor: 'anon',
    headers: M2M_HEADERS,
    params,
    ...rest,
  };
}

/** The whole answer, no more and no fewer fields, as one JSON object made by `sql`. */
function wholeAnswer(
  sql: string,
  fields: string[],
  args: SqlArg[] = [],
): Pick<CallCase, 'expect' | 'read'> {
  return {
    expect: { status: 200 },
    read: {
      sql,
      args,
      shape: 'object',
      fields: Object.fromEntries(
        fields.map((field) => [field, { col: field, as: 'json' as const }]),
      ),
      strict: true,
    },
  };
}

// --- repository settings -------------------------------------------------------------------

const SETTINGS_FIELDS = [
  'effectiveConfig',
  'teamConfig',
  'userConfig',
  'teamId',
  'canEditTeamConfig',
];

const T1_CONFIG = {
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
const OWNER_CONFIG = {
  fileCategories: [{ name: 'Docs', patterns: ['^docs/'] }],
};
const NEW_CONFIG = {
  fileCategories: [{ name: 'Tests', patterns: ['^test/'] }],
};
/** A changed configuration rewrites the statistics of its team or user. */
const STATS_TABLES = ['session_file_stats', 'session_cause_stats'];

const settingsCases: CallCase[] = [
  call(
    'team-repo-settings',
    `GET ${TEAM_REPO}/settings`,
    T1_R1_PARAMS,
    // The owner's personal settings of the same repository are not shown.
    wholeAnswer(
      `SELECT config AS "effectiveConfig", config AS "teamConfig", NULL AS "userConfig",
              1 AS "teamId", true AS "canEditTeamConfig"
         FROM team_repo_config WHERE team_repository_id = 1`,
      SETTINGS_FIELDS,
    ),
  ),
  call(
    'team-repo-settings-foreign-link',
    `GET ${TEAM_REPO}/settings`,
    { teamId: '@T2.id', id: 1 },
    failedCall(
      'repository-settings.read',
      'GET /api/m2m/v1/teams/2/repositories/1/settings',
      404,
      'repository_not_found',
    ),
  ),
  call('team-repo-settings-put', `PUT ${TEAM_REPO}/settings`, T1_R1_PARAMS, {
    body: { config: NEW_CONFIG },
    expect: {
      status: 200,
      bodyMatches: {
        effectiveConfig: NEW_CONFIG,
        teamConfig: NEW_CONFIG,
        userConfig: null,
      },
    },
    write: {
      watch: ['team_repo_config', 'm2m_log'],
      derived: STATS_TABLES,
      delta: {
        updated: [
          {
            table: 'team_repo_config',
            where: 'team_repository_id = 1',
            changed: { config: NEW_CONFIG },
            anyChange: ['updated_at'],
          },
        ],
        inserted: [callRecord('repository-settings.update', T1_R1, 200)],
      },
      // The statistics no longer use the category the team had before.
      after: [
        `NOT EXISTS (SELECT 1 FROM session_file_stats
                      WHERE team_id = @T1.id AND category_name = 'Source')`,
      ],
    },
    settle: { until: 'NOT EXISTS (SELECT 1 FROM team_repo_recompute_queue)' },
  }),
  call(
    'team-repo-settings-put-same',
    `PUT ${TEAM_REPO}/settings`,
    T1_R1_PARAMS,
    {
      body: { config: T1_CONFIG },
      expect: { status: 200, bodyMatches: { teamConfig: T1_CONFIG } },
      noDb: true,
    },
  ),
  call(
    'team-repo-settings-put-unseen',
    `PUT ${TEAM_REPO}/settings`,
    T2_UNSEEN_PARAMS,
    {
      body: { config: NEW_CONFIG },
      expect: {
        status: 200,
        bodyMatches: { teamConfig: NEW_CONFIG, teamId: 2 },
      },
      write: {
        watch: ['team_repo_config', 'repositories', 'm2m_log'],
        delta: {
          inserted: [
            { table: 'team_repo_config', where: 'team_repository_id = 6' },
            callRecord('repository-settings.update', T2_UNSEEN, 200),
          ],
        },
      },
    },
  ),
  call('team-repo-settings-reset', `PUT ${TEAM_REPO}/settings`, T1_R1_PARAMS, {
    body: { config: null },
    expect: { status: 200, bodyMatches: { teamConfig: null } },
    write: {
      watch: ['team_repo_config', 'm2m_log'],
      derived: STATS_TABLES,
      delta: {
        deleted: [
          { table: 'team_repo_config', where: 'team_repository_id = 1' },
        ],
        inserted: [
          callRecord('repository-settings.update', `${T1_R1} (reset)`, 200),
        ],
      },
    },
  }),
  call(
    'team-repo-settings-put-no-config',
    `PUT ${TEAM_REPO}/settings`,
    T1_R1_PARAMS,
    {
      body: {},
      ...failedCall(
        'repository-settings.update',
        T1_R1,
        400,
        'validation_failed',
      ),
    },
  ),
  call(
    'team-repo-settings-put-invalid',
    `PUT ${TEAM_REPO}/settings`,
    T1_R1_PARAMS,
    {
      body: { config: { fileCategories: [null] } },
      ...failedCall(
        'repository-settings.update',
        T1_R1,
        400,
        'validation_failed',
      ),
    },
  ),
  call(
    'user-repo-settings',
    `GET ${USER_REPO}/settings`,
    OWNER_R1_PARAMS,
    // The owner's settings are in force, except the session attributes of their first team.
    wholeAnswer(
      `SELECT u.config || jsonb_build_object('sessionAttribution', t.config -> 'sessionAttribution')
                AS "effectiveConfig",
              t.config AS "teamConfig", u.config AS "userConfig",
              1 AS "teamId", true AS "canEditTeamConfig"
         FROM repo_config u, team_repo_config t
        WHERE u.repo_id = $1 AND t.team_repository_id = 1`,
      SETTINGS_FIELDS,
      ['@R1.id'],
    ),
  ),
  call(
    'user-repo-settings-foreign',
    `GET ${USER_REPO}/settings`,
    { userId: '@member.id', repoId: '@R1.id' },
    failedCall(
      'repository-settings.read',
      'GET /api/m2m/v1/users/3/repositories/1/settings',
      404,
      'repository_not_found',
    ),
  ),
  call('user-repo-settings-put', `PUT ${USER_REPO}/settings`, OWNER_R1_PARAMS, {
    body: { config: NEW_CONFIG },
    expect: { status: 200, bodyMatches: { userConfig: NEW_CONFIG } },
    write: {
      watch: ['repo_config', 'm2m_log'],
      keys: { repo_config: ['repo_id', 'user_id'] },
      derived: STATS_TABLES,
      delta: {
        updated: [
          {
            table: 'repo_config',
            where: 'repo_id = @R1.id AND user_id = @owner.id',
            changed: { config: NEW_CONFIG },
            anyChange: ['updated_at'],
          },
        ],
        inserted: [callRecord('repository-settings.update', OWNER_R1, 200)],
      },
      after: [
        `NOT EXISTS (SELECT 1 FROM session_file_stats
                      WHERE user_id = @owner.id AND category_name = 'Docs')`,
      ],
    },
  }),
  call(
    'user-repo-settings-put-same',
    `PUT ${USER_REPO}/settings`,
    OWNER_R1_PARAMS,
    {
      body: { config: OWNER_CONFIG },
      expect: { status: 200, bodyMatches: { userConfig: OWNER_CONFIG } },
      noDb: true,
    },
  ),
];

// --- session rules -------------------------------------------------------------------------

const CHECKOUT_RULE = 'feature=checkout and not team.name=Fremen';
const DENY_BUT_CHECKOUT = {
  defaultPolicy: 'deny',
  rules: [{ expression: CHECKOUT_RULE }],
};
/** s01 has the tag of the `not`, so only s02 matches. */
const T1_R1_FILTERED = {
  sql: sessionRuleStateSql(1, 'deny', CHECKOUT_RULE, [
    [2, [{ key: 'feature', value: 'checkout' }]],
  ]),
};

const sessionRulesCases: CallCase[] = [
  call('team-repo-rules', `GET ${TEAM_REPO}/session-rules`, T1_R1_PARAMS, {
    arrange: T1_R1_FILTERED,
    ...wholeAnswer(
      `SELECT to_jsonb(tr.session_policy) AS "defaultPolicy",
              (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'expression', r.expression))
                 FROM team_repository_session_rules r WHERE r.team_repository_id = tr.id) AS rules,
              '"applied"'::jsonb AS status
         FROM team_repositories tr WHERE tr.id = 1`,
      ['defaultPolicy', 'rules', 'status'],
    ),
  }),
  call(
    'team-repo-rules-foreign-link',
    `GET ${TEAM_REPO}/session-rules`,
    { teamId: '@T2.id', id: 1 },
    failedCall(
      'session-rules.read',
      'GET /api/m2m/v1/teams/2/repositories/1/session-rules',
      404,
      'repository_not_found',
    ),
  ),
  call(
    'team-repo-rules-unknown-team',
    `GET ${TEAM_REPO}/session-rules`,
    { teamId: 999, id: 1 },
    failedCall(
      'session-rules.read',
      'GET /api/m2m/v1/teams/999/repositories/1/session-rules',
      404,
      'team_not_found',
    ),
  ),
  call('team-repo-rules-put', `PUT ${TEAM_REPO}/session-rules`, T1_R1_PARAMS, {
    body: DENY_BUT_CHECKOUT,
    expect: {
      status: 200,
      bodyMatches: { defaultPolicy: 'deny', status: 'applying' },
    },
    write: {
      watch: [
        'team_repositories',
        'team_repository_session_rules',
        'team_repository_session_matches',
        'm2m_log',
      ],
      // The check of the sessions queues itself and is done before the answer.
      derived: ['team_session_rules_queue'],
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
              `$rules::jsonb = jsonb_build_array(jsonb_build_object('id', id, 'expression', '${CHECKOUT_RULE}'))`,
            ],
          },
          {
            table: 'team_repository_session_matches',
            where: 'session_id = @s02.id',
            check: ['team_repository_id = 1'],
          },
          callRecord(
            'session-rules.update',
            `${T1_R1} (deny all, 1 rule)`,
            200,
          ),
        ],
      },
    },
  }),
  call(
    'team-repo-rules-put-same',
    `PUT ${TEAM_REPO}/session-rules`,
    T1_R1_PARAMS,
    {
      arrange: T1_R1_FILTERED,
      body: DENY_BUT_CHECKOUT,
      expect: {
        status: 200,
        bodyMatches: {
          defaultPolicy: 'deny',
          rules: [{ id: 901, expression: CHECKOUT_RULE }],
          status: 'applied',
        },
      },
      noDb: true,
    },
  ),
  call(
    'team-repo-rules-put-invalid',
    `PUT ${TEAM_REPO}/session-rules`,
    T1_R1_PARAMS,
    {
      body: {
        defaultPolicy: 'deny',
        rules: [{ expression: 'env=stand' }, { expression: '(env=dev' }],
      },
      ...failedCall('session-rules.update', T1_R1, 400, 'validation_failed', {
        ruleIndex: 1,
        position: 8,
      }),
    },
  ),
  call(
    'team-repo-rules-put-foreign-link',
    `PUT ${TEAM_REPO}/session-rules`,
    { teamId: '@T2.id', id: 1 },
    {
      body: DENY_BUT_CHECKOUT,
      ...failedCall(
        'session-rules.update',
        'T2 Atreides',
        404,
        'repository_not_found',
      ),
    },
  ),
];

// --- tool monitoring -----------------------------------------------------------------------

const TOOL_FIELDS = ['level', 'canEdit', 'paused', 'tools', 'denylist'];
const FIND = { name: 'find', enabled: true, capture: 'full' };
const OWNER_TOOLS = [
  { name: 'ce', enabled: true, capture: 'full' },
  { name: 'kubectl', enabled: true, capture: 'meta' },
  { name: 'old', enabled: false, capture: 'full' },
];

/** `levels`: per tool of the stored list. No wrapper status, wrapper times or hints. */
function toolAnswer(
  table: string,
  idColumn: string,
  level: string,
  levels: string[][],
) {
  const answer = wholeAnswer(
    `SELECT '"${level}"'::jsonb AS level, true AS "canEdit", c.config -> 'paused' AS paused,
            (SELECT jsonb_agg(t.tool || jsonb_build_object('levels', $1::jsonb -> (t.n::int - 1)) ORDER BY t.n)
               FROM jsonb_array_elements(c.config -> 'tools') WITH ORDINALITY AS t(tool, n)) AS tools
       FROM ${table} c WHERE c.${idColumn} = 1`,
    TOOL_FIELDS.filter((field) => field !== 'denylist'),
    [JSON.stringify(levels)],
  );
  return {
    ...answer,
    read: answer.read && { ...answer.read, ignore: ['denylist'] },
  };
}

const toolCases: CallCase[] = [
  call(
    'team-repo-tools',
    `GET ${TEAM_REPO}/tool-monitoring`,
    T1_R1_PARAMS,
    toolAnswer('team_repo_tool_monitor_config', 'team_repository_id', 'team', [
      ['team'],
    ]),
  ),
  call(
    'team-repo-tools-put-unseen',
    `PUT ${TEAM_REPO}/tool-monitoring`,
    T2_UNSEEN_PARAMS,
    {
      body: { paused: true, tools: [FIND] },
      expect: {
        status: 200,
        bodyMatches: {
          level: 'team',
          paused: true,
          tools: [{ ...FIND, levels: ['team'] }],
        },
      },
      write: {
        watch: ['team_repo_tool_monitor_config', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'team_repo_tool_monitor_config',
              where: 'team_repository_id = 6',
            },
            callRecord(
              'tool-monitoring.update',
              `${T2_UNSEEN} (1 tool, paused)`,
              200,
            ),
          ],
        },
      },
    },
  ),
  call(
    'team-repo-tools-put-same',
    `PUT ${TEAM_REPO}/tool-monitoring`,
    T1_R1_PARAMS,
    {
      body: { paused: false, tools: [FIND] },
      expect: { status: 200, bodyMatches: { paused: false } },
      noDb: true,
    },
  ),
  call(
    'team-repo-tools-put-denied',
    `PUT ${TEAM_REPO}/tool-monitoring`,
    T1_R1_PARAMS,
    {
      body: { paused: false, tools: [{ ...FIND, name: 'bash' }] },
      ...failedCall('tool-monitoring.update', T1_R1, 400, 'validation_failed', {
        field: 'tools[0].name',
        code: 'denylisted',
      }),
    },
  ),
  call(
    'user-repo-tools',
    `GET ${USER_REPO}/tool-monitoring`,
    OWNER_R1_PARAMS,
    toolAnswer('repo_tool_monitor_config', 'repo_id', 'personal', [
      ['personal'],
      ['personal'],
      [],
    ]),
  ),
  call(
    'user-repo-tools-put',
    `PUT ${USER_REPO}/tool-monitoring`,
    OWNER_R1_PARAMS,
    {
      body: { paused: false, tools: OWNER_TOOLS.slice(0, 2) },
      expect: { status: 200, bodyMatches: { level: 'personal' } },
      write: {
        watch: ['repo_tool_monitor_config', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'repo_tool_monitor_config',
              where: 'repo_id = @R1.id',
              changed: {
                config: { paused: false, tools: OWNER_TOOLS.slice(0, 2) },
              },
              anyChange: ['updated_at'],
            },
          ],
          inserted: [
            callRecord('tool-monitoring.update', `${OWNER_R1} (2 tools)`, 200),
          ],
        },
      },
    },
  ),
];

// --- budgets -------------------------------------------------------------------------------

const BUDGET_FIELDS: Record<string, FieldMap> = {
  id: 'id',
  scopeKind: 'scope_kind',
  period: 'period',
  amountMicros: { col: 'amount_micros', as: 'number' },
  thresholds: { col: 'thresholds', as: 'json' },
  timeZone: 'time_zone',
  label: 'label',
  createdAt: { col: 'created_at', as: 'iso' },
  updatedAt: { col: 'updated_at', as: 'iso' },
};

/** The one budget of a world scope. `label` as the UI shows it. */
function budgetList(
  id: number,
  label: string,
): Pick<CallCase, 'expect' | 'read'> {
  return {
    expect: { status: 200, minRows: 1, bodyMatches: { canManage: true } },
    read: {
      sql: `SELECT id, scope_kind, period, amount_micros, to_jsonb(thresholds) AS thresholds,
                   time_zone, $2::text AS label, created_at, updated_at
              FROM budgets WHERE id = $1`,
      args: [id, label],
      shape: 'array',
      path: 'budgets',
      fields: BUDGET_FIELDS,
      strict: true,
      // Depends on the time of the call.
      ignore: ['currentPeriod'],
    },
  };
}

const DAILY = { period: 'day', amountUsd: 7.5, timeZone: 'UTC' };

/** A change of a budget: its event names the token in place of a person. */
function budgetWrite(
  eventType: string,
  budget: WriteSpec['delta'],
  record: ReturnType<typeof callRecord>,
): WriteSpec {
  return {
    watch: ['budgets', 'budget_events', 'm2m_log'],
    delta: {
      ...budget,
      inserted: [
        ...(budget.inserted ?? []),
        {
          table: 'budget_events',
          where: 'id > 1000',
          check: [
            `event_type = '${eventType}'`,
            'actor_user_id IS NULL',
            `actor_email = 'M2M ${CONTRACT_M2M_TOKEN_ID}'`,
          ],
        },
        record,
      ],
    },
  };
}

function budgetCreated(scopeChecks: string[], level: string) {
  return {
    body: DAILY,
    expect: {
      status: 201,
      bodyMatches: { amountMicros: 7_500_000, thresholds: [75, 90, 100] },
    },
    write: budgetWrite(
      'created',
      {
        inserted: [
          {
            table: 'budgets',
            where: 'id > 1000',
            check: ['id = $id', 'created_by IS NULL', ...scopeChecks],
          },
        ],
      },
      callRecord('budget.create', `Daily $7.50 → ${level}`, 201),
    ),
  };
}

/** What a repeated PUT of the world's budgets sends. */
const T2_BUDGET = {
  period: 'week',
  amountUsd: 20,
  timeZone: 'Europe/Berlin',
};
const T2_R1_BUDGET = {
  period: 'month',
  amountUsd: 50,
  thresholds: [100, 50, 80],
  timeZone: 'Europe/Berlin',
};
const OWNER_R1_BUDGET = { period: 'month', amountUsd: 5, timeZone: 'UTC' };

/** PUT with another amount, PUT without a change and DELETE of the one budget of a scope. */
function budgetChanges(
  name: string,
  path: `/${string}`,
  params: Record<string, SqlArg>,
  id: number,
  current: { period: string; amountUsd: number },
  label: string,
  level: string,
): CallCase[] {
  const itsParams = { ...params, budgetId: id };
  const newLabel = label.replace(/\$.*/, '$30.00');
  return [
    call(`${name}-budget-put`, `PUT ${path}/budgets/:budgetId`, itsParams, {
      body: { ...current, amountUsd: 30 },
      expect: {
        status: 200,
        bodyMatches: { id, amountMicros: 30_000_000, label: newLabel },
      },
      write: budgetWrite(
        'edited',
        {
          updated: [
            {
              table: 'budgets',
              where: `id = ${id}`,
              changed: { amount_micros: 30000000 },
              anyChange: ['updated_at'],
            },
          ],
        },
        callRecord('budget.update', `${newLabel} → ${level}`, 200),
      ),
    }),
    call(
      `${name}-budget-put-same`,
      `PUT ${path}/budgets/:budgetId`,
      itsParams,
      {
        body: current,
        expect: { status: 200, bodyMatches: { id, label } },
        noDb: true,
      },
    ),
    call(
      `${name}-budget-delete`,
      `DELETE ${path}/budgets/:budgetId`,
      itsParams,
      {
        expect: { status: 204 },
        write: {
          ...budgetWrite(
            'deleted',
            {
              deleted: [{ table: 'budgets', where: `id = ${id}` }],
              // The world's `created` event of the budget stays, without its id.
              updated: [
                {
                  table: 'budget_events',
                  where: `budget_id = ${id}`,
                  changed: { budget_id: null },
                },
              ],
            },
            callRecord('budget.delete', `${label} → ${level}`, 204),
          ),
          // A notice of the budget loses its id too.
          derived: ['budget_notices'],
        },
      },
    ),
  ];
}

const budgetCases: CallCase[] = [
  call(
    'team-budgets',
    `GET ${TEAM}/budgets`,
    { teamId: '@T2.id' },
    budgetList(3, 'Weekly $20.00'),
  ),
  call(
    'team-budget-create',
    `POST ${TEAM}/budgets`,
    { teamId: '@T2.id' },
    budgetCreated(
      [`scope_kind = 'team'`, 'team_id = @T2.id', 'repo_url IS NULL'],
      'T2 Atreides',
    ),
  ),
  call(
    'team-budget-create-exists',
    `POST ${TEAM}/budgets`,
    { teamId: '@T2.id' },
    {
      body: { ...DAILY, period: 'week' },
      expect: { status: 409, bodyMatches: { error: 'budget_exists' } },
      write: {
        watch: ['m2m_log'],
        delta: {
          inserted: [
            callRecord(
              'budget.create',
              'Weekly $7.50 → T2 Atreides',
              409,
              'budget_exists',
            ),
          ],
        },
        after: [`($existing::jsonb ->> 'id')::int = 3`],
      },
    },
  ),
  call(
    'team-budget-create-invalid',
    `POST ${TEAM}/budgets`,
    { teamId: '@T2.id' },
    {
      body: { ...DAILY, amountUsd: 0 },
      ...failedCall('budget.create', 'T2 Atreides', 400, 'validation_failed'),
    },
  ),
  call(
    'team-budgets-unknown-team',
    `GET ${TEAM}/budgets`,
    { teamId: 999 },
    failedCall(
      'budget.list',
      'GET /api/m2m/v1/teams/999/budgets',
      404,
      'team_not_found',
    ),
  ),
  ...budgetChanges(
    'team',
    TEAM,
    { teamId: '@T2.id' },
    3,
    T2_BUDGET,
    'Weekly $20.00',
    'T2 Atreides',
  ),
  // The budget belongs to a repository of the team, not to the team.
  call(
    'team-budget-put-other-scope',
    `PUT ${TEAM}/budgets/:budgetId`,
    { teamId: '@T2.id', budgetId: 2 },
    {
      body: DAILY,
      ...failedCall(
        'budget.update',
        'Daily $7.50 → T2 Atreides',
        404,
        'budget_not_found',
      ),
    },
  ),
  call(
    'team-repo-budgets',
    `GET ${TEAM_REPO}/budgets`,
    T2_R1_PARAMS,
    budgetList(2, 'Monthly $50.00'),
  ),
  call(
    'team-repo-budget-create-unseen',
    `POST ${TEAM_REPO}/budgets`,
    T2_UNSEEN_PARAMS,
    budgetCreated(
      [
        `scope_kind = 'team-repo'`,
        'team_id = @T2.id',
        `repo_url = 'https://github.com/arrakis/unseen-sietch'`,
      ],
      T2_UNSEEN,
    ),
  ),
  ...budgetChanges(
    'team-repo',
    TEAM_REPO,
    T2_R1_PARAMS,
    2,
    T2_R1_BUDGET,
    'Monthly $50.00',
    T2_R1,
  ),
  call(
    'user-repo-budgets',
    `GET ${USER_REPO}/budgets`,
    OWNER_R1_PARAMS,
    budgetList(1, 'Monthly $5.00'),
  ),
  call(
    'user-repo-budget-create',
    `POST ${USER_REPO}/budgets`,
    OWNER_R1_PARAMS,
    budgetCreated(
      [
        `scope_kind = 'repo'`,
        'user_id = @owner.id',
        'team_id IS NULL',
        'repo_url = @R1.url',
      ],
      OWNER_R1,
    ),
  ),
  ...budgetChanges(
    'user-repo',
    USER_REPO,
    OWNER_R1_PARAMS,
    1,
    OWNER_R1_BUDGET,
    'Monthly $5.00',
    OWNER_R1,
  ),
];

// --- secret patterns -----------------------------------------------------------------------

const PATTERN = {
  name: 'Dune key',
  regex: 'DUNE-[A-Z0-9]{10}',
  severity: 'high',
  examplesMatch: ['key DUNE-7QX2M9KD4P end'],
  examplesNoMatch: ['DUNE-12'],
};
const T1_ACTIVE = {
  name: 'Fremen token',
  regex: 'FRM-[0-9]{6}',
  severity: 'high',
  examplesMatch: ['id FRM-482913 here'],
  examplesNoMatch: ['FRM-12'],
};
const DESERT_PATTERN = {
  name: 'Spice permit',
  regex: 'SPX-[0-9]{8}',
  severity: 'medium',
  examplesMatch: ['permit SPX-20260120'],
};

const SCAN_SETTLED: SettleSpec = {
  until: 'NOT EXISTS (SELECT 1 FROM secret_scan_state WHERE pending)',
  timeoutMs: 30_000,
};
/** What the scan rewrites after a change marked transcripts pending. */
const SCAN_TABLES = ['secret_scan_state', 'secret_findings'];

const patternJson = (table: string, where: string) =>
  `(SELECT jsonb_agg(jsonb_build_object(
              'id', p.id, 'name', p.name, 'regex', p.regex, 'severity', p.severity,
              'examplesMatch', p.examples_match, 'examplesNoMatch', p.examples_no_match,
              'disabledReason', p.disabled_reason,
              'updatedAt', to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
            ORDER BY p.id)
     FROM ${table} p WHERE ${where})`;

const VERSION_ONE = {
  table: 'team_secret_pattern_versions',
  where: 'team_id = @T1.id',
  check: ['version = 1'],
};

const patternCases: CallCase[] = [
  // No `rescan`: it counts the members' transcripts.
  call(
    'team-patterns',
    `GET ${TEAM}/secret-patterns`,
    { teamId: '@T1.id' },
    wholeAnswer(
      `SELECT 0 AS version, ${patternJson('team_secret_patterns', 'p.team_id = $1')} AS patterns`,
      ['version', 'patterns'],
      ['@T1.id'],
    ),
  ),
  call(
    'team-pattern-create',
    `POST ${TEAM}/secret-patterns`,
    { teamId: '@T1.id' },
    {
      body: PATTERN,
      expect: { status: 201, bodyMatches: { version: 1 } },
      settle: SCAN_SETTLED,
      write: {
        watch: [
          'team_secret_patterns',
          'team_secret_pattern_versions',
          'm2m_log',
        ],
        derived: SCAN_TABLES,
        delta: {
          inserted: [
            {
              table: 'team_secret_patterns',
              where: 'id > 1000',
              check: ['id = $id', 'team_id = @T1.id', 'created_by IS NULL'],
            },
            VERSION_ONE,
            callRecord('secret-pattern.create', 'Dune key → T1 Fremen', 201),
          ],
        },
      },
    },
  ),
  call(
    'team-pattern-create-exists',
    `POST ${TEAM}/secret-patterns`,
    { teamId: '@T1.id' },
    {
      body: { ...PATTERN, name: 'Fremen token' },
      ...failedCall(
        'secret-pattern.create',
        'Fremen token → T1 Fremen',
        409,
        'pattern_exists',
        {
          existing: {
            ...T1_ACTIVE,
            id: 1,
            disabledReason: null,
            updatedAt: '2026-01-20T11:00:00.000Z',
          },
        },
      ),
    },
  ),
  // The reason of the UI (`example-failed`) is in the message.
  call(
    'team-pattern-create-example-fails',
    `POST ${TEAM}/secret-patterns`,
    { teamId: '@T1.id' },
    {
      body: { ...PATTERN, examplesMatch: ['no key here'], examplesNoMatch: [] },
      ...failedCall(
        'secret-pattern.create',
        'Dune key → T1 Fremen',
        400,
        'validation_failed',
        {
          results: [
            {
              example: 'no key here',
              expected: 'match',
              matched: false,
              mask: null,
            },
          ],
        },
      ),
    },
  ),
  call(
    'team-pattern-create-nul',
    `POST ${TEAM}/secret-patterns`,
    { teamId: '@T1.id' },
    {
      body: { ...PATTERN, examplesMatch: ['DUNE-7QX2M9KD4P\u0000'] },
      ...failedCall(
        'secret-pattern.create',
        'POST /api/m2m/v1/teams/1/secret-patterns',
        400,
        'validation_failed',
      ),
    },
  ),
  // Saving the pattern the scan had disabled turns it on again, although nothing else changes.
  call(
    'team-pattern-put',
    `PUT ${TEAM}/secret-patterns/:patternId`,
    { teamId: '@T1.id', patternId: '@patternDisabled.id' },
    {
      body: {
        name: 'Sietch code',
        regex: 'SCH-[a-z]{8}',
        severity: 'medium',
        examplesMatch: ['SCH-qwrtzpld'],
      },
      expect: { status: 200, bodyMatches: { id: 2, version: 1 } },
      settle: SCAN_SETTLED,
      write: {
        watch: [
          'team_secret_patterns',
          'team_secret_pattern_versions',
          'm2m_log',
        ],
        derived: SCAN_TABLES,
        delta: {
          updated: [
            {
              table: 'team_secret_patterns',
              where: 'id = @patternDisabled.id',
              changed: { disabled_reason: null },
              anyChange: ['updated_at'],
            },
          ],
          inserted: [
            VERSION_ONE,
            callRecord('secret-pattern.update', 'Sietch code → T1 Fremen', 200),
          ],
        },
      },
    },
  ),
  call(
    'team-pattern-put-same',
    `PUT ${TEAM}/secret-patterns/:patternId`,
    { teamId: '@T1.id', patternId: '@patternActive.id' },
    {
      body: T1_ACTIVE,
      expect: { status: 200, bodyMatches: { id: 1, version: 0 } },
      noDb: true,
    },
  ),
  call(
    'team-pattern-put-unknown',
    `PUT ${TEAM}/secret-patterns/:patternId`,
    { teamId: '@T2.id', patternId: '@patternActive.id' },
    {
      body: T1_ACTIVE,
      ...failedCall(
        'secret-pattern.update',
        'Fremen token → T2 Atreides',
        404,
        'pattern_not_found',
      ),
    },
  ),
  call(
    'team-pattern-delete',
    `DELETE ${TEAM}/secret-patterns/:patternId`,
    { teamId: '@T1.id', patternId: '@patternActive.id' },
    {
      expect: { status: 204 },
      settle: SCAN_SETTLED,
      write: {
        watch: [
          'team_secret_patterns',
          'team_secret_pattern_versions',
          'm2m_log',
        ],
        derived: SCAN_TABLES,
        delta: {
          deleted: [
            {
              table: 'team_secret_patterns',
              where: 'id = @patternActive.id',
            },
          ],
          inserted: [
            VERSION_ONE,
            callRecord(
              'secret-pattern.delete',
              'Fremen token → T1 Fremen',
              204,
            ),
          ],
        },
      },
    },
  ),
  // R1 has no patterns of its own; those of T1 apply to it.
  call(
    'user-repo-patterns-inherited',
    `GET ${USER_REPO}/secret-patterns`,
    OWNER_R1_PARAMS,
    wholeAnswer(
      `SELECT true AS "canEdit", '[]'::jsonb AS patterns,
              (SELECT jsonb_agg(jsonb_build_object('teamId', 1, 'teamName', 'T1 Fremen',
                        'name', p.name, 'regex', p.regex, 'severity', p.severity,
                        'disabledReason', p.disabled_reason) ORDER BY p.id)
                 FROM team_secret_patterns p WHERE p.team_id = 1) AS "teamPatterns"`,
      ['canEdit', 'patterns', 'teamPatterns'],
    ),
  ),
  call(
    'user-repo-patterns',
    `GET ${USER_REPO}/secret-patterns`,
    OWNER_DESERT_PARAMS,
    wholeAnswer(
      `SELECT true AS "canEdit",
              ${patternJson('repo_secret_patterns', 'p.user_id = $1 AND p.repo_url = $2')} AS patterns,
              '[]'::jsonb AS "teamPatterns"`,
      ['canEdit', 'patterns', 'teamPatterns'],
      ['@owner.id', DESERT_URL],
    ),
  ),
  call(
    'user-repo-pattern-create',
    `POST ${USER_REPO}/secret-patterns`,
    OWNER_DESERT_PARAMS,
    {
      body: PATTERN,
      expect: { status: 201 },
      write: {
        watch: ['repo_secret_patterns', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'repo_secret_patterns',
              where: 'id > 1000',
              check: [
                'id = $id',
                'user_id = @owner.id',
                `repo_url = '${DESERT_URL}'`,
              ],
            },
            callRecord(
              'secret-pattern.create',
              `Dune key → ${OWNER_DESERT}`,
              201,
            ),
          ],
        },
      },
    },
  ),
  call(
    'user-repo-pattern-put',
    `PUT ${USER_REPO}/secret-patterns/:patternId`,
    { ...OWNER_DESERT_PARAMS, patternId: '@repoPattern.id' },
    {
      body: { ...DESERT_PATTERN, severity: 'low' },
      expect: { status: 200, bodyMatches: { id: 1 } },
      write: {
        watch: ['repo_secret_patterns', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'repo_secret_patterns',
              where: 'id = @repoPattern.id',
              changed: { severity: 'low' },
              anyChange: ['updated_at'],
            },
          ],
          inserted: [
            callRecord(
              'secret-pattern.update',
              `Spice permit → ${OWNER_DESERT}`,
              200,
            ),
          ],
        },
      },
    },
  ),
  call(
    'user-repo-pattern-put-same',
    `PUT ${USER_REPO}/secret-patterns/:patternId`,
    { ...OWNER_DESERT_PARAMS, patternId: '@repoPattern.id' },
    {
      body: DESERT_PATTERN,
      expect: { status: 200, bodyMatches: { id: 1 } },
      noDb: true,
    },
  ),
  call(
    'user-repo-pattern-delete',
    `DELETE ${USER_REPO}/secret-patterns/:patternId`,
    { ...OWNER_DESERT_PARAMS, patternId: '@repoPattern.id' },
    {
      expect: { status: 204 },
      write: {
        watch: ['repo_secret_patterns', 'm2m_log'],
        delta: {
          deleted: [
            { table: 'repo_secret_patterns', where: 'id = @repoPattern.id' },
          ],
          inserted: [
            callRecord(
              'secret-pattern.delete',
              `Spice permit → ${OWNER_DESERT}`,
              204,
            ),
          ],
        },
      },
    },
  ),
];

// --- secret files and visibility -----------------------------------------------------------

const DESERT_LIST = ['Read(./config/*.properties)'];
const DESERT_VISIBILITY = {
  kind: 'remote',
  display: 'github.com/arrakis/deep-desert',
  isPublic: true,
  source: 'manual',
  probe: null,
};

const secretFileCases: CallCase[] = [
  // R1's list comes from the deny rules of a session and R1 has a hook version: neither is shown.
  call(
    'user-repo-secret-files',
    `GET ${USER_REPO}/secret-files`,
    OWNER_R1_PARAMS,
    {
      expect: {
        status: 200,
        bodyMatches: { source: 'deny-rules', canEdit: true },
      },
      read: {
        sql: `SELECT 'deny-rules' AS source, true AS "canEdit"`,
        shape: 'object',
        fields: { source: 'source', canEdit: 'canEdit' },
        strict: true,
        ignore: ['patterns', 'visibility'],
      },
    },
  ),
  call(
    'user-repo-secret-files-custom',
    `GET ${USER_REPO}/secret-files`,
    OWNER_DESERT_PARAMS,
    {
      expect: {
        status: 200,
        bodyMatches: {
          patterns: DESERT_LIST,
          source: 'custom',
          visibility: DESERT_VISIBILITY,
        },
      },
      noDb: true,
    },
  ),
  call(
    'user-repo-secret-files-put',
    `PUT ${USER_REPO}/secret-files`,
    OWNER_DESERT_PARAMS,
    {
      body: { patterns: ['certs/*.pem', 'certs/*.pem'] },
      expect: {
        status: 200,
        bodyMatches: { patterns: ['certs/*.pem'], source: 'custom' },
      },
      write: {
        watch: ['repo_secret_files', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'repo_secret_files',
              where: `user_id = @owner.id AND repo_url = '${DESERT_URL}'`,
              changed: { patterns: ['certs/*.pem'], updated_by: null },
              anyChange: ['updated_at'],
            },
          ],
          inserted: [callRecord('secret-files.update', OWNER_DESERT, 200)],
        },
      },
    },
  ),
  call(
    'user-repo-secret-files-put-same',
    `PUT ${USER_REPO}/secret-files`,
    OWNER_DESERT_PARAMS,
    {
      body: { patterns: DESERT_LIST },
      expect: { status: 200, bodyMatches: { patterns: DESERT_LIST } },
      noDb: true,
    },
  ),
  call(
    'user-repo-secret-files-put-invalid',
    `PUT ${USER_REPO}/secret-files`,
    OWNER_DESERT_PARAMS,
    {
      body: { patterns: [''] },
      ...failedCall(
        'secret-files.update',
        OWNER_DESERT,
        400,
        'validation_failed',
      ),
    },
  ),
  call(
    'user-repo-secret-files-reset',
    `DELETE ${USER_REPO}/secret-files`,
    OWNER_DESERT_PARAMS,
    {
      expect: { status: 204 },
      write: {
        watch: ['repo_secret_files', 'm2m_log'],
        delta: {
          deleted: [
            {
              table: 'repo_secret_files',
              where: `user_id = @owner.id AND repo_url = '${DESERT_URL}'`,
            },
          ],
          inserted: [callRecord('secret-files.reset', OWNER_DESERT, 204)],
        },
      },
    },
  ),
  call(
    'user-repo-secret-files-reset-default',
    `DELETE ${USER_REPO}/secret-files`,
    OWNER_R1_PARAMS,
    { expect: { status: 204 }, noDb: true },
  ),
  call(
    'user-repo-visibility-put',
    `PUT ${USER_REPO}/secret-visibility`,
    OWNER_DESERT_PARAMS,
    {
      body: { isPublic: false },
      expect: {
        status: 200,
        bodyMatches: { visibility: { ...DESERT_VISIBILITY, isPublic: false } },
      },
      write: {
        watch: ['repo_visibility_settings', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'repo_visibility_settings',
              where: `user_id = @owner.id AND repo_url = '${DESERT_URL}'`,
              changed: { is_public: false },
              anyChange: ['updated_at'],
            },
          ],
          inserted: [
            callRecord(
              'secret-visibility.update',
              `${OWNER_DESERT} (not public)`,
              200,
            ),
          ],
        },
      },
    },
  ),
  call(
    'user-repo-visibility-put-same',
    `PUT ${USER_REPO}/secret-visibility`,
    OWNER_DESERT_PARAMS,
    {
      body: { isPublic: true },
      expect: { status: 200, bodyMatches: { visibility: DESERT_VISIBILITY } },
      noDb: true,
    },
  ),
];

export const M2M_SETTINGS_CASES: CallCase[] = [
  ...settingsCases,
  ...sessionRulesCases,
  ...toolCases,
  ...budgetCases,
  ...patternCases,
  ...secretFileCases,
];
