// S-AUTH-07. The mode matrix: what exists in this auth mode and what answers 404
// (docs/qaa-overview/scenarios/01-auth-access-admin.md §S-AUTH-07; every mode: A, B, C, D, E).
//
// «Exists» means the route got past AuthModeGuard: any status but 404 (an empty body then
// answers 400/401, which is enough — no account is created or logged into). A route the mode does
// not know answers 404 (never 403), with or without a session.
//
// Secrets: the stand's environment is set by the runner, and the only secret value a scenario can
// know is the database URL (`DATABASE_URL`, shared with the `db` fixture); SMTP_PASSWORD,
// AZURE_CLIENT_SECRET and COGNITO_CLIENT_SECRET are checked too when the runner's environment sets
// them, and in mode E the mock OIDC provider's client secret the stand runs with (STAND_OIDC_CLIENT_SECRET). The bodies of
// `/auth/config` and `/admin/auth` must contain none of those values (checked by value, not by
// key name).
//
// Replaces:
//   - server/src/auth/guards/auth-mode.guard.spec.ts (3) — partly, see the design «Что теряем»
//   - server/src/auth/auth.controller.spec.ts (5, `GET config` without secrets)
//   - server/src/auth/auth.service.spec.ts (4, partly)
//   - server/test/admin-auth.e2e-spec.ts, «returns the config without secrets» (2)
//   Closes F.1 #2 (identify/azure = 404) and #10 (comparison with the real secret values).
import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { createHash, randomBytes } from 'crypto';
import { test, expect, loginPastBackoff } from '../fixtures';
import { createM2mUser, m2mClient } from '../helpers/m2m';
import { extractTokenFromEmailBody, findLatestMessageTo } from '../helpers/mailpit';
import { DEFAULT_ADMIN_CONTACT_EMAIL, DEFAULT_DATABASE_URL, SCENARIO_EMAIL_DOMAIN, STAND_M2M_TOKEN, type AuthMode } from '../modes';

type Call = { method: 'GET' | 'POST'; path: string };

/** Mode 1 identity hint header (server/src/auth/identify-hint.middleware.ts, a registered twin). */
const IDENTIFY_AS_HEADER = 'X-LogHub-Identify-As';

const MODE_ROUTES: Record<string, Call> = {
  identify: { method: 'POST', path: '/api/v1/auth/identify' },
  'local-check': { method: 'GET', path: '/api/v1/auth/local-check' },
  signup: { method: 'POST', path: '/api/v1/auth/signup' },
  login: { method: 'POST', path: '/api/v1/auth/login' },
  'confirm-email': { method: 'POST', path: '/api/v1/auth/confirm-email' },
  'resend-confirmation': { method: 'POST', path: '/api/v1/auth/resend-confirmation' },
  'forgot-password': { method: 'POST', path: '/api/v1/auth/forgot-password' },
  'reset-password': { method: 'POST', path: '/api/v1/auth/reset-password' },
  'change-password': { method: 'POST', path: '/api/v1/auth/change-password' },
  azure: { method: 'GET', path: '/api/v1/auth/azure' },
  'azure-callback': { method: 'GET', path: '/api/auth/callback' },
  cognito: { method: 'GET', path: '/api/v1/auth/cognito' },
  'cognito-callback': { method: 'GET', path: '/api/v1/auth/cognito/callback' },
};

/** Routes that exist in each mode (`@AllowedAuthModes` in auth.controller.ts / azure-callback.controller.ts / cognito.controller.ts). */
const EXISTS: Record<AuthMode, readonly string[]> = {
  none: ['identify', 'local-check'],
  password: ['signup', 'login', 'forgot-password', 'reset-password', 'change-password'],
  'password-confirm': [
    'signup',
    'login',
    'confirm-email',
    'resend-confirmation',
    'forgot-password',
    'reset-password',
    'change-password',
  ],
  'strict-managed': ['login', 'forgot-password', 'reset-password', 'change-password'],
  // Stand mode E: only its own sign-in pair. Without a queued login the start route still answers
  // 302 (to the mock's authorize) and the bare callback 302 to /#/login?oauthError=state.
  'cognito-oauth': ['cognito', 'cognito-callback'],
};

/** Routes without `@AllowedAuthModes`: alive in every mode. */
const EVERY_MODE: Call[] = [
  { method: 'GET', path: '/api/v1/auth/config' },
  { method: 'GET', path: '/api/v1/auth/me' },
  { method: 'POST', path: '/api/v1/auth/logout' },
];

function call(ctx: APIRequestContext, { method, path }: Call) {
  return method === 'GET' ? ctx.get(path, { maxRedirects: 0 }) : ctx.post(path, { data: {}, maxRedirects: 0 });
}

/** Secret values the stand really runs with and the scenario can know. */
function knownSecrets(oidcClientSecret: string | undefined): string[] {
  const values: string[] = [];
  const dbUrl = process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
  values.push(dbUrl);
  const dbPassword = decodeURIComponent(new URL(dbUrl).password);
  // A two-letter dev password such as the default `pw` would match unrelated text.
  if (dbPassword.length >= 4) values.push(dbPassword);
  for (const name of ['SMTP_PASSWORD', 'AZURE_CLIENT_SECRET', 'COGNITO_CLIENT_SECRET']) {
    const value = process.env[name];
    if (value && value.length >= 4) values.push(value);
  }
  // Mode E: the stand's COGNITO_CLIENT_SECRET is the per-run secret of its mock OIDC provider.
  if (oidcClientSecret && oidcClientSecret.length >= 4) values.push(oidcClientSecret);
  return values;
}

/** Admin user provisioning (admin-user-provisioning.controller.ts): strict-managed only. */
const PROVISIONING_ROUTES = (anyUserId: number): Array<{ name: string; path: string }> => [
  { name: 'admin create user', path: '/api/v1/admin/users' },
  { name: 'admin password link', path: `/api/v1/admin/users/${anyUserId}/password-link` },
];

test('@S-AUTH-07 mode matrix: what exists in this mode and what answers 404 @mode-a @mode-b @mode-c @mode-d @mode-e', async ({
  stand,
  api,
  db,
  users,
}) => {
  const admin = await users.user('admin');
  const member = await users.user('user');
  const secrets = knownSecrets(stand.oidc?.clientSecret);
  if (stand.authMode === 'cognito-oauth') expect(secrets).toContain(stand.oidc?.clientSecret);
  const expectNoSecrets = (text: string, what: string) => {
    for (const secret of secrets) expect(text.includes(secret), `${what} leaks a secret value`).toBe(false);
  };

  await test.step('1. without a cookie: GET /auth/config → 200 with the mode and no secret', async () => {
    const res = await api.get('/api/v1/auth/config');
    expect(res.status()).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body.mode).toBe(stand.authMode);
    expect(body).not.toHaveProperty('azure');
    // cognito only in cognito-oauth (mode E), with exactly the three non-secret fields.
    if (stand.authMode === 'cognito-oauth') {
      expect(Object.keys((body.cognito ?? {}) as Record<string, unknown>).sort()).toEqual([
        'logoutUrl',
        'providerLabel',
        'signInUrl',
      ]);
    } else {
      expect(body).not.toHaveProperty('cognito');
    }
    // adminContactEmail belongs to the password modes only, and is present when configured:
    // the runner sets ADMIN_CONTACT_EMAIL in mode B (required there), not in C; mode D uses the
    // per-run bootstrap admin address.
    if (stand.authMode === 'none' || stand.authMode === 'cognito-oauth') {
      expect(body).not.toHaveProperty('adminContactEmail');
    } else if (stand.authMode === 'password-confirm') {
      expect(body.adminContactEmail).toBe(DEFAULT_ADMIN_CONTACT_EMAIL);
    } else if (stand.authMode === 'strict-managed') {
      expect(body.adminContactEmail).toBe(stand.adminEmail);
    }
    // passwordResetAvailable belongs to the password modes only: B and D run with Mailpit as
    // their relay (true), C runs without SMTP_HOST (false, reset unavailable).
    if (stand.authMode === 'none' || stand.authMode === 'cognito-oauth') {
      expect(body).not.toHaveProperty('passwordResetAvailable');
    } else {
      expect(body.passwordResetAvailable).toBe(
        stand.authMode === 'password-confirm' || stand.authMode === 'strict-managed',
      );
    }
    expectNoSecrets(text, 'GET /api/v1/auth/config');
  });

  await test.step('2. every mode-specific route, without and with a session: exists or 404', async () => {
    const exists = new Set(EXISTS[stand.authMode]);
    // A fresh context per call: in mode A an anonymous /auth/me logs the context in (AutoIdentifyGuard).
    for (const [name, route] of Object.entries(MODE_ROUTES)) {
      for (const who of ['anonymous', 'member'] as const) {
        const ctx = who === 'member' ? member.api : await pwRequest.newContext({ baseURL: stand.url });
        try {
          const status = (await call(ctx, route)).status();
          if (exists.has(name)) {
            expect(status, `${name} (${who}) must exist in ${stand.authMode}`).not.toBe(404);
          } else {
            expect(status, `${name} (${who}) must be 404 in ${stand.authMode}`).toBe(404);
          }
        } finally {
          if (who === 'anonymous') await ctx.dispose();
        }
      }
    }
    for (const route of EVERY_MODE) {
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      try {
        expect((await call(ctx, route)).status(), `${route.path} lives in every mode`).not.toBe(404);
      } finally {
        await ctx.dispose();
      }
    }
  });

  await test.step('2b. admin user provisioning: 404 for every caller outside strict-managed', async () => {
    // Empty bodies only: in strict-managed the anonymous call stops at 401 and the member's at 403,
    // before the per-IP email limiter, so this step sends no email in mode D.
    for (const route of PROVISIONING_ROUTES(member.id)) {
      const anonymous = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const callers = [
          ['anonymous', anonymous],
          ['member', member.api],
          ['admin', admin.api],
        ] as const;
        for (const [who, ctx] of callers) {
          if (stand.authMode === 'strict-managed' && who === 'admin') continue;
          const status = (await ctx.post(route.path, { data: {}, maxRedirects: 0 })).status();
          if (stand.authMode === 'strict-managed') {
            expect(status, `${route.name} (${who}) in strict-managed`).toBe(who === 'anonymous' ? 401 : 403);
          } else {
            expect(status, `${route.name} (${who}) must be 404 in ${stand.authMode}`).toBe(404);
          }
        }
      } finally {
        await anonymous.dispose();
      }
    }
  });

  if (stand.authMode === 'none') {
    await test.step('2. mode none: identify from localhost with a new e-mail → 200', async () => {
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const email = `matrix-${randomBytes(4).toString('hex')}@${SCENARIO_EMAIL_DOMAIN}`;
        const res = await ctx.post('/api/v1/auth/identify', { data: { email } });
        expect(res.status()).toBe(200);
        expect(await res.json()).toMatchObject({ email });
      } finally {
        await ctx.dispose();
      }
    });

    await test.step('2c. mode none: the installer self-check sees this caller as local', async () => {
      // What install.ps1 / install.sh call after `docker compose up -d`: the stand runs on the host,
      // so the peer is loopback and nothing needs adding to AUTH_NONE_TRUSTED_PEERS.
      const res = await api.get('/api/v1/auth/local-check');
      expect(res.status()).toBe(200);
      const body = (await res.json()) as { local: boolean; peer: string };
      expect(body.local).toBe(true);
      expect(['127.0.0.1', '::1']).toContain(body.peer);
    });

    await test.step('2d. mode none: X-LogHub-Identify-As signs a cookie-less request in as that user, for that request only', async () => {
      // The VS Code extension's frames (2026-12-19 vscode-extension): the cookie never sticks in a
      // webview, so every request names its user. B gets B's own /auth/me and B's repository list
      // (a normal SessionAuthGuard route) and the folder lookup, and no session cookie is written.
      const repoUrl = `https://github.com/scenario/identify-hint-${randomBytes(4).toString('hex')}`;
      const { rows } = await db.query<{ id: number }>(
        'INSERT INTO repositories (repo_url, user_id) VALUES ($1, $2) RETURNING id',
        [repoUrl, member.id],
      );
      const repoId = rows[0].id;
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const headers = { [IDENTIFY_AS_HEADER]: member.email };
        const me = await ctx.get('/api/v1/auth/me', { headers });
        expect(me.status()).toBe(200);
        expect(((await me.json()) as { email: string }).email).toBe(member.email);
        expect(me.headers()['set-cookie'], 'the hint writes no session').toBeUndefined();

        const repos = await ctx.get('/api/v1/repositories', { headers });
        expect(repos.status()).toBe(200);
        expect((await repos.json()) as Array<{ id: number }>).toEqual([expect.objectContaining({ id: repoId, repoUrl })]);

        const lookup = await ctx.get('/api/v1/repositories/lookup', {
          headers,
          params: { repo: `git@github.com:${repoUrl.slice('https://github.com/'.length)}.git` },
        });
        expect(lookup.status()).toBe(200);
        expect(await lookup.json()).toEqual({ repoId });

        // The next request without the header is not signed in by the previous one.
        expect((await ctx.get('/api/v1/repositories')).status()).toBe(401);
      } finally {
        await ctx.dispose();
      }
    });

    await test.step('2e. mode none: a hint naming no user → 401, with no auto-identify fallback', async () => {
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const headers = { [IDENTIFY_AS_HEADER]: `nobody-${randomBytes(4).toString('hex')}@${SCENARIO_EMAIL_DOMAIN}` };
        expect((await ctx.get('/api/v1/auth/me', { headers })).status()).toBe(401);
        expect((await ctx.get('/api/v1/repositories', { headers })).status()).toBe(401);
      } finally {
        await ctx.dispose();
      }
    });
  } else {
    await test.step('2d. other modes: X-LogHub-Identify-As is ignored', async () => {
      const ctx = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const headers = { [IDENTIFY_AS_HEADER]: member.email };
        expect((await ctx.get('/api/v1/auth/me', { headers })).status()).toBe(401);
        expect((await ctx.get('/api/v1/repositories', { headers })).status()).toBe(401);
      } finally {
        await ctx.dispose();
      }
    });
  }

  await test.step('3–4. ADMIN: GET /admin/auth → the mode and only non-secret fields', async () => {
    const res = await admin.api.get('/api/v1/admin/auth');
    expect(res.status()).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as {
      mode?: string;
      smtp?: Record<string, unknown>;
      azure?: unknown;
      cognito?: Record<string, unknown>;
    };
    expect(body.mode).toBe(stand.authMode);
    expect(body.azure).toBeUndefined();
    if (stand.authMode === 'cognito-oauth') {
      expect(Object.keys(body.cognito ?? {}).sort()).toEqual([
        'clientId',
        'domain',
        'emailClaim',
        'identityProvider',
        'issuer',
        'logoutUri',
        'redirectUri',
        'scopes',
      ]);
    } else {
      expect(body.cognito).toBeUndefined();
    }
    // No SMTP card without a relay: modes A and E never use SMTP, mode C runs without SMTP_HOST.
    if (stand.authMode !== 'password-confirm' && stand.authMode !== 'strict-managed') {
      expect(body.smtp).toBeUndefined();
    } else {
      expect(Object.keys(body.smtp ?? {}).sort()).toEqual(['from', 'host', 'port']);
    }
    expectNoSecrets(text, 'GET /api/v1/admin/auth');
  });

  if (stand.authMode === 'password') {
    await test.step('4a. mode password without SMTP: forgot-password → email_delivery «failed», no reset token', async () => {
      const anonymous = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const res = await anonymous.post('/api/v1/auth/forgot-password', { data: { email: member.email } });
        expect(res.status()).toBe(200);
        expect(await res.json()).toEqual({ email_delivery: 'failed' });
      } finally {
        await anonymous.dispose();
      }
      const { rows } = await db.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM password_reset_tokens WHERE user_id = $1',
        [member.id],
      );
      expect(rows[0].n).toBe('0');
    });
  }

  await test.step('5. public resources answer without a session; /ping needs one', async () => {
    for (const path of ['/health', '/health/version', '/api/v1/model-pricing', '/static/artisyn-hooks-installer.tgz']) {
      expect((await api.get(path)).status(), path).toBe(200);
    }
    const anonymous = await pwRequest.newContext({ baseURL: stand.url });
    try {
      expect((await anonymous.get('/api/v1/ping')).status()).toBe(401);
    } finally {
      await anonymous.dispose();
    }
    expect((await member.api.get('/api/v1/ping')).status()).toBe(204);
  });

  await test.step('6. VS Code sign-in (2026-12-19 vscode-extension FR-12), every mode: a signed-in browser gets a one-time code for a PKCE challenge, the verifier turns it into a vscode token, Bearer signs requests in, a hook key never does, revoking ends it', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = 'http://127.0.0.1:43219/callback';
    const anonymous = await pwRequest.newContext({ baseURL: stand.url });
    try {
      // Only redirects on the user's own machine; only a signed-in browser.
      expect(
        (await member.api.post('/api/v1/vscode/auth/code', { data: { codeChallenge: challenge, redirectUri: 'https://example.com/cb' } })).status(),
      ).toBe(400);
      expect(
        (await anonymous.post('/api/v1/vscode/auth/code', { data: { codeChallenge: challenge, redirectUri } })).status(),
      ).toBe(401);
      const codeRes = await member.api.post('/api/v1/vscode/auth/code', {
        data: { codeChallenge: challenge, redirectUri, clientName: 'S-AUTH-07' },
      });
      expect(codeRes.status()).toBe(201);
      const { code } = (await codeRes.json()) as { code: string };

      const exchange = (codeVerifier: string) =>
        anonymous.post('/api/v1/vscode/auth/token', { data: { code, codeVerifier, redirectUri } });
      expect((await exchange(randomBytes(32).toString('base64url'))).status(), 'a wrong verifier').toBe(400);
      const tokenRes = await exchange(verifier);
      expect(tokenRes.status()).toBe(201);
      const token = (await tokenRes.json()) as { token: string; keyId: number; keyName: string; email: string };
      expect(token.email).toBe(member.email);
      expect(token.keyName).toMatch(/^VS Code · S-AUTH-07 · /);
      expect((await exchange(verifier)).status(), 'the code works once').toBe(400);

      const { rows } = await db.query<{ kind: string; user_id: number }>('SELECT kind, user_id FROM api_keys WHERE id = $1', [token.keyId]);
      expect(rows[0]).toEqual({ kind: 'vscode', user_id: member.id });

      const bearer = { Authorization: `Bearer ${token.token}` };
      const me = await anonymous.get('/api/v1/auth/me', { headers: bearer });
      expect(me.status()).toBe(200);
      expect(((await me.json()) as { email: string }).email).toBe(member.email);
      expect(me.headers()['set-cookie'], 'a Bearer request opens no session').toBeUndefined();
      expect(
        (await anonymous.post('/api/v1/vscode/auth/code', { headers: bearer, data: { codeChallenge: challenge, redirectUri } })).status(),
        'a token cannot mint more tokens',
      ).toBe(403);

      // A hook key lives in plain files inside repositories: it never signs anyone in.
      const hookRes = await member.api.post('/api/v1/api-keys', { data: { name: `s-auth-07-hook-${randomBytes(3).toString('hex')}` } });
      const hook = (await hookRes.json()) as { id: number; key: string; kind: string };
      expect(hook.kind).toBe('hook');
      expect((await anonymous.get('/api/v1/auth/me', { headers: { Authorization: `Bearer ${hook.key}` } })).status()).toBe(401);
      expect((await member.api.delete(`/api/v1/api-keys/${hook.id}`)).status()).toBe(204);

      // Sign-out: the extension revokes its own token with it.
      expect((await anonymous.delete(`/api/v1/api-keys/${token.keyId}`, { headers: bearer })).status()).toBe(204);
      expect((await anonymous.get('/api/v1/auth/me', { headers: bearer })).status(), 'a revoked token').toBe(401);
    } finally {
      await anonymous.dispose();
    }
  });

  // Mode E: S-AUTH-10, step 18.
  if (stand.authMode !== 'cognito-oauth') {
    await test.step('7. M2M (2026-12-23 m2m-platform-token AC-5): a user the platform created by email signs in for the first time by the path of this mode, into the same account; no second one appears', async () => {
      const m2m = m2mClient(stand.url, STAND_M2M_TOKEN);
      const runId = randomBytes(4).toString('hex');
      const addr = (label: string) => `m2m-${label}-${runId}@${SCENARIO_EMAIL_DOMAIN}`;
      const password = `M2m-${runId}-Pass1!`;
      const anonymous = await pwRequest.newContext({ baseURL: stand.url });
      const contexts = [anonymous];

      const redeem = async (tokenSource: string) => {
        const res = await anonymous.post('/api/v1/auth/reset-password', {
          data: { token: extractTokenFromEmailBody(tokenSource), password, passwordConfirm: password },
        });
        expect(res.ok(), `reset-password: ${await res.text()}`).toBe(true);
      };
      const login = async (email: string) => {
        const ctx = await pwRequest.newContext({ baseURL: stand.url });
        contexts.push(ctx);
        return { ctx, res: await loginPastBackoff(ctx, email, password) };
      };
      const expectSameAccount = async (ctx: APIRequestContext, user: { id: number; email: string }) => {
        const me = await ctx.get('/api/v1/auth/me');
        expect(me.status()).toBe(200);
        expect(await me.json()).toMatchObject({ id: user.id, email: user.email });
        const { rows } = await db.query<{ id: number }>('SELECT id FROM users WHERE lower(email) = lower($1)', [user.email]);
        expect(rows).toEqual([{ id: user.id }]);
      };
      const expectSignIn = async (user: { id: number; email: string }) => {
        const { ctx, res } = await login(user.email);
        expect(res.ok(), `login ${user.email}: ${await res.text()}`).toBe(true);
        await expectSameAccount(ctx, user);
      };
      const forgotPassword = async (email: string) => {
        const res = await anonymous.post('/api/v1/auth/forgot-password', { data: { email } });
        expect(res.status()).toBe(200);
      };
      const expectSignupTaken = async (email: string) => {
        const res = await anonymous.post('/api/v1/auth/signup', { data: { email, password, passwordConfirm: password } });
        expect(res.status(), 'a signup makes no second account').toBe(409);
      };

      /** The link an admin copies in the admin panel (Users → Reset Password). */
      const adminLink = async (userId: number): Promise<string> => {
        const res = await admin.api.post(`/api/v1/users/${userId}/reset-password-link`);
        expect(res.status()).toBe(200);
        const body: { resetUrl: string } = await res.json();
        return body.resetUrl;
      };

      try {
        // A password link is a sign-in as that person: the token cannot get one in any mode.
        const victim = await createM2mUser(m2m, { email: addr('nolink') });
        await m2m.expectError(404, 'route_not_found', 'POST', `/users/${victim.id}/password-link`);
        const { rows: links } = await db.query('SELECT 1 FROM password_reset_tokens WHERE user_id = $1', [victim.id]);
        expect(links).toEqual([]);

        if (stand.authMode === 'none') {
          const user = await createM2mUser(m2m, { email: addr('plain'), sendSetPasswordEmail: true });
          expect(user.emailDelivery).toBe('not_available');
          expect((await anonymous.post('/api/v1/auth/identify', { data: { email: user.email.toUpperCase() } })).status()).toBe(200);
          await expectSameAccount(anonymous, user);
        }

        if (stand.authMode === 'password') {
          // No mail on this stand: an admin of Log Hub hands the link to the person.
          const user = await createM2mUser(m2m, { email: addr('link'), sendSetPasswordEmail: true });
          expect(user.emailDelivery).toBe('not_available');
          await expectSignupTaken(user.email);
          await redeem(await adminLink(user.id));
          await expectSignIn(user);
        }

        if (stand.authMode === 'password-confirm') {
          const emailed = await createM2mUser(m2m, { email: addr('emailed'), sendSetPasswordEmail: true });
          expect(emailed.emailDelivery).toBe('sent');
          await expectSignupTaken(emailed.email);
          // The link reached the mailbox, so using it confirms the address too.
          await redeem(await findLatestMessageTo(emailed.email));
          await expectSignIn(emailed);

          const forgot = await createM2mUser(m2m, { email: addr('forgot') });
          await forgotPassword(forgot.email);
          await redeem(await findLatestMessageTo(forgot.email));
          await expectSignIn(forgot);

          // A link handed over by an admin proves nothing about the mailbox.
          const handed = await createM2mUser(m2m, { email: addr('handed') });
          await redeem(await adminLink(handed.id));
          expect((await login(handed.email)).res.ok(), 'the address is still to be confirmed').toBe(false);
        }

        if (stand.authMode === 'strict-managed') {
          const emailed = await createM2mUser(m2m, { email: addr('emailed'), sendSetPasswordEmail: true });
          expect(emailed.emailDelivery).toBe('sent');
          await redeem(await findLatestMessageTo(emailed.email));
          await expectSignIn(emailed);

          const forgot = await createM2mUser(m2m, { email: addr('forgot') });
          await forgotPassword(forgot.email);
          await redeem(await findLatestMessageTo(forgot.email));
          await expectSignIn(forgot);

          // AC-9: the account stays, its password does not.
          const renamed = await m2m.expectCall(200, 'PATCH', `/users/${emailed.id}`, { email: addr('renamed') });
          expect(renamed).toMatchObject({ id: emailed.id, email: addr('renamed'), passwordSet: false });
          expect((await login(addr('renamed'))).res.ok()).toBe(false);
        }
      } finally {
        await Promise.all(contexts.map((c) => c.dispose()));
      }
    });
  }
});
