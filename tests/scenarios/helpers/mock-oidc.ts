/**
 * mock-oidc.ts — an offline stand-in for an AWS Cognito user pool, for stand mode E
 * (`AUTH_MODE=cognito-oauth`, impl-plan 2026-12-03-cognito-sso-auth, Architecture decisions).
 *
 * Started in-process by scripts/scenarios/stand.mjs on a free 127.0.0.1 port and stopped with the
 * stand. Loaded by Node's built-in type stripping from the .mjs runner AND by Playwright from the
 * specs, so it uses erasable syntax only and imports nothing but Node built-ins.
 *
 * One HTTP server plays both Cognito hosts:
 *   - issuer  `<url>/<poolId>`: `/.well-known/openid-configuration` and `/.well-known/jwks.json`
 *     (COGNITO_ISSUER);
 *   - domain  `<url>` (COGNITO_DOMAIN): `GET /oauth2/authorize` (no form — it answers at once with a
 *     code for the queued login, or `error=access_denied` when none is queued), `POST /oauth2/token`
 *     (client_secret_basic + PKCE S256 + redirect_uri checks, single-use codes) and `GET /logout`
 *     (302 to `logout_uri`).
 *
 * Control endpoints for the scenarios:
 *   - `POST /__mock/next-login` `{ claims, fault? }` queues what the next authorize yields (FIFO).
 *     `claims` go into the ID token over the defaults (iss, aud, sub, token_use, nonce, iat, exp,
 *     auth_time); `fault` breaks one check: `signature` (signed by another key under the real kid),
 *     `aud`, `iss`, `expired` (exp an hour ago, beyond the server's 60 s tolerance) or `nonce`.
 *   - `GET /__mock/log` → `{ authorize: [...query], logout: [...query], token: [...{ ok, error }] }`
 *     of every request so far (never the client secret).
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export const MOCK_OIDC_FAULTS = ['signature', 'aud', 'iss', 'expired', 'nonce'] as const;
export type MockOidcFault = (typeof MOCK_OIDC_FAULTS)[number];

/** Path segment of the issuer, shaped like a real pool id (`<region>_<id>`). */
export const MOCK_POOL_ID = 'eu-scn-1_MockPool';

export interface MockLogin {
  /** ID-token claims over the defaults, e.g. `{ 'custom:work_email': 'x@arrakis.test' }`. */
  claims?: Record<string, unknown>;
  fault?: MockOidcFault;
}

export interface MockOidcOptions {
  clientId: string;
  clientSecret: string;
  /** 0 (default) = a free port. */
  port?: number;
}

export interface MockOidcLog {
  authorize: Record<string, string>[];
  logout: Record<string, string>[];
  token: { ok: boolean; error?: string }[];
}

export interface MockOidc {
  /** `http://127.0.0.1:<port>` — COGNITO_DOMAIN. */
  url: string;
  /** `<url>/<poolId>` — COGNITO_ISSUER. */
  issuer: string;
  clientId: string;
  stop(): Promise<void>;
}

interface IssuedCode {
  login: MockLogin;
  redirectUri: string;
  codeChallenge: string;
  nonce: string | undefined;
  /** `identity_provider` of the authorize request, if any. */
  identityProvider: string | undefined;
}

const KID = 'scn-mock-key-1';
const TOKEN_TTL_S = 3600;

/**
 * The `sub` of a login that does not set one: stable per email (like a real pool, where one user
 * keeps one `sub`), so the server's subject binding (FR-11) sees repeated sign-ins of an email as
 * the same identity. Keyed on the trimmed, lower-cased `custom:work_email`, else `email`; a login
 * with neither gets a fresh random subject.
 */
function defaultSubject(claims: Record<string, unknown> | undefined): string {
  const pick = (name: string): string => {
    const value = claims?.[name];
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
  };
  const email = pick('custom:work_email') || pick('email');
  if (email === '') return randomUUID();
  const hex = createHash('sha256').update(`mock-sub:${email}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function signJwt(payload: Record<string, unknown>, key: KeyObject): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), key);
  return `${head}.${body}.${b64url(signature)}`;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(text);
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Client id and secret of a `client_secret_basic` header (RFC 6749 §2.3.1), or null. */
function parseBasic(header: string | undefined): { id: string; secret: string } | null {
  const match = /^Basic\s+(.+)$/i.exec(header ?? '');
  if (!match) return null;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const idx = decoded.indexOf(':');
  if (idx < 0) return null;
  try {
    return { id: decodeURIComponent(decoded.slice(0, idx)), secret: decodeURIComponent(decoded.slice(idx + 1)) };
  } catch {
    return null;
  }
}

function isFault(value: unknown): value is MockOidcFault {
  return typeof value === 'string' && (MOCK_OIDC_FAULTS as readonly string[]).includes(value);
}

/** Starts the mock on 127.0.0.1. Resolves once it listens. */
export async function startMockOidc(options: MockOidcOptions): Promise<MockOidc> {
  const { clientId, clientSecret } = options;
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // `signature` fault: a valid RS256 signature by a key the JWKS does not publish, under the real kid.
  const rogueKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };

  const queue: MockLogin[] = [];
  const codes = new Map<string, IssuedCode>();
  const log: MockOidcLog = { authorize: [], logout: [], token: [] };
  let url = '';
  let issuer = '';

  const handleAuthorize = (res: ServerResponse, query: URLSearchParams) => {
    const params = Object.fromEntries(query.entries());
    log.authorize.push(params);
    const redirectUri = query.get('redirect_uri');
    if (!redirectUri) return sendJson(res, 400, { error: 'invalid_request', error_description: 'redirect_uri missing' });
    const back = new URL(redirectUri);
    const state = query.get('state');
    if (state !== null) back.searchParams.set('state', state);
    const fail = (error: string, description: string) => {
      back.searchParams.set('error', error);
      back.searchParams.set('error_description', description);
      redirect(res, back.toString());
    };
    if (query.get('client_id') !== clientId) return fail('unauthorized_client', 'unknown client_id');
    if (query.get('response_type') !== 'code') return fail('unsupported_response_type', 'response_type must be code');
    const codeChallenge = query.get('code_challenge');
    if (query.get('code_challenge_method') !== 'S256' || !codeChallenge) {
      return fail('invalid_request', 'PKCE S256 code_challenge required');
    }
    const login = queue.shift();
    if (!login) return fail('access_denied', 'no login queued on the mock (POST /__mock/next-login)');
    const code = randomBytes(16).toString('hex');
    codes.set(code, {
      login,
      redirectUri,
      codeChallenge,
      nonce: query.get('nonce') ?? undefined,
      identityProvider: query.get('identity_provider') ?? undefined,
    });
    back.searchParams.set('code', code);
    redirect(res, back.toString());
  };

  const handleToken = async (req: IncomingMessage, res: ServerResponse) => {
    const form = new URLSearchParams(await readBody(req));
    const refuse = (status: number, error: string) => {
      log.token.push({ ok: false, error });
      sendJson(res, status, { error });
    };
    const basic = parseBasic(req.headers.authorization);
    if (!basic || basic.id !== clientId || basic.secret !== clientSecret) return refuse(401, 'invalid_client');
    if (form.get('grant_type') !== 'authorization_code') return refuse(400, 'unsupported_grant_type');
    const code = form.get('code') ?? '';
    const issued = codes.get(code);
    codes.delete(code);
    if (!issued) return refuse(400, 'invalid_grant');
    if (form.get('redirect_uri') !== issued.redirectUri) return refuse(400, 'invalid_grant');
    const verifier = form.get('code_verifier') ?? '';
    if (createHash('sha256').update(verifier).digest('base64url') !== issued.codeChallenge) {
      return refuse(400, 'invalid_grant');
    }

    const now = Math.floor(Date.now() / 1000);
    const payload: Record<string, unknown> = {
      sub: defaultSubject(issued.login.claims),
      token_use: 'id',
      auth_time: now,
      iat: now,
      exp: now + TOKEN_TTL_S,
      ...(issued.nonce !== undefined ? { nonce: issued.nonce } : {}),
      // A federated user, as Cognito marks one: the provider the authorize request asked for
      // (FR-34 checks it against COGNITO_ALLOWED_PROVIDERS). A login's own `identities` claim
      // (e.g. [] for a pool-native user, or another provider) overrides it.
      ...(issued.identityProvider !== undefined
        ? {
            identities: [
              { providerName: issued.identityProvider, providerType: 'OIDC', primary: 'true', userId: 'mock-user' },
            ],
          }
        : {}),
      ...(issued.login.claims ?? {}),
      iss: issuer,
      aud: clientId,
    };
    const fault = issued.login.fault;
    if (fault === 'aud') payload.aud = `${clientId}-other`;
    if (fault === 'iss') payload.iss = `${issuer}-other`;
    if (fault === 'expired') {
      payload.iat = now - 2 * TOKEN_TTL_S;
      payload.auth_time = now - 2 * TOKEN_TTL_S;
      payload.exp = now - TOKEN_TTL_S;
    }
    if (fault === 'nonce') payload.nonce = `${String(issued.nonce ?? '')}-other`;
    const idToken = signJwt(payload, fault === 'signature' ? rogueKey : privateKey);
    log.token.push({ ok: true });
    sendJson(res, 200, {
      id_token: idToken,
      access_token: randomBytes(24).toString('base64url'),
      refresh_token: randomBytes(24).toString('base64url'),
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_S,
    });
  };

  const handleLogout = (res: ServerResponse, query: URLSearchParams) => {
    log.logout.push(Object.fromEntries(query.entries()));
    const logoutUri = query.get('logout_uri');
    if (query.get('client_id') !== clientId || !logoutUri) {
      return sendJson(res, 400, { error: 'invalid_request', error_description: 'client_id and logout_uri required' });
    }
    redirect(res, logoutUri);
  };

  const handleNextLogin = async (req: IncomingMessage, res: ServerResponse) => {
    let body: unknown;
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch {
      return sendJson(res, 400, { error: 'body must be JSON' });
    }
    const input = (body ?? {}) as { claims?: unknown; fault?: unknown };
    if (input.claims !== undefined && (typeof input.claims !== 'object' || input.claims === null || Array.isArray(input.claims))) {
      return sendJson(res, 400, { error: 'claims must be an object' });
    }
    if (input.fault !== undefined && !isFault(input.fault)) {
      return sendJson(res, 400, { error: `fault must be one of ${MOCK_OIDC_FAULTS.join(', ')}` });
    }
    queue.push({
      claims: input.claims as Record<string, unknown> | undefined,
      fault: input.fault as MockOidcFault | undefined,
    });
    res.writeHead(204);
    res.end();
  };

  const server: Server = createServer((req, res) => {
    const target = new URL(req.url ?? '/', url || 'http://127.0.0.1');
    const route = `${req.method ?? 'GET'} ${target.pathname}`;
    const poolPrefix = `/${MOCK_POOL_ID}`;
    Promise.resolve()
      .then(() => {
        switch (route) {
          case `GET ${poolPrefix}/.well-known/openid-configuration`:
            return sendJson(res, 200, {
              issuer,
              authorization_endpoint: `${url}/oauth2/authorize`,
              token_endpoint: `${url}/oauth2/token`,
              userinfo_endpoint: `${url}/oauth2/userInfo`,
              end_session_endpoint: `${url}/logout`,
              jwks_uri: `${issuer}/.well-known/jwks.json`,
              response_types_supported: ['code'],
              subject_types_supported: ['public'],
              id_token_signing_alg_values_supported: ['RS256'],
              scopes_supported: ['openid', 'email', 'profile'],
              token_endpoint_auth_methods_supported: ['client_secret_basic'],
              code_challenge_methods_supported: ['S256'],
            });
          case `GET ${poolPrefix}/.well-known/jwks.json`:
            return sendJson(res, 200, { keys: [jwk] });
          case 'GET /oauth2/authorize':
            return handleAuthorize(res, target.searchParams);
          case 'POST /oauth2/token':
            return handleToken(req, res);
          case 'GET /logout':
            return handleLogout(res, target.searchParams);
          case 'POST /__mock/next-login':
            return handleNextLogin(req, res);
          case 'GET /__mock/log':
            return sendJson(res, 200, log);
          default:
            return sendJson(res, 404, { error: 'not_found', route });
        }
      })
      .catch((err: unknown) => {
        if (!res.headersSent) sendJson(res, 500, { error: 'mock_failure', message: (err as Error).message });
        else res.end();
      });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('mock OIDC: no TCP address');
  url = `http://127.0.0.1:${address.port}`;
  issuer = `${url}/${MOCK_POOL_ID}`;

  return {
    url,
    issuer,
    clientId,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** `POST /__mock/next-login`: queues what the next authorize on the mock at `mockUrl` yields. */
export async function queueMockLogin(mockUrl: string, login: MockLogin): Promise<void> {
  const res = await fetch(`${mockUrl.replace(/\/+$/, '')}/__mock/next-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(login),
  });
  if (res.status !== 204) throw new Error(`mock OIDC next-login failed (${res.status}): ${await res.text()}`);
}

/** `GET /__mock/log` of the mock at `mockUrl`. */
export async function readMockLog(mockUrl: string): Promise<MockOidcLog> {
  const res = await fetch(`${mockUrl.replace(/\/+$/, '')}/__mock/log`);
  if (!res.ok) throw new Error(`mock OIDC log failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as MockOidcLog;
}
