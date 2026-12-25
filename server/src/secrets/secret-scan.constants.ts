/**
 * Constants of the background secret scan (`SecretScanService`, KB `secret-audit.md`).
 */
import { readPositiveIntEnv } from '../common/env-int';

/** Drain period when `SECRET_SCAN_INTERVAL_MS` is unset or invalid. */
export const DEFAULT_SECRET_SCAN_INTERVAL_MS = 30_000;

/** Transcripts claimed per drain pass when `SECRET_SCAN_BATCH` is unset or invalid. */
export const DEFAULT_SECRET_SCAN_BATCH = 20;

/** Time limit of one team or repository pattern, in ms, when `SECRET_PATTERN_TIME_LIMIT_MS` is unset or invalid. */
export const DEFAULT_SECRET_PATTERN_TIME_LIMIT_MS = 50;

/** Logs rows the backfill walks per pass, as a multiple of the scan batch. */
export const SECRET_SCAN_BACKFILL_FACTOR = 50;

/** Lease of one claimed transcript; an expired lease (crashed worker) makes it claimable again. */
export const SECRET_SCAN_LEASE_SECONDS = 600;

/** First retry delay of a failing transcript; doubles per attempt up to the cap. */
export const SECRET_SCAN_RETRY_BASE_SECONDS = 30;

/** Longest retry delay of a failing transcript (it is retried forever, never dropped). */
export const SECRET_SCAN_RETRY_MAX_SECONDS = 6 * 3600;

/** Findings inserted per statement. */
export const SECRET_FINDINGS_INSERT_CHUNK = 500;

/** `SECRET_SCAN_INTERVAL_MS` when it is a positive integer, else the default. */
export function resolveSecretScanIntervalMs(): number {
  return readPositiveIntEnv(
    'SECRET_SCAN_INTERVAL_MS',
    DEFAULT_SECRET_SCAN_INTERVAL_MS,
  );
}

/** `SECRET_PATTERN_TIME_LIMIT_MS` when it is a positive integer, else the default. */
export function resolveSecretPatternTimeLimitMs(): number {
  return readPositiveIntEnv(
    'SECRET_PATTERN_TIME_LIMIT_MS',
    DEFAULT_SECRET_PATTERN_TIME_LIMIT_MS,
  );
}

/** `SECRET_SCAN_BATCH` when it is a positive integer, else the default. */
export function resolveSecretScanBatch(): number {
  return readPositiveIntEnv('SECRET_SCAN_BATCH', DEFAULT_SECRET_SCAN_BATCH);
}

/** Retry delay after `attempts` failures (1 = first failure). */
export function secretScanRetryDelaySeconds(attempts: number): number {
  const exp = Math.min(Math.max(attempts - 1, 0), 20);
  return Math.min(
    SECRET_SCAN_RETRY_BASE_SECONDS * 2 ** exp,
    SECRET_SCAN_RETRY_MAX_SECONDS,
  );
}
