/**
 * Tools/MCP monitoring — transcript tool calls and MCP call extraction (FR-3; impl-plan DD-9,
 * DD-10, DD-12).
 *
 * {@link walkToolUses} walks one `claude` / `claude-subagent` transcript (one tree node): first its
 * `tool_use` blocks in transcript order, then the `tool_result`s of the ones the visitor asks
 * for. It keeps neither inputs nor results; the visitor takes what it needs. The tree builder
 * uses it for the CLI calls (Bash / PowerShell) and the usefulness signals as well.
 *
 * {@link mcpCallCollector} turns the node's `mcp__<server>__<rest>` calls into DD-10 call records
 * plus their DD-9 outputs, and can share a walk with another visitor; {@link extractMcpCalls} runs
 * it alone:
 * - `tool` = `<server>` (segment 1), `operation` = the remaining segments joined with `__`;
 * - status: no `tool_result` → `no_result`; `is_error: true`
 *   (a failure or a rejection) → `error`; anything else → `ok`;
 * - a call moved to a background MCP task (`background-mcp.ts`) takes its status, end time and
 *   result text from the matching `<task-notification>`; without one it is `no_result`, with
 *   no duration and `backgroundPendingText` instead of the ack as its output;
 * - duration via `resolveToolDuration`;
 * - the agent-saw text is the result's text blocks joined with `\n`, other blocks as
 *   `[image]` / `[<type>]` placeholders, clamped to `CAPTURE_LIMIT_BYTES` (hint `truncated`);
 *   `outBytes` / `agentSawBytes` are `computeToolResultBytes` of the result;
 * - hints: `empty` (result text empty after trimming), `persisted` (Claude Code saved the output
 *   to a file, `<persisted-output>`), `truncated`.
 * - Sidechain lines of a root log belong to a sub-agent and are skipped; a repeated `tool_use`
 *   id counts once, and the first `tool_result` of an id wins (as `okf-access-extractor.ts`).
 *
 * Pure: no DB, no Nest.
 */
import type { LineSource } from '../body-blocks/line-source';
import { computeToolResultBytes } from '../claude-extractor';
import { ownString } from '../own-string';
import { resolveToolDuration } from '../tool-stats';
import {
  backgroundPendingText,
  collectBackgroundTaskNotifications,
  isBackgroundCandidate,
  matchBackgroundAckTaskId,
  readBackgroundTaskResult,
  type BackgroundTaskNotification,
} from '../background-mcp';
import type {
  ToolCallAgentKind,
  ToolCallHint,
  ToolCallOutput,
  ToolCallRecord,
  ToolCallStatus,
} from '../../database/schema/index';
import { INPUT_PREVIEW_CHARS } from './tool-usage.constants';
import { clampUtf8 } from './tool-calls-log';

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as AnyRecord)
    : null;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function parseTs(v: unknown): number | null {
  const s = asString(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** The node a transcript belongs to (supplied by the tree builder). */
export interface ToolUseNodeMeta {
  /** Sub-agent / workflow agent id of the node; null for the root. */
  agentId: string | null;
  agentKind: ToolCallAgentKind;
  /**
   * `true` for a `claude-subagent` log, whose every line is a sidechain line. In a root log,
   * `isSidechain` lines belong to a sub-agent and are skipped.
   */
  isSubagentLog: boolean;
}

/** The `tool_result` a `tool_use` got. Can hold megabytes: take what is needed, do not keep it. */
export interface TranscriptToolResult {
  /** `tool_result.is_error`, null when absent. */
  isError: boolean | null;
  /** The raw `tool_result.content`. */
  content: unknown;
  /** Full result text: `text` blocks joined with `\n`, other blocks as placeholders. */
  text: string;
  /** Epoch ms of the user line carrying the result. */
  resultTs: number | null;
  /** The carrying user line's `toolUseResult` object. */
  toolUseResult: AnyRecord | null;

  /**
   * Set when the call was moved to a background MCP task (an `mcp__*` call whose non-error
   * result is the hand-off ack). `status` is the task notification's `<status>`, or null when
   * the log holds no notification. `content` / `text` are the notification's `<result>`, or
   * `backgroundPendingText` when there is none — never the ack.
   */
  background?: { taskId: string; status: string | null };
  /** Epoch ms of the background task's notification; null when there is none. */
  backgroundEndTs?: number | null;
}

/** One `tool_use` of a node, in transcript order. Its `input` can hold a whole file. */
export interface TranscriptToolUse {
  /** `tool_use.id`; null when the block has none. */
  id: string | null;
  name: string;
  input: AnyRecord;
  /** Epoch ms of the assistant line; null when it has no parseable timestamp. */
  ts: number | null;
  /** The last `cwd` seen at or before the assistant line. */
  cwd: string | null;
  /** 0-based position among the node's tool_uses (stable key for an id-less block). */
  seq: number;
}

/** What {@link walkToolUses} calls. */
export interface ToolUseVisitor {
  /** Every `tool_use` in transcript order. Returns whether `result` is wanted for it. */
  use(use: TranscriptToolUse): boolean;
  /**
   * After all `use` calls: the result of the `tool_use` with this `seq`, in the order of the
   * result lines. Not called for a `tool_use` that got none.
   */
  result(seq: number, result: TranscriptToolResult): void;
}

/**
 * The full text of a `tool_result` content: string content as is, `text` blocks joined with
 * `\n`, an `image` block as `[image]`, any other block as `[<type>]`.
 */
export function toolResultFullText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    const b = asRecord(item);
    if (b === null) continue;
    const type = asString(b['type']) ?? 'unknown';
    if (type === 'text') {
      const text = asString(b['text']);
      if (text !== null) parts.push(text);
    } else {
      parts.push(`[${type}]`);
    }
  }
  return parts.join('\n');
}

/**
 * A call's result after the background-MCP join (impl-plan DD-1, DD-2, DD-5): unchanged unless
 * the call is a background candidate whose full result text is a hand-off ack. Then it carries
 * `background` / `backgroundEndTs`, and — when the notification exists — its `<result>` (or
 * `''`) replaces the ack as `content` / `text`.
 */
function joinBackground(
  name: string,
  result: TranscriptToolResult,
  entries: LineSource,
  notifications: () => ReadonlyMap<string, BackgroundTaskNotification>,
): TranscriptToolResult {
  if (!isBackgroundCandidate(name, result.isError)) return result;
  const taskId = matchBackgroundAckTaskId(result.text);
  if (taskId === null) return result;
  const notification = notifications().get(taskId);
  if (notification === undefined) {
    const pending = backgroundPendingText(taskId);
    return {
      ...result,
      content: pending,
      text: pending,
      background: { taskId, status: null },
      backgroundEndTs: null,
    };
  }
  const text = readBackgroundTaskResult(entries, notification) ?? '';
  return {
    ...result,
    content: text,
    text,
    background: { taskId, status: notification.status },
    backgroundEndTs: notification.ts,
  };
}

/**
 * Walks the node's `tool_use` blocks in transcript order, then the first `tool_result` of each
 * one the visitor wants. Sidechain lines of a root log are skipped; a repeated `tool_use` id
 * counts once.
 */
export function walkToolUses(
  entries: LineSource,
  isSubagentLog: boolean,
  visitor: ToolUseVisitor,
): void {
  const isVisible = (rec: AnyRecord): boolean =>
    isSubagentLog || rec['isSidechain'] !== true;

  // Pass 1: tool_use blocks in transcript order.
  /** `tool_use` id → the call that waits for its first result. */
  const waiting = new Map<string, { seq: number; name: string }>();
  const seenIds = new Set<string>();
  let seq = 0;
  let cwd: string | null = null;
  for (const line of entries) {
    const rec = line as AnyRecord;
    if (!isVisible(rec)) continue;
    const lineCwd = asString(rec['cwd']);
    if (lineCwd !== null && lineCwd !== '') cwd = lineCwd;
    if (rec['type'] !== 'assistant') continue;
    const content = asRecord(rec['message'])?.['content'];
    if (!Array.isArray(content)) continue;
    const ts = parseTs(rec['timestamp']);
    for (const block of content) {
      const b = asRecord(block);
      if (b === null || b['type'] !== 'tool_use') continue;
      const id = asString(b['id']);
      if (id !== null) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      const name = asString(b['name']);
      if (name === null || name === '') continue;
      const input = asRecord(b['input']) ?? {};
      const isWanted = visitor.use({ id, name, input, ts, cwd, seq });
      if (isWanted && id !== null) waiting.set(id, { seq, name });
      seq += 1;
    }
  }
  if (waiting.size === 0) return;

  // Background-MCP task notifications, keyed by task id. Collected over every line: task ids
  // are unique, and a notification line need not share its call's sidechain flag.
  let collected: ReadonlyMap<string, BackgroundTaskNotification> | null = null;
  const notifications = () =>
    (collected ??= collectBackgroundTaskNotifications(entries));

  // Pass 2: the first tool_result per wanted tool_use id.
  for (const line of entries.only(['user'])) {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'user' || !isVisible(rec)) continue;
    const content = asRecord(rec['message'])?.['content'];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const b = asRecord(block);
      if (b === null || b['type'] !== 'tool_result') continue;
      const id = asString(b['tool_use_id']);
      const call = id === null ? undefined : waiting.get(id);
      if (id === null || call === undefined) continue;
      waiting.delete(id);
      const isError = b['is_error'];
      const result: TranscriptToolResult = {
        isError: typeof isError === 'boolean' ? isError : null,
        content: b['content'],
        text: toolResultFullText(b['content']),
        resultTs: parseTs(rec['timestamp']),
        toolUseResult: asRecord(rec['toolUseResult']),
      };
      visitor.result(
        call.seq,
        joinBackground(call.name, result, entries, notifications),
      );
    }
    if (waiting.size === 0) return;
  }
}

/** `{ server, operation }` of an `mcp__<server>__<rest>` tool name, else null. */
export function parseMcpToolName(
  name: string,
): { server: string; operation: string } | null {
  if (!name.startsWith('mcp__')) return null;
  const segments = name.slice('mcp__'.length).split('__');
  if (segments.length < 2) return null;
  const server = segments[0];
  const operation = segments.slice(1).join('__');
  if (server === '' || operation === '') return null;
  return { server, operation };
}

/**
 * The DD-10 status of a transcript call: no result → `no_result`;
 * `is_error: true` → `error` (a rejection too); anything else → `ok`. A call moved to a
 * background MCP task follows its notification: none → `no_result`, `completed` → `ok`,
 * any other status → `error`.
 */
export function transcriptCallStatus(
  result: TranscriptToolResult | null,
): ToolCallStatus {
  if (result === null) return 'no_result';
  if (result.background !== undefined) {
    const { status } = result.background;
    if (status === null) return 'no_result';
    return status === 'completed' ? 'ok' : 'error';
  }
  return result.isError === true ? 'error' : 'ok';
}

/**
 * Duration of a transcript call issued at `assistantTs` in whole ms (`resolveToolDuration`), or
 * null. Null too for a background call without a notification: the ack time is only the hand-off,
 * not the end.
 */
export function transcriptCallDurationMs(
  assistantTs: number | null,
  result: TranscriptToolResult,
): number | null {
  if (result.background?.status === null) return null;
  const resolved = resolveToolDuration({
    toolUseResult: result.toolUseResult,
    assistantTs,
    resultTs: result.resultTs,
    backgroundEndTs: result.backgroundEndTs ?? null,
  });
  return resolved === null ? null : Math.round(resolved.ms);
}

/** Claude Code's marker for a tool output it saved to a file instead of the transcript. */
const PERSISTED_OUTPUT_MARKER = '<persisted-output>';

/** One extracted MCP call: its DD-10 record and its DD-9 output. */
export interface ExtractedMcpCall {
  call: ToolCallRecord;
  output: ToolCallOutput;
}

/** Collects a node's MCP calls from a {@link walkToolUses} walk. */
export interface McpCallCollector {
  /** Takes every `tool_use`; ignores the results of calls that are not MCP calls. */
  readonly visitor: ToolUseVisitor;
  /** The calls in transcript order, after the walk. */
  calls(): ExtractedMcpCall[];
}

/**
 * `signals` are left empty: the tree builder fills them with `computeSignals` (it needs the whole
 * agent's call order). A call without its own timestamp takes the last earlier one of the node
 * (else the epoch).
 */
export function mcpCallCollector(nodeMeta: ToolUseNodeMeta): McpCallCollector {
  /** By `seq`, in transcript order; `ts` is the call's own timestamp. */
  const calls = new Map<number, ExtractedMcpCall & { ts: number | null }>();
  let lastTs = 0;
  const visitor: ToolUseVisitor = {
    // The call as it is without a result.
    use(use) {
      if (use.ts !== null) lastTs = use.ts;
      const parsed = parseMcpToolName(use.name);
      if (parsed === null) return false;

      const inputJson = JSON.stringify(use.input);
      const input = clampUtf8(inputJson);
      calls.set(use.seq, {
        ts: use.ts,
        call: {
          callId: use.id ?? `mcp-${use.seq}`,
          channel: 'mcp',
          tool: parsed.server,
          operation: parsed.operation,
          ts: new Date(use.ts ?? lastTs).toISOString(),
          durationMs: null,
          status: transcriptCallStatus(null),
          hints: input.clamped ? ['truncated'] : [],
          source: 'transcript',
          shell: null,
          exitCode: null,
          inBytes: Buffer.byteLength(inputJson, 'utf8'),
          outBytes: 0,
          agentSawBytes: null,
          toolUseId: use.id,
          agentId: nodeMeta.agentId,
          agentKind: nodeMeta.agentKind,
          inputPreview: ownString(inputJson.slice(0, INPUT_PREVIEW_CHARS)),
          real: null,
          cwd: null,
          args: null,
          signals: [],
        },
        output: { input: input.text, encoding: 'utf8' },
      });
      return true;
    },
    result(seq, result) {
      const extracted = calls.get(seq);
      if (extracted === undefined) return;
      const { call, output } = extracted;
      const agentSaw = clampUtf8(result.text);
      const hints: ToolCallHint[] = [];
      if (agentSaw.clamped || call.hints.includes('truncated')) {
        hints.push('truncated');
      }
      if (result.text.trim() === '') hints.push('empty');
      if (result.text.includes(PERSISTED_OUTPUT_MARKER)) {
        hints.push('persisted');
      }
      call.hints = hints;
      call.durationMs = transcriptCallDurationMs(extracted.ts, result);
      call.status = transcriptCallStatus(result);
      call.outBytes = computeToolResultBytes(result.content);
      call.agentSawBytes = call.outBytes;
      output.agentSaw = agentSaw.text;
    },
  };
  return {
    visitor,
    calls: () =>
      [...calls.values()].map(({ call, output }) => ({ call, output })),
  };
}

/** The node's MCP calls in transcript order, from a walk of their own. */
export function extractMcpCalls(
  entries: LineSource,
  nodeMeta: ToolUseNodeMeta,
): ExtractedMcpCall[] {
  const collector = mcpCallCollector(nodeMeta);
  walkToolUses(entries, nodeMeta.isSubagentLog, collector.visitor);
  return collector.calls();
}
