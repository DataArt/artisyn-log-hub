/**
 * Table test for docs/knowledgebase/algorithms/otel-coverage.md: every row of the doc's rows file
 * runs against the real `computeOtelCoverage`.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import {
  computeOtelCoverage,
  type OtelCoverageFacts,
  type OtelCoverageInput,
} from './otel-coverage';

const rows = loadExamples<OtelCoverageInput, OtelCoverageFacts | null>(
  'otel-coverage',
);

it.each(rows)('$id', ({ input, expected }) => {
  expect(computeOtelCoverage(input)).toEqual(expected);
});
