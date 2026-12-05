import { KNOWN_INSECURE_SECRETS } from '../../common/known-secrets';
import { parseSecureFlag } from '../../common/secure-config';

/**
 * The `REQUIRE_SECURE_CONFIG=true` startup gate (FR-14, plus FR-34's "providers required in
 * cognito-oauth"). Pure over an env record; `enforceSecureConfig` throws one Error listing every
 * failed rule, one line each. Without the flag nothing is checked and startup is unchanged.
 *
 * Runs from `app.module.ts` before `validateAuthStartupConfig`, which would otherwise default an
 * unset `AUTH_MODE` to `password` and hide rule 1. Rules and worked examples:
 * `docs/knowledgebase/algorithms/secure-config-gate.md`.
 */

type Env = Record<string, string | undefined>;

/** Shortest `SESSION_SECRET` accepted in public mode. */
export const MIN_SESSION_SECRET_LENGTH = 32;

/**
 * `COGNITO_ALLOWED_PROVIDERS` as a list: split on `,`, entries trimmed, empty entries dropped.
 * Case is kept (Cognito IdP names are case-sensitive).
 */
export function parseCognitoAllowedProviders(
  raw: string | undefined,
): string[] {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Every failed rule's message, in rule order; empty when the config passes or the flag is off. */
export function checkSecureConfig(env: Env): string[] {
  const flag = parseSecureFlag(env.REQUIRE_SECURE_CONFIG);
  if (flag === null) {
    return [
      `REQUIRE_SECURE_CONFIG must be true or false, got: ${env.REQUIRE_SECURE_CONFIG}`,
    ];
  }
  if (!flag) return [];

  const errors: string[] = [];

  const authMode = (env.AUTH_MODE ?? '').trim();
  if (authMode === '' || authMode === 'none') {
    errors.push(
      `AUTH_MODE must be set to a mode with sign-in (unset falls back to open password sign-up, none has no sign-in), got: ${authMode === '' ? '<unset>' : 'none'}`,
    );
  }

  if ((env.COOKIE_SECURE ?? '').trim().toLowerCase() === 'false') {
    errors.push(
      'COOKIE_SECURE=false sends the session cookie over plain http; unset it or set it to true',
    );
  }

  const secret = env.SESSION_SECRET;
  if (secret !== undefined && secret.trim() !== '') {
    if (KNOWN_INSECURE_SECRETS.includes(secret)) {
      errors.push(
        'SESSION_SECRET is a publicly known value; set a unique random value of at least 32 characters, or unset it to use a generated one',
      );
    } else if (secret.length < MIN_SESSION_SECRET_LENGTH) {
      errors.push(
        `SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters, got: ${secret.length}`,
      );
    }
  }

  const baseUrl = (env.PUBLIC_BASE_URL ?? '').trim();
  if (!isHttpsUrl(baseUrl)) {
    errors.push(
      `PUBLIC_BASE_URL must be an absolute https URL, got: ${baseUrl === '' ? '<unset>' : baseUrl}`,
    );
  }

  if (
    authMode === 'cognito-oauth' &&
    parseCognitoAllowedProviders(env.COGNITO_ALLOWED_PROVIDERS).length === 0
  ) {
    errors.push(
      'COGNITO_ALLOWED_PROVIDERS must list the Cognito identity providers allowed to sign in (e.g. DataArt) for AUTH_MODE=cognito-oauth',
    );
  }

  return errors;
}

/** Throws one Error naming every failed rule; a no-op when the config passes. */
export function enforceSecureConfig(env: Env = process.env): void {
  const errors = checkSecureConfig(env);
  if (errors.length === 0) return;
  throw new Error(
    `REQUIRE_SECURE_CONFIG refuses to start (${errors.length} failed rule${errors.length === 1 ? '' : 's'}):\n${errors
      .map((message) => `  - ${message}`)
      .join('\n')}`,
  );
}
