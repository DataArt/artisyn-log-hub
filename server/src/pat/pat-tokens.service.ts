import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull, lt, not, sql } from 'drizzle-orm';
import { issueApiKey } from '../api-keys/api-key.util';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { personalAccessTokens, users } from '../database/schema';
import { effectivePatExpiry, isPatExpiredSql } from './pat-lifetime';
import { PatPolicyService, type PatPolicy } from './pat-policy.service';
import { PAT_PREFIX } from './pat-token';

export const PAT_STATUSES = ['active', 'expired', 'revoked'] as const;
export type PatStatus = (typeof PAT_STATUSES)[number];

/** A personal access token without its value, which is shown only when the token is created. */
export interface PatInfo {
  id: number;
  name: string;
  /** Public part of the token value, right after `lhp_`; it tells the user's tokens apart. */
  slug: string;
  /** ISO 8601. */
  createdAt: string;
  /**
   * When the token stops working, ISO 8601: the earlier of the expiry chosen by the user and the
   * end of the maximum lifetime now in force, so it moves when an admin changes the maximum.
   * Null = never.
   */
  expiresAt: string | null;
  /**
   * Time of the latest request with the token, refused ones included, ISO 8601; up to a minute
   * late. Null = never used.
   */
  lastUsedAt: string | null;
  /** When the owner or an admin revoked the token, ISO 8601; null = not revoked. */
  revokedAt: string | null;
  /**
   * `revoked` wins over `expired`. An `active` token is still refused while tokens are off on the
   * server or not allowed for its owner.
   */
  status: PatStatus;
}

export interface CreatedPat extends PatInfo {
  /** The token value for `Authorization: Bearer`. It is not stored and cannot be read again. */
  token: string;
}

/**
 * Whether the user can create and use tokens, and if not, why: `disabled_by_env` = forced off by
 * the server environment, `disabled` = turned off by an admin, `user_not_allowed` = on, but not
 * allowed for this user.
 */
export type PatAvailabilityState =
  | 'available'
  | 'disabled_by_env'
  | 'disabled'
  | 'user_not_allowed';

export interface UserPats {
  availability: {
    state: PatAvailabilityState;
    /** Longest life of a token in days, counted from its creation; null = no maximum. */
    maxLifetimeDays: number | null;
  };
  /** The user's tokens, newest first; revoked and expired ones stay for the retention period. */
  tokens: PatInfo[];
}

export interface AdminPat extends PatInfo {
  /** Id of the owner. */
  userId: number;
  userEmail: string;
  /** Whether an admin allows the owner to use tokens; `false` = the token is refused. */
  userAllowed: boolean;
}

export interface AdminPatPage {
  /** Newest first. */
  tokens: AdminPat[];
  /** Pass it as `cursor` to get the next page; null on the last page. */
  nextCursor: string | null;
}

export interface AdminPatQuery {
  userId?: number;
  status?: PatStatus;
  /** Only tokens with a smaller id. */
  beforeId?: number;
  limit: number;
}

type TokenRow = typeof personalAccessTokens.$inferSelect;

function toInfo(row: TokenRow, expired: boolean, policy: PatPolicy): PatInfo {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt.toISOString(),
    expiresAt:
      effectivePatExpiry(row, policy.maxLifetimeDays)?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    status: row.revokedAt ? 'revoked' : expired ? 'expired' : 'active',
  };
}

function availabilityOf(
  policy: PatPolicy,
  userAllowed: boolean,
): PatAvailabilityState {
  if (policy.forcedOff) return 'disabled_by_env';
  if (!policy.enabled) return 'disabled';
  return userAllowed ? 'available' : 'user_not_allowed';
}

/** Creates, lists and revokes personal access tokens, for their owners and for admins. */
@Injectable()
export class PatTokensService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly policy: PatPolicyService,
  ) {}

  async listOwn(userId: number): Promise<UserPats> {
    const policy = await this.policy.current();
    const userAllowed = await this.isUserAllowed(userId);
    const rows = await this.db
      .select({
        token: personalAccessTokens,
        expired: isPatExpiredSql(policy.maxLifetimeDays),
      })
      .from(personalAccessTokens)
      .where(eq(personalAccessTokens.userId, userId))
      .orderBy(desc(personalAccessTokens.id));
    return {
      availability: {
        state: availabilityOf(policy, userAllowed),
        maxLifetimeDays: policy.maxLifetimeDays,
      },
      tokens: rows.map((row) => toInfo(row.token, row.expired, policy)),
    };
  }

  async create(
    userId: number,
    name: string,
    expiresAt: Date | null,
  ): Promise<CreatedPat> {
    const policy = await this.policy.current();
    const state = availabilityOf(policy, await this.isUserAllowed(userId));
    if (state === 'user_not_allowed') {
      throw new ForbiddenException({
        error: 'pat_user_not_allowed',
        message: 'An admin has not allowed personal access tokens for you',
      });
    }
    if (state !== 'available') {
      throw new ForbiddenException({
        error: 'pat_disabled',
        message: 'Personal access tokens are turned off on this server',
      });
    }

    const createdAt = new Date();
    if (expiresAt !== null && expiresAt <= createdAt) {
      throw new BadRequestException({
        error: 'expiry_in_past',
        message: 'expiresAt must be in the future',
      });
    }
    const latest = effectivePatExpiry(
      { createdAt, expiresAt: null },
      policy.maxLifetimeDays,
    );
    if (latest !== null && (expiresAt === null || expiresAt > latest)) {
      throw new BadRequestException({
        error: 'pat_lifetime_exceeded',
        message: `A token can live at most ${policy.maxLifetimeDays} days on this server`,
      });
    }

    const issued = await issueApiKey();
    // Only a taken name is skipped: the unique index covers the tokens that are not revoked.
    const [row] = await this.db
      .insert(personalAccessTokens)
      .values({
        userId,
        name: name.trim(),
        slug: issued.slug,
        partAHash: issued.keyHash,
        partBHash: issued.partBHash,
        partBSalt: issued.partBSalt,
        createdAt,
        expiresAt,
      })
      .onConflictDoNothing({
        target: [personalAccessTokens.userId, personalAccessTokens.name],
        where: isNull(personalAccessTokens.revokedAt),
      })
      .returning();
    if (!row) {
      throw new ConflictException({
        error: 'pat_name_taken',
        message: 'You already have a personal access token with this name',
      });
    }
    return {
      ...toInfo(row, false, policy),
      token: `${PAT_PREFIX}${issued.key}`,
    };
  }

  /**
   * Revokes a token, only of `ownerId` when it is given; an already revoked one keeps its date.
   * The next request with the token is refused in every worker.
   */
  async revoke(id: number, ownerId?: number): Promise<void> {
    const revoked = await this.db
      .update(personalAccessTokens)
      .set({
        revokedAt: sql`COALESCE(${personalAccessTokens.revokedAt}, now())`,
      })
      .where(
        and(
          eq(personalAccessTokens.id, id),
          ownerId === undefined
            ? undefined
            : eq(personalAccessTokens.userId, ownerId),
        ),
      )
      .returning({ id: personalAccessTokens.id });
    if (revoked.length === 0) {
      throw new NotFoundException('Personal access token not found');
    }
  }

  async listAll(query: AdminPatQuery): Promise<AdminPatPage> {
    const { userId, status, beforeId, limit } = query;
    const policy = await this.policy.current();
    const expired = isPatExpiredSql(policy.maxLifetimeDays);
    const { revokedAt } = personalAccessTokens;
    const statusFilter = {
      active: and(isNull(revokedAt), not(expired)),
      expired: and(isNull(revokedAt), expired),
      revoked: isNotNull(revokedAt),
    };
    // One row more than the page only tells that there is a next page.
    const rows = await this.db
      .select({
        token: personalAccessTokens,
        expired,
        userEmail: users.email,
        userAllowed: users.patAllowed,
      })
      .from(personalAccessTokens)
      .innerJoin(users, eq(users.id, personalAccessTokens.userId))
      .where(
        and(
          userId === undefined
            ? undefined
            : eq(personalAccessTokens.userId, userId),
          status === undefined ? undefined : statusFilter[status],
          beforeId === undefined
            ? undefined
            : lt(personalAccessTokens.id, beforeId),
        ),
      )
      .orderBy(desc(personalAccessTokens.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      tokens: page.map((row) => ({
        ...toInfo(row.token, row.expired, policy),
        userId: row.token.userId,
        userEmail: row.userEmail,
        userAllowed: row.userAllowed,
      })),
      nextCursor:
        rows.length > limit && last !== undefined
          ? String(last.token.id)
          : null,
    };
  }

  async setUserAllowed(userId: number, allowed: boolean): Promise<void> {
    const updated = await this.db
      .update(users)
      .set({ patAllowed: allowed })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (updated.length === 0) throw new NotFoundException('User not found');
  }

  private async isUserAllowed(userId: number): Promise<boolean> {
    const [user] = await this.db
      .select({ allowed: users.patAllowed })
      .from(users)
      .where(eq(users.id, userId));
    return user?.allowed ?? false;
  }
}
