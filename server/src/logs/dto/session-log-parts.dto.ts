import type { SessionAttributionAttributeDef } from '../../database/schema';
import type { HarnessSnapshotBody } from '../harness-snapshot';
import type { OtelLiveness } from '../otel/otel-facts.reader';
import type { SessionTag, SessionTagNoise } from '../session-tags.reader';
import type { TreeLogType } from '../session-tree-logs-meta';
import type { WorkflowRun } from '../workflow-extractor';
import type { SubagentStatsRow } from './session-logs-delta.dto';

/**
 * Shapes of the session-log parts API (impl-plan "API changes" of
 * 2026-11-23-session-logs-streaming): `GET …/sessions/:sessionId/logs/parts` (the manifest) and
 * `GET …/logs/parts/:partSessionId/:logType` (one part's body, a JSON array of log lines).
 */

/** One sub-agent's `session_stats` figures — the same object `/logs` returns per key. */
export type SubagentStats = SubagentStatsRow;

// The root session's own productivity counters (`/logs` `rootStats`).
/**
 * Edits made by the session itself, without sub-agents. When this object is present, all its values
 * are known.
 */
export interface SessionRootStats {
  /**
   * Lines written by the Edit, Write and MultiEdit calls: the length of the new text, not a
   * difference. Shell commands are not counted.
   */
  linesChanged: number | null;
  /**
   * Number of Edit, Write and MultiEdit calls. A file edited twice counts twice. Shell commands are
   * not counted.
   */
  filesEditedWritten: number | null;
  /** Lines added by the file tools and by shell commands, by the known differences. */
  linesAdded: number | null;
  /** Lines removed according to the same differences. */
  linesRemoved: number | null;
  /**
   * Number of Edit, Write and MultiEdit calls whose added and removed lines are known, from the
   * recorded difference or from the old and new text of the edit. `linesAdded` and `linesRemoved`
   * count these calls and the shell commands, which are not in this number.
   */
  diffLinesCoveredCalls: number | null;
  /**
   * Number of all Edit, Write and MultiEdit calls, failed and rejected ones included. When
   * `diffLinesCoveredCalls` is lower, added and removed lines may be missing. Files that shell commands
   * changed without known lines are in `shellFilesWithoutLines`.
   */
  diffLinesTotalCalls: number | null;
  /** Number of shell commands (Bash and PowerShell calls). */
  shellCalls: number | null;
  /**
   * Number of these commands whose recorded file changes are counted. Commands that run git to
   * move the working tree (`checkout`, `pull`, `merge`, `reset`, `stash` and similar) are left
   * out. Claude Code records changes only in some permission modes or when a setting asks for it,
   * so 0 does not prove that no file was changed.
   */
  shellChangeCalls: number | null;
  /** The part of `linesAdded` that comes from shell commands. */
  shellLinesAdded: number | null;
  /** The part of `linesRemoved` that comes from shell commands. */
  shellLinesRemoved: number | null;
  /**
   * Number of files that shell commands changed without a recorded difference, so their lines are
   * unknown. A file counts once per command.
   */
  shellFilesWithoutLines: number | null;
}

// The latest submitted Turn-End Cost Advisor result (`/logs` `turnEndAdvisor`).
/** Result of the latest cost review of a session. */
export interface TurnEndAdvisor {
  /** When the review started, ISO 8601. */
  generatedAt: string;
  /** Summary in one or two sentences, written by a model. Null when it gave none. */
  summaryGeneral: string | null;
  /** What made the session expensive, written by a model. */
  costFactors: string[];
  /**
   * Advice about the skills, agents, tools and instructions of the repository, written by a model.
   * Empty when there is none.
   */
  harnessAdvice: string[];
  /** Id of the model that did the review. Null when unknown. */
  model: string | null;
  /** What the review itself cost, in US dollars. Null when unknown. */
  costUsd: number | null;
  /** Input tokens of the review. Null when unknown. */
  inputTokens: number | null;
  /** Output tokens of the review. Null when unknown. */
  outputTokens: number | null;
  /** Tokens the review read from the prompt cache. Null when unknown. */
  cacheReadTokens: number | null;
  /** Tokens the review wrote to the prompt cache. Null when unknown. */
  cacheWriteTokens: number | null;
}

// The session attribution state the session detail derives its chips from (`/logs`).
/** The attributes of the session and the state of their evaluation. */
export interface SessionAttribution {
  /** Whether attributes are switched on for the repository. They exist only in a team. */
  enabled: boolean;
  /** The attributes defined for the repository. Empty when there are none. */
  attributes: SessionAttributionAttributeDef[];
  /**
   * Value by attribute key; a null value could not be determined. Null as a whole when the session
   * has never been evaluated.
   */
  values: Record<string, string | string[] | boolean | number | null> | null;
  /** Number of the last prompt that the evaluation covered. Null when there was none. */
  evaluatedWatermark: number | null;
  /**
   * Number of the last prompt of the session. When it is higher than `evaluatedWatermark`, the
   * values do not cover the newest prompts. Null when the session has no prompt.
   */
  currentWatermark: number | null;
  /** The latest evaluation. Null when there was none. */
  lastRun: {
    /**
     * How the evaluation ended: `applied` (the values were stored), `ignored_stale` (a newer
     * evaluation had already been stored) or `failed`.
     */
    outcome: string;
    /** When the evaluation ended, ISO 8601. */
    finishedAt: string;
    /** Why the evaluation failed. Null when it did not. */
    failureReason: string | null;
  } | null;
}

/** The harness snapshot bound to the session (`/logs` `harnessSnapshot`). */
export type HarnessSnapshot = HarnessSnapshotBody;

// One stored log blob of the session tree (DD-11): one `logs` row with a non-NULL body.
/** One stored log of a session. */
export interface SessionLogPart {
  /**
   * Whose log it is: the id of the session, or `agent-<id>` for a sub-agent. Use it as
   * `partSessionId` to read the log.
   */
  sessionId: string;
  /**
   * `claude` is the Claude Code transcript of the session, `artisyn` the events recorded by the Log
   * Hub hook, `claude-subagent` the transcript of a sub-agent.
   */
  logType: TreeLogType;
  /**
   * Revision of the log. It changes when the content does, so a log with the same `rev` need not be
   * read again.
   */
  rev: string;
  /** `sessionId` of the session or sub-agent that started this one. Null for the session itself. */
  parentSessionId: string | null;
  /**
   * What the sub-agent was asked to do, in a few words. Null for the session itself or when
   * unknown.
   */
  agentDescription: string | null;
  /** Phase of the workflow in which the sub-agent ran. Null outside a workflow. */
  workflowPhase: string | null;
  /** Id of the workflow run that started the sub-agent. Null outside a workflow. */
  workflowRunId: string | null;
  // Absent while the body is still in the old column `logs.body`.
  /**
   * The blocks of the log in their order, for reading it in pieces with `block`. The lines of all
   * blocks together are the log. Absent for a log that can only be read as a whole.
   */
  blocks?: SessionLogBlock[];
}

/** One block of a stored log: some of its lines, normally up to 4 MB. */
export interface SessionLogBlock {
  /**
   * Revision of the block, also the `ETag` of its answer. When a log grows, its earlier blocks keep
   * their `rev` and need not be read again.
   */
  rev: string;
  /** Number of log lines in the block. */
  lines: number;
  /** Size of the block as JSON text without compression, in bytes. The answer can differ a little. */
  bytes: number;
}

// Response of `GET /api/v1/repositories/:repoId/sessions/:sessionId/logs/parts`.
/** The stored logs of a session and what Log Hub derived from them. */
export interface SessionLogPartsManifest {
  /**
   * The stored logs: first the transcript of the session itself and the log of the hook if there is
   * one, then the transcript of each sub-agent that has one, ordered by `sessionId`.
   */
  parts: SessionLogPart[];
  /** Statistics by sub-agent, keyed by its `sessionId` in `parts`. */
  subagentStats: Record<string, SubagentStats>;
  /** Edits made by the session itself. Null when no statistics are stored. */
  rootStats: SessionRootStats | null;
  /** Workflows that the session started. Empty when there are none. */
  workflows: WorkflowRun[];
  /**
   * The latest successful cost review that the owner of the session ran. Null when there was none.
   */
  turnEndAdvisor: TurnEndAdvisor | null;
  /** The attributes of the session and the state of their evaluation. */
  sessionAttribution: SessionAttribution;
  /**
   * The skills, agents, MCP servers and instruction files that the session had. Null when the hook
   * reported none.
   */
  harnessSnapshot: HarnessSnapshot | null;
  /** Tags of the session, ordered by key, then value. */
  tags: SessionTag[];
  /** Tells whether the session has too many tags. */
  tagNoise: SessionTagNoise;
  /**
   * Whether statistics may be behind the logs, because an upload or a computation has been waiting
   * for more than 30 seconds.
   */
  derivedLagging: boolean;
  /** Whether the session is still running, according to its OpenTelemetry data. */
  liveness: OtelLiveness;
  /**
   * Clock of the server when it made this answer, ISO 8601. Compare the times in `liveness` with it
   * rather than with your own clock.
   */
  serverTime: string;
}
