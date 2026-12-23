import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { serverSettings } from '../database/schema';

/**
 * Installation-wide settings an admin changes at runtime, one JSON value per key.
 * Every read goes to the DB: the server runs several workers, and a cached value
 * would keep an old setting alive in the others.
 */
@Injectable()
export class ServerSettingsService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** The stored value, or `fallback` when the key was never set. */
  async get<T>(key: string, fallback: T): Promise<T> {
    const rows = await this.db
      .select({ value: serverSettings.value })
      .from(serverSettings)
      .where(eq(serverSettings.key, key))
      .limit(1);
    return rows.length > 0 ? (rows[0].value as T) : fallback;
  }

  /** `userId` is who made the change; null when no user did. */
  async set<T extends NonNullable<unknown>>(
    key: string,
    value: T,
    userId: number | null,
  ): Promise<void> {
    await this.db
      .insert(serverSettings)
      .values({ key, value, updatedByUserId: userId })
      .onConflictDoUpdate({
        target: serverSettings.key,
        set: { value, updatedByUserId: userId, updatedAt: sql`now()` },
      });
  }
}
