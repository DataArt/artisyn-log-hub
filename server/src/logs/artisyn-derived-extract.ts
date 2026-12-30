import { createHash } from 'crypto';
import {
  type CodeInventoryEvent,
  codeInventoryExtractor,
  editResultRecordsExtractor,
  firstPromptExtractor,
  gitBranchExtractor,
  type GitRoots,
  gitRootsExtractor,
  type HookEditRecordIndex,
  type HookStatusEvent,
  hookStatusExtractor,
  type OtelStatusEvent,
  otelStatusExtractor,
  repoUrlsExtractor,
  timestampRangeExtractor,
} from './artisyn-extractor';
import type { LineSource } from './body-blocks/line-source';
import { walkShared } from './body-blocks/shared-walk';

/** Everything the ingest of an `artisyn` log takes from its lines, apart from the snapshots. */
export interface ArtisynDerivedValues {
  firstPrompt: string | null;
  startTime: string | null;
  endTime: string | null;
  gitBranch: string | null;
  gitRoots: GitRoots;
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
function editRecordsSha256(index: HookEditRecordIndex): {
  sha256: string;
  total: number;
} {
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
  gitRoots: GitRoots;
  editRecords: HookEditRecordIndex;
}

export function extractArtisynRecompute(
  lines: LineSource,
): ArtisynRecomputeValues {
  const timestampRange = timestampRangeExtractor();
  const gitRoots = gitRootsExtractor();
  const editRecords = editResultRecordsExtractor();
  walkShared(lines, [
    timestampRange.consumer,
    gitRoots.consumer,
    editRecords.consumer,
  ]);
  return {
    ...timestampRange.result(),
    gitRoots: gitRoots.result(),
    editRecords: editRecords.result(),
  };
}

/**
 * Reads the lines once. Runs in the extraction thread: pure, and the result survives a structured
 * clone.
 */
export function extractArtisynDerived(lines: LineSource): ArtisynDerivedValues {
  const firstPrompt = firstPromptExtractor();
  const timestampRange = timestampRangeExtractor();
  const gitBranch = gitBranchExtractor();
  const gitRoots = gitRootsExtractor();
  const editRecords = editResultRecordsExtractor();
  const repoUrls = repoUrlsExtractor();
  const hookStatus = hookStatusExtractor();
  const otelStatus = otelStatusExtractor();
  const codeInventory = codeInventoryExtractor();
  walkShared(lines, [
    firstPrompt.consumer,
    timestampRange.consumer,
    gitBranch.consumer,
    gitRoots.consumer,
    editRecords.consumer,
    repoUrls.consumer,
    hookStatus.consumer,
    otelStatus.consumer,
    codeInventory.consumer,
  ]);
  return {
    firstPrompt: firstPrompt.result(),
    ...timestampRange.result(),
    gitBranch: gitBranch.result(),
    gitRoots: gitRoots.result(),
    editRecords: editRecordsSha256(editRecords.result()),
    repoUrls: repoUrls.result(),
    hookStatus: hookStatus.result(),
    otelStatus: otelStatus.result(),
    codeInventory: codeInventory.result(),
  };
}
