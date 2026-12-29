/**
 * Table test for docs/knowledgebase/algorithms/profiling-findings.md. The one key of a row's
 * `input` names the function under test; `runs` go through one worker's idle state in order.
 */
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import { mergeFindings } from '../../profiling/aggregate-findings.cjs';
import {
  createIdleState,
  evaluateUnit,
  fileRole,
  isTransactionControl,
  roleDirs,
  sqlShape,
  summarizeUnit,
  type UnitRecord,
} from '../../profiling/rules.cjs';

type Input =
  | { sql: string }
  | { file: string; env: Record<string, string> }
  | { unit: UnitRecord }
  | { runs: UnitRecord[] }
  | { lines: (string | object)[] };

function run(input: Input): unknown {
  if ('sql' in input) {
    const shape = sqlShape(input.sql);
    return { shape, transactionControl: isTransactionControl(shape) };
  }
  if ('file' in input) {
    return fileRole(input.file, roleDirs(input.env, '/app'));
  }
  if ('unit' in input) return summarizeUnit(input.unit);
  if ('runs' in input) {
    const idleState = createIdleState();
    return input.runs.map((record) => evaluateUnit(record, idleState));
  }
  return mergeFindings(
    input.lines.map((line) =>
      typeof line === 'string' ? line : JSON.stringify(line),
    ),
  );
}

it.each(loadExamples<Input>('profiling-findings'))(
  '$id',
  ({ input, expected }) => {
    expect(run(input)).toEqual(expected);
  },
);
