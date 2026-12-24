import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { readPositiveIntEnv } from '../../common/env-int';
import { FileLineSource, type LineFile } from './line-source';
import { SpoolWriter } from './spool-writer';

const SWEEP_INTERVAL_NAME = 'ingest-tmp-sweep';
const SWEEP_INTERVAL_MS = 3_600_000;
const DEFAULT_LEASE_TIMEOUT_MS = 180_000;
/** Names this service gives its files; the sweep removes nothing else. */
const TEMP_NAME_RE = /^spool-[0-9a-f-]{36}\.jsonl$/;

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/**
 * The temporary files of one job. `dispose` closes everything opened through the scope and
 * removes its files; call it in a `finally`, or use {@link IngestTempFiles.withScope}.
 */
export class TempScope {
  private readonly writers: SpoolWriter[] = [];
  private readonly sources: FileLineSource[] = [];

  constructor(private readonly files: IngestTempFiles) {}

  async newSpool(): Promise<SpoolWriter> {
    const writer = await this.files.createSpool();
    this.writers.push(writer);
    return writer;
  }

  open<T extends object = object>(file: LineFile): FileLineSource<T> {
    const source = new FileLineSource<T>(file);
    this.sources.push(source);
    return source;
  }

  /** Never throws: a file that cannot be removed is left to the sweep. */
  async dispose(): Promise<void> {
    for (const source of this.sources.splice(0)) source.close();
    for (const writer of this.writers.splice(0)) {
      await writer.close().catch(() => undefined);
      await this.files.remove(writer.path);
    }
  }
}

/**
 * Temporary line files of ingests and background jobs, in `<UPLOAD_QUEUE_DIR>/ingest-tmp/`: on
 * the data disk next to the staged uploads, because `/tmp` can be a small memory-backed volume.
 *
 * A file lives as long as its {@link TempScope}. Files of a killed process are removed by a sweep
 * at start and every hour, once they have not been touched for two lease timeouts of the upload
 * queue. Files in use are touched here while their process lives, so a long job of another worker
 * never loses its files to the sweep.
 */
@Injectable()
export class IngestTempFiles
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(IngestTempFiles.name);
  private readonly dir = path.resolve(
    process.env.UPLOAD_QUEUE_DIR || 'upload-queue',
    'ingest-tmp',
  );
  private readonly staleMs =
    2 *
    readPositiveIntEnv(
      'UPLOAD_QUEUE_LEASE_TIMEOUT_MS',
      DEFAULT_LEASE_TIMEOUT_MS,
    );
  private readonly inUse = new Set<string>();
  private touchTimer: NodeJS.Timeout | null = null;

  constructor(private readonly schedulerRegistry: SchedulerRegistry) {}

  onApplicationBootstrap(): void {
    void this.sweep();
    this.schedulerRegistry.addInterval(
      SWEEP_INTERVAL_NAME,
      setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS),
    );
  }

  onModuleDestroy(): void {
    if (this.schedulerRegistry.doesExist('interval', SWEEP_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(SWEEP_INTERVAL_NAME);
    }
  }

  /** A new scope; the caller must `dispose` it. */
  scope(): TempScope {
    return new TempScope(this);
  }

  /** Runs `fn` with a scope and removes its files after success and failure. */
  async withScope<T>(fn: (scope: TempScope) => Promise<T>): Promise<T> {
    const scope = this.scope();
    try {
      return await fn(scope);
    } finally {
      await scope.dispose();
    }
  }

  /** Use {@link TempScope.newSpool}: it also removes the file. */
  async createSpool(): Promise<SpoolWriter> {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, `spool-${randomUUID()}.jsonl`);
    this.inUse.add(file);
    try {
      const writer = await SpoolWriter.create(file);
      this.startTouching();
      return writer;
    } catch (err) {
      this.release(file);
      throw err;
    }
  }

  async remove(file: string): Promise<void> {
    this.release(file);
    try {
      await fs.promises.unlink(file);
    } catch (err) {
      if (isMissing(err)) return;
      this.logger.warn(
        `Temporary file ${path.basename(file)} was not removed, the sweep will: ${errMessage(err)}`,
      );
    }
  }

  /** Removes files left by killed processes. Never throws; safe to run in every worker. */
  async sweep(): Promise<void> {
    let removed = 0;
    try {
      const entries = await fs.promises.readdir(this.dir, {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (!entry.isFile() || !TEMP_NAME_RE.test(entry.name)) continue;
        const file = path.join(this.dir, entry.name);
        if (this.inUse.has(file)) continue;
        try {
          const { mtimeMs } = await fs.promises.stat(file);
          if (Date.now() - mtimeMs <= this.staleMs) continue;
          await fs.promises.unlink(file);
          removed += 1;
        } catch (err) {
          if (!isMissing(err)) {
            this.logger.warn(
              `Leftover temporary file ${entry.name} was not removed: ${errMessage(err)}`,
            );
          }
        }
      }
    } catch (err) {
      if (!isMissing(err)) {
        this.logger.warn(
          `Sweep of the temporary ingest files failed: ${errMessage(err)}`,
        );
      }
    }
    if (removed > 0) {
      this.logger.log(`Removed ${removed} leftover temporary ingest file(s)`);
    }
  }

  private release(file: string): void {
    this.inUse.delete(file);
    if (this.inUse.size === 0 && this.touchTimer !== null) {
      clearInterval(this.touchTimer);
      this.touchTimer = null;
    }
  }

  /** Keeps the modification time of the files in use fresh, also while they are only read. */
  private startTouching(): void {
    if (this.touchTimer !== null) return;
    this.touchTimer = setInterval(
      () => {
        const now = new Date();
        for (const file of this.inUse) {
          fs.promises.utimes(file, now, now).catch(() => undefined);
        }
      },
      Math.max(1, Math.floor(this.staleMs / 4)),
    );
    this.touchTimer.unref();
  }
}
