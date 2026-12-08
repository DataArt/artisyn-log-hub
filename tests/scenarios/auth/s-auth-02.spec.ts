// S-AUTH-02. First login: the data-collection consent screen cannot be bypassed
// (docs/qaa-overview/scenarios/01-auth-access-admin.md §S-AUTH-02). S-REPO-05 (the same gate seen
// from a user who already has a repository) was merged in as steps 9–11 by the scenario audit
// 2026-12-08.
//
// Mode C only: step 11 is a fresh login in a new browser, which is a real password login in mode C
// (in mode A it would only be an identify); consent is a server-side user setting, not browser
// state, and a password login is the case worth proving. Nothing else here depends on the mode, so
// the scenario runs once, on the mode-C stand.
//
// Deviations from the design text, both forced by the code or by DD SC3:
//   - step 4 uploads through `POST /api/v2/logs` (DD SC3), as a second never-consented user: the
//     first one must stay without repositories for the «new user lands on API keys» check;
//   - the left menu is checked as «no <nav> element», the Install tab and the Help button by role.
//
// Code facts the steps pin:
//   - the consent gate is UI-only: the API answers before consent (step 4);
//   - the gate replaces the whole shell (`AppLayout` in client/src/main.tsx), so before consent none
//     of the shell's queries (`/api/v1/repositories`, `/api/v1/teams`) and no repository data
//     request is sent (steps 1–2 and 9).
//
// Replaces:
//   - tests/e2e/data-collection-consent.spec.ts (3)
//   - client/src/viewer/__tests__/components/data-collection-consent-screen.test.tsx (10; «a changed
//     text brings the gate back» and «Escape does not close it» are steps 7 and 3)
import { randomBytes } from 'crypto';
import { request as pwRequest, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect, loginPastBackoff } from '../fixtures';
import type { Stand, ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { uploadGolden } from '../helpers/golden';
import { DATA_COLLECTION_NOTICE_SETTING } from '../helpers/notice-hash';
import { ownRepoId, uploadPromptSession } from '../helpers/prompt-session';
import { skipNewUserNudge } from '../helpers/teams';

const CONSENT = 'data-collection-consent-screen';
const ACCEPT = { name: 'I understand and accept' };

/** Records every `/api/` request path the page sends from now on. */
function recordApiRequests(page: Page): string[] {
  const paths: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/')) paths.push(url.pathname);
  });
  return paths;
}

/** The shell's and the repository view's data requests — none may go out behind the gate. */
const dataRequests = (paths: string[]) =>
  paths.filter((p) => p.startsWith('/api/v1/repositories') || p.startsWith('/api/v1/teams'));

/** A fresh browser context logged in from scratch as `user` (identify in mode A, login otherwise). */
async function freshLogin(stand: Stand, browser: Browser, user: ScenarioUser): Promise<BrowserContext> {
  const ctx = await pwRequest.newContext({ baseURL: stand.url });
  try {
    const res =
      stand.authMode === 'none'
        ? await ctx.post('/api/v1/auth/identify', { data: { email: user.email } })
        : await loginPastBackoff(ctx, user.email, user.password);
    expect(res.ok(), `fresh login of ${user.email}`).toBe(true);
    const context = await browser.newContext({ baseURL: stand.url });
    await skipNewUserNudge(context);
    await context.addCookies((await ctx.storageState()).cookies);
    return context;
  } finally {
    await ctx.dispose();
  }
}

test('@S-AUTH-02 first login: the data-collection consent screen cannot be bypassed @mode-c', async ({
  stand,
  api,
  db,
  users,
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const admin = await users.user('admin');
  const newcomer = await users.user('user', { label: 'consent', acceptNotice: false });

  const expectGateOnly = async () => {
    await expect(page.getByTestId(CONSENT)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', ACCEPT)).toBeVisible();
    // The screen replaces the shell instead of overlaying it.
    await expect(page.getByRole('tab', { name: 'Install' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Help' })).toHaveCount(0);
    await expect(page.getByRole('navigation')).toHaveCount(0);
  };

  await test.step('1–2. UI: /#/main and every deep link show only the consent screen; no repository or team request goes out', async () => {
    await newcomer.signIn(page);
    const requests = recordApiRequests(page);
    for (const route of ['/#/main', '/#/api-keys', '/#/teams', '/#/admin', '/#/repos/1']) {
      await page.goto(route);
      await expectGateOnly();
    }
    expect(dataRequests(requests), 'no shell or repository data request behind the gate').toEqual([]);
  });

  const retentionInText = await test.step('3. the notice names the retention window, warns about secrets, has no way out', async () => {
    await expect(page.getByText('If the assistant handles secrets')).toBeVisible();
    const sentence = page.getByText(/Stored session data is purged after \d+ days/);
    await expect(sentence).toBeVisible();
    const days = Number(/purged after (\d+) days/.exec(await sentence.innerText())?.[1]);
    expect(Number.isInteger(days)).toBe(true);
    await expect(page.getByText('{{RETENTION_DAYS}}')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /decline/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(CONSENT)).toBeVisible();
    return days;
  });

  await test.step('4. API: a never-consented user still uploads logs with a key and reads user-settings', async () => {
    // Consent is a UI gate only — recorded so nobody mistakes it for an API protection.
    const uploader = await users.user('user', { label: 'consent-api', acceptNotice: false });
    const key = await createApiKey(uploader.api);
    // uploadGolden throws on any non-201 answer and on a failed queue row.
    await uploadGolden(uploader.api, key.key, 'gs-01', { queue: { db, userId: uploader.id } });
    const repos = await uploader.api.get('/api/v1/repositories');
    expect(repos.status()).toBe(200);
    expect(((await repos.json()) as unknown[]).length).toBeGreaterThan(0);
    const settings = await uploader.api.get('/api/v1/user-settings');
    expect(settings.status()).toBe(200);
  });

  await test.step('5. UI: «I understand and accept» on /#/main → the shell appears, a new user lands on API keys', async () => {
    await page.goto('/#/main');
    await expect(page.getByTestId(CONSENT)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', ACCEPT).click();
    await expect(page.getByTestId(CONSENT)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Help' })).toBeVisible();
    await expect(page).toHaveURL(/#\/api-keys/);
  });

  await test.step('6. reload and a new tab: the screen stays gone; the API-keys nudge fired only once', async () => {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Help' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(CONSENT)).toHaveCount(0);
    await page.goto('/#/main');
    await expect(page.getByRole('button', { name: 'Help' })).toBeVisible();
    await expect(page).toHaveURL(/#\/main/);

    const second = await page.context().newPage();
    try {
      await second.goto('/#/teams');
      await expect(second.getByRole('button', { name: 'Help' })).toBeVisible({ timeout: 15_000 });
      await expect(second.getByTestId(CONSENT)).toHaveCount(0);
    } finally {
      await second.close();
    }
  });

  await test.step('7. API: a foreign hash in the stored consent brings the gate back', async () => {
    const res = await newcomer.api.put(`/api/v1/user-settings/${DATA_COLLECTION_NOTICE_SETTING}`, {
      data: { value: JSON.stringify({ noticeHash: 'deadbeef', acceptedAt: new Date().toISOString() }) },
    });
    expect(res.ok()).toBe(true);
    await page.reload();
    await expectGateOnly();
  });

  await test.step('8. API: the admin-side retention equals the number in the notice text', async () => {
    const res = await admin.api.get('/api/v1/admin/retention');
    expect(res.status()).toBe(200);
    expect(((await res.json()) as { retentionDays: number }).retentionDays).toBe(retentionInText);
  });

  // Steps 9–11 (former S-REPO-05): a never-consented user who already has a repository.
  const run = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${run}/consent`;
  const prompt = `consent session ${run}`;
  const owner = await users.user('user', { label: 'consent-owner', acceptNotice: false });
  const key = await createApiKey(owner.api);
  await uploadPromptSession(api, key.key, { sessionId: `a02-${run}`, prompt, repoUrl }, { db, userId: owner.id });
  const repoId = await ownRepoId(owner.api, repoUrl);

  const context = await browser.newContext({ baseURL: stand.url });
  await skipNewUserNudge(context);
  const ownerPage = await context.newPage();
  try {
    await owner.signIn(ownerPage);
    const requests = recordApiRequests(ownerPage);

    await test.step('9. a user with a repository: its deep link and its hook-state route show only the consent screen, and no repository or team data is requested', async () => {
      for (const route of [`/#/repos/${repoId}`, `/#/repos/${repoId}/hook-state`]) {
        await ownerPage.goto(route);
        await expect(ownerPage.getByTestId(CONSENT), route).toBeVisible({ timeout: 15_000 });
        await expect(ownerPage.locator('nav'), route).toHaveCount(0);
        await expect(ownerPage.getByText(prompt), route).toHaveCount(0);
      }
      expect(dataRequests(requests), 'no shell or repository data request behind the gate').toEqual([]);
    });

    await test.step('10. «I understand and accept» on the repository deep link: the screen goes, the user lands on that repository', async () => {
      await ownerPage.goto(`/#/repos/${repoId}`);
      await ownerPage.getByRole('button', ACCEPT).click();
      await expect(ownerPage.getByTestId(CONSENT)).toHaveCount(0);
      await expect(ownerPage.locator('nav').getByTitle(repoUrl)).toBeVisible();
      await expect(ownerPage.getByText(prompt)).toBeVisible();
    });

    await test.step('11. reload, then a fresh login in a new browser: the screen does not come back', async () => {
      await ownerPage.reload();
      await expect(ownerPage.locator('nav').getByTitle(repoUrl)).toBeVisible();
      await expect(ownerPage.getByTestId(CONSENT)).toHaveCount(0);
      const again = await freshLogin(stand, browser, owner);
      try {
        const page2 = await again.newPage();
        await page2.goto(`/#/repos/${repoId}`);
        await expect(page2.getByText(prompt)).toBeVisible();
        await expect(page2.getByTestId(CONSENT)).toHaveCount(0);
      } finally {
        await again.close();
      }
    });
  } finally {
    await context.close();
  }
});
