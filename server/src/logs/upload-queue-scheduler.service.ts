import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { eq, sql } from 'drizzle-orm';
import { RebuildGovernor } from '../common/load-governor/rebuild-governor';
import { NO_LOG_MARKER } from '../common/sql-logger';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { uploadQueue, uploadQueueMeasurements } from '../database/schema/index';
import { IngestTempFiles } from './body-blocks/ingest-temp-files.service';
import { uploadLineLimit } from './body-blocks/line-reader';
import { digestStagedBody, spoolUpload } from './ingest-body';
import type { IngestProgress } from './ingest-progress';
import {
  LogsService,
  type CheckUnchangedResult,
  type IngestUploadParams,
  type UpsertResult,
} from './logs.service';
import { SessionTombstoneService } from '../sessions/session-tombstone.service';
import type { DroppedNdjsonLine } from './ndjson-parser';
import { UploadLease } from './upload-lease';
import {
  getMeasurementPruneIntervalMs,
  getMeasurementRetentionMs,
  type UploadQueueMeasurementOutcome,
} from './upload-queue-stats.constants';
import {
  COALESCED_LOG_TYPES,
  CONTENT_HASH_MISMATCH,
  UPLOAD_FULL_REASON,
  type SupersedingRow,
  uploadMaxAttempts,
  UploadQueueService,
} from './upload-queue.service';
import { FOREIGN_SESSION_WARNING } from './upload-warnings';
import { classifyUploadError, finalErrorMessage } from './upload-error';
import { StagedBodyEmptyError, type StagedBodyRow } from './staged-body';
import {
  deleteFailedOtelChunkRecord,
  notTombstonedSql,
  OTEL_FAILED_CHUNK_DETAIL_MAX,
  OTEL_FAILED_CHUNK_ORPHAN_AGE_MS,
  OTEL_FAILED_CHUNK_SWEEP_INTERVAL_MS,
  OTEL_LOG_TYPE,
  recordFailedOtelChunk,
  sweepOrphanFailedOtelChunks,
} from './otel-failed-chunks';

const TICK_INTERVAL_NAME = 'upload-queue-tick';

/** Raw shape of a `RETURNING *` row from `upload_queue` — snake_case column
 * names, since this bypasses Drizzle's schema-aware camelCase mapping. */
interface UploadQueueRawRow extends Record<string, unknown> {
  id: number;
  file_name: string;
  size_bytes: string | number;
  received_at: Date;
  session_id: string;
  log_type: string;
  user_id: number;
  parent_session_id: string | null;
  workflow_run_id: string | null;
  agent_description: string | null;
  workflow_phase: string | null;
  status: string;
  error_message: string | null;
  updated_at: Date;
  upload_id: string | null;
  chunks_received: number | null;
  total_chunks: number | null;
  attempts: number;
  /** DD-24: the sha256 hex the hook declared for the body; NULL from older hooks. */
  content_sha256: string | null;
  failure_delivered: boolean;
  /**
   * Append row (`POST /api/v2/logs/append`): the stored line count the delta continues from.
   * NULL for a full upload.
   */
  start_line: number | null;
}

/** What the staged-file reader and deleter need of a claimed row. */
function stagedBodyRowOf(row: UploadQueueRawRow): StagedBodyRow {
  return {
    userId: row.user_id,
    fileName: row.file_name,
    uploadId: row.upload_id,
    totalChunks: row.total_chunks === null ? null : Number(row.total_chunks),
  };
}

/** What the cleanups of a file's other queue rows need of a claimed row. */
function supersedingRowOf(row: UploadQueueRawRow): SupersedingRow {
  return {
    id: row.id,
    userId: row.user_id,
    sessionId: row.session_id,
    logType: row.log_type,
    receivedAt: new Date(row.received_at),
    startLine: row.start_line,
  };
}

/** A retried row waits `attempts × this` before it can be claimed again. */
const RETRY_BACKOFF_SECONDS = 2;

/**
 * Drives the async `POST /api/v2/logs` pipeline: each tick claims and
 * processes rows one at a time, in a loop bounded by
 * `UPLOAD_QUEUE_TICK_BUDGET_MS` (default 500ms) of wall-clock time — at
 * least one row always gets processed per tick even with the budget
 * exhausted or set to 0, so a burst of many small rows (e.g. `claude-otel`
 * chunks) drains in the same tick instead of backing up at one row/tick.
 * Also: atomic cross-worker claim, in-memory same-process
 * overlap guard, a lease that is renewed while the row makes progress
 * (`UploadLease`), and lease-timeout-based `processing ->
 * pending` crash recovery.
 */
@Injectable()
export class UploadQueueSchedulerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(UploadQueueSchedulerService.name);
  private isTickRunning = false;
  // Tracks whichever `tick()` call is currently in flight (if any), so
  // `onModuleDestroy()` can await it before shutdown proceeds to
  // `DatabaseModule.onApplicationShutdown()`'s `pool.end()` — otherwise a
  // tick already started by the interval just before teardown could still be
  // mid-await (e.g. between `reclaimExpiredLeases()` and
  // `claimNextPendingRow()`) when the pool closes, throwing an unhandled
  // "Cannot use a pool after calling end on the pool" that crashes the
  // process. `deleteInterval()` alone only stops *future* firings.
  private inFlightTick: Promise<void> | null = null;
  // Per-process throttle for the measurement retention prune. `tick()` runs once a
  // second in each of 3–15 cluster workers; without this an unguarded prune would issue 3–15
  // pointless `DELETE`s every second. 0 means "never pruned in this process yet", so the
  // first tick after a (re)start always prunes.
  private lastPrunedAtMs = 0;
  // Same per-process throttle for `expireStalePartialUploads()`.
  private lastPartialSweepAtMs = 0;
  // Same per-process throttle for the hourly orphan sweep of `otel_failed_chunks`.
  private lastFailedChunkSweepAtMs = 0;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly logsService: LogsService,
    private readonly uploadQueueService: UploadQueueService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly governor: RebuildGovernor,
    private readonly tombstones: SessionTombstoneService,
    private readonly tempFiles: IngestTempFiles,
  ) {}

  /**
   * Crash recovery: reclaim whatever was `processing` — and already
   * lease-expired — when this process was last down; then start ticking.
   *
   * Both steps run in `onApplicationBootstrap` rather than `onModuleInit` so
   * no tick fires until the whole context is up. The schema itself is already
   * final by this point regardless — `initializeDatabase()` runs before the
   * context is created at all (src/database/database-init.ts).
   *
   * Uses `SchedulerRegistry`'s dynamic API (not the `@Interval()` decorator)
   * so `UPLOAD_QUEUE_INTERVAL_MS` is read at runtime, after the e2e test
   * bootstrap's env-var override has already run.
   */
  async onApplicationBootstrap(): Promise<void> {
    await this.reclaimExpiredLeases();

    const intervalMs = Number(process.env.UPLOAD_QUEUE_INTERVAL_MS) || 1000;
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

  private getLeaseTimeoutMs(): number {
    return Number(process.env.UPLOAD_QUEUE_LEASE_TIMEOUT_MS) || 180000;
  }

  /**
   * Wall-clock budget (from `tick()`'s start) for how long a single tick may
   * keep claiming and processing additional rows. Read at runtime (not
   * cached) so e2e tests can override it via `process.env` the same way
   * `getLeaseTimeoutMs()` does. Unlike that getter, `0` is a valid override
   * here (e2e tests use it to restore exact one-row-per-tick timing), so a
   * bare `|| 500` — which would treat `0` as falsy and fall through to the
   * default — can't be used.
   */
  private getTickBudgetMs(): number {
    const raw = Number(process.env.UPLOAD_QUEUE_TICK_BUDGET_MS);
    return Number.isFinite(raw) && raw >= 0 ? raw : 500;
  }

  /**
   * Resets any `processing` row whose lease has expired back to `pending`.
   * Safe to run repeatedly and concurrently with
   * other workers — it only ever touches rows whose lease already lapsed, so
   * a row a different worker is legitimately still processing (recent
   * `updated_at`) is never disturbed.
   */
  async reclaimExpiredLeases(): Promise<void> {
    const leaseTimeoutMs = this.getLeaseTimeoutMs();
    const maxAttempts = uploadMaxAttempts();
    // FR-10: a lost lease counts as an attempt. A row whose processing keeps killing or
    // stalling its worker (a poison upload) therefore reaches the attempt budget and is
    // quarantined as `failed` — never claimed again — instead of looping forever. It is
    // `error_kind = 'refused'`: shown to the uploader as a warning, never sent back as a
    // re-send request (which would only bring the same body back).
    const update = sql`UPDATE upload_queue
          SET attempts = attempts + 1,
              status = (CASE WHEN attempts + 1 >= ${maxAttempts} THEN 'failed' ELSE 'pending' END)::upload_queue_status,
              error_message = CASE WHEN attempts + 1 >= ${maxAttempts}
                THEN 'worker stopped ' || (attempts + 1)::text || ' times'
                ELSE error_message END,
              error_kind = CASE WHEN attempts + 1 >= ${maxAttempts} THEN 'refused' ELSE error_kind END,
              updated_at = now()
          WHERE status = 'processing'
            AND updated_at < now() - (${leaseTimeoutMs}::text || ' milliseconds')::interval
          RETURNING id, session_id, log_type, attempts, status, user_id, error_message`;
    type ReclaimedRow = {
      id: number;
      session_id: string;
      log_type: string;
      attempts: number;
      status: string;
    };
    let reclaimed: { rows: ReclaimedRow[] };
    try {
      // FR-4: a quarantined `claude-otel` row of a non-tombstoned session leaves its
      // `otel_failed_chunks` record in the same statement (a data-modifying CTE), so a crash
      // between the two cannot lose it. The insert can only conflict (DO NOTHING) or miss the
      // `users` FK the queue row already holds.
      reclaimed = await this.db.execute<ReclaimedRow>(
        sql`${sql.raw(NO_LOG_MARKER)}
            WITH updated AS (${update}),
            recorded AS (
              INSERT INTO otel_failed_chunks (queue_row_id, user_id, session_id, reason, detail)
              SELECT u.id, u.user_id, u.session_id, 'quarantine', left(u.error_message, ${OTEL_FAILED_CHUNK_DETAIL_MAX})
              FROM updated u
              WHERE u.status = 'failed'
                AND u.log_type = ${OTEL_LOG_TYPE}
                AND ${notTombstonedSql(sql`u.session_id`)}
              ON CONFLICT (queue_row_id) DO NOTHING
            )
            SELECT id, session_id, log_type, attempts, status FROM updated`,
      );
    } catch (err) {
      // The record must never block the queue update: fall back to the plain UPDATE (which
      // throws on its own if the database itself is the problem).
      this.logger.warn(
        `Failed to reclaim expired leases with failed-OTEL-chunk records, retrying without them: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      reclaimed = await this.db.execute<ReclaimedRow>(
        sql`${sql.raw(NO_LOG_MARKER)} ${update}`,
      );
    }
    for (const row of reclaimed.rows) {
      if (row.status !== 'failed') continue;
      this.logger.error(
        `Upload queue row quarantined after losing its lease ${row.attempts} times: id=${row.id} sessionId=${row.session_id} logType=${row.log_type}`,
      );
    }
  }

  /**
   * Records one row in `upload_queue_measurements` for a completed processing
   * attempt — success or failure. This is the only source of worker throughput data: the
   * `upload_queue` row is gone by the time a success is recorded, and each cluster worker has
   * its own process memory, so in-process counters would under-report by the instance count.
   *
   * Both durations are denormalised here rather than derived in SQL, so
   * the stats aggregate is a plain `SUM`/`percentile_cont` over indexed integer columns.
   * They are clamped at 0 because `received_at` comes from the database clock while
   * `startedAt`/`finishedAt` come from this process's clock — a small skew between the two
   * must not produce a negative latency that then drags the averages down.
   *
   * `size_bytes` is coerced with `Number(...)` because `pg` returns `BIGINT` as a string
   * (see `UploadQueueRawRow.size_bytes`), exactly as the `logsService.upsert()` call above
   * already does. It is the row's indicator size (staged bytes, possibly compressed, or
   * `totalSize` of a chunked upload), never the inflated body size (FR-11).
   *
   * Callers must wrap this — it is never allowed to fail an upload.
   */
  private async recordMeasurement(
    row: UploadQueueRawRow,
    startedAt: Date,
    finishedAt: Date,
    outcome: UploadQueueMeasurementOutcome,
  ): Promise<void> {
    const receivedAtMs = new Date(row.received_at).getTime();
    await this.db.insert(uploadQueueMeasurements).values({
      sessionId: row.session_id,
      logType: row.log_type,
      startedAt,
      finishedAt,
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      queueLatencyMs: Math.max(0, finishedAt.getTime() - receivedAtMs),
      sizeBytes: Number(row.size_bytes),
      outcome,
    });
  }

  /**
   * Deletes measurement rows older than `UPLOAD_QUEUE_MEASUREMENT_RETENTION_MS`, at most
   * once per `UPLOAD_QUEUE_MEASUREMENT_PRUNE_INTERVAL_MS` **per process**
   * — `tick()` fires every second in each of 3–15 instances, and an unthrottled prune
   * would be pure churn.
   *
   * `now` is injectable so the throttle predicate and the cutoff are unit-testable without
   * fake timers, following `ExportImportJobCleanupScheduler.cleanupStaleJobs()`. The
   * `DELETE` carries `NO_LOG_MARKER` like the other per-tick queries here, so it does not
   * flood `sql-*.log`.
   */
  async pruneMeasurements(now: Date = new Date()): Promise<void> {
    const nowMs = now.getTime();
    if (nowMs - this.lastPrunedAtMs < getMeasurementPruneIntervalMs()) return;
    this.lastPrunedAtMs = nowMs;

    const cutoff = new Date(nowMs - getMeasurementRetentionMs());
    await this.db.execute(
      sql`${sql.raw(NO_LOG_MARKER)}
          DELETE FROM upload_queue_measurements WHERE finished_at < ${cutoff}`,
    );
  }

  /**
   * Age (since the last chunk arrived) after which a `partially_uploaded` row
   * is treated as abandoned. Default 24 hours — far beyond any live upload,
   * whose chunks arrive seconds apart.
   */
  private getPartialUploadTtlMs(): number {
    return Number(process.env.UPLOAD_QUEUE_PARTIAL_UPLOAD_TTL_MS) || 86400000;
  }

  /** Minimum gap between partial-upload sweeps per process. Default 10 minutes. */
  private getPartialSweepIntervalMs(): number {
    return (
      Number(process.env.UPLOAD_QUEUE_PARTIAL_UPLOAD_SWEEP_INTERVAL_MS) ||
      600000
    );
  }

  /**
   * Expires abandoned chunked uploads (`UploadQueueService.
   * expireStalePartialUploads()`), throttled per process like
   * `pruneMeasurements()`. `now` is injectable for unit tests.
   */
  async expireStalePartialUploads(now: Date = new Date()): Promise<void> {
    const nowMs = now.getTime();
    if (nowMs - this.lastPartialSweepAtMs < this.getPartialSweepIntervalMs()) {
      return;
    }
    this.lastPartialSweepAtMs = nowMs;

    const expired = await this.uploadQueueService.expireStalePartialUploads(
      new Date(nowMs - this.getPartialUploadTtlMs()),
    );
    if (expired > 0) {
      this.logger.log(
        `Expired ${expired} abandoned partially_uploaded upload-queue row(s) older than ${this.getPartialUploadTtlMs()}ms`,
      );
    }
  }

  /**
   * FR-4: deletes `otel_failed_chunks` records older than 30 days whose session never got (or
   * no longer has) a `sessions` row, at most once an hour per process, like
   * `pruneMeasurements()`. Never throws: a failure is retried on the next due tick.
   */
  async sweepOrphanFailedOtelChunks(now: Date = new Date()): Promise<void> {
    const nowMs = now.getTime();
    if (
      nowMs - this.lastFailedChunkSweepAtMs <
      OTEL_FAILED_CHUNK_SWEEP_INTERVAL_MS
    ) {
      return;
    }
    this.lastFailedChunkSweepAtMs = nowMs;
    try {
      const deleted = await sweepOrphanFailedOtelChunks(
        this.db,
        new Date(nowMs - OTEL_FAILED_CHUNK_ORPHAN_AGE_MS),
      );
      if (deleted > 0) {
        this.logger.log(
          `Deleted ${deleted} orphan failed-OTEL-chunk record(s) older than 30 days`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Failed to sweep orphan failed-OTEL-chunk records: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Claims + processes rows in a loop, one at a time, until either nothing
   * is left `pending` or `getTickBudgetMs()` of wall-clock time has elapsed
   * since the tick started. The budget check runs at the *end* of each
   * iteration (do/while), so a tick always processes at least one available
   * row even when the budget is 0 or already exhausted — this is what lets
   * a burst of small rows (e.g. many `claude-otel` chunks) drain within one
   * tick instead of trickling out at one row per tick.
   */
  async tick(): Promise<void> {
    if (this.isTickRunning) return;
    this.isTickRunning = true;
    try {
      await this.reclaimExpiredLeases();
      await this.pruneMeasurements();
      await this.expireStalePartialUploads();
      await this.sweepOrphanFailedOtelChunks();
      const budgetMs = this.getTickBudgetMs();
      const start = Date.now();
      do {
        // Paced by RebuildGovernor before each claim (DD-15 of
        // 2026-11-23-session-logs-streaming): under CPU load ingest slows down or pauses
        // instead of competing with request handling. The wait counts against the budget.
        await this.governor.admit();
        const claimed = await this.claimNextPendingRow();
        if (!claimed) {
          this.governor.reportIdle();
          return;
        }
        await this.processRow(claimed);
      } while (Date.now() - start < budgetMs);
    } catch (err) {
      // Fail-soft, matching `SessionRetentionService`/
      // `ExportImportJobCleanupScheduler`: per-row failures are already
      // handled (and marked `failed`) inside `processRow()`, so anything
      // reaching here is a tick-level DB failure — `reclaimExpiredLeases()`
      // or `claimNextPendingRow()`. Letting it escape would reject the
      // promise the `setInterval` callback never awaits, i.e. an
      // `unhandledRejection` that takes the whole process down over a
      // transient DB hiccup. Log it and let the next tick retry.
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Upload queue tick failed: ${message}`,
        err instanceof Error ? err.stack : undefined,
      );
    } finally {
      this.isTickRunning = false;
    }
  }

  /**
   * Atomically claims the oldest `pending` row via `FOR UPDATE SKIP LOCKED`
   * — self-corrects regardless of cluster worker count,
   * with no instance-index gating needed.
   *
   * Coalescing (DD-16 of 2026-11-23-session-logs-streaming): when that row is a whole-file
   * upload of a coalesced type (`COALESCED_LOG_TYPES`), the newest eligible `pending` row of
   * the same `(user_id, session_id, log_type)` is claimed instead — the older ones are deleted
   * as `superseded` once it succeeds. The first pick is only row-locked for the length of this
   * transaction and stays `pending`, untouched.
   *
   * Append rows (`start_line IS NOT NULL`, traffic-optimization DD-4) keep their order: one is
   * picked only when no older `pending` / `processing` row of the same key exists, and it is
   * never coalesced. The coalescing jump only ever lands on a full upload (`start_line IS NULL`);
   * an append row it passes over is processed later and dropped as stale by the age check.
   */
  private async claimNextPendingRow(): Promise<UploadQueueRawRow | null> {
    // A row sent back after a transient error waits a little, so the transaction it collided
    // with can finish first.
    const eligible = sql`status = 'pending'
      AND (attempts = 0
           OR updated_at <= now() - make_interval(secs => attempts * ${sql.raw(String(RETRY_BACKOFF_SECONDS))}))`;
    return this.db.transaction(async (tx) => {
      const first = (
        await tx.execute<{
          id: number;
          user_id: number;
          session_id: string;
          log_type: string;
          start_line: number | null;
        }>(
          sql`${sql.raw(NO_LOG_MARKER)}
              SELECT id, user_id, session_id, log_type, start_line FROM upload_queue
              WHERE ${eligible}
                AND (start_line IS NULL OR NOT EXISTS (
                  SELECT 1 FROM upload_queue o
                  WHERE o.user_id = upload_queue.user_id
                    AND o.session_id = upload_queue.session_id
                    AND o.log_type = upload_queue.log_type
                    AND o.status IN ('pending', 'processing')
                    AND (o.received_at, o.id) < (upload_queue.received_at, upload_queue.id)))
              ORDER BY received_at ASC
              LIMIT 1
              FOR UPDATE SKIP LOCKED`,
        )
      ).rows[0];
      if (!first) return null;

      let claimId = first.id;
      if (
        first.start_line === null &&
        COALESCED_LOG_TYPES.includes(first.log_type)
      ) {
        const newest = (
          await tx.execute<{ id: number }>(
            sql`${sql.raw(NO_LOG_MARKER)}
                SELECT id FROM upload_queue
                WHERE ${eligible}
                  AND user_id = ${first.user_id}
                  AND session_id = ${first.session_id}
                  AND log_type = ${first.log_type}
                  AND id <> ${first.id}
                  AND start_line IS NULL
                ORDER BY received_at DESC, id DESC
                LIMIT 1
                FOR UPDATE SKIP LOCKED`,
          )
        ).rows[0];
        if (newest) claimId = newest.id;
      }

      const result = await tx.execute<UploadQueueRawRow>(
        sql`${sql.raw(NO_LOG_MARKER)}
            UPDATE upload_queue
            SET status = 'processing', updated_at = now()
            WHERE id = ${claimId}
            RETURNING *`,
      );
      return result.rows[0] ?? null;
    });
  }

  private async processRow(row: UploadQueueRawRow): Promise<void> {
    // Start of the *active* work on this row — the file read onwards. Everything
    // before it is setup, and the wait that preceded the claim is captured separately as
    // the queue latency (`finished_at - received_at`).
    const startedAt = new Date();
    const lease = new UploadLease({
      timeoutMs: this.getLeaseTimeoutMs(),
      renew: () => this.renewLease(row),
      logger: this.logger,
      ident: `id=${row.id} sessionId=${row.session_id} logType=${row.log_type}`,
    });
    try {
      await this.ingestRow(row, startedAt, lease);
    } finally {
      lease.stop();
    }
  }

  /**
   * Extends the lease of a row this worker has claimed. `false` when the claim is over: a lost
   * lease raised `attempts`, or the row is gone.
   */
  private async renewLease(row: UploadQueueRawRow): Promise<boolean> {
    const renewed = await this.db.execute(
      sql`${sql.raw(NO_LOG_MARKER)}
          UPDATE upload_queue SET updated_at = now()
          WHERE id = ${row.id} AND status = 'processing' AND attempts = ${row.attempts}
          RETURNING id`,
    );
    return renewed.rows.length > 0;
  }

  private async ingestRow(
    row: UploadQueueRawRow,
    startedAt: Date,
    lease: UploadLease,
  ): Promise<void> {
    const { progress } = lease;
    try {
      // Pass 1. FR-11: the one staged-file reader — a single file or a slice set, plain or gzip /
      // zstd, per-user or legacy location, inflated per staged file under the ingest limits; the
      // stale-pointer recovery lives there too. A body over a limit or corrupt past its magic
      // rejects here with a typed error that has no `code`, so the catch below fails the row as
      // `error_kind = 'file'` (the hook's broken-file warning). A missing file keeps its ENOENT
      // and stays a `server` failure; a line over `LOGS_MAX_LINE_MB` is `refused`.
      const lineLimit = uploadLineLimit();
      const staged = await this.uploadQueueService.openStagedBody(
        stagedBodyRowOf(row),
      );
      const { sha256: bodySha256, blank } = await digestStagedBody(
        staged.stream,
        lineLimit,
        progress,
      );
      // The request path's synchronous empty-body 400 sees only plain blanks; a compressed body
      // that inflates to blank fails here with the same text.
      if (staged.compressed && blank) throw new StagedBodyEmptyError();

      // DD-24 content integrity: a body that does not match the hash the hook declared was
      // torn or changed in flight — fail it (no retry) so the hook re-sends it on feedback.
      if (row.content_sha256 && row.content_sha256 !== bodySha256) {
        await this.failContentHashMismatch(row, startedAt);
        return;
      }
      // DD-27 tombstone: an upload of a deleted session (or one under a deleted ancestor) is
      // dropped before parsing. Lock-free here; `checkUnchanged` / `upsert` repeat the check
      // under the tree lock, which is the authoritative one. It completes as `upsert`'s
      // silent rejection always did.
      if (
        await this.tombstones.isTombstoned(
          this.db,
          row.session_id,
          row.parent_session_id,
        )
      ) {
        await this.completeRow(row, startedAt, 'success');
        return;
      }
      const uploadParams: IngestUploadParams = {
        sessionId: row.session_id,
        logType: row.log_type,
        userId: row.user_id,
        parentSessionId: row.parent_session_id ?? undefined,
        workflowRunId: row.workflow_run_id ?? undefined,
        agentMeta: {
          agentDescription: row.agent_description ?? null,
          workflowPhase: row.workflow_phase ?? null,
        },
      };
      // An append row carries only a delta, so the whole-body hash skip does not apply to it
      // (traffic-optimization DD-8); `upsert` decides append / stale / upload-full instead.
      const isAppend = row.start_line !== null;
      // DD-20 server hash skip: an unchanged whole-file upload is dropped before parsing.
      const unchanged: CheckUnchangedResult = isAppend
        ? 'process'
        : await progress.waitFor(
            this.logsService.checkUnchanged(uploadParams, bodySha256),
          );
      if (unchanged === 'foreign') {
        await this.rejectForeignSession(row, startedAt);
        return;
      }
      if (unchanged === 'skip' || unchanged === 'deleted') {
        // A deleted session completes exactly as `upsert`'s silent rejection always did.
        await this.completeRow(
          row,
          startedAt,
          unchanged === 'skip' ? 'skipped' : 'success',
        );
        return;
      }

      const upsertResult = await this.parseAndUpsert(
        row,
        uploadParams,
        isAppend ? null : bodySha256,
        progress,
      );

      if (upsertResult.status === 'upload-full') {
        // DD-8/DD-9: the delta does not continue the stored log — the hook is asked (once,
        // through `failedUploads`) to send the whole file instead.
        await this.failUploadFull(row, startedAt);
        return;
      }

      if (upsertResult.status === 'foreign-session') {
        // Open-source readiness: another user owns this session (the
        // controller's lock-free pre-check lost a race). Nothing was written; the row is
        // kept as `rejected_foreign_session` so the uploader gets the warning once via
        // `getPendingWarnings` and the admin stats show it.
        await this.rejectForeignSession(row, startedAt);
        return;
      }

      // DD-19: an upload older than the stored body wrote nothing — it completes as
      // `superseded`.
      await this.completeRow(
        row,
        startedAt,
        upsertResult.status === 'superseded' ? 'superseded' : 'success',
      );
    } catch (err) {
      if (lease.lost) {
        // The row is not this worker's any more: its lease runs out (or already has), which
        // counts the attempt and puts the row back in the queue.
        this.logger.warn(
          `Upload queue processing stopped after its lease was lost: id=${row.id} sessionId=${row.session_id} logType=${row.log_type}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return;
      }
      // Parse errors, upsert()/DB errors, and
      // file-read I/O errors are all classified identically. Logged via
      // Logger.error (this is the mechanism that surfaces the failure in the
      // admin Error Logs tab, with zero changes needed to ErrorLogsService),
      // with enough identifying detail (id/sessionId/logType/fileName) to
      // correlate an Error Logs tab entry back to the Upload Queue tab row.
      // The stored message is the short classified summary — never Drizzle's raw
      // `Failed query: <SQL> params: <values>`, which carried the uploader's local paths and
      // hid the real reason in `err.cause`. The full Postgres fields go to the log instead.
      const classified = classifyUploadError(err);
      const attempt = Number(row.attempts ?? 0) + 1;
      const maxAttempts = uploadMaxAttempts();
      const isFinal = !classified.retry || attempt >= maxAttempts;
      let message = isFinal
        ? finalErrorMessage(classified, attempt)
        : classified.summary;
      if (classified.code === 'ENOENT') {
        message += ` (${await this.uploadQueueService.diagnoseMissingStagedBody(
          {
            userId: row.user_id,
            uploadId: row.upload_id,
            sessionId: row.session_id,
          },
        )})`;
      }
      const ident = `id=${row.id} sessionId=${row.session_id} logType=${row.log_type} fileName=${row.file_name}`;
      const detail = classified.logDetail ? ` [${classified.logDetail}]` : '';

      if (!isFinal) {
        this.logger.warn(
          `Upload queue processing hit a temporary error, retrying (attempt ${attempt}/${maxAttempts}): ${ident}: ${message}${detail}`,
        );
        await this.db
          .update(uploadQueue)
          .set({
            status: 'pending',
            attempts: attempt,
            errorMessage: message,
            updatedAt: new Date(),
          })
          .where(eq(uploadQueue.id, row.id));
      } else {
        this.logger.error(
          `Upload queue processing failed (attempt ${attempt}/${maxAttempts}, kind=${classified.kind}): ${ident}: ${message}${detail}`,
          err instanceof Error ? err.stack : undefined,
        );
        await this.db
          .update(uploadQueue)
          .set({
            status: 'failed',
            attempts: attempt,
            errorMessage: message,
            errorKind: classified.kind,
            updatedAt: new Date(),
          })
          .where(eq(uploadQueue.id, row.id));
        // FR-4: the failed OTEL chunk leaves a durable record (never throws).
        await recordFailedOtelChunk(
          this.db,
          row,
          'ingest-error',
          message,
          this.logger,
        );
      }

      try {
        // A failed attempt still consumed worker time, so it counts towards utilisation —
        // but never towards the success throughput or the delivered-latency figures.
        await this.recordMeasurement(row, startedAt, new Date(), 'failure');
      } catch (recordErr) {
        this.logger.warn(
          `Failed to record upload queue measurement (failure) for id=${row.id} sessionId=${row.session_id}: ${
            recordErr instanceof Error ? recordErr.message : String(recordErr)
          }`,
        );
      }
    }
  }

  /**
   * Pass 2: parses the staged body into temporary files and stores it. The files are removed
   * whatever the outcome.
   */
  private parseAndUpsert(
    row: UploadQueueRawRow,
    params: IngestUploadParams,
    bodySha256: string | null,
    progress: IngestProgress,
  ): Promise<UpsertResult> {
    return this.tempFiles.withScope(async (scope) => {
      const staged = await this.uploadQueueService.openStagedBody(
        stagedBodyRowOf(row),
      );
      const upload = await spoolUpload(
        staged.stream,
        uploadLineLimit(),
        row.log_type,
        scope,
        progress,
      );
      if (upload.dropped.length > 0) {
        this.warnDroppedLines(row, upload.dropped, upload.totalLines);
      }
      return this.logsService.upsert(params, {
        upload,
        scope,
        // `bodyBytes` (→ `repositories.max_upload_bytes`) is an indicator (FR-11): the row's
        // `size_bytes` as staged — possibly compressed bytes, or `totalSize` for a chunked
        // upload. Inflated bytes are deliberately not counted.
        bodyBytes: Number(row.size_bytes),
        ingest: {
          bodySha256,
          receivedAt: new Date(row.received_at),
          ...(row.start_line === null
            ? {}
            : { appendStartLine: row.start_line }),
        },
        progress,
      });
    });
  }

  /**
   * Torn records from an old hook (see MAX_DROPPED_LINE_RATIO): the rest of the session is
   * ingested, the loss is recorded here.
   */
  private warnDroppedLines(
    row: UploadQueueRawRow,
    dropped: readonly DroppedNdjsonLine[],
    totalLines: number,
  ): void {
    const shown = dropped
      .slice(0, 5)
      .map((d) => `${d.lineNo} (${d.chars} chars): ${d.reason.slice(0, 120)}`)
      .join('; ');
    this.logger.warn(
      `Upload queue ingested with ${dropped.length} malformed line(s) dropped of ${totalLines}: id=${row.id} sessionId=${row.session_id} logType=${row.log_type} fileName=${row.file_name}: ${shown}${dropped.length > 5 ? '; …' : ''}`,
    );
  }

  /**
   * Terminal handling of a row whose upload is done (processed, skipped, superseded or for a
   * deleted session): deletes the row, records the measurement and unlinks the staged file.
   */
  private async completeRow(
    row: UploadQueueRawRow,
    startedAt: Date,
    outcome: UploadQueueMeasurementOutcome,
  ): Promise<void> {
    await this.db.delete(uploadQueue).where(eq(uploadQueue.id, row.id));
    // FR-4: a row that completes has no failure to record — drop a record an earlier failed
    // attempt left (the admin reprocess case). Never throws.
    await deleteFailedOtelChunkRecord(this.db, row, this.logger);
    try {
      // Deliberately after the delete: recording a measurement must never delay (or
      // fail) the completion of an upload, so this runs once the row is already gone.
      await this.recordMeasurement(row, startedAt, new Date(), outcome);
    } catch (err) {
      this.logger.warn(
        `Failed to record upload queue measurement (${outcome}) for id=${row.id} sessionId=${row.session_id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    try {
      // FR-11: the one deleter — the whole file set (single file or every slice).
      await this.uploadQueueService.unlinkStagedBody(stagedBodyRowOf(row));
    } catch {
      // Best-effort: the DB row is already gone, which is the source of
      // truth for "processed" — a leftover file is at worst a small amount
      // of disk cruft, not a correctness issue.
    }
    // DD-16: the older queued uploads of a coalesced key are replaced by this one.
    try {
      await this.uploadQueueService.deleteSupersededRows(supersedingRowOf(row));
    } catch (err) {
      this.logger.warn(
        `Failed to delete superseded upload queue rows after id=${row.id} sessionId=${row.session_id} logType=${row.log_type}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    // An older failed upload of the same file is healed by this one: drop it, so its warning
    // (the hook's broken-upload-file recommendation) clears instead of repeating forever.
    try {
      await this.uploadQueueService.deleteHealedFailedRows(
        supersedingRowOf(row),
      );
    } catch (err) {
      this.logger.warn(
        `Failed to delete healed failed upload queue rows after id=${row.id} sessionId=${row.session_id} logType=${row.log_type}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * DD-24: marks a row whose staged body does not match its declared `content_sha256` as
   * `failed` (`error_kind = 'server'`, `content-hash-mismatch`) without a retry — the staged
   * bytes will not change. The hook learns about it through `failedUploads` (DD-25) and
   * re-sends the file. Records a `failure` measurement.
   */
  private async failContentHashMismatch(
    row: UploadQueueRawRow,
    startedAt: Date,
  ): Promise<void> {
    this.logger.warn(
      `Upload queue body does not match its declared contentSha256: id=${row.id} sessionId=${row.session_id} logType=${row.log_type} fileName=${row.file_name}`,
    );
    await this.db
      .update(uploadQueue)
      .set({
        status: 'failed',
        attempts: Number(row.attempts ?? 0) + 1,
        errorMessage: CONTENT_HASH_MISMATCH,
        errorKind: 'server',
        updatedAt: new Date(),
      })
      .where(eq(uploadQueue.id, row.id));
    // FR-4: the failed OTEL chunk leaves a durable record (never throws).
    await recordFailedOtelChunk(
      this.db,
      row,
      'content-hash-mismatch',
      CONTENT_HASH_MISMATCH,
      this.logger,
    );
    try {
      await this.recordMeasurement(row, startedAt, new Date(), 'failure');
    } catch (err) {
      this.logger.warn(
        `Failed to record upload queue measurement (failure) for id=${row.id} sessionId=${row.session_id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Traffic-optimization DD-9: terminal handling of an append row whose delta does not continue
   * the stored log (`upload-full`). Unlinks the staged delta, marks the row `failed`
   * (`error_kind = 'server'`, `error_message = UPLOAD_FULL_REASON`, `failure_delivered = false`)
   * without a retry, and records an `upload-full` measurement. The hook learns about it once
   * through `failedUploads` and re-sends the whole file; the row is deleted on delivery and is
   * hidden from the pending warnings. It replaces older requests for the same file.
   */
  private async failUploadFull(
    row: UploadQueueRawRow,
    startedAt: Date,
  ): Promise<void> {
    this.logger.log(
      `Upload queue append does not continue the stored log, asking for a full upload: id=${row.id} sessionId=${row.session_id} logType=${row.log_type} startLine=${row.start_line}`,
    );
    try {
      await this.uploadQueueService.unlinkStagedBody(stagedBodyRowOf(row));
    } catch (err) {
      this.logger.warn(
        `Failed to remove staged append body for id=${row.id} fileName=${row.file_name}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    await this.db
      .update(uploadQueue)
      .set({
        status: 'failed',
        attempts: Number(row.attempts ?? 0) + 1,
        errorMessage: UPLOAD_FULL_REASON,
        errorKind: 'server',
        failureDelivered: false,
        updatedAt: new Date(),
      })
      .where(eq(uploadQueue.id, row.id));
    try {
      await this.uploadQueueService.deleteRepeatedUploadFullRows(
        supersedingRowOf(row),
      );
    } catch (err) {
      this.logger.warn(
        `Failed to delete repeated upload-full rows before id=${row.id} sessionId=${row.session_id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    try {
      await this.recordMeasurement(row, startedAt, new Date(), 'upload-full');
    } catch (err) {
      this.logger.warn(
        `Failed to record upload queue measurement (upload-full) for id=${row.id} sessionId=${row.session_id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Terminal handling of a `foreign-session` upsert result: marks the row
   * `rejected_foreign_session` with the hook-facing warning as `errorMessage`,
   * removes the staged file (the data must not be kept) and records a `failure`
   * measurement — the attempt consumed worker time but delivered nothing.
   */
  private async rejectForeignSession(
    row: UploadQueueRawRow,
    startedAt: Date,
  ): Promise<void> {
    await this.db
      .update(uploadQueue)
      .set({
        status: 'rejected_foreign_session',
        errorMessage: FOREIGN_SESSION_WARNING(row.session_id),
        updatedAt: new Date(),
      })
      .where(eq(uploadQueue.id, row.id));
    try {
      // Foreign-session data must not be kept: the whole file set goes.
      await this.uploadQueueService.unlinkStagedBody(stagedBodyRowOf(row));
    } catch {
      // Best-effort, as on the success path: the row status is the source of truth.
    }
    try {
      await this.recordMeasurement(row, startedAt, new Date(), 'failure');
    } catch (err) {
      this.logger.warn(
        `Failed to record upload queue measurement (failure) for id=${row.id} sessionId=${row.session_id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
