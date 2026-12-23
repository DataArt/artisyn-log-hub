/**
 * Table test for docs/knowledgebase/algorithms/ndjson-tolerance.md, server side: every row
 * with `side: "server"` runs over the body as a stream, the way the upload queue reads it, with the
 * default ratio, or with the ratio 0 of the zip import when the row says `strict`. The hook rows run
 * in hook/.claude/telemetry_tool/__tests__/ndjson-tolerance.algo.test.js.
 */
import { Readable } from 'stream';
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import { readLines } from './body-blocks/line-reader';
import { NdjsonTolerance } from './ndjson-parser';

const serverRows = loadExamples<
  { side: 'hook' | 'server'; body: string; strict?: boolean },
  Record<string, unknown>
>('ndjson-tolerance').filter((row) => row.input.side === 'server');

/** The body in chunks of a few bytes, so that lines and characters are cut anywhere. */
function* chunksOf(body: string): Generator<Buffer> {
  const bytes = Buffer.from(body);
  for (let i = 0; i < bytes.length; i += 3) yield bytes.subarray(i, i + 3);
}

async function outcome(
  body: string,
  strict: boolean,
): Promise<Record<string, unknown>> {
  const tolerance = strict ? new NdjsonTolerance(0) : new NdjsonTolerance();
  const values: object[] = [];
  let totalLines = 0;
  const limit = { maxBytes: Infinity, label: 'none' };
  try {
    for await (const { lineNo, bytes } of readLines(
      Readable.from(chunksOf(body)),
      limit,
    )) {
      totalLines = lineNo;
      const line = tolerance.parse(lineNo, bytes.toString('utf8'));
      if (line !== undefined) values.push(line);
    }
    tolerance.finish(totalLines);
  } catch (err) {
    return {
      accepted: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (strict) return { accepted: true, kept: values.length };
  return {
    accepted: true,
    kept: values.length,
    dropped: tolerance.dropped.map((d) => d.lineNo),
    totalLines,
    values,
  };
}

it.each(serverRows)('$id', async ({ input, expected }) => {
  const actual = await outcome(input.body, input.strict === true);
  if (expected.accepted === false) {
    expect(actual.accepted).toBe(false);
    expect(actual.error).toEqual(
      expect.stringContaining(String(expected.error)),
    );
    if (typeof expected.errorNot === 'string') {
      expect(actual.error).not.toEqual(
        expect.stringContaining(expected.errorNot),
      );
    }
    return;
  }
  // `values` (the parsed lines) is compared only where the row pins it.
  if (!('values' in expected)) delete actual.values;
  expect(actual).toEqual(expected);
});
