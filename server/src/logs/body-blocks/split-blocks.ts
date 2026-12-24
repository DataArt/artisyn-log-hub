import { createHash } from 'crypto';

/**
 * Splitting of a log body into blocks (algorithm `log-body-blocks`,
 * `docs/knowledgebase/algorithms/log-body-blocks.md`). Boundaries depend only on the lines, so
 * the same leading lines always give the same blocks.
 */

/** Largest canonical length (`string.length`) of a block of more than one line. */
export const BLOCK_MAX_CHARS = 4 * 1024 * 1024;

/** One block of a body, ready to be stored. */
export interface BodyBlock {
  /** 0-based position among the blocks of this split. */
  index: number;
  /** 0-based index of the block's first line among the lines of this split. */
  firstLine: number;
  lineCount: number;
  /** The canonical JSON array of the lines. */
  json: string;
  /** UTF-8 size of `json`. */
  bytes: number;
  /** sha256 hex of `json`. */
  checksum: string;
}

/**
 * Tracks the length of a JSON array that grows line by line. An array is full when the next line
 * would take its length (brackets and separators included) over `maxChars`; a longer line gets an
 * array of its own.
 */
export class ArrayFill {
  private size = 0;

  constructor(
    private readonly separatorLength: number,
    private readonly maxChars: number = BLOCK_MAX_CHARS,
  ) {}

  /** Counts the next line. `true` = it does not fit and starts a new array. */
  add(length: number): boolean {
    const grown = this.size + this.separatorLength + length;
    if (this.size > 0 && grown <= this.maxChars) {
      this.size = grown;
      return false;
    }
    const startsNext = this.size > 0;
    this.size = 2 + length;
    return startsNext;
  }
}

/** Splits canonical JSON lines into blocks, holding the lines of one block at a time. */
export function* splitBlocks(
  canonicalLines: Iterable<string>,
  maxChars: number = BLOCK_MAX_CHARS,
): Generator<BodyBlock> {
  const fill = new ArrayFill(1, maxChars);
  let batch: string[] = [];
  let index = 0;
  let firstLine = 0;
  const close = (): BodyBlock => {
    const json = `[${batch.join(',')}]`;
    const block: BodyBlock = {
      index,
      firstLine,
      lineCount: batch.length,
      json,
      bytes: Buffer.byteLength(json),
      checksum: createHash('sha256').update(json).digest('hex'),
    };
    index += 1;
    firstLine += batch.length;
    batch = [];
    return block;
  };
  for (const line of canonicalLines) {
    if (fill.add(line.length)) yield close();
    batch.push(line);
  }
  if (batch.length > 0) yield close();
}
