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
import { test, expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { ownRepoId, postSessionLog, uploadPromptSession, type PromptSession } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';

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
