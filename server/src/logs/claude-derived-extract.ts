import type { ShellParsers } from '@loghub/bash-view';
import type { FileCategory } from '../database/schema/index';
import type { LineSource } from './body-blocks/line-source';
import {
  extractAlone,
  type LineConsumer,
  walkShared,
} from './body-blocks/shared-walk';
import {
  type ClaudeStats,
  claudeStatsExtractor,
  type extractFileStatsByCategory,
  fileStatsExtractor,
  type HookEditRecord,
} from './claude-extractor';
import {
  type ExtractOkfAccessOptions,
  extractOkfAccessOnly,
  type OkfNodeAccess,
} from './okf/okf-access-extractor';
import { TextNumbers } from './text-numbers';
import {
  classifyTurnCauses,
  type TurnCauseTotals,
  type TurnWalkResult,
  turnWalkExtractor,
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

export interface ClaudeDerivedValues {
  stats: ClaudeStats;
  /** In the order of `fileCategories`. */
  fileStats: FileStatsByCategory[];
  okf: OkfNodeAccess;
  /** In the order of `causeThresholds`. */
  causes: TurnCauseTotals[];
}

/** File stats per category list, for a shared pass; equal lists share one consumer. */
function fileStatsPerList(
  repoRoots: readonly string[],
  fileCategories: readonly FileCategory[][],
): { consumers: LineConsumer[]; result(): FileStatsByCategory[] } {
  // Most scopes share the default categories.
  const byCategories = new Map<string, ReturnType<typeof fileStatsExtractor>>();
  const perList = fileCategories.map((categories) => {
    const key = JSON.stringify(categories);
    let extractor = byCategories.get(key);
    if (extractor === undefined) {
      extractor = fileStatsExtractor(repoRoots, categories);
      byCategories.set(key, extractor);
    }
    return extractor;
  });
  return {
    consumers: [...byCategories.values()].map(({ consumer }) => consumer),
    result: () => perList.map((extractor) => extractor.result()),
  };
}

/** File stats per category list, all in one pass over the lines. */
export function extractFileStats(
  lines: LineSource,
  repoRoots: readonly string[],
  fileCategories: readonly FileCategory[][],
): FileStatsByCategory[] {
  const fileStats = fileStatsPerList(repoRoots, fileCategories);
  walkShared(lines, fileStats.consumers);
  return fileStats.result();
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
  return extractOkfAccessOnly(lines, repoRoots, parsers, {
    ...okf,
    isSubagentLog,
  });
}

/** Turn-cause totals per threshold; the transcript is walked once. */
export function extractTurnCauses(
  lines: LineSource,
  {
    isSubagentLog,
    causeThresholds,
  }: Pick<ClaudeDerivedInputs, 'isSubagentLog' | 'causeThresholds'>,
): TurnCauseTotals[] {
  const walk = extractAlone(lines, turnWalkExtractor(isSubagentLog));
  return classifyPerThreshold(walk, causeThresholds);
}

function classifyPerThreshold(
  walk: TurnWalkResult,
  causeThresholds: readonly number[],
): TurnCauseTotals[] {
  return causeThresholds.map((threshold) =>
    classifyTurnCauses(walk, threshold),
  );
}

/** Everything that needs no result of another pass, in one pass over the lines. */
function extractIndependent(
  lines: LineSource,
  inputs: ClaudeDerivedInputs,
): Omit<ClaudeDerivedValues, 'okf'> {
  const { isSubagentLog } = inputs;
  const messageNumbers = new TextNumbers();
  const turns = turnWalkExtractor(isSubagentLog, messageNumbers);
  const fileStats = fileStatsPerList(inputs.repoRoots, inputs.fileCategories);
  const stats = claudeStatsExtractor(
    lines,
    '',
    isSubagentLog,
    inputs.hookEditRecords,
    messageNumbers,
  );
  walkShared(lines, [
    turns.consumer,
    ...fileStats.consumers,
    ...stats.consumers,
  ]);
  return {
    causes: classifyPerThreshold(turns.result(), inputs.causeThresholds),
    fileStats: fileStats.result(),
    stats: stats.result(),
  };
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
  // A call of its own, so what the pass collected is free before the OKF passes.
  const independent = extractIndependent(lines, inputs);
  return { ...independent, okf: extractOkfNodeAccess(lines, parsers, inputs) };
}
