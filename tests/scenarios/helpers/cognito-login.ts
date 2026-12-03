/**
 * cognito-login.ts — signs a request context in through stand mode E's mock OIDC provider
 * (`AUTH_MODE=cognito-oauth`, see mock-oidc.ts): queue a login on the mock, then walk the redirect
 * chain by hand — stand `/api/v1/auth/cognito` → mock `/oauth2/authorize` → stand
 * `/api/v1/auth/cognito/callback` → stand `/` (or `/#/login?oauthError=<code>`).
 *
 * The chain is followed one hop at a time (maxRedirects 0) so every hop's Set-Cookie lands in the
 * context and the landing Location keeps its `#/login?oauthError=…` fragment, which a browser-style
 * redirect would never send to the server.
 */
import type { APIRequestContext } from '@playwright/test';
import { queueMockLogin, type MockLogin } from './mock-oidc';

export const COGNITO_START_PATH = '/api/v1/auth/cognito';
const MAX_HOPS = 10;

export interface CognitoSignInResult {
  /** Every URL requested, in order (the start route first). */
  hops: string[];
  /** The last redirect target on the stand, fragment included (e.g. `http://…/` or `http://…/#/login?oauthError=state`). */
  landing: string;
  /** `oauthError` of a `/#/login?oauthError=<code>` landing; null on success. */
  oauthError: string | null;
}

function oauthErrorOf(landing: string): string | null {
  const hash = new URL(landing).hash; // `#/login?oauthError=…`
  const q = hash.indexOf('?');
  if (q < 0) return null;
  return new URLSearchParams(hash.slice(q + 1)).get('oauthError');
}

/**
 * Queues `login` on the mock at `oidcUrl` (unless `login` is null — then whatever is already
 * queued, or nothing) and follows the sign-in chain from `standUrl`. Never throws on a refused
 * sign-in: the result carries the `oauthError`.
 */
export async function followCognitoSignIn(
  ctx: APIRequestContext,
  standUrl: string,
  oidcUrl: string,
  login: MockLogin | null,
): Promise<CognitoSignInResult> {
  if (login) await queueMockLogin(oidcUrl, login);
  const standOrigin = new URL(standUrl).origin;
  const hops: string[] = [];
  let next = new URL(COGNITO_START_PATH, standUrl).toString();
  let landing = '';
  for (let i = 0; i < MAX_HOPS; i += 1) {
    hops.push(next);
    const res = await ctx.get(next, { maxRedirects: 0 });
    const status = res.status();
    if (status < 300 || status >= 400) {
      if (!landing) throw new Error(`Cognito sign-in: ${next} answered ${status} instead of a redirect: ${await res.text()}`);
      return { hops, landing, oauthError: oauthErrorOf(landing) };
    }
    const location = res.headers()['location'];
    if (!location) throw new Error(`Cognito sign-in: ${next} answered ${status} without a Location`);
    const target = new URL(location, next);
    if (target.origin === standOrigin) landing = target.toString();
    // The stand's own pages end the chain (the SPA route lives in the fragment).
    if (target.origin === standOrigin && !target.pathname.startsWith('/api/')) {
      return { hops, landing, oauthError: oauthErrorOf(landing) };
    }
    target.hash = '';
    next = target.toString();
  }
  throw new Error(`Cognito sign-in: more than ${MAX_HOPS} redirects: ${hops.join(' -> ')}`);
}

/** Like {@link followCognitoSignIn}, but throws unless the chain lands on the stand root signed in. */
export async function signInThroughMock(
  ctx: APIRequestContext,
  standUrl: string,
  oidcUrl: string,
  login: MockLogin,
): Promise<CognitoSignInResult> {
  const result = await followCognitoSignIn(ctx, standUrl, oidcUrl, login);
  if (result.oauthError !== null || new URL(result.landing).pathname !== '/') {
    throw new Error(`Cognito sign-in through the mock did not land on / (landing ${result.landing}): ${result.hops.join(' -> ')}`);
  }
  return result;
}
