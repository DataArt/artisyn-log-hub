// Example answers of the budget routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { BudgetNoticesPage } from './budget-notices.service';
import type { BudgetEventsPage } from './budgets.service';
import type {
  BudgetDto,
  SpendSessionDto,
  SpendSessionsResult,
  SpendSlice,
  SpendView,
} from './budgets.types';

const REPO_BUDGET: BudgetDto = {
  id: 12,
  scopeKind: 'repo',
  period: 'week',
  amountMicros: 40000000,
  thresholds: [50, 80, 100],
  timeZone: 'Europe/Berlin',
  label: 'Weekly $40.00',
  currentPeriod: {
    start: '2026-11-08T23:00:00.000Z',
    end: '2026-11-15T23:00:00.000Z',
  },
  createdAt: '2026-10-02T08:15:00.000Z',
  updatedAt: '2026-10-02T08:15:00.000Z',
};

const TEAM_BUDGET: BudgetDto = {
  ...REPO_BUDGET,
  id: 15,
  scopeKind: 'team',
};

export const REPO_BUDGETS_EXAMPLE = {
  budgets: [REPO_BUDGET],
  canManage: true,
};

export const TEAM_BUDGETS_EXAMPLE = {
  budgets: [TEAM_BUDGET],
  canManage: false,
};

export const BUDGET_EVENTS_EXAMPLE: BudgetEventsPage = {
  items: [
    {
      id: 341,
      createdAt: '2026-11-11T14:20:05.000Z',
      actorEmail: null,
      budgetId: 12,
      budgetLabel: 'Weekly $40.00',
      budgetDeleted: false,
      eventType: 'threshold_crossed',
      details: {
        threshold: 50,
        spendMicros: 20400000,
        periodStart: '2026-11-08T23:00:00.000Z',
      },
    },
    {
      id: 297,
      createdAt: '2026-10-02T08:15:00.000Z',
      actorEmail: 'alex@example.com',
      budgetId: 12,
      budgetLabel: 'Weekly $40.00',
      budgetDeleted: false,
      eventType: 'created',
      details: {
        after: {
          period: 'week',
          amountMicros: 40000000,
          thresholds: [50, 80, 100],
          timeZone: 'Europe/Berlin',
        },
      },
    },
  ],
  nextBefore: null,
};

export const TEAM_BUDGET_EVENTS_EXAMPLE: BudgetEventsPage = {
  items: [
    {
      id: 352,
      createdAt: '2026-11-12T10:05:31.000Z',
      actorEmail: 'sam@example.com',
      budgetId: null,
      budgetLabel: 'Monthly $500.00',
      budgetDeleted: true,
      eventType: 'deleted',
      details: {
        before: {
          period: 'month',
          amountMicros: 500000000,
          thresholds: [80, 100],
          timeZone: 'Europe/Berlin',
        },
      },
    },
  ],
  nextBefore: 352,
};

const COSTLY_SESSION: SpendSessionDto = {
  sessionId: '5b0c7d1e-3f52-4a86-9c1d-7e20a4b6f913',
  repoId: 7,
  teamId: null,
  startTime: '2026-11-10T09:12:44.000Z',
  userEmail: 'alex@example.com',
  branch: 'feature/checkout',
  micros: 11900000,
  source: 'hook',
  firstPrompt: 'Rewrite the checkout page with the new payment form',
};

export const SPEND_SESSIONS_EXAMPLE: SpendSessionsResult = {
  sessions: [
    COSTLY_SESSION,
    {
      sessionId: 'c41f9a08-6d2b-4e77-8a35-1b9e0d57c2f4',
      repoId: 7,
      teamId: null,
      startTime: '2026-11-10T13:40:10.000Z',
      userEmail: 'alex@example.com',
      branch: null,
      micros: 2900000,
      source: 'otel',
      firstPrompt: 'Why does the cart total ignore the discount?',
    },
  ],
  truncated: false,
};

export const TEAM_SPEND_SESSIONS_EXAMPLE: SpendSessionsResult = {
  sessions: [{ ...COSTLY_SESSION, teamId: 3 }],
  truncated: false,
};

const MODEL_SLICE: SpendSlice = {
  kind: 'model',
  rows: [
    {
      key: 'claude-opus-5-5',
      label: 'claude-opus-5-5',
      sessions: 6,
      micros: 18000000,
      share: 0.75,
    },
    {
      key: 'claude-haiku-4-5',
      label: 'claude-haiku-4-5',
      sessions: 9,
      micros: 6000000,
      share: 0.25,
    },
  ],
};

const REPO_SLICE: SpendSlice = {
  kind: 'repo',
  rows: [
    {
      key: 'https://github.com/example/shop',
      label: 'example/shop',
      sessions: 10,
      micros: 24000000,
      share: 1,
    },
  ],
};

const OTHER_SLICES: SpendSlice[] = [
  {
    kind: 'branch',
    rows: [
      {
        key: 'feature/checkout',
        label: 'feature/checkout',
        sessions: 4,
        micros: 15000000,
        share: 0.625,
      },
      {
        key: 'main',
        label: 'main',
        sessions: 6,
        micros: 9000000,
        share: 0.375,
      },
    ],
  },
  {
    kind: 'subagent',
    rows: [
      {
        key: '__main__',
        label: 'Main agent',
        sessions: 10,
        micros: 19200000,
        share: 0.8,
      },
      {
        key: 'code-reviewer',
        label: 'code-reviewer',
        sessions: 3,
        micros: 4800000,
        share: 0.2,
      },
    ],
  },
  {
    kind: 'skill',
    rows: [
      {
        key: 'release-notes',
        label: 'release-notes',
        sessions: 1,
        micros: 1200000,
        share: 0.05,
      },
      {
        key: '__not_reported__',
        label: 'Not reported',
        sessions: 10,
        micros: 22800000,
        share: 0.95,
      },
    ],
  },
  {
    kind: 'mcp',
    rows: [
      {
        key: 'playwright',
        label: 'playwright',
        sessions: 2,
        micros: 2400000,
        share: 0.1,
      },
      {
        key: '__not_reported__',
        label: 'Not reported',
        sessions: 10,
        micros: 21600000,
        share: 0.9,
      },
    ],
  },
];

export const REPO_SPEND_EXAMPLE: SpendView = {
  restricted: false,
  period: 'week',
  offset: 0,
  timeZone: 'Europe/Berlin',
  periodStart: '2026-11-08T23:00:00.000Z',
  periodEnd: '2026-11-15T23:00:00.000Z',
  isCurrent: true,
  elapsedUnits: 4,
  totalUnits: 7,
  budget: REPO_BUDGET,
  canManage: true,
  spendMicros: 24000000,
  sessions: 10,
  unpricedTrees: 0,
  otelOnlyTrees: 1,
  forecast: {
    burnRateMicrosPerUnit: 6000000,
    forecastMicros: 42000000,
    percentUsed: 60,
    unitsLeft: 2.6666666666666665,
    status: 'ok',
    overspendRisk: true,
    unit: 'day',
  },
  previous: { spendMicros: 31000000, percentOfCurrentAmount: 77.5 },
  daily: [
    {
      key: '2026-11-09',
      micros: 3000000,
      anomaly: false,
      ratioToAverage: 0.5,
    },
    {
      key: '2026-11-10',
      micros: 15000000,
      anomaly: true,
      ratioToAverage: 2.5,
    },
    {
      key: '2026-11-11',
      micros: 2400000,
      anomaly: false,
      ratioToAverage: 0.4,
    },
    {
      key: '2026-11-12',
      micros: 3600000,
      anomaly: false,
      ratioToAverage: 0.6,
    },
    { key: '2026-11-13', micros: 0, anomaly: false, ratioToAverage: 0 },
    { key: '2026-11-14', micros: 0, anomaly: false, ratioToAverage: 0 },
    { key: '2026-11-15', micros: 0, anomaly: false, ratioToAverage: 0 },
  ],
  slices: [
    MODEL_SLICE,
    {
      kind: 'user',
      rows: [
        {
          key: 'alex@example.com',
          label: 'alex@example.com',
          sessions: 10,
          micros: 24000000,
          share: 1,
        },
      ],
    },
    REPO_SLICE,
    ...OTHER_SLICES,
  ],
  tagKeys: ['ticket'],
  costlySessions: {
    mean: 2400000,
    sigma: 3180000,
    items: [{ ...COSTLY_SESSION, level: 2 }],
  },
  crossedThresholds: [50],
};

export const TEAM_SPEND_EXAMPLE: SpendView = {
  ...REPO_SPEND_EXAMPLE,
  budget: TEAM_BUDGET,
  canManage: false,
  slices: [
    MODEL_SLICE,
    {
      kind: 'user',
      rows: [
        {
          key: 'alex@example.com',
          label: 'alex@example.com',
          sessions: 6,
          micros: 16800000,
          share: 0.7,
        },
        {
          key: 'sam@example.com',
          label: 'sam@example.com',
          sessions: 4,
          micros: 7200000,
          share: 0.3,
        },
      ],
    },
    REPO_SLICE,
    ...OTHER_SLICES,
  ],
  costlySessions: {
    mean: 2400000,
    sigma: 3180000,
    items: [{ ...COSTLY_SESSION, teamId: 3, level: 2 }],
  },
};

export const BUDGET_NOTICES_EXAMPLE: BudgetNoticesPage = {
  items: [
    {
      id: 88,
      createdAt: '2026-11-11T14:20:05.000Z',
      read: false,
      threshold: 50,
      spendMicros: 20400000,
      amountMicros: 40000000,
      budgetLabel: 'Weekly $40.00',
      scopeLabel: 'example/shop',
      period: 'week',
      periodStart: '2026-11-08T23:00:00.000Z',
      periodEnd: '2026-11-15T23:00:00.000Z',
      link: { repoId: 7, period: 'week', offset: 0 },
    },
  ],
  unreadCount: 1,
  nextBefore: null,
};
