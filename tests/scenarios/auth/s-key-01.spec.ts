// S-KEY-01. Life of an API key: create, see it once, upload logs, revoke, expire
// (docs/qaa-overview/scenarios/01-auth-access-admin.md §S-KEY-01; any mode → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// Uploads go through POST /api/v2/logs (impl-plan DD SC3) instead of the design's /api/v1/logs.
//
// Code facts that differ from the design text:
//   - known bug (task Notes): the «Expires (optional)» date input of the create form keeps
//     `<date>T00:00:00Z` in state and feeds it back as the input's value, which a date input
//     sanitises to '' — the following `change` event resets the state, so the key is created
//     without expiry. Both expiries of step 5 are therefore set with the pencil
//     (`DatePickerPopover`, local midnight of the chosen day);
//   - the duplicate-name error is the server message «API key name already exists» under the form.
//
// Replaces:
//   - server/test/api-keys.e2e-spec.ts (21)
//   - server/test/logs.e2e-spec.ts (3: no key 401, wrong key 401, expired key 401)
//   - tests/e2e/api-keys.spec.ts (4 of 10: the Keys tab and the @core key creation)
import { request as pwRequest } from '@playwright/test';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as pathLib from 'path';
import { test, expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { exportRepo } from '../helpers/export-import';
import { allowPats, bearer, createPat, daysAhead, expectRefused, OWN_PATS, ownPats, PAT_RE, readWith } from '../helpers/pat';
import { ownRepoId, postSessionLog, uploadPromptSession, type PromptSession } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { secretReport, waitForSessionSecrets } from '../helpers/secrets';
import { skipNewUserNudge } from '../helpers/teams';

interface PublicKey {
  id: number;
  name: string;
  slug: string;
  expires_at: string | null;
  [field: string]: unknown;
}

test('@S-KEY-01 API key life: create, see once, upload, revoke, expire @mode-a', async ({
  stand,
  api,
  db,
  users,
  page,
}) => {
  test.setTimeout(120_000);
  const runId = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${runId}/keys`;
  const u = await users.user('user', { label: 'keys' });
  const v = await users.user('user', { label: 'keys-other' });
  const session = (n: number): PromptSession => ({
    sessionId: `key-${runId}-${n}`,
    prompt: `key prompt ${runId} #${n}`,
    repoUrl,
  });
  const listKeys = async () => (await (await u.api.get('/api/v1/api-keys')).json()) as PublicKey[];
  const keyNamed = async (name: string) => {
    const key = (await listKeys()).find((k) => k.name === name);
    if (!key) throw new Error(`No key named ${name}`);
    return key;
  };
  const upload = (key: string, n: number) => postSessionLog(api, session(n), 'artisyn', { 'X-API-Key': key });

  await u.signIn(page);
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Generate' }) });
  const generate = async (name: string) => {
    await form.getByPlaceholder('e.g. CI pipeline').fill(name);
    await form.getByRole('button', { name: 'Generate' }).click();
  };
  const banner = page.getByText("Save this key — it won't be shown again.");

  const plaintext = await test.step('1. UI: /#/api-keys (Install step 3 names log-hub.local.json) → API Keys tab, «upload key» without expiry → Generate', async () => {
    await page.goto('/#/api-keys');
    // The manual install steps put serverUrl into the git-ignored local file, not the tracked
    // log-hub.json (the hook reads both; the local one wins).
    const serverUrlStep = page.getByText('Set the server URL').locator('xpath=..');
    await expect(serverUrlStep).toContainText('.artisyn/config/log-hub.local.json');
    await expect(serverUrlStep).not.toContainText('.artisyn/config/log-hub.json');
    await page.getByTestId('tab-apikeys-keys').click();
    await generate('upload key');
    await expect(banner).toBeVisible();
    const key = (await banner.locator('xpath=..').locator('code').textContent())?.trim() ?? '';
    // FR-29 format 2: <slug(6)>-<partA(26)>-<partB(26)>, base36.
    expect(key).toMatch(/^[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}$/);
    return key;
  });

  await test.step('2. UI: the table shows the name and the prefix only; after Dismiss and a reload the key is gone', async () => {
    const row = page.getByRole('row').filter({ hasText: 'upload key' });
    await expect(row).toContainText(`${plaintext.slice(0, 6)}…`);
    await expect(row).not.toContainText(plaintext);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await page.getByTestId('tab-apikeys-keys').click();
    await expect(page.getByRole('row').filter({ hasText: 'upload key' })).toBeVisible();
    await expect(page.getByText(plaintext)).toHaveCount(0);
    for (const k of await listKeys()) {
      expect(k).not.toHaveProperty('key');
      expect(k).not.toHaveProperty('key_hash');
      expect(k).not.toHaveProperty('keyHash');
    }
  });

  const repoId = await test.step('3. API: an upload with the key → 201; the session shows up in the repository UI', async () => {
    await uploadPromptSession(api, plaintext, session(1), { db, userId: u.id });
    const id = await ownRepoId(u.api, repoUrl);
    await page.goto(`/#/repos/${id}`);
    await expect(page.getByText(session(1).prompt)).toBeVisible({ timeout: 15_000 });
    return id;
  });

  await test.step('4. UI: a second key named «upload key» → «API key name already exists», nothing created', async () => {
    await page.goto('/#/api-keys');
    await page.getByTestId('tab-apikeys-keys').click();
    const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/api-keys') && r.request().method() === 'POST');
    await generate('upload key');
    expect((await created).status()).toBe(409);
    await expect(form.getByText('API key name already exists')).toBeVisible();
    expect((await listKeys()).filter((k) => k.name === 'upload key')).toHaveLength(1);
  });

  const shortLived = await test.step('5. UI: «short-lived» with a future expiry, then the pencil moves it into the past', async () => {
    // The create form's own date input loses its value (known bug, see the header), so the
    // future expiry is set with the pencil right after creation, as the design's step 5 does
    // for the past one.
    await generate('short-lived');
    await expect(banner).toBeVisible();
    const created = await keyNamed('short-lived');
    const shortKey = (await banner.locator('xpath=..').locator('code').textContent())?.trim() ?? '';

    const row = page.getByRole('row').filter({ hasText: 'short-lived' });
    const pickFirstDayOf = async (month: 'Next' | 'Previous') => {
      await row.hover();
      await row.getByTitle('Edit expiry').click();
      const picker = page.getByRole('dialog');
      await picker.getByRole('button', { name: `Go to the ${month} Month` }).click();
      await picker.locator('td[data-day]:not([data-outside]) button').first().click();
      const patched = page.waitForResponse((r) => r.url().includes('/api/v1/api-keys/') && r.request().method() === 'PATCH');
      await picker.getByRole('button', { name: 'Apply' }).click();
      expect((await patched).status()).toBe(200);
      await expect(picker).toHaveCount(0);
      const expiresAt = (await keyNamed('short-lived')).expires_at;
      expect(expiresAt).not.toBeNull();
      return Date.parse(expiresAt as string);
    };
    expect(await pickFirstDayOf('Next')).toBeGreaterThan(Date.now());
    await expect(row).not.toContainText('—');
    expect(await pickFirstDayOf('Previous')).toBeLessThan(Date.now());
    return { key: shortKey, id: created.id };
  });

  await test.step('6. API: an upload with the expired key → 401', async () => {
    expect((await upload(shortLived.key, 2)).status()).toBe(401);
  });

  await test.step('7. API: PATCH expires_at null lifts the expiry, the same key uploads again → 201', async () => {
    const res = await u.api.patch(`/api/v1/api-keys/${shortLived.id}`, { data: { expires_at: null } });
    expect(res.status()).toBe(200);
    expect(((await res.json()) as PublicKey).expires_at).toBeNull();
    expect((await upload(shortLived.key, 3)).status()).toBe(201);
    await waitForQueueIdle(db, u.id);
  });

  await test.step('8. UI: the trash icon on «upload key», confirmed → the row is gone', async () => {
    page.once('dialog', (dialog) => {
      expect(dialog.message()).toBe('Revoke key "upload key"?');
      void dialog.accept();
    });
    const row = page.getByRole('row').filter({ hasText: /^upload key/ });
    const deleted = page.waitForResponse((r) => r.url().includes('/api/v1/api-keys/') && r.request().method() === 'DELETE');
    await row.getByTitle('Revoke').click();
    expect((await deleted).status()).toBe(204);
    await expect(page.getByRole('cell', { name: 'upload key', exact: true })).toHaveCount(0);
  });

  await test.step('9. API: the revoked key → 401, its earlier session stays; a session cookie on the upload route → 401', async () => {
    expect((await upload(plaintext, 4)).status()).toBe(401);
    const sessions = (await (await u.api.get(`/api/v1/repositories/${repoId}/sessions`)).json()) as Array<{ sessionId: string }>;
    expect(sessions.map((s) => s.sessionId)).toContain(session(1).sessionId);
    expect((await postSessionLog(u.api, session(5), 'artisyn')).status()).toBe(401);
  });

  await test.step('10. API: a valid key on the session routes /teams and /repositories → 401', async () => {
    const live = await createApiKey(u.api, { name: `live-${runId}` });
    for (const path of ['/api/v1/teams', '/api/v1/repositories']) {
      expect((await api.get(path, { headers: { 'X-API-Key': live.key } })).status(), path).toBe(401);
    }
  });

  await test.step('11. API (V): PATCH and DELETE of U’s key → 403; an unknown id → 404', async () => {
    expect((await v.api.patch(`/api/v1/api-keys/${shortLived.id}`, { data: { expires_at: null } })).status()).toBe(403);
    expect((await v.api.delete(`/api/v1/api-keys/${shortLived.id}`)).status()).toBe(403);
    expect((await v.api.delete('/api/v1/api-keys/2147483647')).status()).toBe(404);
    expect((await keyNamed('short-lived')).id).toBe(shortLived.id);
  });

  await test.step('12. API: an empty name → 400; a date without time in expires_at → 400', async () => {
    expect((await u.api.post('/api/v1/api-keys', { data: { name: '' } })).status()).toBe(400);
    const dateOnly = await u.api.post('/api/v1/api-keys', { data: { name: `date-only-${runId}`, expires_at: '2030-01-01' } });
    expect(dateOnly.status()).toBe(400);
  });

  // --- 2026-12-04 public-deploy-hardening FR-29 ---
  const fresh = await test.step('13. FR-29: a new key is format 2 (<slug>-<26>-<26>, formatVersion 2); a format-1 key stored the way an older release did still uploads and lists as formatVersion 1', async () => {
    const created = await createApiKey(u.api, { name: `format2-${runId}` });
    expect(created.key).toMatch(/^[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}$/);
    expect((await keyNamed(`format2-${runId}`)).formatVersion).toBe(2);
    expect((await upload(created.key, 30)).status()).toBe(201);
    // An old-format key is `<secret>` checked as argon2 of the whole string, found by its first 6
    // characters. Its row is written straight into the stand schema, reusing the argon2 hash the
    // server stored for the new key's partA — so `partA` itself is a valid format-1 key.
    const partA = created.key.split('-')[1];
    await db.query(
      `INSERT INTO api_keys (user_id, name, slug, key_hash, format_version)
       SELECT user_id, $2, $3, key_hash, 1 FROM api_keys WHERE id = $1`,
      [created.id, `format1-${runId}`, partA.slice(0, 6)],
    );
    expect((await keyNamed(`format1-${runId}`)).formatVersion).toBe(1);
    expect((await upload(partA, 31)).status(), 'format-1 key').toBe(201);
    await waitForQueueIdle(db, u.id);
    return created;
  });

  await test.step('14. FR-29: half a key is no key — the right slug and partA with a wrong partB, or a wrong partA with the right partB → 401', async () => {
    const [slug, partA, partB] = fresh.key.split('-');
    const flip = (s: string) => `${s.slice(0, -1)}${s.endsWith('a') ? 'b' : 'a'}`;
    expect((await upload(`${slug}-${partA}-${flip(partB)}`, 32)).status(), 'wrong partB').toBe(401);
    expect((await upload(`${slug}-${flip(partA)}-${partB}`, 33)).status(), 'wrong partA').toBe(401);
    expect((await upload(fresh.key, 34)).status(), 'the whole key still works').toBe(201);
  });

  await test.step('15. FR-29 throttle: a burst of failed keys from one source ends in 429 + Retry-After; a valid key from the same source is never throttled', async () => {
    // Its own source: the IPv6 loopback, so the 127.0.0.1 the rest of the suite uses is never
    // throttled. The stand runs with API_KEY_FAIL_LIMIT=1000 (modes.ts SUITE_LIMITS_ENV).
    const port = new URL(stand.url).port;
    const v6 = await pwRequest.newContext({ baseURL: `http://[::1]:${port}` });
    try {
      const bad = () =>
        v6.post('/api/v1/log-echo', { headers: { 'X-API-Key': `zzzzzz-${'a'.repeat(26)}-${'b'.repeat(26)}` }, data: { probe: 1 } });
      // The throttle window is fixed and aligned to the clock (BoundedCounter: multiples of 10 min),
      // so a burst that straddles a boundary starts counting again from 0. The cap covers that:
      // up to 1000 attempts before the boundary plus 1001 after it, plus a margin.
      let last = await bad();
      for (let i = 0; i < 2100 && last.status() === 401; i += 1) last = await bad();
      expect(last.status()).toBe(429);
      expect(Number(last.headers()['retry-after'])).toBeGreaterThan(0);
      const good = await v6.post('/api/v1/log-echo', { headers: { 'X-API-Key': fresh.key }, data: { probe: 2 } });
      expect(good.status(), 'a valid key is never throttled').toBe(200);
    } finally {
      await v6.dispose();
    }
  });
});

// --- 2026-12-22 pat-api-access-skill ---
// A user's personal access token: create, read with it, what it may not do, expire, revoke. The
// server switch and the limits are in S-ADM-01, the per-user switch in S-ADM-02, every status and
// refusal of single routes in the contract family F29.
test('@S-KEY-01 personal access token life: create, see once, read, refusals, throttle, expire, revoke @mode-a', async ({
  stand,
  api,
  db,
  users,
  page,
}) => {
  test.setTimeout(240_000);
  const runId = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${runId}/pats`;
  const u = await users.user('user', { label: 'pats' });
  const v = await users.user('user', { label: 'pats-other' });
  const admin = await users.user('admin', { label: 'pats-admin' });
  await allowPats(admin, u);
  const session: PromptSession = { sessionId: `pat-${runId}`, prompt: `pat prompt ${runId}`, repoUrl };
  const foreignUrl = `https://git.arrakis.test/scn/${runId}/pats-foreign`;
  const hookKey = (await createApiKey(u.api)).key;
  await uploadPromptSession(api, hookKey, session, { db, userId: u.id });
  await uploadPromptSession(api, (await createApiKey(v.api)).key, { sessionId: `pat-${runId}-foreign`, prompt: 'foreign', repoUrl: foreignUrl }, { db, userId: v.id });
  const repoId = await ownRepoId(u.api, repoUrl);
  const foreignId = await ownRepoId(v.api, foreignUrl);
  const repo = `/api/v1/repositories/${repoId}`;

  await skipNewUserNudge(page);
  await u.signIn(page);
  const openTab = async () => {
    await page.goto('/#/api-keys?tab=access-tokens');
    await page.reload();
    await expect(page.getByTestId('access-tokens-tab')).toBeVisible({ timeout: 15_000 });
  };
  const uiRow = (name: string) => page.getByTestId('pat-table').getByRole('row').filter({ hasText: name });

  const token = await test.step('16. AC-1 UI: API Keys → Access tokens: a name and an expiry day → the value is shown once; after a reload only the row is left', async () => {
    await openTab();
    const form = page.getByTestId('pat-create-form');
    await expect(form).toContainText('Maximum lifetime: 365 days');
    await form.getByLabel('Token name').fill('weekly report');
    await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled();
    await form.getByLabel('Expires').fill(daysAhead(30).slice(0, 10));
    await form.getByRole('button', { name: 'Create' }).click();
    const value = (await page.getByTestId('pat-revealed-token').textContent())?.trim() ?? '';
    expect(value).toMatch(PAT_RE);
    await expect(uiRow('weekly report')).toContainText('active');

    await openTab();
    await expect(uiRow('weekly report')).toBeVisible();
    await expect(uiRow('weekly report').getByRole('cell').nth(2), 'expires').not.toHaveText('Never');
    await expect(page.getByTestId('pat-revealed')).toHaveCount(0);
    await expect(page.getByText(value)).toHaveCount(0);
    return value;
  });
  const [tokenInfo] = (await ownPats(u)).tokens;
  const headers = bearer(token);

  await test.step('17. AC-3: the token reads the session list and the session as its owner sees them; another user’s repository is 404, as for the cookie', async () => {
    for (const path of ['/api/v1/repositories', repo, `${repo}/sessions`, `${repo}/sessions/${session.sessionId}/logs/parts`]) {
      const withToken = await api.get(path, { headers });
      expect(withToken.status(), path).toBe(200);
      expect(withToken.headers()['set-cookie'], 'a token opens no session').toBeUndefined();
      // `serverTime` of the log list is the moment of each request.
      const asOwner = await (await u.api.get(path)).json();
      expect(await withToken.json(), path).toEqual('serverTime' in asOwner ? { ...asOwner, serverTime: expect.any(String) } : asOwner);
    }
    const sessions: Array<{ sessionId: string }> = await (await api.get(`${repo}/sessions`, { headers })).json();
    expect(sessions.map((s) => s.sessionId)).toEqual([session.sessionId]);
    const foreign = `/api/v1/repositories/${foreignId}/sessions`;
    expect((await u.api.get(foreign)).status()).toBe(404);
    expect((await api.get(foreign, { headers })).status()).toBe(404);
  });

  await test.step('18. AC-17: the token reads the raw session log, downloads an export of its owner and reads the secret report', async () => {
    const log = await api.get(`${repo}/sessions/${session.sessionId}/logs/parts/${session.sessionId}/claude`, { headers });
    expect(log.status()).toBe(200);
    expect(await log.text()).toContain(session.prompt);

    const { jobId } = await exportRepo(u.api, repoId);
    const status = await api.get(`${repo}/export/${jobId}/status`, { headers });
    expect(status.status()).toBe(200);
    expect(await status.json()).toMatchObject({ status: 'done' });
    const zip = await api.get(`${repo}/export/${jobId}/download`, { headers });
    expect(zip.status()).toBe(200);
    expect((await zip.body()).subarray(0, 2).toString('latin1'), 'a zip archive').toBe('PK');

    await waitForSessionSecrets(u.api, session.sessionId);
    const report = await api.get(`${repo}/secrets/report`, { headers });
    expect(report.status()).toBe(200);
    expect(await report.json()).toEqual(await secretReport(u.api, repoId));
  });

  await test.step('19. AC-4, AC-15: writes, account routes, an unmarked route and hook routes are refused, and nothing changes', async () => {
    const readOnly: Array<[string, ReturnType<typeof api.get>]> = [
      ['delete a session', api.delete(`/api/v1/sessions/${session.sessionId}`, { headers })],
      ['change the settings', api.put(`${repo}/settings/user`, { headers, data: { config: { fileCategories: [] } } })],
      ['create a token', api.post(OWN_PATS, { headers, data: { name: 'by token', expiresAt: daysAhead(1) } })],
      ['revoke a token', api.delete(`${OWN_PATS}/${tokenInfo.id}`, { headers })],
      ['create an API key', api.post('/api/v1/api-keys', { headers, data: { name: 'by token' } })],
      ['change the password', api.post('/api/v1/auth/change-password', { headers, data: { currentPassword: 'x', newPassword: 'y' } })],
    ];
    for (const [what, pending] of readOnly) await expectRefused(pending, 403, 'pat_read_only', what);
    for (const path of ['/api/v1/api-keys', OWN_PATS, '/api/v1/ping', '/api/v1/admin/users']) {
      await expectRefused(api.get(path, { headers }), 403, 'pat_route_not_allowed', path);
    }
    // Every hook route. Those that take a body ask for a hook key before anything else.
    const asHookKey = { 'X-API-Key': token };
    for (const path of ['/api/v2/okf-usage/facts', '/api/v2/post-turn-analysis/config', '/api/v2/tool-monitoring/config']) {
      await expectRefused(api.get(path, { headers }), 403, 'pat_route_not_allowed', path);
      expect((await api.get(path, { headers: asHookKey })).status(), path).toBe(401);
    }
    const hookPosts = ['/api/v2/logs', '/api/v2/logs/append', '/api/v2/otel-realtime', '/api/v2/session-attribution', '/api/v2/turn-end-cost-advisor', '/api/v1/log-echo'];
    for (const path of hookPosts) {
      for (const auth of [headers, asHookKey]) expect((await api.post(path, { headers: auth, data: {} })).status(), path).toBe(401);
    }
    for (const auth of [headers, asHookKey]) {
      const upload = await postSessionLog(api, { ...session, sessionId: `pat-${runId}-hook` }, 'artisyn', auth);
      expect(upload.status()).toBe(401);
    }

    expect((await ownPats(u)).tokens).toHaveLength(1);
    expect(await (await u.api.get('/api/v1/api-keys')).json()).toHaveLength(1);
    const { rows } = await db.query<{ session_id: string; deleted: boolean }>('SELECT session_id, deleted FROM sessions WHERE session_id LIKE $1', [`pat-${runId}%`]);
    expect(rows.find((r) => r.session_id === session.sessionId)?.deleted).toBe(false);
    expect(rows.map((r) => r.session_id)).not.toContain(`pat-${runId}-hook`);
  });

  await test.step('20. AC-18: a request leaves one line in the server log with the token id, without its query and without the value', async () => {
    const path = `${repo}/summary`;
    expect((await api.get(path, { headers, params: { probe: `q${runId}` } })).status()).toBe(200);
    const readLog = () => fs.readFileSync(pathLib.join(stand.runDir, 'stand.log'), 'utf8');
    const linesOf = () => readLog().split('\n').filter((l) => l.includes(`token ${tokenInfo.id}, user ${u.id}: GET ${path} → 200`));
    await expect.poll(() => linesOf().length, { timeout: 10_000 }).toBe(1);
    expect(linesOf()[0]).not.toContain(`q${runId}`);
    for (const secret of token.split('-').slice(1)) expect(readLog().includes(secret), 'a part of the value in the log').toBe(false);
  });

  await test.step('21. AC-13: a burst of invalid tokens from one source ends in 429 with Retry-After; a valid token and a hook key from there keep working', async () => {
    // As step 15: from the IPv6 loopback, with a cap for a burst that straddles a window boundary.
    const v6 = await pwRequest.newContext({ baseURL: `http://[::1]:${new URL(stand.url).port}` });
    try {
      const bad = () => readWith(v6, `lhp_zzzzzz-${'a'.repeat(26)}-${'b'.repeat(26)}`);
      await expectRefused(bad(), 401, 'pat_invalid');
      let last = await bad();
      for (let i = 0; i < 2100 && last.status() === 401; i += 1) last = await bad();
      const refused = await expectRefused(Promise.resolve(last), 429, 'pat_throttled');
      expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0);
      expect((await readWith(v6, token)).status(), 'a valid token').toBe(200);
      const hook = await v6.post('/api/v1/log-echo', { headers: { 'X-API-Key': hookKey }, data: { probe: 1 } });
      expect(hook.status(), 'a hook key').toBe(200);
    } finally {
      await v6.dispose();
    }
  });

  await test.step('22. AC-12: an expired token → 401 and «expired» in the user’s and the admin’s list; without an expiry it cannot be created while the server has a maximum', async () => {
    const short = await createPat(u, 'short-lived', daysAhead(1));
    expect((await readWith(api, short.token)).status()).toBe(200);
    await db.query(`UPDATE personal_access_tokens SET expires_at = now() - interval '1 minute' WHERE id = $1`, [short.id]);
    await expectRefused(readWith(api, short.token), 401, 'pat_expired');
    await openTab();
    await expect(uiRow('short-lived')).toContainText('expired');

    const own = await u.api.get(OWN_PATS);
    const all = await admin.api.get('/api/v1/admin/pat/tokens', { params: { userId: u.id } });
    for (const res of [own, all]) {
      const text = await res.text();
      const list: { tokens: Array<{ id: number; status: string }> } = JSON.parse(text);
      expect(list.tokens.find((t) => t.id === short.id)?.status).toBe('expired');
      expect(text, 'no hash in a list').not.toMatch(/hash|salt/i);
      for (const secret of [token, short.token].flatMap((t) => t.split('-').slice(1))) expect(text).not.toContain(secret);
    }
    await expectRefused(u.api.post(OWN_PATS, { data: { name: 'forever', expiresAt: null } }), 400, 'pat_lifetime_exceeded');
  });

  await test.step('23. AC-1 UI: «Last used» is filled within a minute; Revoke, confirmed → «revoked», and the next request → 401', async () => {
    await expect
      .poll(async () => (await ownPats(u)).tokens.find((t) => t.id === tokenInfo.id)?.lastUsedAt ?? null, { timeout: 60_000, intervals: [1000] })
      .not.toBeNull();
    await openTab();
    await expect(uiRow('weekly report').getByRole('cell').nth(3), 'last used').not.toHaveText('Never');
    await page.getByRole('button', { name: 'Revoke weekly report' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('"weekly report" stops working at once and cannot be restored.');
    await dialog.getByRole('button', { name: 'Revoke' }).click();
    await expect(uiRow('weekly report')).toContainText('revoked');
    await expectRefused(readWith(api, token), 401, 'pat_revoked');
  });
});
