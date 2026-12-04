// aws-jwt-verify variant: generic RS256 verifier (JwtRsaVerifier) with the JWKS served by a local
// plain-http server, as the scenario mock OIDC provider would serve it. Signing uses node:crypto.
import { createServer } from 'node:http';
import { createSign, generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { JwtRsaVerifier } from 'aws-jwt-verify';
import { SimpleJwksCache } from 'aws-jwt-verify/jwk';

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export async function awsRoundTrip(): Promise<Record<string, string>> {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  const sign = (payload: object, alg = 'RS256') => {
    const h = b64url(JSON.stringify({ alg, kid: 'k1', typ: 'JWT' }));
    const p = b64url(JSON.stringify(payload));
    const s = createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey);
    return `${h}.${p}.${b64url(s)}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const good = { iss: base, aud: 'client-1', token_use: 'id', nonce: 'n1', exp: now + 300, iat: now, 'custom:user.mail': 'A@B.com' };

  // Custom fetcher: the library's default one uses node:https only.
  const jwksCache = new SimpleJwksCache({
    fetcher: { fetch: async (uri: string) => (await fetch(uri)).arrayBuffer() },
  });
  const verifier = JwtRsaVerifier.create(
    {
      issuer: base,
      audience: 'client-1',
      jwksUri: `${base}/jwks.json`,
      graceSeconds: 60,
      customJwtCheck: ({ payload }) => {
        if (payload.token_use !== 'id') throw new Error('token_use');
        if (payload.nonce !== 'n1') throw new Error('nonce');
      },
    },
    { jwksCache },
  );

  const out: Record<string, string> = {};
  const attempt = async (name: string, token: string) => {
    try {
      const p = await verifier.verify(token);
      out[name] = `ok ${String(p['custom:user.mail'])}`;
    } catch (e) {
      out[name] = `refused ${(e as Error).constructor.name}`;
    }
  };
  try {
    await attempt('valid', sign(good));
    const t = sign(good).split('.');
    await attempt('tampered', `${t[0]}.${b64url(JSON.stringify({ ...good, 'custom:user.mail': 'x@y.z' }))}.${t[2]}`);
    await attempt('wrongAud', sign({ ...good, aud: 'other' }));
    await attempt('wrongIss', sign({ ...good, iss: 'http://evil' }));
    await attempt('expired', sign({ ...good, exp: now - 120 }));
    await attempt('withinGrace', sign({ ...good, exp: now - 30 }));
    await attempt('wrongNonce', sign({ ...good, nonce: 'other' }));
    await attempt('accessToken', sign({ ...good, token_use: 'access' }));
  } finally {
    server.close();
  }
  return out;
}
