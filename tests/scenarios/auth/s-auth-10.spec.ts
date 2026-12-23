// S-AUTH-10. Sign-in through an AWS Cognito user pool (`AUTH_MODE=cognito-oauth`)
// (docs/qaa-overview/scenarios/01-auth-access-admin.md §S-AUTH-10; stand mode E only).
//
// The pool is the stand's offline mock OIDC provider (helpers/mock-oidc.ts): every sign-in queues
// the ID-token claims (and, for AC1, one fault) on the mock and walks the redirect chain
// start → mock authorize → callback → `/` or `/#/login?oauthError=<code>` (helpers/cognito-login.ts).
// Requirements of 2026-12-03-cognito-sso-auth: AC1, AC3, AC4, AC5, AC6, AC11, AC12.
//
// The stand runs one env: COGNITO_IDENTITY_PROVIDER=MyIdP and ALLOWED_EMAIL_DOMAINS=arrakis.test
// (modes.ts). AC3 "without identity_provider" and AC11 "allow-list unset → any domain" are the
// algorithm/default side of the same code (`buildCognitoAuthorizeUrl`, `isEmailDomainAllowed`) and
// are not staged on a second stand. AC12's startup refusals are algorithm rows of
// auth-startup-config.json; the promotion case relies on the stand's restart (stand.mjs demotes the
// bootstrap admin and gives it an API key between the two starts).
import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { test, expect, type StandOidc } from '../fixtures';
import { MODE_E_IDENTITY_PROVIDER, SCENARIO_EMAIL_DOMAIN, STAND_M2M_TOKEN } from '../modes';
import { createM2mUser, m2mClient } from '../helpers/m2m';
import { followCognitoSignIn, type CognitoSignInResult } from '../helpers/cognito-login';
import { MOCK_OIDC_FAULTS, queueMockLogin, readMockLog, type MockLogin } from '../helpers/mock-oidc';
import { DATA_COLLECTION_NOTICE_SETTING, consentSettingValue } from '../helpers/notice-hash';

interface Me {
  id: number;
  email: string;
  role: string;
  display_name: string | null;
}

interface Attempt {
  ctx: APIRequestContext;
  result: CognitoSignInResult;
  /** `GET /auth/me` after the chain: the profile, or null when it answered 401. */
  me: Me | null;
}

test('@S-AUTH-10 Cognito sign-in: tokens, email and name claims, logout, config, domains, first admin @mode-e', async ({
  stand,
  db,
  api,
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  if (!stand.oidc) throw new Error('S-AUTH-10 needs the mode-E mock OIDC provider (STAND_OIDC_URL)');
  const oidc: StandOidc = stand.oidc;
  const runId = randomBytes(4).toString('hex');
  const addr = (local: string, domain = SCENARIO_EMAIL_DOMAIN) => `${local}-${runId}@${domain}`;
  const contexts: APIRequestContext[] = [];
  const standOrigin = new URL(stand.url).origin;

  /** One sign-in in a fresh request context. */
  const attempt = async (login: MockLogin): Promise<Attempt> => {
    const ctx = await pwRequest.newContext({ baseURL: stand.url });
    contexts.push(ctx);
    const result = await followCognitoSignIn(ctx, stand.url, oidc.url, login);
    const res = await ctx.get('/api/v1/auth/me');
    expect([200, 401], 'GET /auth/me after a sign-in').toContain(res.status());
    return { ctx, result, me: res.status() === 200 ? ((await res.json()) as Me) : null };
  };
  const signedIn = async (login: MockLogin): Promise<Attempt> => {
    const a = await attempt(login);
    expect(a.result.oauthError, `sign-in refused: ${a.result.landing}`).toBeNull();
    expect(new URL(a.result.landing).pathname).toBe('/');
    expect(a.me, 'a session after a successful sign-in').not.toBeNull();
    return a;
  };
  const refused = async (login: MockLogin, code: string): Promise<Attempt> => {
    const a = await attempt(login);
    expect(a.result.oauthError, `expected oauthError=${code}`).toBe(code);
    expect(new URL(a.result.landing).hash).toBe(`#/login?oauthError=${code}`);
    expect(a.me, 'no session after a refused sign-in').toBeNull();
    return a;
  };
  const userCount = async (email: string) =>
    Number(
      (await db.query<{ n: string }>('SELECT count(*)::text AS n FROM users WHERE lower(email) = lower($1)', [email]))
        .rows[0].n,
    );
  const usernames: string[] = [];
  const username = (label: string) => {
    const value = `scn_${label}_${runId}`;
    usernames.push(value);
    return value;
  };

  try {
    await test.step('1. AC12: the bootstrap admin, demoted between the starts, was promoted back and lost its API key', async () => {
      expect(stand.adminEmail).not.toBe('');
      const { rows } = await db.query<{ id: number; role: string; keys: string; hash: string | null }>(
        `SELECT u.id, u.role, u.password_hash AS hash,
                (SELECT count(*)::text FROM api_keys k WHERE k.user_id = u.id) AS keys
           FROM users u WHERE lower(u.email) = lower($1)`,
        [stand.adminEmail],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].role).toBe('admin');
      expect(rows[0].keys).toBe('0');
      expect(rows[0].hash).toBeNull();
    });

    await test.step('2. AC12: signing in as ADMIN_CONTACT_EMAIL (other case) gives an admin session; a new email gives user', async () => {
      const admin = await signedIn({ claims: { 'custom:work_email': stand.adminEmail.toUpperCase() } });
      expect(admin.me).toMatchObject({ email: stand.adminEmail.toLowerCase(), role: 'admin' });
      const fresh = await signedIn({ claims: { 'custom:work_email': addr('first') } });
      expect(fresh.me).toMatchObject({ email: addr('first'), role: 'user' });
    });

    await test.step('3. AC1 + AC3: the authorize request carries PKCE, nonce, the default scopes and identity_provider', async () => {
      const a = await signedIn({ claims: { 'custom:work_email': addr('pkce') } });
      expect(a.result.hops[0]).toBe(`${stand.url}/api/v1/auth/cognito`);
      const authorize = (await readMockLog(oidc.url)).authorize.at(-1);
      expect(authorize).toMatchObject({
        response_type: 'code',
        client_id: oidc.clientId,
        redirect_uri: `${stand.url}/api/v1/auth/cognito/callback`,
        scope: 'openid email profile',
        code_challenge_method: 'S256',
        identity_provider: MODE_E_IDENTITY_PROVIDER,
      });
      expect(authorize?.state).toBeTruthy();
      expect(authorize?.nonce).toBeTruthy();
      expect(authorize?.code_challenge).toBeTruthy();
    });

    await test.step('4. AC1: tampered signature, wrong aud, wrong iss, expired and wrong nonce are each refused', async () => {
      for (const fault of MOCK_OIDC_FAULTS) {
        const email = addr(`fault-${fault}`);
        await refused({ claims: { 'custom:work_email': email }, fault }, 'token');
        expect(await userCount(email), `${fault}: no account is created`).toBe(0);
      }
      // A callback that no sign-in of this session started (forged or replayed): state refusal.
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      contexts.push(ctx);
      const res = await ctx.get('/api/v1/auth/cognito/callback?code=forged&state=forged', { maxRedirects: 0 });
      expect(res.status()).toBe(302);
      expect(res.headers()['location']).toBe('/#/login?oauthError=state');
      // The provider's own error (nothing queued → access_denied) is the generic provider refusal.
      const denied = await followCognitoSignIn(ctx, stand.url, oidc.url, null);
      expect(denied.oauthError).toBe('provider');
    });

    await test.step('5. AC4: email claim order and case; no email → refused; cognito:username is never an email', async () => {
      const existing = await signedIn({ claims: { 'custom:work_email': addr('case') } });
      const again = await signedIn({
        claims: { 'custom:work_email': `  ${addr('case').toUpperCase()} `, 'cognito:username': username('case') },
      });
      expect(again.me?.id).toBe(existing.me?.id);
      expect(again.me?.email).toBe(addr('case'));

      const preferred = await signedIn({
        claims: { 'custom:work_email': addr('custom'), email: addr('std'), 'cognito:username': username('custom') },
      });
      expect(preferred.me?.email).toBe(addr('custom'));
      expect(await userCount(addr('std'))).toBe(0);

      // FR-11: the standard `email` claim is no fallback unless COGNITO_EMAIL_FALLBACK=true (unset here).
      await refused(
        { claims: { email: addr('fallback'), email_verified: true, 'cognito:username': username('fallback') } },
        'email',
      );
      expect(await userCount(addr('fallback'))).toBe(0);

      await refused({ claims: { 'cognito:username': `${username('noemail')}@${SCENARIO_EMAIL_DOMAIN}` } }, 'email');
      await refused({ claims: { 'custom:work_email': '   ', email: 42, 'cognito:username': username('blank') } }, 'email');

      const { rows } = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM users WHERE email LIKE ANY($1::text[])`,
        [usernames.map((u) => `${u}%`)],
      );
      expect(rows[0].n, 'no account is keyed on cognito:username').toBe('0');
    });

    const named = addr('paul');
    const namedSession = await test.step('6. AC4: the display name comes from given+surname, falls back to name, is kept when absent', async () => {
      const first = await signedIn({
        claims: {
          'custom:work_email': named,
          given_name: ' Paul ',
          family_name: 'Atreides',
          name: 'Ignored Name',
        },
      });
      expect(first.me?.display_name).toBe('Paul Atreides');
      const second = await signedIn({ claims: { 'custom:work_email': named, name: 'Muad Dib' } });
      expect(second.me?.display_name).toBe('Muad Dib');
      const third = await signedIn({ claims: { 'custom:work_email': named } });
      expect(third.me?.display_name).toBe('Muad Dib');
      const { rows } = await db.query<{ display_name: string | null }>(
        'SELECT display_name FROM users WHERE email = $1',
        [named],
      );
      expect(rows[0].display_name).toBe('Muad Dib');
      const consent = await third.ctx.put(`/api/v1/user-settings/${DATA_COLLECTION_NOTICE_SETTING}`, {
        data: { value: consentSettingValue() },
      });
      expect(consent.ok()).toBe(true);
      return third;
    });

    await test.step('7. AC4 UI: the user menu shows the display name with the email under it', async () => {
      const { cookies } = await namedSession.ctx.storageState();
      await page.context().addCookies(cookies);
      await page.goto('/#/main');
      const button = page.getByRole('button', { name: 'Muad Dib' });
      const menu = page.getByRole('menu');
      await expect(async () => {
        if (!(await menu.isVisible())) await button.click();
        await expect(menu).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 15_000 });
      await expect(menu.getByTestId('user-menu-name')).toHaveText('Muad Dib');
      await expect(menu.getByText(named, { exact: true })).toBeVisible();
      await expect(menu.getByRole('menuitem')).toHaveText(['Delete account', 'Log out']);
    });

    await test.step('8. AC5: Log out lands on the pool /logout with client_id and logout_uri, then /auth/me is 401', async () => {
      const before = (await readMockLog(oidc.url)).logout.length;
      // The app shows #/login for a moment before it leaves for the pool, so the URL alone does
      // not prove the round trip: wait for the pool's answer first.
      const poolLogout = page.waitForResponse((r) => r.url().startsWith(`${oidc.url}/logout?`));
      await page.getByRole('menu').getByRole('menuitem', { name: 'Log out' }).click();
      await poolLogout;
      await page.waitForURL((url) => url.origin === standOrigin && url.hash.startsWith('#/login'));
      const logout = (await readMockLog(oidc.url)).logout;
      expect(logout.length).toBe(before + 1);
      expect(logout.at(-1)).toEqual({ client_id: oidc.clientId, logout_uri: `${stand.url}/` });
      expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
      expect((await namedSession.ctx.get('/api/v1/auth/me')).status()).toBe(401);
    });

    await test.step('9. AC6: /auth/config and /admin/auth carry the mode and non-secret config only', async () => {
      const res = await api.get('/api/v1/auth/config');
      expect(res.status()).toBe(200);
      const text = await res.text();
      const logoutQuery = new URLSearchParams({ client_id: oidc.clientId, logout_uri: `${stand.url}/` });
      expect(JSON.parse(text)).toEqual({
        mode: 'cognito-oauth',
        cognito: {
          signInUrl: '/api/v1/auth/cognito',
          logoutUrl: `${oidc.url}/logout?${logoutQuery.toString()}`,
          providerLabel: MODE_E_IDENTITY_PROVIDER,
        },
      });
      expect(text.includes(oidc.clientSecret)).toBe(false);

      const admin = await signedIn({ claims: { 'custom:work_email': stand.adminEmail } });
      const adminRes = await admin.ctx.get('/api/v1/admin/auth');
      expect(adminRes.status()).toBe(200);
      const adminText = await adminRes.text();
      expect(JSON.parse(adminText)).toMatchObject({
        mode: 'cognito-oauth',
        cognito: {
          issuer: oidc.issuer,
          domain: oidc.url,
          clientId: oidc.clientId,
          redirectUri: `${stand.url}/api/v1/auth/cognito/callback`,
          logoutUri: `${stand.url}/`,
          scopes: 'openid email profile',
          identityProvider: MODE_E_IDENTITY_PROVIDER,
          emailClaim: 'custom:work_email',
        },
      });
      expect(adminText.includes(oidc.clientSecret)).toBe(false);
    });

    await test.step('10. AC6 UI: the login page has one SSO button; it signs the user back in', async () => {
      await page.goto('/#/login');
      const button = page.getByRole('button', { name: `Sign in with ${MODE_E_IDENTITY_PROVIDER}`, exact: true });
      await expect(button).toBeVisible();
      await expect(page.getByPlaceholder('Password', { exact: true })).toHaveCount(0);
      await expect(page.getByPlaceholder('Email', { exact: true })).toHaveCount(0);
      await queueMockLogin(oidc.url, { claims: { 'custom:work_email': named } });
      await button.click();
      await page.waitForURL((url) => url.origin === standOrigin && !url.hash.startsWith('#/login'));
      const me = await page.request.get('/api/v1/auth/me');
      expect(me.status()).toBe(200);
      expect(await me.json()).toMatchObject({ email: named, display_name: 'Muad Dib' });
    });

    await test.step('11. AC6 UI: a refused sign-in shows its banner on the login page', async () => {
      // A fresh browser: the page above is signed in, and a signed-in SPA leaves /#/login.
      const anonymous = await browser.newPage({ baseURL: stand.url });
      try {
        const banners: Array<[string, string]> = [
          ['domain', 'Your email domain is not allowed on this server — ask your administrator.'],
          ['email', 'Your identity provider did not send an email address.'],
          ['token', `Sign in with ${MODE_E_IDENTITY_PROVIDER} failed. Please try again.`],
        ];
        for (const [code, text] of banners) {
          await anonymous.goto('about:blank');
          await anonymous.goto(`/#/login?oauthError=${code}`);
          await expect(anonymous.getByRole('alert').filter({ hasText: text })).toBeVisible();
        }
      } finally {
        await anonymous.close();
      }
    });

    await test.step('12. AC11: an unlisted domain is refused for a new and an existing user; no row is created', async () => {
      const outsider = addr('outsider', 'caladan.test');
      await refused({ claims: { 'custom:work_email': outsider } }, 'domain');
      expect(await userCount(outsider)).toBe(0);

      const existing = addr('legacy', 'caladan.test');
      await db.query(`INSERT INTO users (email, password_hash, role) VALUES ($1, NULL, 'user')`, [existing]);
      await refused({ claims: { 'custom:work_email': existing } }, 'domain');
      expect(await userCount(existing)).toBe(1);

      // A listed domain in another case still signs in (the allow-list is case-insensitive).
      const listed = `listed-${runId}@${SCENARIO_EMAIL_DOMAIN.toUpperCase()}`;
      const ok = await signedIn({ claims: { 'custom:work_email': listed } });
      expect(ok.me?.email).toBe(listed.toLowerCase());
    });
    // --- 2026-12-04 public-deploy-hardening: FR-11, FR-12, FR-13, FR-34, FR-35 ---
    // Security events are app-log lines only (nothing in the DB): counted in the stand log.
    const standLog = path.join(stand.runDir, 'stand.log');
    const securityEvents = (kind: string): number =>
      fs.existsSync(standLog)
        ? fs.readFileSync(standLog, 'utf8').split('\n').filter((l) => l.includes(`security event ${kind} `)).length
        : 0;
    /** Waits until `kind` has been logged `count` times (skipped when the runner wrote no stand log). */
    const expectSecurityEvents = async (kind: string, count: number) => {
      if (!fs.existsSync(standLog)) return;
      await expect.poll(() => securityEvents(kind), { timeout: 10_000, message: `${kind} logged` }).toBe(count);
    };
    const admin = await test.step('setup: the bootstrap admin signs in through the mock', async () =>
      signedIn({ claims: { 'custom:work_email': stand.adminEmail } }));

    await test.step('13. FR-34: an IdP outside COGNITO_ALLOWED_PROVIDERS and a pool-native user are refused («provider»); a Partner user with an address Partner may not vouch for is refused too; no account is created', async () => {
      const before = securityEvents('cognito_provider_refused');
      const foreign = addr('foreign-idp');
      await refused(
        { claims: { 'custom:work_email': foreign, identities: [{ providerName: 'EvilCorp', providerType: 'OIDC', primary: 'true' }] } },
        'provider',
      );
      const native = addr('native');
      await refused({ claims: { 'custom:work_email': native, identities: [] } }, 'provider');
      const partner = addr('partner');
      await refused(
        { claims: { 'custom:work_email': partner, identities: [{ providerName: 'Partner', providerType: 'SAML', primary: 'true' }] } },
        'provider',
      );
      for (const email of [foreign, native, partner]) expect(await userCount(email), email).toBe(0);
      await expectSecurityEvents('cognito_provider_refused', before + 3);
    });

    await test.step('14. FR-11: the first sign-in binds the account to (iss, sub); the same email with another sub is refused («subject»); after the admin clears the binding it signs in and binds again', async () => {
      const email = addr('bound');
      const first = await signedIn({ claims: { 'custom:work_email': email } });
      const bound = await db.query<{ idp_issuer: string | null; idp_subject: string | null }>(
        'SELECT idp_issuer, idp_subject FROM users WHERE id = $1',
        [first.me!.id],
      );
      expect(bound.rows[0].idp_issuer).toBe(oidc.issuer);
      expect(bound.rows[0].idp_subject).toBeTruthy();
      const mismatches = securityEvents('cognito_subject_mismatch');
      await refused({ claims: { 'custom:work_email': email, sub: `recreated-${runId}` } }, 'subject');
      await expectSecurityEvents('cognito_subject_mismatch', mismatches + 1);
      expect((await first.ctx.get('/api/v1/auth/me')).status(), 'the bound user’s own session is untouched').toBe(200);

      expect((await admin.ctx.post(`/api/v1/admin/users/${first.me!.id}/clear-identity-binding`)).status()).toBe(204);
      const again = await signedIn({ claims: { 'custom:work_email': email, sub: `recreated-${runId}` } });
      expect(again.me?.id).toBe(first.me!.id);
      const rebound = await db.query<{ idp_subject: string | null }>('SELECT idp_subject FROM users WHERE id = $1', [first.me!.id]);
      expect(rebound.rows[0].idp_subject).toBe(`recreated-${runId}`);
    });

    await test.step('15. FR-12: in cognito-oauth the identity provider owns the address — an admin rename → 409, the row keeps its email', async () => {
      const email = addr('renamed');
      const target = await signedIn({ claims: { 'custom:work_email': email } });
      const res = await admin.ctx.patch(`/api/v1/admin/users/${target.me!.id}/email`, { data: { email: addr('takeover') } });
      expect(res.status()).toBe(409);
      expect(await userCount(email)).toBe(1);
      expect(await userCount(addr('takeover'))).toBe(0);
    });

    await test.step('16. FR-30: a disabled account is refused at sign-in («disabled») and its open session ends', async () => {
      const email = addr('disabled');
      const target = await signedIn({ claims: { 'custom:work_email': email } });
      expect((await admin.ctx.post(`/api/v1/admin/users/${target.me!.id}/disable`)).status()).toBe(204);
      expect((await target.ctx.get('/api/v1/auth/me')).status()).toBe(401);
      await refused({ claims: { 'custom:work_email': email } }, 'disabled');
    });

    await test.step('17. FR-35: the sign-in state lives in the signed lh_cognito_tx cookie — a callback without it, or with a state that does not match it, lands on «state»; a burst of /cognito starts writes no auth_sessions rows', async () => {
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      contexts.push(ctx);
      const location = async (path: string) => {
        const res = await ctx.get(path, { maxRedirects: 0 });
        expect(res.status(), path).toBeGreaterThanOrEqual(300);
        expect(res.status(), path).toBeLessThan(400);
        return res.headers()['location'] ?? '';
      };
      expect(await location('/api/v1/auth/cognito/callback?code=forged&state=forged')).toBe('/#/login?oauthError=state');
      // A real start sets the cookie; a callback whose state is not that sign-in's is refused.
      const start = await ctx.get('/api/v1/auth/cognito', { maxRedirects: 0 });
      const txCookie = start.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie' && h.value.startsWith('lh_cognito_tx='));
      expect(txCookie, 'the start sets lh_cognito_tx').toBeTruthy();
      expect(txCookie!.value).toMatch(/HttpOnly/i);
      expect(await location('/api/v1/auth/cognito/callback?code=forged&state=not-this-one')).toBe('/#/login?oauthError=state');

      const sessions = async () =>
        Number((await db.query<{ n: string }>('SELECT count(*)::text AS n FROM auth_sessions')).rows[0].n);
      const before = await sessions();
      const burst = await pwRequest.newContext({ baseURL: stand.url });
      contexts.push(burst);
      for (let i = 0; i < 30; i += 1) {
        const res = await burst.get('/api/v1/auth/cognito', { maxRedirects: 0, headers: { Cookie: '' } });
        expect(res.status()).toBe(302);
      }
      expect(await sessions(), 'anonymous /cognito starts store no session').toBe(before);
    });

    await test.step('18. M2M (2026-12-23 m2m-platform-token AC-5, AC-9): a user the platform created by email signs in through the provider into the same account; the platform can neither change the address nor get a password link', async () => {
      const m2m = m2mClient(stand.url, STAND_M2M_TOKEN);
      const user = await createM2mUser(m2m, { email: addr('m2m'), sendSetPasswordEmail: true });
      expect(user.emailDelivery).toBe('not_available');
      const first = await signedIn({ claims: { 'custom:work_email': user.email.toUpperCase() } });
      expect(first.me).toMatchObject({ id: user.id, email: user.email, role: 'user' });
      expect(await userCount(user.email)).toBe(1);
      await m2m.expectError(409, 'email_managed_by_idp', 'PATCH', `/users/${user.id}`, { email: addr('m2m-renamed') });
      await m2m.expectError(404, 'route_not_found', 'POST', `/users/${user.id}/password-link`);
      expect(await userCount(user.email)).toBe(1);
    });
  } finally {
    await Promise.all(contexts.map((c) => c.dispose()));
  }
});
