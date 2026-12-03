// Real-AWS acceptance run of AUTH_MODE=cognito-oauth: starts the built scenario stand
// (tmp/scenarios/stand/index.js) on http://localhost:<port> in a fresh scn_e_* schema, pointed at
// the pool from provision.js, and drives the real Cognito hosted UI with Playwright.
// The stand process is killed and its schema dropped in `finally`; the pool is deleted by teardown.js.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from 'playwright';
import { DEFAULT_DATABASE_URL, standEnv } from '../../../tests/scenarios/modes.ts';
import { passthroughEnv } from '../../../scripts/scenarios/stand.mjs';
import { STAND_DIR } from '../../../scripts/scenarios/build-stand.mjs';
import { killTree } from '../../../.claude/skills/big-prod-e2e-test/scripts/lib/proc.mjs';

const require = createRequire(import.meta.url);
const { readState, writeState, readEnvFile } = require('./aws-cli.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`);
}

async function waitForHealth(url, child, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`stand exited with ${child.exitCode}; see out/stand.log`);
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('stand did not answer /health in time; see out/stand.log');
}

async function hostedUiLogin(page, email, password) {
  const user = page.locator('input[name="username"]:visible');
  await user.waitFor({ timeout: 30_000 });
  await user.fill(email);
  await page.locator('input[name="password"]:visible').fill(password);
  await page.locator('input[name="signInSubmitButton"]:visible, button[type="submit"]:visible').first().click();
}

async function signIn(page, base, email, password) {
  await page.goto(`${base}/#/login`);
  const button = page.getByRole('button', { name: /^Sign in with / }).or(page.getByRole('link', { name: /^Sign in with / }));
  await button.first().click();
  await page.waitForURL((u) => u.hostname.endsWith('amazoncognito.com'), { timeout: 30_000 });
  const authorizeUrl = new URL(page.url());
  await hostedUiLogin(page, email, password);
  await page.waitForURL((u) => u.origin === base, { timeout: 30_000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  return authorizeUrl;
}

async function me(page, base) {
  const res = await page.request.get(`${base}/api/v1/auth/me`);
  return { status: res.status(), body: res.ok() ? await res.json() : null };
}

async function main() {
  const state = readState();
  const env = readEnvFile();
  if (!state.poolId || !env.COGNITO_CLIENT_SECRET) throw new Error('run provision.js first');
  const entry = path.join(STAND_DIR, 'index.js');
  if (!fs.existsSync(entry)) throw new Error(`${entry} not found — build the stand first (node scripts/scenarios/build-stand.mjs)`);
  fs.mkdirSync(OUT, { recursive: true });

  const port = Number(env.E2E_PORT);
  const base = `http://localhost:${port}`;
  const databaseUrl = process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
  const schema = `scn_e_${crypto.randomBytes(4).toString('hex')}`;
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  await db.query(`CREATE SCHEMA "${schema}"`);
  Object.assign(state, { schema, databaseUrl });
  writeState(state);

  const runDir = path.join(OUT, 'run');
  fs.mkdirSync(runDir, { recursive: true });
  const appEnv = {
    ...passthroughEnv(),
    ...standEnv({
      mode: 'e',
      port,
      databaseUrl,
      schema,
      runDir,
      joinPath: path.join,
      sessionSecret: crypto.randomBytes(48).toString('hex'),
      adminContactEmail: env.E2E_ADMIN_EMAIL,
      publicBaseUrl: base,
      cognito: {
        issuer: env.COGNITO_ISSUER,
        domain: env.COGNITO_DOMAIN,
        clientId: env.COGNITO_CLIENT_ID,
        clientSecret: env.COGNITO_CLIENT_SECRET,
      },
    }),
    ALLOWED_EMAIL_DOMAINS: 'example.com',
    COGNITO_EMAIL_CLAIM: 'custom:user_mail',
    COGNITO_IDENTITY_PROVIDER: 'COGNITO',
  };
  const logFd = fs.openSync(path.join(OUT, 'stand.log'), 'w');
  const child = spawn(process.execPath, [entry], { cwd: runDir, env: appEnv, windowsHide: true, stdio: ['ignore', logFd, logFd] });
  fs.closeSync(logFd);

  let browser;
  try {
    await waitForHealth(base, child);
    check('stand starts in cognito-oauth against the real pool (startup validation + bootstrap)', true);

    const boot = await db.query(`SELECT role, password_hash FROM "${schema}".users WHERE email = $1`, [env.E2E_ADMIN_EMAIL]);
    check('bootstrap inserted ADMIN_CONTACT_EMAIL as a password-less admin', boot.rows[0]?.role === 'admin' && boot.rows[0]?.password_hash == null);

    const cfg = await (await fetch(`${base}/api/v1/auth/config`)).json();
    const cfgText = JSON.stringify(cfg);
    check('GET /auth/config: mode + cognito block, no secret', cfg.mode === 'cognito-oauth' && cfg.cognito?.signInUrl && !cfgText.includes(env.COGNITO_CLIENT_SECRET), cfgText);
    const logoutUrl = new URL(cfg.cognito.logoutUrl);
    check('logoutUrl = <domain>/logout with client_id + logout_uri',
      logoutUrl.origin === env.COGNITO_DOMAIN && logoutUrl.pathname === '/logout'
        && logoutUrl.searchParams.get('client_id') === env.COGNITO_CLIENT_ID
        && logoutUrl.searchParams.get('logout_uri') === env.COGNITO_LOGOUT_URI);

    browser = await chromium.launch();

    // 1. Regular user: custom claim, lower-cased email, display name from `name`, role user.
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const authorize = await signIn(page, base, env.E2E_USER_EMAIL, env.E2E_USER_PASSWORD);
      const q = authorize.searchParams;
      check('authorize request: PKCE S256, state, nonce, scope, identity_provider',
        q.get('code_challenge_method') === 'S256' && q.get('code_challenge') && q.get('state') && q.get('nonce')
          && q.get('scope') === 'openid email profile' && q.get('identity_provider') === 'COGNITO',
        authorize.search.replace(/(state|nonce|code_challenge)=[^&]+/g, '$1=…'));
      const expected = `real.user.${env.E2E_SUFFIX}@example.com`;
      const m = await me(page, base);
      check('user signed in via real hosted UI; /auth/me 200', m.status === 200, `status ${m.status}`);
      check('email comes from COGNITO_EMAIL_CLAIM, lower-cased', m.body?.email === expected, m.body?.email);
      check('role is user', m.body?.role === 'user', m.body?.role);
      check('display_name from `name` claim', m.body?.display_name === 'Real E2e User', String(m.body?.display_name));
      const rows = await db.query(`SELECT email FROM "${schema}".users`);
      check('cognito:username (UUID) never stored as an email', rows.rows.every((r) => !/^[0-9a-f-]{36}$/.test(r.email)), rows.rows.map((r) => r.email).join(', '));

      await page.goto(`${base}/#/main`);
      // First sign-in shows the data collection notice; accept it like a real user.
      const accept = page.getByRole('button', { name: 'I understand and accept' });
      if (await accept.waitFor({ timeout: 15_000 }).then(() => true, () => false)) await accept.click();
      const nameButton = page.getByRole('button', { name: 'Real E2e User' });
      await nameButton.waitFor({ timeout: 20_000 });
      await nameButton.click();
      const menu = page.getByRole('menu');
      check('user menu shows the display name', (await menu.getByTestId('user-menu-name').textContent())?.trim() === 'Real E2e User');
      const seen = [];
      // Cognito /logout answers with a 302, so it never commits as a frame navigation: watch requests.
      page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) seen.push(r.url()); });
      await menu.getByRole('menuitem', { name: 'Log out' }).click();
      await page.waitForURL((u) => u.origin === base && u.hash.startsWith('#/login'), { timeout: 30_000 });
      check('Log out went through the real Cognito /logout and back to Log Hub',
        seen.some((u) => u.startsWith(`${env.COGNITO_DOMAIN}/logout`)), seen.map((u) => new URL(u).origin + new URL(u).pathname).join(' → '));
      check('/auth/me is 401 after logout', (await me(page, base)).status === 401);

      // The Cognito session cookie is gone: the next sign-in shows the login form again.
      await page.getByRole('button', { name: /^Sign in with / }).first().click();
      await page.waitForURL((u) => u.hostname.endsWith('amazoncognito.com'), { timeout: 30_000 });
      const formShown = await page.locator('input[name="password"]:visible').first().isVisible({ timeout: 15_000 }).catch(() => false);
      check('after logout the hosted UI asks for the password again', formShown);
      await ctx.close();
    }

    // 2. Bootstrap admin: email fallback (no custom claim), stays admin, no display name.
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await signIn(page, base, env.E2E_ADMIN_EMAIL, env.E2E_ADMIN_PASSWORD);
      const m = await me(page, base);
      check('ADMIN_CONTACT_EMAIL signs in as admin (email claim fallback)', m.body?.role === 'admin' && m.body?.email === env.E2E_ADMIN_EMAIL, `${m.body?.email} / ${m.body?.role}`);
      check('display_name stays null without name claims', m.body?.display_name === null, String(m.body?.display_name));
      const adminCfg = await page.request.get(`${base}/api/v1/admin/auth`);
      if (adminCfg.ok()) {
        const text = await adminCfg.text();
        check('admin auth config: cognito block without the secret', text.includes(env.COGNITO_CLIENT_ID) && !text.includes(env.COGNITO_CLIENT_SECRET));
      } else {
        check('admin auth config reachable', false, `GET /api/v1/admin/auth → ${adminCfg.status()}`);
      }
      await ctx.close();
    }

    // 3. Outsider: domain not in ALLOWED_EMAIL_DOMAINS -> oauthError=domain, no row created.
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(`${base}/#/login`);
      await page.getByRole('button', { name: /^Sign in with / }).first().click();
      await page.waitForURL((u) => u.hostname.endsWith('amazoncognito.com'), { timeout: 30_000 });
      await hostedUiLogin(page, env.E2E_OUTSIDER_EMAIL, env.E2E_OUTSIDER_PASSWORD);
      await page.waitForURL((u) => u.origin === base, { timeout: 30_000 });
      await page.waitForTimeout(1000);
      check('outsider refused with oauthError=domain', page.url().includes('oauthError=domain'), page.url().replace(base, '<base>'));
      const banner = await page.getByText(/email domain is not allowed/i).first().isVisible().catch(() => false);
      check('login page shows the domain error banner', banner);
      const row = await db.query(`SELECT 1 FROM "${schema}".users WHERE lower(email) = $1`, [env.E2E_OUTSIDER_EMAIL]);
      check('no user row created for the outsider', row.rowCount === 0);
      check('/auth/me is 401 for the outsider', (await me(page, base)).status === 401);
      await ctx.close();
    }

    const log = fs.readFileSync(path.join(OUT, 'stand.log'), 'utf8');
    check('stand log holds no client secret', !log.includes(env.COGNITO_CLIENT_SECRET));
    check('stand log holds no JWT', !/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./.test(log));
  } catch (err) {
    check('run completed without an exception', false, err.message.split('\n')[0]);
    if (browser) {
      for (const ctx of browser.contexts()) {
        for (const p of ctx.pages()) await p.screenshot({ path: path.join(OUT, `failure-${Date.now()}.png`) }).catch(() => {});
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child.exitCode === null) {
      const exited = new Promise((r) => child.once('exit', r));
      killTree(child.pid);
      await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    }
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.end();
    delete state.schema;
    writeState(state);
  }
  const failed = results.filter((r) => !r.ok);
  process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
  return failed.length ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`run error: ${err.stack || err.message}\n`);
    process.exit(1);
  },
);
