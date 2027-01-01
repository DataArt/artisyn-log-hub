/**
 * Table test for docs/knowledgebase/algorithms/session-time-span.md: each row's `lines` become
 * one artisyn upload and its `transcript` the root transcript. Both run through their extractor,
 * from memory and from a line file, and the results are combined.
 */
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import {
  LINE_SOURCE_KINDS,
  withLineSource,
} from '../../test/helpers/line-sources.helper';
import { extractTimestampRange } from './artisyn-extractor';
import { combineSessionSpan, extractLastAnswer } from './session-time-span';

/** Every line of one upload carries the same session id, as the hook writes it. */
function toLine(line: Record<string, unknown>): object {
  return { session_id: 'ts-session', ...line };
}

const rows = loadExamples<
  { lines: Record<string, unknown>[]; transcript?: Record<string, unknown>[] },
  { startTime: string | null; endTime: string | null }
>('session-time-span');

describe.each(LINE_SOURCE_KINDS)('%s source', (kind) => {
  it.each(rows)('$id', async ({ input, expected }) => {
    const span = await withLineSource(
      kind,
      input.lines.map(toLine),
      extractTimestampRange,
    );
    const lastAnswer = await withLineSource(
      kind,
      input.transcript ?? [],
      extractLastAnswer,
    );
    expect(combineSessionSpan(span, lastAnswer)).toEqual(expected);
  });
});
