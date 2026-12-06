import { createHash, randomBytes } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  buildCognitoAuthorizeUrl,
  resolveCognitoSettings,
  type CognitoSettings,
} from './cognito-config';
import { extractCognitoEmail } from './cognito-claims';
import {
  cognitoProviderOf,
  isEmailDomainBoundToProvider,
  isProviderAllowed,
  oauthErrorForLog,
  type ProviderRefusal,
} from './cognito-policy';

/** Network timeout of each call to Cognito (discovery, token exchange). */
const COGNITO_FETCH_TIMEOUT_MS = 15_000;

/** What the start route keeps in the `lh_cognito_tx` cookie and sends the browser to. */
export interface CognitoSignInStart {
  url: string;
  state: string;
  nonce: string;
  codeVerifier: string;
}

/**
 * The coarse reason a failed sign-in shows on the login page
 * (`/#/login?oauthError=<code>`); the detail goes to the server log only.
 */
export type CognitoErrorCode =
  | 'state'
  | 'token'
  | 'email'
  | 'domain'
  | 'provider'
  | 'subject'
  /** FR-13: the account is disabled by an admin. */
  | 'disabled';

/**
 * A sign-in step that failed. `message` goes to the server log only and never
 * carries a token, a code or the client secret. `reason` is the login-page
 * code; `providerRefusal` is set when FR-34's provider policy refused the
 * token, so the caller records `cognito_provider_refused`.
 */
export class CognitoSignInError extends Error {
  constructor(
    message: string,
    readonly reason: CognitoErrorCode = 'token',
    readonly providerRefusal?: {
      refusal: ProviderRefusal;
      provider: string;
      email: string | null;
    },
  ) {
    super(message);
  }
}

/** A token that passed every check: who is signing in, and the claims for the display name. */
export interface CognitoVerifiedIdentity {
  claims: Record<string, unknown>;
  /** Trimmed, lower-cased, ASCII. */
  email: string;
  /** `iss` of the token (equals `COGNITO_ISSUER`). */
  issuer: string;
  /** `sub` of the token. */
  subject: string;
  /** `identities[].providerName`, or `COGNITO` for a native user. */
  provider: string;
}

const randomToken = (bytes: number): string =>
  randomBytes(bytes).toString('base64url');

/**
 * `AUTH_MODE=cognito-oauth`: OIDC authorization code flow with PKCE against a
 * Cognito user pool, as a confidential client (`client_secret_basic`).
 *
 * Built lazily like `AzureAuthService`: `AuthModule` provides this service in
 * every mode, so nothing here may touch Cognito (or read its settings) at
 * startup. The discovery document and the `jose` remote JWKS are fetched on
 * the first sign-in and cached for the process; the JWKS refetches on an
 * unknown `kid` by itself. A failed discovery is not cached.
 */
@Injectable()
export class CognitoAuthService {
  private jwks: Promise<ReturnType<typeof createRemoteJWKSet>> | undefined;

  constructor(private readonly configService: ConfigService) {}

  settings(): CognitoSettings {
    return resolveCognitoSettings(this.configService);
  }

  /** Fresh `state`, `nonce` and PKCE verifier, and the authorize URL carrying them. */
  startSignIn(): CognitoSignInStart {
    const state = randomToken(16);
    const nonce = randomToken(16);
    const codeVerifier = randomToken(32);
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const url = buildCognitoAuthorizeUrl(this.settings(), {
      state,
      nonce,
      codeChallenge,
    });
    return { url, state, nonce, codeVerifier };
  }

  /**
   * Exchanges the code for tokens, verifies the ID token and applies the
   * sign-in policy, in order (after the signature, `iss`, `aud`, `token_use`
   * and nonce checks):
   * 1. the provider must be in `COGNITO_ALLOWED_PROVIDERS`, when set (FR-34);
   * 2. the email domain must be bound to that provider, per
   *    `COGNITO_PROVIDER_EMAIL_DOMAINS`, when set (FR-34);
   * 3. the email must be ASCII, and the `email` fallback needs
   *    `COGNITO_EMAIL_FALLBACK=true` and `email_verified=true` (FR-11).
   * Only `id_token` is read; the access and refresh tokens are dropped here
   * and nothing is stored. Throws `CognitoSignInError` on any failure.
   */
  async verifiedClaimsForCode(
    code: string,
    codeVerifier: string,
    expectedNonce: string,
  ): Promise<CognitoVerifiedIdentity> {
    const settings = this.settings();
    const claims = await this.verifiedTokenClaims(
      settings,
      code,
      codeVerifier,
      expectedNonce,
    );

    const subject = claims['sub'];
    if (typeof subject !== 'string' || subject === '') {
      throw new CognitoSignInError('ID token rejected: no sub claim');
    }
    const issuer = String(claims['iss']);

    const provider = cognitoProviderOf(claims);
    if (!isProviderAllowed(provider, settings)) {
      throw new CognitoSignInError(
        `identity provider not in COGNITO_ALLOWED_PROVIDERS: ${JSON.stringify(provider.slice(0, 64))}`,
        'provider',
        { refusal: 'provider_not_allowed', provider, email: null },
      );
    }

    const extracted = extractCognitoEmail(
      claims,
      settings.emailClaim,
      settings.emailFallback,
    );
    if ('refused' in extracted) {
      throw new CognitoSignInError(extracted.refused, 'email');
    }
    const { email } = extracted;

    if (!isEmailDomainBoundToProvider(email, provider, settings)) {
      throw new CognitoSignInError(
        `email domain not bound to provider ${JSON.stringify(provider.slice(0, 64))} in COGNITO_PROVIDER_EMAIL_DOMAINS`,
        'provider',
        { refusal: 'domain_not_bound', provider, email },
      );
    }

    return { claims, email, issuer, subject, provider };
  }

  private async verifiedTokenClaims(
    settings: CognitoSettings,
    code: string,
    codeVerifier: string,
    expectedNonce: string,
  ): Promise<Record<string, unknown>> {
    const idToken = await this.exchangeCode(settings, code, codeVerifier);
    const jwks = await this.getJwks(settings);

    let payload: Record<string, unknown>;
    try {
      ({ payload } = await jwtVerify(idToken, jwks, {
        algorithms: ['RS256'],
        issuer: settings.issuer,
        audience: settings.clientId,
        clockTolerance: 60,
      }));
    } catch (err) {
      // jose's messages name the failed check ("unexpected \"aud\" claim
      // value", "signature verification failed"), never the token itself.
      throw new CognitoSignInError(
        `ID token rejected: ${(err as Error).message}`,
      );
    }
    if (payload['token_use'] !== 'id') {
      throw new CognitoSignInError('ID token rejected: token_use is not "id"');
    }
    if (payload['nonce'] !== expectedNonce) {
      throw new CognitoSignInError('ID token rejected: nonce mismatch');
    }
    return payload;
  }

  private async exchangeCode(
    settings: CognitoSettings,
    code: string,
    codeVerifier: string,
  ): Promise<string> {
    const clientSecret = this.configService.get<string>(
      'COGNITO_CLIENT_SECRET',
      '',
    );
    // RFC 6749 §2.3.1: client id and secret are form-urlencoded before Basic.
    const basic = Buffer.from(
      `${encodeURIComponent(settings.clientId)}:${encodeURIComponent(clientSecret)}`,
    ).toString('base64');

    let response: Response;
    try {
      response = await fetch(settings.tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          Authorization: `Basic ${basic}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: settings.redirectUri,
          code_verifier: codeVerifier,
        }).toString(),
        signal: AbortSignal.timeout(COGNITO_FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      throw new CognitoSignInError(
        `token endpoint unreachable: ${(err as Error).message}`,
      );
    }

    const body = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!response.ok) {
      // Only the OAuth error code is logged, through the allow-list — the
      // body of a failed exchange holds no token, but its description is
      // provider free text.
      const error =
        body?.['error'] === undefined ? '' : oauthErrorForLog(body['error']);
      throw new CognitoSignInError(
        `token endpoint answered ${response.status}${error ? ` (${error})` : ''}`,
      );
    }
    const idToken = body?.['id_token'];
    if (typeof idToken !== 'string' || idToken === '') {
      throw new CognitoSignInError('token response has no id_token');
    }
    return idToken;
  }

  private getJwks(
    settings: CognitoSettings,
  ): Promise<ReturnType<typeof createRemoteJWKSet>> {
    if (!this.jwks) {
      this.jwks = this.discoverJwks(settings).catch((err: unknown) => {
        this.jwks = undefined;
        throw err;
      });
    }
    return this.jwks;
  }

  private async discoverJwks(
    settings: CognitoSettings,
  ): Promise<ReturnType<typeof createRemoteJWKSet>> {
    let document: Record<string, unknown>;
    try {
      const response = await fetch(settings.discoveryUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(COGNITO_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`answered ${response.status}`);
      }
      document = (await response.json()) as Record<string, unknown>;
    } catch (err) {
      throw new CognitoSignInError(
        `OIDC discovery failed (${settings.discoveryUrl}): ${(err as Error).message}`,
      );
    }
    if (document['issuer'] !== settings.issuer) {
      throw new CognitoSignInError(
        `OIDC discovery issuer ${String(document['issuer'])} does not match COGNITO_ISSUER ${settings.issuer}`,
      );
    }
    const jwksUri = document['jwks_uri'];
    if (typeof jwksUri !== 'string' || jwksUri === '') {
      throw new CognitoSignInError('OIDC discovery document has no jwks_uri');
    }
    return createRemoteJWKSet(new URL(jwksUri), {
      timeoutDuration: COGNITO_FETCH_TIMEOUT_MS,
    });
  }
}
