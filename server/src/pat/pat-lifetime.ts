import { lte, sql, type SQL } from 'drizzle-orm';
import { personalAccessTokens } from '../database/schema';

const DAY_MS = 86_400_000;
/** The last instant a `Date` can hold: a huge maximum lifetime must not become an invalid date. */
const MAX_DATE_MS = 8.64e15;

/**
 * When a token stops working: the earlier of its own expiry and its creation plus the maximum
 * lifetime in force; null = never. Never stored, so raising the maximum revives a token.
 */
export function effectivePatExpiry(
  token: { createdAt: Date; expiresAt: Date | null },
  maxLifetimeDays: number | null,
): Date | null {
  if (maxLifetimeDays === null) return token.expiresAt;
  const longest = token.createdAt.getTime() + maxLifetimeDays * DAY_MS;
  return new Date(
    Math.min(token.expiresAt?.getTime() ?? MAX_DATE_MS, longest, MAX_DATE_MS),
  );
}

/** The SQL twin of {@link effectivePatExpiry}: true when the token has expired by now, never NULL. */
export function isPatExpiredSql(maxLifetimeDays: number | null): SQL<boolean> {
  const { createdAt, expiresAt } = personalAccessTokens;
  const own = sql`COALESCE(${expiresAt} <= now(), false)`;
  if (maxLifetimeDays === null) return sql<boolean>`(${own})`;
  // Not before 1970: a huge maximum must stay inside the range of timestamptz.
  const oldest = new Date(Math.max(0, Date.now() - maxLifetimeDays * DAY_MS));
  return sql<boolean>`(${own} OR ${lte(createdAt, oldest)})`;
}
