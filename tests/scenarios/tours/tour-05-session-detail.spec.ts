// Tour 5 — session owner: every tab of the session detail and every Charts sub-tab (impl-plan DD G5;
// docs/qaa-overview/scenarios/06-ui-tab-walk.md §2.3 story 5, §1.3, §1.4; checks per screen §2.2).
//
// Tabs are reached by their `data-testid="tab-session-<id>"` triggers (DD G1)
// and both tab bars are compared with the registry (06 §2.4, layer B; the session bar under the
// "All" lens, group by group, since it shows one group's tabs at a time). Then the redirects: the
// legacy `tab=call-tree` lands on Charts and `tab=advisor` on a session without an advisor result
// lands on Summary. The raw-logs fallback (a restricted-team manager on a member's session) is
// S-SESS-12 step 4; the tour's copy was removed by the scenario audit 2026-12-08.
//
// Data: GS-02 (a root with sub-agents three levels deep, Edit/Write calls) with a submitted
// Turn-End Advisor run posted the way the hook does (`POST /api/v2/turn-end-cost-advisor`), GS-01
// as the session without an advisor result.
//
// Differences from 06, by code:
//   - there is no Token Flow sub-tab any more (see screen-registry.ts), so no admin-only row.
//
// Replaces:
//   - tests/e2e/summary-tab.spec.ts (three «no console errors» + default tab)
//   - tests/e2e/harness-usage-tab.spec.ts (reachable / deep link / fallback: 1 of 6)
//   - tests/e2e/session-log-view.spec.ts, tests/e2e/session-raw-logs.spec.ts («tab opens» cases)
//   - client/src/viewer/__tests__/components/session-*-tab.test.tsx («renders» smoke cases)
import { randomBytes } from 'crypto';
import { test, expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { selectSessionTab, uploadGoldenRepo } from '../helpers/session-view';
import { skipNewUserNudge } from '../helpers/teams';
import { TourWalker, expectTabsOnScreen, registryTabIds } from './tour-kit';

// A broken screen must fail fast, not eat the story's whole timeout.
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

test('@TOUR-05 session: detail tour @mode-a', async ({ stand, api, db, users, page }) => {
  test.setTimeout(180_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('user', { label: 'tour05-owner' });
  const advisorSummary = `Tour 05 advisor ${run}: trim the context before delegating`;

  const params = await test.step('setup: GS-02 + its advisor run, GS-01', async () => {
    const repo = await uploadGoldenRepo(api, db, owner, ['gs-02', 'gs-01']);
    const sessionId = repo.rootId('gs-02');
    const key = await createApiKey(owner.api);
    const now = Date.now();
    const advisor = await api.post('/api/v2/turn-end-cost-advisor', {
      headers: { 'X-API-Key': key.key },
      data: {
        sessionId,
        startedAt: new Date(now - 60_000).toISOString(),
        finishedAt: new Date(now - 30_000).toISOString(),
        outcome: 'submitted',
        summary: { general: advisorSummary, costFactors: ['Large context re-sent each turn'], harnessAdvice: ['Use a sub-agent for research'] },
        cost: { model: 'claude-haiku-4-5', costUsd: 0.0012, inputTokens: 900, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0 },
      },
    });
    expect(advisor.status(), await advisor.text()).toBe(200);

    return {
      repoId: repo.repoId,
      sessionId,
      plainSessionId: repo.rootId('gs-01'),
      advisorSummary,
    };
  });

  const walker = new TourWalker({ story: 'tour-05', mode: stand.mode, params });
  walker.attach(page);
  await skipNewUserNudge(page);
  await owner.signIn(page);
  // Session tabs sit in the lens row or its "More ▾": `selectSessionTab` reaches each of them.
  const clickTab = (id: string) => () => selectSessionTab(page, id);

  await walker.screen(page, 'session.summary', {
    check: () => expectTabsOnScreen(page, 'session', registryTabIds(walker, 'session')),
  });
  for (const id of ['info', 'logs', 'bash', 'advisor', 'usage', 'change-surface', 'harness-usage', 'okf', 'tools', 'secrets', 'raw-logs', 'sysctx', 'otel', 'session-map']) {
    await walker.screen(page, `session.${id}`, { go: clickTab(id) });
  }
  // The seven charts are plain session tabs (one level of tabs, no Charts sub-tab bar).
  for (const id of ['dashboard', 'context-growth', 'context-usage', 'agent-tree', 'timeline', 'tool-heatmap', 'call-tree']) {
    await walker.screen(page, `session.charts.${id}`, { go: clickTab(id) });
  }

  // An old `tab=charts` link opens the chart last shown; in a fresh browser that is the Dashboard.
  await page.evaluate(() => localStorage.removeItem('charts-sub-tab'));
  await walker.screen(page, 'session.charts.redirect');
  await walker.screen(page, 'session.advisor.absent-redirect', {
    check: async () => {
      await expect(page.getByTestId('tab-session-advisor')).toHaveCount(0);
      await expect(page).not.toHaveURL(/tab=advisor/);
    },
  });
  // The All views map from a session (DD-18): Ctrl+K, the filter, a jump onto the Call Tree
  // chart tab while another chart tab is open, and Esc back.
  const sessionUrl = `/#/repos/${params.repoId}?session=${encodeURIComponent(params.sessionId)}`;
  const callTreeNode = page.locator(
    `[data-testid="map-node-repo:${params.repoId}/session/group:cost-context/tab:call-tree"]:not([aria-disabled])`,
  );

  await test.step('map 1. the session is open on the Timeline chart tab', async () => {
    await page.goto(`${sessionUrl}&tab=timeline`);
    await expect(page.getByTestId('tab-session-timeline')).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('map 2. Ctrl+K opens the map with the filter focused', async () => {
    await page.keyboard.press('Control+k');
    await expect(page).toHaveURL(/#\/map/);
    await expect(page.getByTestId('map-filter')).toBeFocused();
    await expect(page.getByTestId('map-counter')).toContainText(' views');
  });

  await test.step('map 3. filter "cost" highlights the Call Tree tab (by its synonym)', async () => {
    await page.getByTestId('map-filter').fill('cost');
    await expect(page).toHaveURL(/q=cost/);
    await expect(callTreeNode).toBeVisible();
    await expect(callTreeNode).toContainText('≈ cost');
    await expect(callTreeNode).not.toHaveClass(/opacity-45/);
  });

  await test.step('map 4. ↓ walks the matches to Call Tree; Enter opens the Call Tree tab, not Timeline', async () => {
    await page.getByTestId('map-filter').press('ArrowDown');
    await expect(async () => {
      if ((await callTreeNode.getAttribute('aria-selected')) === 'true') return;
      await page.keyboard.press('ArrowDown');
      expect(await callTreeNode.getAttribute('aria-selected')).toBe('true');
    }).toPass({ timeout: 20_000, intervals: [50] });
    await expect(callTreeNode).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/tab=call-tree/);
    await expect(page).toHaveURL(new RegExp(`session=${params.sessionId}`));
    await expect(page.getByTestId('tab-session-call-tree')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('session-chart-call-tree')).toBeVisible();
  });

  await test.step('map 5. Esc on the empty filter returns to the session', async () => {
    await page.keyboard.press('Control+k');
    await expect(page).toHaveURL(/#\/map/);
    await expect(page.getByTestId('map-filter')).toBeFocused();
    await expect(page.getByTestId('map-filter')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/tab=call-tree/);
    await expect(page).not.toHaveURL(/#\/map/);
    await expect(page.getByTestId('tab-session-call-tree')).toHaveAttribute('aria-selected', 'true');
  });

  walker.finish();
});
