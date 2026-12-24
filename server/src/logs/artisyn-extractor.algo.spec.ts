/**
 * Table test for docs/knowledgebase/algorithms/session-time-span.md: each row's lines become
 * one artisyn upload and run through `extractTimestampRange`, from memory and from a line file.
 */
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import {
  LINE_SOURCE_KINDS,
  withLineSource,
} from '../../test/helpers/line-sources.helper';
import { extractTimestampRange } from './artisyn-extractor';

/** Every line of one upload carries the same session id, as the hook writes it. */
function toLine(line: Record<string, unknown>): object {
  return { session_id: 'ts-session', ...line };
}

const rows = loadExamples<
  { lines: Record<string, unknown>[] },
  { startTime: string | null; endTime: string | null }
>('session-time-span');

describe.each(LINE_SOURCE_KINDS)('%s source', (kind) => {
  it.each(rows)('$id', async ({ input, expected }) => {
    expect(
      await withLineSource(
        kind,
        input.lines.map(toLine),
        extractTimestampRange,
      ),
    ).toEqual(expected);
  });
});
