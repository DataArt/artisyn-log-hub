import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/**
 * VS Code remote sign-in (FR-12 of 2026-12-19-vscode-extension): the browser half of an
 * authorization-code + PKCE flow, gcloud-style. The signed-in browser asks for a one-time code
 * bound to the extension's PKCE challenge and redirect; the extension exchanges it, with the
 * verifier only it holds, for a `vscode` API key.
 *
 * The code is stateless (HMAC-SHA256 with SESSION_SECRET over its payload) so every cluster worker
 * can check it; it lives {@link CODE_TTL_MS}. It is single-use because the token name carries the
 * code's nonce and `api_keys (user_id, name)` is unique: a second exchange of the same code fails.
 */

/** How long an issued code can be exchanged. */
export const CODE_TTL_MS = 5 * 60 * 1000;

/** The redirect for the copy-and-paste fallback: the page shows the code instead of redirecting. */
export const PASTE_REDIRECT = 'urn:loghub:paste';

/** The extension id the `vscode://` style redirects must name (lower case; compared case-insensitively, as VS Code does). */
const EXTENSION_AUTHORITY = 'tsyplakov-labs.artisyn-log-hub';

/** URI schemes of VS Code and its forks that open an extension's URI handler. */
const EDITOR_SCHEMES = [
  'vscode',
  'vscode-insiders',
  'vscodium',
  'cursor',
  'windsurf',
];

export interface CodePayload {
  /** User id. */
  u: number;
  /** PKCE S256 challenge (base64url, 43 characters). */
  c: string;
  /** The redirect the code was issued for. */
  r: string;
  /** Client name shown in the token name ("VS Code · <n> · <nonce>"). */
  n: string;
  /** Nonce (base64url, 8 characters): makes the token name, and so the exchange, unique. */
  o: string;
  /** Expiry, epoch ms. */
  e: number;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

/** A PKCE S256 challenge or verifier shape (RFC 7636: 43–128 unreserved characters). */
export function isPkceValue(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(value);
}

/** `BASE64URL(SHA256(verifier)) === challenge`, compared in constant time. */
export function challengeMatches(verifier: string, challenge: string): boolean {
  const computed = Buffer.from(
    b64url(createHash('sha256').update(verifier).digest()),
  );
  const given = Buffer.from(challenge);
  return computed.length === given.length && timingSafeEqual(computed, given);
}

/**
 * Only redirects that end on the user's own machine: a loopback HTTP listener
 * (`http://127.0.0.1:<port>/…`, `localhost`, `[::1]`), the extension's URI handler
 * (`vscode://tsyplakov-labs.artisyn-log-hub/…` and the forks' schemes) or the paste fallback. A page on
 * the internet can never receive a code.
 */
export function isAllowedRedirect(redirect: unknown): redirect is string {
  if (typeof redirect !== 'string' || redirect.length > 512) return false;
  if (redirect === PASTE_REDIRECT) return true;
  let url: URL;
  try {
    url = new URL(redirect);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '')
    return false;
  if (url.protocol === 'http:') {
    return (
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      url.port !== ''
    );
  }
  const scheme = url.protocol.slice(0, -1);
  return (
    EDITOR_SCHEMES.includes(scheme) &&
    url.host.toLowerCase() === EXTENSION_AUTHORITY
  );
}

/** A client name safe for a key name: printable, collapsed spaces, at most 60 characters. */
export function cleanClientName(name: unknown): string {
  const text = typeof name === 'string' ? name : '';
  const clean = text
    .replace(/[^\p{L}\p{N} ._()@-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean === '' ? 'VS Code' : clean.slice(0, 60);
}

export function newNonce(): string {
  return b64url(randomBytes(6));
}

function sign(secret: string, body: string): string {
  return b64url(
    createHmac('sha256', secret).update(`vscode-code.${body}`).digest(),
  );
}

/** `v1.<payload>.<signature>`. */
export function signCode(secret: string, payload: CodePayload): string {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  return `v1.${body}.${sign(secret, body)}`;
}

/** The payload of a well-formed, correctly signed, unexpired code; `null` otherwise. */
export function verifyCode(
  secret: string,
  code: unknown,
  now = Date.now(),
): CodePayload | null {
  if (typeof code !== 'string' || code.length > 2048) return null;
  const parts = code.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const expected = Buffer.from(sign(secret, parts[1]));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
    return null;
  const p: Record<string, unknown> = Object.fromEntries(
    Object.entries(payload),
  );
  if (
    typeof p.u !== 'number' ||
    typeof p.c !== 'string' ||
    typeof p.r !== 'string' ||
    typeof p.n !== 'string' ||
    typeof p.o !== 'string' ||
    typeof p.e !== 'number'
  ) {
    return null;
  }
  if (now >= p.e) return null;
  return { u: p.u, c: p.c, r: p.r, n: p.n, o: p.o, e: p.e };
}

/** The key name of an exchanged code: unique per code (its nonce). */
export function tokenName(payload: CodePayload): string {
  return `VS Code · ${payload.n} · ${payload.o}`;
}
