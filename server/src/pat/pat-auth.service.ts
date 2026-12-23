import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { partBMatches } from '../api-keys/api-key.util';
import { isUnprovenInStrictManaged } from '../auth/session.serializer';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  personalAccessTokens,
  serverSettings,
  users,
} from '../database/schema';
import { comparePassword } from '../utils/password-hash';
import { effectivePatExpiry } from './pat-lifetime';
import {
  DEFAULT_PAT_SETTING,
  PAT_SETTING_KEY,
  resolvePatPolicy,
  type PatSetting,
} from './pat-policy.service';
import { parsePat } from './pat-token';

/**
 * Why a token whose secret matched is refused: the `error` code of the 401. `pat_invalid` = its
 * owner may not use Log Hub at all; the caller must not learn that the token exists.
 */
export type PatRefusal =
  | 'pat_invalid'
  | 'pat_revoked'
  | 'pat_expired'
  | 'pat_disabled'
  | 'pat_user_not_allowed';

export interface VerifiedPat {
  tokenId: number;
  user: typeof users.$inferSelect;
  /** Null when the token may be used now. */
  refusal: PatRefusal | null;
}

const VERIFIED_CACHE_MAX_ENTRIES = 1000;

/** Checks presented personal access tokens. */
@Injectable()
export class PatAuthService {
  /**
   * SHA-256 of a presented token → the argon2 hash it matched. Only that comparison is remembered:
   * everything that can change is read from the DB, so a change counts in every worker at once.
   */
  private readonly verified = new Map<string, string>();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** One query per call. Null when the token is unknown. */
  async verify(raw: string): Promise<VerifiedPat | null> {
    const parsed = parsePat(raw);
    if (parsed === null) return null;
    const [row] = await this.db
      .select({
        token: personalAccessTokens,
        user: users,
        setting: serverSettings.value,
      })
      .from(personalAccessTokens)
      .innerJoin(users, eq(users.id, personalAccessTokens.userId))
      .leftJoin(serverSettings, eq(serverSettings.key, PAT_SETTING_KEY))
      .where(eq(personalAccessTokens.slug, parsed.slug));
    if (!row) return null;
    const { token, user } = row;
    if (
      !partBMatches(parsed.partB, token.partBSalt, token.partBHash) ||
      !(await this.partAMatches(raw, parsed.partA, token.partAHash))
    ) {
      return null;
    }
    const setting = (row.setting as PatSetting | null) ?? DEFAULT_PAT_SETTING;
    return {
      tokenId: token.id,
      user,
      refusal: refusalOf(token, user, setting),
    };
  }

  private async partAMatches(
    raw: string,
    partA: string,
    storedHash: string,
  ): Promise<boolean> {
    const digest = createHash('sha256').update(raw).digest('hex');
    if (this.verified.get(digest) === storedHash) return true;
    if (!(await comparePassword(partA, storedHash))) return false;
    if (this.verified.size >= VERIFIED_CACHE_MAX_ENTRIES) {
      const [oldest] = this.verified.keys();
      this.verified.delete(oldest);
    }
    this.verified.set(digest, storedHash);
    return true;
  }
}

/** After the owner, the token's own state comes first: it stays when an admin turns PATs back on. */
function refusalOf(
  token: typeof personalAccessTokens.$inferSelect,
  user: typeof users.$inferSelect,
  setting: PatSetting,
): PatRefusal | null {
  // The rules of `SessionSerializer`.
  if (user.disabledAt !== null || isUnprovenInStrictManaged(user)) {
    return 'pat_invalid';
  }
  if (token.revokedAt !== null) return 'pat_revoked';
  const policy = resolvePatPolicy(setting);
  const expiry = effectivePatExpiry(token, policy.maxLifetimeDays);
  if (expiry !== null && expiry.getTime() <= Date.now()) return 'pat_expired';
  if (!policy.enabled) return 'pat_disabled';
  if (!user.patAllowed) return 'pat_user_not_allowed';
  return null;
}
