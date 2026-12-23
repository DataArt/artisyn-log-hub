import { Inject, Injectable } from '@nestjs/common';
import { and, isNull, lt, or, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { patUsageHourly, personalAccessTokens } from '../database/schema';
import { isPatExpiredSql } from './pat-lifetime';
import { PatPolicyService } from './pat-policy.service';

const DAY_MS = 86_400_000;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

/** What the data retention job deletes of personal access tokens. Safe to run in several workers. */
@Injectable()
export class PatRetentionService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly policy: PatPolicyService,
  ) {}

  /**
   * Stamps the tokens that are newly seen expired, and clears the stamp of those that are valid
   * again because the maximum lifetime was raised. Deletion counts from the stamp: counted from the
   * computed expiry, a maximum lowered by mistake would delete old tokens at once.
   */
  async markExpired(): Promise<void> {
    const expired = await this.expiredNow();
    await this.db
      .update(personalAccessTokens)
      .set({ expiredSeenAt: sql`CASE WHEN ${expired} THEN now() END` })
      .where(
        and(
          isNull(personalAccessTokens.revokedAt),
          sql`${expired} = (${personalAccessTokens.expiredSeenAt} IS NULL)`,
        ),
      );
  }

  /**
   * Deletes the tokens revoked, or first seen expired, more than `days` ago, and returns their
   * number. The expiry is checked again, because a stamp may be left over from before the maximum
   * was raised.
   */
  async deleteDeadTokens(days: number): Promise<number> {
    const cutoff = daysAgo(days);
    const result = await this.db
      .delete(personalAccessTokens)
      .where(
        or(
          lt(personalAccessTokens.revokedAt, cutoff),
          and(
            isNull(personalAccessTokens.revokedAt),
            lt(personalAccessTokens.expiredSeenAt, cutoff),
            await this.expiredNow(),
          ),
        ),
      );
    return result.rowCount ?? 0;
  }

  /** Deletes the hourly usage counts older than `days` and returns their number. */
  async deleteOldUsage(days: number): Promise<number> {
    const result = await this.db
      .delete(patUsageHourly)
      .where(lt(patUsageHourly.hour, daysAgo(days)));
    return result.rowCount ?? 0;
  }

  private async expiredNow() {
    return isPatExpiredSql((await this.policy.current()).maxLifetimeDays);
  }
}
