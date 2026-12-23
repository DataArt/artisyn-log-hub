/**
 * OKF usage — what the facts route needs of one transcript (FR-20; impl-plan DD-34): the user's
 * prompts, the KB and code accesses, and every file read, changed and command run. Pure: it runs
 * in the extraction thread.
 */
import { analyzeShellCommand, type ShellParsers } from '@loghub/bash-view';
import type { LineSource } from '../body-blocks/line-source';
import {
  resolveRepoPath,
  truncateChangedPath,
} from '../change-surface/path-normalise';
import { ownString } from '../own-string';
import {
  type ExtractOkfAccessOptions,
  extractOkfDetail,
  type OkfAccessRow,
  type OkfSeqItem,
  toAbsolute,
  toolResultBytes,
} from './okf-access-extractor';
import { filterUserPrompts } from './okf-task-context';

/** DD-18: a prompt longer than this is cut (suffix `…`). */
export const OKF_FACTS_MAX_PROMPT_CHARS = 4000;

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as AnyRecord)
    : null;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function cutPrompt(text: string): string {
  return text.length > OKF_FACTS_MAX_PROMPT_CHARS
    ? `${text.slice(0, OKF_FACTS_MAX_PROMPT_CHARS)}…`
    : text;
}

/** What one node read, changed and ran — repo-relative paths, any extension. */
export interface NodeFileFacts {
  /** Path → read bytes (Read tool + shell analysis reads; a Bash / PowerShell call's bytes split evenly). */
  reads: Map<string, number>;
  /** Written paths (Edit / MultiEdit / Write / NotebookEdit + shell analysis changes). */
  changes: Set<string>;
  /** Shell analysis `runs` labels (Bash and PowerShell), first-seen order. */
  runs: string[];
}

/**
 * Walks one transcript for the facts route (DD-34): same visibility, cwd, dedupe and byte rules
 * as `extractOkfAccess`, but keeps every file read (not only `.md`) and the run labels.
 */
export function collectNodeFileFacts(
  entries: LineSource,
  roots: readonly string[],
  parsers: ShellParsers,
  isSubagentLog: boolean,
): NodeFileFacts {
  const facts: NodeFileFacts = {
    reads: new Map(),
    changes: new Set(),
    runs: [],
  };
  const isVisible = (rec: AnyRecord): boolean =>
    isSubagentLog || rec['isSidechain'] !== true;

  const resultBytes = new Map<string, number>();
  for (const line of entries.only(['user'])) {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'user' || !isVisible(rec)) continue;
    const content = asRecord(rec['message'])?.['content'];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const b = asRecord(block);
      if (b === null || b['type'] !== 'tool_result') continue;
      const id = asString(b['tool_use_id']);
      if (id === null || resultBytes.has(id)) continue;
      resultBytes.set(id, toolResultBytes(b['content']));
    }
  }

  const resolve = (
    p: string | null,
    ...bases: (string | null)[]
  ): string | null => {
    if (p === null || roots.length === 0) return null;
    const abs = toAbsolute(p, ...bases);
    if (abs === null) return null;
    const rel = resolveRepoPath(abs, roots);
    return rel === null || rel === ''
      ? null
      : ownString(truncateChangedPath(rel));
  };
  const runsSeen = new Set<string>();
  const seenIds = new Set<string>();
  let cwd: string | null = null;

  for (const line of entries) {
    const rec = line as AnyRecord;
    if (!isVisible(rec)) continue;
    const lineCwd = asString(rec['cwd']);
    if (lineCwd !== null && lineCwd !== '') cwd = lineCwd;
    if (rec['type'] !== 'assistant') continue;
    const content = asRecord(rec['message'])?.['content'];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const b = asRecord(block);
      if (b === null || b['type'] !== 'tool_use') continue;
      const id = asString(b['id']);
      if (id !== null) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      const name = asString(b['name']);
      const input = asRecord(b['input']);
      if (name === null || input === null) continue;
      const bytes = id === null ? 0 : (resultBytes.get(id) ?? 0);

      switch (name) {
        case 'Read': {
          const rel = resolve(asString(input['file_path']), cwd);
          if (rel !== null) {
            facts.reads.set(rel, (facts.reads.get(rel) ?? 0) + bytes);
          }
          break;
        }
        case 'Edit':
        case 'MultiEdit':
        case 'Write':
        case 'NotebookEdit': {
          const raw =
            name === 'NotebookEdit'
              ? asString(input['notebook_path'])
              : asString(input['file_path']);
          const rel = resolve(raw, cwd);
          if (rel !== null) facts.changes.add(rel);
          break;
        }
        case 'Bash':
        case 'PowerShell': {
          const command = asString(input['command']);
          if (command === null) break;
          const analysis = analyzeShellCommand(parsers, name, command);
          if (analysis === null) break;
          for (const run of analysis.runs) {
            if (runsSeen.has(run)) continue;
            const label = ownString(run);
            runsSeen.add(label);
            facts.runs.push(label);
          }
          const reads = [
            ...new Set(
              analysis.reads
                .map((p) => resolve(p, analysis.workDir, cwd))
                .filter((p): p is string => p !== null),
            ),
          ];
          const share = reads.length > 0 ? Math.floor(bytes / reads.length) : 0;
          const remainder = bytes - share * reads.length;
          reads.forEach((rel, i) => {
            const add = share + (i === 0 ? remainder : 0);
            facts.reads.set(rel, (facts.reads.get(rel) ?? 0) + add);
          });
          for (const p of analysis.changes) {
            const rel = resolve(p, analysis.workDir, cwd);
            if (rel !== null) facts.changes.add(rel);
          }
          break;
        }
        default:
          break;
      }
    }
  }
  return facts;
}

export interface OkfNodeFactsInputs {
  isSubagentLog: boolean;
  repoRoots: readonly string[];
  okf: Omit<ExtractOkfAccessOptions, 'isSubagentLog'>;
}

export interface OkfNodeFacts {
  /** In order, each cut to {@link OKF_FACTS_MAX_PROMPT_CHARS}. */
  prompts: string[];
  access: OkfAccessRow[];
  /** All accesses in call order. */
  seq: OkfSeqItem[];
  files: NodeFileFacts;
}

export function extractOkfNodeFacts(
  lines: LineSource,
  parsers: ShellParsers,
  { isSubagentLog, repoRoots, okf }: OkfNodeFactsInputs,
): OkfNodeFacts {
  const { access, seq } = extractOkfDetail(lines, repoRoots, parsers, {
    ...okf,
    isSubagentLog,
  });
  return {
    prompts: filterUserPrompts(lines, { isSubagentLog }).map(cutPrompt),
    access,
    seq,
    files: collectNodeFileFacts(lines, repoRoots, parsers, isSubagentLog),
  };
}
