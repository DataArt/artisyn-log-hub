// Example answers of the tool monitoring routes for the API reference (`example` of
// `@PatReadable`). All data is invented. Constants only: the generator reads them without running
// the code.
import type {
  ToolCallDetailResponse,
  ToolCallListItem,
  ToolCallsPageResponse,
  ToolMonitorConfigView,
  ToolUsageAgg,
  ToolUsageSummaryResponse,
} from './tool-monitoring.types';

const SESSION_ID = '5b0c7d1e-3f52-4a86-9c1d-7e20a4b6f913';

export const TOOL_MONITOR_CONFIG_EXAMPLE: ToolMonitorConfigView = {
  level: 'personal',
  canEdit: true,
  paused: false,
  tools: [
    {
      name: 'gh',
      enabled: true,
      capture: 'full',
      levels: ['personal'],
      lastWrapperAt: '2026-11-10T09:31:07.000Z',
      hint: null,
    },
    {
      name: 'kubectl',
      enabled: true,
      capture: 'meta',
      levels: ['personal', 'team'],
      lastWrapperAt: null,
      hint: 'no_data_yet',
    },
  ],
  wrapStatus: {
    hookVersion: '5.2.0',
    os: 'linux',
    preflight: { ok: true, reason: null },
    breaker: { global: false, tools: [] },
    reportedAt: '2026-11-10T09:12:46.000Z',
  },
  denylist: [
    'bash',
    'sh',
    'zsh',
    'dash',
    'fish',
    'ksh',
    'powershell',
    'pwsh',
    'cmd',
    'wsl',
    'node',
    'tee',
    'env',
    'cygpath',
    'cat',
    'printf',
    'mkdir',
    'date',
    'command',
    'claude',
    'git',
    'npx',
    'npm',
    'sudo',
    'su',
    'doas',
    'runas',
    'exec',
    'nohup',
    'timeout',
    'xargs',
    'time',
    'cd',
    'echo',
    'export',
    'source',
    '.',
    'set',
    'alias',
    'exit',
    'eval',
    'trap',
    'read',
    'test',
    '[',
    'true',
    'false',
    'type',
    'which',
    'where',
  ],
};

const MCP_FIGURES: ToolUsageAgg = {
  calls: 14,
  errors: 1,
  killed: 0,
  noResult: 0,
  empty: 2,
  retried: 3,
  openedFile: 0,
  avgDurationMs: 820,
  inBytes: 2100,
  outBytes: 96000,
};

const CLI_FIGURES: ToolUsageAgg = {
  calls: 6,
  errors: 1,
  killed: 0,
  noResult: 0,
  empty: 1,
  retried: 1,
  openedFile: 2,
  avgDurationMs: 1220,
  inBytes: 240,
  outBytes: 18000,
};

export const TOOL_USAGE_SUMMARY_EXAMPLE: ToolUsageSummaryResponse = {
  range: {
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-12T23:59:59.999Z',
  },
  pendingSessions: 0,
  totals: {
    calls: 20,
    errors: 2,
    killed: 0,
    noResult: 0,
    empty: 3,
    retried: 4,
    openedFile: 2,
    avgDurationMs: 940,
    inBytes: 2340,
    outBytes: 114000,
  },
  groups: {
    mcp: { tools: 1, ...MCP_FIGURES },
    cli: { tools: 1, ...CLI_FIGURES },
  },
  tools: [
    {
      ...MCP_FIGURES,
      channel: 'mcp',
      tool: 'playwright',
      lastUsedAt: '2026-11-10T10:02:31.000Z',
      operations: [
        {
          ...MCP_FIGURES,
          operation: 'browser_click',
          lastUsedAt: '2026-11-10T10:02:31.000Z',
        },
      ],
    },
    {
      ...CLI_FIGURES,
      channel: 'cli',
      tool: 'gh',
      lastUsedAt: '2026-11-10T09:31:07.000Z',
      operations: [
        {
          ...CLI_FIGURES,
          operation: 'pr',
          lastUsedAt: '2026-11-10T09:31:07.000Z',
        },
      ],
    },
  ],
  neverCalled: ['kubectl'],
};

const CALL: ToolCallListItem = {
  callId: '8f2f6a1c-0d53-4b7e-a9c4-3e51d7b80264',
  channel: 'cli',
  tool: 'gh',
  operation: 'pr',
  ts: '2026-11-10T09:31:07.000Z',
  durationMs: 1130,
  status: 'ok',
  hints: ['cut'],
  source: 'both',
  shell: 'bash',
  exitCode: 0,
  inBytes: 7,
  outBytes: 65,
  agentSawBytes: 34,
  toolUseId: 'toolu_example0001',
  agentId: null,
  agentKind: 'root',
  inputPreview: 'gh pr list | head -1',
  real: '/usr/bin/gh',
  signals: [],
  usageId: 903,
  sessionId: SESSION_ID,
  sessionOwner: { id: 42, email: 'alex@example.com' },
};

export const TOOL_CALLS_EXAMPLE: ToolCallsPageResponse = {
  total: 1,
  page: 1,
  pageSize: 50,
  items: [CALL],
};

export const TOOL_CALL_DETAIL_EXAMPLE: ToolCallDetailResponse = {
  call: {
    ...CALL,
    cwd: '/home/alex/shop',
    args: ['pr', 'list'],
    rootSessionId: SESSION_ID,
  },
  output: {
    encoding: 'utf8',
    input: 'gh pr list | head -1',
    stdout:
      '12  New payment form  payment-form\n9  Fix cart total  cart-total\n',
    stderr: '',
    agentSaw: '12  New payment form  payment-form',
  },
  link: { sessionId: SESSION_ID, toolUseId: 'toolu_example0001' },
};
