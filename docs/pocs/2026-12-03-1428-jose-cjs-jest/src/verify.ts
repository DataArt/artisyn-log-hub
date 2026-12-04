// Same import style the server would use: a static import of jose from a CommonJS TS module.
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify } from 'jose';

export async function roundTrip(): Promise<string> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const token = await new SignJWT({ token_use: 'id', nonce: 'n1', 'custom:user.mail': 'A@B.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer('https://issuer.test')
    .setAudience('client-1')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const { payload } = await jwtVerify(token, jwks, {
    issuer: 'https://issuer.test',
    audience: 'client-1',
    algorithms: ['RS256'],
    clockTolerance: 60,
  });
  return String(payload['custom:user.mail']);
}
