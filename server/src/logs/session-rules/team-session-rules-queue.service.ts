import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { readPositiveIntEnv } from '../../common/env-int';
import { RebuildGovernor } from '../../common/load-governor/rebuild-governor';
import { afterCommit } from '../../database/ambient-transaction';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import { DEFAULT_TEAM_REPO_RECOMPUTE_INTERVAL_MS } from '../../teams/team-repo-recompute.service';
import {
  cancelLinkRecalculation,
  enqueueLinkRecalculation,
} from './session-rules-queue.sql';
import {
  insertSessionMatches,
  loadFilteredLinkRules,
  loadOtelTagSets,
  matchLinkRules,
} from './session-rules-writer';

/** Root sessions checked per transaction. */
const BATCH_SIZE = 500;

/** Failures in a row, retried at once, after which the row is reported as `failed`. */
const QUICK_ATTEMPTS = 3;

/** Pause between the attempts of a `failed` row. */
const FAILED_RETRY_MINUTES = 5;

/**
 * A claim is for one batch only and expires after this time, so the work of a stopped or crashed
 * server goes on soon after the restart. A batch that takes longer is safe: a second one waits for
 * the link lock and then reads the cursor again.
 */
const CLAIM_LEASE_SECONDS = 60;

const TICK_INTERVAL_NAME = 'team-session-rules-tick';

type Claim = {
  team_repository_id: number;
  rules_version: number;
  attempts: number;
};

/** A failed query carries the database's own message in `cause`; its `message` is only the SQL. */
function errorText(err: unknown): string {
  const source =
    err instanceof Error && err.cause instanceof Error ? err.cause : err;
  return source instanceof Error ? source.message : String(source);
}

/**
 * Background drain of `team_session_rules_queue` (migration 0119): checks the existing sessions of a
 * team repository link again after its session rules changed, or after sessions moved to its URL.
 *
 * - `enqueue()` starts a drain after the commit, without awaiting it unless
 *   `TEAM_REPO_RECOMPUTE_INLINE=true` (contract stand). An interval every
 *   `TEAM_REPO_RECOMPUTE_INTERVAL_MS` picks up the rest: a restart, a retry, a startup URL merge.
 * - One unit of work, after `RebuildGovernor.admit()`, is one batch of {@link BATCH_SIZE} root
 *   sessions in ascending id order. A row is claimed with `SKIP LOCKED` for one batch, so several
 *   links and several workers take turns.
 * - A batch locks the link row first and only then reads the cursor and the rules, so it never writes
 *   a match from rules that a save has replaced. The matches and the new cursor commit together.
 * - The last batch deletes the queue row: no row means that the rules are applied.
 * - A failed batch leaves the cursor in place. After {@link QUICK_ATTEMPTS} failures the row stays
 *   `failed`, also during the later attempts, until a batch succeeds.
 */
@Injectable()
export class TeamSessionRulesQueueService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(TeamSessionRulesQueueService.name);
  private inFlight: Promise<void> | null = null;
  private rerun = false;
  private stopped = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly governor: RebuildGovernor,
  ) {}

  onModuleInit(): void {
    const interval = setInterval(
      () => {
        if (this.inFlight === null) void this.kick();
      },
      readPositiveIntEnv(
        'TEAM_REPO_RECOMPUTE_INTERVAL_MS',
        DEFAULT_TEAM_REPO_RECOMPUTE_INTERVAL_MS,
      ),
    );
    this.schedulerRegistry.addInterval(TICK_INTERVAL_NAME, interval);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.schedulerRegistry.doesExist('interval', TICK_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(TICK_INTERVAL_NAME);
    }
    await this.inFlight;
  }

  /**
   * Recalculates the link from its first session. Call it with the link row locked `FOR UPDATE`, in
   * the transaction that saved the rules. The drain starts after the commit only when that
   * transaction is a `runInTransaction`; after a plain `db.transaction` the interval picks it up.
   */
  async enqueue(tx: DrizzleDb, linkId: number): Promise<void> {
    await enqueueLinkRecalculation(tx, linkId);
    await afterCommit(async () => {
      if (process.env.TEAM_REPO_RECOMPUTE_INLINE === 'true') {
        while (this.inFlight !== null) await this.inFlight;
        await this.kick();
        return;
      }
      void this.kick();
    });
  }

  /** Drops the link's recalculation when its new rules need none. Same lock as `enqueue`. */
  async cancel(tx: DrizzleDb, linkId: number): Promise<void> {
    await cancelLinkRecalculation(tx, linkId);
  }

  /** Starts a drain, or asks the running one to go round once more. Never rejects. */
  private kick(): Promise<void> {
    if (this.inFlight !== null) {
      this.rerun = true;
      return this.inFlight;
    }
    const run = this.drain()
      .catch((err: unknown) =>
        this.logFailure('Session rules recalculation sweep failed', err),
      )
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
    return run;
  }

  private async drain(): Promise<void> {
    do {
      this.rerun = false;
      while (!this.stopped) {
        await this.governor.admit();
        if (this.stopped) break;
        const claim = await this.claim();
        if (!claim) break;
        await this.process(claim);
      }
    } while (this.rerun && !this.stopped);
    this.governor.reportIdle();
  }

  /** Takes the row that has been due longest. `next_attempt_at` doubles as the end of the lease. */
  private async claim(): Promise<Claim | null> {
    const res = await this.db.execute<Claim>(sql`
      UPDATE team_session_rules_queue q
         SET status = CASE WHEN q.status = 'failed' THEN 'failed' ELSE 'processing' END,
             attempts = q.attempts + 1,
             next_attempt_at = now() + make_interval(secs => ${CLAIM_LEASE_SECONDS}),
             updated_at = now()
       WHERE q.team_repository_id = (
               SELECT team_repository_id FROM team_session_rules_queue
                WHERE next_attempt_at <= now()
                ORDER BY next_attempt_at, enqueued_at
                LIMIT 1
                FOR UPDATE SKIP LOCKED
             )
      RETURNING q.team_repository_id, q.rules_version, q.attempts
    `);
    return res.rows[0] ?? null;
  }

  private async process(claim: Claim): Promise<void> {
    const linkId = claim.team_repository_id;
    try {
      const finished = await this.db.transaction((tx) =>
        this.runBatch(tx, claim),
      );
      if (finished) {
        this.logger.log(`Team repository #${linkId}: session rules applied`);
      }
    } catch (err) {
      const failed = claim.attempts >= QUICK_ATTEMPTS;
      // A newer request has raised the version and starts with its own attempts.
      await this.db.execute(sql`
        UPDATE team_session_rules_queue
           SET status = ${failed ? 'failed' : 'pending'},
               last_error = ${errorText(err).slice(0, 2000)},
               next_attempt_at = now() + make_interval(mins => ${failed ? FAILED_RETRY_MINUTES : 0}),
               updated_at = now()
         WHERE team_repository_id = ${linkId} AND rules_version = ${claim.rules_version}
      `);
      this.logFailure(
        `Team repository #${linkId}: session rules recalculation failed (attempt ${claim.attempts})`,
        err,
      );
    }
  }

  /** Checks the next sessions above the cursor. Returns whether they were the last ones. */
  private async runBatch(tx: DrizzleDb, claim: Claim): Promise<boolean> {
    const linkId = claim.team_repository_id;
    const link = await tx.execute<{ repo_url: string }>(
      sql`SELECT repo_url FROM team_repositories WHERE id = ${linkId} FOR UPDATE`,
    );
    // Read after the lock: whoever changes the rules or the cursor holds it.
    const queued = await tx.execute<{ cursor_session_id: number }>(sql`
      SELECT cursor_session_id FROM team_session_rules_queue
       WHERE team_repository_id = ${linkId} AND rules_version = ${claim.rules_version}
    `);
    // Unlinked, cancelled or enqueued again since the claim; a new request is claimed separately.
    if (!link.rows[0] || !queued.rows[0]) return false;
    const cursor = queued.rows[0].cursor_session_id;

    const rootIds = await this.nextRootIds(tx, link.rows[0].repo_url, cursor);
    const last = rootIds.length < BATCH_SIZE;
    const newCursor = last ? null : rootIds[rootIds.length - 1];

    const upTo =
      newCursor === null ? sql`` : sql` AND session_id <= ${newCursor}`;
    await tx.execute(sql`
      DELETE FROM team_repository_session_matches
       WHERE team_repository_id = ${linkId} AND session_id > ${cursor}${upTo}
    `);
    const [rules] = await loadFilteredLinkRules(tx, [linkId]);
    if (rules) {
      const tagSets = await loadOtelTagSets(tx, rootIds);
      await insertSessionMatches(
        tx,
        rootIds.flatMap((rootId) => {
          const match = matchLinkRules(rules, tagSets.get(rootId));
          return match ? [{ linkId, rootId, ...match }] : [];
        }),
      );
    }

    if (newCursor === null) {
      await cancelLinkRecalculation(tx, linkId);
      return true;
    }
    await tx.execute(sql`
      UPDATE team_session_rules_queue
         SET status = 'pending', cursor_session_id = ${newCursor}, attempts = 0,
             last_error = NULL, next_attempt_at = now(), updated_at = now()
       WHERE team_repository_id = ${linkId}
    `);
    return false;
  }

  /** The next root sessions linked to a repository with this URL, of any uploader. */
  private async nextRootIds(
    tx: DrizzleDb,
    repoUrl: string,
    cursor: number,
  ): Promise<number[]> {
    const result = await tx.execute<{ id: number }>(sql`
      SELECT DISTINCT s.id
        FROM repositories r
        JOIN log_repositories lr ON lr.repo_id = r.id
        JOIN logs l ON l.id = lr.log_id
        JOIN sessions s ON s.id = l.session_id
       WHERE r.repo_url = ${repoUrl}
         AND s.id > ${cursor}
         AND NOT EXISTS (
               SELECT 1 FROM sessions p WHERE p.session_id = s.parent_session_id
             )
       ORDER BY s.id
       LIMIT ${BATCH_SIZE}
    `);
    return result.rows.map((row) => row.id);
  }

  private logFailure(message: string, err: unknown): void {
    this.logger.error(
      `${message}: ${errorText(err)}`,
      err instanceof Error ? err.stack : undefined,
    );
  }
}
