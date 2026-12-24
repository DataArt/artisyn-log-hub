import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { M2mLogService } from '../m2m/m2m-log.service';
import { PatRetentionService } from '../pat/pat-retention.service';
import { sessionRetentionDays } from './session-retention-days';
import { SessionsService } from './sessions.service';

const TICK_INTERVAL_NAME = 'session-retention-tick';

/**
 * Timer-driven scheduler that hard-purges root sessions (and their
 * descendants) whose earliest log row predates the configured retention
 * window, and deletes expired records of the M2M log, dead personal access tokens and old
 * counts of their use. Mirrors `UploadQueueSchedulerService`'s `SchedulerRegistry` +
 * `isTickRunning` + `inFlightTick` mechanics exactly
 * so behavior/tests stay consistent across schedulers in
 * this codebase. No `OnApplicationBootstrap` recovery step is needed — unlike
 * the upload queue there is no "in-progress" retention state to reclaim on
 * restart.
 */
@Injectable()
export class SessionRetentionService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SessionRetentionService.name);
  private isTickRunning = false;
  // Tracks whichever `tick()` call is currently in flight (if any), so
  // `onModuleDestroy()` can await it before shutdown proceeds to
  // `DatabaseModule.onApplicationShutdown()`'s `pool.end()` — otherwise a tick
  // already started by the interval just before teardown could still be
  // mid-await when the pool closes. `deleteInterval()` alone only stops
  // *future* firings.
  private inFlightTick: Promise<void> | null = null;

  constructor(
    private readonly sessionsService: SessionsService,
    private readonly m2mLog: M2mLogService,
    private readonly patRetention: PatRetentionService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  /**
   * `SESSION_RETENTION_CHECK_INTERVAL_MS` is read once here to size the
   * `setInterval(...)` call — re-reading it inside `tick()` cannot change an
   * already-created interval's period.
   *
   * Runs in `onApplicationBootstrap` rather than `onModuleInit` so the first
   * tick cannot fire before the whole context is up.
   */
  onApplicationBootstrap(): void {
    const intervalMs =
      Number(process.env.SESSION_RETENTION_CHECK_INTERVAL_MS) || 1800000;
    const interval = setInterval(() => {
      this.inFlightTick = this.tick().finally(() => {
        this.inFlightTick = null;
      });
    }, intervalMs);
    this.schedulerRegistry.addInterval(TICK_INTERVAL_NAME, interval);
  }

  /**
   * Order matters here: stop any *future* tick from starting first
   * (`deleteInterval`), then await whichever tick is *currently* in flight,
   * so it's guaranteed to finish (or fail) before NestJS moves on to
   * `OnApplicationShutdown` hooks (`DatabaseModule`'s `pool.end()`).
   */
  async onModuleDestroy(): Promise<void> {
    if (this.schedulerRegistry.doesExist('interval', TICK_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(TICK_INTERVAL_NAME);
    }
    if (this.inFlightTick) {
      await this.inFlightTick;
    }
  }

  getRetentionDays(): number {
    return sessionRetentionDays();
  }

  private getBatchSize(): number {
    return Number(process.env.SESSION_RETENTION_PURGE_BATCH_SIZE) || 200;
  }

  /**
   * `SESSION_RETENTION_DAYS`/`SESSION_RETENTION_PURGE_BATCH_SIZE` are read
   * fresh on every firing, so test overrides of the retention
   * window take effect without a process restart. Each step has its own error handling, so one
   * that fails does not stop the others.
   */
  async tick(): Promise<void> {
    if (this.isTickRunning) return;
    this.isTickRunning = true;
    try {
      await this.purgeSessions();
      await this.purgeM2mLog();
      await this.purgePats();
    } finally {
      this.isTickRunning = false;
    }
  }

  private purgeSessions(): Promise<void> {
    return this.runStep('Session retention tick', async () => {
      const retentionDays = this.getRetentionDays();
      const batchSize = this.getBatchSize();
      const purgedCount = await this.sessionsService.hardPurgeExpiredSessions(
        retentionDays,
        batchSize,
      );
      if (purgedCount > 0) {
        this.logger.log(
          `Session retention: purged ${purgedCount} root session(s) older than ${retentionDays}d`,
        );
      }
    });
  }

  private purgeM2mLog(): Promise<void> {
    return this.runStep('M2M log retention', async () => {
      const deleted = await this.m2mLog.deleteExpired();
      if (deleted > 0) {
        this.logger.log(`M2M log retention: deleted ${deleted} old record(s)`);
      }
    });
  }

  private async purgePats(): Promise<void> {
    const days = this.getRetentionDays();
    await this.runStep('PAT expiry check', () =>
      this.patRetention.markExpired(),
    );
    await this.runStep('PAT retention', async () => {
      const deleted = await this.patRetention.deleteDeadTokens(days);
      if (deleted > 0) {
        this.logger.log(
          `PAT retention: deleted ${deleted} token(s) revoked or expired more than ${days}d ago`,
        );
      }
    });
    await this.runStep('PAT usage retention', async () => {
      const deleted = await this.patRetention.deleteOldUsage(days);
      if (deleted > 0) {
        this.logger.log(
          `PAT usage retention: deleted ${deleted} hourly count(s) older than ${days}d`,
        );
      }
    });
  }

  /** Runs one step of the tick; a failure is logged, so that the next steps still run. */
  private async runStep(
    name: string,
    step: () => Promise<void>,
  ): Promise<void> {
    try {
      await step();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `${name} failed: ${message}`,
        err instanceof Error ? err.stack : undefined,
      );
    }
  }
}
