import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { parseTrustProxy } from './trust-proxy';

/**
 * FR-35: the session cookie name is chosen per request.
 *
 * - A Secure request gets `__Host-loghub.sid` (`Secure`, `Path=/`, no `Domain`). The `__Host-`
 *   prefix makes the browser refuse a same-name cookie set by a sibling or parent domain, so a
 *   cookie planted on `*.example.com` cannot shadow the session.
 * - Any other request (plain-http dev, `COOKIE_SECURE=false`) keeps `connect.sid`.
 *
 * Both names share one session store. Every read (guard, exception filter) and every clear
 * (logout, account deletion) goes through this module, never a literal name.
 */
export const SECURE_SESSION_COOKIE = '__Host-loghub.sid';
export const LEGACY_SESSION_COOKIE = 'connect.sid';

/** Whether the session cookie is issued `Secure` (per-request `TRUST_PROXY` decision, as today). */
export interface SessionCookieSecurity {
  /** `TRUST_PROXY` is on: the secure flag follows `X-Forwarded-Proto` per request. */
  behindProxy: boolean;
  /** `COOKIE_SECURE` is not `false` (used only without a proxy). */
  cookieSecure: boolean;
}

export function sessionCookieSecurityFromEnv(
  env: Record<string, string | undefined> = process.env,
): SessionCookieSecurity {
  return {
    behindProxy: parseTrustProxy(env.TRUST_PROXY) !== false,
    cookieSecure: env.COOKIE_SECURE?.toLowerCase() !== 'false',
  };
}

/**
 * Same reading of "secure" as express-session: behind a proxy (`proxy: true`) an encrypted
 * socket or a first `X-Forwarded-Proto` of `https`; without one, the static `COOKIE_SECURE`.
 */
export function isSecureSessionRequest(
  req: Request,
  security: SessionCookieSecurity,
): boolean {
  if (!security.behindProxy) return security.cookieSecure;
  const socket = req.socket;
  if ('encrypted' in socket && socket.encrypted === true) return true;
  const header = req.headers['x-forwarded-proto'];
  const raw = Array.isArray(header) ? header[0] : header;
  const first = (raw ?? '').split(',')[0].trim().toLowerCase();
  return first === 'https';
}

/** Cookie names present in a raw `Cookie` header. */
function cookieNames(rawCookieHeader: string): Set<string> {
  const names = new Set<string>();
  for (const part of rawCookieHeader.split(';')) {
    const eq = part.indexOf('=');
    const name = (eq === -1 ? part : part.slice(0, eq)).trim();
    if (name !== '') names.add(name);
  }
  return names;
}

/** The request carries a session cookie under either name. */
export function hasSessionCookie(rawCookieHeader: string | undefined): boolean {
  const names = cookieNames(rawCookieHeader ?? '');
  return names.has(SECURE_SESSION_COOKIE) || names.has(LEGACY_SESSION_COOKIE);
}

function clearSecureCookie(res: Response): void {
  // A `__Host-` cookie is only accepted (and so only cleared) with Secure and Path=/.
  res.clearCookie(SECURE_SESSION_COOKIE, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
  });
}

function clearLegacyCookie(res: Response): void {
  res.clearCookie(LEGACY_SESSION_COOKIE, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
  });
}

/** Clears every session cookie the request carries (logout, account deletion). */
export function clearSessionCookies(req: Request, res: Response): void {
  const names = cookieNames(req.headers.cookie ?? '');
  if (names.has(SECURE_SESSION_COOKIE)) clearSecureCookie(res);
  if (names.has(LEGACY_SESSION_COOKIE)) clearLegacyCookie(res);
}

/**
 * Picks the session middleware by request: `secureSession` (configured with
 * `name: SECURE_SESSION_COOKIE`, `secure: true`) for Secure requests, `legacySession`
 * (`connect.sid`) otherwise. A Secure request that still sends an old `connect.sid` gets it
 * cleared, so the leftover cookie stops travelling with every request; the user signs in once
 * after the upgrade (accepted by the requirements).
 */
export function selectSessionMiddleware(
  secureSession: RequestHandler,
  legacySession: RequestHandler,
  security: SessionCookieSecurity,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isSecureSessionRequest(req, security)) {
      if (cookieNames(req.headers.cookie ?? '').has(LEGACY_SESSION_COOKIE)) {
        clearLegacyCookie(res);
      }
      secureSession(req, res, next);
      return;
    }
    legacySession(req, res, next);
  };
}
