import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { comparePassword } from '../utils/password-hash';
import { and, asc, eq, gt } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { runInTransaction } from '../database/ambient-transaction';
import { DRIZZLE } from '../database/database.constants';
import * as schema from '../database/schema';
import { isUniqueViolation } from '../database/unique-violation';
import { invalidateApiKeyCache } from '../cluster/api-key-cache-ipc';
import { requestSourceKey } from '../common/bounded-counter';
import { TooManyRequestsException } from '../auth/exceptions/too-many-requests.exception';
import { apiKeyCache, ApiKeyCacheEntry } from './api-key-cache';
import { apiKeyFailThrottle } from './api-key-fail-throttle';
import { issueApiKey, parseApiKey, partBMatches } from './api-key.util';

const PUBLIC_COLUMNS = {
  id: schema.apiKeys.id,
  name: schema.apiKeys.name,
  slug: schema.apiKeys.slug,
  createdAt: schema.apiKeys.createdAt,
  expiresAt: schema.apiKeys.expiresAt,
  formatVersion: schema.apiKeys.formatVersion,
  kind: schema.apiKeys.kind,
};

/** An API key without its hashes. */
export interface ApiKeyRow {
  id: number;
  name: string;
  slug: string;
  createdAt: Date;
  expiresAt: Date | null;
  formatVersion: number;
  kind: schema.ApiKeyKind;
}

function toPublic(row: ApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    created_at: row.createdAt,
    expires_at: row.expiresAt ?? null,
    formatVersion: row.formatVersion === 2 ? (2 as const) : (1 as const),
    kind: row.kind,
  };
}

function isExpired(expiresAt: Date | null, now = new Date()): boolean {
  return expiresAt !== null && now >= expiresAt;
}

@Injectable()
export class ApiKeysService {
  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase<typeof schema>,
  ) {}

  async listByUser(userId: number) {
    const rows = await this.db
      .select(PUBLIC_COLUMNS)
      .from(schema.apiKeys)
      .where(eq(schema.apiKeys.userId, userId));
    return rows.map(toPublic);
  }

  async create(
    userId: number,
    name: string,
    expiresAt?: string,
    kind: schema.ApiKeyKind = 'hook',
  ) {
    if (await this.findByName(userId, name)) {
      throw new ConflictException('API key name already exists');
    }

    // Two creates with one name can both pass the check above: the unique (user_id, name)
    // index then refuses the second, answered as the same conflict, not a 500.
    const { key, ...row } = await this.issue(
      userId,
      name,
      expiresAt ? new Date(expiresAt) : null,
      kind,
    ).catch((err: unknown) => {
      if (isUniqueViolation(err)) {
        throw new ConflictException('API key name already exists');
      }
      throw err;
    });
    return { ...toPublic(row), key };
  }

  /** Stores a new key and returns it with its value. A taken name is a raw unique violation. */
  async issue(
    userId: number,
    name: string,
    expiresAt: Date | null,
    kind: schema.ApiKeyKind = 'hook',
  ): Promise<ApiKeyRow & { key: string }> {
    const issued = await issueApiKey();
    const [row] = await this.db
      .insert(schema.apiKeys)
      .values({
        userId,
        name,
        slug: issued.slug,
        keyHash: issued.keyHash,
        formatVersion: issued.formatVersion,
        partBHash: issued.partBHash,
        partBSalt: issued.partBSalt,
        expiresAt,
        kind,
      })
      .returning(PUBLIC_COLUMNS);
    return { ...row, key: issued.key };
  }

  /** The user's key of this name, of either kind: names are unique across both. */
  async findByName(userId: number, name: string): Promise<ApiKeyRow | null> {
    const [row] = await this.db
      .select(PUBLIC_COLUMNS)
      .from(schema.apiKeys)
      .where(
        and(eq(schema.apiKeys.userId, userId), eq(schema.apiKeys.name, name)),
      );
    return row ?? null;
  }

  // The `*HookKey*` methods serve the M2M API. They never see a `vscode` key, which signs its
  // holder in as the user.

  /** The user's hook keys in id order, after `afterId`. */
  async listHookKeys(
    userId: number,
    options: { afterId?: number; limit: number },
  ): Promise<ApiKeyRow[]> {
    const { afterId, limit } = options;
    return this.db
      .select(PUBLIC_COLUMNS)
      .from(schema.apiKeys)
      .where(
        and(
          eq(schema.apiKeys.userId, userId),
          eq(schema.apiKeys.kind, 'hook'),
          afterId === undefined ? undefined : gt(schema.apiKeys.id, afterId),
        ),
      )
      .orderBy(asc(schema.apiKeys.id))
      .limit(limit);
  }

  async findHookKey(userId: number, id: number): Promise<ApiKeyRow | null> {
    const [row] = await this.db
      .select(PUBLIC_COLUMNS)
      .from(schema.apiKeys)
      .where(this.isHookKey(userId, id));
    return row ?? null;
  }

  /**
   * Replaces a hook key by a new one with the same name. The row is replaced too, so the key gets a
   * new id: a cached old value is re-checked by row id only and would survive a changed hash.
   * `null` when the key does not exist, also when a concurrent call has just replaced it.
   */
  async rotateHookKey(
    userId: number,
    id: number,
    expiresAt: Date | null,
  ): Promise<(ApiKeyRow & { key: string }) | null> {
    return runInTransaction(async () => {
      const old = await this.deleteHookKey(userId, id);
      return old === null ? null : this.issue(userId, old.name, expiresAt);
    });
  }

  /** Returns the deleted key, or `null` when the user has no such hook key. */
  async deleteHookKey(userId: number, id: number): Promise<ApiKeyRow | null> {
    const [row] = await this.db
      .delete(schema.apiKeys)
      .where(this.isHookKey(userId, id))
      .returning(PUBLIC_COLUMNS);
    if (!row) return null;
    invalidateApiKeyCache({ keyId: id });
    return row;
  }

  private isHookKey(userId: number, id: number) {
    return and(
      eq(schema.apiKeys.id, id),
      eq(schema.apiKeys.userId, userId),
      eq(schema.apiKeys.kind, 'hook'),
    );
  }

  async update(
    id: number,
    userId: number,
    updates: { name?: string; expires_at?: string | null },
  ) {
    if (updates.name === undefined && updates.expires_at === undefined) {
      throw new BadRequestException(
        'At least one of name or expires_at must be provided',
      );
    }

    const existing = await this.db
      .select()
      .from(schema.apiKeys)
      .where(eq(schema.apiKeys.id, id));

    if (existing.length === 0) {
      throw new NotFoundException('API key not found');
    }

    if (existing[0].userId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    if (updates.name !== undefined) {
      const nameConflict = await this.db
        .select({ id: schema.apiKeys.id })
        .from(schema.apiKeys)
        .where(
          and(
            eq(schema.apiKeys.userId, userId),
            eq(schema.apiKeys.name, updates.name),
          ),
        );
      if (nameConflict.length > 0 && nameConflict[0].id !== id) {
        throw new ConflictException('API key name already exists');
      }
    }

    const setValues: Partial<typeof schema.apiKeys.$inferInsert> = {};
    if (updates.name !== undefined) setValues.name = updates.name;
    if (updates.expires_at !== undefined) {
      setValues.expiresAt = updates.expires_at
        ? new Date(updates.expires_at)
        : null;
    }

    const rows = await this.db
      .update(schema.apiKeys)
      .set(setValues)
      .where(eq(schema.apiKeys.id, id))
      .returning(PUBLIC_COLUMNS);

    if (
      setValues.expiresAt !== undefined &&
      (setValues.expiresAt?.getTime() ?? null) !==
        (existing[0].expiresAt?.getTime() ?? null)
    ) {
      invalidateApiKeyCache({ keyId: id });
    }

    return toPublic(rows[0]);
  }

  async delete(id: number, userId: number) {
    const existing = await this.db
      .select()
      .from(schema.apiKeys)
      .where(eq(schema.apiKeys.id, id));

    if (existing.length === 0) {
      throw new NotFoundException('API key not found');
    }

    if (existing[0].userId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    await this.db.delete(schema.apiKeys).where(eq(schema.apiKeys.id, id));
    invalidateApiKeyCache({ keyId: id });
  }

  /**
   * Authenticates a request by its `x-api-key` header and returns the key owner's id. A presented
   * key that fails validation counts against the source's failed-key budget (FR-29): over
   * `API_KEY_FAIL_LIMIT` in the window the answer is 429 with `Retry-After` instead of 401. A key
   * that validates is never counted and never throttled. A request without a key is a plain 401.
   */
  async authenticateRequest(req: Request): Promise<number> {
    const rawKey = req.headers['x-api-key'];
    if (!rawKey || typeof rawKey !== 'string') {
      throw new UnauthorizedException();
    }
    try {
      return await this.validateApiKey(rawKey);
    } catch (err) {
      if (!(err instanceof UnauthorizedException)) throw err;
      const verdict = apiKeyFailThrottle.recordFailure(requestSourceKey(req));
      if (verdict.throttled) {
        throw new TooManyRequestsException(verdict.retryAfterSeconds, {
          aggregatedLog: true,
        });
      }
      throw err;
    }
  }

  /**
   * Validates a raw key and returns its owner's id, or throws 401.
   *
   * - Cache hit within `API_KEY_CACHE_TTL_SECONDS`: no DB access, only the expiry is checked.
   * - Stale cache hit (FR-16): one row lookup by key id — deleted, expired or owner disabled is
   *   refused — and never a hash compare.
   * - Format 2 (`<slug>-<partA>-<partB>`): rows of that slug and format; the salted SHA3-256 of
   *   `partB` is compared in constant time first, and argon2id of `partA` runs only on a match,
   *   so a guessed key never costs an argon2 run. Both parts must match.
   * - Anything else: the unchanged format-1 check (argon2 of the whole key) against format-1 rows.
   */
  async validateApiKey(rawKey: string): Promise<number> {
    return (await this.validateKey(rawKey)).userId;
  }

  /**
   * A VS Code sign-in token (`Authorization: Bearer`, FR-12 of 2026-12-19-vscode-extension): the
   * same validation as any key, and then only a `vscode` key passes — a hook key, which lives in
   * plain files inside repositories, never signs anyone in to the web UI. Returns the owner's id
   * and the key's id (the extension revokes its own token by it on sign-out).
   */
  async validateVscodeToken(
    rawKey: string,
  ): Promise<{ userId: number; keyId: number }> {
    const key = await this.validateKey(rawKey);
    if (key.kind !== 'vscode') throw new UnauthorizedException();
    return { userId: key.userId, keyId: key.keyId };
  }

  private async validateKey(
    rawKey: string,
  ): Promise<{ userId: number; keyId: number; kind: schema.ApiKeyKind }> {
    if (!rawKey || rawKey.length < 6) {
      throw new UnauthorizedException();
    }

    const cached = apiKeyCache.get(rawKey);
    if (cached) {
      if (apiKeyCache.isStale(cached)) {
        return this.recheckCachedKey(rawKey, cached);
      }
      if (isExpired(cached.expiresAt)) {
        throw new UnauthorizedException();
      }
      return cached;
    }

    const parsed = parseApiKey(rawKey);
    const candidates = await this.db
      .select({
        id: schema.apiKeys.id,
        userId: schema.apiKeys.userId,
        keyHash: schema.apiKeys.keyHash,
        expiresAt: schema.apiKeys.expiresAt,
        partBHash: schema.apiKeys.partBHash,
        partBSalt: schema.apiKeys.partBSalt,
        kind: schema.apiKeys.kind,
        disabledAt: schema.users.disabledAt,
      })
      .from(schema.apiKeys)
      .innerJoin(schema.users, eq(schema.users.id, schema.apiKeys.userId))
      .where(
        and(
          eq(schema.apiKeys.slug, parsed.slug),
          eq(schema.apiKeys.formatVersion, parsed.format),
        ),
      );

    for (const candidate of candidates) {
      let match: boolean;
      if (parsed.format === 2) {
        if (
          candidate.partBHash === null ||
          candidate.partBSalt === null ||
          !partBMatches(parsed.partB, candidate.partBSalt, candidate.partBHash)
        ) {
          continue;
        }
        match = await comparePassword(parsed.partA, candidate.keyHash);
      } else {
        match = await comparePassword(rawKey, candidate.keyHash);
      }
      if (!match) continue;

      if (isExpired(candidate.expiresAt) || candidate.disabledAt !== null) {
        throw new UnauthorizedException();
      }

      const entry = {
        keyId: candidate.id,
        userId: candidate.userId,
        kind: candidate.kind,
        expiresAt: candidate.expiresAt ?? null,
        checkedAt: Date.now(),
      };
      apiKeyCache.set(rawKey, entry);
      return entry;
    }

    throw new UnauthorizedException();
  }

  /** FR-16 re-check of a stale cache entry: a row lookup by key id, no hash compare. */
  private async recheckCachedKey(
    rawKey: string,
    cached: ApiKeyCacheEntry,
  ): Promise<ApiKeyCacheEntry> {
    const [row] = await this.db
      .select({
        userId: schema.apiKeys.userId,
        kind: schema.apiKeys.kind,
        expiresAt: schema.apiKeys.expiresAt,
        disabledAt: schema.users.disabledAt,
      })
      .from(schema.apiKeys)
      .innerJoin(schema.users, eq(schema.users.id, schema.apiKeys.userId))
      .where(eq(schema.apiKeys.id, cached.keyId));

    if (
      !row ||
      row.userId !== cached.userId ||
      row.disabledAt !== null ||
      isExpired(row.expiresAt)
    ) {
      apiKeyCache.deleteByKeyId(cached.keyId);
      throw new UnauthorizedException();
    }

    const entry = {
      keyId: cached.keyId,
      userId: row.userId,
      kind: row.kind,
      expiresAt: row.expiresAt ?? null,
      checkedAt: Date.now(),
    };
    apiKeyCache.set(rawKey, entry);
    return entry;
  }
}
