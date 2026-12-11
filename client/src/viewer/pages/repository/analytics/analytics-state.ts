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

export const VIEW_OPTIONS: {
  value: AnalyticsState['view'];
  label: string;
  description: string;
  /** Extra words the All views filter matches. */
  synonyms: string[];
}[] = [
  {
    value: 'work-time',
    synonyms: ['hours', 'time'],
    label: 'Work Time',
    description: 'Total autonomous agent work time per session',
  },
  {
    value: 'cost',
    synonyms: ['expensive', 'spend', 'money'],
    label: 'Cost',
    description: 'Total API cost per session per hour',
  },
  {
    value: 'files',
    synonyms: ['files', 'tools'],
    label: 'Files & Tools',
    description: 'Code files, bytes read, edits and lines changed per session',
  },
  {
    value: 'vision',
    synonyms: ['images'],
    label: 'Vision',
    description: 'Images examined and total image bytes per session',
  },
  {
    value: 'mcp',
    synonyms: ['mcp', 'servers'],
    label: 'MCP Invocations',
    description: 'Total MCP tool calls per session',
  },
  {
    value: 'productivity',
    synonyms: ['lines'],
    label: 'Productivity',
    description: 'Lines and cost efficiency per autonomous hour',
  },
  {
    value: 'log-lines',
    synonyms: ['lines', 'volume'],
    label: 'Log Lines',
    description: 'Number of JSONL records in the Claude session log',
  },
  {
    value: 'cache-read-ratio',
    synonyms: ['cache'],
    label: 'Cache Read Ratio',
    description:
      'Share of input context served from cache instead of rewritten',
  },
  {
    value: 'change-surface',
    synonyms: ['files', 'diff'],
    label: 'Change Surface',
    description:
      "How widely a session's file changes spread across folders and modules",
  },
  {
    value: 'tools',
    synonyms: ['fail', 'errors'],
    label: 'Tool Analytics',
    description:
      'Every tool ranked by calls, with success rate, unresolved calls and duration',
  },
  {
    value: 'tokens',
    synonyms: ['tokens'],
    label: 'Token Breakdown',
    description:
      'Input, output and cache tokens with the TTL and service-tier splits',
  },
  {
    value: 'productivity-counters',
    synonyms: ['counters'],
    label: 'Productivity Counters',
    description:
      'Diff-based lines added and removed, commits and pull requests',
  },
  {
    value: 'active-sessions',
    synonyms: ['running', 'active'],
    label: 'Active Sessions',
    description: 'Sessions in the selected range, most recently active first',
  },
  {
    value: 'budget-burn',
    synonyms: ['budget', 'forecast', 'burn rate', 'limit'],
    label: 'Budget Burn',
    description:
      'Cumulative spend of the budget period against the budget, with forecast',
  },
];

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
