// S-PLAT-01. Health, build version and security headers everywhere
// (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-PLAT-01; layer API, no mode in
// the design → A and C, DD SC4).
//
// The stand is the built bundle (ncc + vite build, DD C1), so it covers the design's ENV-C
// requests too: `GET /` is the SPA (200) and `/assets/*` are real built files.
//
// Code facts that differ from the design text:
//   - the upload route of step 3 is `POST /api/v2/logs` (DD SC3: v1 is gone);
//   - step 5 («the DB is unreachable», `docker pause`) is not run: the stand shares the Postgres
//     of the whole run, pausing it would break every other pass, and the scenario suite never
//     drives docker. The health indicator's «down» branch stays with the unit tests.
//
// Replaces:
//   - server/test/security-headers.e2e-spec.ts (4)
//   - server/test/app.e2e-spec.ts (1)
//   - server/src/common/http-exception.filter.spec.ts (4, through step 4)
import { request as pwRequest, type APIResponse } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { test, expect, loginPastBackoff } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { ownRepoId, uploadPromptSession } from '../helpers/prompt-session';
import { openSession } from '../helpers/session-view';

// helmet joins CSP directives with ';' and no spaces (server/src/common/security-headers.ts).
// frame-ancestors admits only the app itself and desktop VS Code webviews (FRAME_ANCESTORS);
// X-Frame-Options: DENY stays for browsers that ignore CSP.
const EXPECTED_CSP =
  "default-src 'self';script-src 'self' 'wasm-unsafe-eval';style-src 'self' 'unsafe-inline';img-src 'self' data:;font-src 'self' data:;connect-src 'self';object-src 'none';base-uri 'self';form-action 'self';frame-ancestors 'self' vscode-webview: vscode-file:";

/** File-system or stack fragments that must never reach an error body. */
const LEAKS = [/\/home\//, /[A-Z]:\\/, /node_modules/, /\n\s+at /, /\.ts:\d+/];

function expectSecurityHeaders(res: APIResponse, what: string) {
  const h = res.headers();
  expect(h['x-frame-options'], `${what}: X-Frame-Options`).toBe('DENY');
  expect(h['x-content-type-options'], `${what}: X-Content-Type-Options`).toBe('nosniff');
  expect(h['content-security-policy'], `${what}: CSP`).toBe(EXPECTED_CSP);
}

test('@S-PLAT-01 health, build version and security headers everywhere @mode-a @mode-c', async ({ api, db, users, stand, browser }) => {
  await test.step('1. GET /health without a session → 200, status ok, database up', async () => {
    const res = await api.get('/health');
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', info: { database: { status: 'up' } } });
  });

  await test.step('2. GET /health/version without a session → exactly {version, gitCommit, origin, capabilities, vscodeApi, pat}, none empty; origin is the stand\'s official build.origin.json; capabilities names vscode-embed-1, vscode-remote-1, vscode-sessions-1 and pat-1', async () => {
    const res = await api.get('/health/version');
    expect(res.status()).toBe(200);
    const info = (await res.json()) as Record<string, unknown>;
    // Exactly these keys: an old extra field (the removed release stamp) fails here. `origin` is
    // present because the stand ships build.origin.json (build-stand.mjs step 7).
    expect(Object.keys(info).sort()).toEqual(['capabilities', 'gitCommit', 'origin', 'pat', 'version', 'vscodeApi']);
    // The VS Code extension detects embed support, remote sign-in and the framed session list by
    // these entries, not by version; `vscodeApi` is their version number (API contract article).
    expect(info.capabilities).toEqual(['vscode-embed-1', 'vscode-remote-1', 'vscode-sessions-1', 'pat-1']);
    expect(info.vscodeApi).toBe(3);
    // Another scenario of the stand may have turned access tokens on.
    expect(info.pat).toEqual({ enabled: expect.any(Boolean) });
    for (const field of ['version', 'gitCommit']) {
      expect(typeof info[field], field).toBe('string');
      expect((info[field] as string).length, field).toBeGreaterThan(0);
    }
    const origin = info.origin as Record<string, unknown>;
    for (const field of ['branch', 'version']) {
      expect(typeof origin[field], `origin.${field}`).toBe('string');
      expect((origin[field] as string).length, `origin.${field}`).toBeGreaterThan(0);
    }
    expect(typeof origin.builtAt, 'origin.builtAt').toBe('string');
    expect(Number.isNaN(Date.parse(origin.builtAt as string)), 'origin.builtAt parses as a date').toBe(false);
    expect(origin.officialRelease).toBe(true);
  });

  await test.step('3. The same three headers, strictly, on 200/401/403/404, the SPA, static files and assets', async () => {
    const index = await api.get('/');
    expect(index.status()).toBe(200);
    const html = await index.text();
    const asset = /(?:src|href)="(\/assets\/[^"]+)"/.exec(html)?.[1];
    expect(asset, 'index.html references a built /assets file').toBeTruthy();

    const checks: Array<[string, Promise<APIResponse>, number]> = [
      ['GET /health', api.get('/health'), 200],
      ['GET /api/v1/repositories', api.get('/api/v1/repositories'), 401],
      ['GET /api/v1/nonexistent', api.get('/api/v1/nonexistent'), 404],
      ['GET /', api.get('/'), 200],
      ['POST /api/v2/logs without key', api.post('/api/v2/logs?sessionId=s&type=artisyn', { data: '{}\n', headers: { 'Content-Type': 'application/x-ndjson' } }), 401],
      ['GET /static/artisyn-hooks-installer.tgz', api.get('/static/artisyn-hooks-installer.tgz'), 200],
      [`GET ${asset}`, api.get(asset as string), 200],
    ];
    for (const [what, pending, status] of checks) {
      const res = await pending;
      expect(res.status(), what).toBe(status);
      expectSecurityHeaders(res, what);
    }
    const csp = (await api.get('/health')).headers()['content-security-policy'];
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(/script-src[^;]*'unsafe-inline'/.test(csp)).toBe(false);
  });

  await test.step('4. /api errors are JSON {statusCode, message} with no stack or file-system path',async () => {
    const user = await users.user('user', { label: 'plat01' });
    const errors: Array<[string, Promise<APIResponse>, number]> = [
      ['404', api.get('/api/v1/nonexistent'), 404],
      ['401', api.get('/api/v1/repositories'), 401],
      ['403', user.api.get('/api/v1/admin/repos'), 403],
      ['400', user.api.get('/api/v1/repositories/not-a-number'), 400],
    ];
    for (const [what, pending, status] of errors) {
      const res = await pending;
      expect(res.status(), what).toBe(status);
      expect(res.headers()['content-type'], what).toMatch(/^application\/json/);
      const text = await res.text();
      expect(JSON.parse(text) as unknown, what).toMatchObject({ statusCode: status, message: expect.any(String) });
      for (const leak of LEAKS) expect(text, `${what}: ${leak}`).not.toMatch(leak);
    }
  });

  await test.step('6. Neither Referer nor Origin is required; OPTIONS on the upload route opens no CORS', async () => {
    const preflight = await api.fetch('/api/v2/logs', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.arrakis.test', 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.headers()['access-control-allow-origin']).toBeUndefined();
    const health = await api.get('/health', { headers: { Origin: 'https://evil.arrakis.test' } });
    expect(health.status()).toBe(200);
    expect(health.headers()['access-control-allow-origin']).toBeUndefined();
  });
  await test.step('7. FR-15: every /api and /health answer — 200, 401, 404 — carries Cache-Control: no-store; the SPA shell and the installer tarball do not need it', async () => {
    const user = await users.user('user', { label: 'plat01-cache' });
    const answers: Array<[string, APIResponse]> = [
      ['GET /health', await api.get('/health')],
      ['GET /api/v1/auth/config', await api.get('/api/v1/auth/config')],
      ['GET /api/v1/repositories (401)', await api.get('/api/v1/repositories')],
      ['GET /api/v1/nonexistent (404)', await api.get('/api/v1/nonexistent')],
      ['GET /api/v1/repositories (signed in)', await user.api.get('/api/v1/repositories')],
      ['GET /health/version', await api.get('/health/version')],
    ];
    for (const [what, res] of answers) expect(res.headers()['cache-control'], what).toContain('no-store');
  });

  await test.step('8. FR-35: a Secure request (X-Forwarded-Proto: https behind TRUST_PROXY=loopback) gets the __Host-loghub.sid cookie — Secure, Path=/, no Domain; a planted connect.sid next to it neither takes over the session nor survives', async () => {
    const victim = await users.user('user', { label: 'plat01-host' });
    const intruder = await users.user('user', { label: 'plat01-intruder' });
    const https = { 'X-Forwarded-Proto': 'https' };
    const ctx = await pwRequest.newContext({ baseURL: stand.url });
    try {
      const signIn = stand.authMode === 'none'
        ? await ctx.post('/api/v1/auth/identify', { headers: https, data: { email: victim.email } })
        : await loginPastBackoff(ctx, victim.email, victim.password, https);
      expect(signIn.status()).toBe(200);
      const setCookie = signIn.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
      const host = setCookie.find((c) => c.startsWith('__Host-loghub.sid='));
      expect(host, `Set-Cookie: ${setCookie.join(' | ')}`).toBeTruthy();
      expect(host!).toMatch(/;\s*Secure/i);
      expect(host!).toMatch(/;\s*Path=\//i);
      expect(host!).not.toMatch(/;\s*Domain=/i);
      expect(setCookie.some((c) => c.startsWith('connect.sid=')), 'no legacy cookie on a Secure request').toBe(false);
      const hostValue = host!.split(';')[0];

      // The intruder's own (legacy-named) session cookie, as a parent domain could plant it.
      const intruderCookie = (await intruder.api.storageState()).cookies.find((c) => c.name === 'connect.sid');
      expect(intruderCookie, 'the intruder holds a connect.sid session').toBeTruthy();
      const me = await ctx.get('/api/v1/auth/me', {
        headers: { ...https, Cookie: `connect.sid=${intruderCookie!.value}; ${hostValue}` },
      });
      expect(me.status()).toBe(200);
      expect(((await me.json()) as { id: number }).id, 'the session is the victim’s, not the planted one').toBe(victim.id);
      const cleared = me.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
      expect(cleared.some((c) => /^connect\.sid=;/.test(c) || /^connect\.sid=.*Expires=Thu, 01 Jan 1970/i.test(c)), 'the leftover connect.sid is cleared').toBe(true);
      // Without the Secure signal the plain-http stand keeps issuing connect.sid (unchanged dev behaviour).
      expect((await api.get('/api/v1/auth/config')).status()).toBe(200);
    } finally {
      await ctx.dispose();
    }
  });

  await test.step('9. FR-32: a burst of 300 anonymous 404s adds a bounded number of log lines (aggregated per window), never one per request', async () => {
    const logFile = path.join(stand.runDir, 'stand.log');
    test.skip(!stand.runDir || !fs.existsSync(logFile), 'the stand log is written by the runner');
    const marker = `plat01-burst-${Date.now()}`;
    const count = () => fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => l.includes(marker)).length;
    const before = count();
    for (let i = 0; i < 300; i += 1) {
      const res = await api.get(`/api/v1/${marker}/${i}`);
      expect(res.status()).toBe(404);
    }
    // Negative window: a per-request line would be written as the request is answered; no
    // interval applies (the 60 s aggregation window is not waited on), so only a 0.5 s margin
    // for the stand's stdout to reach stand.log.
    await new Promise((r) => setTimeout(r, 500));
    expect(count() - before, 'log lines naming the burst').toBeLessThanOrEqual(5);
  });

  await test.step('10. A code-split chunk whose first load dies on the network (as on a Wi-Fi / VPN switch: net::ERR_NETWORK_CHANGED) is loaded again: the page opens, never the router error page', async () => {
    const user = await users.user('user', { label: 'plat01-chunk' });
    const context = await browser.newContext({ baseURL: stand.url });
    try {
      let hits = 0;
      await context.route('**/assets/workspace-lazy-group-*.js', async (route) => {
        hits += 1;
        if (hits === 1) await route.abort('internetdisconnected');
        else await route.continue();
      });
      const page = await context.newPage();
      await user.signIn(page);
      await page.goto('/#/teams');
      await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
      await expect(page.getByText('Unexpected Application Error')).toHaveCount(0);
      expect(hits, 'the chunk was requested again after the failed load').toBeGreaterThanOrEqual(2);
    } finally {
      await context.close();
    }
  });

  await test.step('10a. A link to a session whose session list request dies on the network opens the session all the same', async () => {
    const user = await users.user('user', { label: 'plat01-link' });
    const run = Date.now().toString(36);
    const sessionId = `plat01-link-${run}`;
    const repoUrl = `https://git.arrakis.test/scn/${run}/link`;
    const { key } = await createApiKey(user.api);
    await uploadPromptSession(api, key, { sessionId, prompt: `link ${run}`, repoUrl }, { db, userId: user.id });
    const repoId = await ownRepoId(user.api, repoUrl);
    const context = await browser.newContext({ baseURL: stand.url });
    try {
      let hits = 0;
      await context.route(`**/api/v1/repositories/${repoId}/sessions`, async (route) => {
        hits += 1;
        if (hits === 1) await route.abort('internetdisconnected');
        else await route.continue();
      });
      const page = await context.newPage();
      await openSession(page, user, repoId, sessionId);
      await expect(page.locator('[role="group"][aria-label="Session tabs"]').first()).toBeVisible({ timeout: 15_000 });
      expect(hits, 'the session list was requested again after the failed request').toBeGreaterThanOrEqual(2);
    } finally {
      await context.close();
    }
  });

  await test.step('11. AC-5, AC-6 (2026-12-22 pat-api-access-skill): signed out, #/api-reference shows version 1.1 and every route of /openapi/v1.json, and loads nothing from another host', async () => {
    const res = await api.get('/openapi/v1.json');
    expect(res.status()).toBe(200);
    const doc: { info: { version: string }; paths: Record<string, { get: { operationId: string } }> } = await res.json();
    expect(doc.info.version).toBe('1.1');
    const routes = Object.entries(doc.paths);
    expect(routes.length).toBeGreaterThan(50);

    const context = await browser.newContext({ baseURL: stand.url });
    try {
      const elsewhere: string[] = [];
      await context.route((url) => url.origin !== new URL(stand.url).origin, async (route) => {
        elsewhere.push(route.request().url());
        await route.abort();
      });
      const page = await context.newPage();
      await page.goto('/#/api-reference');
      const reference = page.getByTestId('api-reference');
      await expect(reference).toContainText('version 1.1', { timeout: 15_000 });
      for (const [routePath, { get }] of routes) {
        await expect(page.getByTestId(`api-route-${get.operationId}`), routePath).toContainText(routePath);
      }
      const retention = page.getByTestId('api-route-getRetentionDays');
      await page.getByTestId('api-reference-search').fill('retention-days');
      await expect(page.getByTestId('api-route-getMe')).toHaveCount(0);
      await retention.getByRole('button', { name: '/api/v1/sessions/retention-days' }).click();
      await expect(retention.getByTestId('api-route-curl')).toContainText('Authorization: Bearer');
      await expect(retention.getByTestId('api-route-fields').first()).toContainText('retentionDays');
      expect(elsewhere, 'requests to other hosts').toEqual([]);
    } finally {
      await context.close();
    }
  });

  await test.step('12. The profiling mode is off: no browser probe in index.html, its routes are 404 or empty, no route header, no logs/perf', async () => {
    const index = await api.get('/');
    expect(await index.text()).not.toContain('tab-probe');
    expect((await api.get('/profiling/tab-probe.js')).status()).toBe(404);
    const user = await users.user('user', { label: 'plat01-prof' });
    const summary = await user.api.post('/api/v1/perf/tab-summary', { data: { records: [{ tab: 'logs', requests: [], walks: 1 }] } });
    expect(summary.status()).toBe(404);
    const admin = await users.user('admin', { label: 'plat01-prof-admin' });
    const state = await admin.api.get('/api/v1/admin/profiling');
    expect(await state.json()).toEqual({ enabled: false, findings: [] });
    expect(state.headers()['x-loghub-route']).toBeUndefined();
    expect(fs.existsSync(path.join(stand.runDir, 'logs', 'perf')), 'logs/perf').toBe(false);
  });
});
