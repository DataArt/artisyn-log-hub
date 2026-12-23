import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import { ServerSettingsService } from '../../server-settings/server-settings.service';

const SETTING_KEY = 'log_blocks_migration';

/** What the migration job stores about itself; the counts of bodies come from `logs`. */
export interface LogBlocksMigrationState {
  /** Bodies that could not be moved in the last pass. */
  failed: number;
  /** Reason of the latest failure, safe to show; `null` when `failed` is 0. */
  lastError: string | null;
  /** ISO time when the last old body was moved. */
  finishedAt: string | null;
}

/** The `logBlocksMigration` field of `GET /api/v1/admin/system`. */
export interface LogBlocksMigrationView extends LogBlocksMigrationState {
  /** Bodies stored in blocks, those of new uploads included. */
  moved: number;
  /** Bodies still in `logs.body`, the failed ones included. */
  remaining: number;
}

const INITIAL_STATE: LogBlocksMigrationState = {
  failed: 0,
  lastError: null,
  finishedAt: null,
};

/** Progress of `LogBlocksMigrationService`, shared by all workers through the database. */
@Injectable()
export class LogBlocksMigrationStatus {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly settings: ServerSettingsService,
  ) {}

  load(): Promise<LogBlocksMigrationState> {
    return this.settings.get(SETTING_KEY, INITIAL_STATE);
  }

  save(state: LogBlocksMigrationState): Promise<void> {
    return this.settings.set(SETTING_KEY, state, null);
  }

  /** Bodies not moved yet. */
  async remaining(): Promise<number> {
    const { rows } = await this.db.execute(sql`
      SELECT count(*)::int AS remaining FROM logs WHERE body_block_count IS NULL
    `);
    return (rows as { remaining: number }[])[0].remaining;
  }

  async view(): Promise<LogBlocksMigrationView> {
    const [state, { rows }] = await Promise.all([
      this.load(),
      // Two counts, so that each can be answered from an index.
      this.db.execute(sql`
        SELECT (SELECT count(*) FROM logs)::int AS total,
          (SELECT count(*) FROM logs WHERE body_block_count IS NULL)::int AS remaining
      `),
    ]);
    const { total, remaining } = (
      rows as { total: number; remaining: number }[]
    )[0];
    // A failed body may have been deleted or uploaded again since the last pass.
    const failed = Math.min(state.failed, remaining);
    return {
      moved: total - remaining,
      remaining,
      failed,
      lastError: failed > 0 ? state.lastError : null,
      finishedAt: remaining === 0 ? state.finishedAt : null,
    };
  }
}
