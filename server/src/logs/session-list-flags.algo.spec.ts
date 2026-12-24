/**
 * Table test for docs/knowledgebase/algorithms/session-list-flags.md: each row's transcript
 * lines run through `computeSessionListFlags`, from memory and from a line file, and the full
 * result must equal `expected`.
 */
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import {
  LINE_SOURCE_KINDS,
  withLineSource,
} from '../../test/helpers/line-sources.helper';
import {
  computeSessionListFlags,
  SessionListFlags,
} from './session-list-flags';

const rows = loadExamples<unknown[], SessionListFlags>('session-list-flags');

describe.each(LINE_SOURCE_KINDS)('%s source', (kind) => {
  it.each(rows)('$id', async ({ input, expected }) => {
    expect(await withLineSource(kind, input, computeSessionListFlags)).toEqual(
      expected,
    );
  });
});
