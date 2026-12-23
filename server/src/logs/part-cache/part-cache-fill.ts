import * as fs from 'fs';

/**
 * A cache file that grows while its part is sent. A failed write, or a part over the size limit,
 * only ends the file: the answer goes on. The file gets its final name in `commit`, so an answer
 * that was not finished never leaves a cache file.
 */
export class PartCacheFill {
  private bytes = 0;
  private open = true;

  constructor(
    private readonly file: fs.promises.FileHandle,
    private readonly tempPath: string,
    private readonly maxBytes: number,
    private readonly onError: (err: unknown) => void,
    private readonly publish: (bytes: number) => void,
  ) {}

  async write(chunk: Buffer): Promise<void> {
    if (!this.open) return;
    if (this.bytes + chunk.length > this.maxBytes) {
      await this.abort();
      return;
    }
    try {
      await this.file.appendFile(chunk);
      this.bytes += chunk.length;
    } catch (err) {
      this.onError(err);
      await this.abort();
    }
  }

  /** The part is complete. Returns at once; the rest happens in the background. */
  commit(): void {
    if (!this.open) return;
    this.open = false;
    this.file.close().then(
      () => this.publish(this.bytes),
      (err: unknown) => {
        this.onError(err);
        void this.removeTemp();
      },
    );
  }

  /** Removes the file. Never throws. */
  async abort(): Promise<void> {
    if (!this.open) return;
    this.open = false;
    await this.file.close().catch(() => undefined);
    await this.removeTemp();
  }

  /** A file that cannot be removed is left to the sweep. */
  private async removeTemp(): Promise<void> {
    await fs.promises.unlink(this.tempPath).catch(() => undefined);
  }
}
