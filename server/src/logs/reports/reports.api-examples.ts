// Example answers of the report routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { BudgetReport } from '../budgets/budgets.types';
import type { ChangeSurfaceReportData } from '../change-surface/change-surface.types';
import type { OkfUsageResponse } from '../okf/okf-usage.types';
import {
  CHANGE_SURFACE_EXAMPLE,
  SESSION_OKF_USAGE_EXAMPLE,
} from '../repositories.api-examples';
import type { AttributionBreakdownReportData } from './attribution-breakdown.service';
import type { AttributionUsageReportData } from './attribution-usage.service';
import type { CacheReadRatioReportData } from './cache-read-ratio.service';
import type { ExecutiveSummaryReport } from './executive-summary.service';
import type { HarnessUsageReportData } from './harness-usage.service';

export const EXECUTIVE_SUMMARY_EXAMPLE: ExecutiveSummaryReport = {
  totalCost: 48.2,
  totalSessions: 20,
  activeUsers: 2,
  teamSize: 5,
  avgCostPerSession: 2.41,
  totalLinesChanged: 4820,
  totalLinesAdded: 3650,
  totalLinesRemoved: 1170,
  avgCostPerLine: 0.01,
  avgLinesPerHour: 602.5,
  avgSessionLengthMs: 1440000,
  excludedSessionCount: 0,
  excludedModels: [],
  previousPeriod: {
    totalCost: 39.6,
    totalSessions: 18,
    activeUsers: 2,
    avgCostPerSession: 2.2,
  },
  weeklyBuckets: [
    { weekStart: '2026-11-02', sessionCount: 11, totalCost: 25.1 },
    { weekStart: '2026-11-09', sessionCount: 9, totalCost: 23.1 },
  ],
  modelMix: [
    {
      model: 'claude-opus-5-5',
      sessionCount: 20,
      share: 1,
      cost: 48.2,
      costShare: 1,
    },
  ],
  topSessions: [
    {
      startTime: '2026-11-10 09:12:00+00',
      userEmail: 'alex@example.com',
      branch: 'feature/discounts',
      workTimeMs: 4320000,
      cost: 9.64,
      model: 'claude-opus-5-5',
      inputTokens: 21000,
      outputTokens: 64000,
      cacheReadTokens: 7400000,
      cacheWriteTokens: 310000,
      costUnavailableReason: null,
      unpricedModels: [],
      dominantEffort: 'high',
    },
  ],
  engineerBreakdown: [
    {
      userEmail: 'alex@example.com',
      sessionCount: 12,
      share: 0.7,
      totalCost: 33.74,
      avgCostPerSession: 2.81,
      avgSessionLengthMs: 1500000,
      costPerLine: 0.0102,
      linesPerHour: 662,
      subAgentsPerSession: 1.5,
    },
    {
      userEmail: 'sam@example.com',
      sessionCount: 8,
      share: 0.3,
      totalCost: 14.46,
      avgCostPerSession: 1.81,
      avgSessionLengthMs: 1350000,
      costPerLine: 0.0096,
      linesPerHour: 503,
      subAgentsPerSession: 0.5,
    },
  ],
  advisorSpend: {
    evaluationCount: 14,
    distinctInvokingSessions: 9,
    costUsd: 0.31,
  },
  attributionSpend: {
    evaluationCount: 26,
    distinctInvokingSessions: 20,
    costUsd: 0.18,
  },
};

const SESSIONS_CACHE = {
  sessionCount: 20,
  cacheReadTokens: 38000000,
  cacheWriteTokens: 2000000,
  cacheWrite5mTokens: 1600000,
  cacheWrite1hTokens: 400000,
  ratio: 0.95,
};

const TREE_CACHE = {
  sessionCount: 42,
  cacheReadTokens: 45000000,
  cacheWriteTokens: 5000000,
  cacheWrite5mTokens: 4600000,
  cacheWrite1hTokens: 400000,
  ratio: 0.9,
};

export const CACHE_READ_RATIO_EXAMPLE: CacheReadRatioReportData = {
  root: {
    ...SESSIONS_CACHE,
    cacheReadCost: 15.2,
    cacheWriteCost: 11.2,
    undefinedRatioSessionCount: 1,
  },
  withDescendants: {
    ...TREE_CACHE,
    cacheReadCost: 16.1,
    cacheWriteCost: 14.9,
    undefinedRatioSessionCount: 1,
  },
  buckets: [
    {
      bucket: '2026-11-10',
      root: SESSIONS_CACHE,
      withDescendants: TREE_CACHE,
    },
  ],
  causes: {
    scope: 'root',
    thresholdTokens: 25000,
    thresholdSource: 'default',
    staleSessionCount: 0,
    sessionsWithoutCauseData: 0,
    totalCreationTokens: 2000000,
    compaction: { turns: 4, creationTokens: 300000, share: 0.15 },
    fileReread: { turns: 9, creationTokens: 700000, share: 0.35 },
    unattributed: { turns: 61, creationTokens: 1000000, share: 0.5 },
  },
};

export const HARNESS_USAGE_EXAMPLE: HarnessUsageReportData = {
  inventoryReported: true,
  elementCount: 2,
  neverUsedCount: 1,
  totalUses: 120,
  sessionCount: 20,
  rows: [
    {
      kind: 'skill',
      name: 'release-notes',
      mcpServer: null,
      mcpConnected: null,
      uses: 0,
      inputTokens: 0,
      outputTokens: 0,
      countPct: 0,
      tokenPct: 0,
      schemaSizeTokens: null,
      schemaSizeReported: false,
      firstSeen: '2026-10-01T08:00:00.000Z',
      lastSeen: '2026-11-10T09:12:03.000Z',
      removed: false,
      source: 'project',
    },
    {
      kind: 'tool',
      name: 'Bash',
      mcpServer: null,
      mcpConnected: null,
      uses: 120,
      inputTokens: 1900,
      outputTokens: 21400,
      countPct: 100,
      tokenPct: 100,
      schemaSizeTokens: null,
      schemaSizeReported: false,
      firstSeen: null,
      lastSeen: null,
      removed: false,
      source: null,
    },
  ],
};

export const OKF_USAGE_REPORT_EXAMPLE: OkfUsageResponse = {
  ...SESSION_OKF_USAGE_EXAMPLE,
  unit: 'sessions',
  summary: {
    unitsRead: 2,
    unitsTotal: 20,
    reads: 3,
    tokens: 2150,
    cost: 0.031,
    readsWithoutCost: 0,
    spend: 48.2,
  },
};

export const CHANGE_SURFACE_REPORT_EXAMPLE: ChangeSurfaceReportData = {
  repo: CHANGE_SURFACE_EXAMPLE,
  sessionsWithChanges: 1,
  noChangeSessions: 2,
  perSessionMedian: {
    changedFiles: 3,
    foldersTouched: 2,
    concentration: 71,
    filesPerFolder: 1.5,
    topLevelModules: 2,
    folderEntropyNorm: 0.918,
    singleFileFolderShare: 0.5,
  },
  inventory: {
    capturedAt: '2026-11-10T09:12:03.000Z',
    branch: 'main',
    trackedFiles: 300,
    trackedLines: 24800,
    trackedBinaryFiles: 12,
  },
  shareOfTrackedFiles: 0.01,
  shareOfTrackedLines: 0.005,
  groups: null,
  buckets: [
    {
      bucketStart: '2026-11-09T00:00:00.000Z',
      sessions: 1,
      concentration: 71,
    },
  ],
  truncated: false,
};

export const ATTRIBUTION_BREAKDOWN_EXAMPLE: AttributionBreakdownReportData = {
  totalSessionCount: 20,
  totalCostUsd: 48.2,
  orphanedSessionCount: 0,
  sections: [
    {
      key: 'work_type',
      label: 'Type of work',
      type: 'string',
      fanOut: false,
      rows: [
        { value: 'feature', sessionCount: 12, share: 0.6, costUsd: 34.1 },
        { value: 'bugfix', sessionCount: 6, share: 0.3, costUsd: 11.9 },
        { value: 'Not determined', sessionCount: 1, share: 0.05, costUsd: 1.4 },
        { value: 'Unattributed', sessionCount: 1, share: 0.05, costUsd: 0.8 },
      ],
    },
  ],
};

export const ATTRIBUTION_USAGE_EXAMPLE: AttributionUsageReportData = {
  evaluationCount: 3,
  distinctSessionCount: 2,
  totalCostUsd: 0.03,
  avgCostUsd: 0.01,
  outcomeBreakdown: [
    { outcome: 'applied', count: 2, costUsd: 0.02 },
    { outcome: 'ignored_stale', count: 0, costUsd: 0 },
    { outcome: 'failed', count: 1, costUsd: 0.01 },
  ],
  byDay: [{ date: '2026-11-10', count: 3 }],
  topReevaluatedSessions: [
    {
      sessionId: '5b0c7d1e-3f52-4a86-9c1d-7e20a4b6f913',
      evaluationCount: 2,
      costUsd: 0.02,
    },
    {
      sessionId: 'c41f9a08-6d2b-4e77-8a35-1b9e0d57c2f4',
      evaluationCount: 1,
      costUsd: 0.01,
    },
  ],
};

export const BUDGET_REPORT_EXAMPLE: BudgetReport = {
  budgets: [],
  noBudgetPeriods: [
    {
      start: '2026-10-31T23:00:00.000Z',
      end: '2026-11-30T23:00:00.000Z',
      spendMicros: 48200000,
    },
    {
      start: '2026-09-30T22:00:00.000Z',
      end: '2026-10-31T23:00:00.000Z',
      spendMicros: 96400000,
    },
  ],
};
