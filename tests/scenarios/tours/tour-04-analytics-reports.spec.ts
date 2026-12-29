// Tour 4 — repository owner: every Analytics view and every report on REPO-GOLD (impl-plan DD G5;
// docs/qaa-overview/scenarios/06-ui-tab-walk.md §2.3 story 4, §1.7, §1.8; checks per screen §2.2).
//
// The longest story (32 screens: 13 views, 17 reports, the repo Tools/MCP tab and the repo OKF tab), kept apart from
// tour 3 so a broken report does not mix with the settings walk. Analytics views are switched through the view selector popup, reports through the report
// tree, both as a person does; the range is the golden two weeks (A..A+13d) of the loaded copy.
// The horizontal layout is checked once, on the Cost view (06 §1.7).
//
// Numbers are NOT checked here — S-ANLT-01, S-COST-*, S-REPT-* pin them; the anchor is that each
// view draws data (bars, rows, a summary) and each report renders its document. Two views go further:
// Files & Tools picks a metric in the popup and follows it in the URL (`am`), Usage Ranking checks
// that the Activity bars follow the agent toggle.
//
// Data: all nine golden fixtures (REPO-GOLD, ten roots) for a plain-user owner.
//
// Replaces:
//   - tests/e2e/reports-tab.spec.ts, tests/e2e/executive-summary-report.spec.ts,
//     tests/e2e/usage-analytics.spec.ts, tests/e2e/cache-read-ratio.spec.ts,
//     tests/e2e/analytics-horizontal-view.spec.ts («view/report opens» cases, ≈ 8–12 in all)
//   - client/src/viewer/__tests__/components/reports-tree.test.tsx («renders» cases)
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { uploadRepoGold } from '../helpers/reports';
import { skipNewUserNudge } from '../helpers/teams';
import { rowById } from './screen-registry';
import { TourWalker } from './tour-kit';

test.use({ timezoneId: 'UTC' });

/** `Analytics: Cost` → `Cost` (the view's label in the selector). */
const viewLabel = (rowId: string) => rowById(rowId).title.replace(/^Analytics: /, '');
/** The selector button's text on a view: `Cost` or `Vision › Images examined`, then `Select…`. */
const selectorText = (label: string) => new RegExp(`^${label}(?: › .+)?Select…$`);
/** The views that offer a choice of metrics, with their default one. */
const DEFAULT_METRICS: Record<string, string | undefined> = {
  files: 'linesChanged',
  vision: 'imageCount',
  productivity: 'linesPerHour',
  'change-surface': 'concentration',
};
/** `Report: Cost by Branch` → `Cost by Branch` (the report's title in the tree and its <h1>). */
const reportTitle = (rowId: string) => rowById(rowId).title.replace(/^Report: /, '');

/** The query parameter `name` of the page's hash route; null when it is absent. */
const hashParam = (page: Page, name: string) => new URLSearchParams(new URL(page.url()).hash.split('?')[1] ?? '').get(name);

/** Files & Tools: pick a metric in the popup; the URL keeps it over a reload and drops an unknown one. */
async function checkMetricChoice(page: Page, filesHash: string): Promise<void> {
  const selector = page.getByTestId('analytics-view-selector');
  const popup = page.getByTestId('view-selector-popup');
  await expect(selector).toContainText('Files & Tools › Lines changed');
  expect(hashParam(page, 'am'), 'the default metric is not in the URL').toBeNull();

  await selector.click();
  await expect(popup.getByTestId('view-selector-item-view:cost')).toBeVisible();
  await page.getByTestId('view-selector-filter').fill('docs files accessed');
  await expect(popup.getByTestId('view-selector-item-view:cost'), 'the filter hides other views').toHaveCount(0);
  await popup.getByTestId('view-selector-item-metric:files/cat:docs:files').click();
  await expect(popup).toBeHidden();
  await expect(selector).toContainText('Files & Tools › docs files accessed');
  await expect.poll(() => hashParam(page, 'am')).toBe('cat:docs:files');

  const timelineLoaded = () => page.waitForResponse((r) => r.url().includes('/analytics/timeline') && r.ok());
  await Promise.all([timelineLoaded(), page.reload()]);
  await expect(page.locator('svg g[style*="cursor: pointer"]').first()).toBeVisible();
  await expect(selector).toContainText('Files & Tools › docs files accessed');
  expect(hashParam(page, 'am'), 'the metric survives a reload').toBe('cat:docs:files');

  // Opened as a fresh link: from the app's own page it would only be a hash change.
  await page.goto('about:blank');
  await page.goto(`${filesHash}&am=${encodeURIComponent('cat:no-such-category:files')}`);
  await expect(selector).toContainText('Files & Tools › Lines changed');
  await expect.poll(() => hashParam(page, 'am'), 'the unknown metric leaves the URL').toBeNull();
  expect(hashParam(page, 'av')).toBe('files');
}

/**
 * Usage Ranking: the Activity bars of `Read` per agent scope. Read calls per golden root (main + sub):
 * GS-01 3, GS-02 1 + 4, GS-03 2, GS-05 1 + 1, GS-07 2, each root in its own bucket.
 */
async function checkActivityToggle(page: Page): Promise<void> {
  const row = page.getByTestId('tool-analytics-view').getByRole('row').filter({ has: page.getByText('Read', { exact: true }) });
  for (const [scope, bars, peak] of [
    ['Main agent', 5, 3],
    ['Sub-agents', 2, 4],
    ['All', 5, 5],
  ] as const) {
    await page.getByRole('radio', { name: scope, exact: true }).click();
    await expect(row.getByRole('img', { name: `peak ${peak} calls` }), `${scope}: peak of Read`).toBeVisible();
    await expect(row.getByTestId('micro-bar-chart-bars').locator('rect'), `${scope}: bars of Read`).toHaveCount(bars);
  }
}

// A broken screen must fail fast, not eat the story's whole timeout.
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

test('@TOUR-04 owner: analytics & reports tour @mode-a', async ({ stand, api, db, users, page }) => {
  test.setTimeout(420_000);
  const owner = await users.user('user', { label: 'tour04-owner' });
  const gold = await test.step('setup: GS-01…GS-09 (REPO-GOLD) for a plain-user owner', async () => uploadRepoGold(api, db, owner));
  const from = gold.day('2026-01-05');
  const to = gold.day('2026-01-18');

  const walker = new TourWalker({
    story: 'tour-04',
    mode: stand.mode,
    params: { repoId: gold.repoId, from, to, startDate: from, endDate: to },
  });
  walker.attach(page);
  await skipNewUserNudge(page);
  await owner.signIn(page);

  const analyticsRows = walker.rows().filter((r) => r.id.startsWith('repo.analytics.'));
  for (const [i, row] of analyticsRows.entries()) {
    const label = viewLabel(row.id);
    await walker.screen(page, row.id, {
      go: async (hash) => {
        if (i === 0) {
          await page.goto(hash);
          return;
        }
        await page.getByTestId('analytics-view-selector').click();
        const popup = page.getByTestId('view-selector-popup');
        const view = row.id.slice('repo.analytics.'.length);
        const viewItem = popup.getByTestId(`view-selector-item-view:${view}`);
        await viewItem.click();
        const defaultMetric = DEFAULT_METRICS[view];
        if (defaultMetric !== undefined) {
          // A view with metrics only opens and closes: the screen stays until a metric is picked.
          const metricItem = popup.getByTestId(`view-selector-item-metric:${view}/${defaultMetric}`);
          await expect(metricItem).toBeVisible();
          await viewItem.click();
          await expect(metricItem).toHaveCount(0);
          await viewItem.click();
          await expect(metricItem).toBeVisible();
          expect(hashParam(page, 'av'), 'opening a branch does not change the view').not.toBe(view);
          await metricItem.click();
        }
        await expect(popup).toBeHidden();
      },
      check: async () => {
        const view = row.id.slice('repo.analytics.'.length);
        await expect(page).toHaveURL(new RegExp(`av=${view}(&|$)`));
        await expect(page.getByTestId('analytics-view-selector')).toHaveText(selectorText(label));
        if (view === 'cost') {
          await page.getByTestId('layout-toggle-horizontal').click();
          await expect(page.getByTestId('bar-row').first()).toBeVisible();
          await page.getByTestId('layout-toggle-vertical').click();
          await expect(page.locator('svg g[style*="cursor: pointer"]').first()).toBeVisible();
        }
        if (view === 'files') await checkMetricChoice(page, walker.hash(row.id));
        if (view === 'tools') await checkActivityToggle(page);
      },
    });
  }

  const reportRows = walker.rows().filter((r) => r.id.startsWith('repo.reports.'));
  const tree = page.getByRole('navigation', { name: 'Reports' });
  for (const [i, row] of reportRows.entries()) {
    const title = reportTitle(row.id);
    await walker.screen(page, row.id, {
      go: async (hash) => {
        if (i === 0) {
          await page.goto(hash);
          return;
        }
        // A category may share its report's title («Productivity»): the report button comes last.
        await tree.getByRole('button', { name: title, exact: true }).last().click();
      },
      check: async () => {
        await expect(page).toHaveURL(new RegExp(`report=${row.id.slice('repo.reports.'.length)}(&|$)`));
        // A report with no data keeps «Download as PDF» disabled; a dataOptional row may be empty.
        if (row.dataOptional) return;
        await expect(page.getByRole('button', { name: 'Download as PDF' })).toBeEnabled({ timeout: 20_000 });
        await expect(page.locator('table td').filter({ visible: true }).first()).toBeVisible();
      },
    });
  }

  // The repo Tools/MCP tab (2026-06-19-mcp-invocation-log-tab), by deep link with the golden range.
  await walker.screen(page, 'repo.tools', {
    check: async () => {
      await expect(page).toHaveURL(/mtab=tools(&|$)/);
      await expect(page.getByTestId('tools-top-bar')).toBeVisible();
      await expect(page.getByTestId('tools-panes').or(page.getByTestId('tools-empty'))).toBeVisible({ timeout: 20_000 });
    },
  });

  // The repo OKF tab (2026-10-27-okf-usage-tab), by deep link with the golden range.
  await walker.screen(page, 'repo.okf', {
    check: async () => {
      await expect(page).toHaveURL(/mtab=okf(&|$)/);
      await expect(page.getByTestId('okf-summary').or(page.getByTestId('okf-no-snapshot'))).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('okf-filter-strip')).toBeVisible();
    },
  });

  // The repo OTEL tab (2026-10-30-otel-tabs-traces): the golden sessions carry no OTEL records.
  // Which empty state shows depends on whether golden sessions fall into the default period:
  // none in scope → variant A; N = 0 of M > 0 in scope → the `reason` variant (DD-29).
  await walker.screen(page, 'repo.otel', {
    check: async () => {
      await expect(page).toHaveURL(/mtab=otel(&|$)/);
      await expect(page.getByTestId('otel-realtime-badge')).toBeVisible();
      await expect(
        page.getByTestId('otel-empty-A').or(page.getByTestId('otel-empty-reason')).or(page.getByTestId('otel-cost-chart')),
      ).toBeVisible({ timeout: 20_000 });
    },
  });

  walker.finish();
});
