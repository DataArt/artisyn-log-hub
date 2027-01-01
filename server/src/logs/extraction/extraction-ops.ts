import {
  type ArtisynDerivedValues,
  type ArtisynRecomputeValues,
  extractArtisynDerived,
  extractArtisynRecompute,
} from '../artisyn-derived-extract';
import type { LineSource } from '../body-blocks/line-source';
import {
  type ClaudeDerivedInputs,
  type ClaudeDerivedValues,
  extractClaudeDerived,
  extractFileStats,
  extractOkfNodeAccess,
  extractTurnCauses,
  type FileStatsByCategory,
} from '../claude-derived-extract';
import {
  type ClaudeStats,
  countShellInvocations,
  extractClaudeStats,
} from '../claude-extractor';
import {
  extractOkfNodeFacts,
  type OkfNodeFacts,
  type OkfNodeFactsInputs,
} from '../okf/okf-node-facts';
import { getServerBashParser } from '../okf/server-bash-parser';
import type { OkfNodeAccess } from '../okf/okf-access-extractor';
import { getServerShellParsers } from '../okf/server-shell-parsers';
import { type IdentifiedOtelChunk, summarizeOtelChunk } from '../otel-chunk';
import {
  type ParsedToolCallsLog,
  parseToolCallsLog,
} from '../tool-monitoring/tool-calls-log';
import {
  scanToolUsageNode,
  type ToolUsageScan,
  type ToolUsageScanInputs,
} from '../tool-monitoring/tool-usage-builder';
import { extractLastAnswer } from '../session-time-span';
import type { TurnCauseTotals } from '../turn-walk';
import { extractWorkflows } from '../workflow-extractor';

/** Inputs and result of every operation of the extraction thread; both are structured-cloned. */
interface OpTypes {
  'claude-derived': {
    inputs: ClaudeDerivedInputs;
    result: ClaudeDerivedValues;
  };
  'artisyn-derived': {
    inputs: null;
    result: ArtisynDerivedValues;
  };
  'artisyn-recompute': {
    inputs: null;
    result: ArtisynRecomputeValues;
  };
  'claude-stats': {
    inputs: Pick<ClaudeDerivedInputs, 'isSubagentLog' | 'hookEditRecords'>;
    result: ClaudeStats;
  };
  /** In the order of `causeThresholds`. */
  'turn-causes': {
    inputs: Pick<ClaudeDerivedInputs, 'isSubagentLog' | 'causeThresholds'>;
    result: TurnCauseTotals[];
  };
  /** Of a root transcript. */
  'last-answer': {
    inputs: null;
    result: string | null;
  };
  'otel-chunk': {
    inputs: null;
    result: IdentifiedOtelChunk;
  };
  /** In the order of `fileCategories`. */
  'file-stats': {
    inputs: Pick<ClaudeDerivedInputs, 'repoRoots' | 'fileCategories'>;
    result: FileStatsByCategory[];
  };
  'okf-access': {
    inputs: Pick<ClaudeDerivedInputs, 'isSubagentLog' | 'repoRoots' | 'okf'>;
    result: OkfNodeAccess;
  };
  /** What depends on the repo roots of the tree; `fileStats` in the order of `fileCategories`. */
  'file-stats-and-okf-access': {
    inputs: Pick<
      ClaudeDerivedInputs,
      'isSubagentLog' | 'repoRoots' | 'fileCategories' | 'okf'
    >;
    result: Pick<ClaudeDerivedValues, 'fileStats' | 'okf'>;
  };
  'okf-facts': {
    inputs: OkfNodeFactsInputs;
    result: OkfNodeFacts;
  };
  'shell-invocations': {
    inputs: { isSubagentLog: boolean };
    result: ReturnType<typeof countShellInvocations>;
  };
  'tool-calls-log': {
    inputs: null;
    result: ParsedToolCallsLog;
  };
  'tool-usage': {
    inputs: ToolUsageScanInputs;
    result: ToolUsageScan;
  };
  workflows: {
    inputs: null;
    result: ReturnType<typeof extractWorkflows>;
  };
}

export type ExtractionOp = keyof OpTypes;
export type ExtractionInputs<K extends ExtractionOp> = OpTypes[K]['inputs'];
export type ExtractionResult<K extends ExtractionOp> = OpTypes[K]['result'];

/**
 * The operations of the extraction thread: pure functions of the lines and the inputs. This
 * module and everything it imports is loaded in the thread, so no Nest providers and no database
 * here.
 */
export const EXTRACTION_OPS: {
  readonly [K in ExtractionOp]: (
    lines: LineSource,
    inputs: ExtractionInputs<K>,
  ) => Promise<ExtractionResult<K>>;
} = {
  'claude-derived': async (lines, inputs) =>
    extractClaudeDerived(lines, await getServerShellParsers(), inputs),
  'artisyn-derived': (lines) => Promise.resolve(extractArtisynDerived(lines)),
  'artisyn-recompute': (lines) =>
    Promise.resolve(extractArtisynRecompute(lines)),
  'claude-stats': (lines, { isSubagentLog, hookEditRecords }) =>
    Promise.resolve(
      extractClaudeStats(lines, '', isSubagentLog, hookEditRecords),
    ),
  'turn-causes': (lines, inputs) =>
    Promise.resolve(extractTurnCauses(lines, inputs)),
  'last-answer': (lines) => Promise.resolve(extractLastAnswer(lines)),
  'otel-chunk': (lines) => Promise.resolve(summarizeOtelChunk(lines)),
  'file-stats': (lines, { repoRoots, fileCategories }) =>
    Promise.resolve(extractFileStats(lines, repoRoots, fileCategories)),
  'okf-access': async (lines, inputs) =>
    extractOkfNodeAccess(lines, await getServerShellParsers(), inputs),
  'file-stats-and-okf-access': async (lines, inputs) => ({
    fileStats: extractFileStats(lines, inputs.repoRoots, inputs.fileCategories),
    okf: extractOkfNodeAccess(lines, await getServerShellParsers(), inputs),
  }),
  'okf-facts': async (lines, inputs) =>
    extractOkfNodeFacts(lines, await getServerShellParsers(), inputs),
  'shell-invocations': (lines, { isSubagentLog }) =>
    Promise.resolve(countShellInvocations(lines, isSubagentLog)),
  'tool-calls-log': (lines) => Promise.resolve(parseToolCallsLog(lines)),
  'tool-usage': async (lines, inputs) =>
    scanToolUsageNode(lines, await getServerBashParser(), inputs),
  workflows: (lines) => Promise.resolve(extractWorkflows(lines)),
};
