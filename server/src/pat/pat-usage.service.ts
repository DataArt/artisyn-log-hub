import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  OnModuleDestroy,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { patUsageHourly, personalAccessTokens } from '../database/schema';

const FLUSH_INTERVAL_NAME = 'pat-usage-flush';
/** Half of the promised minute, so that a slow write still keeps the promise. */
const FLUSH_INTERVAL_MS = 30_000;

/**
 * `PAT_USAGE_FLUSH_INTERVAL_MS` when it is a positive integer, else 30 s. Production leaves it unset;
 * the scenario stand shortens it (tests/scenarios/modes.ts).
 */
function flushIntervalMs(): number {
  const raw = Number(process.env.PAT_USAGE_FLUSH_INTERVAL_MS);
  return Number.isInteger(raw) && raw > 0 ? raw : FLUSH_INTERVAL_MS;
}

const HOUR_MS = 3_600_000;

/** The requests of one token in one hour that are not in the DB yet. */
interface PendingUsage {
  hour: number;
  tokenId: number;
  userId: number;
  requests: number;
  refused: number;
  lastUsedAt: number;
}

/**
 * Counts the requests made with personal access tokens: in memory first, then added to
 * `pat_usage_hourly` and `personal_access_tokens.last_used_at` every 30 seconds and at shutdown.
 * A crash loses at most the last interval.
 */
@Injectable()
export class PatUsageService
  implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown
{
  private readonly logger = new Logger(PatUsageService.name);
  private pending = new Map<string, PendingUsage>();
  private flushing: Promise<void> = Promise.resolve();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  /** Counts one finished request; `refused` = answered 401, 403 or 429 because of the PAT rules. */
  record(tokenId: number, userId: number, refused: boolean): void {
    const now = Date.now();
    this.add({
      hour: now - (now % HOUR_MS),
      tokenId,
      userId,
      requests: 1,
      refused: refused ? 1 : 0,
      lastUsedAt: now,
    });
  }

  onApplicationBootstrap(): void {
    const interval = setInterval(() => void this.flush(), flushIntervalMs());
    this.schedulerRegistry.addInterval(FLUSH_INTERVAL_NAME, interval);
  }

  /** The HTTP server may wait long for open connections, so the counts so far are written first. */
  async onModuleDestroy(): Promise<void> {
    if (this.schedulerRegistry.doesExist('interval', FLUSH_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(FLUSH_INTERVAL_NAME);
    }
    await this.flush();
  }

  /** The last requests have ended by now, and the connection pool is closed only after this hook. */
  async onApplicationShutdown(): Promise<void> {
    await this.flush();
  }

  private add(usage: PendingUsage): void {
    const key = `${usage.hour} ${usage.tokenId}`;
    const known = this.pending.get(key);
    if (known === undefined) {
      this.pending.set(key, usage);
      return;
    }
    known.requests += usage.requests;
    known.refused += usage.refused;
    known.lastUsedAt = Math.max(known.lastUsedAt, usage.lastUsedAt);
  }

  /** Never rejects. A flush that is already running is finished first. */
  private flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.writePending());
    return this.flushing;
  }

  private async writePending(): Promise<void> {
    if (this.pending.size === 0) return;
    const batch = this.pending;
    this.pending = new Map();
    try {
      await this.write([...batch.values()]);
    } catch (err) {
      // Kept for the next flush.
      for (const usage of batch.values()) this.add(usage);
      this.logger.error(
        `Usage of personal access tokens could not be written: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async write(batch: PendingUsage[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Locked in id order, so that workers flushing the same tokens wait instead of deadlocking.
      // A token deleted since its request is not found: its usage is dropped with it.
      const locked = await tx
        .select({ id: personalAccessTokens.id })
        .from(personalAccessTokens)
        .where(
          inArray(personalAccessTokens.id, [
            ...new Set(batch.map((usage) => usage.tokenId)),
          ]),
        )
        .orderBy(personalAccessTokens.id)
        .for('no key update');
      const existing = new Set(locked.map(({ id }) => id));
      const rows = batch.filter((usage) => existing.has(usage.tokenId));
      if (rows.length === 0) return;

      await tx
        .insert(patUsageHourly)
        .values(
          rows.map((usage) => ({
            hour: new Date(usage.hour),
            tokenId: usage.tokenId,
            userId: usage.userId,
            requestCount: usage.requests,
            refusedCount: usage.refused,
          })),
        )
        .onConflictDoUpdate({
          target: [patUsageHourly.hour, patUsageHourly.tokenId],
          set: {
            requestCount: sql`${patUsageHourly.requestCount} + excluded.request_count`,
            refusedCount: sql`${patUsageHourly.refusedCount} + excluded.refused_count`,
          },
        });

      const lastUsed = new Map<number, number>();
      for (const { tokenId, lastUsedAt } of rows) {
        lastUsed.set(tokenId, Math.max(lastUsed.get(tokenId) ?? 0, lastUsedAt));
      }
      const values = sql.join(
        [...lastUsed].map(
          ([id, at]) =>
            sql`(${id}::int, ${new Date(at).toISOString()}::timestamptz)`,
        ),
        sql`, `,
      );
      await tx
        .update(personalAccessTokens)
        .set({
          lastUsedAt: sql`GREATEST(${personalAccessTokens.lastUsedAt}, used.at)`,
        })
        .from(sql`(VALUES ${values}) AS used(id, at)`)
        .where(eq(personalAccessTokens.id, sql`used.id`));
    });
  }
}
