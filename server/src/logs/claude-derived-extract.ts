import type { ShellParsers } from '@loghub/bash-view';
import type { FileCategory } from '../database/schema/index';
import type { LineSource } from './body-blocks/line-source';
import {
  type ClaudeStats,
  extractClaudeStats,
  extractFileStatsByCategory,
  type HookEditRecord,
} from './claude-extractor';
import {
  type ExtractOkfAccessOptions,
  extractOkfDetail,
  type OkfAccessRow,
} from './okf/okf-access-extractor';
import {
  classifyTurnCauses,
  type TurnCauseTotals,
  walkTurns,
} from './turn-walk';

/** Everything besides the lines that the values derived from a transcript depend on. */
export interface ClaudeDerivedInputs {
  isSubagentLog: boolean;
  /** The hook's per-call edit records of this node. */
  hookEditRecords: ReadonlyMap<string, HookEditRecord>;
  repoRoots: readonly string[];
  /** One category list per file-stats scope. */
  fileCategories: readonly FileCategory[][];
  okf: Omit<ExtractOkfAccessOptions, 'isSubagentLog'>;
  /** High-cache-creation thresholds, one per cause-stats scope. */
  causeThresholds: readonly number[];
}

export type FileStatsByCategory = ReturnType<typeof extractFileStatsByCategory>;

export interface OkfNodeAccess {
  access: OkfAccessRow[];
  truncated: boolean;
}

export interface ClaudeDerivedValues {
  stats: ClaudeStats;
  /** In the order of `fileCategories`. */
  fileStats: FileStatsByCategory[];
  okf: OkfNodeAccess;
  /** In the order of `causeThresholds`. */
  causes: TurnCauseTotals[];
}

/** File stats per category list; each distinct list costs one pass over the lines. */
export function extractFileStats(
  lines: LineSource,
  repoRoots: readonly string[],
  fileCategories: readonly FileCategory[][],
): FileStatsByCategory[] {
  // Most scopes share the default categories.
  const byCategories = new Map<string, FileStatsByCategory>();
  return fileCategories.map((categories) => {
    const key = JSON.stringify(categories);
    let result = byCategories.get(key);
    if (result === undefined) {
      result = extractFileStatsByCategory(lines, repoRoots, categories);
      byCategories.set(key, result);
    }
    return result;
  });
}

/** The OKF accesses of one transcript, as its rows need them. */
export function extractOkfNodeAccess(
  lines: LineSource,
  parsers: ShellParsers,
  {
    isSubagentLog,
    repoRoots,
    okf,
  }: Pick<ClaudeDerivedInputs, 'isSubagentLog' | 'repoRoots' | 'okf'>,
): OkfNodeAccess {
  const { access, truncated } = extractOkfDetail(lines, repoRoots, parsers, {
    ...okf,
    isSubagentLog,
  });
  return { access, truncated };
}

/** Turn-cause totals per threshold; the transcript is walked once. */
export function extractTurnCauses(
  lines: LineSource,
  {
    isSubagentLog,
    causeThresholds,
  }: Pick<ClaudeDerivedInputs, 'isSubagentLog' | 'causeThresholds'>,
): TurnCauseTotals[] {
  const walk = walkTurns(lines, isSubagentLog);
  return causeThresholds.map((threshold) =>
    classifyTurnCauses(walk, threshold),
  );
}

/**
 * The pure middle step of `writeClaudeDerived`: all values derived from one transcript. It runs
 * in the extraction thread, so inputs and result must survive a structured clone.
 */
export function extractClaudeDerived(
  lines: LineSource,
  parsers: ShellParsers,
  inputs: ClaudeDerivedInputs,
): ClaudeDerivedValues {
  const { isSubagentLog, repoRoots } = inputs;
  const stats = extractClaudeStats(
    lines,
    '',
    isSubagentLog,
    inputs.hookEditRecords,
  );

  const fileStats = extractFileStats(lines, repoRoots, inputs.fileCategories);
  const okf = extractOkfNodeAccess(lines, parsers, inputs);

  return {
    stats,
    fileStats,
    okf,
    causes: extractTurnCauses(lines, inputs),
  };
}
