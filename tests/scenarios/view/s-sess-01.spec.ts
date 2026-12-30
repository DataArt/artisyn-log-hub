// S-SESS-01. A plain session: Summary, Info and Statistics show the same numbers as the API
// (docs/qaa-overview/scenarios/03-session-view-reports-golden.md §S-SESS-01; no mode in the design
// → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// Data: GS-01 (one root, sonnet-4-6, three prompts, legacy usage without `cache_creation`), uploaded
// through POST /api/v2/logs (DD SC3). Every number is read from tests/golden/gs-01-simple/expected.json
// (DD D3); `usd4`/`pct1`/`hms` only print a literal the way the UI does.
//
// Code facts that differ from the design text:
//   - Info «Lines / autonomous hr» is rounded to a whole line: the design's 19 / (165 / 3600) = 414.5
//     shows as «415 lines/hr»; «Cost / autonomous hr» prints four decimals («$1.8000 /hr»).
//   - Info's total row is «Calculated total» (the design's «Calculated approx. total» is the per-turn
//     cost tooltip, checked in S-SESS-03).
//   - Statistics shows tokens by cache TTL and by service tier (K-rounded), not as four plain rows;
//     failures of a clean tool read «—».
//   - The API's `main` holds the artisyn lines too: its length is the artisyn + claude line count.
//
// Replaces:
//   - client/src/viewer/__tests__/unit/session-info-derive.test.ts (20)
//   - client/src/viewer/__tests__/unit/session-usage-derive.test.ts (38, part)
//   - client/src/viewer/__tests__/unit/session-summary-derive.test.ts (29, part)
//   - client/src/viewer/__tests__/unit/log-parser.test.ts (totalWorkTimeMs, maxContextTokens, model in
//     summary, per-turn token scoping, linesChanged, file access count, sessionSummary.fileStats: ≈ 40)
//   - server/src/logs/claude-extractor.spec.ts (tokens, work time, commits/PR, lines: ≈ 45)
//   - client/src/viewer/__tests__/components/session-summary-tab.test.tsx (16, part)
//   - client/src/viewer/__tests__/components/session-info-tab.test.tsx (22, part)
//   - client/src/viewer/__tests__/unit/tree-code-impact.test.ts (10, single root)
//   - tests/e2e/summary-tab.spec.ts (11, part)
import { test, expect } from '../fixtures';
import { loadExpected } from '../helpers/golden';
import {
  hms,
  infoTableValue,
  infoValue,
  int,
  logTurns,
  openSession,
  pct1,
  rootLineCounts,
  summaryTile,
  toolRow,
  turnMetric,
  uploadGoldenRepo,
  usageCounter,
  usd4,
  selectSessionTab,
  lensSelect,
} from '../helpers/session-view';

const FIRST_PROMPT = 'Add a /health endpoint to the app and document it';

interface SessionRow {
  sessionId: string;
  firstPrompt: string | null;
  gitBranch: string | null;
  totalCost: number | null;
}
interface LogsResponse {
  main: Array<Record<string, unknown>>;
  subagents: unknown[];
  subagentStats: Record<string, unknown>;
}

test('@S-SESS-01 plain session: Summary, Info and Statistics show the same numbers as the API @mode-a', async ({
  api,
  db,
  users,
  page,
}) => {
  test.setTimeout(120_000);
  const E = loadExpected('gs-01').roots[0];
  const owner = await users.user('user', { label: 'ss01-owner' });

  const repo = await test.step('1. upload GS-01 (artisyn + claude) and wait for it to land', async () => {
    return uploadGoldenRepo(api, db, owner, ['gs-01']);
  });
  const sid = repo.rootId('gs-01');
  const base = `/api/v1/repositories/${repo.repoId}`;

  await test.step(`2. GET /sessions: totalCost ${E.costUsd}, branch ${E.branch}, firstPrompt of the first prompt line`, async () => {
    const res = await owner.api.get(`${base}/sessions`);
    expect(res.status()).toBe(200);
    const rows = (await res.json()) as SessionRow[];
    expect(rows.map((r) => r.sessionId)).toEqual([sid]);
    expect(rows[0].totalCost).toBeCloseTo(E.costUsd!, 6);
    expect(rows[0].gitBranch).toBe(E.branch);
    expect(rows[0].firstPrompt).toBe(FIRST_PROMPT);
  });

  await test.step('3. open the session: Summary is the default tab; the list row shows the same cost', async () => {
    await openSession(page, owner, repo.repoId, sid);
    await expect(page.getByTestId('summary-executive-band')).toBeVisible();
    expect(page.url()).not.toContain('tab=');
    const item = page.getByTestId('session-item').filter({ hasText: FIRST_PROMPT });
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId('session-item-cost')).toContainText(usd4(E.costUsd!));
  });

  await test.step('4. Summary tiles: Cost, Turns, Code impact, Session shape, Change surface', async () => {
    await expect(summaryTile(page, 'Cost')).toContainText(usd4(E.costUsd!));
    await expect(summaryTile(page, 'Turns')).toContainText(`${E.prompts} prompts`);
    await expect(summaryTile(page, 'Code impact')).toContainText(`${E.lines.added + E.lines.removed} lines`);
    await expect(summaryTile(page, 'Code impact')).toContainText(
      `+${E.lines.added} / −${E.lines.removed} · ${E.changeSurface.changedFiles} files`,
    );
    await expect(summaryTile(page, 'Session shape')).toContainText(E.model);
    await expect(summaryTile(page, 'Session shape')).toContainText(`${hms(E.workTimeMs)} work time`);
    const cs = summaryTile(page, 'Change surface');
    await expect(cs).toContainText(`Concentration ${E.changeSurface.concentration} / 100`);
    await expect(cs).toContainText(E.changeSurface.band!);
  });

  await test.step('5. Info: prompts (isMeta not counted), work time, duration, lines, productivity, cache ratio, total', async () => {
    await selectSessionTab(page, 'info');
    await expect(page).toHaveURL(/tab=info/);
    await expect(infoValue(page, 'Prompts')).toHaveText(String(E.prompts));
    await expect(infoValue(page, 'Autonomous work time')).toHaveText(hms(E.workTimeMs));
    await expect(infoValue(page, 'Duration')).toHaveText(hms(E.durationMs));
    await expect(infoValue(page, 'Edit/write calls')).toContainText(String(E.lines.editWriteCalls));
    await expect(infoValue(page, 'Lines changed')).toContainText(String(E.lines.added + E.lines.removed));
    // (17 + 1) lines / (165 s / 3600) = 392.7 → printed as a whole line count.
    await expect(infoValue(page, 'Lines / autonomous hr')).toHaveText('393 lines/hr');
    // 0.0825 / (165 s / 3600) = 1.8.
    await expect(infoValue(page, 'Cost / autonomous hr')).toHaveText('$1.8000 /hr');
    // 0.0825 / 18 = 0.00458.
    await expect(infoValue(page, 'Cost / line')).toHaveText('$0.0046');
    await expect(infoValue(page, 'Cache read ratio')).toHaveText(pct1(E.cacheRatio.own!));
    await expect(infoTableValue(page, 'Calculated total')).toHaveText(usd4(E.costUsd!));
  });

  await test.step('6. Statistics: tokens by TTL and tier, tool table (calls, no failures)', async () => {
    await selectSessionTab(page, 'usage');
    const tab = page.getByTestId('session-usage-tab');
    await expect(tab).toBeVisible();
    const tools = Object.entries(E.tools);
    const totalCalls = tools.reduce((n, [, t]) => n + t.calls, 0);
    await expect(tab).toContainText(`${totalCalls} tool calls`);
    for (const [tool, t] of tools) {
      const row = toolRow(page, tool);
      await expect(row, tool).toHaveCount(1);
      await expect(row.locator('td').nth(1), `${tool} calls`).toHaveText(String(t.calls));
      await expect(row.locator('td').nth(3), `${tool} failures`).toHaveText(t.failures === 0 ? '—' : String(t.failures));
    }
    const k = (n: number) => (n === 0 ? '0' : `${(n / 1000).toFixed(1)}K`);
    const tok = E.tokens.own;
    await expect(tab.locator('tr', { hasText: '5-minute TTL' })).toContainText(k(tok.cacheWrite5m));
    await expect(tab.locator('tr', { hasText: '1-hour TTL' })).toContainText(k(tok.cacheWrite1h));
    const tier = tab.locator('tr', { hasText: 'standard' });
    await expect(tier.locator('td')).toHaveText([
      'standard',
      k(tok.input),
      k(tok.output),
      k(tok.cacheRead),
      k(tok.cacheWrite5m + tok.cacheWrite1h),
    ]);
    await expect(usageCounter(page, 'Lines added (diff-based)')).toHaveText(String(E.lines.added));
    await expect(usageCounter(page, 'Lines removed (diff-based)')).toHaveText(String(E.lines.removed));
    // The lines by source, and why shell commands may be missing from them.
    const usageTab = page.getByTestId('session-usage-tab');
    await expect(usageTab).toContainText(`${E.lines.added} via Edit/Write · 0 via shell`);
    await expect(usageTab).toContainText('No file change is recorded for the');
    await expect(usageTab).toContainText('bashEditDiffEnabled');
    await expect(usageCounter(page, 'Commits')).toHaveText(String(E.commits));
    await expect(usageCounter(page, 'Pull requests')).toHaveText(String(E.pullRequests));
  });

  await test.step('7. Logs: three turns with the per-prompt cost and cache_ratio of expected.json', async () => {
    await selectSessionTab(page, 'logs');
    const turns = logTurns(page);
    const perPrompt = E.perPrompt as Array<{ workTimeMs: number; costUsd: number; cacheRatio: number; tokens: { input: number } }>;
    await expect(turns).toHaveCount(perPrompt.length);
    for (const [i, p] of perPrompt.entries()) {
      const turn = turns.nth(i);
      await expect(turnMetric(turn, 'Cost'), `turn ${i + 1} cost`).toHaveText(usd4(p.costUsd));
      await expect(turnMetric(turn, 'cache_ratio'), `turn ${i + 1} cache_ratio`).toHaveText(pct1(p.cacheRatio));
      await expect(turnMetric(turn, 'In'), `turn ${i + 1} input`).toHaveText(int(p.tokens.input));
      await expect(turn, `turn ${i + 1} work time`).toContainText(hms(p.workTimeMs));
    }
    await expect(turns.first()).toContainText(FIRST_PROMPT);
  });

  await test.step('8. GET .../logs: no sub-agents; every uploaded line is there', async () => {
    const res = await owner.api.get(`${base}/sessions/${encodeURIComponent(sid)}/logs`);
    expect(res.status()).toBe(200);
    const logs = (await res.json()) as LogsResponse;
    expect(logs.subagents).toEqual([]);
    expect(logs.subagentStats).toEqual({});
    const lines = rootLineCounts('gs-01');
    expect(logs.main).toHaveLength(lines.artisyn + lines.claude);
    const meta = logs.main.filter((e) => e.type === 'user' && e.isMeta === true);
    expect(meta, 'the isMeta line is stored, just not counted as a prompt').toHaveLength(
      (E.nonQualifyingUserLines as { isMeta: number }).isMeta,
    );
  });

  await test.step('9. default Cost lens: Info is not in the row; it opens through "More ▾" without writing lens=', async () => {
    await openSession(page, owner, repo.repoId, sid);
    await expect(lensSelect(page)).toHaveValue('cost');
    // The first Cost tabs; how many of the later ones (Call Tree, Context Growth, Dashboard, OTEL) fit
    // depends on the pane width — the rest overflow into "More ▾".
    for (const t of ['summary', 'usage']) {
      await expect(page.getByTestId(`tab-session-${t}`), `${t} is promoted by the Cost lens`).toBeVisible();
    }
    await expect(page.getByTestId('tab-session-info')).toHaveCount(0);
    await page.getByTestId('session-tabs-more').click();
    await page.getByTestId('tab-session-info').click();
    await expect(page).toHaveURL(/tab=info/);
    await expect(page).not.toHaveURL(/lens=/);
    await expect(infoValue(page, 'Prompts')).toHaveText(String(E.prompts));
    // Info is out of the lens: it stays visible as the active tab after the divider.
    await expect(page.getByTestId('session-lens-extra').getByTestId('tab-session-info')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  await test.step('10. ?tab=logs&lens=cost: Logs is active after the divider, the Cost row stays', async () => {
    await openSession(page, owner, repo.repoId, sid, { tab: 'logs', lens: 'cost' });
    await expect(lensSelect(page)).toHaveValue('cost');
    const extra = page.getByTestId('session-lens-extra');
    await expect(extra.getByTestId('tab-session-logs')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('tab-session-usage')).toHaveAttribute('aria-selected', 'false');
    await expect(logTurns(page)).toHaveCount((E.perPrompt as unknown[]).length);
  });

  await test.step('11. Summary cards: no request when Summary opens; Statistics = the band Cost; OKF has no figure', async () => {
    const requests: string[] = [];
    const onRequest = (req: { url(): string }) => {
      if (/\/api\//.test(req.url())) requests.push(req.url());
    };
    page.on('request', onRequest);
    await selectSessionTab(page, 'summary');
    const cards = page.getByTestId('summary-next-cards');
    await expect(cards).toBeVisible();
    await expect(page.getByTestId('summary-card-usage-headline')).toHaveText(usd4(E.costUsd!));
    await expect(summaryTile(page, 'Cost')).toContainText(usd4(E.costUsd!));
    await expect(page.getByTestId('summary-card-change-surface-headline')).toHaveText(
      `${E.changeSurface.changedFiles} changed files`,
    );
    await expect(page.getByTestId('summary-card-change-surface')).not.toHaveAttribute('data-dimmed', 'true');
    await expect(page.getByTestId('summary-card-okf')).toBeVisible();
    await expect(page.getByTestId('summary-card-okf-headline')).toHaveCount(0);
    await expect(page.getByTestId('summary-card-okf')).not.toHaveAttribute('data-dimmed', 'true');
    page.off('request', onRequest);
    expect(requests, 'opening Summary sends no API request').toEqual([]);
  });

  await test.step('12. "Open →" on the Info card switches to Info', async () => {
    await page.getByTestId('summary-card-info-open').click();
    await expect(page).toHaveURL(/tab=info/);
    await expect(page.getByTestId('tab-session-info')).toHaveAttribute('aria-selected', 'true');
    await expect(infoValue(page, 'Prompts')).toHaveText(String(E.prompts));
  });

  await test.step('13. a session with no changed paths (GS-04): the Change surface card is dimmed', async () => {
    const noChange = await uploadGoldenRepo(api, db, owner, ['gs-04']);
    expect(loadExpected('gs-04').roots[0].changeSurface.changedFiles).toBe(0);
    await openSession(page, owner, noChange.repoId, noChange.rootId('gs-04'));
    const card = page.getByTestId('summary-card-change-surface');
    await expect(card).toHaveAttribute('data-dimmed', 'true');
    await expect(card).toContainText('No data in this session');
    await expect(page.getByTestId('summary-card-change-surface-headline')).toHaveCount(0);
  });

  // 2026-12-11 effort-level-per-call (FR-3 / FR-7 / FR-9): GS-10 in a repository of its own
  // (standalone fixture). Lead Opus 5.5 at high (above the medium default), medium, not reported
  // and the unknown `turbo`; Haiku sub-agent A at low (set by parent), workflow agent W at medium.
  await test.step('14. GS-10 Info: per-level table (lead / sub-agents) and model × effort table sum to the Calculated total; the above-default hint names the measured numbers and the fixes; Summary shows the per-model level mix; the header cost tooltip lists cost per level', async () => {
    const g10 = await uploadGoldenRepo(api, db, owner, ['gs-10']);
    const E10 = loadExpected('gs-10').roots[0];
    const eff = E10.effort as {
      levels: Record<string, { calls: number; output: number; costUsd: number }>;
      aboveDefault: { outputTokens: number; costUsd: number; outputShare: number };
    };
    const nodeLevels = (key: string) =>
      (E10.nodes.find((n) => n.key === key) as unknown as {
        effort: { levels: Record<string, { calls: number; output: number; costUsd: number }> };
      }).effort.levels;
    await openSession(page, owner, g10.repoId, g10.rootId('gs-10'), { tab: 'info' });

    // Summary-less checks first: the Info tables.
    const levels = page.getByTestId('info-effort-levels');
    await expect(levels).toBeVisible();
    const levelRow = (stream: string, effort: string) =>
      levels.locator(`[data-testid="info-effort-level-row"][data-stream="${stream}"][data-effort="${effort}"]`);
    // Lead rows = the root node's levels; sub-agent rows = A + W.
    for (const [effort, want] of Object.entries(nodeLevels('root'))) {
      const cells = levelRow('lead', effort).locator('td');
      await expect(cells.nth(2), `lead ${effort || 'not reported'} calls`).toHaveText(int(want.calls));
      await expect(cells.nth(3), `lead ${effort || 'not reported'} output`).toHaveText(int(want.output));
      await expect(cells.nth(4), `lead ${effort || 'not reported'} cost`).toHaveText(usd4(want.costUsd));
    }
    await expect(levelRow('subagents', 'low').locator('td').nth(4)).toHaveText(usd4(nodeLevels('a').low.costUsd));
    await expect(levelRow('subagents', 'medium').locator('td').nth(4)).toHaveText(usd4(nodeLevels('w').medium.costUsd));
    await expect(levels.locator('[data-testid="info-effort-level-row"][data-stream="other"]'), 'no utility calls in GS-10').toHaveCount(0);
    await expect(levelRow('lead', 'high'), 'high is above the Opus 5.5 default').toContainText('▲');
    // Total = the session total shown today (Tokens & Cost "Calculated total").
    const total = page.getByTestId('info-effort-total');
    await expect(total).toHaveAttribute('data-matches', 'true');
    await expect(page.getByTestId('info-effort-total-cost')).toHaveText(usd4(E10.costUsd!));
    await expect(infoTableValue(page, 'Calculated total')).toHaveText(usd4(E10.costUsd!));

    // "By level only" merges lead and sub-agents: medium = lead medium + W.
    await page.getByTestId('info-effort-view-toggle').getByRole('button', { name: 'By level only' }).click();
    for (const [effort, want] of Object.entries(eff.levels)) {
      const cells = levels.locator(`[data-testid="info-effort-level-row"][data-stream="all"][data-effort="${effort}"] td`);
      await expect(cells.nth(1), `${effort || 'not reported'} calls`).toHaveText(int(want.calls));
      await expect(cells.nth(3), `${effort || 'not reported'} cost`).toHaveText(usd4(want.costUsd));
    }

    // Model × effort: Opus split into its four levels, Haiku into low + medium.
    const models = page.getByTestId('info-effort-models');
    await expect(models.locator('[data-testid="info-effort-model-row"][data-model="claude-opus-5-5"]')).toContainText('default medium');
    await expect(models.locator('[data-testid="info-effort-model-level-row"][data-model="claude-opus-5-5"]')).toHaveCount(4);
    await expect(models.locator('[data-testid="info-effort-model-level-row"][data-model="claude-haiku-5-5"]')).toHaveCount(2);
    await expect(
      models.locator('[data-testid="info-effort-model-level-row"][data-model="claude-opus-5-5"][data-effort="high"] td').nth(3),
    ).toHaveText(usd4(eff.levels.high.costUsd));

    // FR-7 hint: measured numbers, the default and the three fixes.
    const hint = page.getByTestId('info-effort-hint');
    await expect(hint).toBeVisible();
    await expect(page.getByTestId('info-effort-hint-numbers')).toContainText(
      `${(eff.aboveDefault.outputShare * 100).toFixed(0)}% of this session's output tokens (${int(eff.aboveDefault.outputTokens)} of ${int(E10.tokens.tree.output)})`,
    );
    await expect(page.getByTestId('info-effort-hint-numbers')).toContainText(`${usd4(eff.aboveDefault.costUsd)} of ${usd4(E10.costUsd!)}`);
    for (const text of ['/effort medium', 'effortLevel', 'Agent(effort: "medium")']) await expect(hint).toContainText(text);

    // Header cost tooltip: one row per level.
    await page.getByTestId('session-header-cost').hover();
    await expect(page.getByTestId('cost-tooltip-effort-row')).toHaveCount(Object.keys(eff.levels).length);
    await expect(page.locator('[data-testid="cost-tooltip-effort-row"][data-effort="high"] td').last()).toHaveText(usd4(eff.levels.high.costUsd));

    // Summary "Cache & models": the Opus level mix (high dominant with the dot, others faded).
    await openSession(page, owner, g10.repoId, g10.rootId('gs-10'));
    const mix = page.locator('[data-testid="summary-model-effort"][data-model="claude-opus-5-5"]');
    await expect(mix.getByTestId('effort-icon').first()).toHaveAttribute('data-effort', 'high');
    await expect(mix).toContainText(`high ${nodeLevels('root').high.calls}`);

    // GS-01 (no effort fields): no hint, only a not-reported level, equal to the whole cost.
    await openSession(page, owner, repo.repoId, sid, { tab: 'info' });
    await expect(page.getByTestId('info-effort-total')).toHaveAttribute('data-matches', 'true');
    await expect(page.getByTestId('info-effort-total-cost')).toHaveText(usd4(E.costUsd!));
    await page.getByTestId('info-effort-view-toggle').getByRole('button', { name: 'By level only' }).click();
    await expect(page.getByTestId('info-effort-level-row')).toHaveCount(1);
    await expect(page.getByTestId('info-effort-level-row')).toHaveAttribute('data-effort', '');
    await expect(page.getByTestId('info-effort-hint')).toHaveCount(0);
  });
});
