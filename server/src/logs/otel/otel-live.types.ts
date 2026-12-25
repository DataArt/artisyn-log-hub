// Shapes of the OTEL Live view (2026-11-04 otel-live-view): the two read routes
// `GET /api/v1/otel/live/status` and `GET /api/v1/otel/live` (API changes section of the plan),
// plus the internal seam between the live SQL, the pure tree builder and the reader (DD-20).
// Money and token sums are decimal strings and times are ISO strings, as in every OTEL DTO.

import type { TeamScope } from '../team-scope';
import type { OtelStructure } from './otel-facts.types';

// ── DTOs ────────────────────────────────────────────────────────────────────────────────

/** How much is running right now. */
export interface OtelLiveStatusResponse {
  /** Whether any session is live. */
  live: boolean;
  /** Sessions with activity in the last 10 minutes. */
  liveSessions: number;
  /** Agents with an API call in the last 10 minutes; the main thread of a session counts as one. */
  liveAgents: number;
  /**
   * Cost of the live sessions since each of them started, as reported by Claude Code, in millionths
   * of a US dollar, as a decimal string.
   */
  costUsdMicros: string;
  /** Activity of the live sessions, minute by minute. */
  spark: OtelLiveSpark;
}

// Per-minute activity of the last `minutes` minutes, oldest first: point `i` covers
// `(now - (minutes - i) min, now - (minutes - 1 - i) min]`, so the last point is the last 60 s.
/** Tokens and cost of the last minutes. The last value covers the last 60 seconds. */
export interface OtelLiveSpark {
  /** How many minutes the lists cover; each has one value per minute, oldest first. */
  minutes: number;
  /** Tokens per minute: input, output, cache read and cache write together. */
  tokens: number[];
  /** Reported cost per minute, each in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string[];
}

export type OtelLiveNodeType =
  | 'home'
  | 'team'
  | 'noteam'
  | 'repo'
  | 'session'
  | 'agent';

/**
 * Figures of a node since its sessions started, not only within the last 2 hours. Sessions that
 * ended recently and are still in the tree are included.
 */
export interface OtelLiveTotals {
  /** Reported cost in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /** Input tokens as a decimal string, without those read from or written to the cache. */
  inputTokens: string;
  /** Output tokens as a decimal string. */
  outputTokens: string;
  /** Tokens read from the prompt cache, as a decimal string. */
  cacheReadTokens: string;
  /** Tokens written to the prompt cache, as a decimal string. */
  cacheWriteTokens: string;
  /**
   * API calls. For a session and the nodes above it sub-agents and utility calls are included; an
   * agent has only its own, and the main thread has no utility calls, so the agents can add up to
   * less than their session.
   */
  calls: number;
  /** Sessions of the node with activity in the last 10 minutes. 0 for an agent. */
  liveSessions: number;
  /**
   * Agents of the node with an API call in the last 10 minutes; the main thread of a session counts
   * as one.
   */
  liveAgents: number;
  /**
   * Milliseconds from the first to the last API call. For a node above the sessions: of its live
   * session that has run longest, 0 when none is live.
   */
  runningMs: number;
  /** Time of the first API call, ISO 8601. Null when there was none. */
  firstEventAt: string | null;
  /** Time of the last API call, ISO 8601. Null when there was none. */
  lastActivityAt: string | null;
}

/** A node of the live tree: everything, a team, a repository, a session or an agent. */
export interface OtelLiveNode {
  /**
   * Names the node; pass it as `node` or `panel`. A session that belongs to several repositories or
   * teams is in the tree once for each. In two repositories of the same team, or two of yours
   * outside teams, its key is the same and stands for the first of them; `repoId` tells them apart.
   */
  key: string;
  /**
   * `home` is the root of the tree; `noteam` holds your sessions in repositories outside any team,
   * and those that the session rules hide from all your teams.
   */
  type: OtelLiveNodeType;
  /** The `key` of the node above it, null for `home`. */
  parentKey: string | null;
  /**
   * Readable name: `Home`, the team, `No team` or the repository URL. For a session the email
   * address of its user and the first 80 characters of its first prompt, or `prompt hidden` when
   * there is none. For an agent its name, or its `agentKey` when none was reported.
   */
  label: string;
  /**
   * Whether it had activity in the last 10 minutes. A node above the sessions is live when one of
   * its sessions is.
   */
  live: boolean;
  /**
   * False for an agent that ended more than 2 hours ago. Such agents are only in `breakdown` and
   * `agents` of a session.
   */
  inTree: boolean;
  /**
   * True for a team in which you see only your own sessions, because its access is restricted and
   * you are neither its owner nor a manager.
   */
  restricted: boolean;
  /** Team the node belongs to. Null for `home` and outside teams. */
  teamId: number | null;
  /**
   * Id of the repository, for a repository, its sessions and their agents. A repository has one id
   * per user: in a team this is the lowest one among the members, outside teams your own. Null for
   * the nodes above.
   */
  repoId: number | null;
  /**
   * Number of the session within this Log Hub, for a session and its agents. Null for the nodes
   * above.
   */
  rootId: number | null;
  /**
   * Id that Claude Code gave the session, the `sessionId` of other routes. Null for the nodes above
   * a session.
   */
  sessionUuid: string | null;
  /**
   * `main` for the main thread of a session, else the id of the sub-agent. Null when the node is
   * not an agent.
   */
  agentKey: string | null;
  /** Email address of the user who runs the session. Null for the nodes above a session. */
  userEmail: string | null;
  /** Cost, tokens and activity of the node. */
  totals: OtelLiveTotals;
}

/** Calls of 5 minutes with the same structure, model, skill and MCP server. */
export interface OtelLiveBucket {
  /** Start of the 5 minutes, ISO 8601. */
  start: string;
  /**
   * `main`: the conversation. `subagent`: a sub-agent. `hidden`: utility calls that are not in the
   * transcript.
   */
  structure: OtelStructure;
  /** Model, empty when not reported. */
  model: string;
  /** Effort level of the calls, null when not reported. Present only with `split=effort`. */
  effort?: string | null;
  /** Skill that was active, empty when none was reported. */
  skill: string;
  /** MCP server the calls were made for, empty when none was reported. */
  mcpServer: string;
  /** Number of API calls. */
  calls: number;
  /** Reported cost in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /** Input tokens as a decimal string, without those read from or written to the cache. */
  inputTokens: string;
  /** Output tokens as a decimal string. */
  outputTokens: string;
  /** Tokens read from the prompt cache, as a decimal string. */
  cacheReadTokens: string;
  /** Tokens written to the prompt cache, as a decimal string. */
  cacheWriteTokens: string;
}

/**
 * How long the API requests or tool runs of 5 minutes took. Comes from trace spans; unfinished ones
 * are left out.
 */
export interface OtelLiveLatencyBucket {
  /** Start of the 5 minutes, ISO 8601. */
  start: string;
  /** `llm`: requests to a model. `tool`: runs of a tool. */
  kind: 'llm' | 'tool';
  /** Number of finished requests or runs. */
  count: number;
  /** Median duration in milliseconds. */
  p50Ms: number;
  /** Duration in milliseconds that 95 % of them did not exceed. */
  p95Ms: number;
  /** How many of them Claude Code reported as not successful. */
  failed: number;
}

/** One API call. */
export interface OtelLiveCallRow {
  /** Identifies the call within the session. */
  callKey: string;
  /** Time Claude Code reported the call, ISO 8601. */
  eventTime: string;
  /** Model, null when not reported. */
  model: string | null;
  /** `main` for the main thread of the session, else the id of the sub-agent. */
  agentKey: string;
  /** Name of the agent, or its `agentKey` when none was reported. */
  agentLabel: string;
  /**
   * `main`: the conversation. `subagent`: a sub-agent. `hidden`: a utility call that is not in the
   * transcript.
   */
  structure: OtelStructure;
  /** Reported cost in millionths of a US dollar, as a decimal string. Null when not reported. */
  costUsdMicros: string | null;
  /** Input tokens, without those read from or written to the cache. */
  inputTokens: number;
  /** Output tokens. */
  outputTokens: number;
  /** Tokens read from the prompt cache. */
  cacheReadTokens: number;
  /** Tokens written to the prompt cache. */
  cacheWriteTokens: number;
  /** Duration of the API request in milliseconds, from its trace span. Null without one. */
  durationMs: number | null;
}

/** Activity of the chosen node over the last 2 hours. */
export interface OtelLiveView {
  /**
   * Average cost per minute over the last 5 minutes, in millionths of a US dollar, as a decimal
   * string.
   */
  costPerMinUsdMicros: string;
  /** Calls, cost and tokens in steps of 5 minutes, oldest first. Only steps with calls. */
  buckets: OtelLiveBucket[];
  /**
   * Durations of API requests and tool runs in steps of 5 minutes, oldest first. Empty when Claude
   * Code sends no traces.
   */
  latency: OtelLiveLatencyBucket[];
  /** Whether `latency` has any entries. */
  hasSpans: boolean;
  /**
   * The nodes directly below the chosen one. For a session: up to 50 of its agents, also those that
   * ended long ago, latest activity first. Empty for an agent.
   */
  breakdown: OtelLiveNode[];
  /** Agents of the session beyond the 50 in `breakdown`, 0 otherwise. */
  moreAgents: number;
  /** For an agent: its latest API calls, at most 50. Null for every other node. */
  calls: OtelLiveCallRow[] | null;
  /**
   * True when the nodes in `breakdown` add up to more than the chosen node, because a session
   * belongs to several of them. It counts once in the total.
   */
  distinctFootnote: boolean;
  // Sankey rows over the 2 h window (2026-11-05 follow-up): per root × model for a parent node,
  // per model × agent for a session, `[]` for an agent. Added later — older clients ignore it.
  /**
   * Cost by session and model; when the chosen node is a session, by model and agent. The 500
   * costliest rows, the rest is left out. Empty for an agent.
   */
  flows: OtelLiveFlowRow[];
  // Per root × 5-min bucket figures over the 2 h window (2026-11-21 cloudwatch-cai-parity), ordered
  // by `rootId`, `start`; only buckets with calls. At most `OTEL_LIVE_ROOT_SERIES_ROWS` rows, whole
  // roots kept by 2 h cost. `[]` for an agent. Added later — older clients ignore it.
  /**
   * Calls, cost and tokens of every session in steps of 5 minutes, by session and time; only steps
   * with calls. At most 1200 rows; beyond that the cheapest sessions are left out as a whole. Empty
   * for an agent.
   */
  rootSeries: OtelLiveRootSeriesRow[];
  // Edit-tool span counts per 5-min bucket × tool (2026-11-21 cloudwatch-cai-parity), ordered by
  // `start`, `tool`; every node type, filtered to the agent on an agent node. Roots that DD-11
  // masks under any of the caller's placements are left out. Added later — older clients ignore it.
  /**
   * Runs of the tools that change files, in steps of 5 minutes, by time and tool. For an agent only
   * its own. Comes from trace spans; empty when Claude Code sends none.
   */
  editsByTool: OtelLiveEditsRow[];
}

/** The calls of one session within 5 minutes. */
export interface OtelLiveRootSeriesRow {
  /** The session: `rootId` of its node. */
  rootId: number;
  /** Start of the 5 minutes, ISO 8601. */
  start: string;
  /** API calls of the session and its sub-agents. */
  calls: number;
  /** Reported cost in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /** Tokens as a decimal string: input, output, cache read and cache write together. */
  tokens: string;
}

export type OtelLiveEditTool = 'Edit' | 'MultiEdit' | 'Write' | 'NotebookEdit';

/** Runs of one file-changing tool within 5 minutes. */
export interface OtelLiveEditsRow {
  /** Start of the 5 minutes, ISO 8601. */
  start: string;
  /** Name of the tool in Claude Code. */
  tool: OtelLiveEditTool;
  /** How often it was started. */
  count: number;
}

/** The calls of one session with one model, over the last 2 hours. */
export interface OtelLiveFlowRow {
  /** The session: `rootId` of its node. */
  rootId: number;
  /** Model, empty when not reported. */
  model: string;
  /** Effort level of the calls, null when not reported. Present only with `split=effort`. */
  effort?: string | null;
  /**
   * Only when the chosen node is a session: `main` for its main thread, else the id of the
   * sub-agent. Null for utility calls, and for every other node.
   */
  agentKey: string | null;
  /**
   * Name of that agent. Null when none was reported, as for the main thread, and when `agentKey` is
   * null.
   */
  agentLabel: string | null;
  /** Reported cost in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
  /** Number of API calls. */
  calls: number;
  /** Tokens as a decimal string: input, output, cache read and cache write together. */
  tokens: string;
}

/** Something the session or agent just did. */
export interface OtelLiveEvent {
  /** Time of the event, ISO 8601. */
  time: string;
  /** `api_request`: a call of a model. `tool`: the run of a tool. */
  kind: 'api_request' | 'tool';
  /** The model, or the name of the tool. Null when not reported. */
  label: string | null;
  /**
   * Reported cost of an API request in millionths of a US dollar, as a decimal string. Null for a
   * tool and when not reported.
   */
  costUsdMicros: string | null;
}

/** A user and what the sessions cost. */
export interface OtelLiveTopUser {
  /** Email address of the user. */
  email: string;
  /** Sessions of the user with activity in the last 10 minutes. */
  liveSessions: number;
  /**
   * Reported cost of the user's sessions in the tree since they started, in millionths of a US
   * dollar, as a decimal string.
   */
  costUsdMicros: string;
}

/** A model and its use over the last 2 hours. */
export interface OtelLiveTopModel {
  /** Model, empty when not reported. */
  model: string;
  /** Effort level of the calls, null when not reported. Present only with `split=effort`. */
  effort?: string | null;
  /** API calls in the last 2 hours. */
  calls: number;
  /** Reported cost in the last 2 hours in millionths of a US dollar, as a decimal string. */
  costUsdMicros: string;
}

/** A repository of the team and what its sessions cost. */
export interface OtelLiveTopRepo {
  /** Id of the repository, as in `repoId` of its node. */
  repoId: number;
  /** URL of the repository. */
  label: string;
  /**
   * Reported cost of its sessions in the tree since they started, in millionths of a US dollar, as
   * a decimal string.
   */
  costUsdMicros: string;
}

/** A tool and its use over the last 2 hours. */
export interface OtelLiveTopTool {
  /** Name of the tool in Claude Code. */
  name: string;
  /** How often it ran. */
  calls: number;
  /** How many of these runs Claude Code reported as not successful. */
  failed: number;
}

/**
 * Description of the node asked for with `panel`. Which fields are set depends on its `type`; the
 * others are null.
 */
export interface OtelLiveDetails {
  /** The `key` of the node. */
  key: string;
  /** What kind of node it is. */
  type: OtelLiveNodeType;
  /** Whether it had activity in the last 10 minutes. */
  live: boolean;
  /** Different users with a live session. Null for a session and an agent. */
  liveUsers: number | null;
  /**
   * Milliseconds from the first to the last API call of the live session that has run longest, 0
   * when none is live. Null for a session and an agent.
   */
  longestRunningMs: number | null;
  /** The 5 users whose sessions cost most. Null for a session and an agent. */
  topUsers: OtelLiveTopUser[] | null;
  /** The 5 models that cost most in the last 2 hours. Null for a session and an agent. */
  topModels: OtelLiveTopModel[] | null;
  /**
   * The 5 repositories of a team whose sessions cost most, costliest first. Null for every other
   * node.
   */
  topRepos: OtelLiveTopRepo[] | null;
  /** Email address of the user who runs the session. Set for a session and an agent. */
  userEmail: string | null;
  /**
   * Start of the session, ISO 8601; for an agent also that of its session. Null for the nodes above
   * and when unknown.
   */
  startedAt: string | null;
  /** Version of Claude Code. Only for a session; null when not reported. */
  claudeVersion: string | null;
  /** First prompt of the session. Only for a session; null when unknown. */
  firstPrompt: string | null;
  /** Always false. Kept for older clients. */
  attributesMasked: boolean;
  /**
   * Up to 50 agents of a session, also those that ended, latest activity first. Null for every
   * other node.
   */
  agents: OtelLiveNode[] | null;
  /**
   * Model that cost most in the last 2 hours; with `split=effort` that of the costliest pair of
   * model and effort level. Only for an agent; null when it made no calls in that time, empty when
   * the model was not reported.
   */
  model: string | null;
  /** The tools used most in the last 2 hours, at most 8. Null for the nodes above a session. */
  topTools: OtelLiveTopTool[] | null;
  /**
   * The latest API requests and tool runs, newest first, at most 20. Null for the nodes above a
   * session.
   */
  events: OtelLiveEvent[] | null;
  /** The latest API calls of an agent, at most 50. Null for every other node. */
  calls: OtelLiveCallRow[] | null;
}

/** The live tree and the activity of one of its nodes. */
export interface OtelLiveResponse {
  /** Time of the answer, ISO 8601. */
  generatedAt: string;
  /** The time zone of the request, `UTC` when it had none. */
  tz: string;
  /** Start of the last 2 hours, ISO 8601, on a full 5 minutes. */
  windowFrom: string;
  /**
   * End of the 5 minutes that are running now, ISO 8601, so up to 5 minutes after `generatedAt`.
   */
  windowTo: string;
  /**
   * The `key` of the node that `view` shows: the requested one, or `home` when that is not
   * available.
   */
  selected: string;
  /**
   * The tree as a list, each node after the one it belongs to: teams by name, `noteam` last,
   * everything below by cost, costliest first.
   */
  nodes: OtelLiveNode[];
  /** Activity of the chosen node over the last 2 hours. */
  view: OtelLiveView;
  /**
   * Description of the node asked for with `panel`. Null without `panel`, and when that node is not
   * available.
   */
  details: OtelLiveDetails | null;
}

// ── Internal shapes (DD-20) ─────────────────────────────────────────────────────────────

/** A parsed node key (DD-3). */
export interface ParsedLiveKey {
  type: OtelLiveNodeType;
  teamId?: number;
  noteam?: boolean;
  /** true when the key carries an `@<teamId>` / `@noteam` placement suffix. */
  qualified: boolean;
  repoId?: number;
  rootId?: number;
  agentKey?: string;
}

export interface OtelLiveWindow {
  from: Date;
  to: Date;
}

/** agentKey 'main' = `agent_id IS NULL AND structure <> 'hidden'`. */
export interface OtelLiveAgentFilter {
  rootId: number;
  agentKey: string;
}

/** Tree-derived part of the details panel for home / team / noteam / repo (DD-10). */
export interface OtelLiveNodeSummary {
  topUsers: OtelLiveTopUser[];
  liveUsers: number;
  longestRunningMs: number;
  /** null unless type = team. */
  topRepos: OtelLiveTopRepo[] | null;
}

export interface OtelLiveScopeTeam {
  teamId: number;
  teamName: string;
  /** Effective row filter on `logs.user_id` (DD-4); null = no user predicate. */
  userIds: number[] | null;
  restricted: boolean;
  scope: TeamScope;
}

/** A candidate root; `live` per DD-1. */
export interface OtelLiveCandidate {
  rootId: number;
  live: boolean;
}

export interface OtelLivePlacementRow {
  rootId: number;
  userId: number;
  userEmail: string;
  /** null = No team. */
  teamId: number | null;
  /** team_repo_id, or the caller's own repositories.id under No team. */
  repoId: number;
  /** repositories.repo_url. */
  repoLabel: string;
  /** logs.first_prompt of the root's artisyn log (masked by the reader, DD-11). */
  firstPrompt: string | null;
  /** sessions.session_id. */
  sessionUuid: string;
  /** logs.start_time. */
  startedAt: string | null;
}

export interface OtelLiveRootTotalsRow {
  rootId: number;
  costUsdMicros: string;
  inputTokens: string;
  outputTokens: string;
  cacheReadTokens: string;
  cacheWriteTokens: string;
  calls: number;
  firstEventAt: string | null;
  lastActivityAt: string | null;
}

export interface OtelLiveAgentRow {
  rootId: number;
  agentKey: string;
  agentLabel: string;
  costUsdMicros: string;
  inputTokens: string;
  outputTokens: string;
  cacheReadTokens: string;
  cacheWriteTokens: string;
  calls: number;
  firstEventAt: string;
  lastEventAt: string;
}

export interface OtelLiveRetainedRepoLabel {
  /** null = No team. */
  teamId: number | null;
  repoId: number;
  label: string;
}

export interface OtelLiveTreeInput {
  now: Date;
  scopeTeams: OtelLiveScopeTeam[];
  candidates: OtelLiveCandidate[];
  placements: OtelLivePlacementRow[];
  rootTotals: OtelLiveRootTotalsRow[];
  agents: OtelLiveAgentRow[];
  retainedKeys: ParsedLiveKey[];
  retainedRepoLabels: OtelLiveRetainedRepoLabel[];
}

export interface OtelLiveTree {
  /**
   * Every node in display order (home first; teams by name, No team last; children by cost
   * desc). Includes ended agents with `inTree: false` (they appear only in a session breakdown);
   * the response's `nodes` are the `inTree` ones. A root linked to two repos of one team is
   * emitted under both repo nodes, so session / agent keys may repeat with a different parent.
   */
  nodes: OtelLiveNode[];
  /** The first in-tree node for a key, resolving an unqualified key (DD-3); null if none. */
  resolve(key: string): OtelLiveNode | null;
  /** DISTINCT root ids below (and including) the resolved key, [] if it does not resolve. */
  rootIdsOf(key: string): number[];
  /** Direct in-tree children of the resolved key, in display order (DD-9 parent breakdown). */
  childrenOf(key: string): OtelLiveNode[];
  /** DD-9: a parent whose total is less than the sum of its children's totals. */
  distinctFootnote(key: string): boolean;
}
