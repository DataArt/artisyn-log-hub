// Pure state shape, defaults and derivation logic for RepositoryAnalytics.tsx.
// Split out of RepositoryAnalytics.tsx (component-size split) — no JSX here,
// so this stays a plain .ts module rather than .tsx.

import type { TagFilter } from '../../../lib/session-tags';

export interface AnalyticsState {
  range: '1d' | '2d' | '3d' | '1w' | '2w' | '1m' | 'custom';
  customFrom?: string;
  customTo?: string;
  // Widened to accept `attr:<key>` — grouping by a
  // resolved session attribution definition, alongside the existing branch/user options.
  groupBy:
    | 'none'
    | 'branch'
    | 'user'
    | 'effort'
    | `attr:${string}`
    | `tag:${string}`;
  branches: string[];
  users: string[];
  /** `tag=` filters (otel-session-tags), URL `tag`, forwarded on every request. */
  tags: TagFilter[];
  /**
   * Effort-level filter (2026-12-11 effort-level-per-call, URL `aeff`, repeatable; empty value
   * = not reported): keeps sessions whose dominant level is one of these; null = not reported.
   * Timeline views only.
   */
  efforts: (string | null)[];
  view:
    | 'work-time'
    | 'cost'
    | 'files'
    | 'vision'
    | 'mcp'
    | 'productivity'
    | 'log-lines'
    | 'cache-read-ratio'
    // Backed by its own endpoint (analytics/change-surface), bucketed
    // server-side. Its branch in AnalyticsChartArea.tsx returns before the shared
    // timeline payload is consulted.
    | 'change-surface'
    // Table views backed by their own endpoints, rendered by UsageAnalyticsPanel.
    // Every value added here must also be added to the `av` whitelist in analytics-url.ts,
    // or it silently falls back to `work-time` on reload.
    | 'tools'
    | 'tokens'
    | 'productivity-counters'
    | 'active-sessions'
    // Cumulative spend of the current budget period, backed by its own endpoint
    // (analytics/budget-burn, 2026-11-05 budgets-threshold-alerts). No time window, no Group by.
    | 'budget-burn';
  /**
   * The chosen metric of `view` (URL `am`). Undefined = the view's default metric, or a view
   * without metrics. See `DEFAULT_METRIC` in view-metrics.ts.
   */
  metric?: string;
  layout: 'vertical' | 'horizontal';
}

export const DEFAULT_STATE: AnalyticsState = {
  range: '1d',
  groupBy: 'none',
  branches: [],
  users: [],
  tags: [],
  efforts: [],
  view: 'work-time',
  layout: 'vertical',
};

/** Top level of the view selector tree. */
export type AnalyticsViewGroup =
  | 'time-money'
  | 'code-changes'
  | 'tools-mcp-vision'
  | 'activity';

/** The view selector groups, in display order. */
export const VIEW_GROUPS: { value: AnalyticsViewGroup; label: string }[] = [
  { value: 'time-money', label: 'Time & money' },
  { value: 'code-changes', label: 'Code changes' },
  { value: 'tools-mcp-vision', label: 'Tools, MCP & vision' },
  { value: 'activity', label: 'Activity' },
];

/** The explanation the view selector shows for a view or a metric. */
export interface ViewExplain {
  /** What is on the screen. */
  shows: string;
  /** Questions the view or metric answers. */
  questions: string[];
  /** Units, what is counted, and whether sub-agents are included. */
  howToRead: string;
}

export interface AnalyticsViewOption {
  value: AnalyticsState['view'];
  label: string;
  description: string;
  /** Extra words the All views filter and the view selector filter match. */
  synonyms: string[];
  group: AnalyticsViewGroup;
  explain: ViewExplain;
}

/** All Analytics views; views of one group are listed in the order the selector shows them. */
export const VIEW_OPTIONS: AnalyticsViewOption[] = [
  {
    value: 'work-time',
    synonyms: ['hours', 'time'],
    label: 'Work Time',
    description: 'Total autonomous agent work time per session',
    group: 'time-money',
    explain: {
      shows:
        'How long the agent worked on its own in each session, without the time it waited for the user.',
      questions: [
        'When did the agent work the most?',
        'Which sessions ran the longest?',
      ],
      howToRead:
        'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. The time is that of the main session, which already covers the sub-agents it waited for.',
    },
  },
  {
    value: 'cost',
    synonyms: ['expensive', 'spend', 'money'],
    label: 'Cost',
    description: 'Total API cost per session per hour',
    group: 'time-money',
    explain: {
      shows: 'The API cost of the sessions in US dollars.',
      questions: [
        'When was the most money spent?',
        'Which sessions, branches or users cost the most?',
      ],
      howToRead:
        'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. The cost includes all sub-agents. A session that used a model without a price has no cost and adds nothing.',
    },
  },
  {
    value: 'tokens',
    synonyms: ['tokens'],
    label: 'Token Breakdown',
    description:
      'Input, output and cache tokens with the TTL and service-tier splits',
    group: 'time-money',
    explain: {
      shows:
        'A table of input, output, cache read and cache creation tokens, with cache creation split into the 5-minute and the 1-hour cache.',
      questions: [
        'Which kind of tokens makes up most of the usage?',
        'How much is written to the 5-minute and to the 1-hour cache?',
        'How do the tokens change from day to day?',
      ],
      howToRead:
        'Numbers are tokens, summed over the selected sessions and all their sub-agents. The switch in the view shows totals, a split by service tier or a split by UTC day.',
    },
  },
  {
    value: 'cache-read-ratio',
    synonyms: ['cache'],
    label: 'Cache Read Ratio',
    description:
      'Share of input context served from cache instead of rewritten',
    group: 'time-money',
    explain: {
      shows:
        'The share of cached context that was read from the prompt cache instead of being written to it again.',
      questions: [
        'Is the prompt cache reused well?',
        'On which days was the cache rebuilt a lot?',
        'Do sub-agents reuse the cache worse than the main session?',
      ],
      howToRead:
        'Percent, from 0 to 100; higher is cheaper. Vertical layout: two bars per UTC day, the main session alone and the session with all its sub-agents. Horizontal layout: the main session alone. "n/a" means there was no cache traffic.',
    },
  },
  {
    value: 'budget-burn',
    synonyms: ['budget', 'forecast', 'burn rate', 'limit'],
    label: 'Budget Burn',
    description:
      'Cumulative spend of the budget period against the budget, with forecast',
    group: 'time-money',
    explain: {
      shows:
        'The cumulative spend of the current budget period next to the budget, its thresholds, the forecast and the previous period.',
      questions: [
        'Will we stay within the budget?',
        'Are we spending faster than in the previous period?',
        'On which days did the spend jump?',
      ],
      howToRead:
        'US dollars, added up from the start of the budget period, sub-agents included. The view always covers the whole period; without a budget it covers the current month. Branches and users narrow the spend lines only, the budget stays that of the whole repository.',
    },
  },
  {
    value: 'files',
    synonyms: ['files', 'tools'],
    label: 'Files & Tools',
    description: 'Code files, bytes read, edits and lines changed per session',
    group: 'code-changes',
    explain: {
      shows:
        'What the sessions did with files: edit calls, lines changed, and reads per file category. Choose one metric at a time.',
      questions: [
        'When was the most code written?',
        'Which sessions read the most files of a category?',
      ],
      howToRead:
        'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. Edits and lines include sub-agents; reads per category are those of the main session only.',
    },
  },
  {
    value: 'change-surface',
    synonyms: ['files', 'diff'],
    label: 'Change Surface',
    description:
      "How widely a session's file changes spread across folders and modules",
    group: 'code-changes',
    explain: {
      shows:
        'How many files, folders and modules were changed, and how close together the changes were.',
      questions: [
        'Were the changes focused or scattered over the code base?',
        'When did the work touch the most files or modules?',
      ],
      howToRead:
        'One bar per hour, day or week, depending on the length of the period. A file changed by several sessions of a bar counts once. Sub-agents are included.',
    },
  },
  {
    value: 'productivity',
    synonyms: ['lines'],
    label: 'Productivity',
    description: 'Lines and cost efficiency per autonomous hour',
    group: 'code-changes',
    explain: {
      shows:
        'Ratios between the lines changed, the cost and the autonomous work time of the sessions.',
      questions: [
        'How much code does an hour of agent work give?',
        'What does an hour of work or a line of code cost?',
      ],
      howToRead:
        'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. Lines and cost include sub-agents. Sessions for which the ratio cannot be computed are left out.',
    },
  },
  {
    value: 'productivity-counters',
    synonyms: ['counters'],
    label: 'Productivity Counters',
    description:
      'Diff-based lines added and removed, commits and pull requests',
    group: 'code-changes',
    explain: {
      shows:
        'Lines added, lines removed, commits and pull requests of the period, in total and over time.',
      questions: [
        'How many lines were really added and removed?',
        'How many commits and pull requests did the agent make?',
      ],
      howToRead:
        'Lines come from the diffs of the edit calls and of the shell commands. The footnote says how many of them had a diff and what is missing. Sub-agents are included.',
    },
  },
  {
    value: 'tools',
    synonyms: [
      'fail',
      'errors',
      'tool analytics',
      'files',
      'categories',
      'mcp',
    ],
    label: 'Usage Ranking',
    description: 'Tools, MCP servers and file categories ranked, with activity',
    group: 'tools-mcp-vision',
    explain: {
      shows:
        'Three ranked tables: tools and MCP servers by calls, file categories by reads. Each row has a small chart of its activity over the period.',
      questions: [
        'Which tools and MCP servers are used the most?',
        'Which tools fail often?',
        'Which kinds of files does the agent read the most?',
      ],
      howToRead:
        'Counts include all sub-agents; the switch above the Tools table shows the main agent or the sub-agents alone. Unresolved calls are not failures. Each activity chart is scaled to the peak of its own row, so compare shapes, not heights, between rows.',
    },
  },
  {
    value: 'mcp',
    synonyms: ['mcp', 'servers'],
    label: 'MCP Invocations',
    description: 'Total MCP tool calls per session',
    group: 'tools-mcp-vision',
    explain: {
      shows: 'The number of calls to tools of MCP servers.',
      questions: [
        'When were MCP servers used the most?',
        'Which sessions made the most MCP calls?',
      ],
      howToRead:
        'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. Only the calls of the main session count; calls of sub-agents are in Usage Ranking.',
    },
  },
  {
    value: 'vision',
    synonyms: ['images'],
    label: 'Vision',
    description: 'Images examined and total image bytes per session',
    group: 'tools-mcp-vision',
    explain: {
      shows: 'How many images the model looked at and how large they were.',
      questions: [
        'When were the most images examined?',
        'Which sessions work with images the most?',
      ],
      howToRead:
        'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. Only images in the tool results of the main session count, without sub-agents.',
    },
  },
  {
    value: 'active-sessions',
    synonyms: ['running', 'active'],
    label: 'Active Sessions',
    description: 'Sessions in the selected range, most recently active first',
    group: 'activity',
    explain: {
      shows:
        'A table of the sessions of the period with their work time, turns, tokens, cost, tool calls, lines and top tool.',
      questions: [
        'What was worked on most recently?',
        'What did each recent session cost and change?',
      ],
      howToRead:
        'The session with the latest activity is first. "Active" means active within the period, not running now. The figures include all sub-agents. Click a session to open it.',
    },
  },
  {
    value: 'log-lines',
    synonyms: ['lines', 'volume'],
    label: 'Log Lines',
    description: 'Number of JSONL records in the Claude session log',
    group: 'activity',
    explain: {
      shows: 'The size of the session logs, in records.',
      questions: [
        'Which sessions have the longest logs?',
        'When was the most log data recorded?',
      ],
      howToRead:
        'One record is one line of the JSONL transcript. Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked. Only the log of the main session counts, without sub-agents.',
    },
  },
];

/** Table views backed by their own endpoints, rendered by `UsageAnalyticsPanel`. */
const USAGE_VIEWS = [
  'tools',
  'tokens',
  'productivity-counters',
  'active-sessions',
] as const satisfies readonly AnalyticsState['view'][];

export type UsageAnalyticsView = (typeof USAGE_VIEWS)[number];

export function isUsageAnalyticsView(
  view: AnalyticsState['view'],
): view is UsageAnalyticsView {
  return USAGE_VIEWS.some((v) => v === view);
}

export function deriveStartEnd(state: AnalyticsState): {
  startDate: string | undefined;
  endDate: string | undefined;
} {
  const now = new Date();
  const msPerHour = 60 * 60 * 1000;

  switch (state.range) {
    case '1d': {
      const start = new Date(now.getTime() - 24 * msPerHour);
      return { startDate: start.toISOString(), endDate: now.toISOString() };
    }
    case '2d': {
      const start = new Date(now.getTime() - 48 * msPerHour);
      return { startDate: start.toISOString(), endDate: now.toISOString() };
    }
    case '3d': {
      const start = new Date(now.getTime() - 72 * msPerHour);
      return { startDate: start.toISOString(), endDate: now.toISOString() };
    }
    case '1w': {
      const start = new Date(now.getTime() - 7 * 24 * msPerHour);
      return { startDate: start.toISOString(), endDate: now.toISOString() };
    }
    case '2w': {
      const start = new Date(now.getTime() - 14 * 24 * msPerHour);
      return { startDate: start.toISOString(), endDate: now.toISOString() };
    }
    case '1m': {
      const start = new Date(now.getTime() - 30 * 24 * msPerHour);
      return { startDate: start.toISOString(), endDate: now.toISOString() };
    }
    case 'custom': {
      if (!state.customFrom || !state.customTo) {
        return { startDate: undefined, endDate: undefined };
      }
      // Parse as LOCAL midnight/end-of-day, then convert to UTC for the API.
      // Without a timezone suffix, new Date() treats the string as local time.
      return {
        startDate: new Date(`${state.customFrom}T00:00:00`).toISOString(),
        endDate: new Date(`${state.customTo}T23:59:59`).toISOString(),
      };
    }
    default:
      return { startDate: undefined, endDate: undefined };
  }
}
