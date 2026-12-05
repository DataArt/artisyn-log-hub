import { resolveLimit } from './secure-config';

/**
 * Body-size limit for the log-ingest routes, in the two shapes the code needs:
 * an express `limit` string (e.g. `'2500mb'`) and a raw byte count.
 *
 * `LOGS_MAX_BODY_MB` (resolved through `secure-config.ts`: default 2500, 64 in public mode,
 * clamped to 1…2500) counts INFLATED bytes (FR-8): a gzip body is cut off with 413 once its
 * inflated output passes it. A test stand (the scenario stand pins `2`) can use a small fixture
 * value — exercising the real over/under-limit behaviour without allocating a multi-GB body in a
 * test (V8 caps a single JS string around ~512MB, well under the production default).
 */

/** Express/body-parser `limit` option, e.g. `'2500mb'`. */
export function getLogsBodyLimit(): string {
  return `${resolveLimit('LOGS_MAX_BODY_MB')}mb`;
}

/**
 * Same limit as {@link getLogsBodyLimit}, in bytes — for code that enforces the limit itself
 * (the ingest inflater bounds both the compressed request and the inflated output with it).
 */
export function getLogsBodyLimitBytes(): number {
  return resolveLimit('LOGS_MAX_BODY_MB') * 1024 * 1024;
}

/**
 * FR-8: the largest inflated/compressed ratio of a gzip ingest body (`LOGS_MAX_GZIP_RATIO`,
 * default 100, clamped to 20…1032), enforced only once the inflated output has passed
 * {@link GZIP_RATIO_ENFORCED_AFTER_BYTES}.
 */
export function getLogsMaxGzipRatio(): number {
  return resolveLimit('LOGS_MAX_GZIP_RATIO');
}

/**
 * The ratio cap applies past 16 MiB inflated: a current hook may legitimately send a 16 MiB
 * slice in a 128 KiB request (128:1) when the content compresses that well, and no current hook
 * request goes past this point (task research `ingest-limits.md`).
 */
export const GZIP_RATIO_ENFORCED_AFTER_BYTES = 16 * 1024 * 1024;
