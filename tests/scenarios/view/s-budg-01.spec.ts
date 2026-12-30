// S-BUDG-01. A personal repository budget end to end: Settings › Budgets, the Spend tab, the
// threshold job with its bell / banner / tray, Analytics › Budget burn, Reports › Budget, the help
// page and the event log (task 2026-11-05 budgets-threshold-alerts, impl-plan «Test coverage plan»;
// mode A — auth `none` has no SMTP, so every crossing logs `email skipped`).
//
// Data: two prompt sessions uploaded through POST /api/v2/logs (DD SC3) a few minutes ago, so both
// fall into the current UTC day, week and month:
//   - session A: 200 000 output tokens of claude-sonnet-4-6 — a hook cost of about $3;
//   - session B: a tiny transcript plus an OTEL chunk of two api_request records whose `cost_usd`
//     sum ($4) is far above the hook cost — the budget-only rule (DD-5) takes the OTEL figure.
// Exact amounts are read back from `GET R/spend` and every other surface is compared with it, so
// the scenario does not depend on the price table.
//
// Step 8 covers AC-18 of 2026-12-22-team-repo-tag-subset: a team budget counts only the sessions
// that the session rules of the team's repository let through.
//
// Step 9 (2026-12-29-profiling-findings-fix, FR-12): a budget whose check fails (an unknown time
// zone, which only a direct write can store) does not stop the next budget of the same scope.
//
// The browser runs in UTC and every budget uses `UTC`, so the Spend tab, the burn view and the
// report all cover the same calendar month as the API calls.
import type { Page } from '@playwright/test';
import { randomBytes } from 'crypto';
import { test, expect, type ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import {
  amountForPercent,
  createBudget,
  currentUtcMonthDays,
  getSpend,
  listBudgetEvents,
  listBudgets,
  listNotices,
  recentAt,
  updateBudget,
  usd2,
  waitForUnreadNotices,
  type SpendView,
} from '../helpers/budgets';
import { uploadOtelChunk, waitForOtelProjected } from '../helpers/otel';
import { ownRepoId, uploadPromptSession } from '../helpers/prompt-session';
import { downloadPdfText, openAnalytics, openReport, repoGet } from '../helpers/reports';
import { addTeamRepo, createTeam, saveSessionRules, skipNewUserNudge } from '../helpers/teams';
import { apiRequestLine } from '../fixtures/otel/otel-lines';

test.use({ timezoneId: 'UTC' });

const OTEL_COST_USD = 2; // per call, two calls

interface BudgetBurnView {
  spendMicros: number;
  filtered: boolean;
  points: { key: string; cumulativeMicros: number }[];
}

interface BudgetReport {
  budgets: {
    budget: { id: number; period: string };
    periods: { isCurrent: boolean; spendMicros: number; percentUsed: number; forecast: { forecastMicros: number } | null }[];
  }[];
}

/**
 * Signs `user` in and opens a repository page with `query` in a fresh document: a hash-only
 * `goto` would keep the SPA (and its cached spend queries) alive, so the page leaves for
 * about:blank first.
 */
async function openRepo(page: Page, user: ScenarioUser, repoId: number, query: string): Promise<void> {
  await skipNewUserNudge(page.context());
  await user.signIn(page);
  await page.goto('about:blank');
  await page.goto(`/#/repos/${repoId}?${query}`);
}

test('@S-BUDG-01 a repository budget: settings, spend, threshold notices, burn, report, help, event log @mode-a', async ({
  api,
  db,
  users,
  page,
}) => {
  test.setTimeout(300_000);
  const runId = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${runId}/budget`;
  const owner = await users.user('user', { label: 'budg01-owner' });
  const key = await createApiKey(owner.api);
  const sidA = `budg01-a-${runId}`;
  const sidB = `budg01-b-${runId}`;

  const repoId = await test.step('setup: session A (≈ $3 of output tokens) creates the repository', async () => {
    await uploadPromptSession(
      api,
      key.key,
      {
        sessionId: sidA,
        prompt: `budget session A ${runId}`,
        repoUrl,
        at: recentAt(20),
        usages: [{ input_tokens: 10, output_tokens: 200_000 }],
      },
      { db, userId: owner.id },
    );
    return ownRepoId(owner.api, repoUrl);
  });
  const scope = { repoId };

  await test.step('1. Settings › Budgets: «+ Add budget», a $1,000 monthly budget in UTC; the event log has «Created»', async () => {
    await openRepo(page, owner, repoId, 'mtab=settings&stab=budgets');
    const section = page.getByTestId('budgets-section');
    await expect(section).toBeVisible({ timeout: 15_000 });
    await expect(section).toContainText('No budgets yet.');
    await section.getByTestId('budget-add').click();
    const form = page.getByTestId('budget-form');
    await expect(form.getByTestId('budget-period-month')).toBeChecked();
    await expect(form.getByTestId('budget-timezone')).toHaveValue('UTC');
    for (const t of [75, 90, 100]) await expect(form.getByTestId(`budget-threshold-${t}`)).toBeVisible();
    await form.getByTestId('budget-amount').fill('1000');
    await form.getByTestId('budget-save').click();
    const row = page.getByTestId('budget-row-month');
    await expect(row).toContainText('$1,000.00');
    await expect(row).toContainText('75 · 90 · 100 %');
    await expect(page.getByTestId('budget-add')).toBeEnabled();

    await page.getByTestId('budget-event-log-open').click();
    const log = page.getByTestId('budget-event-log');
    await expect(log.getByTestId('budget-event-row')).toHaveCount(1);
    await expect(log.getByTestId('budget-event-row').first()).toHaveAttribute('data-event-type', 'created');
    await expect(log.getByTestId('budget-event-row').first()).toContainText(owner.email);
    await page.keyboard.press('Escape');
    await expect(log).toHaveCount(0);
  });

  const view = await test.step(`2. session B with OTEL cost ${usd2(2 * OTEL_COST_USD * 1e6)} above its hook cost: the Spend tab shows the spend, every slice adds up to it, a slice row opens its sessions`, async () => {
    const atB = recentAt(10);
    await uploadPromptSession(api, key.key, { sessionId: sidB, prompt: `budget session B ${runId}`, repoUrl, at: atB }, { db, userId: owner.id });
    const lines = [0, 1].map((n) =>
      apiRequestLine(sidB, {
        requestId: `req_budg01_${runId}_${n}`,
        querySource: 'repl_main_thread',
        model: 'claude-sonnet-4-6',
        at: new Date(atB.getTime() + (n + 1) * 10_000),
        costUsd: OTEL_COST_USD,
        input: 10,
        output: 5,
        // The effort level (2026-12-11 effort-level-per-call): B's two calls ran at two levels.
        attributes: { 'skill.name': 'budget-skill', effort: n === 0 ? 'high' : 'low' },
        // A session tag (2026-11-24 otel-session-tags): B is tagged, A is not.
        resourceAttributes: { feature: 'budget-feature' },
      }),
    );
    await uploadOtelChunk(api, key.key, sidB, lines, { db, userId: owner.id });
    await waitForOtelProjected(db, sidB);

    // The OTEL total wins for B, so the month holds A's hook cost plus B's $4 (DD-5).
    await expect.poll(async () => (await getSpend(owner.api, scope)).sessions, { timeout: 15_000 }).toBe(2);
    const s = await getSpend(owner.api, scope);
    expect(s.budget?.label).toBe('Monthly $1,000.00');
    expect(s.spendMicros).toBeGreaterThan(2 * OTEL_COST_USD * 1e6 + 1_000_000);
    expect(s.unpricedTrees).toBe(0);
    expect(s.slices.length).toBeGreaterThan(0);
    for (const slice of s.slices) {
      const sum = slice.rows.reduce((n, r) => n + r.micros, 0);
      expect(Math.abs(sum - s.spendMicros), `${slice.kind} slice adds up to the spend`).toBeLessThanOrEqual(slice.rows.length);
    }
    const skill = s.slices.find((x) => x.kind === 'skill');
    expect(skill?.rows.find((r) => r.label === 'budget-skill')?.micros).toBe(2 * OTEL_COST_USD * 1e6);

    await openRepo(page, owner, repoId, 'mtab=spend');
    const tab = page.getByTestId('spend-tab');
    await expect(tab.getByTestId('spend-total')).toHaveText(usd2(s.spendMicros), { timeout: 15_000 });
    await expect(tab.getByTestId('budget-card')).toContainText('Monthly budget · $1,000.00');
    await expect(tab.getByTestId('spend-period-month')).toHaveAttribute('aria-pressed', 'true');
    await expect(tab.getByTestId('spend-next')).toBeDisabled();
    await expect(tab.getByTestId('spend-manage-budgets')).toBeVisible();
    const slices = tab.getByTestId('spend-slices');
    await expect(slices.getByTestId('slice-total')).toContainText(usd2(s.spendMicros));
    await expect(slices.getByTestId('slice-total')).toContainText('100.0 %');
    await slices.getByTestId('spend-slice-skill').click();
    await expect(page).toHaveURL(/ssl=skill/);
    await slices.getByTestId('slice-row').filter({ hasText: 'budget-skill' }).click();
    const modal = page.getByTestId('spend-sessions-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('spend-session-row')).toHaveCount(1);
    await expect(modal.getByTestId('spend-session-row')).toContainText(usd2(2 * OTEL_COST_USD * 1e6));
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    return s;
  });
  const spend = view.spendMicros;

  await test.step('2b. AC-7 (2026-11-24 otel-session-tags). Spend by tag: tagKeys lists `feature`; tagKey=feature adds a tag slice — B under budget-feature, A under «(untagged)», together the spend; the «Tag: feature» chip shows it and a row opens its sessions', async () => {
    expect(view.tagKeys).toEqual(['feature']);
    expect(view.slices.some((x) => x.kind === 'tag')).toBe(false);
    const byTag = await getSpend(owner.api, scope, 'month', 'UTC', { tagKey: 'feature' });
    const tagSlice = byTag.slices.find((x) => x.kind === 'tag');
    expect(tagSlice?.tagKey).toBe('feature');
    const rowsByKey = new Map((tagSlice?.rows ?? []).map((r) => [r.key, r]));
    expect([...rowsByKey.keys()].sort()).toEqual(['__untagged__', 'budget-feature']);
    expect(rowsByKey.get('budget-feature')).toMatchObject({ label: 'budget-feature', sessions: 1, micros: 2 * OTEL_COST_USD * 1e6 });
    expect(rowsByKey.get('__untagged__')).toMatchObject({ label: '(untagged)', sessions: 1 });
    // No session has two values, so the rows cover the period total exactly.
    expect((tagSlice?.rows ?? []).reduce((n, r) => n + r.micros, 0)).toBe(spend);
    const drill = await owner.api.get(
      `/api/v1/repositories/${repoId}/spend/sessions?period=month&offset=0&tz=UTC&slice=tag&tagKey=feature&key=__untagged__`,
    );
    expect(drill.status()).toBe(200);
    expect(((await drill.json()) as { sessions: Array<{ sessionId: string }> }).sessions.map((x) => x.sessionId)).toEqual([sidA]);

    await openRepo(page, owner, repoId, 'mtab=spend');
    const slices = page.getByTestId('spend-tab').getByTestId('spend-slices');
    await slices.getByTestId('spend-slice-tag').click({ timeout: 15_000 });
    await page.getByTestId('spend-tag-keys').getByTestId('spend-tag-key').filter({ hasText: 'feature' }).click();
    await expect(page).toHaveURL(/tagKey=feature/);
    await expect(slices.getByTestId('spend-slice-tag')).toHaveText(/Tag: feature/);
    await expect(slices.getByTestId('slice-row')).toHaveCount(2);
    await expect(slices.getByTestId('slice-row').filter({ hasText: '(untagged)' })).toHaveCount(1);
    await expect(slices.getByTestId('spend-tag-fanout')).toHaveCount(0);
    await slices.getByTestId('slice-row').filter({ hasText: 'budget-feature' }).click();
    const modal = page.getByTestId('spend-sessions-modal');
    await expect(modal.getByTestId('spend-session-row')).toHaveCount(1);
    await expect(modal.getByTestId('spend-session-row')).toContainText(usd2(2 * OTEL_COST_USD * 1e6));
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });

  await test.step('2c. split=effort (2026-12-11 effort-level-per-call): each Model row splits into (model, level) rows summing to it — A (hook, no level) under «not reported», the OTEL-priced B under high and low; B fans out into both levels; a (model, level) row opens its sessions; the Budget report splits its Model top slice the same way', async () => {
    const plainModel = view.slices.find((x) => x.kind === 'model')!;
    expect(plainModel.rows.every((r) => r.effort === undefined), 'no split, no effort on the rows').toBe(true);
    const split = await getSpend(owner.api, scope, 'month', 'UTC', { split: 'effort' });
    expect(split.spendMicros).toBe(spend);
    const splitModel = split.slices.find((x) => x.kind === 'model')!;
    // Every slice other than Model is unchanged.
    for (const slice of split.slices.filter((x) => x.kind !== 'model')) {
      expect(slice, `${slice.kind} slice`).toEqual(view.slices.find((x) => x.kind === slice.kind));
    }
    // Per (model) key: the level rows sum to the unsplit row, micros exactly.
    for (const row of plainModel.rows) {
      const levels = splitModel.rows.filter((r) => r.key === row.key);
      expect(levels.reduce((n, r) => n + r.micros, 0), `${row.label}: levels sum to the row`).toBe(row.micros);
      if (row.key !== '__not_reported__') expect(levels.every((r) => r.effort !== undefined), `${row.label}: every level row names its level`).toBe(true);
    }
    const model = plainModel.rows.find((r) => r.sessions === 2)!;
    expect(model, 'A and B share one model row').toBeDefined();
    const at = (effort: string | null) => splitModel.rows.find((r) => r.key === model.key && r.effort === effort);
    expect(at('high')).toMatchObject({ sessions: 1, micros: OTEL_COST_USD * 1e6 });
    expect(at('low')).toMatchObject({ sessions: 1, micros: OTEL_COST_USD * 1e6 });
    expect(at(null)?.sessions, 'A (no level reported)').toBe(1);
    const sessions = splitModel.rows.filter((r) => r.key === model.key).reduce((n, r) => n + r.sessions, 0);
    expect(sessions, 'fan-out: B counts in high and in low').toBeGreaterThan(model.sessions);

    const drill = async (effort: string) => {
      const res = await owner.api.get(`/api/v1/repositories/${repoId}/spend/sessions`, {
        params: { period: 'month', offset: '0', tz: 'UTC', slice: 'model', key: model.key, effort },
      });
      expect(res.status(), await res.text()).toBe(200);
      return ((await res.json()) as { sessions: Array<{ sessionId: string }> }).sessions.map((x) => x.sessionId);
    };
    expect(await drill('high')).toEqual([sidB]);
    expect(await drill('none')).toEqual([sidA]);
    expect(await drill('max')).toEqual([]);
    const wrong = await owner.api.get(`/api/v1/repositories/${repoId}/spend/sessions`, {
      params: { period: 'month', offset: '0', tz: 'UTC', slice: 'user', key: owner.email, effort: 'high' },
    });
    expect(wrong.status(), 'effort only with slice=model').toBe(400);

    const { first, today } = currentUtcMonthDays();
    const report = await repoGet<{ budgets: Array<{ topSlices: Array<{ kind: string; rows: Array<{ key: string; effort?: string | null; micros: number }> }> }> }>(
      owner,
      repoId,
      '/reports/budget',
      { startDate: `${first}T00:00:00.000Z`, endDate: `${today}T23:59:59.999Z`, tz: 'UTC', split: 'effort' },
    );
    const top = report.budgets[0].topSlices.find((x) => x.kind === 'model')!;
    const topModel = top.rows.filter((r) => r.key === model.key);
    expect(topModel.map((r) => r.effort ?? null).sort()).toEqual(['high', 'low', null].sort());
    expect(topModel.reduce((n, r) => n + r.micros, 0)).toBe(model.micros);

    // UI: the Model slice's «Split by effort» switch (URL split=effort) lists the level rows under
    // the unchanged model row with the session-count footnote; a level row opens its sessions.
    await openRepo(page, owner, repoId, 'mtab=spend&ssl=model');
    const slices = page.getByTestId('spend-tab').getByTestId('spend-slices');
    await slices.getByTestId('spend-split-effort').click({ timeout: 15_000 });
    await expect(page).toHaveURL(/split=effort/);
    const levelRows = slices.locator(`[data-testid="slice-effort-row"][data-model="${model.key}"]`);
    await expect(levelRows).toHaveCount(3);
    await expect(levelRows.filter({ hasText: 'not reported' })).toHaveCount(1);
    const high = slices.locator(`[data-testid="slice-effort-row"][data-model="${model.key}"][data-effort="high"]`);
    await expect(high).toContainText(usd2(OTEL_COST_USD * 1e6));
    await expect(high.getByTestId('effort-icon')).toHaveAttribute('data-effort', 'high');
    await expect(slices.getByTestId('slice-row').filter({ hasText: model.label })).toContainText(usd2(model.micros));
    await expect(slices.getByTestId('effort-count-footnote')).toBeVisible();
    await expect(slices.getByTestId('slice-total')).toContainText(usd2(spend));
    await high.click();
    const modal = page.getByTestId('spend-sessions-modal');
    await expect(modal.getByTestId('spend-session-row')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    // Reports › Budget: the same switch splits «Top by model»; the PDF prints the level rows.
    await openReport(page, owner, repoId, 'budget', { startDate: first, endDate: today });
    const section = page.getByTestId('report-budget-month');
    await section.getByTestId('report-budget-split-effort').click();
    await expect(section).toContainText('Top by model and effort');
    await expect(section).toContainText('· high');
    await expect(section.getByTestId('effort-count-footnote')).toBeVisible();
    const pdf = await downloadPdfText(page);
    expect(pdf.text).toContain('Top by model and effort');
    expect(pdf.text).toContain('Per-level session counts');
    // Leave the switch off for the steps below.
    await section.getByTestId('report-budget-split-effort').click();
    await expect(page).not.toHaveURL(/split=effort/);
  });

  await test.step('3. lower the amount so 75, 90 and 100 % are crossed in turn: one notice each, the bell counts them, the banner shows them, × survives a reload, the tray opens Spend at sp=month&so=0', async () => {
    let budget = (await listBudgets(owner.api, scope)).budgets[0];
    await openRepo(page, owner, repoId, 'mtab=spend');
    for (const [i, [percent, threshold]] of ([[80, 75], [95, 90], [105, 100]] as const).entries()) {
      budget = await updateBudget(owner.api, scope, budget, amountForPercent(spend, percent));
      const notices = await waitForUnreadNotices(owner.api, i + 1);
      expect(notices[0].threshold, 'newest notice').toBe(threshold);
      expect(notices[0].link).toMatchObject({ repoId, period: 'month', offset: 0 });
      expect(notices[0].link.teamId ?? null).toBeNull();
      await page.reload();
      await expect(page.getByTestId('notification-badge')).toHaveText(String(i + 1), { timeout: 15_000 });
      await expect(page.getByTestId('budget-notice-banner')).toHaveCount(i + 1);
    }
    const banners = page.getByTestId('budget-notice-banner');
    await expect(banners.first()).toHaveAttribute('data-threshold', '100');
    await expect(banners.first()).toHaveClass(/bg-red-50/);
    await expect(banners.nth(1)).toHaveClass(/bg-amber-50/);
    await expect(page.getByTestId('budget-percent')).toHaveText(`${Math.round(((await getSpend(owner.api, scope)).forecast?.percentUsed ?? 0))} %`);

    // Mode A has no SMTP: every shown notice logs one `email skipped`.
    expect(await listBudgetEvents(owner.api, scope, { event: 'email_skipped' })).toHaveLength(3);
    expect(await listBudgetEvents(owner.api, scope, { event: 'threshold_crossed' })).toHaveLength(3);

    await banners.first().getByTestId('budget-notice-dismiss').click();
    await expect(banners).toHaveCount(2);
    await page.reload();
    await expect(page.getByTestId('budget-notice-banner')).toHaveCount(2, { timeout: 15_000 });
    await expect(page.getByTestId('budget-notice-banner').first()).toHaveAttribute('data-threshold', '90');
    await expect(page.getByTestId('notification-badge')).toHaveText('2');

    await openRepo(page, owner, repoId, 'mtab=settings&stab=budgets');
    await page.getByRole('button', { name: 'Notifications' }).click();
    const rows = page.getByTestId('budget-notice-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toHaveAttribute('data-read', 'true');
    await rows.filter({ hasText: '90 %' }).click();
    await expect(page).toHaveURL(new RegExp(`#/repos/${repoId}\\?.*mtab=spend`));
    await expect(page).toHaveURL(/sp=month/);
    await expect(page).toHaveURL(/so=0/);
    await expect(page.getByTestId('spend-tab')).toBeVisible();
    await expect(page.getByTestId('notification-badge')).toHaveText('1');
  });

  await test.step('4. Analytics › Budget burn: the last cumulative point equals the Spend total', async () => {
    const burn = await repoGet<BudgetBurnView>(owner, repoId, '/analytics/budget-burn', { tz: 'UTC' });
    expect(burn.spendMicros).toBe(spend);
    expect(burn.points.at(-1)?.cumulativeMicros).toBe(spend);
    // The Analytics controls send every user when nothing is narrowed: a filter that drops no
    // session is not "filtered".
    const allUsers = await repoGet<BudgetBurnView>(owner, repoId, '/analytics/budget-burn', {
      tz: 'UTC',
      users: owner.email,
    });
    expect(allUsers.filtered).toBe(false);
    const { first, today } = currentUtcMonthDays();
    await openAnalytics(page, owner, repoId, { from: first, to: today, view: 'budget-burn' });
    await expect(page.getByTestId('budget-burn-last')).toHaveText(usd2(spend), { timeout: 15_000 });
    await expect(page.getByTestId('budget-burn-chart')).toBeVisible();
    await expect(page.getByText('filtered — budget line is for the whole scope')).toHaveCount(0);
  });

  await test.step('5. Reports › Budget: the same spend, % and forecast as the Spend view; the PDF downloads', async () => {
    const s: SpendView = await getSpend(owner.api, scope);
    expect(s.spendMicros).toBe(spend);
    const { first, today } = currentUtcMonthDays();
    const report = await repoGet<BudgetReport>(owner, repoId, '/reports/budget', {
      startDate: `${first}T00:00:00.000Z`,
      endDate: `${today}T23:59:59.999Z`,
      tz: 'UTC',
    });
    expect(report.budgets).toHaveLength(1);
    const current = report.budgets[0].periods.find((p) => p.isCurrent);
    expect(current?.spendMicros).toBe(spend);
    expect(current?.percentUsed).toBeCloseTo(s.forecast?.percentUsed ?? -1, 6);
    expect(current?.forecast?.forecastMicros).toBe(s.forecast?.forecastMicros);

    await openReport(page, owner, repoId, 'budget', { startDate: first, endDate: today });
    const section = page.getByTestId('report-budget-month');
    await expect(section.getByTestId('report-budget-spend').first()).toHaveText(usd2(spend));
    await expect(section.getByTestId('report-budget-percent').first()).toHaveText(`${Math.round(s.forecast?.percentUsed ?? 0)} %`);
    const pdf = await downloadPdfText(page);
    expect(pdf.filename).toBe(`budget_${first}_${today}.pdf`);
    expect(pdf.text).toContain(usd2(spend));
  });

  await test.step('6. Help: the Budgets page opens from the help menu', async () => {
    await page.getByRole('button', { name: 'Help' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('navigation').getByRole('button', { name: 'Budgets', exact: true }).click();
    await expect(dialog.getByRole('heading', { level: 1, name: 'Budgets', exact: true })).toBeVisible();
    await expect(dialog).toContainText('Log Hub');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  await test.step('7. edit the amount, then delete the budget: the event log keeps every event, marked «(deleted)»', async () => {
    await openRepo(page, owner, repoId, 'mtab=settings&stab=budgets');
    await page.getByTestId('budget-edit-month').click();
    const form = page.getByTestId('budget-form');
    await expect(form).toContainText('applies to the whole period');
    await form.getByTestId('budget-amount').fill('500');
    await form.getByTestId('budget-save').click();
    await expect(page.getByTestId('budget-row-month')).toContainText('$500.00');

    await page.getByTestId('budget-delete-month').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByTestId('budgets-section')).toContainText('No budgets yet.');
    expect((await listBudgets(owner.api, scope)).budgets).toEqual([]);

    const events = await listBudgetEvents(owner.api, scope);
    const types = events.map((e) => e.eventType);
    expect(types[0]).toBe('deleted');
    for (const t of ['created', 'edited', 'threshold_crossed', 'email_skipped']) expect(types, t).toContain(t);
    expect(events.every((e) => e.budgetDeleted)).toBe(true);

    await page.getByTestId('budget-event-log-open').click();
    const log = page.getByTestId('budget-event-log');
    const rows = log.getByTestId('budget-event-row');
    await expect(rows).toHaveCount(events.length);
    await expect(rows.first()).toHaveAttribute('data-event-type', 'deleted');
    for (let i = 0; i < events.length; i += 1) await expect(rows.nth(i)).toContainText('(deleted)');
    await expect(log.locator('[data-event-type="threshold_crossed"]').first()).toContainText('system · threshold job');
  });

  await test.step('8. AC-18 (2026-12-22 team-repo-tag-subset). a team and a team repository budget count both sessions; with the rule that denies B’s tag they count A only, and the personal spend stays', async () => {
    const teamId = await createTeam(owner, `Budget-${runId}`);
    const linkId = await addTeamRepo(owner, teamId, repoUrl);
    const teamScopes = [{ teamId }, { teamId, repoId }];
    for (const s of teamScopes) await createBudget(owner.api, s, { period: 'month', amountUsd: 1000 });
    const expectTeamSpend = async (sessions: number, micros: number) => {
      for (const s of teamScopes) {
        const v = await getSpend(owner.api, s);
        expect([v.budget?.label, v.sessions, v.spendMicros], JSON.stringify(s)).toEqual(['Monthly $1,000.00', sessions, micros]);
        expect(v.forecast?.percentUsed, 'the budget is compared with the same spend').toBeCloseTo(micros / 1e7, 6);
      }
    };
    await expectTeamSpend(2, spend);
    await saveSessionRules(owner, teamId, linkId, 'allow', ['feature=budget-feature']);
    await expectTeamSpend(1, spend - 2 * OTEL_COST_USD * 1e6);
    expect((await getSpend(owner.api, scope)).spendMicros).toBe(spend);
  });

  await test.step('9. a budget whose check fails, next to a healthy one of the same scope: the healthy one still gives its notice', async () => {
    const badZone = 'Mars/Olympus';
    await expect(db.query('SELECT now() AT TIME ZONE $1', [badZone]), 'the check of the bad budget fails').rejects.toThrow(/time zone/);
    // The job goes by id, so the bad budget comes before the healthy one.
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO budgets (scope_kind, user_id, repo_url, period, amount_micros, time_zone)
       VALUES ('repo', $1, $2, 'week', 1000000, $3) RETURNING id`,
      [owner.id, repoUrl, badZone],
    );
    const badId = rows[0].id;
    try {
      // 85 %: an amount no budget of step 3 had, so its notice is told from theirs.
      const healthy = await createBudget(owner.api, scope, { period: 'month', amountUsd: amountForPercent(spend, 85) });
      expect(healthy.id).toBeGreaterThan(badId);
      await expect
        .poll(
          async () => (await listNotices(owner.api)).items.filter((n) => n.amountMicros === healthy.amountMicros && !n.read).map((n) => n.threshold),
          { message: 'the notice of the healthy budget', timeout: 20_000 },
        )
        .toEqual([75]);
      const crossed = await listBudgetEvents(owner.api, scope, { event: 'threshold_crossed' });
      expect(crossed.filter((e) => e.budgetId === healthy.id)).toHaveLength(1);
      expect(crossed.filter((e) => e.budgetId === badId), 'the bad budget gives none').toEqual([]);
    } finally {
      await db.query('DELETE FROM budgets WHERE id = $1', [badId]);
    }
  });
});
