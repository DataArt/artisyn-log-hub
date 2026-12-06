import { createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { COGNITO_SIGN_IN_PATH } from './cognito-config';

/**
 * `lh_cognito_tx` — the pending Cognito sign-in (FR-30). The start route keeps `state`, `nonce` and
 * the PKCE verifier here instead of in the session, so an anonymous sign-in start writes no
 * `auth_sessions` row. The value is `<payload>.<mac>`: base64url JSON, then a base64url
 * HMAC-SHA256 over it with a key derived from `SESSION_SECRET`. The cookie is HttpOnly,
 * `SameSite=Lax` (the callback is a top-level GET from the Cognito domain), scoped to the Cognito
 * routes only, Secure when the request is, and lives 10 minutes.
 */
export const COGNITO_TX_COOKIE = 'lh_cognito_tx';

/** How long a started sign-in may take to come back to the callback. */
export const COGNITO_TX_TTL_MS = 10 * 60 * 1000;

/** Longest cookie value read; a real one is ~250 characters. */
const MAX_COOKIE_VALUE_LENGTH = 2048;

export interface CognitoTx {
  state: string;
  nonce: string;
  codeVerifier: string;
}

interface CognitoTxPayload {
  s: string;
  n: string;
  v: string;
  /** Expiry, epoch milliseconds. */
  e: number;
}

/** A per-purpose key, so this MAC can never be confused with the session cookie's signature. */
function txKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('lh_cognito_tx/v1').digest();
}

function mac(secret: string, payload: string): Buffer {
  return createHmac('sha256', txKey(secret)).update(payload).digest();
}

/** The signed cookie value for `tx`, valid until `now + COGNITO_TX_TTL_MS`. */
export function encodeCognitoTx(
  tx: CognitoTx,
  secret: string,
  now: number = Date.now(),
): string {
  const body: CognitoTxPayload = {
    s: tx.state,
    n: tx.nonce,
    v: tx.codeVerifier,
    e: now + COGNITO_TX_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `${payload}.${mac(secret, payload).toString('base64url')}`;
}

/** The transaction in `value`, or `null` when it is malformed, forged or expired. */
export function decodeCognitoTx(
  value: string,
  secret: string,
  now: number = Date.now(),
): CognitoTx | null {
  if (value.length > MAX_COOKIE_VALUE_LENGTH) return null;
  const dot = value.indexOf('.');
  if (dot <= 0 || dot !== value.lastIndexOf('.')) return null;
  const payload = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), 'base64url');
  const expected = mac(secret, payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null) return null;
  const { s, n, v, e } = body as Partial<CognitoTxPayload>;
  if (
    typeof s !== 'string' ||
    s === '' ||
    typeof n !== 'string' ||
    n === '' ||
    typeof v !== 'string' ||
    v === '' ||
    typeof e !== 'number' ||
    !Number.isFinite(e) ||
    e <= now
  ) {
    return null;
  }
  return { state: s, nonce: n, codeVerifier: v };
}

/** Every raw `lh_cognito_tx` value in the request's `Cookie` header (no cookie-parser here). */
function rawTxCookies(req: Request): string[] {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || header === '') return [];
  const values: string[] = [];
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== COGNITO_TX_COOKIE) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    try {
      values.push(decodeURIComponent(value));
    } catch {
      // A value that is not valid percent-encoding is never ours.
    }
  }
  return values;
}

/** The request's valid transaction, or `null` (missing, forged or expired). */
export function readCognitoTx(
  req: Request,
  secret: string,
  now: number = Date.now(),
): CognitoTx | null {
  for (const raw of rawTxCookies(req)) {
    const tx = decodeCognitoTx(raw, secret, now);
    if (tx) return tx;
  }
  return null;
}

function cookieOptions(req: Request) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: req.secure,
    path: COGNITO_SIGN_IN_PATH,
  };
}

export function setCognitoTxCookie(
  req: Request,
  res: Response,
  tx: CognitoTx,
  secret: string,
): void {
  res.cookie(COGNITO_TX_COOKIE, encodeCognitoTx(tx, secret), {
    ...cookieOptions(req),
    maxAge: COGNITO_TX_TTL_MS,
  });
}

/** Single use: the callback clears the cookie whatever the outcome. */
export function clearCognitoTxCookie(req: Request, res: Response): void {
  res.clearCookie(COGNITO_TX_COOKIE, cookieOptions(req));
}
