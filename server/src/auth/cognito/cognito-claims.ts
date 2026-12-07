/** A local part, one `@`, a domain with no spaces — enough to key an account on. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;
/** Printable ASCII only: a homoglyph or a fullwidth `@` can never key an account (FR-11). */
const ASCII_EMAIL = /^[\x21-\x7e]+$/;

function claimString(claims: Record<string, unknown>, name: string): string {
  const value = claims[name];
  return typeof value === 'string' ? value.trim() : '';
}

/** Cognito sends `email_verified` as a boolean for native users and as `"true"` for some federated ones. */
function isEmailVerified(claims: Record<string, unknown>): boolean {
  const value = claims['email_verified'];
  return value === true || value === 'true';
}

/** The account email, or why the token has none (server log only). */
export type CognitoEmailResult = { email: string } | { refused: string };

/**
 * The account email of a verified Cognito ID token: the claim named by
 * `COGNITO_EMAIL_CLAIM` (default `email`), trimmed and lower-cased.
 * The standard `email` claim counts only when the token says `email_verified=true` —
 * whether it is the configured claim or the fallback for a custom one
 * (`emailFallback`, `COGNITO_EMAIL_FALLBACK=true`).
 * A missing, non-string, empty, malformed or non-ASCII value is refused
 * (sign-in refused with `oauthError=email`).
 * `cognito:username` is never consulted: it is a provider subject, not an email.
 */
export function extractCognitoEmail(
  claims: Record<string, unknown>,
  emailClaim: string,
  emailFallback: boolean,
): CognitoEmailResult {
  if (
    emailClaim === 'email' &&
    claimString(claims, 'email') !== '' &&
    !isEmailVerified(claims)
  ) {
    return { refused: 'ID token email is not verified' };
  }
  let candidate = claimString(claims, emailClaim);
  if (candidate === '') {
    if (!emailFallback) {
      return {
        refused: `ID token has no usable ${emailClaim} claim (COGNITO_EMAIL_FALLBACK is off)`,
      };
    }
    if (!isEmailVerified(claims)) {
      return {
        refused: `ID token has no usable ${emailClaim} claim and its email is not verified`,
      };
    }
    candidate = claimString(claims, 'email');
  }
  const email = candidate.toLowerCase();
  if (!ASCII_EMAIL.test(email)) {
    return email === ''
      ? { refused: `ID token has no usable ${emailClaim} or email claim` }
      : { refused: 'email claim is not ASCII' };
  }
  if (!EMAIL_SHAPE.test(email)) {
    return { refused: 'email claim is not an email address' };
  }
  return { email };
}

/**
 * The display name of a verified Cognito ID token: the values of `nameClaims`
 * (`COGNITO_NAME_CLAIMS`, default the standard OIDC `given_name`, `family_name`),
 * each trimmed, empty ones dropped, joined with ' '; else `name`. Empty string
 * when the token carries neither — the caller then keeps whatever name is stored.
 */
export function extractCognitoDisplayName(
  claims: Record<string, unknown>,
  nameClaims: readonly string[],
): string {
  const parts = nameClaims
    .map((claim) => claimString(claims, claim))
    .filter(Boolean);
  if (parts.length > 0) return parts.join(' ');
  return claimString(claims, 'name');
}
