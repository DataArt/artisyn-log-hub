import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { readPositiveIntEnv } from '../common/env-int';
import { RebuildGovernor } from '../common/load-governor/rebuild-governor';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { TranscriptWorkflows } from './transcript-workflows';
import { WORKFLOWS_VERSION } from './workflow-extractor';

const TICK_INTERVAL_NAME = 'workflows-backfill-tick';

/** Outcome of filling one row. */
type FillOutcome = 'none' | 'filled' | 'failed';

/** Tick interval when `WORKFLOWS_BACKFILL_INTERVAL_MS` is unset or invalid. */
export const DEFAULT_WORKFLOWS_BACKFILL_INTERVAL_MS = 15_000;

/**
 * Workflows backfill (impl-plan DD-6 / DD-14a of 2026-11-23-session-logs-streaming).
 *
 * Ingest stores a root transcript's workflow runs in `session_stats.workflows`; rows written
 * before migration 0096 (or after a `WORKFLOWS_VERSION` bump that nulls `workflows_version`)
 * have none, and readers fall back to parsing the root `claude` body until this drain fills
 * them. It starts on module init (first tick) and then ticks every
 * `WORKFLOWS_BACKFILL_INTERVAL_MS`.
 *
 * Each unit of work, after `RebuildGovernor.admit()`, is one transaction that:
 * 1. claims ONE `session_stats` row with `workflows_version IS NULL` whose live session has a
 *    `claude` log, `FOR UPDATE OF ss SKIP LOCKED` (safe across a cluster; an ingest that
 *    upserts the same row waits and then overwrites it with its own fresh value);
 * 2. copies that one body block by block to a temporary file, extracts the runs in the
 *    extraction thread and writes `workflows` + `workflows_version`.
 *
 * A body without lines, or one the extractor cannot handle, stores `[]`, so a poison row cannot
 * loop forever. After another failure (the thread stopped, no disk space) the row is skipped for
 * the rest of the tick and tried again on the next one. A tick drains until nothing is left, then
 * reports idle to the governor.
 */
@Injectable()
export class WorkflowsBackfillService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkflowsBackfillService.name);
  private inFlight: Promise<void> | null = null;
  private stopped = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly governor: RebuildGovernor,
    private readonly transcriptWorkflows: TranscriptWorkflows,
  ) {}

  onModuleInit(): void {
    this.start();
    const interval = setInterval(
      () => {
        if (this.inFlight !== null) return;
        this.start();
      },
      readPositiveIntEnv(
        'WORKFLOWS_BACKFILL_INTERVAL_MS',
        DEFAULT_WORKFLOWS_BACKFILL_INTERVAL_MS,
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

  private start(): void {
    if (this.stopped) return;
    const run = this.drain()
      .then((filled) => {
        if (filled > 0) {
          this.logger.log(`Backfilled workflows of ${filled} session(s)`);
        }
      })
      .catch((err: unknown) =>
        this.logFailure('Workflows backfill pass failed', err),
      )
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
  }

  /** Drains every pending row, one per transaction. Returns the number filled. */
  async drain(): Promise<number> {
    const failedIds: number[] = [];
    let filled = 0;
    while (!this.stopped) {
      await this.governor.admit();
      if (this.stopped) break;
      const outcome = await this.fillOne(failedIds);
      if (outcome === 'none') break;
      if (outcome === 'filled') filled++;
    }
    this.governor.reportIdle();
    return filled;
  }

  /**
   * Claims and fills one pending row (steps above). `failedIds` are skipped and receive the
   * session of a row that failed.
   */
  private async fillOne(failedIds: number[]): Promise<FillOutcome> {
    const claim: { sessionRowId: number | null } = { sessionRowId: null };
    try {
      return await this.db.transaction(async (tx) => {
        const claimed = (
          await tx.execute(sql`
            SELECT ss.session_id FROM session_stats ss
            JOIN sessions s ON s.id = ss.session_id
            WHERE ss.workflows_version IS NULL
              AND NOT s.deleted
              AND ss.session_id <> ALL(${`{${failedIds.join(',')}}`}::int[])
              AND EXISTS (
                SELECT 1 FROM logs l
                WHERE l.session_id = ss.session_id AND l.log_type = 'claude'
              )
            ORDER BY ss.session_id
            LIMIT 1
            FOR UPDATE OF ss SKIP LOCKED
          `)
        ).rows as { session_id: number | string }[];
        if (claimed.length === 0) return 'none';
        const sessionRowId = Number(claimed[0].session_id);
        claim.sessionRowId = sessionRowId;

        const workflows = await this.transcriptWorkflows.extract(sessionRowId);
        await tx.execute(sql`
          UPDATE session_stats
          SET workflows = ${JSON.stringify(workflows)}::jsonb,
              workflows_version = ${WORKFLOWS_VERSION}
          WHERE session_id = ${sessionRowId}
        `);
        return 'filled';
      });
    } catch (err: unknown) {
      if (claim.sessionRowId === null) throw err;
      failedIds.push(claim.sessionRowId);
      this.logFailure(
        `Workflows backfill of session ${claim.sessionRowId} failed`,
        err,
      );
      return 'failed';
    }
  }

  private logFailure(message: string, err: unknown): void {
    this.logger.error(
      `${message}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
