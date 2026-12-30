import * as fs from 'fs';

/**
 * The lines of a log body as the extractors read them: they walk the lines several times, so a
 * source can be iterated again and again. The file version holds one parsed line at a time.
 *
 * No Nest or database imports here: the extraction thread loads this module too.
 */

/**
 * Kind of a line for `only`: its `type`, except that `user` lines whose content is plain text are
 * `user-text`, and a line without a string `type` is `?`.
 */
export type LineKind = string;

/** Kind of a line without a string `type`. */
export const UNKNOWN_KIND: LineKind = '?';

export function lineKind(line: unknown): LineKind {
  if (line === null || typeof line !== 'object') return UNKNOWN_KIND;
  const { type, message } = line as { type?: unknown; message?: unknown };
  if (typeof type !== 'string') return UNKNOWN_KIND;
  if (type !== 'user') return type;
  const content =
    message !== null && typeof message === 'object'
      ? (message as { content?: unknown }).content
      : undefined;
  return typeof content === 'string' ? 'user-text' : 'user';
}

export interface LineSource<T extends object = object> extends Iterable<T> {
  /** Lines of the whole body, also on the result of `only`. */
  readonly length: number;
  /** `index` is the position in the whole body, also on the result of `only`. */
  forEach(fn: (line: T, index: number) => void): void;
  /** The line at this position of the whole body. */
  at(index: number): T | undefined;
  /**
   * A view that walks only the lines of these kinds ({@link lineKind}) and does not parse the
   * others. Lines of an unknown kind always stay.
   */
  only(kinds: readonly LineKind[]): LineSource<T>;
  /**
   * `[index, line]` of the lines from position `from` on whose kind is in `kinds` (`null` =
   * all), in order.
   */
  walk(
    kinds: ReadonlySet<LineKind> | null,
    from?: number,
  ): Iterable<[number, T]>;
}

type KindFilter = ReadonlySet<LineKind> | null;

abstract class BaseLineSource<T extends object> implements LineSource<T> {
  abstract readonly length: number;
  abstract at(index: number): T | undefined;
  abstract walk(kinds: KindFilter, from?: number): Iterable<[number, T]>;

  *[Symbol.iterator](): Iterator<T> {
    for (const [, line] of this.walk(null)) yield line;
  }

  forEach(fn: (line: T, index: number) => void): void {
    for (const [index, line] of this.walk(null)) fn(line, index);
  }

  only(kinds: readonly LineKind[]): LineSource<T> {
    return new KindView(this, new Set([...kinds, UNKNOWN_KIND]));
  }
}

class KindView<T extends object> extends BaseLineSource<T> {
  constructor(
    private readonly source: BaseLineSource<T>,
    private readonly kinds: ReadonlySet<LineKind>,
  ) {
    super();
  }

  get length(): number {
    return this.source.length;
  }

  at(index: number): T | undefined {
    return this.source.at(index);
  }

  walk(kinds: KindFilter, from = 0): Iterable<[number, T]> {
    return this.source.walk(
      kinds === null
        ? this.kinds
        : new Set([...kinds].filter((kind) => this.kinds.has(kind))),
      from,
    );
  }
}

/** A source over lines that are in memory. */
export class ArrayLineSource<
  T extends object = object,
> extends BaseLineSource<T> {
  constructor(private readonly lines: readonly T[]) {
    super();
  }

  get length(): number {
    return this.lines.length;
  }

  at(index: number): T | undefined {
    return this.lines[index];
  }

  *walk(kinds: KindFilter, from = 0): Generator<[number, T]> {
    for (let i = from; i < this.lines.length; i++) {
      const line = this.lines[i];
      if (kinds === null || kinds.has(lineKind(line))) yield [i, line];
    }
  }
}

/**
 * A finished temporary file of JSON lines with its index. Plain data, so it can be posted to
 * another thread and opened there with {@link FileLineSource}.
 */
export interface LineFile {
  path: string;
  /** Byte offset right after the `\n` of each line. */
  ends: Float64Array;
  /** {@link lineKind} of each line. */
  kinds: readonly LineKind[];
}

const READ_BYTES = 1024 * 1024;

/** A source over a {@link LineFile}. Synchronous, as the extractors are; `close` it after use. */
export class FileLineSource<
  T extends object = object,
> extends BaseLineSource<T> {
  private fd: number | null;

  constructor(readonly file: LineFile) {
    super();
    this.fd = fs.openSync(file.path, 'r');
  }

  get length(): number {
    return this.file.ends.length;
  }

  at(index: number): T | undefined {
    if (!Number.isInteger(index) || index < 0 || index >= this.length) {
      return undefined;
    }
    for (const json of this.texts(index, index + 1)) {
      return JSON.parse(json) as T;
    }
    return undefined;
  }

  /** The stored JSON texts of the lines `from` … `to - 1`. */
  *texts(from = 0, to = this.length): Generator<string> {
    const { ends } = this.file;
    let buffer: Buffer | null = null;
    let line = from;
    while (line < to) {
      // As many whole lines as fit one read, at least one.
      const start = line === 0 ? 0 : ends[line - 1];
      let stop = line + 1;
      while (stop < to && ends[stop] - start <= READ_BYTES) stop++;
      const size = ends[stop - 1] - start;
      let target: Buffer;
      if (size > READ_BYTES) {
        // One long line: its buffer is not kept for the rest of the walk.
        target = Buffer.allocUnsafe(size);
      } else {
        buffer ??= Buffer.allocUnsafe(
          Math.min(READ_BYTES, ends[to - 1] - start),
        );
        target = buffer;
      }
      this.readFully(target, start, size);
      yield* this.slices(target, start, line, stop);
      line = stop;
    }
  }

  *walk(kinds: KindFilter, start = 0): Generator<[number, T]> {
    const all = this.file.kinds;
    let from = start;
    while (from < this.length) {
      if (kinds !== null && !kinds.has(all[from])) {
        from += 1;
        continue;
      }
      let to = this.length;
      if (kinds !== null) {
        to = from + 1;
        while (to < this.length && kinds.has(all[to])) to++;
      }
      let index = from;
      for (const json of this.texts(from, to)) {
        yield [index, JSON.parse(json) as T];
        index += 1;
      }
      from = to;
    }
  }

  close(): void {
    if (this.fd === null) return;
    const fd = this.fd;
    this.fd = null;
    fs.closeSync(fd);
  }

  private *slices(
    buffer: Buffer,
    start: number,
    from: number,
    to: number,
  ): Generator<string> {
    let position = 0;
    for (let i = from; i < to; i++) {
      const end = this.file.ends[i] - start;
      yield buffer.toString('utf8', position, end - 1);
      position = end;
    }
  }

  private readFully(target: Buffer, start: number, size: number): void {
    if (this.fd === null) throw new Error('The line file is closed');
    let done = 0;
    while (done < size) {
      const got = fs.readSync(this.fd, target, done, size - done, start + done);
      if (got === 0) {
        throw new Error(
          `The line file ${this.file.path} is shorter than its index`,
        );
      }
      done += got;
    }
  }
}
