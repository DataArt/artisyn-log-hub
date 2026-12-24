/**
 * Response DTOs of the Tools/MCP monitoring routes (impl-plan "API changes").
 *
 * The client mirrors these in `client/src/models/tool-monitoring.ts`; keep both in step. The
 * stored jsonb shapes they build on (DD-9 to DD-11, DD-20) live in the schema file.
 */
import type {
  ToolCallOutput,
  ToolCallRecord,
  ToolMonitorCapture,
  ToolUsageChannel,
} from '../../database/schema/index';

/** Which configuration level a monitored tool comes from (DD-2). */
export type ToolMonitorLevel = 'personal' | 'team';

/** Panel hint of a configured tool (DD-20), in precedence order. */
export type ToolMonitorHint =
  | 'preflight_failed'
  | 'breaker'
  | 'hook_too_old'
  | 'no_data_yet';

// ── Hook route: GET /api/v2/tool-monitoring/config ───────────────────────────────────────────

/**
 * The hook-facing config (DD-3). The hook acts only on `schemaVersion === 1` fields; later
 * servers may add fields without bumping the version.
 */
export interface HookToolMonitorConfigResponse {
  schemaVersion: 1;
  paused: boolean;
  tools: { name: string; capture: ToolMonitorCapture }[];
}

/** The merged personal ∪ team monitored set of one owner and repository URL (DD-2). */
export interface ResolvedMonitoredTools {
  paused: boolean;
  tools: {
    name: string;
    capture: ToolMonitorCapture;
    levels: ToolMonitorLevel[];
  }[];
}

// ── UI route: GET / PUT …/tool-monitoring/config ─────────────────────────────────────────────

/** Request body of `PUT …/tool-monitoring/config` (one level's whole list). */
export interface ToolMonitorConfigBody {
  paused: boolean;
  tools: { name: string; enabled: boolean; capture: ToolMonitorCapture }[];
}

/** A command-line tool on the list. */
export interface ToolMonitorConfigToolView {
  /** Name of the program, such as `gh`. */
  name: string;
  /** Whether it is monitored; a tool can stay on the list switched off. */
  enabled: boolean;
  /** `full`: figures and the text of input and output. `meta`: only figures. */
  capture: ToolMonitorCapture;
  /**
   * Where this tool is switched on for you: `personal` in your own list, `team` in the list of a
   * team. Can be more than one, or empty.
   */
  levels: ToolMonitorLevel[];
  /**
   * Time of the last call that Log Hub's recorder reported for the tool, ISO 8601. Null when there
   * was none yet.
   */
  lastWrapperAt: string | null;
  /**
   * Why there may be no data, judged by the hook report in `wrapStatus`. `preflight_failed`: the
   * check before the first use failed on the user's machine. `breaker`: the recorder was switched
   * off there after failures. `hook_too_old`: no Log Hub hook that supports monitoring has reported
   * from this repository, or the last report came from a hook below 2.32.2 on Windows.
   * `no_data_yet`: no call was recorded so far. Null when all is well, or when the tool is switched
   * off on this list, even if another list monitors it.
   */
  hint: ToolMonitorHint | null;
}

/** What a Log Hub hook last reported about its recorder for command-line tools. */
export interface ToolWrapStatusView {
  /** Version of the hook, null when not reported. */
  hookVersion: string | null;
  /**
   * Operating system of the machine: `win32` (Windows), `linux`, `darwin` (macOS) or another name
   * that Node.js uses. Null when not reported.
   */
  os: string | null;
  /** Result of the check whether the recorder can work on the machine. */
  preflight: {
    /** Whether the check passed. */
    ok: boolean;
    /** Why it failed, null when it passed or gave no reason. */
    reason: string | null;
  };
  /** What the hook has switched off after failures. */
  breaker: {
    /** True when the whole recorder is off. */
    global: boolean;
    /** Names of single tools that are off. */
    tools: string[];
  };
  /** Time of the report, ISO 8601. */
  reportedAt: string;
}

/** The list of monitored command-line tools of a user or a team for one repository. */
export interface ToolMonitorConfigView {
  /** `personal`: your own list. `team`: the list of the team in `teamId`. */
  level: ToolMonitorLevel;
  /**
   * Whether you may change this list in the Log Hub UI: true for your own repository and for the
   * owner and the managers of the team. An access token can only read it.
   */
  canEdit: boolean;
  /**
   * True when this list is paused; the tools keep their settings. For a user, a pause of the own
   * list or of the list of any team pauses all command-line tools in the repository.
   */
  paused: boolean;
  /** The tools on this list, in the order in which the list was last saved. Empty when none is. */
  tools: ToolMonitorConfigToolView[];
  /**
   * The most recent report of a hook in this repository: of yours, or with `teamId` of any user you
   * may see. Null when none has reported.
   */
  wrapStatus: ToolWrapStatusView | null;
  /** Names of programs that can never be monitored, such as shells, `git` and `npm`. */
  denylist: string[];
}

/** Body of a 400 from the config PUT. */
export interface ToolMonitorConfigError {
  message: string;
  /** `paused`, `tools`, `tools[i]`, `tools[i].name`, `tools[i].enabled` or `tools[i].capture`. */
  field: string;
  /** A `validateToolName` code, or `invalid` / `too_many` / `duplicate`. */
  code: string;
}

// ── UI route: GET …/tool-monitoring/summary ──────────────────────────────────────────────────

// Summed figures of a set of calls (DD-11 aggregates folded for the response).
/** Figures of a group of calls. */
export interface ToolUsageAgg {
  /** Number of calls, failed ones included. */
  calls: number;
  /** Calls with the status `error`: the tool failed, or the user rejected the call. */
  errors: number;
  /**
   * Calls with the status `killed`: the command-line tool was started and its end was never
   * recorded.
   */
  killed: number;
  /** Calls with the status `no_result`: the transcript holds no result. */
  noResult: number;
  /** Calls whose output was empty or said that nothing was found. */
  empty: number;
  /** Calls after which the agent called the same operation again within its next 3 tool uses. */
  retried: number;
  /**
   * Calls after which the agent, within its next 3 tool uses, read or edited a file whose name was
   * in the output. A sign that the call was useful.
   */
  openedFile: number;
  /**
   * Average duration in milliseconds over the calls whose duration is known, null when there is
   * none.
   */
  avgDurationMs: number | null;
  /** Bytes that went into the calls: their input or arguments. */
  inBytes: number;
  /** Bytes that came out: results or printed output. */
  outBytes: number;
}

/** Figures of one operation of a tool. */
export type ToolUsageOperationSummary = ToolUsageAgg & {
  /**
   * For an MCP server the name of its tool. For a command-line tool its first argument that is not
   * an option, `(none)` when there is none.
   */
  operation: string;
  /** Time of the last of these calls, ISO 8601. Null when unknown. */
  lastUsedAt: string | null;
};

/** Figures of one tool. */
export type ToolUsageToolSummary = ToolUsageAgg & {
  /** `mcp`: an MCP server. `cli`: a monitored command-line tool. */
  channel: ToolUsageChannel;
  /** Name of the MCP server or of the command-line tool. */
  tool: string;
  /** Time of the last of these calls, ISO 8601. Null when unknown. */
  lastUsedAt: string | null;
  /** The same figures by operation, the most called first. */
  operations: ToolUsageOperationSummary[];
};

/** Calls of monitored tools summed up. */
export interface ToolUsageSummaryResponse {
  /** The period that was applied, both ends inclusive. */
  range: {
    /** Start, ISO 8601. The year 1970 when the request had only a `sessionId`. */
    from: string;
    /** End, ISO 8601. The year 9999 when the request had only a `sessionId`. */
    to: string;
  };
  /**
   * Sessions whose calls Log Hub is still evaluating. Above 0, the figures are incomplete; ask
   * again a little later.
   */
  pendingSessions: number;
  /** Figures of all calls together. */
  totals: ToolUsageAgg;
  /** Figures by the kind of tool. */
  groups: {
    /** All MCP servers together. */
    mcp: {
      /** Number of different MCP servers with calls. */
      tools: number;
    } & ToolUsageAgg;
    /** All monitored command-line tools together. */
    cli: {
      /** Number of different command-line tools with calls. */
      tools: number;
    } & ToolUsageAgg;
  };
  /** Figures by tool, the most called first. */
  tools: ToolUsageToolSummary[];
  /**
   * Command-line tools that are monitored but had no call here. With `teamId`: those on the team's
   * list; without: those on your own list and on the lists of your teams.
   */
  neverCalled: string[];
}

// ── UI route: GET …/tool-monitoring/calls ────────────────────────────────────────────────────

// The owner of a call's session; `email` is masked per scope.
/** The user who ran the session. */
export interface ToolCallSessionOwner {
  /** User id, 0 when unknown. */
  id: number;
  /** Email address, null when unknown. */
  email: string | null;
}

/** One call of a monitored tool, without its arguments and captured text. */
export type ToolCallListItem = Omit<ToolCallRecord, 'args' | 'cwd'> & {
  /** Together with `callId` it opens the call with its text. */
  usageId: number;
  /**
   * Id of the session that made the call; for a call of a sub-agent the id of the sub-agent's own
   * session, for an `indirect` call always that of the main session.
   */
  sessionId: string;
  /** The user who ran the session. */
  sessionOwner: ToolCallSessionOwner;
};

/** One page of calls. */
export interface ToolCallsPageResponse {
  /** All calls that match, on every page. */
  total: number;
  /** Number of this page, from 1. */
  page: number;
  /** Most calls on a page. */
  pageSize: number;
  /** The calls, newest first. Empty when the page is beyond the last one. */
  items: ToolCallListItem[];
}

// ── UI route: GET …/tool-monitoring/calls/:usageId/:callId ───────────────────────────────────

/** One call with its captured text. */
export interface ToolCallDetailResponse {
  /** The call. */
  call: ToolCallRecord & {
    /** The `usageId` of the request. */
    usageId: number;
    /**
     * Id of the session that made the call; for a call of a sub-agent the id of the sub-agent's own
     * session, for an `indirect` call always that of the main session.
     */
    sessionId: string;
    /** Id of the main session; the same as `sessionId` unless a sub-agent made the call. */
    rootSessionId: string;
    /** The user who ran the session. */
    sessionOwner: ToolCallSessionOwner;
  };
  /**
   * The captured text; what was not captured is missing. When the recorder did not see the call or
   * was told not to keep text, there are only `input` and `agentSaw`; an `indirect` call has
   * neither, so that only `encoding` can be left.
   */
  output: ToolCallOutput;
  /** Where to find the call in the log of the session. */
  link: {
    /** Id of the main session. */
    sessionId: string;
    /** Id of the tool use in the transcript, null when unknown. */
    toolUseId: string | null;
  };
}
