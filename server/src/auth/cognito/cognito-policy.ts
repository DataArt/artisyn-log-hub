/**
 * Who may sign in through Cognito (FR-34) and what of the callback is safe to log (FR-32).
 * Pure helpers over config strings and verified ID-token claims.
 */

/** The provider name of a token without `identities`: a native user-pool user. */
export const COGNITO_NATIVE_PROVIDER = 'COGNITO';

/**
 * OAuth 2.0 (RFC 6749 §4.1.2.1, §5.2) and OIDC Core §3.1.2.6 error codes. Any other `error` value
 * is attacker-chosen text and is logged as `other`.
 */
const OAUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_request',
  'unauthorized_client',
  'access_denied',
  'unsupported_response_type',
  'invalid_scope',
  'server_error',
  'temporarily_unavailable',
  'invalid_client',
  'invalid_grant',
  'unsupported_grant_type',
  'interaction_required',
  'login_required',
  'account_selection_required',
  'consent_required',
  'invalid_request_uri',
  'invalid_request_object',
  'request_not_supported',
  'request_uri_not_supported',
  'registration_not_supported',
]);

/** `value` when it is a known OAuth error code, else `other`. */
export function oauthErrorForLog(value: unknown): string {
  return typeof value === 'string' && OAUTH_ERROR_CODES.has(value)
    ? value
    : 'other';
}

/**
 * The identity provider of a verified token: the primary (else the first) `identities[]` entry's
 * `providerName`, or `COGNITO` when the token has no `identities`. Cognito sends `identities` as a
 * JSON array; a JSON string of one is accepted too. An unreadable entry gives `''`, which no
 * allow-list contains.
 */
export function cognitoProviderOf(claims: Record<string, unknown>): string {
  let identities: unknown = claims['identities'];
  if (identities === undefined || identities === null) {
    return COGNITO_NATIVE_PROVIDER;
  }
  if (typeof identities === 'string') {
    try {
      identities = JSON.parse(identities) as unknown;
    } catch {
      return '';
    }
  }
  if (!Array.isArray(identities)) return '';
  if (identities.length === 0) return COGNITO_NATIVE_PROVIDER;
  const entries = identities.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null,
  );
  const primary =
    entries.find((entry) => entry['primary'] === true) ??
    entries.find((entry) => entry['primary'] === 'true') ??
    entries[0];
  const name = primary?.['providerName'];
  return typeof name === 'string' ? name.trim() : '';
}

/** One `Provider:domain` pair of `COGNITO_PROVIDER_EMAIL_DOMAINS`. */
export interface ProviderEmailDomain {
  provider: string;
  /** Lower-case, no leading `@`. */
  domain: string;
}

/**
 * `COGNITO_PROVIDER_EMAIL_DOMAINS` (`Provider:domain,…`). Entries without a `:` or with an empty
 * side are dropped. Provider names keep their case (Cognito IdP names are case-sensitive); domains
 * are lower-cased.
 */
export function parseProviderEmailDomains(
  raw: string | undefined,
): ProviderEmailDomain[] {
  const pairs: ProviderEmailDomain[] = [];
  for (const entry of (raw ?? '').split(',')) {
    const colon = entry.lastIndexOf(':');
    if (colon <= 0) continue;
    const provider = entry.slice(0, colon).trim();
    const domain = entry
      .slice(colon + 1)
      .trim()
      .replace(/^@/, '')
      .toLowerCase();
    if (provider !== '' && domain !== '') pairs.push({ provider, domain });
  }
  return pairs;
}

export interface CognitoProviderPolicy {
  /** `COGNITO_ALLOWED_PROVIDERS`; empty = every provider allowed. */
  allowedProviders: readonly string[];
  /** `COGNITO_PROVIDER_EMAIL_DOMAINS`; empty = no domain binding. */
  providerEmailDomains: readonly ProviderEmailDomain[];
}

/** Why the provider check refused a token (in the logged security event). */
export type ProviderRefusal = 'provider_not_allowed' | 'domain_not_bound';

/** Step 1: the token's provider must be in the allow-list, when one is set. */
export function isProviderAllowed(
  provider: string,
  policy: CognitoProviderPolicy,
): boolean {
  return (
    policy.allowedProviders.length === 0 ||
    policy.allowedProviders.includes(provider)
  );
}

/**
 * Step 2: domains bound to providers. A provider with bound domains may only sign in emails of
 * those domains, and a bound domain may only arrive through the providers it is bound to — so an
 * outside IdP cannot assert `someone@dataart.com`. Domains and providers named nowhere in the
 * list are not restricted by this step.
 */
export function isEmailDomainBoundToProvider(
  email: string,
  provider: string,
  policy: CognitoProviderPolicy,
): boolean {
  const pairs = policy.providerEmailDomains;
  if (pairs.length === 0) return true;
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  const providerDomains = pairs
    .filter((pair) => pair.provider === provider)
    .map((pair) => pair.domain);
  if (providerDomains.length > 0 && !providerDomains.includes(domain)) {
    return false;
  }
  const domainProviders = pairs
    .filter((pair) => pair.domain === domain)
    .map((pair) => pair.provider);
  return domainProviders.length === 0 || domainProviders.includes(provider);
}
