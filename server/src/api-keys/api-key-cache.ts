import { createHash } from 'node:crypto';
import { resolveLimit } from '../common/secure-config';
import type { ApiKeyKind } from '../database/schema';

/** What a cache hit needs to authorize a request without re-running argon2. */
export interface ApiKeyCacheEntry {
  keyId: number;
  userId: number;
  /** `api_keys.kind`: only a `vscode` key signs a request in as its owner (Bearer). */
  kind: ApiKeyKind;
  expiresAt: Date | null;
  /** Epoch ms of the last DB check of the key row (full validation or FR-16 re-check). */
  checkedAt: number;
}

export const API_KEY_CACHE_MAX_ENTRIES = 256;

/**
 * Per-process LRU of validated API keys, keyed by the hex SHA-256 of the raw
 * key (the raw key itself is never stored). A `Map` keeps insertion order, so
 * re-inserting on `get` makes the first key the least recently used one.
 *
 * Module-scoped singleton outside DI (the `workerStatsReporter` precedent):
 * `ApiKeysService`, `AccountDeletionService` and the cluster IPC listener all
 * share it without extra module wiring.
 */
export class ApiKeyCache {
  private readonly entries = new Map<string, ApiKeyCacheEntry>();
  private ttlMs: number | null = null;

  constructor(private readonly maxEntries = API_KEY_CACHE_MAX_ENTRIES) {}

  /**
   * FR-16: an entry older than `API_KEY_CACHE_TTL_SECONDS` must have its key row re-checked
   * (deleted, expiry, owner disabled) before it authorizes another request. This bounds how long
   * a revocation made on another ECS task — which the per-task IPC cannot reach — keeps working.
   * Resolved on first use (after the env is loaded) and then cached.
   */
  isStale(entry: ApiKeyCacheEntry, now = Date.now()): boolean {
    this.ttlMs ??= resolveLimit('API_KEY_CACHE_TTL_SECONDS') * 1000;
    return now - entry.checkedAt >= this.ttlMs;
  }

  static hashKey(rawKey: string): string {
    return createHash('sha256').update(rawKey).digest('hex');
  }

  get(rawKey: string): ApiKeyCacheEntry | undefined {
    const hash = ApiKeyCache.hashKey(rawKey);
    const entry = this.entries.get(hash);
    if (entry === undefined) return undefined;
    this.entries.delete(hash);
    this.entries.set(hash, entry);
    return entry;
  }

  set(rawKey: string, entry: ApiKeyCacheEntry): void {
    const hash = ApiKeyCache.hashKey(rawKey);
    this.entries.delete(hash);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
    this.entries.set(hash, entry);
  }

  deleteByKeyId(keyId: number): void {
    for (const [hash, entry] of this.entries) {
      if (entry.keyId === keyId) this.entries.delete(hash);
    }
  }

  deleteByUserId(userId: number): void {
    for (const [hash, entry] of this.entries) {
      if (entry.userId === userId) this.entries.delete(hash);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }

  /** The stored map keys (SHA-256 hex digests) — for tests. */
  keys(): string[] {
    return [...this.entries.keys()];
  }
}

export const apiKeyCache = new ApiKeyCache();
