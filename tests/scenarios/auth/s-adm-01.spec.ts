// S-ADM-01. The admin panel is visible to an admin only; its tabs and deep links work
// (docs/qaa-overview/scenarios/01-auth-access-admin.md §S-ADM-01; any mode → A and C, DD SC4).
//
// Code facts that differ from the design text:
//   - step 8: `useAdminTabState.setTab` writes `?tab=` with `replace: true`, so switching tabs adds
//     no history entries and «Back» leaves the admin panel for the page before it. The step pins
//     that behaviour (the tab still lives in the URL — step 7 covers that).
//   - steps 11–13 (AC5 of task 2026-10-26-pricing-fetch-tiered): the price dialog sorts the tier rows
//     before sending, so the only non-increasing input it can be given is a repeated threshold; that
//     is caught in the dialog («Two tiers share the threshold …») and no request is sent.
//   - step 1: a brand-new user is sent from /#/main to /#/api-keys once per browser session
//     (`useNewUserNudge`); the scenario marks the nudge as done so the redirect under test is the
//     AdminGuard one.
//
// Replaces:
//   - tests/e2e/admin-panel.spec.ts (≈9 of 17: link, redirect, tabs, deep links, no-tab, Data
//     Retention tab, nav click, no console errors, regular-user guard ×2)
//   - server/test/admin-panel.e2e-spec.ts (403/401 blocks, ≈9)
//   - client/src/viewer/__tests__/unit/use-admin-tab-state.test.ts (2 of 8)
import type { Page } from '@playwright/test';
import { randomBytes } from 'crypto';
import { test, expect, type ScenarioUser } from '../fixtures';
import { inviteAndAccept, skipNewUserNudge } from '../helpers/teams';
import { insertRow } from '../helpers/db-seed';
import { ownStandTest } from '../helpers/own-stand';
import { bearer, createPat, daysAhead, expectRefused, OWN_PATS, ownPats, readWith, savePatSettings, setPatAllowed } from '../helpers/pat';
import type { AdminPatPage, PatAdminSettings, PatUsageReport } from '../../../client/src/models/personal-access-tokens';
import { ADMIN_TABS } from '../../../client/src/viewer/tab-ids';

const TAB_LABELS: Record<(typeof ADMIN_TABS)[number], string> = {
  'system-info': 'System Info',
  'all-repos': 'Repos',
  'all-teams': 'Teams',
  'all-users': 'Users',
  'error-logs': 'Error Logs',
  'upload-queue': 'Upload Queue',
  'data-retention': 'Data Retention',
  auth: 'Auth',
  'model-pricing': 'Model Pricing',
  'access-tokens': 'Access Tokens',
  m2m: 'M2M',
  profiling: 'Profiling',
};

const tab = (page: Page, id: string) => page.getByTestId(`tab-admin-${id}`);

/** One long-context tier as the admin enters it (USD/MTok above 150000 prompt tokens). */
const UI_TIER = { aboveTokens: 150_000, priceIn: 6, priceOut: 22.5, priceCacheR: 0.6, priceCacheW5m: 7.5, priceCacheW1h: 12 };
const TIER_LABELS: Record<keyof typeof UI_TIER, string> = {
  aboveTokens: 'Above (tokens)',
  priceIn: 'Input',
  priceOut: 'Output',
  priceCacheR: 'Cache read',
  priceCacheW5m: '5m write',
  priceCacheW1h: '1h write',
};

interface AdminPricingRow {
  modelId: string;
  source: string;
  overrideActive: boolean;
  effective: { priceIn: number; tiers: unknown[] | null } | null;
  base: { tiers: unknown[] | null } | null;
}

/** The model's row of `GET /api/v1/admin/model-pricing`. */
async function adminPricingRow(admin: ScenarioUser, modelId: string): Promise<AdminPricingRow> {
  const res = await admin.api.get('/api/v1/admin/model-pricing');
  expect(res.status()).toBe(200);
  const { models } = (await res.json()) as { models: AdminPricingRow[] };
  const row = models.find((m) => m.modelId === modelId);
  if (!row) throw new Error(`${modelId} is not in the admin model-pricing list`);
  return row;
}

/** Opens Admin → Model Pricing filtered down to `modelId` and returns its table row. */
async function pricingTableRow(page: Page, modelId: string) {
  await page.goto('/#/admin?tab=model-pricing');
  await page.reload();
  await page.getByPlaceholder('Filter by model ID…').fill(modelId);
  const row = page.locator('tbody tr', { hasText: modelId });
  await expect(row).toHaveCount(1);
  return row;
}

/** Clicks «Add tier» in the open price dialog and types `tier` into the new row `n` (1-based). */
async function addTier(page: Page, n: number, tier: typeof UI_TIER): Promise<void> {
  const dialog = page.getByTestId('model-price-dialog');
  await dialog.getByTestId('pricing-tier-add').click();
  for (const [key, label] of Object.entries(TIER_LABELS) as Array<[keyof typeof UI_TIER, string]>) {
    await dialog.getByLabel(`Tier ${n} ${label}`, { exact: true }).fill(String(tier[key]));
  }
}

test('@S-ADM-01 admin panel only for admins, tabs and deep links work @mode-a @mode-c @serial', async ({ api, db, users, page }) => {
  test.setTimeout(210_000);
  const runId = randomBytes(4).toString('hex');
  const admin = await users.user('admin', { label: 'adm1' });
  const regular = await users.user('user', { label: 'adm1-regular' });
  const teamOwner = await users.user('user', { label: 'adm1-teamowner' });
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await skipNewUserNudge(page);

  await test.step('1. UI (REGULAR): no «Admin Panel» in the left menu; /#/admin bounces to /#/main', async () => {
    await regular.signIn(page);
    await page.goto('/#/main');
    await expect(page.getByRole('button', { name: 'Add Team' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Admin Panel' })).toHaveCount(0);
    await page.goto('/#/admin');
    await expect(page).toHaveURL(/#\/main$/);
  });

  await test.step('1b. UI (REGULAR): hovering the build label shows Branch / Version / Built / Official release / Commit, no undefined / null', async () => {
    const info = (await (await api.get('/health/version')).json()) as {
      version: string;
      gitCommit: string;
      origin?: { version: string; officialRelease: boolean };
    };
    const label = page.getByTestId('nav-build-label');
    await expect(label).toBeVisible();
    // An official release is labelled by its version, any other build by its short commit.
    const expectedLabel = info.origin?.officialRelease
      ? `v${info.origin.version}`
      : info.gitCommit !== 'unknown'
        ? info.gitCommit.slice(0, 7)
        : info.version;
    await expect(label).toHaveText(expectedLabel);
    await label.hover();
    const tooltip = page.getByTestId('nav-build-tooltip');
    await expect(tooltip).toBeVisible();
    const labels = ['Branch', 'Version', 'Built', 'Official release'];
    // The Commit row is dropped when the build carries no commit ('unknown').
    if (info.gitCommit !== 'unknown') labels.push('Commit');
    for (const text of labels) await expect(tooltip.getByText(text, { exact: true }), text).toBeVisible();
    expect(await tooltip.innerText()).not.toMatch(/\bundefined\b|\bnull\b/);
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  });

  await test.step('2. API: every admin route → 403 for REGULAR, 401 anonymously', async () => {
    const gets = [
      '/api/v1/admin/repos',
      '/api/v1/admin/teams',
      '/api/v1/admin/users',
      '/api/v1/admin/system',
      '/api/v1/admin/error-logs',
      '/api/v1/admin/logs-archive',
      '/api/v1/admin/upload-queue',
      '/api/v1/admin/upload-queue/stats',
      '/api/v1/admin/auth',
      '/api/v1/admin/log-hub-release',
    ];
    for (const path of gets) {
      expect((await regular.api.get(path)).status(), `REGULAR GET ${path}`).toBe(403);
      expect((await api.get(path)).status(), `anonymous GET ${path}`).toBe(401);
    }
    const role = `/api/v1/admin/users/${admin.id}/role`;
    const del = `/api/v1/admin/users/${admin.id}/delete`;
    expect((await regular.api.patch(role, { data: { role: 'user' } })).status()).toBe(403);
    expect((await regular.api.post(del, { data: { confirmEmail: admin.email } })).status()).toBe(403);
    expect((await api.patch(role, { data: { role: 'user' } })).status()).toBe(401);
    expect((await api.post(del, { data: { confirmEmail: admin.email } })).status()).toBe(401);
    expect((await admin.api.get('/api/v1/auth/me')).status()).toBe(200);
  });

  await test.step('3. API: GET /admin/retention → 200 for a team owner, 403 for REGULAR; /admin/log-hub-release → 403 for a team owner', async () => {
    expect((await teamOwner.api.post('/api/v1/teams', { data: { name: `Adm1-${runId}` } })).status()).toBe(201);
    const res = await teamOwner.api.get('/api/v1/admin/retention');
    expect(res.status()).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.retentionDays).toBe('number');
    expect(Array.isArray(body.dailySeries)).toBe(true);
    expect((await regular.api.get('/api/v1/admin/retention')).status()).toBe(403);
    expect((await teamOwner.api.get('/api/v1/admin/log-hub-release')).status()).toBe(403);
  });

  await test.step('4. UI (ADMIN): «Admin Panel» → #/admin with System Info active', async () => {
    // Leave the app before swapping identity: sessions are `rolling`, so a request still in flight
    // from the previous user's page answers with that user's Set-Cookie and overwrites the new one.
    await page.goto('about:blank');
    await page.context().clearCookies();
    await admin.signIn(page);
    await page.goto('/#/main');
    await page.reload();
    await page.getByRole('button', { name: 'Admin Panel' }).click();
    await expect(page).toHaveURL(/#\/admin$/);
    await expect(tab(page, 'system-info')).toHaveAttribute('data-state', 'active');
  });

  await test.step('4b. UI: a newer release → ADMIN sees the left-nav dot and the banner on every tab; a team owner sees neither; after the upgrade both are gone', async () => {
    const releaseUrl = 'https://github.com/DataArt/artisyn-log-hub/releases/tag/v999.0.0';
    const { origin } = (await (await api.get('/health/version')).json()) as { origin: { version: string } };
    const dot = page.getByTestId('admin-release-dot');
    const banner = page.getByTestId('admin-new-release-banner');
    try {
      // The stand's scheduler is off (LOG_HUB_RELEASE_CHECK_ENABLED=false); the state is seeded.
      await db.query(
        `INSERT INTO log_hub_release_check (id, latest_tag, release_url, fetched_at)
         VALUES (1, $1, $2, now())
         ON CONFLICT (id) DO UPDATE SET latest_tag = EXCLUDED.latest_tag, release_url = EXCLUDED.release_url, fetched_at = EXCLUDED.fetched_at`,
        ['v999.0.0', releaseUrl],
      );
      await page.reload();
      await expect(dot).toBeVisible({ timeout: 15_000 });
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('999.0.0');
      await expect(banner.getByRole('link', { name: 'View release' })).toHaveAttribute('href', releaseUrl);

      await tab(page, 'all-teams').click();
      await expect(tab(page, 'all-teams')).toHaveAttribute('data-state', 'active');
      await expect(dot).toBeVisible();
      await expect(banner).toBeVisible();

      await page.goto('about:blank');
      await page.context().clearCookies();
      await teamOwner.signIn(page);
      await page.goto('/#/main');
      await page.reload();
      // A team owner has the «Admin Panel» entry, but no dot on it; the client AdminGuard sends
      // them from /#/admin back to /#/main, so the banner never renders either.
      await expect(page.getByRole('button', { name: 'Admin Panel' })).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Admin Panel' }).click();
      await expect(page).toHaveURL(/#\/main$/);
      await expect(page.getByRole('button', { name: 'Admin Panel' })).toBeVisible();
      await expect(dot).toHaveCount(0);
      await expect(banner).toHaveCount(0);

      await page.goto('about:blank');
      await page.context().clearCookies();
      await admin.signIn(page);
      await db.query('UPDATE log_hub_release_check SET latest_tag = $1 WHERE id = 1', [`v${origin.version}`]);
      await page.goto('/#/main');
      await page.reload();
      await page.getByRole('button', { name: 'Admin Panel' }).click();
      await expect(page).toHaveURL(/#\/admin$/);
      await expect(tab(page, 'system-info')).toHaveAttribute('data-state', 'active', { timeout: 15_000 });
      const state = (await (await admin.api.get('/api/v1/admin/log-hub-release')).json()) as { updateAvailable: boolean };
      expect(state.updateAvailable).toBe(false);
      await expect(dot).toHaveCount(0);
      await expect(banner).toHaveCount(0);
    } finally {
      await db.query('DELETE FROM log_hub_release_check WHERE id = 1');
    }
  });

  await test.step('4c. API + UI: /admin/system carries partCache (enabled, TTL 14 days, a sweep state soon after boot); the System Info tab shows the Part cache card', async () => {
    // The stand sweeps every second (tests/scenarios/modes.ts), so lastSweep fills within seconds.
    const partCache = async () => {
      const res = await admin.api.get('/api/v1/admin/system');
      expect(res.status(), 'GET /admin/system').toBe(200);
      return ((await res.json()) as { partCache: { enabled: boolean; ttlDays: number; lastSweep: unknown } }).partCache;
    };
    const first = await partCache();
    expect(first.enabled).toBe(true);
    expect(first.ttlDays).toBe(14);
    await expect.poll(async () => (await partCache()).lastSweep !== null, { message: 'lastSweep set', timeout: 10_000 }).toBe(true);

    await page.goto('/#/admin');
    await page.reload();
    await expect(tab(page, 'system-info')).toHaveAttribute('data-state', 'active');
    const card = page.getByTestId('part-cache-card');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByTestId('part-cache-status')).toHaveText('Enabled');
    await expect(card.getByTestId('part-cache-size')).toHaveText(/ of .* · \d+ files/);
    await expect(card.getByTestId('part-cache-requests')).toHaveText(/\d+ hits · \d+ misses \(hit rate .+\) · \d+ files written/);
    await expect(card).toContainText('Size as of');
  });

  await test.step('5. UI: all tabs activate; no NaN / undefined / null on screen, no page errors', async () => {
    // The M2M tab exists only on a stand started with an M2M token.
    const m2m = (await (await admin.api.get('/api/v1/admin/m2m')).json()) as { configured: boolean };
    // The Profiling tab exists only on a stand in the profiling mode (S-PROF-01).
    const profiling = (await (await admin.api.get('/api/v1/admin/profiling')).json()) as { enabled: boolean };
    const shown = ADMIN_TABS.filter((id) => (id !== 'm2m' || m2m.configured) && (id !== 'profiling' || profiling.enabled));
    await expect(page.getByRole('tab')).toHaveText(shown.map((id) => TAB_LABELS[id]));
    for (const id of shown) {
      await tab(page, id).click();
      await expect(tab(page, id), id).toHaveAttribute('data-state', 'active');
      const panel = page.getByRole('tabpanel');
      await expect(panel).toBeVisible();
      await expect(panel.getByText('Loading…')).toHaveCount(0, { timeout: 15_000 });
      expect(await panel.innerText(), id).not.toMatch(/\bNaN\b|\bundefined\b|\bnull\b/);
    }
    expect(pageErrors).toEqual([]);
  });

  await test.step('6. UI: Teams puts tab=all-teams in the hash; back on System Info the parameter is gone', async () => {
    await tab(page, 'all-teams').click();
    await expect(page).toHaveURL(/#\/admin\?tab=all-teams$/);
    await tab(page, 'system-info').click();
    await expect(page).toHaveURL(/#\/admin$/);
  });

  await test.step('7. UI: ?tab=all-teams opens Teams; ?tab=bogus opens System Info and keeps the hash', async () => {
    await page.goto('/#/admin?tab=all-teams');
    await expect(tab(page, 'all-teams')).toHaveAttribute('data-state', 'active');
    await page.goto('/#/admin?tab=bogus');
    await expect(tab(page, 'system-info')).toHaveAttribute('data-state', 'active');
    await expect(page).toHaveURL(/#\/admin\?tab=bogus$/);
  });

  await test.step('8. UI: tab switches replace the history entry — Back leaves the panel for the previous page', async () => {
    await page.goto('/#/teams');
    await page.getByRole('button', { name: 'Admin Panel' }).click();
    await expect(page).toHaveURL(/#\/admin$/);
    await tab(page, 'all-teams').click();
    await tab(page, 'all-users').click();
    await expect(page).toHaveURL(/#\/admin\?tab=all-users$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/teams$/);
    expect(pageErrors).toEqual([]);
  });

  const teamName = `Adm1-${runId}`;
  const teamId = ((await (await teamOwner.api.get('/api/v1/teams')).json()) as Array<{ id: number; name: string }>).find(
    (t) => t.name === teamName,
  )!.id;

  await test.step('9. UI: an orphan team link (never uploaded) is a Repos row with the team name and no link; the admin removes it', async () => {
    const orphanUrl = `https://git.arrakis.test/scn/${runId}/never-uploaded`;
    // Since 2026-12-04 public-deploy-hardening FR-3 a URL nobody uploaded can no longer be linked
    // (409); such a link survives only from an older release, so it is written straight into the
    // stand schema, as an upgraded install would hold it.
    const refused = await teamOwner.api.post(`/api/v1/teams/${teamId}/repositories`, { data: { repoUrl: orphanUrl } });
    expect(refused.status()).toBe(409);
    await db.query('INSERT INTO team_repositories (team_id, repo_url) VALUES ($1, $2)', [teamId, orphanUrl]);
    await page.goto('/#/admin?tab=all-repos');
    await page.getByPlaceholder('Filter by repository URL…').fill(orphanUrl);
    const row = page.locator('tbody tr', { hasText: orphanUrl });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(teamName);
    await expect(row.locator('a')).toHaveCount(0);
    await row.getByRole('button', { name: 'Remove' }).click();
    await page.getByPlaceholder('Type "confirm" to confirm').fill('confirm');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(row).toHaveCount(0);
    expect((await (await teamOwner.api.get(`/api/v1/teams/${teamId}/repositories`)).json()) as unknown[]).toEqual([]);
  });

  await test.step('10. UI: Admin → Teams «Set new owner» hands the team to a member; a non-member is refused (400)', async () => {
    await inviteAndAccept(teamOwner, regular, teamId);
    await page.goto('/#/admin?tab=all-teams');
    await page.getByPlaceholder('Filter by team name…').fill(teamName);
    const row = page.locator('tbody tr', { hasText: teamName });
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: 'Set new owner' }).click();
    const dialog = page.getByTestId('admin-set-team-owner-dialog');
    await expect(dialog).toContainText(`Current owner: ${teamOwner.email}`);
    await dialog.getByLabel('New owner').selectOption({ label: regular.email });
    await dialog.getByRole('button', { name: 'Set owner' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText(regular.email);
    const team = (await (await regular.api.get(`/api/v1/teams/${teamId}`)).json()) as { ownerId: number };
    expect(team.ownerId).toBe(regular.id);
    const refused = await admin.api.post(`/api/v1/admin/teams/${teamId}/owner`, { data: { userId: admin.id } });
    expect(refused.status()).toBe(400);
    expect(pageErrors).toEqual([]);
  });

  const uiModel = `scn-tier-ui-${runId}`;
  const ovModel = `scn-tier-ov-${runId}`;

  await test.step(`11. UI: «Set price» on the unpriced ${uiModel} with one tier above 150000 → the table shows a «> 150k tokens» line with the tier rates under the model row, the admin GET has the tier`, async () => {
    await insertRow(db, 'model_pricing_meta', { model_id: uiModel, first_seen_at: new Date() });
    const row = await pricingTableRow(page, uiModel);
    await row.getByTestId('model-pricing-action-set').click();
    const dialog = page.getByTestId('model-price-dialog');
    await dialog.locator('input[name="priceIn"]').fill('3');
    await dialog.locator('input[name="priceOut"]').fill('15');
    await addTier(page, 1, UI_TIER);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row.getByTestId('pricing-tier-label')).toHaveText('> 150k tokens');
    await expect(row.getByTestId('pricing-tier-priceIn')).toHaveText('$6.00');
    const saved = await adminPricingRow(admin, uiModel);
    expect(saved.source).toBe('manual');
    expect(saved.effective?.tiers).toEqual([UI_TIER]);
  });

  await test.step('12. UI: «Edit» with a second tier at the same threshold → the dialog shows the tier error and nothing is saved', async () => {
    const row = await pricingTableRow(page, uiModel);
    await row.getByTestId('model-pricing-action-edit').click();
    const dialog = page.getByTestId('model-price-dialog');
    await expect(dialog.getByTestId('pricing-tier-row')).toHaveCount(1);
    await addTier(page, 2, { ...UI_TIER, priceIn: 9 });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByTestId('pricing-tiers-error')).toHaveText('Two tiers share the threshold 150,000');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await adminPricingRow(admin, uiModel)).effective?.tiers).toEqual([UI_TIER]);
  });

  await test.step(`13. UI: «Override» on the anthropic-sourced ${ovModel} with one tier → effective.tiers holds it, base.tiers stays null`, async () => {
    await insertRow(db, 'model_pricing', {
      model_id: ovModel,
      price_in: 1,
      price_out: 5,
      price_cache_r: 0.1,
      price_cache_w: 1.25,
      price_cache_w_5m: 1.25,
      price_cache_w_1h: 2,
      price_web_search: 0.01,
      effective_from: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      source: 'anthropic',
    });
    const row = await pricingTableRow(page, ovModel);
    await row.getByTestId('model-pricing-action-override').click();
    const dialog = page.getByTestId('model-price-dialog');
    await expect(dialog.getByTestId('pricing-tiers-empty')).toBeVisible();
    await addTier(page, 1, UI_TIER);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row.getByTestId('pricing-tier-label')).toHaveText('> 150k tokens');
    await expect(row.getByTestId('pricing-tier-priceIn')).toHaveText('$6.00');
    const saved = await adminPricingRow(admin, ovModel);
    expect(saved.overrideActive).toBe(true);
    expect(saved.effective?.tiers).toEqual([UI_TIER]);
    expect(saved.base).not.toBeNull();
    expect(saved.base?.tiers).toBeNull();
    expect(pageErrors).toEqual([]);
  });
});

// --- 2026-12-22 pat-api-access-skill ---
// The server switch and the limits of personal access tokens. On a stand of its own: it turns tokens
// off, restarts the server with other env values and needs settings nobody has saved yet.
const patTest = ownStandTest('a');

patTest('@S-ADM-01 personal access tokens: server switch, maximum lifetime, list, usage, env limits @mode-a @serial', async ({
  ownStand,
  api,
  db,
  users,
  page,
}) => {
  patTest.setTimeout(300_000);
  const admin = await users.user('admin', { label: 'adm1-pat-admin' });
  const ann = await users.user('user', { label: 'adm1-pat-ann' });
  const bob = await users.user('user', { label: 'adm1-pat-bob' });
  await skipNewUserNudge(page);
  await admin.signIn(page);

  const settingsCard = page.getByTestId('pat-settings');
  const enabledSwitch = page.getByTestId('pat-enabled-switch');
  const maxLifetime = page.getByTestId('pat-max-lifetime');
  const saveMaximum = page.getByTestId('pat-max-lifetime-save');
  const rows = page.getByTestId('admin-pat-row');
  const openTab = async (view = '') => {
    await page.goto(`/#/admin?tab=access-tokens${view}`);
    await page.reload();
    await expect(page.getByTestId('admin-access-tokens-tab')).toBeVisible({ timeout: 15_000 });
  };
  const adminTokens = async (params: Record<string, string | number>): Promise<AdminPatPage> => {
    const res = await admin.api.get('/api/v1/admin/pat/tokens', { params });
    expect(res.status()).toBe(200);
    return res.json();
  };

  const settingsNow = async (): Promise<PatAdminSettings> => (await admin.api.get('/api/v1/admin/pat/settings')).json();

  await patTest.step('14. AC-2: on a fresh server tokens are off, in the admin tab and for a user, who cannot create one', async () => {
    expect(await settingsNow()).toEqual({ enabled: false, forcedOffByEnv: false, maxLifetimeDays: 365, envMaxLifetimeDays: null });
    await openTab();
    await expect(enabledSwitch).toHaveAttribute('data-state', 'unchecked');
    await expect(settingsCard).toContainText('No one can create or use a token.');
    await setPatAllowed(admin, ann, true);
    await setPatAllowed(admin, bob, true);
    expect((await ownPats(ann)).availability.state).toBe('disabled');
    await expectRefused(ann.api.post(OWN_PATS, { data: { name: 'early', expiresAt: daysAhead(30) } }), 403, 'pat_disabled');
  });

  const { annPat, bobPat } = await patTest.step('15. AC-2 UI: switched on → creating works; switched off → the token gets 401; on again → the same token works', async () => {
    await enabledSwitch.click();
    await expect(settingsCard).toContainText('Turning this off rejects every token');
    const annPat = await createPat(ann, 'ann report');
    const bobPat = await createPat(bob, 'bob report');
    expect((await readWith(api, annPat.token)).status()).toBe(200);
    await enabledSwitch.click();
    await expect(settingsCard).toContainText('No one can create or use a token.');
    await expectRefused(readWith(api, annPat.token), 401, 'pat_disabled');
    await enabledSwitch.click();
    await expect(settingsCard).toContainText('Turning this off rejects every token');
    expect((await readWith(api, annPat.token)).status()).toBe(200);
    return { annPat, bobPat };
  });

  await patTest.step('16. AC-2, AC-12, AC-16 UI: no maximum → a token without expiry; a maximum of 30 days → longer ones are refused, and an older token gets 401 and is «expired»', async () => {
    await maxLifetime.fill('');
    await saveMaximum.click();
    await expect.poll(async () => (await settingsNow()).maxLifetimeDays).toBeNull();
    const old = await createPat(bob, 'forty days old', null);
    expect(old.expiresAt).toBeNull();
    await db.query(`UPDATE personal_access_tokens SET created_at = now() - interval '40 days' WHERE id = $1`, [old.id]);
    expect((await readWith(api, old.token)).status()).toBe(200);

    await maxLifetime.fill('30');
    await saveMaximum.click();
    await expect.poll(async () => (await settingsNow()).maxLifetimeDays).toBe(30);
    await expectRefused(readWith(api, old.token), 401, 'pat_expired');
    await expect(rows.filter({ hasText: 'forty days old' })).toContainText('expired');
    expect((await ownPats(bob)).tokens.find((t) => t.id === old.id)?.status).toBe('expired');
    for (const expiresAt of [daysAhead(60), null]) {
      await expectRefused(ann.api.post(OWN_PATS, { data: { name: 'too long', expiresAt } }), 400, 'pat_lifetime_exceeded');
    }
  });

  await patTest.step('17. AC-8 UI: the list has the tokens of both users with their status; it filters by user and status; Revoke → the token gets 401', async () => {
    await openTab();
    await expect(rows).toHaveCount(3);
    const filterUser = page.getByTestId('admin-pat-user');
    const filterStatus = page.getByTestId('admin-pat-status');
    await filterUser.selectOption({ label: bob.email });
    await expect(rows).toHaveCount(2);
    await filterStatus.selectOption('active');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('bob report');
    await page.getByRole('button', { name: `Revoke bob report of ${bob.email}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(page.getByText('No tokens match the filters.')).toBeVisible();
    await filterStatus.selectOption('revoked');
    await expect(rows).toContainText('bob report');
    await expectRefused(readWith(api, bobPat.token), 401, 'pat_revoked');
    expect((await readWith(api, annPat.token)).status(), 'the other user’s token').toBe(200);
    expect((await adminTokens({ userId: ann.id })).tokens.map((t) => t.name)).toEqual(['ann report']);
  });

  /** Requests of the last hours as the admin's usage route counts them. */
  const usage = async (params: Record<string, string | number> = {}): Promise<PatUsageReport> => {
    const from = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    const res = await admin.api.get('/api/v1/admin/pat/usage', { params: { from, to, ...params } });
    expect(res.status()).toBe(200);
    return res.json();
  };

  await patTest.step('18. AC-10: 5 requests, 2 of them refused → within a minute the hour, for all users, the user and the token, and the UI show exactly that', async () => {
    const carl = await users.user('user', { label: 'adm1-pat-carl' });
    await setPatAllowed(admin, carl, true);
    const pat = await createPat(carl, 'carl counted');
    const firstHour = Math.floor(Date.now() / 3_600_000);
    for (let i = 0; i < 3; i += 1) expect((await readWith(api, pat.token)).status()).toBe(200);
    for (let i = 0; i < 2; i += 1) {
      await expectRefused(api.get('/api/v1/admin/users', { headers: bearer(pat.token) }), 403, 'pat_route_not_allowed');
    }
    const lastHour = Math.floor(Date.now() / 3_600_000);
    const mine = { requests: 5, refused: 2 };
    await expect.poll(async () => (await usage({ tokenId: pat.id })).totals, { timeout: 60_000, intervals: [1000] }).toEqual(mine);

    // Ann's and Bob's requests of the steps before: written by the same flush.
    const others = [await usage({ userId: ann.id }), await usage({ userId: bob.id })];
    const everyone = others.reduce(
      (sum, { totals }) => ({ requests: sum.requests + totals.requests, refused: sum.refused + totals.refused }),
      mine,
    );
    for (const [params, totals] of [[{ tokenId: pat.id }, mine], [{ userId: carl.id }, mine], [{}, everyone]] as const) {
      const report = await usage(params);
      expect(report.totals).toEqual(totals);
      const sum = report.buckets.reduce((s, b) => ({ requests: s.requests + b.requests, refused: s.refused + b.refused }), { requests: 0, refused: 0 });
      expect(sum, 'the hours add up to the totals').toEqual(totals);
    }
    for (const { hour } of (await usage({ tokenId: pat.id })).buckets) {
      expect([firstHour, lastHour]).toContain(Date.parse(hour) / 3_600_000);
    }

    await openTab();
    await page.getByTestId('admin-pat-view-usage').click();
    await expect(page).toHaveURL(/view=usage/);
    const requests = page.getByTestId('admin-pat-usage-requests');
    const refused = page.getByTestId('admin-pat-usage-refused');
    await expect(requests).toHaveText(String(everyone.requests));
    await expect(refused).toHaveText(String(everyone.refused));
    await expect(page.getByTestId('admin-pat-usage-chart')).toBeVisible();
    await page.getByTestId('admin-pat-user').selectOption({ label: carl.email });
    await expect(requests).toHaveText('5');
    await expect(refused).toHaveText('2');
    await page.getByTestId('admin-pat-usage-token').selectOption(String(pat.id));
    await expect(requests).toHaveText('5');
    await page.getByTestId('admin-pat-usage-period').selectOption('7');
    await expect(requests).toHaveText('5');
  });

  await patTest.step('19. AC-2, AC-16: PAT_ENABLED=false and PAT_MAX_LIFETIME_DAYS=60 win over the admin: the switch is locked with the reason, a larger or empty maximum cannot be saved', async () => {
    await savePatSettings(admin, true, 365);
    await ownStand.restart({ PAT_ENABLED: 'false', PAT_MAX_LIFETIME_DAYS: '60' });
    expect(await settingsNow()).toEqual({ enabled: false, forcedOffByEnv: true, maxLifetimeDays: 60, envMaxLifetimeDays: 60 });
    await expectRefused(readWith(api, annPat.token), 401, 'pat_disabled');
    await openTab();
    await expect(enabledSwitch).toBeDisabled();
    await expect(settingsCard).toContainText('Forced off by a server environment variable (PAT_ENABLED)');
    await expect(settingsCard).toContainText('From 1 to 60, the limit set by the server environment');
    for (const value of ['90', '']) {
      await maxLifetime.fill(value);
      await expect(maxLifetime).toHaveAttribute('aria-invalid', 'true');
      await expect(saveMaximum).toBeDisabled();
    }
    const put = (enabled: boolean, maxLifetimeDays: number | null) =>
      admin.api.put('/api/v1/admin/pat/settings', { data: { enabled, maxLifetimeDays } });
    await expectRefused(put(true, 60), 409, 'pat_forced_off');
    await expectRefused(put(false, 90), 400, 'pat_max_lifetime_above_env');
    await expectRefused(put(false, null), 400, 'pat_max_lifetime_above_env');
  });

  await patTest.step('20. AC-20: PAT_MAX_CONCURRENT_REQUESTS=1: while one request runs, the next gets 429 with Retry-After and counts as refused; after it ends, requests pass again', async () => {
    await ownStand.restart({ PAT_MAX_CONCURRENT_REQUESTS: '1' });
    await savePatSettings(admin, true, 365);
    const dora = await users.user('user', { label: 'adm1-pat-dora' });
    await setPatAllowed(admin, dora, true);
    const pat = await createPat(dora, 'dora parallel');
    const teams = () => api.get('/api/v1/teams', { headers: bearer(pat.token) });
    // The lock keeps the first request inside its handler for as long as the step needs.
    const lock = await db.connect();
    try {
      await lock.query('BEGIN');
      await lock.query('LOCK TABLE teams IN ACCESS EXCLUSIVE MODE');
      const first = teams();
      await expect
        .poll(async () => (await db.query(`SELECT 1 FROM pg_locks WHERE relation = 'teams'::regclass AND NOT granted`)).rowCount, { timeout: 15_000 })
        .toBeGreaterThan(0);
      const second = await expectRefused(readWith(api, pat.token), 429, 'pat_too_many_requests');
      expect(Number(second.headers()['retry-after'])).toBeGreaterThan(0);
      await lock.query('ROLLBACK');
      expect((await first).status()).toBe(200);
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
    }
    await expect.poll(async () => (await teams()).status()).toBe(200);
    await expect.poll(async () => (await usage({ tokenId: pat.id })).totals.refused, { timeout: 60_000, intervals: [1000] }).toBe(1);
  });
});
