/**
 * Path-producing stage of the OKF access extraction, shared by the server and the hook.
 *
 * Turns one tool call into the absolute paths it reads, searches, lists or writes — before any
 * repo-root or external-root matching. Pure: no Node API, no filesystem; the shell parsers are
 * handed in, and a `null` parser yields nothing for that shell's calls.
 *
 * Rules (pinned by `docs/knowledgebase/algorithms/okf-access-extraction.md`, DD-3):
 * Read → `read` (file, with its `offset` / `limit` range); Edit / MultiEdit / Write /
 * NotebookEdit → `write`; Grep → `grep` (file when its `path` names a file, else the folder, cwd
 * when absent); Glob → `list` (folder = `path` or cwd plus the static prefix of `pattern`); Bash
 * and PowerShell → their `analyzeShellCommand` `readAccess` kinds (a `list` of a named file yields
 * nothing, FR-8), then `write` for `changes`. A path that cannot be made absolute (`~`, relative
 * without an absolute base) is dropped.
 */
import {
  analyzeShellCommand,
  type ShellParsers,
} from '../../bash-view/src/index.ts';
import { globStaticPrefix, hasExtension, toAbsolute } from './paths.ts';

export type OkfAccessOp = 'read' | 'grep' | 'list' | 'write';

/** One tool call as the extraction sees it: the `tool_use` block's name and input. */
export interface OkfToolCall {
  name: string;
  input: Record<string, unknown>;
}

/** One access of a tool call, with its absolute path (before any root matching). */
export interface OkfAccessPath {
  /** Absolute, slash-normalised spelling as the call named it (`.` / `..` not yet resolved). */
  absPath: string;
  op: OkfAccessOp;
  /**
   * Ranged `read` only: first line, 1-based; negative counts from the end (`tail -n N`).
   * Present whenever the read has a range.
   */
  offset?: number;
  /** Ranged `read` only: line count when the range has a known end. */
  limit?: number;
  /** `grep` only: the search pattern, when known (Glob keeps none). */
  pattern?: string;
  /** The access names a folder (Grep / Glob / shell listing or search of a folder). */
  folder: boolean;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** A finite, non-negative integer input value, else null. */
function asLineNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0
    ? Math.floor(v)
    : null;
}

interface Range {
  from: number;
  to: number | null;
}

/** DD-4: the line range of a Read call's `offset` / `limit`, or null when it has neither. */
function readRange(input: Record<string, unknown>): Range | null {
  const offset = asLineNumber(input['offset']);
  const limit = asLineNumber(input['limit']);
  if (offset === null && limit === null) return null;
  const from = offset ?? 1;
  return { from, to: limit ? from + limit - 1 : null };
}

const encoder = new TextEncoder();

/** DD-1: UTF-8 bytes of a tool_result's text (string content or `text` blocks; images count 0). */
export function toolResultBytes(content: unknown): number {
  if (typeof content === 'string') return encoder.encode(content).length;
  if (!Array.isArray(content)) return 0;
  let total = 0;
  for (const item of content) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const b = item as Record<string, unknown>;
    if (b['type'] !== 'text') continue;
    const text = asString(b['text']);
    if (text !== null) total += encoder.encode(text).length;
  }
  return total;
}

/**
 * The accesses of one tool call, in the order the byte split and `seq` see them (DD-3). `cwd` is
 * the call's working directory (the transcript line's `cwd`), `null` when unknown.
 */
export function extractOkfAccessPaths(
  call: OkfToolCall,
  cwd: string | null,
  parsers: ShellParsers,
): OkfAccessPath[] {
  const { name, input } = call;
  const out: OkfAccessPath[] = [];
  const push = (
    p: string | null,
    bases: (string | null)[],
    op: OkfAccessOp,
    folder: boolean,
    range: Range | null = null,
    pattern: string | null = null,
  ): void => {
    if (p === null) return;
    const absPath = toAbsolute(p, ...bases);
    if (absPath === null) return;
    const access: OkfAccessPath = { absPath, op, folder };
    if (op === 'read' && range !== null) {
      access.offset = range.from;
      if (range.to !== null) access.limit = range.to - range.from + 1;
    }
    if (op === 'grep' && pattern !== null) access.pattern = pattern;
    out.push(access);
  };

  switch (name) {
    case 'Read':
      push(asString(input['file_path']), [cwd], 'read', false, readRange(input));
      break;
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      push(asString(input['file_path']), [cwd], 'write', false);
      break;
    case 'NotebookEdit':
      push(asString(input['notebook_path']), [cwd], 'write', false);
      break;
    case 'Grep': {
      const given = asString(input['path']);
      const pattern = asString(input['pattern']);
      const isFile =
        given !== null && !given.endsWith('/') && hasExtension(given);
      push(given ?? '', [cwd], 'grep', !isFile, null, pattern);
      break;
    }
    case 'Glob': {
      const base = asString(input['path']);
      const pattern = asString(input['pattern']) ?? '';
      push(globStaticPrefix(pattern), [base, cwd], 'list', true);
      break;
    }
    case 'Bash':
    case 'PowerShell': {
      const command = asString(input['command']);
      if (command === null) break;
      const analysis = analyzeShellCommand(parsers, name, command);
      if (analysis === null) break;
      const bases = [analysis.workDir, cwd];
      for (const access of analysis.readAccess) {
        const named = !access.path.endsWith('/') && hasExtension(access.path);
        // FR-8: `ls a.md` lists one named file — no folder row and no access row.
        if (access.kind === 'list' && named) continue;
        if (access.kind === 'list') {
          push(access.path, bases, 'list', true);
        } else if (access.kind === 'grep' && !named) {
          push(access.path, bases, 'grep', true, null, access.pattern ?? null);
        } else {
          push(
            access.path,
            bases,
            access.kind,
            false,
            access.range ?? null,
            access.pattern ?? null,
          );
        }
      }
      for (const p of analysis.changes) push(p, bases, 'write', false);
      break;
    }
    default:
      break;
  }
  return out;
}
