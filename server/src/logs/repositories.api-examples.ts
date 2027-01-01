// Example answers of the repository and session routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.
import type { RepoConfigJson } from '../database/schema/index';
import type {
  ChangeSurfaceAggregate,
  ChangeSurfaceFileRow,
  ChangeSurfaceTimeline,
} from './change-surface/change-surface.types';
import type { SessionLogPartsManifest } from './dto/session-log-parts.dto';
import type {
  HookRepositorySummary,
  HookStateDetail,
} from './hook-state.service';
import type { OkfUsageResponse } from './okf/okf-usage.types';
import type { CostBreakdown } from './otel-cost.sql';
import type {
  ExportSessionRow,
  RepoSettingsResponse,
} from './repositories.service';
import type { SessionEffortResponse } from './session-effort.service';
import type {
  SessionTag,
  SessionTagValuesResponse,
} from './session-tags.reader';

const SESSION_ID = '5b0c7d1e-3f52-4a86-9c1d-7e20a4b6f913';
const OTHER_SESSION_ID = 'c41f9a08-6d2b-4e77-8a35-1b9e0d57c2f4';
const FIRST_PROMPT = 'Add a discount field to the checkout form';

export const REPOSITORIES_EXAMPLE = [
  { id: 7, repoUrl: 'https://github.com/example/shop' },
  { id: 9, repoUrl: 'https://github.com/example/warehouse' },
];

export const REPOSITORY_LOOKUP_EXAMPLE = { repoId: 7 };

export const HOOK_REPOSITORIES_EXAMPLE: HookRepositorySummary[] = [
  {
    id: 7,
    repoUrl: 'https://github.com/example/shop',
    hookVersion: '5.1.0',
    outdated: true,
    issueCount: 2,
  },
];

export const HOOK_STATE_EXAMPLE: HookStateDetail = {
  repoUrl: 'https://github.com/example/shop',
  hookVersion: '5.1.0',
  latestVersion: '5.2.0',
  outdated: true,
  lastActivity: '2026-11-10T15:42:08.000Z',
  logTail: [
    '2026-11-10T15:41:55.120Z [info] upload started',
    '2026-11-10T15:42:07.904Z [warn] upload took longer than expected',
  ],
  nonUploadableLogs: [],
  recommendations: [],
  errors: ['2026-11-10T15:42:07.904Z [warn] upload took longer than expected'],
};

const TEAM_CONFIG: RepoConfigJson = {
  fileCategories: [
    { name: 'tests', patterns: ['^tests/', '\\.test\\.ts$'] },
    { name: 'docs', patterns: ['\\.md$'] },
  ],
  highCacheCreationThreshold: 30000,
  turnEndCostAdvisor: { enabled: true, minSessionCostUsd: 1 },
  sessionAttribution: {
    enabled: true,
    attributes: [
      {
        key: 'work_type',
        label: 'Type of work',
        type: 'string',
        prompt: 'Answer with one of: feature, bugfix, research.',
      },
    ],
  },
};

export const REPOSITORY_EXAMPLE = {
  id: 7,
  repoUrl: 'https://github.com/example/shop',
  repoConfig: TEAM_CONFIG,
};

export const REPOSITORY_SETTINGS_EXAMPLE: RepoSettingsResponse = {
  effectiveConfig: TEAM_CONFIG,
  teamConfig: TEAM_CONFIG,
  userConfig: null,
  teamId: 3,
  canEditTeamConfig: false,
};

export const SESSION_ATTRIBUTION_VALUES_EXAMPLE = {
  work_type: [
    { value: 'feature', sessionCount: 14 },
    { value: 'bugfix', sessionCount: 9 },
  ],
};

export const SESSION_TAG_VALUES_EXAMPLE: SessionTagValuesResponse = {
  tags: {
    'service.component': [
      { value: 'checkout', sessionCount: 12 },
      { value: 'search', sessionCount: 4 },
    ],
  },
  noisyKeys: [],
};

export const REPOSITORY_CONTEXTS_EXAMPLE = [
  { key: 'service.component', value: 'checkout' },
  { key: 'service.component', value: 'search' },
];

export const REPOSITORY_SUMMARY_EXAMPLE = { sessionCount: 128, userCount: 3 };

const COST_BREAKDOWN: CostBreakdown = {
  mainCost: 1.84,
  subagentCost: 0.42,
  utilityCost: 0.01,
  calculatedCost: 2.27,
  telemetryCost: 2.27,
  mismatch: false,
  utilityPricingMissing: false,
  subagentPricingMissing: false,
  unpricedModels: [],
  costExcludesUtilityCalls: false,
  subagentCostFromOtel: false,
};

const SESSION_TAGS: SessionTag[] = [
  { key: 'service.component', value: 'checkout', source: 'otel' },
];

const LAST_RUN = {
  outcome: 'applied',
  finishedAt: '2026-11-10T09:52:31.000Z',
  failureReason: null,
};

export const SESSIONS_EXAMPLE = [
  {
    sessionId: SESSION_ID,
    firstPrompt: FIRST_PROMPT,
    startTime: '2026-11-10T09:12:00.000Z',
    endTime: '2026-11-10T09:51:40.000Z',
    updatedAt: '2026-11-10T09:51:43.000Z',
    gitBranch: 'feature/discounts',
    userEmail: 'alex@example.com',
    totalCost: 2.27,
    costBreakdown: COST_BREAKDOWN,
    computedCost: 2.27,
    hasCostDiscrepancy: false,
    costUnavailableReason: null,
    isFavorite: false,
    userId: 21,
    isHookService: false,
    hasWorkflow: false,
    hasAdvisorAdvice: true,
    claudeVersion: '2.1.310',
    attribution: {
      values: { work_type: 'feature' },
      promptWatermark: 4,
      updatedAt: '2026-11-10T09:52:31.000Z',
    },
    lastRun: LAST_RUN,
    tags: SESSION_TAGS,
    effortMix: [
      {
        model: 'claude-opus-5-5',
        effort: 'high',
        outputTokens: 18200,
        calls: 46,
      },
      {
        model: 'claude-haiku-4-5',
        effort: null,
        outputTokens: 5100,
        calls: 17,
      },
    ],
    dominantEffort: 'high',
  },
];

export const SESSION_IDS_EXAMPLE = [SESSION_ID, OTHER_SESSION_ID];

export const SESSION_BRANCHES_EXAMPLE = [
  {
    branch: 'feature/discounts',
    sessionCount: 6,
    latestEndTime: '2026-11-10 09:51:40+00',
    totalWorkTimeMs: 7380000,
    totalLinesChanged: 912,
    totalLinesChangedOwn: 640,
    totalLinesAdded: 448,
    totalLinesRemoved: 128,
    totalCost: 11.36,
  },
  {
    branch: null,
    sessionCount: 1,
    latestEndTime: '2026-11-03 16:20:11+00',
    totalWorkTimeMs: 240000,
    totalLinesChanged: 0,
    totalLinesChangedOwn: 0,
    totalLinesAdded: 0,
    totalLinesRemoved: 0,
    totalCost: null,
  },
];

export const SESSION_CONTEXTS_EXAMPLE = [
  { key: 'service.component', value: 'checkout' },
];

export const CHANGE_SURFACE_EXAMPLE: ChangeSurfaceAggregate = {
  computed: true,
  repoRootKnown: true,
  changedFiles: 3,
  foldersTouched: 2,
  topLevelModules: ['src', 'tests'],
  concentration: 71,
  band: 'focused',
  filesPerFolder: 1.5,
  largestFolderShare: 0.667,
  folderEntropyNorm: 0.918,
  meanPathDistanceHops: 3,
  singleFileFolders: 1,
  commonAncestorDepth: 0,
  linesAdded: 124,
  linesRemoved: 18,
  diffCoveredFiles: 3,
  outsideRepoFiles: 0,
  outsideRepoLinesAdded: 0,
  outsideRepoLinesRemoved: 0,
  byExtension: [
    { extension: 'ts', files: 3, linesAdded: 124, linesRemoved: 18 },
  ],
  byFileKind: [
    {
      kind: 'source',
      files: 2,
      share: 0.667,
      linesAdded: 80,
      linesRemoved: 18,
    },
    { kind: 'test', files: 1, share: 0.333, linesAdded: 44, linesRemoved: 0 },
  ],
  byChangeKind: { added: 1, modified: 2, deleted: 0 },
  folderDistribution: [
    { folder: 'src/checkout', files: 2, linesAdded: 80, linesRemoved: 18 },
    { folder: 'tests', files: 1, linesAdded: 44, linesRemoved: 0 },
  ],
};

const CHANGED_FILES: ChangeSurfaceFileRow[] = [
  {
    rawPath: '/home/alex/shop/src/checkout/form.ts',
    relPath: 'src/checkout/form.ts',
    folder: 'src/checkout',
    fileKind: 'source',
    extension: 'ts',
    changeKind: 'modified',
    editCalls: 4,
    diffCoveredCalls: 4,
    linesAdded: 62,
    linesRemoved: 15,
    outsideRepo: false,
  },
];

export const CHANGE_SURFACE_FILES_EXAMPLE = {
  files: CHANGED_FILES,
  total: 1,
  truncated: false,
};

export const SESSION_OKF_USAGE_EXAMPLE: OkfUsageResponse = {
  unit: 'agents',
  snapshot: {
    branch: 'main',
    takenAt: '2026-11-10T09:12:03.000Z',
    hasMeta: true,
  },
  bundleRoots: ['docs/kb'],
  externalBundles: [],
  externalBundlesDropped: 0,
  currentFormat: '0.3',
  summary: {
    unitsRead: 2,
    unitsTotal: 3,
    reads: 3,
    tokens: 2150,
    cost: 0.031,
    readsWithoutCost: 0,
    spend: 2.27,
  },
  versions: [
    {
      root: 'docs/kb',
      files: 2,
      okfVersion: '0.3',
      older: false,
      ignored: false,
    },
  ],
  format: { articles: 1, indexFiles: 1, withProblems: 0, groups: [] },
  files: [
    {
      bundle: 'docs/kb',
      path: 'docs/kb/checkout.md',
      inSnapshot: true,
      index: false,
      units: 2,
      reads: 2,
      tokens: 1800,
      cost: 0.026,
    },
    {
      bundle: 'docs/kb',
      path: 'docs/kb/index.md',
      inSnapshot: true,
      index: true,
      units: 1,
      reads: 1,
      tokens: 350,
      cost: 0.005,
    },
  ],
  folders: [{ bundle: 'docs/kb', path: 'docs/kb/', units: 2, search: null }],
  notInSnapshotUnits: 0,
};

const NO_CALLS = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  cost: 0,
};

const LEAD_CALLS = {
  calls: 46,
  inputTokens: 9400,
  outputTokens: 18200,
  cacheReadTokens: 2100000,
  cacheWriteTokens: 88000,
  cost: 1.84,
};

const SUBAGENT_CALLS = {
  calls: 17,
  inputTokens: 6200,
  outputTokens: 5100,
  cacheReadTokens: 640000,
  cacheWriteTokens: 41000,
  cost: 0.42,
};

export const SESSION_EFFORT_EXAMPLE: SessionEffortResponse = {
  total: { cost: 2.27, calls: 64, outputTokens: 23340 },
  dominantEffort: 'high',
  levels: [
    {
      effort: 'high',
      lead: LEAD_CALLS,
      subagents: NO_CALLS,
      total: LEAD_CALLS,
    },
    {
      effort: null,
      lead: NO_CALLS,
      subagents: SUBAGENT_CALLS,
      total: {
        calls: 18,
        inputTokens: 6900,
        outputTokens: 5140,
        cacheReadTokens: 640000,
        cacheWriteTokens: 41000,
        cost: 0.43,
      },
    },
  ],
  models: [
    {
      model: 'claude-opus-5-5',
      effort: 'high',
      calls: 46,
      outputTokens: 18200,
      cost: 1.84,
    },
    {
      model: 'claude-haiku-4-5',
      effort: null,
      calls: 18,
      outputTokens: 5140,
      cost: 0.43,
    },
  ],
  aboveDefault: null,
};

const SUBAGENT_ID = 'agent-a1b2c3d4';

export const SESSION_LOG_PARTS_EXAMPLE: SessionLogPartsManifest = {
  parts: [
    {
      sessionId: SESSION_ID,
      logType: 'claude',
      rev: '12',
      parentSessionId: null,
      agentDescription: null,
      workflowPhase: null,
      workflowRunId: null,
      blocks: [
        {
          rev: '5d2c8e1fa4b07936c1e85d2fa9b374065d2c8e1fa4b07936c1e85d2fa9b37406',
          lines: 1840,
          bytes: 4182733,
        },
        {
          rev: 'e07b3a9d6c51f248b7d09e3a5c61f824e07b3a9d6c51f248b7d09e3a5c61f824',
          lines: 212,
          bytes: 503918,
        },
      ],
    },
    {
      sessionId: SESSION_ID,
      logType: 'artisyn',
      rev: '12',
      parentSessionId: null,
      agentDescription: null,
      workflowPhase: null,
      workflowRunId: null,
      blocks: [
        {
          rev: '91c4f7ab3e6d2058f1a7c94b6e3d805291c4f7ab3e6d2058f1a7c94b6e3d8052',
          lines: 96,
          bytes: 71204,
        },
      ],
    },
    {
      sessionId: SUBAGENT_ID,
      logType: 'claude-subagent',
      rev: '3',
      parentSessionId: SESSION_ID,
      agentDescription: 'Find the checkout tests',
      workflowPhase: null,
      workflowRunId: null,
      blocks: [
        {
          rev: '2ab86f0d4e93c715a08d6b2f4e97c1532ab86f0d4e93c715a08d6b2f4e97c153',
          lines: 58,
          bytes: 90412,
        },
      ],
    },
  ],
  subagentStats: {
    'agent-a1b2c3d4': {
      model: 'claude-haiku-4-5',
      inputTokens: 6200,
      outputTokens: 5100,
      cacheReadTokens: 640000,
      cacheWriteTokens: 41000,
      cacheWrite5mTokens: 41000,
      cacheWrite1hTokens: 0,
      webSearchRequests: 0,
      inputTokensFast: 0,
      outputTokensFast: 0,
      filesEditedWritten: 1,
      linesChanged: 44,
      linesAdded: 44,
      linesRemoved: 0,
      diffLinesCoveredCalls: 1,
      diffLinesTotalCalls: 1,
      shellCalls: 4,
      shellChangeCalls: 0,
      shellLinesAdded: 0,
      shellLinesRemoved: 0,
      shellFilesWithoutLines: 0,
      otelCostUsd: null,
    },
  },
  rootStats: {
    linesChanged: 96,
    filesEditedWritten: 5,
    linesAdded: 80,
    linesRemoved: 18,
    diffLinesCoveredCalls: 5,
    diffLinesTotalCalls: 5,
    shellCalls: 31,
    shellChangeCalls: 2,
    shellLinesAdded: 12,
    shellLinesRemoved: 6,
    shellFilesWithoutLines: 0,
  },
  workflows: [],
  turnEndAdvisor: {
    generatedAt: '2026-11-10T09:51:45.000Z',
    summaryGeneral: 'Most of the cost comes from reading large files again.',
    costFactors: ['The file src/checkout/form.ts was read 6 times.'],
    harnessAdvice: ['Describe the checkout module in CLAUDE.md.'],
    model: 'claude-haiku-4-5',
    costUsd: 0.02,
    inputTokens: 5200,
    outputTokens: 480,
    cacheReadTokens: 0,
    cacheWriteTokens: 8100,
  },
  sessionAttribution: {
    enabled: true,
    attributes: [
      {
        key: 'work_type',
        label: 'Type of work',
        type: 'string',
        prompt: 'Answer with one of: feature, bugfix, research.',
      },
    ],
    values: { work_type: 'feature' },
    evaluatedWatermark: 4,
    currentWatermark: 4,
    lastRun: LAST_RUN,
  },
  harnessSnapshot: {
    snapshotId:
      '3f8a1c5e7b902d4f6a8c1e3b5d7f90213f8a1c5e7b902d4f6a8c1e3b5d7f9021',
    schemaVersion: 1,
    perToolDetailSupported: true,
    skills: [
      {
        name: 'release-notes',
        kind: 'skill',
        source: 'project',
        description: 'Writes the release notes of a version.',
        body: 'List the merged changes and group them by area.',
        path: '.claude/skills/release-notes/SKILL.md',
        bytes: 128,
        contentHash:
          '9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a',
        gitStatus: 'tracked',
      },
    ],
    agents: [],
    mcpServers: [
      {
        name: 'playwright',
        command: 'npx',
        args: ['@playwright/mcp'],
        configSource: 'project',
        connected: true,
        tools: [{ name: 'browser_click', schemaSizeTokens: 210 }],
      },
    ],
    systemContext: {
      totalBytes: 2400,
      files: [
        {
          path: 'CLAUDE.md',
          bytes: 2400,
          contentHash:
            '1c3e5a7b9d1f3c5e7a9b1d3f5c7e9a1b1c3e5a7b9d1f3c5e7a9b1d3f5c7e9a1b',
          gitStatus: 'tracked',
        },
      ],
    },
  },
  tags: SESSION_TAGS,
  tagNoise: { noisyKeys: [], atLimit: false },
  derivedLagging: false,
  liveness: {
    hasOtel: true,
    live: false,
    lastActivityAt: '2026-11-10T09:51:40.000Z',
  },
  serverTime: '2026-11-10T14:00:00.000Z',
};

export const SESSION_LOG_PART_EXAMPLE = [
  {
    type: 'user',
    sessionId: SESSION_ID,
    timestamp: '2026-11-10T09:12:00.000Z',
    message: { role: 'user', content: FIRST_PROMPT },
  },
  {
    type: 'assistant',
    sessionId: SESSION_ID,
    timestamp: '2026-11-10T09:12:06.000Z',
    message: {
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [
        { type: 'text', text: 'I will start with the form component.' },
      ],
      usage: { input_tokens: 4, output_tokens: 31 },
    },
  },
];

export const EXPORT_SCOPE_EXAMPLE: ExportSessionRow[] = [
  {
    sessionId: SESSION_ID,
    firstPrompt: FIRST_PROMPT,
    startTime: '2026-11-10T09:12:00.000Z',
    endTime: '2026-11-10T09:51:40.000Z',
    userId: 21,
    userEmail: 'alex@example.com',
  },
];

export const TIMELINE_EXAMPLE = [
  {
    sessionId: SESSION_ID,
    startTime: '2026-11-10T09:12:00.000Z',
    endTime: '2026-11-10T09:51:40.000Z',
    firstPrompt: FIRST_PROMPT,
    gitBranch: 'feature/discounts',
    userEmail: 'alex@example.com',
    group: null,
    workTimeMs: 1320000,
    totalCost: 2.27,
    filesEditedWritten: 6,
    linesChanged: 140,
    linesAdded: 124,
    linesRemoved: 18,
    filesEditedWrittenOwn: 5,
    linesChangedOwn: 96,
    imageCount: 1,
    imageTotalBytes: 84200,
    mcpCallsTotal: 3,
    mcpCallsByServer: { playwright: 3 },
    fileStatsByCategory: {
      code: { files: 9, bytes: 64100 },
      docs: { files: 2, bytes: 8600 },
    },
    logLineCount: 212,
    cacheReadTokens: 2100000,
    cacheWriteTokens: 88000,
    descendantCacheReadTokens: 640000,
    descendantCacheWriteTokens: 41000,
    webSearchRequests: 0,
    inputTokensFast: 0,
    outputTokensFast: 0,
    costUnavailableReason: null,
    unpricedModels: [],
    isFavorite: false,
  },
];

export const CHANGE_SURFACE_TIMELINE_EXAMPLE: ChangeSurfaceTimeline = {
  bucket: 'day',
  buckets: [
    {
      bucketStart: '2026-11-10T00:00:00.000Z',
      sessions: 2,
      sessionIds: [SESSION_ID, OTHER_SESSION_ID],
      concentration: 64,
      changedFiles: 5,
      foldersTouched: 3,
      topLevelModules: 2,
      linesAdded: 171,
      linesRemoved: 25,
    },
  ],
  groups: null,
};

export const WORK_TIME_EXAMPLE = [
  { day: '2026-11-09T00:00:00.000Z', group: null, workTimeMinutes: 0 },
  { day: '2026-11-10T00:00:00.000Z', group: null, workTimeMinutes: 48.5 },
];
