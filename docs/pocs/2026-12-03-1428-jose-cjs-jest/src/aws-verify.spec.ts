import { awsRoundTrip } from './aws-verify';

test('aws-jwt-verify loads under plain ts-jest (CommonJS) and verifies against an http JWKS', async () => {
  const r = await awsRoundTrip();
  console.log(r);
  expect(r.valid).toBe('ok A@B.com');
  expect(r.withinGrace).toBe('ok A@B.com');
  for (const k of ['tampered', 'wrongAud', 'wrongIss', 'expired', 'wrongNonce', 'accessToken']) {
    expect(r[k]).toMatch(/^refused/);
  }
});
