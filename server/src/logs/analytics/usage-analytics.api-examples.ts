// Example answers of the usage analytics routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { BudgetBurnView, BudgetDto } from '../budgets/budgets.types';
import type {
  ActiveSessionsResponse,
  ClaudeVersionUsageResponse,
  ProductivityAnalyticsResponse,
  TokenAnalyticsResponse,
  ToolAnalyticsResponse,
  ToolAnalyticsRow,
} from './usage-analytics.types';

const BASH: ToolAnalyticsRow = {
  tool: 'Bash',
  mcpServer: null,
  calls: 120,
  successes: 108,
  failures: 9,
  unresolved: 3,
  failureRate: 0.0769,
  durationCoveredCalls: 117,
  durationP50Ms: 820,
  durationMaxMs: 94000,
  durationMeanMs: 3150,
  durationApproximate: true,
  durationBySource: {
    backgroundTask: 0,
    toolUseResult: 80,
    taskTotal: 0,
    timestampDelta: 37,
  },
  parallelBatchCalls: 24,
  activity: [35, 0, 52, 21, 0, 12],
};

const BROWSER_CLICK: ToolAnalyticsRow = {
  tool: 'mcp__playwright__browser_click',
  mcpServer: 'playwright',
  calls: 14,
  successes: 13,
  failures: 1,
  unresolved: 0,
  failureRate: 0.0714,
  durationCoveredCalls: 14,
  durationP50Ms: 340,
  durationMaxMs: 2100,
  durationMeanMs: 480,
  durationApproximate: true,
  durationBySource: {
    backgroundTask: 0,
    toolUseResult: 0,
    taskTotal: 0,
    timestampDelta: 14,
  },
  parallelBatchCalls: 0,
  activity: [0, 0, 14, 0, 0, 0],
};

export const TOOL_ANALYTICS_EXAMPLE: ToolAnalyticsResponse = {
  tools: [BASH, BROWSER_CLICK],
  mainAgent: [BASH],
  subAgent: [BROWSER_CLICK],
  mcpServers: [
    {
      server: 'playwright',
      calls: 14,
      failures: 1,
      unresolved: 0,
      activity: [0, 0, 14, 0, 0, 0],
    },
  ],
  totalCalls: 134,
  parallelBatchCalls: 24,
  fileCategories: [
    {
      category: 'source',
      reads: 86,
      chars: 412000,
      activity: [20, 0, 41, 15, 0, 10],
    },
    {
      category: 'docs',
      reads: 9,
      chars: 58000,
      activity: [6, 0, 3, 0, 0, 0],
    },
  ],
  activityBuckets: {
    start: '2026-11-10T08:00:00.000Z',
    bucketMs: 3600000,
    count: 6,
  },
};

const TOKENS = {
  input: 48000,
  output: 121000,
  cacheRead: 9800000,
  cacheCreation: 410000,
  cacheWrite5m: 300000,
  cacheWrite1h: 110000,
};

export const TOKEN_ANALYTICS_EXAMPLE: TokenAnalyticsResponse = {
  totals: TOKENS,
  byServiceTier: [{ tier: 'standard', ...TOKENS }],
  buckets: [{ bucket: '2026-11-10', ...TOKENS }],
};

export const PRODUCTIVITY_ANALYTICS_EXAMPLE: ProductivityAnalyticsResponse = {
  totals: {
    linesAdded: 912,
    linesRemoved: 240,
    commits: 7,
    pullRequests: 2,
    diffCoveredCalls: 58,
    diffTotalCalls: 60,
    shellCalls: 140,
    shellChangeCalls: 12,
    shellLinesAdded: 210,
    shellLinesRemoved: 95,
    shellFilesWithoutLines: 3,
  },
  buckets: [
    {
      bucket: '2026-11-10',
      linesAdded: 912,
      linesRemoved: 240,
      commits: 7,
      pullRequests: 2,
    },
  ],
};

export const ACTIVE_SESSIONS_EXAMPLE: ActiveSessionsResponse = {
  sessions: [
    {
      sessionId: '5b0c7d1e-3f52-4a86-9c1d-7e20a4b6f913',
      firstPrompt: 'Add a discount field to the checkout form',
      userEmail: 'alex@example.com',
      gitBranch: 'feature/discounts',
      lastActivity: '2026-11-10T09:51:40.000Z',
      workTimeMs: 1320000,
      turns: 4,
      totalTokens: 2907900,
      totalCost: 2.27,
      unpricedModels: [],
      costUnavailableReason: null,
      toolCalls: 63,
      linesAdded: 124,
      linesRemoved: 18,
      topTool: 'Bash',
    },
  ],
  limit: 100,
  truncated: false,
};

export const CLAUDE_VERSION_USAGE_EXAMPLE: ClaudeVersionUsageResponse = {
  rows: [
    {
      userId: 21,
      userEmail: 'alex@example.com',
      sessionsChecked: 18,
      outdatedSessions: 3,
    },
    {
      userId: 24,
      userEmail: 'sam@example.com',
      sessionsChecked: 11,
      outdatedSessions: 0,
    },
  ],
};

const WEEKLY_BUDGET: BudgetDto = {
  id: 13,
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

export const BUDGET_BURN_EXAMPLE: BudgetBurnView = {
  budget: WEEKLY_BUDGET,
  budgets: [WEEKLY_BUDGET],
  filtered: false,
  periodStart: '2026-11-08T23:00:00.000Z',
  periodEnd: '2026-11-15T23:00:00.000Z',
  points: [
    { key: '2026-11-09', cumulativeMicros: 5200000 },
    { key: '2026-11-10', cumulativeMicros: 11900000 },
  ],
  forecastMicros: 41600000,
  previousCumulative: [
    { key: '2026-11-02', cumulativeMicros: 4100000 },
    { key: '2026-11-03', cumulativeMicros: 9000000 },
    { key: '2026-11-04', cumulativeMicros: 15300000 },
    { key: '2026-11-05', cumulativeMicros: 21800000 },
    { key: '2026-11-06', cumulativeMicros: 26400000 },
    { key: '2026-11-07', cumulativeMicros: 26400000 },
    { key: '2026-11-08', cumulativeMicros: 27100000 },
  ],
  anomalyKeys: [],
  spendMicros: 11900000,
};
