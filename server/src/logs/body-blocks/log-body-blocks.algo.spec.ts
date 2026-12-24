/**
 * Table test for docs/knowledgebase/algorithms/log-body-blocks.md. `input.check` names the rule
 * group of a row: `canonical`, `split`, `append`, `gzip` or `lines`.
 */
import { inflateRawSync, gunzipSync } from 'zlib';
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import { canonicalJson } from './canonical-json';
import { compressBlockText, joinGzip, joinedGzipBytes } from './join-gzip';
import { LineTooLongError, readLines } from './line-reader';
import { splitBlocks } from './split-blocks';

type Input =
  | { check: 'canonical'; line: string }
  | { check: 'split'; maxChars: number; lines: string[] }
  | { check: 'append'; maxChars: number; stored: string[]; added: string[] }
  | { check: 'gzip'; blocks: string[]; repeat: number }
  | { check: 'lines'; maxBytes: number; chunks: string[] };

async function run(input: Input): Promise<Record<string, unknown>> {
  switch (input.check) {
    case 'canonical':
      return { json: canonicalJson(JSON.parse(input.line)) };
    case 'split': {
      const blocks = [...splitBlocks(input.lines, input.maxChars)];
      return {
        blocks: blocks.map((b) => b.json),
        firstLines: blocks.map((b) => b.firstLine),
        bytes: blocks.map((b) => b.bytes),
        checksums: blocks.map((b) => b.checksum),
      };
    }
    case 'append': {
      const all = [...input.stored, ...input.added];
      const stored = [...splitBlocks(input.stored, input.maxChars)];
      const kept = stored.slice(0, -1);
      const from = stored[kept.length].firstLine;
      const blocks = [
        ...kept,
        ...splitBlocks(all.slice(from), input.maxChars),
      ].map((b) => b.json);
      expect(blocks).toEqual(
        [...splitBlocks(all, input.maxChars)].map((b) => b.json),
      );
      return { kept: kept.length, blocks };
    }
    case 'gzip': {
      const once = await Promise.all(input.blocks.map(compressBlockText));
      const parts = Array.from({ length: input.repeat }, () => once).flat();
      const chunks: Buffer[] = [];
      for await (const chunk of joinGzip(parts)) chunks.push(chunk);
      const joined = Buffer.concat(chunks);
      expect(joined).toHaveLength(
        joinedGzipBytes(
          parts.length,
          parts.reduce((sum, part) => sum + part.gz.length, 0),
        ),
      );
      // gunzip checks the CRC and the length; the raw inflate reads the first member only.
      const text = gunzipSync(joined).toString('utf8');
      expect(inflateRawSync(joined.subarray(10, -8)).toString('utf8')).toBe(
        text,
      );
      return { text, textLength: text.length };
    }
    case 'lines': {
      const lines: [number, string][] = [];
      const limit = { maxBytes: input.maxBytes, label: 'LIMIT' };
      async function* chunks(): AsyncGenerator<Buffer> {
        for (const chunk of input.check === 'lines' ? input.chunks : []) {
          yield await Promise.resolve(Buffer.from(chunk));
        }
      }
      try {
        for await (const line of readLines(chunks(), limit)) {
          lines.push([line.lineNo, line.bytes.toString('utf8')]);
        }
      } catch (err) {
        if (!(err instanceof LineTooLongError)) throw err;
        return { lines, error: { lineNo: err.lineNo, bytes: err.bytes } };
      }
      return { lines };
    }
  }
}

const rows = loadExamples<Input, Record<string, unknown>>('log-body-blocks');

it.each(rows)('$id', async ({ input, expected }) => {
  const actual = await run(input);
  expect(actual).toMatchObject(expected);
  if (expected.error === undefined) expect(actual.error).toBeUndefined();
});
