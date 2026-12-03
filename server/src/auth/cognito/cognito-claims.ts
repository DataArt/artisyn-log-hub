/** A local part, one `@`, a domain with no spaces — enough to key an account on. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

function claimString(claims: Record<string, unknown>, name: string): string {
  const value = claims[name];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The account email of a verified Cognito ID token: the claim named by
 * `COGNITO_EMAIL_CLAIM` (default `custom:user.mail`), falling back to `email`;
 * trimmed and lower-cased. A missing, non-string, empty or malformed value
 * yields `null` (sign-in refused with `oauthError=email`).
 * `cognito:username` is never consulted: it is a provider subject, not an email.
 */
export function extractCognitoEmail(
  claims: Record<string, unknown>,
  emailClaim: string,
): string | null {
  const candidate =
    claimString(claims, emailClaim) || claimString(claims, 'email');
  const email = candidate.toLowerCase();
  return EMAIL_SHAPE.test(email) ? email : null;
}

/**
 * The display name of a verified Cognito ID token:
 * `custom:user.givenname` + ' ' + `custom:user.surname` (each trimmed, empty
 * parts dropped), else `name`. Empty string when the token carries neither —
 * the caller then keeps whatever name is stored.
 */
export function extractCognitoDisplayName(
  claims: Record<string, unknown>,
): string {
  const parts = [
    claimString(claims, 'custom:user.givenname'),
    claimString(claims, 'custom:user.surname'),
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(' ');
  return claimString(claims, 'name');
}
