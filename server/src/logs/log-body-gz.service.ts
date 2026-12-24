import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { readPositiveIntEnv } from '../common/env-int';
import { RebuildGovernor } from '../common/load-governor/rebuild-governor';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { type BlockKey, LogBodyWriter } from './body-blocks/log-body-writer';

const TICK_INTERVAL_NAME = 'log-body-gz-tick';

/** Tick interval when `LOG_BODY_GZ_INTERVAL_MS` is unset or invalid. */
export const DEFAULT_LOG_BODY_GZ_INTERVAL_MS = 15_000;

/** Outcome of compressing one block. */
type BuildOutcome = 'none' | 'built' | 'failed';

/**
 * Compresses stored log bodies ahead of their readers. Each block of a body keeps its own gzip
 * part (`log_blocks.gz`), and the read routes join the parts into one gzip stream. A written block
 * has no part, so it is pending here again; the unchanged blocks of the body keep theirs. Blocks of
 * every log type are compressed. A body that is still in `logs.body` gets its parts after it has
 * moved to blocks.
 *
 * Triggers, one drain (the `ToolUsageRebuildService` pattern):
 * - the first tick on module init, then a `SchedulerRegistry` interval every
 *   `LOG_BODY_GZ_INTERVAL_MS` (default 15 000);
 * - {@link notify}, the post-commit nudge from ingest and zip import. A nudge that arrives
 *   while a pass is running schedules one more pass right after it.
 *
 * Each unit of work, after `RebuildGovernor.admit()`, is one transaction that locks ONE block
 * (`FOR UPDATE SKIP LOCKED`, safe across a cluster; an ingest that rewrites this block waits for
 * it), compresses its text and stores the part. So one block is in memory at a time.
 *
 * A block that fails is logged and skipped for the rest of the pass, so it cannot spin the drain;
 * it is retried on the next pass.
 */
@Injectable()
export class LogBodyGzService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LogBodyGzService.name);
  private inFlight: Promise<void> | null = null;
  private rerunRequested = false;
  private stopped = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly governor: RebuildGovernor,
    private readonly bodyWriter: LogBodyWriter,
  ) {}

  onModuleInit(): void {
    this.start();
    const interval = setInterval(
      () => {
        if (this.inFlight !== null) return;
        this.start();
      },
      readPositiveIntEnv(
        'LOG_BODY_GZ_INTERVAL_MS',
        DEFAULT_LOG_BODY_GZ_INTERVAL_MS,
      ),
    );
    this.schedulerRegistry.addInterval(TICK_INTERVAL_NAME, interval);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.schedulerRegistry.doesExist('interval', TICK_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(TICK_INTERVAL_NAME);
    }
    if (this.inFlight !== null) {
      await this.inFlight.catch(() => undefined);
    }
  }

  /**
   * Post-commit nudge: drains now, or right after the running pass. Never throws and never
   * blocks the caller.
   */
  notify(): void {
    if (this.stopped) return;
    if (this.inFlight !== null) {
      this.rerunRequested = true;
      return;
    }
    this.start();
  }

  private start(): void {
    if (this.stopped) return;
    const run = this.runPasses()
      .catch((err: unknown) =>
        this.logFailure('Log body gzip drain failed', err),
      )
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
  }

  private async runPasses(): Promise<void> {
    do {
      this.rerunRequested = false;
      const built = await this.drain();
      if (built > 0) {
        this.logger.log(`Compressed ${built} block(s) of log bodies`);
      }
    } while (this.rerunRequested && !this.stopped);
  }

  /** Compresses every pending block, one per transaction. Returns the number compressed. */
  async drain(): Promise<number> {
    const failed: BlockKey[] = [];
    let built = 0;
    while (!this.stopped) {
      await this.governor.admit();
      if (this.stopped) break;
      const outcome = await this.buildOne(failed);
      if (outcome === 'none') break;
      if (outcome === 'built') built++;
    }
    this.governor.reportIdle();
    return built;
  }

  /** Claims and compresses one block. Blocks in `failed` are skipped; a failed one joins them. */
  private async buildOne(failed: BlockKey[]): Promise<BuildOutcome> {
    const claim: { key: BlockKey | null } = { key: null };
    try {
      return await this.db.transaction(async (tx) => {
        claim.key = await this.bodyWriter.claimUncompressed(tx, failed);
        if (claim.key === null) return 'none';
        await this.bodyWriter.compress(tx, claim.key);
        return 'built';
      });
    } catch (err: unknown) {
      if (claim.key === null) throw err;
      failed.push(claim.key);
      const { logId, blockNo } = claim.key;
      this.logFailure(
        `Compressing block ${blockNo} of log ${logId} failed`,
        err,
      );
      return 'failed';
    }
  }

  private logFailure(message: string, err: unknown): void {
    this.logger.error(
      `${message}: ${err instanceof Error ? err.message : String(err)}`,
      err instanceof Error ? err.stack : undefined,
    );
  }
}
