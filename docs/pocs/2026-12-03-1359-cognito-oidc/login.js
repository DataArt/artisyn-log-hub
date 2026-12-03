'use strict';
// Minimal OIDC relying party against a Cognito user pool: authorization code + PKCE + nonce,
// confidential client (client_secret_basic), ID token verified against the pool JWKS, then the
// Cognito /logout round trip. Built-ins only. Needs a local HTTP server, so unlike the
// repo's hook scripts this one is async.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

function loadEnv(envPath) {
  const vars = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq !== -1) vars[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return vars;
}

const env = loadEnv(path.join(__dirname, '.env'));
const PORT = Number(env.POC_PORT || 5199);
const pending = new Map();
const results = { checks: {} };

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const log = (msg) => process.stderr.write(`${msg}\n`);

function decodeJwt(token) {
  const [h, p, s] = token.split('.');
  return { header: JSON.parse(Buffer.from(h, 'base64url')), payload: JSON.parse(Buffer.from(p, 'base64url')), signingInput: `${h}.${p}`, sig: Buffer.from(s, 'base64url') };
}

// Returns null when valid, else the reason.
function verifyIdToken(token, jwks, expect) {
  const { header, payload, signingInput, sig } = decodeJwt(token);
  if (header.alg !== 'RS256') return `alg ${header.alg}`;
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) return `unknown kid ${header.kid}`;
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (!crypto.verify('RSA-SHA256', Buffer.from(signingInput), key, sig)) return 'bad signature';
  if (payload.iss !== expect.iss) return `iss ${payload.iss}`;
  if (payload.aud !== expect.aud) return `aud ${payload.aud}`;
  if (payload.token_use !== 'id') return `token_use ${payload.token_use}`;
  if (payload.exp * 1000 < Date.now()) return 'expired';
  if (payload.nonce !== expect.nonce) return 'nonce mismatch';
  return null;
}

function tamper(token, mutate) {
  const [h, p, s] = token.split('.');
  const payload = JSON.parse(Buffer.from(p, 'base64url'));
  mutate(payload);
  return `${h}.${b64u(JSON.stringify(payload))}.${s}`;
}

async function getJson(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${url} -> ${res.status} ${text}`);
  return JSON.parse(text);
}

async function handleCallback(query) {
  const st = pending.get(query.get('state'));
  if (!st) throw new Error('unknown state');
  pending.delete(query.get('state'));
  if (query.get('error')) throw new Error(`authorize error: ${query.get('error')} ${query.get('error_description')}`);

  const disco = await getJson(`${env.COGNITO_ISSUER}/.well-known/openid-configuration`);
  results.discovery = { issuer: disco.issuer, authorization_endpoint: disco.authorization_endpoint, token_endpoint: disco.token_endpoint, userinfo_endpoint: disco.userinfo_endpoint, jwks_uri: disco.jwks_uri, end_session_endpoint: disco.end_session_endpoint || null };

  const basic = Buffer.from(`${env.COGNITO_CLIENT_ID}:${env.COGNITO_CLIENT_SECRET}`).toString('base64');
  const tokens = await getJson(disco.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: query.get('code'), redirect_uri: env.COGNITO_REDIRECT_URI, code_verifier: st.verifier }).toString(),
  });
  const jwks = await getJson(disco.jwks_uri);
  const expect = { iss: env.COGNITO_ISSUER, aud: env.COGNITO_CLIENT_ID, nonce: st.nonce };
  const { header, payload } = decodeJwt(tokens.id_token);
  results.idTokenHeader = header;
  results.idTokenClaims = payload;
  const c = results.checks;
  c.valid = verifyIdToken(tokens.id_token, jwks, expect);
  c.tamperedPayload = verifyIdToken(tamper(tokens.id_token, (p) => { p['custom:user.mail'] = 'evil@example.com'; }), jwks, expect);
  c.wrongAud = verifyIdToken(tokens.id_token, jwks, { ...expect, aud: 'someone-else' });
  c.wrongIss = verifyIdToken(tokens.id_token, jwks, { ...expect, iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_other' });
  c.wrongNonce = verifyIdToken(tokens.id_token, jwks, { ...expect, nonce: 'x' });
  results.identityEmail = (payload['custom:user.mail'] || payload['custom:user_mail'] || payload.email || '').toLowerCase();
  results.userinfo = await getJson(disco.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  results.tokenResponseKeys = Object.keys(tokens);
  log(JSON.stringify(results, null, 2));
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === '/') {
    const state = b64u(crypto.randomBytes(16));
    const nonce = b64u(crypto.randomBytes(16));
    const verifier = b64u(crypto.randomBytes(32));
    pending.set(state, { nonce, verifier });
    const q = new URLSearchParams({ response_type: 'code', client_id: env.COGNITO_CLIENT_ID, redirect_uri: env.COGNITO_REDIRECT_URI, scope: 'openid email profile', state, nonce, code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' });
    if (env.COGNITO_IDENTITY_PROVIDER) q.set('identity_provider', env.COGNITO_IDENTITY_PROVIDER);
    return send(res, 302, '', { Location: `${env.COGNITO_DOMAIN}/oauth2/authorize?${q}` });
  }
  if (url.pathname === '/callback') {
    handleCallback(url.searchParams).then(
      () => send(res, 200, `<h1 id="ok">Signed in</h1><pre id="result">${JSON.stringify(results, null, 2).replace(/</g, '&lt;')}</pre><a id="logout" href="/logout">Log out</a>`),
      (err) => { log(`callback error: ${err.message}`); send(res, 500, `<h1 id="err">Error</h1><pre>${err.message.replace(/</g, '&lt;')}</pre>`); },
    );
    return undefined;
  }
  if (url.pathname === '/logout') {
    const q = new URLSearchParams({ client_id: env.COGNITO_CLIENT_ID, logout_uri: env.COGNITO_LOGOUT_URI });
    return send(res, 302, '', { Location: `${env.COGNITO_DOMAIN}/logout?${q}` });
  }
  if (url.pathname === '/logged-out') {
    results.loggedOutRedirectReached = true;
    log('logout round trip reached /logged-out');
    return send(res, 200, '<h1 id="loggedout">Logged out</h1><a href="/">Sign in again</a>');
  }
  return send(res, 404, 'not found');
});

server.listen(PORT, '127.0.0.1', () => log(`open http://localhost:${PORT}/`));
