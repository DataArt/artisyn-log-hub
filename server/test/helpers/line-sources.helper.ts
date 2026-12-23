import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  ArrayLineSource,
  FileLineSource,
  lineKind,
  type LineSource,
} from '../../src/logs/body-blocks/line-source';
import { SpoolWriter } from '../../src/logs/body-blocks/spool-writer';

/** The two versions of a `LineSource`: an extractor must give the same values over both. */
export const LINE_SOURCE_KINDS = ['array', 'file'] as const;
export type LineSourceKind = (typeof LINE_SOURCE_KINDS)[number];

/** The repo's gitignored temp folder. */
const TMP_DIR = path.resolve(__dirname, '../../../tmp');

/** Runs `fn` over `lines` as a source of this kind; a file is closed and removed afterwards. */
export async function withLineSource<R>(
  kind: LineSourceKind,
  lines: readonly unknown[],
  fn: (source: LineSource) => R,
): Promise<R> {
  if (kind === 'array') {
    return fn(new ArrayLineSource(lines as readonly object[]));
  }
  await fs.promises.mkdir(TMP_DIR, { recursive: true });
  const file = path.join(TMP_DIR, `line-source-${randomUUID()}.jsonl`);
  const writer = await SpoolWriter.create(file);
  try {
    for (const line of lines) {
      await writer.push(JSON.stringify(line), lineKind(line));
    }
    const source = new FileLineSource(await writer.finish());
    try {
      return fn(source);
    } finally {
      source.close();
    }
  } finally {
    await writer.close();
    await fs.promises.unlink(file);
  }
}
