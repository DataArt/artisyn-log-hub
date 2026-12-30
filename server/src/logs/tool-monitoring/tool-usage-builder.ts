/**
 * Tools/MCP monitoring — builds the `session_tool_usage` rows of one session tree (impl-plan
 * DD-8 to DD-11).
 *
 * Inputs: every node's transcript (`claude` / `claude-subagent` lines), the tree's parsed
 * `tool-calls` log (wrapper records, may be absent) and the owner's monitored tool names.
 *
 * - MCP calls come from `mcpCallCollector`, on the same walk of a node as its CLI calls.
 * - CLI calls: recognised tools = monitored names ∪ tool names present in wrapper records. Every
 *   Bash / PowerShell `tool_use` is scanned with `recognizeCliCalls`; the wrapper records are then
 *   joined to those invocations with `matchWrapperRecords`:
 *   - matched → `source: 'both'` (the wrapper's figures, the transcript's `toolUseId`);
 *   - unmatched record → `source: 'wrapper'`, hint `indirect`, owned by the tree root;
 *   - invocation without a record → `source: 'transcript'`, hint `no_wrapper`.
 * - Signals (FR-5) are computed per agent (= tree node) over its ordered `tool_use`s.
 * - Rows: one per (node, channel, tool), each row owned by the node whose transcript holds the
 *   call; `calls` sorted by `ts`, `aggregates` per operation (DD-11), `outputs` keyed by `callId`
 *   (DD-9; `encoding` describes `stdin` / `stdout` / `stderr`, while `input` and `agentSaw` are
 *   always UTF-8 text).
 *
 * Two steps, so that one transcript is read at a time: {@link scanToolUsageNode} takes what the
 * rows need from one node's lines (in the extraction thread, so its result survives a structured
 * clone), then {@link buildTreeToolUsage} joins the scans of all nodes with the wrapper records.
 *
 * Pure: no DB, no Nest.
 */
import type { BashParser } from '@loghub/bash-view';
import { normalizeToolName } from '@loghub/tool-monitor';
import type { LineSource } from '../body-blocks/line-source';
import { ownString } from '../own-string';
import type {
  ToolCallAgentKind,
  ToolCallHint,
  ToolCallOutput,
  ToolCallOutputs,
  ToolCallRecord,
  ToolCallShell,
  ToolCallStatus,
  ToolUsageAggregates,
  ToolUsageChannel,
  ToolUsageOperationAggregate,
} from '../../database/schema/index';
import {
  operationOfArgs,
  recognizeCliCalls,
  type RecognizedCliCall,
} from './cli-command-recognition';
import {
  type ExtractedMcpCall,
  mcpCallCollector,
  parseMcpToolName,
  transcriptCallDurationMs,
  transcriptCallStatus,
  walkToolUses,
  type ToolUseNodeMeta,
  type TranscriptToolUse,
} from './mcp-call-extractor';
import {
  computeSignals,
  outputFacts,
  type OutputFacts,
  type SignalToolUse,
} from './tool-call-signals';
import {
  clampUtf8,
  type ParsedToolCallsLog,
  type WrapperCallRecord,
} from './tool-calls-log';
import { INPUT_PREVIEW_CHARS } from './tool-usage.constants';
import {
  matchWrapperRecords,
  type TranscriptCliCall,
} from './wrapper-record-matching';

/** One node of the tree. */
export interface ToolUsageTreeNode {
  /** `sessions.id` of the node. */
  sessionRowId: number;
  /** True for the tree root (unmatched wrapper records belong to it). */
  isRoot: boolean;
  /** Sub-agent / workflow agent id of the node; null for the root. */
  agentId: string | null;
  agentKind: ToolCallAgentKind;
  /** What its transcript holds; null when it has none yet. */
  scan: ToolUsageScan | null;
}

/** One `session_tool_usage` row to insert. */
export interface ToolUsageRow {
  sessionId: number;
  channel: ToolUsageChannel;
  tool: string;
  callCount: number;
  firstCallAt: Date | null;
  lastCallAt: Date | null;
  hasWrapperData: boolean;
  aggregates: ToolUsageAggregates;
  calls: ToolCallRecord[];
  outputs: ToolCallOutputs | null;
}

export interface ToolUsageScanInputs {
  node: ToolUseNodeMeta;
  /** The CLI tools to recognise ({@link recognizedToolNames}). */
  toolNames: readonly string[];
}

const SHELL_TOOL_NAMES: Record<string, ToolCallShell> = {
  Bash: 'bash',
  PowerShell: 'powershell',
};

/** The exit code of a process killed by SIGPIPE (128 + 13). */
const SIGPIPE_EXIT_CODE = 141;

interface BuiltCall {
  nodeRowId: number;
  call: ToolCallRecord;
  output: ToolCallOutput | null;
}

/** A Bash / PowerShell `tool_use` with recognised calls, as the rows need it. */
interface ShellUse {
  id: string | null;
  ts: number | null;
  cwd: string | null;
  shell: ToolCallShell;
  /** The command, clamped as the outputs store it. */
  command: string;
  inputPreview: string;
  recognized: RecognizedCliCall[];
  result: ShellUseResult | null;
}

/** What the rows need of a {@link ShellUse}'s result: at most the clamped text of it. */
interface ShellUseResult {
  resultTs: number | null;
  durationMs: number | null;
  status: ToolCallStatus;
  agentSaw: { text: string; clamped: boolean };
  /** UTF-8 bytes of the whole text. */
  agentSawBytes: number;
  isBlank: boolean;
  facts: OutputFacts;
}

/** What the rows need of one node's transcript. */
export interface ToolUsageScan {
  /** The signal view of its `tool_use`s. */
  signalUses: SignalToolUse[];
  /** Its MCP calls, with their signals. */
  mcpCalls: ExtractedMcpCall[];
  /** Its shell calls, by the index of the `tool_use`. */
  shellUses: Map<number, ShellUse>;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function shellOf(use: TranscriptToolUse): ToolCallShell | null {
  return SHELL_TOOL_NAMES[use.name] ?? null;
}

function commandOf(use: TranscriptToolUse): string {
  return asString(use.input['command']) ?? '';
}

function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** The DD-10 status of a wrapper record. */
export function wrapperCallStatus(record: WrapperCallRecord): ToolCallStatus {
  if (record.exitCode === null) {
    // No exit record: the call never finished (killed) unless it reported an end anyway.
    return record.endedAt === null ? 'killed' : 'ok';
  }
  if (record.exitCode === 0) return 'ok';
  // `zz | head -1`: the consumer closed the pipe, so the tool died of SIGPIPE — not an error.
  if (record.consumerClosed && record.exitCode === SIGPIPE_EXIT_CODE) {
    return 'ok';
  }
  return 'error';
}

function wrapperText(record: WrapperCallRecord): string | null {
  if (record.capture !== 'full' || record.textDropped) return null;
  if (record.encoding !== 'utf8') return null;
  return [record.stdout ?? '', record.stderr ?? ''].join('');
}

function wrapperOutput(
  record: WrapperCallRecord,
  input: string | null,
  agentSaw: string | null,
): ToolCallOutput | null {
  const output: ToolCallOutput = { encoding: record.encoding };
  if (input !== null) output.input = clampUtf8(input).text;
  if (record.stdin !== undefined) output.stdin = record.stdin;
  if (record.stdout !== undefined) output.stdout = record.stdout;
  if (record.stderr !== undefined) output.stderr = record.stderr;
  if (agentSaw !== null) output.agentSaw = clampUtf8(agentSaw).text;
  return Object.keys(output).length > 1 ? output : null;
}

function wrapperHints(
  record: WrapperCallRecord,
  cut: boolean,
  extra: ToolCallHint[],
): ToolCallHint[] {
  const hints: ToolCallHint[] = [...extra];
  if (cut) hints.push('cut');
  if (record.truncated || record.textClamped) hints.push('truncated');
  const text = wrapperText(record);
  if (text !== null && text.trim() === '') hints.push('empty');
  return hints;
}

/**
 * Scans the transcript of one node. `parser` is the tree-sitter bash parser
 * (`getServerBashParser()`); null falls back to the tokenizer.
 */
export function scanToolUsageNode(
  entries: LineSource,
  parser: BashParser | null,
  { node, toolNames }: ToolUsageScanInputs,
): ToolUsageScan {
  const signalUses: SignalToolUse[] = [];
  const shellUses = new Map<number, ShellUse>();
  /** Output facts of the MCP calls, by the index of the `tool_use`. */
  const mcpFacts = new Map<number, OutputFacts>();
  const mcpIndexById = new Map<string, number>();
  const mcp = mcpCallCollector(node);

  walkToolUses(entries, node.isSubagentLog, {
    use(use) {
      // Every use: it also follows the timestamps.
      const isMcpResultWanted = mcp.visitor.use(use);
      const shell = shellOf(use);
      if (shell === null) {
        const mcpName = parseMcpToolName(use.name);
        signalUses.push({
          name: use.name,
          calls:
            mcpName === null
              ? []
              : [{ tool: mcpName.server, operation: mcpName.operation }],
          filePath: asString(use.input['file_path']),
        });
        if (mcpName !== null && use.id !== null) {
          mcpIndexById.set(use.id, use.seq);
        }
        return isMcpResultWanted;
      }

      const command = commandOf(use);
      // Copies: the arguments are parts of the whole command.
      const recognized = recognizeCliCalls(
        parser,
        command,
        shell,
        toolNames,
      ).map((r) => ({
        tool: ownString(r.tool),
        operation: ownString(r.operation),
        args: r.args.map(ownString),
      }));
      signalUses.push({
        name: use.name,
        calls: recognized.map((r) => ({
          tool: r.tool,
          operation: r.operation,
        })),
        filePath: null,
      });
      if (recognized.length === 0) return false;
      shellUses.set(use.seq, {
        id: use.id,
        ts: use.ts,
        cwd: use.cwd,
        shell,
        command: clampUtf8(command).text,
        inputPreview: ownString(command.slice(0, INPUT_PREVIEW_CHARS)),
        recognized,
        result: null,
      });
      return true;
    },
    result(seq, result) {
      const facts = outputFacts(signalUses, seq, result.text);
      const use = shellUses.get(seq);
      if (use === undefined) {
        mcpFacts.set(seq, facts);
        mcp.visitor.result(seq, result);
        return;
      }
      use.result = {
        resultTs: result.resultTs,
        durationMs: transcriptCallDurationMs(use.ts, result),
        status: transcriptCallStatus(result),
        agentSaw: clampUtf8(result.text),
        agentSawBytes: utf8Bytes(result.text),
        isBlank: result.text.trim() === '',
        facts,
      };
    },
  });

  const mcpCalls = mcp.calls().map(({ call, output }) => {
    const index =
      call.toolUseId !== null
        ? mcpIndexById.get(call.toolUseId)
        : Number(call.callId.slice('mcp-'.length));
    const signals =
      index === undefined || !Number.isInteger(index)
        ? []
        : computeSignals(signalUses, index, {
            tool: call.tool,
            operation: call.operation,
            output: mcpFacts.get(index) ?? null,
          });
    return { call: { ...call, signals }, output };
  });
  return { signalUses, mcpCalls, shellUses };
}

/** The first spelling of each tool name wins, by its normalised form. */
function toolNamesByKey(names: Iterable<string>): Map<string, string> {
  const byKey = new Map<string, string>();
  for (const name of names) {
    const key = normalizeToolName(name);
    if (key !== '' && !byKey.has(key)) byKey.set(key, name);
  }
  return byKey;
}

/**
 * The CLI tool names to recognise: the owner's enabled monitored tools (none when the tree has no
 * linked repository yet), then the tools of the wrapper records.
 */
export function recognizedToolNames(
  monitored: Iterable<string>,
  toolCallsLog: ParsedToolCallsLog | null,
): string[] {
  const recorded = toolCallsLog?.calls.map((record) => record.tool) ?? [];
  return [...toolNamesByKey([...monitored, ...recorded]).values()];
}

function emptyOperationAggregate(): ToolUsageOperationAggregate {
  return {
    calls: 0,
    errors: 0,
    killed: 0,
    noResult: 0,
    empty: 0,
    retried: 0,
    openedFile: 0,
    durationMsSum: 0,
    durationCount: 0,
    inBytesSum: 0,
    outBytesSum: 0,
    lastTs: null,
  };
}

/** DD-11 per-operation totals of a row's calls. */
export function aggregateCalls(
  calls: readonly ToolCallRecord[],
): ToolUsageAggregates {
  const operations: Record<string, ToolUsageOperationAggregate> = {};
  for (const call of calls) {
    const agg = (operations[call.operation] ??= emptyOperationAggregate());
    agg.calls++;
    if (call.status === 'error') agg.errors++;
    if (call.status === 'killed') agg.killed++;
    if (call.status === 'no_result') agg.noResult++;
    if (call.signals.includes('empty')) agg.empty++;
    if (call.signals.includes('retried')) agg.retried++;
    if (call.signals.includes('opened_file')) agg.openedFile++;
    if (call.durationMs !== null) {
      agg.durationMsSum += call.durationMs;
      agg.durationCount++;
    }
    agg.inBytesSum += call.inBytes;
    agg.outBytesSum += call.outBytes;
    if (agg.lastTs === null || call.ts > agg.lastTs) agg.lastTs = call.ts;
  }
  return { operations };
}

function compareCalls(a: ToolCallRecord, b: ToolCallRecord): number {
  if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
  return a.callId < b.callId ? -1 : a.callId > b.callId ? 1 : 0;
}

function groupRows(built: readonly BuiltCall[]): ToolUsageRow[] {
  const groups = new Map<string, BuiltCall[]>();
  for (const b of built) {
    const key = `${b.nodeRowId}\u0000${b.call.channel}\u0000${b.call.tool}`;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [b]);
    else list.push(b);
  }

  const rows: ToolUsageRow[] = [];
  for (const list of groups.values()) {
    const calls = list.map((b) => b.call).sort(compareCalls);
    const outputs: ToolCallOutputs = {};
    for (const b of list) {
      if (b.output !== null) outputs[b.call.callId] = b.output;
    }
    const first = calls[0];
    const last = calls[calls.length - 1];
    rows.push({
      sessionId: list[0].nodeRowId,
      channel: first.channel,
      tool: first.tool,
      callCount: calls.length,
      firstCallAt: new Date(first.ts),
      lastCallAt: new Date(last.ts),
      hasWrapperData: calls.some((c) => c.source !== 'transcript'),
      aggregates: aggregateCalls(calls),
      calls,
      outputs: Object.keys(outputs).length > 0 ? outputs : null,
    });
  }
  rows.sort(
    (a, b) =>
      a.sessionId - b.sessionId ||
      a.channel.localeCompare(b.channel) ||
      a.tool.localeCompare(b.tool),
  );
  return rows;
}

/**
 * The `session_tool_usage` rows of one tree (rules above). `toolNames` are the names its nodes
 * were scanned with.
 */
export function buildTreeToolUsage(
  nodes: readonly ToolUsageTreeNode[],
  toolCallsLog: ParsedToolCallsLog | null,
  toolNames: readonly string[],
): ToolUsageRow[] {
  const records = toolCallsLog?.calls ?? [];
  const toolNameByKey = toolNamesByKey(toolNames);
  const canonicalTool = (name: string) =>
    toolNameByKey.get(normalizeToolName(name)) ?? name;

  const built: BuiltCall[] = [];
  const scanned = nodes.flatMap((node) =>
    node.scan === null ? [] : [{ node, scan: node.scan }],
  );
  const root = nodes.find((n) => n.isRoot) ?? nodes[0];

  for (const { node, scan } of scanned) {
    for (const { call, output } of scan.mcpCalls) {
      built.push({ nodeRowId: node.sessionRowId, call, output });
    }
  }

  // CLI invocations of every node, joined to the wrapper records.
  const owners = new Map<
    TranscriptCliCall,
    {
      node: ToolUsageTreeNode;
      scan: ToolUsageScan;
      index: number;
      use: ShellUse;
    }
  >();
  const transcriptCliCalls: TranscriptCliCall[] = [];
  for (const { node, scan } of scanned) {
    for (const [index, use] of scan.shellUses) {
      if (use.id === null) continue;
      const cliCall: TranscriptCliCall = {
        toolUseId: use.id,
        ts: use.ts,
        resultTs: use.result?.resultTs ?? null,
        recognized: use.recognized,
        agentSawBytes: use.result?.agentSawBytes ?? null,
      };
      owners.set(cliCall, { node, scan, index, use });
      transcriptCliCalls.push(cliCall);
    }
  }
  const match = matchWrapperRecords(records, transcriptCliCalls);

  for (const m of match.matched) {
    const owner = owners.get(m.call);
    if (owner === undefined) continue;
    const { node, scan, index, use } = owner;
    const record = m.record;
    const tool = canonicalTool(m.call.recognized[m.slot].tool);
    const operation = operationOfArgs(record.args);
    built.push({
      nodeRowId: node.sessionRowId,
      call: {
        callId: record.callId,
        channel: 'cli',
        tool,
        operation,
        ts: record.startedAt,
        durationMs: record.durationMs ?? use.result?.durationMs ?? null,
        status: wrapperCallStatus(record),
        hints: wrapperHints(record, m.cut, []),
        source: 'both',
        shell: record.shell ?? use.shell,
        exitCode: record.exitCode,
        inBytes: record.bytes.stdin + utf8Bytes(record.args.join(' ')),
        outBytes: record.bytes.stdout + record.bytes.stderr,
        agentSawBytes: m.call.agentSawBytes,
        toolUseId: m.call.toolUseId,
        agentId: node.agentId,
        agentKind: node.agentKind,
        inputPreview: use.inputPreview,
        real: record.real,
        cwd: record.cwd ?? use.cwd,
        args: record.args,
        signals: computeSignals(scan.signalUses, index, {
          tool,
          operation,
          output: wrapperText(record) ?? use.result?.facts ?? null,
        }),
      },
      output: wrapperOutput(
        record,
        use.command,
        use.result?.agentSaw.text ?? null,
      ),
    });
  }

  if (root !== undefined) {
    for (const ind of match.indirect) {
      const record = ind.record;
      const tool = canonicalTool(record.tool);
      const commandLine = [record.tool, ...record.args].join(' ');
      const text = wrapperText(record);
      built.push({
        nodeRowId: root.sessionRowId,
        call: {
          callId: record.callId,
          channel: 'cli',
          tool,
          operation: operationOfArgs(record.args),
          ts: record.startedAt,
          durationMs: record.durationMs,
          status: wrapperCallStatus(record),
          hints: wrapperHints(record, ind.cut, ['indirect']),
          source: 'wrapper',
          shell: record.shell,
          exitCode: record.exitCode,
          inBytes: record.bytes.stdin + utf8Bytes(record.args.join(' ')),
          outBytes: record.bytes.stdout + record.bytes.stderr,
          agentSawBytes: null,
          toolUseId: ind.toolUseId,
          agentId: root.agentId,
          agentKind: root.agentKind,
          inputPreview: commandLine.slice(0, INPUT_PREVIEW_CHARS),
          real: record.real,
          cwd: record.cwd,
          args: record.args,
          signals: text !== null && text.trim() === '' ? ['empty'] : [],
        },
        output: wrapperOutput(record, null, null),
      });
    }
  }

  for (const t of match.transcriptOnly) {
    const owner = owners.get(t.call);
    if (owner === undefined) continue;
    const { node, scan, index, use } = owner;
    const tool = canonicalTool(t.recognized.tool);
    const result = use.result;
    const hints: ToolCallHint[] = ['no_wrapper'];
    const output: ToolCallOutput = { input: use.command, encoding: 'utf8' };
    if (result !== null) {
      if (result.isBlank) hints.push('empty');
      output.agentSaw = result.agentSaw.text;
      if (result.agentSaw.clamped) hints.push('truncated');
    }
    built.push({
      nodeRowId: node.sessionRowId,
      call: {
        callId: `${t.call.toolUseId}:${t.slot}`,
        channel: 'cli',
        tool,
        operation: t.recognized.operation,
        ts: new Date(use.ts ?? 0).toISOString(),
        durationMs: result?.durationMs ?? null,
        status: result?.status ?? 'no_result',
        hints,
        source: 'transcript',
        shell: use.shell,
        exitCode: null,
        inBytes: utf8Bytes(t.recognized.args.join(' ')),
        outBytes: t.call.agentSawBytes ?? 0,
        agentSawBytes: t.call.agentSawBytes,
        toolUseId: t.call.toolUseId,
        agentId: node.agentId,
        agentKind: node.agentKind,
        inputPreview: use.inputPreview,
        real: null,
        cwd: use.cwd,
        args: t.recognized.args,
        signals: computeSignals(scan.signalUses, index, {
          tool,
          operation: t.recognized.operation,
          output: result?.facts ?? null,
        }),
      },
      output,
    });
  }

  return groupRows(built);
}
