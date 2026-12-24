import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import type { Pool, PoolClient } from 'pg';
import { readPositiveIntEnv } from '../common/env-int';
import { RebuildGovernor } from '../common/load-governor/rebuild-governor';
import { DRIZZLE, PG_POOL } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { canonicalJson } from './body-blocks/canonical-json';
import { LogBlocksMigrationStatus } from './body-blocks/log-blocks-migration-status';
import { LogBodyReader } from './body-blocks/log-body-reader';
import { LogBodyWriter } from './body-blocks/log-body-writer';
import { lockSessionTreeForIngest } from './session-tree.sql';
import { classifyUploadError } from './upload-error';

const TICK_INTERVAL_NAME = 'log-blocks-migration-tick';

/** Tick interval when `LOG_BLOCKS_MIGRATION_INTERVAL_MS` is unset or invalid. */
export const DEFAULT_LOG_BLOCKS_MIGRATION_INTERVAL_MS = 300_000;

/** `VACUUM` runs after this many moved bodies or this many bytes of their text. */
const VACUUM_AFTER_BODIES = 200;
const VACUUM_AFTER_BYTES = 256 * 1024 * 1024;

/** A body that is still in `logs.body`. */
interface OldBody {
  logId: number;
  /** `sessions.session_id`. */
  sessionId: string;
}

/** The connection that holds the cluster-wide lock of the job; `VACUUM` runs on it too. */
interface JobLock {
  client: PoolClient;
  pid: number;
  /** The connection broke, so another worker can have the lock now. */
  lost: boolean;
  onError: (err: Error) => void;
}

/** Thrown inside the transaction of a body to roll it back when the server stops. */
class MigrationStopped extends Error {}

/**
 * Moves the log bodies of earlier versions from `logs.body` to `log_blocks`, newest first.
 *
 * The first pass starts on module init, then one every `LOG_BLOCKS_MIGRATION_INTERVAL_MS`
 * (default 300 000). A pass goes on until no old body is left. An advisory lock on a connection of
 * its own keeps the job to one worker of the cluster; when that worker dies, the lock goes with its
 * connection. The queue is the rows with `body_block_count IS NULL`, so a restart continues where
 * the job stopped, and there is nothing to do once all bodies have moved.
 *
 * Each body, after `RebuildGovernor.admit()`, is one transaction: the tree's ingest lock, the
 * `logs` row, a copy of the body in a temporary file, the blocks. It clears the old columns and
 * keeps `body_rev` and `body_sha256`, so the body is not a new version for ETags, the skip of
 * unchanged uploads and the secret scan. An old body that is not a JSON array has no lines: it
 * stays where it is with a block count of 0.
 *
 * `VACUUM` of `logs` runs between batches, so the space of moved bodies is used again while the
 * job runs. A body that fails is skipped for the rest of the pass and tried again in the next one.
 */
@Injectable()
export class LogBlocksMigrationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(LogBlocksMigrationService.name);
  private inFlight: Promise<void> | null = null;
  private vacuumPid: number | null = null;
  private stopped = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly governor: RebuildGovernor,
    private readonly bodyReader: LogBodyReader,
    private readonly bodyWriter: LogBodyWriter,
    private readonly status: LogBlocksMigrationStatus,
  ) {}

  onModuleInit(): void {
    this.start();
    const interval = setInterval(
      () => {
        if (this.inFlight !== null) return;
        this.start();
      },
      readPositiveIntEnv(
        'LOG_BLOCKS_MIGRATION_INTERVAL_MS',
        DEFAULT_LOG_BLOCKS_MIGRATION_INTERVAL_MS,
      ),
    );
    this.schedulerRegistry.addInterval(TICK_INTERVAL_NAME, interval);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.schedulerRegistry.doesExist('interval', TICK_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(TICK_INTERVAL_NAME);
    }
    if (this.vacuumPid !== null) {
      // It can take minutes, and nothing is lost by ending it.
      await this.pool
        .query('SELECT pg_cancel_backend($1)', [this.vacuumPid])
        .catch(() => undefined);
    }
    if (this.inFlight !== null) {
      await this.inFlight.catch(() => undefined);
    }
  }

  private start(): void {
    if (this.stopped) return;
    const run = this.runPass()
      .catch((err: unknown) =>
        this.logFailure('Move of log bodies to blocks failed', err),
      )
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
  }

  /** One pass, unless all is done or another worker runs the job. */
  async runPass(): Promise<void> {
    if ((await this.nextBody([])) === null) {
      const { failed, finishedAt } = await this.status.load();
      if (failed === 0 && finishedAt !== null) return;
    }
    const lock = await this.tryLock();
    if (lock === null) return;
    try {
      await this.moveAll(lock);
    } finally {
      await this.unlock(lock);
    }
  }

  private async moveAll(lock: JobLock): Promise<void> {
    const state = await this.status.load();
    const failedIds: number[] = [];
    let moved = 0;
    let batchBodies = 0;
    let batchBytes = 0;
    const canGoOn = () => !this.stopped && !lock.lost;

    while (canGoOn()) {
      await this.governor.admit();
      if (!canGoOn()) break;
      const body = await this.nextBody(failedIds);
      if (body === null) break;
      try {
        const bytes = await this.moveOne(body);
        if (bytes !== null) {
          moved += 1;
          batchBodies += 1;
          batchBytes += bytes;
        }
      } catch (err: unknown) {
        if (err instanceof MigrationStopped) break;
        failedIds.push(body.logId);
        this.logFailure(`Moving the body of log ${body.logId} failed`, err);
        // The count of the previous pass stays until this one has met more failures or ends.
        state.failed = Math.max(state.failed, failedIds.length);
        state.lastError = `log ${body.logId}: ${classifyUploadError(err).summary}`;
        state.finishedAt = null;
        await this.status.save(state);
      }
      if (
        batchBodies >= VACUUM_AFTER_BODIES ||
        batchBytes >= VACUUM_AFTER_BYTES
      ) {
        await this.vacuum(lock);
        batchBodies = 0;
        batchBytes = 0;
      }
    }
    this.governor.reportIdle();
    if (moved > 0) {
      this.logger.log(`Moved ${moved} log body(ies) to blocks`);
    }
    if (!canGoOn()) return;

    const remaining = await this.status.remaining();
    await this.status.save({
      failed: failedIds.length,
      lastError: failedIds.length > 0 ? state.lastError : null,
      finishedAt: remaining === 0 ? new Date().toISOString() : null,
    });
    if (batchBodies > 0) await this.vacuum(lock);
  }

  /** The newest old body that is not in `skip`. */
  private async nextBody(skip: readonly number[]): Promise<OldBody | null> {
    const { rows } = await this.db.execute(sql`
      SELECT l.id AS "logId", s.session_id AS "sessionId"
      FROM logs l JOIN sessions s ON s.id = l.session_id
      WHERE l.body_block_count IS NULL
        AND l.id <> ALL(${`{${skip.join(',')}}`}::int[])
      ORDER BY l.body_rev DESC NULLS LAST, l.id
      LIMIT 1
    `);
    return (rows as unknown as OldBody[])[0] ?? null;
  }

  /**
   * Moves one body and returns the size of its text, or `null` when an upload or a deletion was
   * faster.
   */
  private async moveOne({ logId, sessionId }: OldBody): Promise<number | null> {
    const checkStopped = () => {
      if (this.stopped) throw new MigrationStopped();
    };
    return this.db.transaction(async (tx) => {
      // Before the row lock, in the order of the ingest.
      await lockSessionTreeForIngest(tx, sessionId, undefined);
      const { rows } = await tx.execute(sql`
        SELECT 1 FROM logs WHERE id = ${logId} AND body_block_count IS NULL FOR UPDATE
      `);
      if (rows.length === 0) return null;

      const spooled = await this.bodyReader.spool(tx, logId, {
        serialize: (line) => {
          checkStopped();
          return canonicalJson(line);
        },
      });
      try {
        if (spooled.length === 0) {
          const [old] = (
            await tx.execute(sql`
              SELECT jsonb_typeof(l.body) = 'array' AS "isArray" FROM logs l WHERE l.id = ${logId}
            `)
          ).rows as { isArray: boolean | null }[];
          if (old?.isArray !== true) {
            await tx.execute(sql`
              UPDATE logs SET body_block_count = 0, body_gz = NULL, body_gz_rev = NULL
              WHERE id = ${logId}
            `);
            return 0;
          }
        }
        await this.bodyWriter.write(tx, logId, spooled.file, {
          keepRevision: true,
          onBlock: checkStopped,
        });
        return spooled.file.ends.at(-1) ?? 0;
      } finally {
        await spooled.dispose();
      }
    });
  }

  /** Never throws: without it the job only needs more disk space. */
  private async vacuum(lock: JobLock): Promise<void> {
    if (this.stopped || lock.lost) return;
    this.vacuumPid = lock.pid;
    try {
      await lock.client.query('VACUUM logs');
    } catch (err: unknown) {
      if (!this.stopped) {
        this.logger.warn(
          `VACUUM of logs failed, the move of log bodies goes on: ${errMessage(err)}`,
        );
      }
    } finally {
      this.vacuumPid = null;
    }
  }

  /** Takes the lock of the job, or returns `null` when another worker has it. */
  private async tryLock(): Promise<JobLock | null> {
    const client = await this.pool.connect();
    const lock: JobLock = {
      client,
      pid: 0,
      lost: false,
      onError: (err) => {
        lock.lost = true;
        this.logger.warn(
          `The move of log bodies lost its lock, the next pass goes on: ${errMessage(err)}`,
        );
      },
    };
    // The connection is idle most of the time: without a listener its loss would end the process.
    client.on('error', lock.onError);
    let locked = false;
    try {
      // Advisory locks are per database, so the key names the schema.
      const { rows } = await client.query<{ locked: boolean; pid: number }>(
        `SELECT pg_try_advisory_lock(
           hashtextextended('log-blocks-migration:' || current_schema(), 0)) AS locked,
           pg_backend_pid() AS pid`,
      );
      locked = rows[0].locked;
      lock.pid = rows[0].pid;
      return locked ? lock : null;
    } finally {
      if (!locked) this.release(lock);
    }
  }

  private async unlock(lock: JobLock): Promise<void> {
    if (!lock.lost) {
      try {
        await lock.client.query(
          `SELECT pg_advisory_unlock(
             hashtextextended('log-blocks-migration:' || current_schema(), 0))`,
        );
      } catch {
        lock.lost = true;
      }
    }
    this.release(lock);
  }

  /** Gives the connection back; a broken one is closed, which also frees the lock. */
  private release({ client, lost, onError }: JobLock): void {
    client.release(lost);
    if (!lost) client.removeListener('error', onError);
  }

  private logFailure(message: string, err: unknown): void {
    // The text of a failed query can hold lines of the transcript.
    const { summary, logDetail } = classifyUploadError(err);
    this.logger.error(`${message}: ${[summary, logDetail].join(' ').trim()}`);
  }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
