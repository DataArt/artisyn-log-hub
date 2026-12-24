import * as fs from 'fs';
import type { LineFile, LineKind } from './line-source';

const FLUSH_CHARS = 1024 * 1024;

/**
 * Writes JSON lines to a temporary file and builds its index. Holds about 1 MB, or one longer
 * line. Create it through `TempScope.newSpool`, which also removes the file.
 */
export class SpoolWriter {
  private readonly ends: number[] = [];
  private readonly kinds: LineKind[] = [];
  private size = 0;
  private buffered: string[] = [];
  private bufferedChars = 0;
  private closed = false;

  private constructor(
    readonly path: string,
    private readonly handle: fs.promises.FileHandle,
  ) {}

  static async create(path: string): Promise<SpoolWriter> {
    return new SpoolWriter(path, await fs.promises.open(path, 'wx', 0o600));
  }

  /** Lines written so far. */
  get length(): number {
    return this.ends.length;
  }

  /** Adds one line. `json` must not contain a line break (`JSON.stringify` never gives one). */
  async push(json: string, kind: LineKind): Promise<void> {
    this.size += Buffer.byteLength(json) + 1;
    this.ends.push(this.size);
    this.kinds.push(kind);
    this.buffered.push(json, '\n');
    this.bufferedChars += json.length + 1;
    if (this.bufferedChars >= FLUSH_CHARS) await this.flush();
  }

  /** Writes the rest, closes the file and returns its index. */
  async finish(): Promise<LineFile> {
    await this.flush();
    await this.close();
    return {
      path: this.path,
      ends: Float64Array.from(this.ends),
      kinds: this.kinds,
    };
  }

  /** Closes the file without writing the rest. Does nothing after `finish`. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.handle.close();
  }

  private async flush(): Promise<void> {
    if (this.buffered.length === 0) return;
    const text = this.buffered.join('');
    this.buffered = [];
    this.bufferedChars = 0;
    await this.handle.appendFile(text, 'utf8');
  }
}
