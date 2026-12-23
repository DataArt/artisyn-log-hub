import { parseNonNegativeInt } from '../common/env-int';

/**
 * The environment limits on personal access tokens (PATs). They win over the admin's settings.
 * Read at call time. `PAT_MAX_CONCURRENT_REQUESTS` is a limit in `common/secure-config.ts`.
 */

type Env = Record<string, string | undefined>;

export const PAT_MAX_LIFETIME_DAYS_ENV = 'PAT_MAX_LIFETIME_DAYS';

/** True when `PAT_ENABLED=false` (any case, spaces around it ignored). No other value has an effect. */
export function isPatForcedOff(env: Env = process.env): boolean {
  return (env.PAT_ENABLED ?? '').trim().toLowerCase() === 'false';
}

/**
 * `PAT_MAX_LIFETIME_DAYS`, or null when it is unset or blank. Throws on any other value that is not
 * a positive integer: ignoring it would silently lift a security limit. The startup check calls
 * this, so a running server never has an invalid value.
 */
export function patEnvMaxLifetimeDays(env: Env = process.env): number | null {
  const raw = env[PAT_MAX_LIFETIME_DAYS_ENV];
  if (raw === undefined || raw.trim() === '') return null;
  const days = parseNonNegativeInt(raw);
  if (days === null || days === 0) {
    throw new Error(
      `${PAT_MAX_LIFETIME_DAYS_ENV} environment variable must be a positive integer (days), got: ${raw}`,
    );
  }
  return days;
}
