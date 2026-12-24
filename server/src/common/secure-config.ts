import { parseNonNegativeInt } from './env-int';

/**
 * Public mode and the hardening limits (public-deploy hardening, FR-14 and the env table in the
 * task plan). The single place that reads `REQUIRE_SECURE_CONFIG` and resolves each limit:
 *
 * 1. an explicit env value (plain positive decimal integer) wins;
 * 2. else the public value when `REQUIRE_SECURE_CONFIG=true`;
 * 3. else the default, which changes nothing for an existing install;
 * 4. then the result is clamped to the limit's range.
 *
 * An explicit `0`, or any value that is not a plain integer, is ignored (step 1 falls through).
 * Rules and worked examples: `docs/knowledgebase/algorithms/secure-config-gate.md`.
 *
 * Read at call time, so specs and stands can change the env between calls; callers on a hot path
 * cache the result themselves.
 */

/** Static description of one limit in the env table. */
export interface LimitSpec {
  /** Value for an install that sets neither the var nor `REQUIRE_SECURE_CONFIG`. */
  readonly default: number;
  /** Value under `REQUIRE_SECURE_CONFIG=true` when the var is not set. */
  readonly public: number;
  readonly min: number;
  readonly max: number;
}

export const LIMITS = {
  /** FR-8: inflated ingest body limit, MiB. */
  LOGS_MAX_BODY_MB: {
    default: 2500,
    public: 128,
    min: 1,
    max: 2500,
  },
  /** FR-8: inflated/compressed ratio cap, enforced past 16 MiB inflated. */
  LOGS_MAX_GZIP_RATIO: {
    default: 100,
    public: 100,
    min: 20,
    max: 1032,
  },
  /**
   * Longest line of an uploaded log, MiB. The maximum stays below the 256 MB that PostgreSQL
   * allows for the items of one `jsonb` array.
   */
  LOGS_MAX_LINE_MB: {
    default: 16,
    public: 16,
    min: 1,
    max: 200,
  },
  /** FR-29: failed key attempts per source per 10-minute window. */
  API_KEY_FAIL_LIMIT: {
    default: 30,
    public: 30,
    min: 5,
    max: 10000,
  },
  /** FR-16: API-key cache entry TTL, seconds. */
  API_KEY_CACHE_TTL_SECONDS: {
    default: 60,
    public: 60,
    min: 5,
    max: 600,
  },
  /** FR-33: tracked source keys per worker. */
  RATE_TRACKER_MAX_SOURCES: {
    default: 10000,
    public: 10000,
    min: 100,
    max: 1000000,
  },
  /** FR-32: size at which the daily app log file rotates, MiB. */
  LOG_FILE_MAX_MB: {
    default: 50,
    public: 50,
    min: 1,
    max: 1024,
  },
  /** Simultaneous requests with valid personal access tokens per worker; a breakage guard. */
  PAT_MAX_CONCURRENT_REQUESTS: {
    default: 1000,
    public: 1000,
    min: 1,
    max: 100000,
  },
} as const satisfies Record<string, LimitSpec>;

export type LimitName = keyof typeof LIMITS;

export const LIMIT_NAMES = Object.keys(LIMITS) as LimitName[];

type Env = Record<string, string | undefined>;

/** Accepted spellings of the `REQUIRE_SECURE_CONFIG` flag; blank/unset is `false`. */
export function parseSecureFlag(raw: string | undefined): boolean | null {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '' || value === 'false') return false;
  if (value === 'true') return true;
  return null;
}

/**
 * True only for `REQUIRE_SECURE_CONFIG=true` (any case, surrounding spaces ignored). An
 * unrecognised value is `false` here; the startup gate refuses it, so a running server never has
 * one.
 */
export function isSecureMode(env: Env = process.env): boolean {
  return parseSecureFlag(env.REQUIRE_SECURE_CONFIG) === true;
}

function clamp(value: number, spec: LimitSpec): number {
  return Math.min(spec.max, Math.max(spec.min, value));
}

/** The explicit value of a limit's env var, or `null` when it is unset or not usable. */
function explicitValue(name: LimitName, env: Env): number | null {
  const parsed = parseNonNegativeInt(env[name]);
  if (parsed === null || parsed === 0) return null;
  return parsed;
}

/** The effective value of a limit. */
export function resolveLimit(name: LimitName, env: Env = process.env): number {
  const spec: LimitSpec = LIMITS[name];
  const explicit = explicitValue(name, env);
  if (explicit !== null) return clamp(explicit, spec);
  return clamp(isSecureMode(env) ? spec.public : spec.default, spec);
}

/**
 * One warning per limit var that is set but not used as written: ignored (not a plain integer,
 * or `0`) or clamped. Logged once at startup so an operator sees the fix instead of a silently
 * different value.
 */
export function limitWarnings(env: Env = process.env): string[] {
  const warnings: string[] = [];
  for (const name of LIMIT_NAMES) {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') continue;
    const spec: LimitSpec = LIMITS[name];
    const explicit = explicitValue(name, env);
    const range = `${spec.min}…${spec.max}`;
    if (explicit === null) {
      warnings.push(
        `${name}=${raw} ignored (expected an integer ${range}); using ${resolveLimit(name, env)}`,
      );
    } else if (clamp(explicit, spec) !== explicit) {
      warnings.push(
        `${name}=${raw} is outside ${range}; clamped to ${clamp(explicit, spec)}`,
      );
    }
  }
  return warnings;
}
