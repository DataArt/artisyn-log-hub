/**
 * Table test for docs/knowledgebase/algorithms/transcript-binary-stub.md: the shared
 * `@loghub/binary-stub` rule (`stripBinaryPayloads`, `imageDimensions`, `readBinaryInfo`) against
 * each row. Rows marked `"only": "hook"` exercise the hook twin's NDJSON entry point
 * (`stripNdjsonBinary`) and are skipped here; the hook runs every row in its own `node --test` file.
 */
import {
  imageDimensions,
  readBinaryInfo,
  stripBinaryPayloads,
} from '@loghub/binary-stub';
import type { BinaryHolder } from '@loghub/binary-stub';
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';

/** A base64 string, or parts concatenated in order; `{repeat, times}` is `repeat` repeated `times` times. */
type B64Input = string | (string | { repeat: string; times: number })[];

interface RowInput {
  fn: 'strip' | 'dimensions' | 'read' | 'ndjson';
  record?: unknown;
  b64?: B64Input;
  holder?: BinaryHolder;
}

interface RowExpected {
  unchanged?: boolean;
  stripped?: number;
  record?: unknown;
  dimensions?: { width: number; height: number } | null;
  info?: unknown;
}

const rows = loadExamples<RowInput, RowExpected>(
  'transcript-binary-stub',
).filter((row) => row.only !== 'hook');

function base64Of(input: B64Input | undefined): string {
  if (input === undefined) return '';
  if (typeof input === 'string') return input;
  return input
    .map((part) =>
      typeof part === 'string' ? part : part.repeat.repeat(part.times),
    )
    .join('');
}

it.each(rows)('$id', ({ input, expected }) => {
  switch (input.fn) {
    case 'strip': {
      const before = JSON.stringify(input.record);
      const result = stripBinaryPayloads(input.record);
      // never mutates the input
      expect(JSON.stringify(input.record)).toBe(before);
      expect(result.stripped).toBe(expected.stripped);
      if (expected.unchanged) {
        expect(result.record).toBe(input.record);
      } else {
        // JSON text comparison: key order is part of the rule (data emptied in place, stub keys appended)
        expect(JSON.stringify(result.record)).toBe(
          JSON.stringify(expected.record),
        );
      }
      break;
    }
    case 'dimensions':
      expect(imageDimensions(base64Of(input.b64))).toEqual(expected.dimensions);
      break;
    case 'read':
      expect(readBinaryInfo(input.holder ?? {})).toEqual(expected.info);
      break;
    default:
      throw new Error(
        `row with fn '${input.fn}' must be marked "only": "hook"`,
      );
  }
});
