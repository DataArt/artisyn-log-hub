import { createHash } from 'crypto';
import {
  type CodeInventoryEvent,
  extractCodeInventory,
  extractEditResultRecords,
  extractFirstPrompt,
  extractGitBranch,
  extractGitRoots,
  extractHookStatus,
  extractOtelStatus,
  extractRepoUrls,
  extractTimestampRange,
  type HookEditRecordIndex,
  type HookStatusEvent,
  type OtelStatusEvent,
} from './artisyn-extractor';
import type { LineSource } from './body-blocks/line-source';

/** Everything the ingest of an `artisyn` log takes from its lines, apart from the snapshots. */
export interface ArtisynDerivedValues {
  firstPrompt: string | null;
  startTime: string | null;
  endTime: string | null;
  gitBranch: string | null;
  gitRoots: ReturnType<typeof extractGitRoots>;
  editRecords: { sha256: string; total: number };
  /** As the hook sent them, not normalised. */
  repoUrls: string[];
  hookStatus: HookStatusEvent | null;
  otelStatus: OtelStatusEvent | null;
  codeInventory: CodeInventoryEvent | null;
}

/**
 * sha256 of an artisyn body's edit records (DD-21): the `extractEditResultRecords` index,
 * serialised deterministically. The index holds `Map`s, which plain `JSON.stringify` writes as
 * `{}`, so they are serialised as their entry arrays (insertion order = the order of the lines).
 */
function editRecordsSha256(lines: LineSource): {
  sha256: string;
  total: number;
} {
  const index = extractEditResultRecords(lines);
  const json = JSON.stringify(index, (_key, value: unknown) =>
    value instanceof Map ? [...value.entries()] : value,
  );
  return {
    sha256: createHash('sha256').update(json, 'utf8').digest('hex'),
    total: index.total,
  };
}

/** What the recompute of a repository's session stats takes from the `artisyn` log of a tree. */
export interface ArtisynRecomputeValues {
  startTime: string | null;
  endTime: string | null;
  gitRoots: ReturnType<typeof extractGitRoots>;
  editRecords: HookEditRecordIndex;
}

export function extractArtisynRecompute(
  lines: LineSource,
): ArtisynRecomputeValues {
  return {
    ...extractTimestampRange(lines),
    gitRoots: extractGitRoots(lines),
    editRecords: extractEditResultRecords(lines),
  };
}

/** Runs in the extraction thread: pure, and the result survives a structured clone. */
export function extractArtisynDerived(lines: LineSource): ArtisynDerivedValues {
  return {
    firstPrompt: extractFirstPrompt(lines),
    ...extractTimestampRange(lines),
    gitBranch: extractGitBranch(lines),
    gitRoots: extractGitRoots(lines),
    editRecords: editRecordsSha256(lines),
    repoUrls: extractRepoUrls(lines),
    hookStatus: extractHookStatus(lines),
    otelStatus: extractOtelStatus(lines),
    codeInventory: extractCodeInventory(lines),
  };
}
