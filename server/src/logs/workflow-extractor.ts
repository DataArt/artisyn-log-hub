// ---------------------------------------------------------------------------
// Workflow extractor — parses Workflow tool_use + queue-operation enqueue events
// ---------------------------------------------------------------------------

import type { LineSource } from './body-blocks/line-source';
import {
  extractAlone,
  type LineExtractor,
  walkShared,
} from './body-blocks/shared-walk';
import { ownString } from './own-string';

// Queue-operation line and task-notification shapes, also reused by
// background-mcp.ts (background MCP task join).

export interface QueueOperationEvent {
  type: 'queue-operation';
  operation: string;
  content?: string;
}

export interface TaskNotification {
  taskId: string | null;
  // null for notifications without <tool-use-id> (e.g. background MCP tasks).
  toolUseId: string | null;
  status: string;
  summary: string | null;
  result: string | null;
  usage: string | null;
  diagnostics: string | null;
}

// ---------------------------------------------------------------------------
// Exported types (mirrored in client/src/models/workflows.ts)
// ---------------------------------------------------------------------------

/** One result that a workflow returned. */
export interface WorkflowFinding {
  /** What was found. */
  claim: string;
  /** How sure the workflow is about it, in its own words. */
  confidence: string;
}

/** One run of a workflow, a script that runs several agents. */
export interface WorkflowRun {
  /** Id that Claude Code gave the run. Null while it is running. */
  taskId: string | null;
  /** Id of the tool call that started the run. */
  toolUseId: string;
  /** Name of the workflow. */
  name: string;
  /** Input of the workflow, as text or as JSON. Null when it had none. */
  args: string | null;
  /** State of the run. */
  status: 'completed' | 'failed' | 'running';
  /** How long the run took, in milliseconds. Null when it was not reported. */
  durationMs: number | null;
  /** Number of agents the run started. Null when it was not reported. */
  agentCount: number | null;
  /** Tokens used by these agents. Null when they were not reported. */
  subagentTokens: number | null;
  /** Number of tool calls of these agents. Null when it was not reported. */
  toolUses: number | null;
  /**
   * Summary of the result, or the error with which the run could not start. Null when there is
   * none.
   */
  summary: string | null;
  /** Results that the workflow returned as a list. Empty when it returned none in that form. */
  findings: WorkflowFinding[];
  /**
   * Id of the run on disk, the `workflowRunId` in the list of stored logs. Null while it is
   * unknown.
   */
  wfId: string | null;
  /** `sessionId` of the sub-agents of the run, those they started themselves included. */
  agentSessionIds: string[];
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function extractTagContent(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`);
  const match = re.exec(xml);
  return match ? match[1] : null;
}

export function parseTaskNotification(xmlStr: string): TaskNotification | null {
  try {
    const toolUseId = extractTagContent(xmlStr, 'tool-use-id')?.trim() || null;
    const taskId = extractTagContent(xmlStr, 'task-id')?.trim() ?? null;
    const status = extractTagContent(xmlStr, 'status')?.trim() ?? '';
    const summary = extractTagContent(xmlStr, 'summary')?.trim() ?? null;
    const result = extractTagContent(xmlStr, 'result')?.trim() ?? null;
    const usage = extractTagContent(xmlStr, 'usage')?.trim() ?? null;
    const diagnostics =
      extractTagContent(xmlStr, 'diagnostics')?.trim() ?? null;
    return { taskId, toolUseId, status, summary, result, usage, diagnostics };
  } catch {
    return null;
  }
}

// Extracts the wf-id (e.g. "wf_b4978a0b-2af") from a completion notification's
// <diagnostics> text. Primary source is the explicit `resumeFromRunId: '...'`
// affordance the hook documents there; fallback is the wf-id path segment
// (`subagents/workflows/wf_xxx/...`) that also appears in that text.
function extractWfId(diagnostics: string | null): string | null {
  if (!diagnostics) return null;

  const primary = /resumeFromRunId:\s*'([^']+)'/.exec(diagnostics);
  if (primary) return primary[1];

  const fallback = /subagents[/\\]workflows[/\\](wf_[^/\\'"]+)[/\\]/.exec(
    diagnostics,
  );
  if (fallback) return fallback[1];

  return null;
}

// Text of a tool_result block's content (string or array of text blocks).
function toolResultText(content: unknown): string | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const c of content) {
    if (!c || typeof c !== 'object') continue;
    const text = (c as Record<string, unknown>)['text'];
    if (typeof text === 'string') parts.push(text);
  }
  return parts.length > 0 ? parts.join('\n') : null;
}

// Strips the <tool_use_error> wrapper Claude Code puts around a rejected call.
function launchErrorText(text: string | null): string | null {
  if (!text) return null;
  const inner = extractTagContent(text, 'tool_use_error');
  return (inner ?? text).trim() || null;
}

// Name of a workflow launched by `scriptPath` (no `name` input): the file's
// basename without the extension, e.g. ".../implement-deep-wf.js" → "implement-deep-wf".
function nameFromScriptPath(scriptPath: unknown): string {
  if (typeof scriptPath !== 'string') return '';
  const base = scriptPath.split(/[/\\]/).pop() ?? '';
  return base.replace(/\.[^.]+$/, '');
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Version of {@link extractWorkflows}' output stored in `session_stats.workflows`
 * (`workflows_version`, migration 0096). Bump it whenever the extraction rules change, together
 * with a migration that sets `workflows_version = NULL`, so the workflows backfill
 * (`workflows-backfill.service.ts`) re-extracts every stored session.
 */
export const WORKFLOWS_VERSION = 1;

/** The part of a {@link WorkflowRun} that its completion notification gives. */
type NotifiedRun = Pick<
  WorkflowRun,
  | 'taskId'
  | 'status'
  | 'durationMs'
  | 'agentCount'
  | 'subagentTokens'
  | 'toolUses'
  | 'summary'
  | 'findings'
  | 'wfId'
>;

function ownOrNull(text: string | null): string | null {
  return text === null ? null : ownString(text);
}

function readNotifiedRun(notification: TaskNotification): NotifiedRun {
  const rawStatus = notification.status.toLowerCase();
  const status: WorkflowRun['status'] =
    rawStatus === 'completed'
      ? 'completed'
      : rawStatus === 'failed'
        ? 'failed'
        : 'running';

  // Parse usage XML — <usage><agent_count>N</agent_count>...</usage>
  let durationMs: number | null = null;
  let agentCount: number | null = null;
  let subagentTokens: number | null = null;
  let toolUses: number | null = null;

  if (notification.usage) {
    let usageJson: Record<string, unknown> | null = null;
    try {
      usageJson = JSON.parse(notification.usage) as Record<string, unknown>;
    } catch {
      // not JSON — fall through to XML extraction
    }

    if (usageJson) {
      const pickInt = (...keys: string[]): number | null => {
        for (const k of keys) {
          const v = usageJson[k];
          if (typeof v === 'number' && !isNaN(v)) return v;
          if (typeof v === 'string') {
            const n = parseInt(v, 10);
            if (!isNaN(n)) return n;
          }
        }
        return null;
      };
      durationMs = pickInt('duration_ms', 'durationMs');
      agentCount = pickInt('agent_count', 'agentCount');
      subagentTokens = pickInt('subagent_tokens', 'subagentTokens');
      toolUses = pickInt('tool_uses', 'toolUses');
    } else {
      const parseIntTag = (tag: string): number | null => {
        const s = extractTagContent(notification.usage!, tag);
        if (!s) return null;
        const v = parseInt(s, 10);
        return isNaN(v) ? null : v;
      };
      agentCount = parseIntTag('agent_count');
      subagentTokens = parseIntTag('subagent_tokens');
      toolUses = parseIntTag('tool_uses');
      durationMs = parseIntTag('duration_ms');
    }
  }

  // Parse findings (and detailed summary) from result JSON.
  // The result JSON may be truncated by the workflow system — try full parse
  // first, then fall back to regex extraction on the partial string.
  const findings: WorkflowFinding[] = [];
  let resultSummary: string | null = null;

  if (notification.result) {
    let resultObj: Record<string, unknown> | null = null;
    try {
      resultObj = JSON.parse(notification.result) as Record<string, unknown>;
    } catch {
      // truncated JSON — fall through to regex extraction
    }

    if (resultObj) {
      if (typeof resultObj['summary'] === 'string') {
        resultSummary = resultObj['summary'];
      }
      if (Array.isArray(resultObj['findings'])) {
        for (const f of resultObj['findings'] as unknown[]) {
          if (!f || typeof f !== 'object') continue;
          const fo = f as Record<string, unknown>;
          const claim = typeof fo['claim'] === 'string' ? fo['claim'] : '';
          const confidence =
            typeof fo['confidence'] === 'string' ? fo['confidence'] : '';
          if (claim) findings.push({ claim, confidence });
        }
      }
    } else {
      // Regex extraction from potentially truncated JSON string.
      // Extract top-level summary field.
      const summaryMatch = /"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(
        notification.result,
      );
      if (summaryMatch) {
        try {
          resultSummary = JSON.parse('"' + summaryMatch[1] + '"') as string;
        } catch {
          resultSummary = summaryMatch[1];
        }
      }
      // Extract finding objects by matching claim+confidence key pairs.
      const findingRe =
        /"claim"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"confidence"\s*:\s*"([^"\\]*)"/g;
      let m: RegExpExecArray | null;
      while ((m = findingRe.exec(notification.result)) !== null) {
        let claim: string;
        try {
          claim = JSON.parse('"' + m[1] + '"') as string;
        } catch {
          claim = ownString(m[1]);
        }
        const confidence = ownString(m[2]);
        if (claim) findings.push({ claim, confidence });
      }
    }
  }

  return {
    taskId: ownOrNull(notification.taskId),
    status,
    durationMs,
    agentCount,
    subagentTokens,
    toolUses,
    summary: ownOrNull(resultSummary ?? notification.summary),
    findings,
    wfId: ownOrNull(extractWfId(notification.diagnostics)),
  };
}

/** A Workflow `tool_use` block. */
export interface WorkflowCall {
  toolUseId: string;
  name: string;
  scriptName: string;
  args: string | null;
}

export function extractWorkflows(events: LineSource): WorkflowRun[] {
  return joinWorkflowRuns(
    events,
    extractAlone(events, workflowCallsExtractor()),
  );
}

/** Step 1 of {@link extractWorkflows}, for a shared pass: the Workflow calls. */
export function workflowCallsExtractor(): LineExtractor<WorkflowCall[]> {
  const workflowCalls: WorkflowCall[] = [];

  const readLine = (evt: object): void => {
    if (!evt || typeof evt !== 'object') return;
    const e = evt as Record<string, unknown>;
    if (e['type'] !== 'assistant') return;

    const message = e['message'] as Record<string, unknown> | undefined;
    if (!message) return;

    const content = message['content'];
    if (!Array.isArray(content)) return;

    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as Record<string, unknown>;
      if (b['type'] !== 'tool_use') continue;
      if (b['name'] !== 'Workflow') continue;
      const toolUseId = typeof b['id'] === 'string' ? b['id'] : null;
      if (!toolUseId) continue;

      const input = b['input'] as Record<string, unknown> | undefined;
      const name = typeof input?.['name'] === 'string' ? input['name'] : '';
      const scriptName = nameFromScriptPath(input?.['scriptPath']);

      let args: string | null = null;
      if (input?.['args'] !== undefined && input['args'] !== null) {
        const rawArgs = input['args'];
        if (typeof rawArgs === 'string') {
          args = rawArgs;
        } else {
          try {
            args = JSON.stringify(rawArgs);
          } catch {
            args = null;
          }
        }
      }

      workflowCalls.push({ toolUseId, name, scriptName, args });
    }
  };

  return {
    consumer: { kinds: ['assistant'], line: readLine },
    result: () => workflowCalls,
  };
}

/**
 * Step 2 of {@link extractWorkflows}: the runs of these calls. Reads the lines once more, and only
 * when there are calls: it needs their ids, and a result can come before its call.
 */
export function joinWorkflowRuns(
  events: LineSource,
  workflowCalls: readonly WorkflowCall[],
): WorkflowRun[] {
  if (workflowCalls.length === 0) return [];

  // Step 2a: collect the Workflow calls' own tool_result blocks. A call rejected
  // before launch (is_error, e.g. input validation) never gets a task-notification,
  // so without this it would stay 'running' forever. A launched call's result
  // carries the real workflow name (toolUseResult.workflowName).
  interface LaunchResult {
    error: string | null;
    workflowName: string | null;
  }
  const callIds = new Set(workflowCalls.map((c) => c.toolUseId));
  const launchMap = new Map<string, LaunchResult>();

  const readResult = (evt: object): void => {
    if (!evt || typeof evt !== 'object') return;
    const e = evt as Record<string, unknown>;
    if (e['type'] !== 'user') return;
    const message = e['message'] as Record<string, unknown> | undefined;
    const content = message?.['content'];
    if (!Array.isArray(content)) return;

    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as Record<string, unknown>;
      if (b['type'] !== 'tool_result') continue;
      const id = b['tool_use_id'];
      if (typeof id !== 'string' || !callIds.has(id)) continue;

      const tur = e['toolUseResult'];
      const workflowName =
        tur && typeof tur === 'object'
          ? (tur as Record<string, unknown>)['workflowName']
          : undefined;
      launchMap.set(id, {
        error:
          b['is_error'] === true
            ? (ownOrNull(launchErrorText(toolResultText(b['content']))) ??
              'failed to launch')
            : null,
        workflowName:
          typeof workflowName === 'string' && workflowName
            ? workflowName
            : null,
      });
    }
  };

  // Step 2b: read the calls' queue-operation enqueue events, index by toolUseId
  const enqueueMap = new Map<string, NotifiedRun>();

  const readNotification = (evt: object): void => {
    if (!evt || typeof evt !== 'object') return;
    const e = evt as Record<string, unknown>;
    const qe = e as unknown as QueueOperationEvent;
    if (qe.type !== 'queue-operation') return;
    if (qe.operation !== 'enqueue') return;
    if (typeof qe.content !== 'string') return;

    const notification = parseTaskNotification(qe.content);
    if (!notification || notification.toolUseId === null) return;
    if (!callIds.has(notification.toolUseId)) return;

    enqueueMap.set(
      ownString(notification.toolUseId),
      readNotifiedRun(notification),
    );
  };

  walkShared(events, [
    { kinds: ['user'], line: readResult },
    { kinds: ['queue-operation'], line: readNotification },
  ]);

  // Step 3: build WorkflowRun for each call
  const runs: WorkflowRun[] = [];

  for (const call of workflowCalls) {
    const notification = enqueueMap.get(call.toolUseId);
    const launch = launchMap.get(call.toolUseId);
    const name = call.name || launch?.workflowName || call.scriptName;

    if (!notification) {
      runs.push({
        taskId: null,
        toolUseId: call.toolUseId,
        name,
        args: call.args,
        status: launch?.error ? 'failed' : 'running',
        durationMs: null,
        agentCount: null,
        subagentTokens: null,
        toolUses: null,
        summary: launch?.error ?? null,
        findings: [],
        wfId: null,
        agentSessionIds: [],
      });
      continue;
    }

    // The key order is that of the API answer, see `stored-workflows.ts`.
    runs.push({
      taskId: notification.taskId,
      toolUseId: call.toolUseId,
      name,
      args: call.args,
      status: notification.status,
      durationMs: notification.durationMs,
      agentCount: notification.agentCount,
      subagentTokens: notification.subagentTokens,
      toolUses: notification.toolUses,
      summary: notification.summary,
      findings: notification.findings,
      wfId: notification.wfId,
      agentSessionIds: [],
    });
  }

  return runs;
}
