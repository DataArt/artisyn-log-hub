/**
 * Table test for docs/knowledgebase/algorithms/ingest-body-inflate.md: each row is one call of
 * `detectBodyEncoding`, `declaredInflatedSize`, `boundedInflateStream` (through `inflateBuffer`)
 * or the staged-name ↔ encoding mapping.
 */
import * as zlib from 'zlib';
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import {
  BodyEncoding,
  InflateCorruptError,
  InflateLimits,
  InflateTooLargeError,
  declaredInflatedSize,
  detectBodyEncoding,
  encodingOfStagedName,
  inflateBuffer,
  stagedSuffixFor,
} from './body-encoding';

/** A body built by the test: literal hex, or a repeated text optionally compressed. */
interface BodySpec {
  hex?: string;
  text?: string;
  repeat?: number;
  compress?: 'gzip' | 'zstd';
  /** zstd only: the compressor's `ZSTD_c_windowLog`. */
  windowLog?: number;
  /** Overwrite the gzip ISIZE trailer with this value. */
  patchIsize?: number;
  /** Drop this many bytes from the end. */
  truncate?: number;
}

type Row =
  | {
      kind: 'detect';
      declared: string | null;
      headHex: string;
      zstd: boolean;
      sniff: boolean;
    }
  | { kind: 'size'; encoding: BodyEncoding; body: BodySpec }
  | {
      kind: 'inflate';
      encoding: BodyEncoding;
      body: BodySpec;
      limits: InflateLimits;
    }
  | { kind: 'staged-name'; name: string }
  | { kind: 'staged-suffix'; encoding: BodyEncoding };

type InflateOutcome =
  | { bytes: number }
  | { error: 'too-large'; reason: 'size' | 'ratio' }
  | { error: 'corrupt' };

function buildBody(spec: BodySpec): Buffer {
  if (spec.hex !== undefined) return Buffer.from(spec.hex, 'hex');
  const plain = Buffer.from((spec.text ?? '').repeat(spec.repeat ?? 1));
  let body = plain;
  if (spec.compress === 'gzip') body = zlib.gzipSync(plain);
  if (spec.compress === 'zstd') {
    body = zlib.zstdCompressSync(plain, {
      params:
        spec.windowLog === undefined
          ? {}
          : { [zlib.constants.ZSTD_c_windowLog]: spec.windowLog },
    });
  }
  if (spec.patchIsize !== undefined) {
    body = Buffer.from(body);
    body.writeUInt32LE(spec.patchIsize, body.length - 4);
  }
  if (spec.truncate !== undefined) {
    body = body.subarray(0, body.length - spec.truncate);
  }
  return body;
}

async function inflateOutcome(
  encoding: BodyEncoding,
  body: Buffer,
  limits: InflateLimits,
): Promise<InflateOutcome> {
  try {
    const out = await inflateBuffer(encoding, body, limits);
    return { bytes: out.length };
  } catch (err) {
    if (err instanceof InflateTooLargeError) {
      return { error: 'too-large', reason: err.reason };
    }
    if (err instanceof InflateCorruptError) return { error: 'corrupt' };
    throw err;
  }
}

const rows = loadExamples<Row, unknown>('ingest-body-inflate');

it.each(rows)('$id', async ({ input, expected }) => {
  switch (input.kind) {
    case 'detect':
      expect(
        detectBodyEncoding(
          input.declared ?? undefined,
          Buffer.from(input.headHex, 'hex'),
          { zstd: input.zstd, sniff: input.sniff },
        ),
      ).toBe(expected);
      return;
    case 'size':
      expect(declaredInflatedSize(input.encoding, buildBody(input.body))).toBe(
        expected,
      );
      return;
    case 'inflate':
      expect(
        await inflateOutcome(
          input.encoding,
          buildBody(input.body),
          input.limits,
        ),
      ).toEqual(expected);
      return;
    case 'staged-name':
      expect(encodingOfStagedName(input.name)).toBe(expected);
      return;
    case 'staged-suffix':
      expect(stagedSuffixFor(input.encoding)).toBe(expected);
      return;
  }
});
