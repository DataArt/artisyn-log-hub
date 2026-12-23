/**
 * Response DTOs for the four usage-analytics endpoints.
 *
 * Mirrored verbatim in `client/src/models/repositories.ts`. The four `analytics/*` routes and
 * the four `reports/*` routes return these same shapes from these same services, so a report
 * and its analytics view can never disagree.
 *
 * Every figure here is aggregated from pre-computed columns (`session_stats`,
 * `session_tool_stats`) — no endpoint in this module parses `logs.body`.
 */

/** Which source produced a tool call's duration. Displayed, never inferred. */
export type DurationSource =
  | 'backgroundTask'
  | 'toolUseResult'
  | 'taskTotal'
  | 'timestampDelta';

/** Calls of one tool. */
export interface ToolAnalyticsRow {
  /** Name of the tool, such as `Bash`. A tool of an MCP server is `mcp__<server>__<tool>`. */
  tool: string;
  /** The MCP server of the tool. Null for a built-in tool. */
  mcpServer: string | null;
  /** Number of calls. */
  calls: number;
  /** Number of calls that succeeded. */
  successes: number;
  /**
   * Number of calls that returned an error, or that moved to the background and ended without
   * success. Rejected and interrupted calls are in `unresolved`.
   */
  failures: number;
  /**
   * Number of calls without a known outcome: the transcript has no result, the call was rejected or
   * interrupted, or it moved to the background and its end was not recorded.
   */
  unresolved: number;
  /** `failures` divided by the calls that succeeded or failed, 0 to 1. Null when there are none. */
  failureRate: number | null;
  /** Number of calls with a known duration, on which the durations are based. */
  durationCoveredCalls: number;
  /** Median duration in milliseconds. Null when no duration is known. */
  durationP50Ms: number | null;
  /** Longest duration in milliseconds. Null when no duration is known. */
  durationMaxMs: number | null;
  /** Average duration in milliseconds. Null when no duration is known. */
  durationMeanMs: number | null;
  /**
   * Whether `durationP50Ms` is estimated from ranges of durations instead of the single calls.
   * Always true here.
   */
  durationApproximate: boolean;
  /**
   * Number of calls by where their duration comes from: `backgroundTask` (calls that moved to the
   * background, timed until they reported their end), `toolUseResult` (Claude Code recorded the
   * duration), `taskTotal` (sub-agents for which it recorded the total) and `timestampDelta` (timed
   * by the clock from the call to its result, which can include waiting for a permission).
   */
  durationBySource: Record<DurationSource, number>;
  /** Number of calls that ran at the same time as others of the same answer. */
  parallelBatchCalls: number;
}

/** Calls of all tools of one MCP server. */
export interface McpServerRow {
  /** Name of the MCP server. */
  server: string;
  /** Number of calls. */
  calls: number;
  /**
   * Number of calls that returned an error, or that moved to the background and ended without
   * success.
   */
  failures: number;
  /** Number of calls without a known outcome. */
  unresolved: number;
}

/** Tool calls of the sessions of a repository. */
export interface ToolAnalyticsResponse {
  /** All tools, the most called first. */
  tools: ToolAnalyticsRow[];
  /** The part of these calls made by the sessions themselves. */
  mainAgent: ToolAnalyticsRow[];
  /** The part of these calls made by sub-agents. */
  subAgent: ToolAnalyticsRow[];
  /** The calls of MCP tools by server, the most called first. */
  mcpServers: McpServerRow[];
  /**
   * Number of all calls of the sessions and their sub-agents, failed and unresolved ones included.
   */
  totalCalls: number;
  /** Number of calls that ran at the same time as others of the same answer. */
  parallelBatchCalls: number;
}

/** Tokens by kind. */
export interface TokenTotals {
  /** Input tokens, without the prompt cache. */
  input: number;
  /** Output tokens. */
  output: number;
  /** Tokens read from the prompt cache. */
  cacheRead: number;
  /** Tokens written to the prompt cache, those of the two fields below together. */
  cacheCreation: number;
  /** The part of `cacheCreation` that is kept for 5 minutes. */
  cacheWrite5m: number;
  /** The part of `cacheCreation` that is kept for 1 hour, which costs more. */
  cacheWrite1h: number;
}

/** Tokens used by the sessions of a repository. */
export interface TokenAnalyticsResponse {
  /** All tokens of the period. */
  totals: TokenTotals;
  /**
   * Tokens by the service tier of the Claude API, the one with the most `input` and `output` tokens
   * first.
   */
  byServiceTier: ({
    /** Service tier, such as `standard`. `unknown` stands for calls that reported none. */
    tier: string;
  } & TokenTotals)[];
  /**
   * Tokens by day, in order of time. All tokens of a session count on the day it started; days
   * without sessions are left out.
   */
  buckets: ({
    /** Day in UTC, as `YYYY-MM-DD`. */
    bucket: string;
  } & TokenTotals)[];
}

/** What the sessions produced. */
export interface ProductivityTotals {
  /**
   * Lines added, by the differences that the transcripts recorded for edits of files. Sub-agents
   * included.
   */
  linesAdded: number;
  /** Lines removed, by the same differences. Sub-agents included. */
  linesRemoved: number;
  /**
   * Number of `git commit` commands that were run, whether they succeeded or not. Sub-agents
   * included.
   */
  commits: number;
  /**
   * Number of `gh pr create` commands that were run, whether they succeeded or not. Sub-agents
   * included.
   */
  pullRequests: number;
  /**
   * Number of edits with a recorded difference, which `linesAdded` and `linesRemoved` count.
   * Sub-agents included.
   */
  diffCoveredCalls: number;
  /**
   * Number of edits that could have one, sub-agents included. When `diffCoveredCalls` is lower, the
   * added and removed lines are incomplete.
   */
  diffTotalCalls: number;
}

/** What the sessions that started on one day produced. */
export interface ProductivityBucket {
  /** Day in UTC, as `YYYY-MM-DD`. */
  bucket: string;
  /**
   * Lines added, by the differences that the transcripts recorded for edits of files. Sub-agents
   * included.
   */
  linesAdded: number;
  /** Lines removed, by the same differences. Sub-agents included. */
  linesRemoved: number;
  /**
   * Number of `git commit` commands that were run, whether they succeeded or not. Sub-agents
   * included.
   */
  commits: number;
  /**
   * Number of `gh pr create` commands that were run, whether they succeeded or not. Sub-agents
   * included.
   */
  pullRequests: number;
}

/** What the sessions of a repository produced. */
export interface ProductivityAnalyticsResponse {
  /** The whole period. */
  totals: ProductivityTotals;
  /** The same by day, in order of time. Days without sessions are left out. */
  buckets: ProductivityBucket[];
}

/** One session with its main figures. */
export interface ActiveSessionRow {
  /** Id that Claude Code gave the session. */
  sessionId: string;
  /** Text of the first prompt. Sessions without one are left out, so it is never null here. */
  firstPrompt: string | null;
  /** Email address of the user who recorded the session. */
  userEmail: string;
  /** Git branch of the session. Null when it is unknown. */
  gitBranch: string | null;
  /**
   * When the session ended, that is the time of its last recorded activity, ISO 8601. The time it
   * started when no end is known.
   */
  lastActivity: string;
  /** Time in milliseconds from each prompt to the end of its answer, added up. */
  workTimeMs: number;
  /** Number of prompts with their answers in the session, without sub-agents. */
  turns: number;
  /** All tokens, those read from and written to the prompt cache too, sub-agents included. */
  totalTokens: number;
  /**
   * Cost in US dollars, sub-agents and calls outside the transcript included. Null when a model has
   * no price or no answer of the model is stored.
   */
  totalCost: number | null;
  /**
   * Ids of the models without a price in Log Hub, in alphabetical order. Empty when all have one.
   */
  unpricedModels: string[];
  /**
   * `unknown-model` when some model of the session, sub-agents included, has no price in Log Hub,
   * so `totalCost` is null. Null otherwise.
   */
  costUnavailableReason: 'unknown-model' | null;
  /** Number of tool calls, sub-agents included. */
  toolCalls: number;
  /** Lines added by edits of files, sub-agents included. */
  linesAdded: number;
  /** Lines removed by edits of files, sub-agents included. */
  linesRemoved: number;
  /** The tool called most often, sub-agents included. Null when no tool was called. */
  topTool: string | null;
}

/** Sessions of a repository with their main figures. */
export interface ActiveSessionsResponse {
  /** The sessions, the last active first. */
  sessions: ActiveSessionRow[];
  /** Most sessions that the answer can hold: the `limit` of the request or its default. */
  limit: number;
  /** Whether the period has more sessions than `limit`. */
  truncated: boolean;
}

export const ACTIVE_SESSIONS_DEFAULT_LIMIT = 100;
export const ACTIVE_SESSIONS_MAX_LIMIT = 500;

// One user's row in the Claude Code version usage report.
/** Versions of Claude Code used by one user. */
export interface ClaudeVersionUsageRow {
  /** Log Hub id of the user who recorded these sessions. */
  userId: number;
  /** Email address of the user. */
  userEmail: string;
  /**
   * Number of sessions with a known version of Claude Code, for a time when Log Hub knows the
   * stable release.
   */
  sessionsChecked: number;
  /** Number of these sessions whose version was older than the stable release when they started. */
  outdatedSessions: number;
}

/** Outdated versions of Claude Code by user. */
export interface ClaudeVersionUsageResponse {
  /** Users with outdated sessions first, then by email address. */
  rows: ClaudeVersionUsageRow[];
}
