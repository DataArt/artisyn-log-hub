import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lt, sum } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { patUsageHourly } from '../database/schema';
import { sessionRetentionDays } from '../sessions/session-retention-days';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface PatUsageCounts {
  /** All requests with a known token, refused ones included. */
  requests: number;
  /** The part of `requests` answered 401, 403 or 429 because of the token rules. */
  refused: number;
}

export interface PatUsageBucket extends PatUsageCounts {
  /** Start of the hour (UTC), ISO 8601. */
  hour: string;
}

export interface PatUsageReport {
  /**
   * Start of the hour from which requests are counted, ISO 8601. Later than the requested `from`
   * when that is older than the data retention period.
   */
  from: string;
  /** As requested, ISO 8601. The hour it falls into is counted whole. */
  to: string;
  /** Oldest first; hours without requests are left out. */
  buckets: PatUsageBucket[];
  /** Sums of `buckets`. */
  totals: PatUsageCounts;
}

export interface PatUsageQuery {
  from: Date;
  to: Date;
  userId?: number;
  tokenId?: number;
}

/** Reads the hourly usage counts that `PatUsageService` writes. */
@Injectable()
export class PatUsageReportService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async report(query: PatUsageQuery): Promise<PatUsageReport> {
    const { to, userId, tokenId } = query;
    const oldest = Math.max(0, Date.now() - sessionRetentionDays() * DAY_MS);
    const start = Math.max(query.from.getTime(), oldest);
    const from = new Date(start - (start % HOUR_MS));
    const { hour, requestCount, refusedCount } = patUsageHourly;
    const rows = await this.db
      .select({
        hour,
        requests: sum(requestCount).mapWith(Number),
        refused: sum(refusedCount).mapWith(Number),
      })
      .from(patUsageHourly)
      .where(
        and(
          gte(hour, from),
          lt(hour, to),
          userId === undefined ? undefined : eq(patUsageHourly.userId, userId),
          tokenId === undefined
            ? undefined
            : eq(patUsageHourly.tokenId, tokenId),
        ),
      )
      .groupBy(hour)
      .orderBy(asc(hour));
    const totals = { requests: 0, refused: 0 };
    for (const row of rows) {
      totals.requests += row.requests;
      totals.refused += row.refused;
    }
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      buckets: rows.map((row) => ({ ...row, hour: row.hour.toISOString() })),
      totals,
    };
  }
}
