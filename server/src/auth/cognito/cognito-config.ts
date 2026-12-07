import type { ConfigService } from '@nestjs/config';
import { parseCognitoAllowedProviders } from '../config/secure-config-gate';
import {
  parseProviderEmailDomains,
  type ProviderEmailDomain,
} from './cognito-policy';

/** `COGNITO_SCOPES` when unset. */
export const COGNITO_DEFAULT_SCOPES = 'openid email profile';
/** `COGNITO_EMAIL_CLAIM` when unset: the standard OIDC claim (counted only when `email_verified`). */
export const COGNITO_DEFAULT_EMAIL_CLAIM = 'email';
/** `COGNITO_NAME_CLAIMS` when unset or blank: the standard OIDC name parts. */
export const COGNITO_DEFAULT_NAME_CLAIMS: readonly string[] = [
  'given_name',
  'family_name',
];
/** Sign-in button label when `COGNITO_IDENTITY_PROVIDER` is not set. */
export const COGNITO_DEFAULT_PROVIDER_LABEL = 'AWS Cognito';
/** The start route the login page's button points at. */
export const COGNITO_SIGN_IN_PATH = '/api/v1/auth/cognito';

/**
 * Every non-secret `cognito-oauth` setting and every URL derived from them.
 * `clientSecret` is deliberately absent — only the token exchange reads it.
 */
export interface CognitoSettings {
  issuer: string;
  /** `COGNITO_DOMAIN` with any trailing `/` stripped. */
  domain: string;
  clientId: string;
  redirectUri: string;
  logoutUri: string;
  scopes: string;
  identityProvider: string | null;
  emailClaim: string;
  /** `COGNITO_EMAIL_FALLBACK=true`: use `email` (only when `email_verified`) if `emailClaim` is missing. */
  emailFallback: boolean;
  /** `COGNITO_NAME_CLAIMS`: claims joined with ' ' for the display name (`name` is the fallback). */
  nameClaims: readonly string[];
  /** `COGNITO_ALLOWED_PROVIDERS`; empty = no provider check. */
  allowedProviders: string[];
  /** `COGNITO_PROVIDER_EMAIL_DOMAINS`; empty = no domain binding. */
  providerEmailDomains: ProviderEmailDomain[];
  providerLabel: string;
  authorizeEndpoint: string;
  tokenEndpoint: string;
  discoveryUrl: string;
  /** Hosted-UI sign-out, with `client_id` and `logout_uri`. */
  logoutUrl: string;
}

/**
 * `COGNITO_NAME_CLAIMS`: comma-separated claim names, each trimmed, empty
 * entries dropped. Unset, blank or only commas = the standard default.
 */
export function parseNameClaims(raw: string | undefined): readonly string[] {
  const claims = (raw ?? '')
    .split(',')
    .map((claim) => claim.trim())
    .filter(Boolean);
  return claims.length > 0 ? claims : COGNITO_DEFAULT_NAME_CLAIMS;
}

function readOptional(config: ConfigService, name: string): string | null {
  const value = config.get<string>(name)?.trim();
  return value ? value : null;
}

/**
 * The single source of the `cognito-oauth` URLs, shared by the start route,
 * the token exchange and both config responses so they cannot drift (the
 * Cognito twin of `resolveAzureAuthority`). Pure: reads the config only.
 * Startup validation (`validateModeCognito`) guarantees the required values
 * are present when the mode is active.
 */
export function resolveCognitoSettings(config: ConfigService): CognitoSettings {
  const issuer = (config.get<string>('COGNITO_ISSUER') ?? '').trim();
  const domain = (config.get<string>('COGNITO_DOMAIN') ?? '')
    .trim()
    .replace(/\/+$/, '');
  const clientId = (config.get<string>('COGNITO_CLIENT_ID') ?? '').trim();
  const redirectUri = (config.get<string>('COGNITO_REDIRECT_URI') ?? '').trim();
  const logoutUri = (config.get<string>('COGNITO_LOGOUT_URI') ?? '').trim();
  const scopes =
    readOptional(config, 'COGNITO_SCOPES') ?? COGNITO_DEFAULT_SCOPES;
  const identityProvider = readOptional(config, 'COGNITO_IDENTITY_PROVIDER');
  const emailClaim =
    readOptional(config, 'COGNITO_EMAIL_CLAIM') ?? COGNITO_DEFAULT_EMAIL_CLAIM;
  const nameClaims = parseNameClaims(config.get<string>('COGNITO_NAME_CLAIMS'));

  const logoutQuery = new URLSearchParams({
    client_id: clientId,
    logout_uri: logoutUri,
  });
  return {
    issuer,
    domain,
    clientId,
    redirectUri,
    logoutUri,
    scopes,
    identityProvider,
    emailClaim,
    nameClaims,
    emailFallback:
      (config.get<string>('COGNITO_EMAIL_FALLBACK') ?? '')
        .trim()
        .toLowerCase() === 'true',
    allowedProviders: parseCognitoAllowedProviders(
      config.get<string>('COGNITO_ALLOWED_PROVIDERS'),
    ),
    providerEmailDomains: parseProviderEmailDomains(
      config.get<string>('COGNITO_PROVIDER_EMAIL_DOMAINS'),
    ),
    providerLabel: identityProvider ?? COGNITO_DEFAULT_PROVIDER_LABEL,
    authorizeEndpoint: `${domain}/oauth2/authorize`,
    tokenEndpoint: `${domain}/oauth2/token`,
    discoveryUrl: `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`,
    logoutUrl: `${domain}/logout?${logoutQuery.toString()}`,
  };
}

/** The values one sign-in attempt carries to the authorize endpoint. */
export interface CognitoAuthRequest {
  state: string;
  nonce: string;
  codeChallenge: string;
}

/** `/oauth2/authorize` URL: code flow, PKCE S256, `identity_provider` only when configured. */
export function buildCognitoAuthorizeUrl(
  settings: CognitoSettings,
  request: CognitoAuthRequest,
): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: settings.clientId,
    redirect_uri: settings.redirectUri,
    scope: settings.scopes,
    state: request.state,
    nonce: request.nonce,
    code_challenge: request.codeChallenge,
    code_challenge_method: 'S256',
  });
  if (settings.identityProvider) {
    query.set('identity_provider', settings.identityProvider);
  }
  return `${settings.authorizeEndpoint}?${query.toString()}`;
}
