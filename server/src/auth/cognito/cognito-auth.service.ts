import { createHash, randomBytes } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  buildCognitoAuthorizeUrl,
  resolveCognitoSettings,
  type CognitoSettings,
} from './cognito-config';

/** Network timeout of each call to Cognito (discovery, token exchange). */
const COGNITO_FETCH_TIMEOUT_MS = 15_000;

/** What the start route stores in the session and sends the browser to. */
export interface CognitoSignInStart {
  url: string;
  state: string;
  nonce: string;
  codeVerifier: string;
}

/**
 * A sign-in step that failed. `message` goes to the server log only and never
 * carries a token, a code or the client secret.
 */
export class CognitoSignInError extends Error {}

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
   * Exchanges the code for tokens and returns the verified ID-token claims.
   * Only `id_token` is read; the access and refresh tokens are dropped here
   * and nothing is stored. Throws `CognitoSignInError` on any failure.
   */
  async verifiedClaimsForCode(
    code: string,
    codeVerifier: string,
    expectedNonce: string,
  ): Promise<Record<string, unknown>> {
    const settings = this.settings();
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
      // Only the OAuth error code is logged — the body of a failed exchange
      // holds no token, but its description is provider free text.
      const error = typeof body?.['error'] === 'string' ? body['error'] : '';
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
