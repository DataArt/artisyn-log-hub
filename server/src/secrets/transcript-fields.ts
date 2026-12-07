/**
 * Transcript attribution of the secret audit (algorithm doc
 * `docs/knowledgebase/algorithms/secret-detection.md`, Rules › 6): one stored transcript line
 * becomes string fields labelled with their source (FR-5), plus the git-status texts the key-file
 * detector reads (FR-9).
 *
 * A `tool_result` is resolved through its `tool_use_id` in an {@link OpenToolUseMap}: the tool
 * calls whose result has not been seen yet. The scan job keeps that map in
 * `secret_scan_state.open_tool_uses`, so a result whose call came in an earlier append still gets
 * its family. The map never holds a raw command: {@link redactCommand} removes every value a
 * synchronous detector finds, and every long high-entropy token, before a command is stored.
 */
import { shellOfTool } from '@loghub/bash-view';
import { EDIT_WRITE_TOOL_NAMES } from '../logs/edit-tools';
import { mcpServerOfTool } from '../logs/tool-stats';
import { findPrivateKeys } from './private-keys';
import { shannonEntropy } from './secret-mask';
import { scanCustomRules } from './secret-rules';
import type { ScanField, SecretSource, ToolFamily } from './secret-types';

/** One tool call whose result has not been seen yet. Holds no secret value. */
export interface OpenToolUse {
  name: string;
  mcpServer?: string;
  filePath?: string;
  /** The shell command after {@link redactCommand}, cut to {@link OPEN_COMMAND_MAX}. */
  command?: string;
}

/** `tool_use_id` → open call; a plain object so it round-trips through jsonb. */
export type OpenToolUseMap = Record<string, OpenToolUse>;

/** Most open calls kept; the oldest is dropped first (a call that never got a result). */
export const OPEN_TOOL_USES_MAX = 200;
/** Longest command kept in the map. */
export const OPEN_COMMAND_MAX = 500;
/** Placeholder written into a redacted command. */
export const REDACTED = '[SECRET]';

const SHELL_EXTRA_TOOLS = new Set(['BashOutput']);
const FILE_WRITE_TOOLS = new Set<string>([
  ...EDIT_WRITE_TOOL_NAMES,
  'NotebookEdit',
]);
const FILE_READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'NotebookRead', 'LS']);
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch']);
const SUBAGENT_TOOLS = new Set(['Task', 'Agent']);

/** FR-5 tool family of a tool name. */
export function toolFamily(name: string | undefined): ToolFamily {
  if (!name) return 'other';
  if (shellOfTool(name) !== null || SHELL_EXTRA_TOOLS.has(name)) return 'shell';
  if (name.startsWith('mcp__')) return 'mcp';
  if (FILE_WRITE_TOOLS.has(name)) return 'file-write';
  if (FILE_READ_TOOLS.has(name)) return 'file-read';
  if (WEB_TOOLS.has(name)) return 'web';
  if (SUBAGENT_TOOLS.has(name)) return 'subagent';
  return 'other';
}

/** A token the generic command redaction removes: ≥ 20 chars, a letter and a digit, entropy ≥ 3. */
const LONG_TOKEN = /[A-Za-z0-9+=_.~-]{20,}/g;

/**
 * The command with every value a synchronous detector finds (custom rules, private keys) and
 * every long high-entropy token replaced by {@link REDACTED}. Used for every command that is
 * stored in the open-call map and put on an `out-of:*` field.
 */
export function redactCommand(command: string): string {
  const ranges: [number, number][] = [];
  for (const h of scanCustomRules({ text: command, source: 'into:shell' })) {
    ranges.push([h.start, h.end]);
  }
  for (const k of findPrivateKeys(command)) ranges.push([k.start, k.end]);
  for (const m of command.matchAll(LONG_TOKEN)) {
    const v = m[0];
    if (/[A-Za-z]/.test(v) && /\d/.test(v) && shannonEntropy(v) >= 3) {
      ranges.push([m.index, m.index + v.length]);
    }
  }
  if (ranges.length === 0) return command;
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = '';
  let pos = 0;
  for (const [s, e] of ranges) {
    if (e <= pos) continue;
    out += command.slice(pos, Math.max(pos, s)) + REDACTED;
    pos = e;
  }
  return out + command.slice(pos);
}

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as AnyRecord)
    : null;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** Source of a user text block (FR-5): typed text, `!` commands, slash commands, injected text. */
function userTextSource(text: string): SecretSource {
  const t = text.trimStart();
  if (
    t.startsWith('<bash-stdout>') ||
    t.startsWith('<bash-stderr>') ||
    t.startsWith('<local-command-stdout>') ||
    t.startsWith('<local-command-stderr>')
  )
    return 'out-of:shell';
  if (t.startsWith('<system-reminder>')) return 'injected-meta';
  return 'prompt';
}

/** The text parts of a `tool_result` content (a string or `{type:'text'}` parts), joined by `\n`. */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const p of content) {
    const r = asRecord(p);
    if (r && r['type'] === 'text' && typeof r['text'] === 'string') {
      parts.push(r['text']);
    }
  }
  return parts.join('\n');
}

/** Keys of an attachment whose strings are names, paths or catalogues, not content. */
const ATTACHMENT_SKIP_KEYS = new Set([
  'type',
  'tools',
  'entries',
  'toolInputCopies',
  'toolUseID',
  'filename',
  'displayPath',
  'path',
  'hookEvent',
  'hookName',
  'ideName',
  'cliPrefix',
]);

/** Attachments that carry a file's content: source `file-read`. */
const FILE_ATTACHMENTS = new Set([
  'file',
  'edited_text_file',
  'selected_lines_in_ide',
  'opened_file_in_ide',
  'compact_file_reference',
]);

/** Attachments Claude Code injects into the context (memory, system prompt, reminders). */
const META_ATTACHMENTS = new Set([
  'prompt_snapshot',
  'session_context',
  'instructions',
  'nested_memory',
  'mcp_instructions_delta',
  'task_reminder',
  'silent_turn_reminder',
  'total_tokens_reminder',
  'invoked_skills',
  'dynamic_skill',
]);

function stringLeaves(value: unknown, acc: string[], depth = 0): string[] {
  if (depth > 20) return acc;
  if (typeof value === 'string') {
    if (value.length > 0) acc.push(value);
  } else if (Array.isArray(value)) {
    for (const v of value) stringLeaves(v, acc, depth + 1);
  } else {
    const r = asRecord(value);
    if (r) {
      for (const [k, v] of Object.entries(r)) {
        if (depth === 0 && ATTACHMENT_SKIP_KEYS.has(k)) continue;
        stringLeaves(v, acc, depth + 1);
      }
    }
  }
  return acc;
}

/** A shell command that prints `git status` (long or short form). */
const GIT_STATUS_COMMAND = /(?:^|[\s;&|(])git(?:\s+-C\s+\S+)?\s+status\b/;

/** The `gitStatus:` part of a system prompt block, to its end. */
function gitStatusOfPromptPart(part: string): string | null {
  const i = part.search(/(?:^|\n)gitStatus:/);
  return i < 0 ? null : part.slice(i).replace(/^\n/, '');
}

export interface ExtractedLine {
  fields: ScanField[];
  /** The map after this line: calls opened by it added, calls resolved by it removed. */
  openToolUses: OpenToolUseMap;
  /** Git-status texts of this line, for `detectKeyFiles` (FR-9). */
  gitStatusTexts: string[];
}

/**
 * Splits one stored transcript line into labelled fields (FR-5). `line` is one element of
 * `logs.body`; `lineIndex` is its index there. The map is not mutated; the returned one replaces
 * it. The local-only `toolUseResult` duplicate of a `tool_result` is never read.
 */
export function extractFields(
  line: unknown,
  lineIndex: number,
  openToolUses: OpenToolUseMap,
): ExtractedLine {
  const open: OpenToolUseMap = { ...openToolUses };
  const fields: ScanField[] = [];
  const gitStatusTexts: string[] = [];
  const rec = asRecord(line);
  if (rec === null) return { fields, openToolUses: open, gitStatusTexts };

  const occurredAt = asString(rec['timestamp']);
  const message = asRecord(rec['message']);
  const messageId = asString(message?.['id']) ?? asString(rec['uuid']);
  const base = {
    line: lineIndex,
    ...(occurredAt !== undefined ? { occurredAt } : {}),
    ...(messageId !== undefined ? { messageId } : {}),
  };
  const push = (f: ScanField, keepEmpty = false): void => {
    if (f.text.length > 0 || keepEmpty) fields.push(f);
  };

  const type = rec['type'];
  if (type === 'user' && message) {
    const meta = rec['isMeta'] === true || rec['isCompactSummary'] === true;
    const content = message['content'];
    const textSource = (t: string): SecretSource =>
      meta ? 'injected-meta' : userTextSource(t);
    if (typeof content === 'string') {
      push({ ...base, text: content, source: textSource(content) });
    } else if (Array.isArray(content)) {
      for (const part of content) {
        const p = asRecord(part);
        if (!p) continue;
        if (p['type'] === 'text' && typeof p['text'] === 'string') {
          push({ ...base, text: p['text'], source: textSource(p['text']) });
        } else if (p['type'] === 'tool_result') {
          const id = asString(p['tool_use_id']);
          const use = id !== undefined ? open[id] : undefined;
          if (id !== undefined) delete open[id];
          const family = use ? toolFamily(use.name) : 'other';
          const text = toolResultText(p['content']);
          push(
            {
              ...base,
              text,
              source: `out-of:${family}`,
              ...(use ? { toolName: use.name } : {}),
              ...(use?.mcpServer ? { mcpServer: use.mcpServer } : {}),
              ...(id !== undefined ? { toolUseId: id } : {}),
              ...(use?.filePath ? { filePath: use.filePath } : {}),
              ...(use?.command ? { command: use.command } : {}),
            },
            family === 'file-read' && !!use?.filePath,
          );
          if (
            family === 'shell' &&
            use?.command &&
            GIT_STATUS_COMMAND.test(use.command) &&
            text.length > 0
          ) {
            gitStatusTexts.push(text);
          }
        }
      }
    }
  } else if (type === 'assistant' && message) {
    const content = message['content'];
    if (Array.isArray(content)) {
      for (const part of content) {
        const p = asRecord(part);
        if (!p) continue;
        if (p['type'] === 'text' && typeof p['text'] === 'string') {
          push({ ...base, text: p['text'], source: 'model-text' });
        } else if (
          p['type'] === 'thinking' &&
          typeof p['thinking'] === 'string'
        ) {
          push({ ...base, text: p['thinking'], source: 'model-text' });
        } else if (p['type'] === 'tool_use') {
          const name = asString(p['name']) ?? '';
          const id = asString(p['id']);
          const input = asRecord(p['input']) ?? {};
          const family = toolFamily(name);
          const mcpServer = mcpServerOfTool(name) ?? undefined;
          const filePath =
            family === 'file-read' || family === 'file-write'
              ? (asString(input['file_path']) ??
                asString(input['notebook_path']) ??
                asString(input['path']))
              : undefined;
          const command =
            family === 'shell' ? asString(input['command']) : undefined;
          push({
            ...base,
            text: JSON.stringify(input),
            source: `into:${family}`,
            toolName: name,
            ...(mcpServer !== undefined ? { mcpServer } : {}),
            ...(id !== undefined ? { toolUseId: id } : {}),
            ...(filePath !== undefined ? { filePath } : {}),
            ...(command !== undefined ? { command } : {}),
          });
          if (id !== undefined) {
            open[id] = {
              name,
              ...(mcpServer !== undefined ? { mcpServer } : {}),
              ...(filePath !== undefined ? { filePath } : {}),
              ...(command !== undefined
                ? {
                    command: redactCommand(command).slice(0, OPEN_COMMAND_MAX),
                  }
                : {}),
            };
          }
        }
      }
    }
  } else if (type === 'attachment') {
    const att = asRecord(rec['attachment']);
    const attType = asString(att?.['type']) ?? '';
    if (att) {
      if (attType === 'prompt_snapshot') {
        const parts = Array.isArray(att['systemPrompt'])
          ? att['systemPrompt'].filter(
              (s): s is string => typeof s === 'string',
            )
          : [];
        for (const part of parts) {
          const gs = gitStatusOfPromptPart(part);
          if (gs !== null) gitStatusTexts.push(gs);
        }
        push({ ...base, text: parts.join('\n'), source: 'injected-meta' });
      } else {
        if (attType === 'session_context') {
          const gs = asString(asRecord(att['context'])?.['gitStatus']);
          if (gs) gitStatusTexts.push(gs);
        }
        const text = stringLeaves(att, []).join('\n');
        if (FILE_ATTACHMENTS.has(attType)) {
          const filePath = asString(att['filename']) ?? asString(att['path']);
          push({
            ...base,
            text,
            source: 'file-read',
            ...(filePath !== undefined ? { filePath } : {}),
          });
        } else {
          push({
            ...base,
            text,
            source: META_ATTACHMENTS.has(attType)
              ? 'injected-meta'
              : 'attachment',
          });
        }
      }
    }
  } else if (typeof type === 'string') {
    const texts = stringLeaves(rec['content'] ?? rec['summary'] ?? '', []).join(
      '\n',
    );
    push({ ...base, text: texts, source: 'other' });
  }

  const ids = Object.keys(open);
  for (let i = 0; i < ids.length - OPEN_TOOL_USES_MAX; i++) delete open[ids[i]];
  return { fields, openToolUses: open, gitStatusTexts };
}
