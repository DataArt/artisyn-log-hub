// S-OTEL-01. The OTEL tabs: repository, session and team views of Claude Code's own per-call
// cost (task 2026-10-30-otel-tabs-traces, impl-plan «Test coverage plan»; a new feature with no
// scenario before it; the OTEL tabs do not depend on the auth mode → mode A).
//
// Data: synthetic lines only (tests/scenarios/fixtures/otel/otel-lines.ts), relative to now. Every
// session has the shape of `otelTurn`: one interaction trace (two main-thread calls around a Bash
// tool), a standalone `prompt_suggestion` trace, and five `api_request` calls — two main, the
// suggestion, a `generate_session_title` call without a request id and a call with a
// `query_source` the server does not know. The transcript (artisyn + claude logs, POST
// /api/v2/logs) records the two main request ids. OTEL arrives the way a hook sends it: the
// regular `claude-otel` chunk upload (projected by the server's 5 s drain) and the 2.29.0 realtime
// channel `POST /api/v2/otel-realtime`.
//
// Four tests:
//   1. chunks — repository and session tabs: AC-1–AC-5, AC-9, AC-12, AC-13 (upgrade half), AC-19,
//      AC-21–AC-23, the no-OTEL empty state and the visual checks (sparklines, sorted tooltip,
//      «realtime off» banner, the repository banner from `hook_version`);
//   2. live — realtime batches into an open session tab: AC-6, AC-8, AC-16–AC-18, AC-25, AC-26
//      («gap then fill» too), and the idle indicator with a mocked clock (FR-10b);
//   3. team — the team tab of a restricted team: AC-27, AC-28, the seven-people fold, the team
//      realtime notice and slow banner;
//   4. coverage — shapes A and B of 2026-12-10 otel-loss-waf-heal: the coverage facts route (FR-5),
//      the coverage cost hint in the Info tab (FR-6) and the stale realtime notice (FR-7).
//
// Task 2026-10-30-otel-shared-receiver adds to test 1 why a session has no OTEL — the reason
// panel of every DD-31 reason with its help link, the generic `no-status` panel and the partial
// banner (AC-C3, AC-G2), the hook's `otel-status` line riding in the artisyn log — and the
// coverage of the repository tab: the banner and its reason chips, the «Sessions with OTEL» tile,
// a chip filtering the Sessions list, the 0-of-M variant and no banner at full coverage (AC-C4).
// Test 3 adds the team coverage banner.
//
// Task 2026-11-24 otel-session-tags adds session tags from OTEL resource attributes: test 1's
// S1 / no-branch chunks carry `feature` / `team.name` (AC-2, AC-3: tags on the root, the list,
// discovery, `contexts`, `tag=`; AC-5 / AC-6: the header TAGS row, the list's TAGS filter mirrored
// in the URL and «By tag» grouping), the re-projection step proves the backfill (AC-4) and a
// session with 12 `build.sha` values the noise warning (AC-9a); test 2's realtime batch 1
// carries a tag (AC-2, realtime channel).
//
// Task 2026-11-24 traffic-optimization (FR-11 / FR-12) ends tests 1 and 3 with a step that adds
// 200 spans and 60 zero-cost calls to a session and reads the session / repository (test 1) and team (test 3) OTEL
// answers on the wire: gzip + Vary to a gzip client, identity without Accept-Encoding.
//
// Task 2026-12-22-team-repo-tag-subset adds the last step of test 3: the session rules of a team's
// repository follow tags as they arrive (AC-10, AC-11, AC-13 with Live, AC-14).
//
// Task 2026-12-29-profiling-findings-fix adds to test 2 what its changes to the projection must
// keep: idle roots (a late parent link of a sub-agent, more roots than one batch), a chunk with a
// record without `request_id` sent twice, and several chunks of one root in one tick.
//
// Code facts that differ from the design text:
//   - the team detail tabs are component state (no URL), so «a direct link shows No access» is
//     the team-repository link `#/teams/:t/repos/:r?mtab=otel`: for a plain member or an ADLC
//     trainer the view falls back to the Sessions tab (no OTEL trigger) and the facts route
//     answers 403; «No access» itself is rendered only for a 403 inside a shown tab;
//   - money in the OTEL tabs is `$0.0125` below one cent and two decimals above it
//     (`otel-format.ts`), so a total of 0.036 USD prints `$0.04`;
//   - Claude Code exports a span when it ends, so a running turn is «turn 1 in progress — root span
//     not received yet» (its `interaction` root arrives last), not an open root span.
import type { Page } from '@playwright/test';
import { createHash, randomBytes } from 'crypto';
import { test, expect, type ScenarioUser } from '../fixtures';
import {
  apiRequestLine,
  callLines,
  floor5m,
  micros,
  MODEL_A,
  MODEL_B,
  otelTurn,
  plus,
  spanLine,
  spanLines,
  transcriptBodies,
  UNKNOWN_QUERY_SOURCE,
  withResource,
  type OtelLine,
  type TranscriptSpec,
} from '../fixtures/otel/otel-lines';
import { OTEL_SESSION_POLL_MS } from '../../../client/src/viewer/pages/repository/otel/otel.constants';
import { createApiKey } from '../helpers/api-key';
import { insertRow } from '../helpers/db-seed';
import {
  advancePoll,
  lastDays,
  otelChunkIds,
  otelUsd,
  pageNow,
  repoFacts,
  repoFactsStatus,
  resetOtelProjection,
  sendRealtime,
  sessionOtel,
  sumMicros,
  teamFacts,
  teamFactsStatus,
  unprojectOtelChunks,
  uploadOtelChunk,
  uploadTranscript,
  waitForOtelProjected,
  watchPollRequests,
  type OtelSpanRow,
  type PollRequests,
  type RepoFacts,
} from '../helpers/otel';
import { measurementOutcomes, postLogs } from '../helpers/ingest';
import { ownRepoId } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { expectJsonGzipPair } from '../helpers/raw-http';
import { openSession, selectSessionTab } from '../helpers/session-view';
import { addTeamRepo, createTeam, inviteAndAccept, saveSessionRules, setMemberRoles, skipNewUserNudge } from '../helpers/teams';
import { shiftSessionTree } from '../helpers/time-shift';

const HOUR_MS = 60 * 60 * 1000;

/** Attribution values of S1's attributed call (2026-11-03 otel-cost-attribution, AC-3). */
const ATTR = { skill: 'scn-review', mcpServer: 'scn-mcp', effort: 'high', speed: 'fast' } as const;
/** The account S1 reports; the base URL is sent with userinfo, query and fragment (DD-6). */
const ACCOUNT = { plan: 'max', seatType: 'individual', provider: 'firstParty', customBaseUrl: 'https://proxy.arrakis.test:8443/anthropic' } as const;
/** S1's user resource attributes — its session tags (2026-11-24 otel-session-tags). */
const TAGS_S1 = { feature: 'checkout', 'team.name': 'payments' } as const;

/** A session's `tags` / `tagNoise` as the session detail (`…/sessions/:id/logs`) returns them. */
interface SessionTagDetail {
  tags: Array<{ key: string; value: string; source: 'otel' | 'config' }>;
  tagNoise: { noisyKeys: Array<{ key: string; values: number }>; atLimit: boolean };
}

async function sessionTagDetail(user: ScenarioUser, repoId: number, sessionId: string): Promise<SessionTagDetail> {
  const res = await user.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/logs`);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as SessionTagDetail;
  return { tags: body.tags, tagNoise: body.tagNoise };
}

/** `GET …/session-tags/values` (FR-8 discovery). */
async function tagValues(
  user: ScenarioUser,
  repoId: number,
): Promise<{ tags: Record<string, Array<{ value: string; sessionCount: number }>>; noisyKeys: string[] }> {
  const res = await user.api.get(`/api/v1/repositories/${repoId}/session-tags/values`);
  expect(res.status()).toBe(200);
  return res.json();
}

/** `OTEL_NOT_REPORTED_HINT` (client `otel-chart-data.ts`, DD-17). */
const NOT_REPORTED_HINT = 'Calls without this attribute: not sent by this Claude Code version or left at the default value; skill / MCP names also need OTEL_LOG_TOOL_DETAILS=1, and since Claude Code 2.1.348 third-party plugin and skill names are sent only when the user is signed in to Claude (OTEL_LOG_TOOL_DETAILS=0 hides them).';
/** `OTEL_PLAN_NOTE(plan)` (client `otel.constants.ts`, DD-18). */
const planNote = (plan: string) => `Claude Code reports plan ${plan}. On a subscription plan, OTEL cost_usd is a list-price equivalent, not billed money.`;

/** `GET …/sessions/:sessionId/logs/delta` (2026-11-01 session-map-tab), the fields the steps read. */
type SessionLogsDelta =
  | { reload: true; serverTime: string }
  | {
      reload: false;
      rootArtisynLines: Array<Record<string, unknown>>;
      rootClaudeLines: Array<Record<string, unknown>>;
      subagentAppends: unknown[];
      newSubagents: unknown[];
      workflows: unknown[] | null;
      liveness: { hasOtel: boolean; live: boolean; lastActivityAt: string | null };
      serverTime: string;
      cursor: string;
    };

/**
 * The hook-reported reasons of a session without OTEL, with the panel title, help label and help
 * anchor the UI shows for each (2026-10-30 otel-shared-receiver DD-31, verbatim from
 * `wireframes/otel-reason-messages.svg`; `no-status` is checked on its own).
 */
const REASON_PANELS = [
  { reason: 'managed-endpoint', title: 'OTEL is managed by your organization', helpLabel: 'Admin-managed OTEL', anchor: 'admin-managed-otel' },
  { reason: 'managed-disabled', title: 'Telemetry is disabled by your organization', helpLabel: 'Admin-managed OTEL', anchor: 'admin-managed-otel' },
  { reason: 'project-only', title: 'OTEL keys are only in project settings', helpLabel: 'Claude Code 2.1.282 change', anchor: 'claude-code-21282-change' },
  { reason: 'not-configured', title: 'OTEL is not configured', helpLabel: 'Enable OTEL', anchor: 'enable-otel-and-traces' },
  { reason: 'receiver-down', title: 'The local OTEL receiver was not reachable', helpLabel: 'Troubleshooting', anchor: 'troubleshooting-otel-tab-is-empty' },
  { reason: 'unknown', title: 'No OTEL data — cause not determined', helpLabel: 'Troubleshooting', anchor: 'troubleshooting-otel-tab-is-empty' },
] as const;

/** `telemetry_cost` (micro-USD, the Σ of the session's `logs_otel` chunks) of one session. */
async function telemetryCost(db: import('pg').Pool, sessionId: string): Promise<number | null> {
  const { rows } = await db.query<{ telemetry_cost: string | null }>(
    `SELECT st.telemetry_cost FROM session_stats st JOIN sessions s ON s.id = st.session_id WHERE s.session_id = $1`,
    [sessionId],
  );
  return rows[0]?.telemetry_cost == null ? null : Number(rows[0].telemetry_cost);
}

/** A span reduced to what must not depend on delivery order or on the session's id tag. */
function spanShape(spans: OtelSpanRow[], tag: string) {
  const strip = (v: string | null) => (v === null ? null : v.split(tag).join('*'));
  return spans
    .map((sp) => ({
      span: strip(sp.spanId),
      parent: strip(sp.parentSpanId),
      name: sp.name,
      request: strip(sp.requestId),
      cost: sp.costUsdMicros,
      rollup: sp.rollupCostUsdMicros,
      hidden: sp.hidden,
    }))
    .sort((a, b) => String(a.span).localeCompare(String(b.span)));
}

/** Counts the session-route requests a page sends (`…/sessions/<sid>/otel?…`). */
function countOtelPolls(page: Page, sessionId: string): PollRequests {
  const needle = `/sessions/${encodeURIComponent(sessionId)}/otel?`;
  return watchPollRequests(page, (u) => u.href.includes(needle));
}

/** Pretends the page went to the background / came back (`document.visibilityState`). */
async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => s === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/** Records every waterfall row key that is ever flagged `data-new="true"` (the 2 s highlight). */
async function watchNewRows(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __otelNew: string[] };
    w.__otelNew = [];
    const record = (el: Element) => {
      if (el.getAttribute('data-new') !== 'true') return;
      const key = el.getAttribute('data-key');
      if (key && !w.__otelNew.includes(key)) w.__otelNew.push(key);
    };
    new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof Element) record(m.target);
        m.addedNodes.forEach((n) => {
          if (n instanceof Element) {
            record(n);
            n.querySelectorAll('[data-new="true"]').forEach(record);
          }
        });
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-new'] });
  });
}

async function newRows(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __otelNew: string[] }).__otelNew.slice());
}

async function clearNewRows(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __otelNew: string[] }).__otelNew.length = 0;
  });
}

function row(page: Page, key: string) {
  return page.locator(`[data-testid="otel-waterfall-row"][data-key="${key}"]`);
}

async function openRepoOtel(page: Page, user: ScenarioUser, repoId: number, extra = '', teamId?: number): Promise<void> {
  await skipNewUserNudge(page.context());
  await user.signIn(page);
  const scope = teamId === undefined ? `/#/repos/${repoId}` : `/#/teams/${teamId}/repos/${repoId}`;
  await page.goto(`${scope}?mtab=otel${extra}`);
  // A hash change to the URL already shown keeps the SPA state; a reload fetches fresh facts.
  await page.reload();
  await expect(page.getByTestId('repo-otel-tab')).toBeVisible({ timeout: 20_000 });
}

// =============================================================================================
// 1. Chunks: repository and session tabs
// =============================================================================================

test('@S-OTEL-01 repository and session OTEL tabs from uploaded chunks @mode-a', async ({ api, db, users, page, stand }) => {
  test.setTimeout(300_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('user', { label: 'otel01-owner' });
  const key = await createApiKey(owner.api);
  const queue = { db, userId: owner.id };
  const repoUrl = `https://git.arrakis.test/scn/${run}/otel-main`;
  const base = floor5m(new Date(Date.now() - 3 * HOUR_MS));

  const s1 = `otel01-${run}-s1`;
  const tag1 = `a${run}`;
  const turn1 = otelTurn(tag1, base);
  // 2026-11-03 otel-cost-attribution: S1's first main call carries the per-call attribution
  // attributes (Claude Code 2.1.300+) and the account resource attributes; every other call of
  // the test reports none, so it lands in the «not reported» ('') series.
  turn1.calls.main1 = {
    ...turn1.calls.main1,
    attributes: { 'skill.name': ATTR.skill, 'mcp_server.name': ATTR.mcpServer, effort: ATTR.effort, speed: ATTR.speed, cache_creation_5m_tokens: 600, cache_creation_1h_tokens: 400 },
    resourceAttributes: {
      'anthropic.plan': ACCOUNT.plan,
      'anthropic.seat_type': ACCOUNT.seatType,
      'anthropic.provider': ACCOUNT.provider,
      'anthropic.custom_base_url': 'https://scn:secret@proxy.arrakis.test:8443/anthropic?token=scn#frag',
      // 2026-11-24 otel-session-tags: what `OTEL_RESOURCE_ATTRIBUTES=feature=checkout,team.name=payments`
      // adds; `team.name` is a user tag (not on the deny-list), `anthropic.*` / `service.*` are not.
      ...TAGS_S1,
    },
  };
  const nb = `otel01-${run}-nobranch`;
  const nbCall = {
    requestId: `nb${run}-req-1`,
    querySource: 'repl_main_thread',
    model: MODEL_B,
    at: plus(base, 12 * 60),
    costUsd: 0.01,
    input: 400,
    output: 40,
    resourceAttributes: { feature: 'billing' },
  };
  const s1Spec: TranscriptSpec = { sessionId: s1, prompt: `otel main session ${run}`, repoUrls: [repoUrl], branch: 'feature/otel', at: plus(base, 20), requestIds: turn1.transcriptRequestIds };
  const totalMain = turn1.totalMicros + micros(nbCall.costUsd);

  const repoId = await test.step('setup: S1 (artisyn, its OTEL chunk, then the claude log), a no-branch session, all in one repository', async () => {
    await uploadTranscript(api, key.key, s1Spec, queue, 'artisyn');
    await uploadOtelChunk(api, key.key, s1, [...callLines(s1, turn1), ...spanLines(s1, turn1)], queue);
    await waitForOtelProjected(db, s1);
    await uploadTranscript(api, key.key, s1Spec, queue, 'claude');
    await waitForOtelProjected(db, s1);
    await uploadTranscript(api, key.key, { sessionId: nb, prompt: `no branch ${run}`, repoUrls: [repoUrl], branch: null, at: plus(base, 11 * 60), requestIds: [nbCall.requestId] }, queue);
    await uploadOtelChunk(api, key.key, nb, [apiRequestLine(nb, nbCall)], queue);
    await waitForOtelProjected(db, nb);
    return ownRepoId(owner.api, repoUrl);
  });

  await test.step('AC-2, AC-3 (2026-11-24 otel-session-tags). the chunk’s user resource attributes become the root’s tags (`team.name` kept, `anthropic.*` / `service.*` dropped); list rows, discovery and the legacy contexts route agree', async () => {
    const s1Tags = await sessionTagDetail(owner, repoId, s1);
    expect(s1Tags.tags).toEqual([
      { key: 'feature', value: 'checkout', source: 'otel' },
      { key: 'team.name', value: 'payments', source: 'otel' },
    ]);
    expect(s1Tags.tagNoise).toEqual({ noisyKeys: [], atLimit: false });
    expect((await sessionTagDetail(owner, repoId, nb)).tags).toEqual([{ key: 'feature', value: 'billing', source: 'otel' }]);
    const list = (await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions`)).json()) as Array<{
      sessionId: string;
      tags: SessionTagDetail['tags'];
    }>;
    expect(list.find((r) => r.sessionId === s1)?.tags).toEqual(s1Tags.tags);
    expect(await tagValues(owner, repoId)).toEqual({
      tags: {
        feature: [
          { value: 'billing', sessionCount: 1 },
          { value: 'checkout', sessionCount: 1 },
        ],
        'team.name': [{ value: 'payments', sessionCount: 1 }],
      },
      noisyKeys: [],
    });
    expect(await (await owner.api.get(`/api/v1/repositories/${repoId}/contexts`)).json()).toEqual([
      { key: 'feature', value: 'billing' },
      { key: 'feature', value: 'checkout' },
      { key: 'team.name', value: 'payments' },
    ]);
    // tag= on the list: a value, and a key with any value.
    const ids = async (query: string) =>
      ((await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions?${query}`)).json()) as Array<{ sessionId: string }>)
        .map((r) => r.sessionId)
        .sort();
    expect(await ids('tag=feature:checkout')).toEqual([s1]);
    expect(await ids('tag=team.name')).toEqual([s1]);
    expect(await ids('tag=feature')).toEqual([nb, s1].sort());
    expect((await owner.api.get(`/api/v1/repositories/${repoId}/sessions?tag=:x`)).status()).toBe(400);
  });

  await test.step('AC-5, AC-6 (2026-11-24 otel-session-tags, UI). the session header’s TAGS row; the list filter’s TAGS section narrows the list and lands in the URL as tag=; «By tag: feature» groups by value', async () => {
    await openSession(page, owner, repoId, s1);
    const tagsRow = page.getByTestId('session-tags-row');
    await expect(tagsRow).toBeVisible({ timeout: 20_000 });
    await expect(tagsRow.getByTestId('session-tag-chip')).toHaveText(['feature=checkout', 'team.name=payments']);
    await expect(tagsRow.getByTestId('session-tag-noisy-warning')).toHaveCount(0);

    const viewMode = page.getByTestId('session-list-view-mode');
    const originalMode = await viewMode.inputValue();
    await viewMode.selectOption('plain');
    await expect(page.getByTestId('session-item')).toHaveCount(2);
    await page.getByTestId('session-list-filter').click();
    const filter = page.getByTestId('session-tag-filter');
    await expect(filter).toBeVisible();
    await filter.getByTestId('session-tag-filter-value').filter({ hasText: 'billing (1)' }).click();
    await expect(page).toHaveURL(/[?&]tag=feature(%3A|:)billing/);
    await page.keyboard.press('Escape');
    const items = page.getByTestId('session-item');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText(`no branch ${run}`);

    // Clear the filter, then group by the tag key.
    await page.getByTestId('session-list-filter').click();
    await filter.getByTestId('session-tag-filter-value').filter({ hasText: 'billing (1)' }).click();
    await page.keyboard.press('Escape');
    await expect(page).not.toHaveURL(/[?&]tag=/);
    await viewMode.selectOption('tag:feature');
    const groups = page.getByTestId('session-tag-group');
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toContainText('billing');
    await expect(groups.nth(1)).toContainText('checkout');
    await viewMode.selectOption(originalMode);
  });

  await test.step('AC-9a (2026-11-24 otel-session-tags, FR-10). a volatile value as a label (12 build.sha values in one session, its own repository) is kept, not capped: tagNoise names the key with its value count, discovery lists it in noisyKeys, the header shows the warning with the fix', async () => {
    const noisyRepoUrl = `https://git.arrakis.test/scn/${run}/otel-noisy`;
    const noisy = `otel01-${run}-noisy`;
    const shas = Array.from({ length: 12 }, (_, i) => `sha${String(i).padStart(2, '0')}${run}`);
    const calls = shas.map((sha, i) =>
      apiRequestLine(noisy, {
        requestId: `ns${run}-req-${i}`,
        querySource: 'repl_main_thread',
        model: MODEL_A,
        at: plus(base, 30 + i),
        costUsd: 0.001,
        input: 10,
        output: 1,
        resourceAttributes: { 'build.sha': sha, feature: 'noise' },
      }),
    );
    await uploadTranscript(api, key.key, { sessionId: noisy, prompt: `noisy ${run}`, repoUrls: [noisyRepoUrl], branch: 'main', at: plus(base, 20), requestIds: [] }, queue);
    await uploadOtelChunk(api, key.key, noisy, calls, queue);
    await waitForOtelProjected(db, noisy);
    const noisyRepoId = await ownRepoId(owner.api, noisyRepoUrl);
    const detail = await sessionTagDetail(owner, noisyRepoId, noisy);
    expect(detail.tags.filter((t) => t.key === 'build.sha').map((t) => t.value)).toEqual(shas);
    expect(detail.tagNoise).toEqual({ noisyKeys: [{ key: 'build.sha', values: 12 }], atLimit: false });
    const discovery = await tagValues(owner, noisyRepoId);
    expect(discovery.noisyKeys).toEqual(['build.sha']);
    expect(discovery.tags['build.sha']).toHaveLength(12);
    await openSession(page, owner, noisyRepoId, noisy);
    const warning = page.getByTestId('session-tag-noisy-warning');
    await expect(warning).toHaveCount(1, { timeout: 20_000 });
    await expect(warning).toContainText('Tag key "build.sha" has 12 values in this session');
    await expect(warning).toContainText('remove it from OTEL_RESOURCE_ATTRIBUTES');
    await expect(page.getByTestId('session-tags-row').getByTestId('session-tag-chip')).toHaveCount(13);
  });

  await test.step('2026-12-17 cc-2-1-349-compat FR-1. a broken try (Claude Code 2.1.349+: request_status failed, its own request id, never in the transcript) counts in its own thread: main, not hidden; the session total holds both tries', async () => {
    const retryRepoUrl = `https://git.arrakis.test/scn/${run}/otel-retry`;
    const retry = `otel01-${run}-retry`;
    const okReq = `rt${run}-req-ok`;
    const broken = apiRequestLine(retry, {
      requestId: `rt${run}-req-broken`,
      querySource: 'repl_main_thread',
      model: MODEL_A,
      at: plus(base, 60),
      costUsd: 0.038,
      input: 2,
      output: 8,
      attributes: { request_status: 'failed' },
    });
    const ok = apiRequestLine(retry, { requestId: okReq, querySource: 'repl_main_thread', model: MODEL_A, at: plus(base, 61), costUsd: 0.016, input: 2, output: 601 });
    await uploadTranscript(api, key.key, { sessionId: retry, prompt: `retry ${run}`, repoUrls: [retryRepoUrl], branch: 'main', at: plus(base, 59), requestIds: [okReq] }, queue);
    await uploadOtelChunk(api, key.key, retry, [broken, ok], queue);
    await waitForOtelProjected(db, retry);
    const { rows } = await db.query<{ call_key: string; request_status: string | null; structure: string }>(
      `SELECT c.call_key, c.request_status, c.structure FROM otel_calls c JOIN sessions s ON s.id = c.session_id
        WHERE s.session_id = $1 ORDER BY c.call_key`,
      [retry],
    );
    expect(rows).toEqual([
      { call_key: `rt${run}-req-broken`, request_status: 'failed', structure: 'main' },
      { call_key: okReq, request_status: null, structure: 'main' },
    ]);
    const retryRepoId = await ownRepoId(owner.api, retryRepoUrl);
    const f = await repoFacts(owner, retryRepoId);
    expect(Number(f.kpis.totalCostUsdMicros)).toBe(micros(0.038) + micros(0.016));
    expect(Number(f.kpis.hiddenCostUsdMicros), 'the broken try is not hidden').toBe(0);
    expect(f.kpis.hiddenCalls).toBe(0);
  });

  await test.step('AC-1 (API). the facts route: OTEL present, total = Σ cost_usd of every call, buckets keyed by structure', async () => {
    const f = await repoFacts(owner, repoId);
    expect(f.hasOtel).toBe(true);
    expect(f.hasOtelInPeriod).toBe(true);
    expect(Number(f.kpis.totalCostUsdMicros)).toBe(totalMain);
    expect(f.kpis.apiCalls).toBe(6);
    expect(new Set(f.buckets.map((b) => b.key))).toEqual(new Set(['main', 'hidden']));
    expect(sumMicros(f.buckets)).toBe(totalMain);
    const onlyB = await repoFacts(owner, repoId, { model: [MODEL_B] });
    expect(Number(onlyB.kpis.totalCostUsdMicros), 'model filter').toBe(micros(nbCall.costUsd));
    const hiddenOnly = await repoFacts(owner, repoId, { calls: 'hidden' });
    expect(Number(hiddenOnly.kpis.totalCostUsdMicros), 'calls=hidden').toBe(turn1.hiddenMicros);
  });

  await test.step('AC-2. at 5-minute interval S1’s call made at base+3:00 sits in the base bucket although its chunk was uploaded ~3 h later', async () => {
    const f = await repoFacts(owner, repoId, { from: new Date(base.getTime() - HOUR_MS).toISOString(), to: new Date(Date.now() + 60_000).toISOString(), interval: '5m' });
    expect(f.interval).toBe('5m');
    const main = f.buckets.filter((b) => b.key === 'main');
    const atBase = main.find((b) => b.start === base.toISOString());
    expect(atBase, JSON.stringify(main)).toBeTruthy();
    expect(atBase!.calls).toBe(2);
    expect(Number(atBase!.costUsdMicros)).toBe(turn1.interactionMicros);
    expect(main.find((b) => b.start === plus(base, 10 * 60).toISOString())?.calls, 'the no-branch call at base+12:00').toBe(1);
  });

  await test.step('AC-3, AC-9. structure: prompt_suggestion is a hidden source with its share; the unknown query_source is listed raw with known=false; hidden total = Σ otel_api_calls.cost_usd_micros of the calls no transcript records', async () => {
    const f = await repoFacts(owner, repoId);
    const qs = new Map(f.querySources.map((q) => [q.querySource, q]));
    expect(qs.get('prompt_suggestion')).toMatchObject({ hidden: true, known: true, calls: 1, costUsdMicros: String(micros(0.004)) });
    expect(qs.get(UNKNOWN_QUERY_SOURCE)).toMatchObject({ known: false, calls: 1 });
    expect(qs.get('repl_main_thread')).toMatchObject({ hidden: false, calls: 3 });
    const { rows } = await db.query<{ utility: string }>(
      `SELECT coalesce(sum(c.cost_usd_micros), 0) AS utility
         FROM otel_api_calls c JOIN sessions s ON s.id = c.session_id
        WHERE s.session_id = ANY($1)
          AND NOT EXISTS (SELECT 1 FROM session_request_ids r WHERE r.session_id = c.session_id AND r.request_id = c.request_id)`,
      [[s1, nb]],
    );
    expect(Number(f.kpis.hiddenCostUsdMicros)).toBe(Number(rows[0].utility));
    expect(Number(f.kpis.hiddenCostUsdMicros)).toBe(turn1.hiddenMicros);
    expect(f.kpis.hiddenCalls).toBe(3);
  });

  await test.step('AC-1 (UI), AC-3, AC-9. the tab: chart on top with the cost source, hidden bars with prompt_suggestion, the «new» chip of the unknown source', async () => {
    await openRepoOtel(page, owner, repoId);
    await expect(page.getByText('Claude Code per-call estimate (cost_usd)')).toBeVisible();
    await expect(page.getByTestId('otel-realtime-badge')).toHaveText('Realtime data');
    await expect(page.getByTestId('otel-cost-chart')).toBeVisible();
    const legend = page.getByTestId('otel-chart-legend');
    await expect(legend).toContainText('Main thread');
    await expect(legend).toContainText('Hidden calls');
    await expect(page.getByTestId('otel-kpi-total')).toContainText(otelUsd(totalMain));
    await expect(page.getByTestId('otel-hidden-bars')).toContainText('prompt_suggestion');
    const unknownRow = page.getByTestId('otel-qs-row').filter({ hasText: UNKNOWN_QUERY_SOURCE });
    await expect(unknownRow.getByTestId('otel-qs-new')).toBeVisible();
    await expect(page.getByTestId('otel-qs-row').filter({ hasText: 'prompt_suggestion' }).getByTestId('otel-qs-new')).toHaveCount(0);
  });

  await test.step('AC-5 (2026-11-03 otel-cost-attribution). plan mix: the facts route splits the Total by the session’s reported plan (cost descending, not reported last); the Total tile prints «Mix of plans: …» and the list-price explanation', async () => {
    const f = await repoFacts(owner, repoId);
    expect(f.planMix).toEqual([
      { plan: ACCOUNT.plan, sessions: 1, costUsdMicros: String(turn1.totalMicros) },
      { plan: null, sessions: 1, costUsdMicros: String(micros(nbCall.costUsd)) },
    ]);
    const mix = page.getByTestId('otel-kpi-total').getByTestId('otel-plan-mix');
    await expect(mix).toContainText(
      `Mix of plans: ${ACCOUNT.plan} · 1 session · ${otelUsd(turn1.totalMicros)} — not reported · 1 · ${otelUsd(micros(nbCall.costUsd))}`,
    );
    await expect(mix).toContainText('On subscription plans cost_usd is list-price equivalent, not billed.');
  });

  await test.step('AC-C4 (full coverage). both sessions carry OTEL: coverage 2 of 2, the «Sessions with OTEL» tile says 2 / 2 · 100 %, and no coverage banner', async () => {
    const f = await repoFacts(owner, repoId);
    expect(f.coverage).toEqual({ otelSessions: 2, totalSessions: 2, otelUsers: 1, reasons: [] });
    const tile = page.getByTestId('otel-kpi-coverage');
    await expect(tile).toContainText('2 / 2');
    await expect(tile).toContainText('100 % coverage · 1 user');
    await expect(page.getByTestId('otel-coverage-banner')).toHaveCount(0);
  });

  await test.step('AC-1 (UI). every control redraws: stack-by, interval, view, cumulative, calls, model and period each change the request or the chart', async () => {
    const facts: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes(`/repositories/${repoId}/otel/facts?`)) facts.push(r.url());
    });
    const lastQuery = async (param: string, value: string) => {
      await expect.poll(() => facts.map((u) => new URL(u).searchParams.get(param)).includes(value), { message: `${param}=${value}` }).toBe(true);
    };
    const controls = page.getByTestId('otel-chart-controls');
    await controls.getByRole('button', { name: 'Model', exact: true }).click();
    await lastQuery('stackBy', 'model');
    await expect(page.getByTestId('otel-chart-legend')).toContainText(MODEL_A);
    await expect(page.getByTestId('otel-chart-legend')).toContainText(MODEL_B);
    await controls.getByRole('button', { name: '5 min', exact: true }).click();
    await lastQuery('interval', '5m');
    await controls.getByRole('button', { name: '100 %', exact: true }).click();
    await expect(controls.getByRole('button', { name: '100 %', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await controls.getByRole('button', { name: 'On', exact: true }).click();
    await expect(page.getByTestId('otel-chart-legend')).toContainText('Cumulative (right axis)');
    await page.getByTestId('otel-calls-filter').getByRole('button', { name: 'Hidden only', exact: true }).click();
    await lastQuery('calls', 'hidden');
    await expect(page.getByTestId('otel-kpi-total')).toContainText(otelUsd(turn1.hiddenMicros));
    const allCalls = page.getByTestId('otel-calls-filter').getByRole('button', { name: 'All', exact: true });
    await allCalls.click();
    // Wait for the re-render: the next control's handler must see the new URL state.
    await expect(allCalls).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('otel-kpi-total')).toContainText(otelUsd(totalMain));
    await page.getByTestId('otel-model-filter').selectOption(MODEL_B);
    await lastQuery('model', MODEL_B);
    // The tile's value itself: the plan-mix line under it already prints the no-branch session's cost.
    await expect(page.getByTestId('otel-kpi-total').locator('.font-mono.text-lg')).toHaveText(otelUsd(micros(nbCall.costUsd)));
    await page.getByTestId('otel-model-filter').selectOption('');
    await expect(page.getByTestId('otel-kpi-total')).toContainText(otelUsd(totalMain));
    await page.getByTestId('otel-filter-strip').getByRole('button', { name: '24 h', exact: true }).click();
    await expect.poll(() => {
      const u = facts.length > 0 ? new URL(facts[facts.length - 1]) : null;
      return u ? Date.parse(u.searchParams.get('to')!) - Date.parse(u.searchParams.get('from')!) : 0;
    }).toBe(24 * HOUR_MS);

    // 2026-11-03 otel-cost-attribution, AC-3: Skill, MCP server, Effort and Fast mode stack the
    // same total by the call's attribute; every call without it is the grey «not reported» series
    // (key ''), whose legend item carries the ⓘ hint.
    const attribution = [
      { button: 'Skill', stackBy: 'skill', value: ATTR.skill },
      { button: 'MCP server', stackBy: 'mcpServer', value: ATTR.mcpServer },
      { button: 'Effort', stackBy: 'effort', value: ATTR.effort },
      { button: 'Fast mode', stackBy: 'speed', value: ATTR.speed },
    ] as const;
    for (const a of attribution) {
      const f = await repoFacts(owner, repoId, { stackBy: a.stackBy });
      expect(new Set(f.buckets.map((b) => b.key)), a.stackBy).toEqual(new Set([a.value, '']));
      expect(sumMicros(f.buckets), `${a.stackBy}: Σ buckets = the total`).toBe(totalMain);
      expect(sumMicros(f.buckets.filter((b) => b.key === a.value)), a.stackBy).toBe(micros(turn1.calls.main1.costUsd));
      await controls.getByRole('button', { name: a.button, exact: true }).click();
      await lastQuery('stackBy', a.stackBy);
      const legend = page.getByTestId('otel-chart-legend');
      await expect(legend).toContainText(a.value);
      await expect(legend).toContainText('not reported');
      await expect(legend.getByTestId('otel-legend-not-reported-hint')).toHaveCount(1);
    }
    await page.getByTestId('otel-legend-not-reported-hint').hover();
    await expect(page.getByRole('tooltip').first()).toContainText(NOT_REPORTED_HINT);
    await controls.getByRole('button', { name: 'Model', exact: true }).click();
    await expect(page.getByTestId('otel-legend-not-reported-hint'), 'no hint for the existing groupings').toHaveCount(0);
  });

  await test.step('2026-12-11 effort-level-per-call (API). stackBy=model_effort keys the buckets «<model> · <level | not reported>» and sums to the total on the repository and session routes; split=effort gives each cost-flow row its level, the levels of a flow sum to the unsplit flow, and the unsplit flows carry no level; session OTEL calls carry their level', async () => {
    const keyOf = (model: string, effort: string | null) => `${model} · ${effort ?? 'not reported'}`;
    const stacked = await repoFacts(owner, repoId, { stackBy: 'model_effort' });
    expect(new Set(stacked.buckets.map((b) => b.key))).toEqual(
      new Set([keyOf(MODEL_A, ATTR.effort), keyOf(MODEL_A, null), keyOf(MODEL_B, null)]),
    );
    expect(sumMicros(stacked.buckets), 'model_effort: Σ buckets = the total').toBe(totalMain);
    expect(sumMicros(stacked.buckets.filter((b) => b.key === keyOf(MODEL_A, ATTR.effort)))).toBe(micros(turn1.calls.main1.costUsd));

    const session = await sessionOtel(owner, repoId, s1, { stackBy: 'model_effort' });
    expect(new Set(session.buckets.map((b) => b.key))).toEqual(new Set([keyOf(MODEL_A, ATTR.effort), keyOf(MODEL_A, null)]));
    expect(sumMicros(session.buckets)).toBe(turn1.totalMicros);
    const byReq = new Map(session.calls.map((c) => [c.requestId, c]));
    expect(byReq.get(turn1.calls.main1.requestId)?.effort, 'the call with the attribute').toBe(ATTR.effort);
    expect(byReq.get(turn1.calls.main2.requestId)?.effort, 'a call without it').toBeNull();

    const unsplit = await repoFacts(owner, repoId);
    expect(unsplit.flows.every((f) => !('effort' in f)), 'no level without split=effort').toBe(true);
    const split = await repoFacts(owner, repoId, { split: 'effort' });
    expect(split.flows.every((f) => 'effort' in f), 'every split flow carries its level').toBe(true);
    expect(sumMicros(split.flows)).toBe(sumMicros(unsplit.flows));
    expect(sumMicros(split.flows.filter((f) => f.effort === ATTR.effort))).toBe(micros(turn1.calls.main1.costUsd));
    const flowKey = (f: { model: string | null; userEmail: string | null; branch: string | null }) => `${f.model}|${f.userEmail}|${f.branch}`;
    for (const f of unsplit.flows.filter((x) => !x.other)) {
      expect(sumMicros(split.flows.filter((s) => !s.other && flowKey(s) === flowKey(f))), `levels of ${flowKey(f)}`).toBe(Number(f.costUsdMicros));
    }
    expect(await repoFactsStatus(owner, repoId, { split: 'model' }), 'only effort is a split').toBe(400);
  });

  await test.step('2026-12-11 effort-level-per-call (UI). the «Model × effort» stack sends stackBy=model_effort and lists «<model> · <level>» in the legend; the cost flow’s «Split by effort» switch lands in the URL as split=effort, re-requests the facts with it and names the model column «Model · effort» with one node per (model, level)', async () => {
    const keyOf = (model: string, effort: string | null) => `${model} · ${effort ?? 'not reported'}`;
    const facts: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes(`/repositories/${repoId}/otel/facts?`)) facts.push(r.url());
    });
    const sent = (param: string, value: string) =>
      expect.poll(() => facts.some((u) => new URL(u).searchParams.get(param) === value), { message: `${param}=${value}` }).toBe(true);
    await openRepoOtel(page, owner, repoId);
    await page.getByTestId('otel-chart-controls').getByRole('button', { name: 'Model × effort', exact: true }).click();
    await sent('stackBy', 'model_effort');
    const legend = page.getByTestId('otel-chart-legend');
    await expect(legend).toContainText(keyOf(MODEL_A, ATTR.effort));
    await expect(legend).toContainText(keyOf(MODEL_A, null));
    await expect(legend).toContainText(keyOf(MODEL_B, null));

    const flow = page.getByTestId('otel-cost-flow');
    await flow.getByTestId('otel-flow-split-effort').click();
    await expect(page).toHaveURL(/split=effort/);
    await sent('split', 'effort');
    await expect(flow.locator('svg text').filter({ hasText: /^Model · effort$/ })).toHaveCount(1);
    await expect(flow.locator('svg text').filter({ hasText: keyOf(MODEL_A, ATTR.effort) })).toHaveCount(1);
    await flow.getByTestId('otel-flow-split-effort').click();
    await expect(page).not.toHaveURL(/split=effort/);
    await expect(flow.locator('svg text').filter({ hasText: /^Model$/ })).toHaveCount(1);
  });

  await test.step('FR-27. the chart tooltip lists the bucket’s series sorted by value with share bars, then the total', async () => {
    await openRepoOtel(page, owner, repoId, '&otelInterval=5m&otelPeriod=24h');
    const bar = page.getByTestId('otel-cost-chart').locator('.recharts-bar-rectangle path, .recharts-rectangle').first();
    await bar.hover();
    const tip = page.getByTestId('otel-chart-tooltip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Total');
    const values = await tip.locator('.font-mono').allTextContents();
    const nums = values.slice(0, -1).map((t) => Number(t.replace(/[^0-9.]/g, '')));
    expect([...nums].sort((a, b) => b - a), 'series sorted by value').toEqual(nums);
  });

  await test.step('AC-4, FR-22. S1’s session tab: chart, KPIs and cost by source; total = the session’s telemetry_cost; a 2.29.0 session without realtime data shows the «realtime off» banner', async () => {
    const snap = await sessionOtel(owner, repoId, s1);
    expect(snap.status).toMatchObject({ hasOtel: true, hasSpans: true, slowUpdates: true, slowReason: 'realtime-off', otelHookVersion: '2.29.0' });
    expect(snap.status.realtime.unconfirmedCalls).toBe(0);
    expect(Number(snap.kpis!.totalCostUsdMicros)).toBe(turn1.totalMicros);
    expect(Number(snap.kpis!.totalCostUsdMicros)).toBe(await telemetryCost(db, s1));
    expect(snap.calls.every((c) => c.confirmed && !c.provisional)).toBe(true);

    await openSession(page, owner, repoId, s1, { tab: 'otel' });
    const tab = page.getByTestId('session-otel-tab');
    await expect(tab.getByTestId('session-otel-header')).toContainText('hook 2.29.0 · traces on');
    await expect(tab.getByTestId('otel-cost-chart')).toBeVisible();
    await expect(tab.getByTestId('otel-kpi-total')).toContainText(otelUsd(turn1.totalMicros));
    await expect(tab.getByTestId('otel-kpi-hidden')).toContainText(otelUsd(turn1.hiddenMicros));
    await expect(tab.getByTestId('otel-structure')).toBeVisible();
    const banner = tab.getByTestId('otel-slow-banner');
    await expect(banner).toHaveAttribute('data-reason', 'realtime-off');
    await expect(banner).toContainText("realtime channel is off or cannot reach the server");
  });

  await test.step('AC-4, AC-5 (2026-11-03 otel-cost-attribution). S1 reports its account: the session route returns plan, seat, provider and the base URL without userinfo / query / fragment; the tab shows the Account row, the plan note with its help link and the «plan: max» chip on the OTEL cost tile; a session without a plan shows none of them', async () => {
    const snap = await sessionOtel(owner, repoId, s1);
    expect(snap.plan).toEqual(ACCOUNT);
    const stacked = await sessionOtel(owner, repoId, s1, { stackBy: 'skill' });
    expect(new Set(stacked.buckets.map((b) => b.key))).toEqual(new Set([ATTR.skill, '']));
    expect(sumMicros(stacked.buckets)).toBe(turn1.totalMicros);

    const tab = page.getByTestId('session-otel-tab');
    const account = tab.getByTestId('session-otel-account');
    await expect(account).toContainText('Account:');
    await expect(account.getByTestId('session-otel-account-plan')).toHaveText(`plan: ${ACCOUNT.plan}`);
    await expect(account.getByTestId('session-otel-account-seat')).toHaveText(`seat: ${ACCOUNT.seatType}`);
    await expect(account.getByTestId('session-otel-account-provider')).toHaveText(`provider: ${ACCOUNT.provider}`);
    await expect(account.getByTestId('session-otel-account-baseUrl')).toHaveText(`base URL: ${ACCOUNT.customBaseUrl}`);
    const note = tab.getByTestId('session-otel-plan-note');
    await expect(note).toContainText(planNote(ACCOUNT.plan));
    await expect(note.getByText('What is this?')).toBeVisible();
    const chip = tab.getByTestId('otel-kpi-total').getByTestId('otel-kpi-plan-chip');
    await expect(chip).toHaveText(`plan: ${ACCOUNT.plan}`);
    await chip.hover();
    await expect(page.getByRole('tooltip').first()).toContainText(planNote(ACCOUNT.plan));

    expect((await sessionOtel(owner, repoId, nb)).plan, 'no account reported').toBeNull();
    await openSession(page, owner, repoId, nb, { tab: 'otel' });
    const nbTab = page.getByTestId('session-otel-tab');
    await expect(nbTab.getByTestId('otel-kpi-total')).toBeVisible({ timeout: 20_000 });
    await expect(nbTab.getByTestId('session-otel-account')).toHaveCount(0);
    await expect(nbTab.getByTestId('session-otel-plan-note')).toHaveCount(0);
    await expect(nbTab.getByTestId('otel-kpi-plan-chip')).toHaveCount(0);
    // Back to S1 for the waterfall step below.
    await openSession(page, owner, repoId, s1, { tab: 'otel' });
    await expect(page.getByTestId('session-otel-tab').getByTestId('otel-kpi-total')).toBeVisible({ timeout: 20_000 });
  });

  await test.step('AC-5. one trace per turn; tool and execution nested; each llm_request shows its call’s cost; the interaction’s Σ = its two LLM calls; the standalone suggestion is hidden', async () => {
    const snap = await sessionOtel(owner, repoId, s1);
    expect(snap.spans).toHaveLength(6);
    const byId = new Map(snap.spans.map((sp) => [sp.spanId, sp]));
    expect(byId.get(`${tag1}l1`)?.costUsdMicros).toBe(String(micros(0.0125)));
    expect(byId.get(`${tag1}l2`)?.costUsdMicros).toBe(String(micros(0.0175)));
    expect(byId.get(`${tag1}i1`)?.rollupCostUsdMicros).toBe(String(turn1.interactionMicros));
    expect(byId.get(`${tag1}x1`)?.parentSpanId).toBe(`${tag1}t1`);
    expect(byId.get(`${tag1}l3`)?.hidden).toBe(true);

    const tab = page.getByTestId('session-otel-tab');
    await expect(tab.getByTestId('otel-turn-label')).toContainText('Turn 1 of 1');
    await expect(row(page, `${tag1}i1`).getByTestId('otel-waterfall-sum')).toHaveText(`Σ ${otelUsd(turn1.interactionMicros)}`);
    await expect(row(page, `${tag1}l1`)).toContainText(otelUsd(micros(0.0125)));
    await expect(row(page, `${tag1}t1`)).toBeVisible();
    await expect(row(page, `${tag1}x1`)).toBeVisible();
    await expect(row(page, `${tag1}l3`)).toHaveAttribute('data-hidden', 'true');
    await row(page, `${tag1}l1`).click();
    await expect(page.getByTestId('otel-span-details')).toContainText(`${tag1}-req-1`);
  });

  await test.step('2026-12-11 effort-level-per-call (UI). the session OTEL calls: the llm_request of the call with the effort attribute shows its level icon and the details name the level; a call without it shows no icon and «not reported»', async () => {
    await expect(row(page, `${tag1}l1`).getByTestId('effort-icon')).toHaveAttribute('data-effort', ATTR.effort);
    await expect(row(page, `${tag1}l2`).getByTestId('effort-icon')).toHaveCount(0);
    await expect(page.getByTestId('otel-span-effort')).toContainText(ATTR.effort);
    await row(page, `${tag1}l2`).click();
    await expect(page.getByTestId('otel-span-effort')).toHaveText('not reported');
    // The session tab offers the same stack.
    await page.getByTestId('session-otel-tab').getByRole('button', { name: 'Model × effort', exact: true }).click();
    await expect(page.getByTestId('otel-chart-legend')).toContainText(`${MODEL_A} · ${ATTR.effort}`);
  });

  const ooo = `otel01-${run}-ooo`;
  const tag2 = `b${run}`;
  const repoOoo = `https://git.arrakis.test/scn/${run}/otel-ooo`;
  await test.step('AC-19. the same turn delivered out of order — children first, then the interaction root together with the api_request records — ends in the same tree and costs as S1', async () => {
    const turn2 = otelTurn(tag2, base);
    const spec: TranscriptSpec = { sessionId: ooo, prompt: `out of order ${run}`, repoUrls: [repoOoo], branch: 'main', at: plus(base, 20), requestIds: turn2.transcriptRequestIds, hookVersion: '2.28.0' };
    await uploadTranscript(api, key.key, spec, queue, 'artisyn');
    const { interaction, ...children } = turn2.spans;
    await uploadOtelChunk(api, key.key, ooo, Object.values(children).map((sp) => spanLine(ooo, sp)), queue);
    await waitForOtelProjected(db, ooo);
    await uploadOtelChunk(api, key.key, ooo, [spanLine(ooo, interaction), ...callLines(ooo, turn2)], queue);
    await waitForOtelProjected(db, ooo);
    await uploadTranscript(api, key.key, spec, queue, 'claude');
    await waitForOtelProjected(db, ooo);
    const oooRepoId = await ownRepoId(owner.api, repoOoo);
    const a = await sessionOtel(owner, repoId, s1);
    const b = await sessionOtel(owner, oooRepoId, ooo);
    expect(spanShape(b.spans, tag2)).toEqual(spanShape(a.spans, tag1));
    expect(b.kpis).toEqual(a.kpis);
  });

  await test.step('visual: a repository whose hook_version is 2.28.0 shows the «update the hook» banner with the version', async () => {
    await openRepoOtel(page, owner, await ownRepoId(owner.api, repoOoo));
    const banner = page.getByTestId('otel-slow-banner');
    await expect(banner).toContainText('Data updates slowly — update the hook');
    await expect(banner).toContainText('(hook 2.28.0)');
  });

  await test.step('AC-12, AC-13 (upgrade half), AC-4 (session tags). S1’s OTEL facts and tags dropped and its chunks unprojected (the state migration 0078 leaves): the drain rebuilds the same buckets, calls, waterfall and tags by event time, nothing re-uploaded', async () => {
    const before = await sessionOtel(owner, repoId, s1);
    const factsBefore = await repoFacts(owner, repoId, { interval: '5m', from: new Date(base.getTime() - HOUR_MS).toISOString(), to: new Date(Date.now() + 60_000).toISOString() });
    await resetOtelProjection(db, s1);
    await waitForOtelProjected(db, s1);
    const after = await sessionOtel(owner, repoId, s1);
    expect(spanShape(after.spans, tag1)).toEqual(spanShape(before.spans, tag1));
    expect(after.kpis?.totalCostUsdMicros).toBe(before.kpis?.totalCostUsdMicros);
    expect(after.kpis?.hiddenCostUsdMicros).toBe(before.kpis?.hiddenCostUsdMicros);
    const factsAfter = await repoFacts(owner, repoId, { interval: '5m', from: new Date(base.getTime() - HOUR_MS).toISOString(), to: new Date(Date.now() + 60_000).toISOString() });
    const shape = (f: typeof factsAfter) => f.buckets.map((x) => `${x.start}|${x.key}|${x.calls}|${x.costUsdMicros}`).sort();
    expect(shape(factsAfter)).toEqual(shape(factsBefore));
    // AC-7 (2026-11-03 otel-cost-attribution): the re-projection under the current projection
    // version (3 since 2026-11-24 otel-session-tags) fills the new grain and the account from the
    // stored chunks — nothing re-uploaded.
    const { rows: versions } = await db.query<{ v: number | null }>(
      `SELECT DISTINCT lo.otel_projection_version AS v FROM logs_otel lo JOIN sessions s ON s.id = lo.session_id WHERE s.session_id = $1`,
      [s1],
    );
    expect(versions.map((r) => r.v)).toEqual([3]);
    // AC-4 (2026-11-24 otel-session-tags): the same re-projection is the tag backfill — the
    // session's tags come back from the stored chunks.
    expect((await sessionTagDetail(owner, repoId, s1)).tags).toEqual([
      { key: 'feature', value: 'checkout', source: 'otel' },
      { key: 'team.name', value: 'payments', source: 'otel' },
    ]);
    const bySkill = await repoFacts(owner, repoId, { stackBy: 'skill' });
    const skillMicros = sumMicros(bySkill.buckets.filter((b) => b.key === ATTR.skill));
    expect(skillMicros, 'non-empty stackBy=skill buckets after re-projection').toBe(micros(turn1.calls.main1.costUsd));
    expect((await sessionOtel(owner, repoId, s1)).plan).toEqual(ACCOUNT);
    await openSession(page, owner, repoId, s1, { tab: 'otel' });
    await expect(row(page, `${tag1}t1`)).toBeVisible();
  });

  await test.step('AC-4 (2026-11-24 otel-session-tags, light backfill). S1’s chunks stamped v2 with its OTEL tags and cost buckets gone (a pre-tags upgrade): the drain’s tag-only upgrade re-stamps them v3 and brings the tags back WITHOUT a full re-projection — the buckets stay empty; a full re-projection then restores them', async () => {
    const { rows: ids } = await db.query<{ id: number }>('SELECT id FROM sessions WHERE session_id = $1', [s1]);
    const s1Id = ids[0].id;
    await db.query(`DELETE FROM session_tags WHERE session_id = $1 AND source = 'otel'`, [s1Id]);
    await db.query('DELETE FROM otel_cost_buckets WHERE session_id = $1', [s1Id]);
    await db.query('UPDATE logs_otel SET otel_projection_version = 2 WHERE session_id = $1', [s1Id]);
    await expect
      .poll(
        async () => (await db.query<{ v: number | null }>('SELECT DISTINCT otel_projection_version AS v FROM logs_otel WHERE session_id = $1', [s1Id])).rows.map((r) => r.v),
        { timeout: 30_000 },
      )
      .toEqual([3]);
    expect((await sessionTagDetail(owner, repoId, s1)).tags).toEqual([
      { key: 'feature', value: 'checkout', source: 'otel' },
      { key: 'team.name', value: 'payments', source: 'otel' },
    ]);
    const { rows: buckets } = await db.query<{ n: string }>('SELECT count(*) AS n FROM otel_cost_buckets WHERE session_id = $1', [s1Id]);
    expect(Number(buckets[0].n), 'the tag-only upgrade must not re-project calls / buckets').toBe(0);
    // Restore S1's facts for the steps below: the full re-projection rebuilds the buckets.
    await resetOtelProjection(db, s1);
    await waitForOtelProjected(db, s1);
    const { rows: rebuilt } = await db.query<{ n: string }>('SELECT count(*) AS n FROM otel_cost_buckets WHERE session_id = $1', [s1Id]);
    expect(Number(rebuilt[0].n)).toBeGreaterThan(0);
  });

  await test.step('AC-23. Sankey: each column sums to the total; the no-branch session is «(unknown)»; the private repository has no user column', async () => {
    const f = await repoFacts(owner, repoId);
    expect(sumMicros(f.flows)).toBe(Number(f.kpis.totalCostUsdMicros));
    const byBranch = new Map<string, number>();
    for (const fl of f.flows) byBranch.set(fl.branch ?? '(unknown)', (byBranch.get(fl.branch ?? '(unknown)') ?? 0) + Number(fl.costUsdMicros));
    expect(Object.fromEntries(byBranch)).toEqual({ 'feature/otel': turn1.totalMicros, '(unknown)': micros(nbCall.costUsd) });
    await openRepoOtel(page, owner, repoId);
    const flow = page.getByTestId('otel-cost-flow');
    await expect(flow).toContainText('model → branch (of the session)');
    await expect(flow.locator('svg text').filter({ hasText: /^Branch \(of the session\)$/ })).toHaveCount(1);
    await expect(flow.locator('svg text').filter({ hasText: /^User$/ })).toHaveCount(0);
    await expect(flow.locator('svg text').filter({ hasText: '(unknown)' })).toHaveCount(1);
  });

  await test.step('AC-22. the cache read ratio = Σ cache read / Σ (input + cache read + cache write) over the same calls; the tile prints it', async () => {
    const f = await repoFacts(owner, repoId);
    const { rows } = await db.query<{ r: string; d: string }>(
      `SELECT sum(c.cache_read_tokens) AS r, sum(c.input_tokens + c.cache_read_tokens + c.cache_write_tokens) AS d
         FROM otel_calls c JOIN sessions s ON s.id = c.session_id WHERE s.session_id = ANY($1)`,
      [[s1, nb]],
    );
    const ratio = Number(rows[0].r) / Number(rows[0].d);
    expect(Number(f.kpis.cacheReadTokens) / (Number(f.kpis.inputTokens) + Number(f.kpis.cacheReadTokens) + Number(f.kpis.cacheWriteTokens))).toBeCloseTo(ratio, 9);
    await expect(page.getByTestId('otel-kpi-cache-ratio')).toContainText(`${(ratio * 100).toFixed(1)} %`);
  });

  await test.step('AC-22 (n/a). a repository whose calls carry no input or cache tokens shows «n/a», not 0 %', async () => {
    const zeroUrl = `https://git.arrakis.test/scn/${run}/otel-zero`;
    const sid = `otel01-${run}-zero`;
    await uploadTranscript(api, key.key, { sessionId: sid, prompt: `zero tokens ${run}`, repoUrls: [zeroUrl], branch: 'main', at: plus(base, 60), requestIds: [] }, queue);
    await uploadOtelChunk(api, key.key, sid, [apiRequestLine(sid, { requestId: null, querySource: 'repl_main_thread', model: MODEL_A, at: plus(base, 90), costUsd: 0.001, input: 0, output: 50 })], queue);
    await waitForOtelProjected(db, sid);
    await openRepoOtel(page, owner, await ownRepoId(owner.api, zeroUrl));
    await expect(page.getByTestId('otel-kpi-cache-ratio')).toContainText('n/a');
  });

  await test.step('OTEL Claude Code version: a «claude-code-desktop» line (Desktop Code tab; its service.version is the Desktop app version) takes the Claude Code version from the logs scope.version; a foreign service.name gives none — for the session and for each call', async () => {
    const sid = `otel01-${run}-desktop`;
    const at = plus(base, 95);
    const call = (n: number) => ({ requestId: `dsk${run}-req-${n}`, querySource: 'repl_main_thread', model: MODEL_A, at, costUsd: 0.001, input: 10, output: 5 });
    const desktopScope = { name: 'com.anthropic.claude_code.events', version: '2.1.325' };
    await uploadTranscript(api, key.key, { sessionId: sid, prompt: `desktop ${run}`, repoUrls: [`https://git.arrakis.test/scn/${run}/otel-desktop`], branch: 'main', at: plus(base, 60), requestIds: [] }, queue, 'artisyn');
    await uploadOtelChunk(api, key.key, sid, [
      { ...apiRequestLine(sid, { ...call(1), resourceAttributes: { 'service.name': 'claude-code-desktop', 'service.version': '5.11492.5' } }), scope: desktopScope },
      apiRequestLine(sid, { ...call(2), resourceAttributes: { 'service.name': 'some-other-agent', 'service.version': '9.9.9' } }),
    ], queue);
    await waitForOtelProjected(db, sid);
    const { rows } = await db.query<{ v: string | null }>(
      `SELECT st.claude_version_otel AS v FROM session_stats st JOIN sessions s ON s.id = st.session_id WHERE s.session_id = $1`,
      [sid],
    );
    expect(rows[0]?.v).toBe('2.1.325');
    const { rows: calls } = await db.query<{ request_id: string; v: string | null }>(
      `SELECT c.request_id, c.claude_code_version AS v FROM otel_calls c JOIN sessions s ON s.id = c.session_id WHERE s.session_id = $1 ORDER BY c.request_id`,
      [sid],
    );
    expect(calls).toEqual([
      { request_id: `dsk${run}-req-1`, v: '2.1.325' },
      { request_id: `dsk${run}-req-2`, v: null },
    ]);
  });

  await test.step('no OTEL, AC-C4 (0 of M), AC-C3 (no-status). a repository whose only session has no OTEL and no reported status: the «reason» empty state (0 of 1, the no-status message, Show 1 month) under the coverage banner with the «no status (older hook)» chip; the session tab shows the generic no-status panel without a status line; the session’s other tabs are unchanged', async () => {
    const noUrl = `https://git.arrakis.test/scn/${run}/otel-none`;
    const sid = `otel01-${run}-none`;
    await uploadTranscript(api, key.key, { sessionId: sid, prompt: `no otel ${run}`, repoUrls: [noUrl], branch: 'main', at: plus(base, 60), requestIds: [`none${run}-req`] }, queue);
    const noRepo = await ownRepoId(owner.api, noUrl);
    const f = await repoFacts(owner, noRepo);
    expect(f).toMatchObject({ hasOtel: false, hasOtelInPeriod: false });
    expect(f.coverage).toEqual({ otelSessions: 0, totalSessions: 1, otelUsers: 0, reasons: [{ reason: 'no-status', count: 1 }] });
    await openRepoOtel(page, owner, noRepo);
    const empty = page.getByTestId('otel-empty-reason');
    await expect(empty).toHaveAttribute('data-reason', 'no-status');
    await expect(empty).toContainText('No OTEL data in this period (0 of 1 session)');
    await expect(empty).toContainText('Most sessions report: No OTEL data for this session.');
    await expect(empty.getByTestId('otel-show-month')).toBeVisible();
    await expect(page.getByTestId('otel-coverage-text')).toHaveText(
      'OTEL for 0 of 1 sessions — totals and averages below cover these 0 sessions only; the other 1 are not counted as zero.',
    );
    await expect(page.getByTestId('otel-coverage-chip')).toHaveText(['no status (older hook) · 1']);
    await expect(page.getByTestId('otel-kpi-tiles'), 'the reason variant replaces the chart and the tiles').toHaveCount(0);
    await openSession(page, owner, noRepo, sid, { tab: 'otel' });
    const panel = page.getByTestId('otel-reason-panel');
    await expect(panel).toHaveAttribute('data-reason', 'no-status');
    await expect(panel.getByTestId('otel-reason-title')).toHaveText('No OTEL data for this session');
    await expect(panel.getByTestId('otel-reason-body')).toContainText('uploaded by an older hook that does not report why');
    await expect(panel.getByTestId('otel-reason-status-line')).toHaveCount(0);
    await expect(panel.getByTestId('otel-reason-received')).toHaveCount(0);
    await expect(panel).toContainText('Still works');
    await expect(panel).toContainText('Not available');
    await panel.getByRole('button', { name: 'Help: OTEL tab is empty' }).click();
    await expect(page.getByRole('dialog').locator('[id="otel-tab-is-empty"]')).toBeInViewport();
    await page.keyboard.press('Escape');
    await selectSessionTab(page, 'summary');
    await expect(page.getByTestId('summary-executive-band')).toBeVisible();
  });

  // 2026-10-30 otel-shared-receiver: why a session has no OTEL (DD-31), coverage (DD-29) and the
  // sessions-list reason filter (DD-33).
  const reasonsUrl = `https://git.arrakis.test/scn/${run}/otel-reasons`;
  const reasonSid = (reason: string) => `otel01-${run}-why-${reason}`;
  const olderSid = `otel01-${run}-older-hook`;
  const partialSid = `otel01-${run}-partial`;
  const reasonsRepo = await test.step('setup (reasons): one session per hook-reported reason (state none), one of an older hook (no status) and one partial session (logs only, managed-endpoint) that has OTEL data — all in one repository', async () => {
    for (const [i, reason] of REASON_PANELS.map((r) => r.reason).entries()) {
      await uploadTranscript(api, key.key, {
        sessionId: reasonSid(reason), prompt: `why ${reason} ${run}`, repoUrls: [reasonsUrl], branch: 'main',
        at: plus(base, 30 * 60 + i * 60), requestIds: [`why${i}${run}-req`], otelStatus: { state: 'none', reason },
      }, queue);
    }
    await uploadTranscript(api, key.key, { sessionId: olderSid, prompt: `older hook ${run}`, repoUrls: [reasonsUrl], branch: 'main', at: plus(base, 40 * 60), requestIds: [`older${run}-req`] }, queue);
    const partialReq = `partial${run}-req`;
    await uploadTranscript(api, key.key, {
      sessionId: partialSid, prompt: `partial ${run}`, repoUrls: [reasonsUrl], branch: 'main', at: plus(base, 45 * 60), requestIds: [partialReq],
      otelStatus: { state: 'partial', reason: 'managed-endpoint', received: { logs: 3, metrics: 0, spans: 0 }, forward: 'ok' },
    }, queue);
    await uploadOtelChunk(api, key.key, partialSid, [apiRequestLine(partialSid, { requestId: partialReq, querySource: 'repl_main_thread', model: MODEL_A, at: plus(base, 46 * 60), costUsd: 0.02, input: 100, output: 10 })], queue);
    await waitForOtelProjected(db, partialSid);
    return ownRepoId(owner.api, reasonsUrl);
  });

  await test.step('AC-C3, AC-C4 (API). coverage 1 of 8 (one user) with one reason row per cause plus no-status; the session route returns each root’s status and the utility-call flag', async () => {
    const f = await repoFacts(owner, reasonsRepo);
    expect(f.coverage).toMatchObject({ otelSessions: 1, totalSessions: 8, otelUsers: 1 });
    expect(Object.fromEntries(f.coverage.reasons.map((r) => [r.reason, r.count]))).toEqual(
      Object.fromEntries([...REASON_PANELS.map((r) => [r.reason, 1]), ['no-status', 1]]),
    );
    const projectOnly = await sessionOtel(owner, reasonsRepo, reasonSid('project-only'));
    expect(projectOnly.status.otelStatus).toMatchObject({
      state: 'none', reason: 'project-only', hookVersion: '2.30.0', receiverVersion: '2.30.0', claudeVersion: '2.1.300', forward: 'off',
      received: { logs: 0, metrics: 0, spans: 0, firstAt: null },
    });
    expect(projectOnly.status.costExcludesUtilityCalls).toBe(true);
    expect((await sessionOtel(owner, reasonsRepo, olderSid)).status.otelStatus).toBeNull();
    const partial = await sessionOtel(owner, reasonsRepo, partialSid);
    expect(partial.status.otelStatus).toMatchObject({ state: 'partial', reason: 'managed-endpoint', received: { logs: 3, metrics: 0, spans: 0 } });
    expect(partial.status.costExcludesUtilityCalls, 'the root has OTEL calls').toBe(false);
  });

  for (const r of REASON_PANELS) {
    await test.step(`AC-C3, AC-G2. ${r.reason}: the session OTEL tab shows its reason panel (status line, «${r.title}», the shared lists, the counts at Stop) and «Help: ${r.helpLabel}» opens the in-app help at #${r.anchor}`, async () => {
      await openSession(page, owner, reasonsRepo, reasonSid(r.reason), { tab: 'otel' });
      const panel = page.getByTestId('otel-reason-panel');
      await expect(panel).toHaveAttribute('data-reason', r.reason, { timeout: 20_000 });
      await expect(panel.getByTestId('otel-reason-status-line')).toHaveText(`OTEL status: none · reason ${r.reason} · hook 2.30.0 · Claude Code 2.1.300 · forward off`);
      await expect(panel.getByTestId('otel-reason-title')).toHaveText(r.title);
      await expect(panel).toContainText('Utility-call cost');
      await expect(panel.getByTestId('otel-reason-received')).toHaveText('Received by the receiver at Stop: logs 0 · metrics 0 · spans 0 · first record —');
      await panel.getByRole('button', { name: `Help: ${r.helpLabel}` }).click();
      await expect(page.getByRole('dialog').locator(`[id="${r.anchor}"]`)).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  await test.step('AC-C3 (partial). the partial session: the chart with the amber banner «Only logs arrived — metrics and spans missing (reason managed-endpoint).» and its help link; no reason panel', async () => {
    await openSession(page, owner, reasonsRepo, partialSid, { tab: 'otel' });
    const banner = page.getByTestId('otel-partial-banner');
    await expect(banner).toContainText('Only logs arrived — metrics and spans missing (reason managed-endpoint).', { timeout: 20_000 });
    await expect(page.getByTestId('otel-cost-chart')).toBeVisible();
    await expect(page.getByTestId('otel-reason-panel')).toHaveCount(0);
    await banner.getByRole('button', { name: 'Help →' }).click();
    await expect(page.getByRole('dialog').locator('[id="admin-managed-otel"]')).toBeInViewport();
    await page.keyboard.press('Escape');
  });

  await test.step('AC-C4. the repository tab: «OTEL for 1 of 8 sessions…», seven reason chips coloured per cause, the «Sessions with OTEL» tile 1 / 8 · 13 % coverage · 1 user, «Why no OTEL?» help; the project-only chip lists only that session on the Sessions tab under a removable «OTEL: project-only» chip', async () => {
    await openRepoOtel(page, owner, reasonsRepo);
    await expect(page.getByTestId('otel-coverage-text')).toHaveText(
      'OTEL for 1 of 8 sessions — totals and averages below cover these 1 sessions only; the other 7 are not counted as zero.',
    );
    const chips = page.getByTestId('otel-coverage-chip');
    await expect(chips).toHaveCount(7);
    await expect(chips.filter({ hasText: 'managed-endpoint · 1' })).toHaveClass(/border-red-300/);
    await expect(chips.filter({ hasText: 'project-only · 1' })).toHaveClass(/border-amber-300/);
    await expect(chips.filter({ hasText: 'no status (older hook) · 1' })).toHaveClass(/border-slate-300/);
    const tile = page.getByTestId('otel-kpi-coverage');
    await expect(tile).toContainText('1 / 8');
    await expect(tile).toContainText('13 % coverage · 1 user');
    await page.getByTestId('otel-coverage-banner').getByRole('button', { name: 'Why no OTEL?' }).click();
    await expect(page.getByRole('dialog').locator('[id="troubleshooting-otel-tab-is-empty"]')).toBeInViewport();
    await page.keyboard.press('Escape');

    await chips.filter({ hasText: 'project-only · 1' }).click();
    await expect(page).toHaveURL(/otelReason=project-only/);
    const filterChip = page.getByTestId('session-list-otel-reason-chip');
    await expect(filterChip).toHaveText('OTEL: project-only');
    const items = page.getByTestId('session-item');
    await expect(items).toHaveCount(1, { timeout: 20_000 });
    await expect(items).toContainText(`why project-only ${run}`);
    await filterChip.click();
    await expect(filterChip).toHaveCount(0);
    await expect(page).not.toHaveURL(/otelReason=/);
  });

  await test.step('AC-21. 1-week period: no change chip while the previous 7 days are empty; a session moved 8 days back makes «Total OTEL cost» show ▲/▼ against it', async () => {
    expect((await repoFacts(owner, repoId)).kpisPrev).toBeNull();
    await openRepoOtel(page, owner, repoId);
    await expect(page.getByTestId('otel-kpi-total').locator('[title="Change vs the previous period of equal length"]')).toHaveCount(0);

    const prev = `otel01-${run}-prev`;
    await uploadTranscript(api, key.key, { sessionId: prev, prompt: `previous week ${run}`, repoUrls: [repoUrl], branch: 'main', at: plus(base, 30), requestIds: [`prev${run}-req`] }, queue);
    await uploadOtelChunk(api, key.key, prev, [apiRequestLine(prev, { requestId: `prev${run}-req`, querySource: 'repl_main_thread', model: MODEL_A, at: plus(base, 60), costUsd: 0.02, input: 100, output: 10 })], queue);
    await waitForOtelProjected(db, prev);
    await shiftSessionTree(db, prev, 8);
    const f = await repoFacts(owner, repoId);
    expect(Number(f.kpisPrev?.totalCostUsdMicros)).toBe(micros(0.02));
    expect(Number(f.kpis.totalCostUsdMicros)).toBe(totalMain);
    await openRepoOtel(page, owner, repoId);
    const chip = page.getByTestId('otel-kpi-total').locator('[title="Change vs the previous period of equal length"]');
    const change = (totalMain - micros(0.02)) / micros(0.02);
    await expect(chip).toHaveText(`▲ ${Math.round(change * 100)} %`);
  });

  await test.step('FR-24. with a hidden call two days back as well, total cost, per day, API calls and hidden cost draw a sparkline; per session and sessions do not', async () => {
    const old = `otel01-${run}-old`;
    await uploadTranscript(api, key.key, { sessionId: old, prompt: `two days ago ${run}`, repoUrls: [repoUrl], branch: 'main', at: plus(base, 30), requestIds: [] }, queue);
    await uploadOtelChunk(api, key.key, old, [apiRequestLine(old, { requestId: `old${run}-req`, querySource: 'prompt_suggestion', model: MODEL_A, at: plus(base, 60), costUsd: 0.001, input: 100, output: 10 })], queue);
    await waitForOtelProjected(db, old);
    await shiftSessionTree(db, old, 2);
    await openRepoOtel(page, owner, repoId);
    await expect(page.getByTestId('otel-kpi-total')).toContainText(otelUsd(totalMain + micros(0.001)));
    for (const id of ['otel-kpi-total', 'otel-kpi-per-day', 'otel-kpi-api-calls', 'otel-kpi-hidden']) {
      await expect(page.getByTestId(id).getByTestId('otel-sparkline'), id).toHaveCount(1);
    }
    for (const id of ['otel-kpi-per-session', 'otel-kpi-sessions']) {
      await expect(page.getByTestId(id).getByTestId('otel-sparkline'), id).toHaveCount(0);
    }
  });

  await test.step('FR-11, FR-12 (2026-11-24 traffic-optimization). with 200 more spans and 60 zero-cost calls in S1, the session and repository (5-minute buckets) OTEL answers are gzip + Vary to a gzip client and identity (with Vary) without Accept-Encoding; the decoded JSON is identical', async () => {
    await uploadOtelChunk(api, key.key, s1, bulkOtelLines(s1, `g${run}`, floor5m(new Date(Date.now() - 6 * HOUR_MS))), queue);
    await waitForOtelProjected(db, s1);
    const session = await expectJsonGzipPair(stand.url, owner, `/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(s1)}/otel?tz=UTC`, true);
    expect((session.json as SessionOtelSpans).spans.length, 'the 200 extra spans are in the snapshot').toBeGreaterThanOrEqual(200);
    const facts = await expectJsonGzipPair(stand.url, owner, `/api/v1/repositories/${repoId}/otel/facts?${bulkFactsQuery()}`, true);
    expect(Number((facts.json as RepoFacts).kpis.totalCostUsdMicros), 'zero-cost calls: the total is unchanged').toBe(totalMain);
  });
});

/** The fields of the session OTEL answer the gzip step reads. */
interface SessionOtelSpans {
  spans: unknown[];
}

/** Zero-cost hidden calls of {@link bulkOtelLines}, one per 5-minute bucket. */
const BULK_CALLS = 60;

/**
 * The extra chunk of the gzip steps (2026-11-24 traffic-optimization FR-11 / FR-12): 200
 * finished spans of one trace (a root and 199 `claude_code.tool` children), each with a
 * 100-character attribute, which push the session OTEL answer well over the 8192-byte threshold.
 * Spans do not reach the repository / team facts, so the chunk also carries {@link BULK_CALLS}
 * `prompt_suggestion` calls of cost 0, one per 5-minute bucket from `from` on: read at
 * `interval=5m` they give the facts one bucket each without changing any cost.
 */
function bulkOtelLines(sessionId: string, tag: string, from: Date): OtelLine[] {
  const trace = `${tag}bulk`;
  const root = `${tag}b0`;
  const note = 'x'.repeat(100);
  const spans = Array.from({ length: 200 }, (_, n) =>
    spanLine(sessionId, {
      traceId: trace,
      spanId: n === 0 ? root : `${tag}b${n}`,
      parentSpanId: n === 0 ? null : root,
      name: n === 0 ? 'claude_code.interaction' : 'claude_code.tool',
      start: plus(from, n === 0 ? 0 : n),
      end: plus(from, n === 0 ? 300 : n + 1),
      attrs: n === 0 ? { scn_note: note } : { tool_name: 'Bash', scn_note: note },
    }),
  );
  const calls = Array.from({ length: BULK_CALLS }, (_, n) =>
    apiRequestLine(sessionId, { requestId: `${tag}-bulk-${n}`, querySource: 'prompt_suggestion', model: MODEL_A, at: plus(from, n * 300 + 10), costUsd: 0, input: 10, output: 1 }),
  );
  return [...spans, ...calls];
}

/** The facts query of the gzip steps: the last day at 5-minute buckets. */
function bulkFactsQuery(): string {
  return new URLSearchParams({ ...lastDays(1), tz: 'UTC', interval: '5m' }).toString();
}

// =============================================================================================
// 2. Live: realtime batches into an open session tab
// =============================================================================================

test('@S-OTEL-01 live session tab: realtime batches, highlight, delta polls, pause, confirm and gap fill @mode-a', async ({ api, db, users, page }) => {
  test.setTimeout(480_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('user', { label: 'otel01-live' });
  const key = await createApiKey(owner.api);
  const queue = { db, userId: owner.id };
  const repoUrl = `https://git.arrakis.test/scn/${run}/otel-live`;
  const base = new Date(Date.now() - 6 * 60_000);

  const live = `otel01-${run}-live`;
  const tag = `l${run}`;
  const turn = otelTurn(tag, base);
  const sp = (name: keyof typeof turn.spans): OtelLine => spanLine(live, turn.spans[name]);
  const call = (name: keyof typeof turn.calls): OtelLine => apiRequestLine(live, turn.calls[name]);
  // What Claude Code exports, in the order spans end: the root arrives last.
  // Batch 1 carries a user resource attribute (2026-11-24 otel-session-tags): the realtime
  // channel writes session tags too.
  const batch1 = withResource([sp('llm1'), call('main1'), sp('suggestion'), call('suggestion')], { feature: 'live-tags' });
  const batch2 = [sp('tool'), sp('toolExec')];
  const batch3 = [sp('llm2'), call('main2'), call('title'), call('unknown'), sp('interaction')];
  const allLines = [...batch1, ...batch2, ...batch3];
  const liveSpec: TranscriptSpec = { sessionId: live, prompt: `live session ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: turn.transcriptRequestIds };
  const receiver = `rcv-${run}`;

  const repoId = await test.step('setup: the running session’s artisyn log and a transcript holding only the prompt (no answer, no request id yet)', async () => {
    // The transcript's processing queues an OTEL reclass of the session (enqueueOtelReclass); it
    // is left to the projection tick on purpose, so it may run after realtime batch 1 (next step).
    await uploadTranscript(api, key.key, { ...liveSpec, requestIds: [] }, queue);
    return ownRepoId(owner.api, repoUrl);
  });

  await test.step('AC-18 (running turn). realtime batch 1: the main-thread call is provisional and NOT hidden, the prompt_suggestion call is hidden; the answer carries minIntervalMs 5000', async () => {
    const res = await sendRealtime(api, key.key, { sessionId: live, receiverId: receiver, batchSeq: 1, lines: batch1 });
    expect(res).toMatchObject({ accepted: { calls: 2, spans: 2 }, minIntervalMs: 5000 });
    const snap = await sessionOtel(owner, repoId, live);
    expect(snap.status).toMatchObject({ hasOtel: true, live: true, slowUpdates: false });
    expect(snap.status.realtime).toMatchObject({ active: true, unconfirmedCalls: 2, gap: false });
    const byReq = new Map(snap.calls.map((c) => [c.requestId, c]));
    expect(byReq.get(`${tag}-req-1`)).toMatchObject({ structure: 'main', provisional: true, confirmed: false, changeKind: 'new' });
    expect(byReq.get(`${tag}-req-3`)).toMatchObject({ structure: 'hidden', confirmed: false });
    // AC-2 (2026-11-24 otel-session-tags): the realtime batch's resource attribute is a tag at once.
    expect((await sessionTagDetail(owner, repoId, live)).tags).toEqual([{ key: 'feature', value: 'live-tags', source: 'otel' }]);
  });

  await test.step('DD-5 (late reclass). the reclass the setup transcript queued covers only the OTEL data written before it: drained after batch 1, it leaves the main-thread call provisional and unchanged', async () => {
    // Before 0108 the reclass confirmed everything the root held when the tick ran, so a tick
    // landing after batch 1 turned req-1 into `reclass` / not provisional (nightly run 48181215838).
    await waitForOtelProjected(db, live);
    const snap = await sessionOtel(owner, repoId, live);
    expect(snap.status.realtime).toMatchObject({ active: true, unconfirmedCalls: 2, gap: false });
    const byReq = new Map(snap.calls.map((c) => [c.requestId, c]));
    expect(byReq.get(`${tag}-req-1`)).toMatchObject({ structure: 'main', provisional: true, confirmed: false, changeKind: 'new' });
    expect(byReq.get(`${tag}-req-3`)).toMatchObject({ structure: 'hidden', confirmed: false });
  });

  await test.step('2026-12-11 effort-level-per-call (Live API). split=effort: the buckets, top models and flow rows of the live view carry the level (null = not reported) and sum to the unsplit view; without it no row carries a level', async () => {
    type Row = { costUsdMicros: string; effort?: string | null };
    type Live = { view: { buckets: Row[]; flows: Row[] }; details: { topModels: Row[] | null } | null };
    const liveView = async (split: boolean): Promise<Live> => {
      const p = new URLSearchParams({ node: 'home', panel: 'home', tz: 'UTC' });
      if (split) p.set('split', 'effort');
      const res = await owner.api.get(`/api/v1/otel/live?${p.toString()}`);
      expect(res.status(), await res.text()).toBe(200);
      return (await res.json()) as Live;
    };
    const plain = await liveView(false);
    const split = await liveView(true);
    expect(plain.view.buckets.length, 'the live session has buckets in the window').toBeGreaterThan(0);
    for (const [name, a, b] of [
      ['buckets', plain.view.buckets, split.view.buckets],
      ['flows', plain.view.flows, split.view.flows],
      ['topModels', plain.details?.topModels ?? [], split.details?.topModels ?? []],
    ] as const) {
      expect(a.every((r) => !('effort' in r)), `${name}: no level unsplit`).toBe(true);
      expect(b.every((r) => 'effort' in r), `${name}: a level on every split row`).toBe(true);
      expect(sumMicros(b), `${name}: Σ split = Σ unsplit`).toBe(sumMicros(a));
    }
    // No call of this turn reports a level.
    expect(split.view.buckets.every((r) => r.effort === null)).toBe(true);

    // UI: the Live modal's «Split by effort» switch lives in the URL as lsplit=effort (the modal
    // overlays pages that own `split`), re-polls with split=effort and is dropped on close.
    const liveCalls: string[] = [];
    const onLive = (r: { url: () => string }) => {
      if (r.url().includes('/api/v1/otel/live?')) liveCalls.push(r.url());
    };
    page.on('request', onLive);
    await skipNewUserNudge(page.context());
    await owner.signIn(page);
    await page.goto(`/#/repos/${repoId}?live=home`);
    const modal = page.getByTestId('live-modal');
    await expect(modal).toBeVisible({ timeout: 20_000 });
    const sw = modal.getByTestId('live-split-effort');
    await expect(sw).toHaveAttribute('data-state', 'unchecked');
    await sw.click();
    await expect(page).toHaveURL(/lsplit=effort/);
    await expect.poll(() => liveCalls.some((u) => new URL(u).searchParams.get('split') === 'effort')).toBe(true);
    await expect(sw).toHaveAttribute('data-state', 'checked');
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(page).not.toHaveURL(/lsplit=/);
    page.off('request', onLive);
    // The next step installs the page clock before the tab mounts: leave the SPA.
    await page.goto('about:blank');
  });

  const polls = countOtelPolls(page, live);
  await test.step('AC-26. the open tab: «Realtime data» badge, the unconfirmed notice, dotted unconfirmed rows; the running turn has no root yet', async () => {
    // The tab's poll windows (AC-6, AC-17, AC-25) run on the page clock: installed before the tab
    // mounts, so its poll timer is a fake one that `runFor` fires; time still runs on its own.
    await page.clock.install();
    await openSession(page, owner, repoId, live, { tab: 'otel' });
    const tab = page.getByTestId('session-otel-tab');
    await expect(tab.getByTestId('otel-realtime-badge')).toBeVisible();
    await expect(tab.getByTestId('otel-notice-unconfirmed')).toContainText('Includes 2 calls received in realtime and not yet confirmed');
    await expect(row(page, `${tag}l1`)).toHaveAttribute('data-unconfirmed', 'true');
    await expect(tab.getByTestId('otel-waterfall-row').filter({ hasText: 'root span not received yet' })).toHaveCount(1);
    await expect(tab.getByTestId('otel-live-indicator')).toHaveAttribute('data-state', 'live');
  });

  await test.step('AC-6, AC-16. a span selected, its node expanded; realtime batch 2 (the finished Bash tool) shows up within 15 s, only the new rows are highlighted, existing rows are not re-mounted, selection and expansion stay', async () => {
    await watchNewRows(page);
    await row(page, `${tag}l1`).click();
    const details = page.getByTestId('otel-span-details');
    await expect(details).toContainText(`${tag}-req-1`);
    await row(page, `${tag}l1`).evaluate((el) => {
      (el as HTMLElement).dataset.scnMark = 'kept';
    });
    const toggle = page.getByTestId('otel-waterfall-row').filter({ hasText: 'root span not received yet' }).locator('button[aria-expanded]');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // Page-clock time: one poll interval run through the clock plus the real time of the write,
    // the request and the render.
    const sentAt = await pageNow(page);
    await sendRealtime(api, key.key, { sessionId: live, receiverId: receiver, batchSeq: 2, lines: batch2 });
    await advancePoll(page, polls, OTEL_SESSION_POLL_MS);
    await expect(row(page, `${tag}t1`)).toBeVisible({ timeout: 5_000 });
    expect((await pageNow(page)) - sentAt, 'within one 5 s poll plus slack, under the 15 s of AC-6').toBeLessThan(15_000);
    await expect(row(page, `${tag}x1`)).toBeVisible();
    await expect.poll(() => newRows(page)).toEqual(expect.arrayContaining([`${tag}t1`, `${tag}x1`]));
    expect(await newRows(page), 'nothing old is highlighted').not.toContain(`${tag}l1`);
    await expect(row(page, `${tag}l1`)).toHaveAttribute('data-scn-mark', 'kept');
    await expect(details).toContainText(`${tag}-req-1`);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // The highlight fades after OTEL_HIGHLIGHT_MS (2 s).
    await expect(row(page, `${tag}t1`)).not.toHaveAttribute('data-new', 'true', { timeout: 5_000 });
  });

  await test.step('AC-17. a since= request with nothing new is an empty delta; a hidden tab sends no poll; on return one catch-up delta arrives and is highlighted', async () => {
    const snap = await sessionOtel(owner, repoId, live);
    const delta = await sessionOtel(owner, repoId, live, { since: snap.cursor });
    expect(delta).toMatchObject({ full: false, cursor: snap.cursor, calls: [], spans: [], buckets: [], kpis: null });

    await setVisibility(page, 'hidden');
    await expect(page.getByTestId('otel-live-indicator')).toHaveAttribute('data-state', 'hidden');
    const before = polls.count();
    await clearNewRows(page);
    await sendRealtime(api, key.key, { sessionId: live, receiverId: receiver, batchSeq: 3, lines: batch3 });
    // More than two poll intervals on the page clock.
    await page.clock.runFor(2 * OTEL_SESSION_POLL_MS + 1_000);
    expect(polls.count(), 'no poll while hidden').toBe(before);
    await setVisibility(page, 'visible');
    await expect.poll(() => polls.count(), { timeout: 3_000 }).toBe(before + 1);
    expect(new URL(polls.urls[polls.urls.length - 1]).searchParams.get('since'), 'the catch-up is a delta').toMatch(/^v1\.\d+$/);
    await expect(row(page, `${tag}l2`)).toBeVisible();
    await expect.poll(() => newRows(page)).toEqual(expect.arrayContaining([`${tag}l2`]));
    await expect(page.getByTestId('otel-turn-label')).toContainText('Turn 1 of 1');
    await expect(page.getByTestId('otel-waterfall-row').filter({ hasText: 'root span not received yet' })).toHaveCount(0);
  });

  await test.step('AC-25. Pause: no poll request; Resume: exactly one catch-up request at once', async () => {
    const pause = page.getByTestId('otel-pause-toggle');
    await pause.click();
    await expect(page.getByTestId('otel-live-indicator')).toHaveAttribute('data-state', 'paused');
    const before = polls.count();
    await page.clock.runFor(2 * OTEL_SESSION_POLL_MS + 1_000);
    expect(polls.count(), 'paused').toBe(before);
    // The poll timer restarts on Resume, so its first tick is due no earlier than a full interval
    // after `resumedAt`.
    const resumedAt = await pageNow(page);
    await pause.click();
    await expect.poll(() => polls.count(), { timeout: 2_000 }).toBe(before + 1);
    await expect.poll(() => polls.inFlight(), { message: 'the catch-up answered' }).toBe(0);
    const early = resumedAt + OTEL_SESSION_POLL_MS - 500 - (await pageNow(page));
    if (early > 0) await page.clock.runFor(early);
    expect(polls.count(), 'one catch-up, the timer only after a full interval').toBe(before + 1);
    // Then the timer polls (in 1 s clock steps, as a tick that meets the catch-up's answer
    // still being merged is skipped).
    await expect(async () => {
      await page.clock.runFor(1_000);
      expect(polls.count(), 'then the timer polls').toBe(before + 2);
    }).toPass({ timeout: 15_000 });
    await expect(page.getByTestId('otel-live-indicator')).toHaveAttribute('data-state', 'live');
  });

  await test.step('AC-26 (repository). the sessions table marks the live session «unconfirmed»; the repository notice counts its calls', async () => {
    const f = await repoFacts(owner, repoId);
    expect(f.realtime.unconfirmedCalls).toBe(5);
    expect(f.sessions.find((x) => x.sessionId === live)?.unconfirmedCalls).toBe(5);
    const other = await page.context().newPage();
    await other.goto(`/#/repos/${repoId}?mtab=otel`);
    await expect(other.getByTestId('otel-session-row').filter({ hasText: `live session ${run}` }).getByTestId('otel-session-unconfirmed')).toBeVisible({ timeout: 20_000 });
    await expect(other.getByTestId('otel-notice-unconfirmed')).toContainText('Includes 5 calls');
    await other.close();
  });

  await test.step('AC-18 (after the transcript). the claude log records the two main request ids: nothing is provisional any more, hidden total = the turn’s three hidden calls (AC-3’s rule)', async () => {
    await uploadTranscript(api, key.key, liveSpec, queue, 'claude');
    await waitForOtelProjected(db, live);
    const snap = await sessionOtel(owner, repoId, live);
    expect(snap.calls.filter((c) => c.provisional)).toEqual([]);
    expect(Number(snap.kpis!.hiddenCostUsdMicros)).toBe(turn.hiddenMicros);
    expect(snap.calls.filter((c) => c.structure === 'main').map((c) => c.requestId).sort()).toEqual(turn.transcriptRequestIds);
  });

  await test.step('AC-8, AC-26, AC-4. the same lines as a regular chunk: no duplicate calls or spans, every row confirmed without a highlight, the notice gone; the total equals telemetry_cost', async () => {
    await clearNewRows(page);
    await uploadOtelChunk(api, key.key, live, allLines, queue);
    await waitForOtelProjected(db, live);
    const snap = await sessionOtel(owner, repoId, live);
    expect(snap.calls).toHaveLength(5);
    expect(snap.spans).toHaveLength(6);
    expect(snap.calls.every((c) => c.confirmed)).toBe(true);
    expect(snap.spans.every((x) => x.confirmed)).toBe(true);
    expect(snap.status.realtime.unconfirmedCalls).toBe(0);
    expect(Number(snap.kpis!.totalCostUsdMicros)).toBe(turn.totalMicros);
    expect(Number(snap.kpis!.totalCostUsdMicros)).toBe(await telemetryCost(db, live));

    await expect(page.getByTestId('otel-notice-unconfirmed')).toHaveCount(0, { timeout: 15_000 });
    await expect(row(page, `${tag}l1`)).not.toHaveAttribute('data-unconfirmed', 'true');
    await expect(page.locator('[data-testid="otel-waterfall-row"][data-unconfirmed="true"]')).toHaveCount(0);
    expect(await newRows(page), 'a confirm is never highlighted').toEqual([]);
  });

  await test.step('AC-8. the same chunk uploaded again changes nothing: same cursor, same rows, same total', async () => {
    const before = await sessionOtel(owner, repoId, live);
    await uploadOtelChunk(api, key.key, live, allLines, queue);
    await waitForOtelProjected(db, live);
    const after = await sessionOtel(owner, repoId, live);
    expect(after.calls).toHaveLength(5);
    expect(after.spans).toHaveLength(6);
    expect(after.kpis).toEqual(before.kpis);
    const delta = await sessionOtel(owner, repoId, live, { since: before.cursor });
    expect(delta.calls).toEqual([]);
    expect(delta.spans).toEqual([]);
  });

  const gapSid = `otel01-${run}-gap`;
  const gTag = `g${run}`;
  const gTurn = otelTurn(gTag, base);
  const gsp = (name: keyof typeof gTurn.spans): OtelLine => spanLine(gapSid, gTurn.spans[name]);
  const gcall = (name: keyof typeof gTurn.calls): OtelLine => apiRequestLine(gapSid, gTurn.calls[name]);
  const g1 = [gsp('llm1'), gcall('main1')];
  const g2 = [gsp('tool'), gsp('toolExec'), gsp('suggestion'), gcall('suggestion'), gcall('title'), gcall('unknown')];
  const g3 = [gsp('llm2'), gcall('main2'), gsp('interaction')];

  await test.step('AC-26 (gap). batch 2 never arrives: batch 3 after batch 1 marks a gap; the tab shows the gap notice', async () => {
    await uploadTranscript(api, key.key, { sessionId: gapSid, prompt: `gap session ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: gTurn.transcriptRequestIds }, queue);
    await sendRealtime(api, key.key, { sessionId: gapSid, receiverId: `rcv-g-${run}`, batchSeq: 1, lines: g1 });
    await sendRealtime(api, key.key, { sessionId: gapSid, receiverId: `rcv-g-${run}`, batchSeq: 3, lines: g3 });
    expect((await sessionOtel(owner, repoId, gapSid)).status.realtime.gap).toBe(true);
    await openSession(page, owner, repoId, gapSid, { tab: 'otel' });
    // The SPA's session list was loaded before this session existed.
    await page.reload();
    await expect(page.getByTestId('otel-notice-gap')).toContainText('Some realtime data was missed');
    await expect(row(page, `${gTag}t1`)).toHaveCount(0);
  });

  await test.step('AC-26 (fill). the regular chunk fills the gap: the «Filled N calls / M spans» notice, a complete waterfall, totals = telemetry_cost', async () => {
    await uploadOtelChunk(api, key.key, gapSid, [...g1, ...g2, ...g3], queue);
    await waitForOtelProjected(db, gapSid);
    await expect(page.getByTestId('otel-notice-filled')).toContainText('Filled 3 calls / 3 spans from the regular upload', { timeout: 15_000 });
    await expect(row(page, `${gTag}t1`)).toBeVisible();
    await expect(row(page, `${gTag}x1`)).toBeVisible();
    await expect(row(page, `${gTag}l3`)).toBeVisible();
    const snap = await sessionOtel(owner, repoId, gapSid);
    expect(snap.calls).toHaveLength(5);
    expect(snap.spans).toHaveLength(6);
    expect(Number(snap.kpis!.totalCostUsdMicros)).toBe(gTurn.totalMicros);
    expect(Number(snap.kpis!.totalCostUsdMicros)).toBe(await telemetryCost(db, gapSid));
  });

  /** Puts the last OTEL data of these roots 11 minutes back, past OTEL_SESSION_ENDED_MS. */
  const ageRoots = async (sids: string[]): Promise<void> => {
    await db.query(
      `UPDATE otel_session_state SET rt_last_at = now() - interval '11 minutes'
        WHERE session_id IN (SELECT id FROM sessions WHERE session_id = ANY($1::text[]))`,
      [sids],
    );
  };

  await test.step('DD-5 (idle root). OTEL data that came after the last transcript is finalised once the session has been quiet for 10 minutes; a session whose transcript has no request ids stays provisional', async () => {
    const send = async (name: string, withRequestIds: boolean): Promise<string> => {
      const sid = `otel01-${run}-${name}`;
      const t = otelTurn(`${name}${run}`, base);
      await uploadTranscript(
        api,
        key.key,
        { sessionId: sid, prompt: `${name} session ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: withRequestIds ? t.transcriptRequestIds : [] },
        queue,
      );
      await sendRealtime(api, key.key, { sessionId: sid, receiverId: `rcv-${name}-${run}`, batchSeq: 1, lines: [apiRequestLine(sid, t.calls.main1)] });
      await waitForOtelProjected(db, sid);
      expect((await sessionOtel(owner, repoId, sid)).calls.map((c) => c.provisional), `${name}: provisional before the quiet time`).toEqual([true]);
      return sid;
    };
    const noIds = await send('idlenoids', false);
    const withIds = await send('idleids', true);
    await ageRoots([noIds, withIds]);
    await expect
      .poll(async () => (await sessionOtel(owner, repoId, withIds)).calls.map((c) => c.provisional), {
        message: 'the projection tick finalises the idle root',
        timeout: 20_000,
      })
      .toEqual([false]);
    expect((await sessionOtel(owner, repoId, noIds)).calls.map((c) => c.provisional)).toEqual([true]);

    // The waiting session is not given up: its request ids arrive, then one more late OTEL call.
    const late = otelTurn(`idlenoids${run}`, base);
    await uploadTranscript(
      api,
      key.key,
      { sessionId: noIds, prompt: `idlenoids session ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: late.transcriptRequestIds },
      queue,
    );
    const provisionalOfNoIds = async (): Promise<boolean[]> => (await sessionOtel(owner, repoId, noIds)).calls.map((c) => c.provisional).sort();
    await expect.poll(provisionalOfNoIds, { message: 'the transcript with request ids finalises the waiting session', timeout: 20_000 }).toEqual([false]);
    await sendRealtime(api, key.key, { sessionId: noIds, receiverId: `rcv-idlenoids-${run}`, batchSeq: 2, lines: [apiRequestLine(noIds, late.calls.main2)] });
    await waitForOtelProjected(db, noIds);
    expect(await provisionalOfNoIds(), 'the late call is provisional').toEqual([false, true]);
    await ageRoots([noIds]);
    await expect.poll(provisionalOfNoIds, { message: 'the tick finalises the late call too', timeout: 20_000 }).toEqual([false, false]);
  });

  await test.step('FR-2 (2026-12-29 profiling-findings-fix). an idle root without request ids of its own waits; a sub-agent that has them joins its tree later by an upload with an unchanged body (skipped), and the root is finalised', async () => {
    const parent = `otel01-${run}-idleparent`;
    const agent = `otel01-${run}-idleagent`;
    const control = `otel01-${run}-idlecontrol`;
    const t = otelTurn(`idlepar${run}`, base);
    const c = otelTurn(`idlectl${run}`, base);
    // Without an artisyn log: the edit revision of the tree stays the same, so the second upload of
    // the sub-agent is skipped and queues no reclassification — only the idle step can finalise.
    const spec = (sessionId: string, requestIds: string[]): TranscriptSpec => ({ sessionId, prompt: `${sessionId} prompt`, repoUrls: [], branch: null, at: base, requestIds });
    await uploadTranscript(api, key.key, spec(parent, []), queue, 'claude');
    await uploadTranscript(api, key.key, spec(control, c.transcriptRequestIds), queue, 'claude');
    // The sub-agent's transcript records the request of the root's OTEL call; no parent link yet.
    const agentBody = transcriptBodies(spec(agent, t.transcriptRequestIds)).claude;
    const uploadAgent = async (link: Record<string, string>): Promise<void> => {
      const res = await postLogs(api, key.key, { sessionId: agent, type: 'claude-subagent', ...link }, agentBody);
      expect(res.status(), await res.text()).toBe(201);
      await waitForQueueIdle(db, owner.id);
    };
    await uploadAgent({});
    await sendRealtime(api, key.key, { sessionId: parent, receiverId: `rcv-idlepar-${run}`, batchSeq: 1, lines: [apiRequestLine(parent, t.calls.main1)] });
    await sendRealtime(api, key.key, { sessionId: control, receiverId: `rcv-idlectl-${run}`, batchSeq: 1, lines: [apiRequestLine(control, c.calls.main1)] });
    for (const s of [parent, control, agent]) await waitForOtelProjected(db, s);
    const callsOf = async (s: string) =>
      (
        await db.query<{ provisional: boolean; structure: string }>(
          'SELECT c.provisional, c.structure FROM otel_calls c JOIN sessions s ON s.id = c.session_id WHERE s.session_id = $1',
          [s],
        )
      ).rows;

    await ageRoots([parent, control]);
    await expect
      .poll(() => callsOf(control), { message: 'the idle step ran: it finalised the control root', timeout: 20_000 })
      .toEqual([{ provisional: false, structure: 'main' }]);
    expect(await callsOf(parent), 'no request id in the tree yet').toEqual([{ provisional: true, structure: 'main' }]);

    await uploadAgent({ parentSessionId: parent });
    await expect.poll(() => measurementOutcomes(db, agent), 'the second upload has the same body').toEqual(['success', 'skipped']);
    await expect
      .poll(() => callsOf(parent), { message: 'the idle step finds the root again after the late link', timeout: 20_000 })
      .toEqual([{ provisional: false, structure: 'subagent' }]);
  });

  await test.step('FR-2 (2026-12-29 profiling-findings-fix). 55 idle roots, more than one batch of the idle step (OTEL_RECLASS_BATCH = 50): all of them are finalised', async () => {
    const many = Array.from({ length: 55 }, (_, n) => ({ sid: `otel01-${run}-many${n}`, turn: otelTurn(`m${n}${run}`, base) }));
    for (let from = 0; from < many.length; from += 11) {
      const part = many.slice(from, from + 11);
      await Promise.all(
        part.map(async ({ sid, turn: t }) => {
          const { claude } = transcriptBodies({ sessionId: sid, prompt: `many ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: t.transcriptRequestIds });
          expect((await postLogs(api, key.key, { sessionId: sid, type: 'claude' }, claude)).status()).toBe(201);
        }),
      );
      await waitForQueueIdle(db, owner.id);
      // Batch 1 of each root after its transcript: the call is newer than the transcript covers.
      await Promise.all(
        part.map(({ sid, turn: t }) => sendRealtime(api, key.key, { sessionId: sid, receiverId: `rcv-${sid}`, batchSeq: 1, lines: [apiRequestLine(sid, t.calls.main1)] })),
      );
    }
    const sids = many.map((m) => m.sid);
    const count = async (sql: string): Promise<number> => Number((await db.query<{ n: string }>(sql, [sids])).rows[0].n);
    const queued = () =>
      count('SELECT count(*) AS n FROM otel_reclass_queue q JOIN sessions s ON s.id = q.session_id WHERE s.session_id = ANY($1::text[])');
    const provisional = () =>
      count(
        `SELECT count(*) AS n FROM otel_calls c JOIN otel_session_state st ON st.session_id = c.session_id JOIN sessions s ON s.id = c.session_id
          WHERE s.session_id = ANY($1::text[]) AND c.provisional AND st.has_provisional`,
      );
    await expect.poll(queued, { message: 'the reclassifications of the transcripts are drained', timeout: 30_000 }).toBe(0);
    expect(await provisional(), 'every root waits for the idle step').toBe(many.length);
    await ageRoots(sids);
    await expect.poll(provisional, { message: 'all roots are finalised', timeout: 30_000 }).toBe(0);
  });

  await test.step('FR-3 (2026-12-29 profiling-findings-fix). a chunk with a record without request_id sent twice counts once: one chunk row, the same call keys (sha256 of the chunk + line number), the same cost', async () => {
    const sid = `otel01-${run}-twice`;
    const t = otelTurn(`tw${run}`, base);
    const lines = [apiRequestLine(sid, t.calls.main1), apiRequestLine(sid, t.calls.title), apiRequestLine(sid, t.calls.main2)];
    const cost = micros(t.calls.main1.costUsd) + micros(t.calls.title.costUsd) + micros(t.calls.main2.costUsd);
    const chunkKey = createHash('sha256').update(JSON.stringify(lines)).digest('hex');
    await uploadTranscript(api, key.key, { sessionId: sid, prompt: `twice ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: t.transcriptRequestIds }, queue);
    const stored = async () => {
      const { rows } = await db.query<{ chunks: string[]; keys: string[]; calls: string[] }>(
        `SELECT (SELECT array_agg(chunk_key::text) FROM logs_otel WHERE session_id = s.id) AS chunks,
                (SELECT array_agg(call_key::text ORDER BY id) FROM otel_api_calls WHERE session_id = s.id) AS keys,
                (SELECT array_agg(call_key::text ORDER BY event_time) FROM otel_calls WHERE session_id = s.id) AS calls
           FROM sessions s WHERE s.session_id = $1`,
        [sid],
      );
      return rows[0];
    };
    let first: Awaited<ReturnType<typeof stored>> | undefined;
    for (const round of ['first upload', 'second upload']) {
      await uploadOtelChunk(api, key.key, sid, lines, queue);
      await waitForOtelProjected(db, sid);
      const now = await stored();
      expect(now.chunks, round).toEqual([chunkKey]);
      expect([...now.keys].sort(), `${round}: line 2 has no request id`).toEqual([`${chunkKey}:2`, ...t.transcriptRequestIds].sort());
      expect(now.calls, round).toHaveLength(3);
      if (first) expect(now, 'the second upload changes no key').toEqual(first);
      first = now;
      expect(await telemetryCost(db, sid), round).toBe(cost);
      const snap = await sessionOtel(owner, repoId, sid);
      expect(snap.calls, round).toHaveLength(3);
      expect(Number(snap.kpis!.totalCostUsdMicros), round).toBe(cost);
    }
  });

  await test.step('FR-10 (2026-12-29 profiling-findings-fix). two chunks of one root in one tick: an overlapping call counts once, the newer account value of the first chunk stays, the tag of the second arrives, seq grows per chunk and since= returns the new calls; then with the totals row missing and an unchanged first chunk the totals are rebuilt', async () => {
    const sid = `otel01-${run}-onetick`;
    const calls = [1, 2, 3, 4, 5].map((n) => ({
      requestId: `ot${run}-req-${n}`,
      querySource: 'repl_main_thread',
      model: MODEL_A,
      at: plus(base, n * 10),
      costUsd: n / 100,
      input: n * 100,
      output: n * 10,
    }));
    const req = (n: number) => calls[n - 1].requestId;
    const line = (n: number, resourceAttributes: Record<string, string> = {}, at = calls[n - 1].at) =>
      apiRequestLine(sid, { ...calls[n - 1], at, resourceAttributes });
    const c1 = line(1, { 'anthropic.plan': 'pro' });
    // Call 2 carries the newest account value; call 4, applied after it, an older one than that but
    // newer than call 1's: a chunk applied on a stale state would let it win.
    const c2 = line(2, { 'anthropic.plan': 'max' }, plus(base, 60));
    const c3 = line(3);
    const c4 = line(4, { 'anthropic.plan': 'team', feature: 'one-tick' });
    await uploadTranscript(api, key.key, { sessionId: sid, prompt: `one tick ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds: calls.map((c) => c.requestId) }, queue);
    for (const chunk of [[c1], [c2, c3], [c3, c4], [c1, c2], [line(5)]]) await uploadOtelChunk(api, key.key, sid, chunk, queue);
    await waitForOtelProjected(db, sid);
    const chunks = await otelChunkIds(db, sid);
    expect(chunks).toHaveLength(5);

    const totals = async () => {
      const { rows } = await db.query<Record<string, unknown>>(
        `SELECT t.calls, t.cost_usd_micros::text AS cost, t.input_tokens::text AS input, t.output_tokens::text AS output,
                a.agent_key AS agent, a.calls AS "agentCalls", a.cost_usd_micros::text AS "agentCost"
           FROM sessions s JOIN otel_session_totals t ON t.session_id = s.id JOIN otel_agent_totals a ON a.session_id = s.id
          WHERE s.session_id = $1`,
        [sid],
      );
      return rows;
    };
    const totalsOf = (ns: number[]) => {
      const n = ns.reduce((a, b) => a + b, 0);
      const cost = String(micros(n / 100));
      return [{ calls: ns.length, cost, input: String(n * 100), output: String(n * 10), agent: 'main', agentCalls: ns.length, agentCost: cost }];
    };
    const seqs = async () => {
      const { rows } = await db.query<{ request_id: string; seq: string; state_seq: string }>(
        `SELECT c.request_id, c.seq, st.seq AS state_seq
           FROM otel_calls c JOIN otel_session_state st ON st.session_id = c.session_id JOIN sessions s ON s.id = c.session_id
          WHERE s.session_id = $1`,
        [sid],
      );
      return { of: new Map(rows.map((r) => [r.request_id, Number(r.seq)])), state: Number(rows[0].state_seq) };
    };
    const ids = (snap: { calls: Array<{ requestId: string | null }> }) => snap.calls.map((c) => c.requestId).sort();

    // The root as it was after its first chunk only.
    await resetOtelProjection(db, sid, [chunks[0]]);
    await waitForOtelProjected(db, sid);
    const before = await sessionOtel(owner, repoId, sid);
    expect(ids(before)).toEqual([req(1)]);
    expect(before.plan?.plan).toBe('pro');
    expect(await totals()).toEqual(totalsOf([1]));

    await unprojectOtelChunks(db, sid, [chunks[1], chunks[2]]);
    await waitForOtelProjected(db, sid);
    const after = await sessionOtel(owner, repoId, sid);
    expect(ids(after)).toEqual([1, 2, 3, 4].map(req));
    expect(Number(after.kpis!.totalCostUsdMicros)).toBe(micros(0.1));
    expect(sumMicros(after.buckets)).toBe(micros(0.1));
    expect(await totals()).toEqual(totalsOf([1, 2, 3, 4]));
    expect(after.plan?.plan, 'the newest event time wins').toBe('max');
    expect((await sessionTagDetail(owner, repoId, sid)).tags).toEqual([{ key: 'feature', value: 'one-tick', source: 'otel' }]);
    const delta = await sessionOtel(owner, repoId, sid, { since: before.cursor });
    expect(delta.full).toBe(false);
    expect(ids(delta), 'since= has every new call of both chunks once').toEqual([2, 3, 4].map(req));
    const s1 = await seqs();
    expect(s1.of.get(req(3)), 'calls 2 and 3 come from one chunk').toBe(s1.of.get(req(2)));
    expect(s1.of.get(req(4))! > s1.of.get(req(3))!, 'the next chunk has the next seq').toBe(true);
    expect(s1.state).toBe(s1.of.get(req(4)));

    // The first chunk (calls 1 and 2 again) changes nothing and rebuilds nothing; the second one
    // must still notice that the totals are missing.
    await unprojectOtelChunks(db, sid, [chunks[3], chunks[4]], { dropTotals: true });
    await waitForOtelProjected(db, sid);
    const last = await sessionOtel(owner, repoId, sid);
    expect(ids(last)).toEqual([1, 2, 3, 4, 5].map(req));
    expect(Number(last.kpis!.totalCostUsdMicros)).toBe(micros(0.15));
    expect(await totals(), 'rebuilt from all calls, not only the new one').toEqual(totalsOf([1, 2, 3, 4, 5]));
    expect(last.plan?.plan).toBe('max');
    expect(ids(await sessionOtel(owner, repoId, sid, { since: after.cursor }))).toEqual([req(5)]);
    const s2 = await seqs();
    expect(s2.of.get(req(5))).toBe(s2.state);
    expect(s2.state > s1.state, 'seq grew').toBe(true);
  });

  await test.step('FR-10b. with a mocked clock, OTEL_IDLE_STOP_MS (10 min) without input pauses the indicator («idle»)', async () => {
    const fresh = await page.context().newPage();
    await fresh.clock.install();
    await fresh.goto(`/#/repos/${repoId}?session=${encodeURIComponent(live)}&tab=otel`);
    const indicator = fresh.getByTestId('otel-live-indicator');
    await expect(indicator).toHaveAttribute('data-state', 'live', { timeout: 20_000 });
    await fresh.clock.fastForward('10:30');
    await expect(indicator).toHaveAttribute('data-state', 'idle');
    await fresh.close();
  });

  // --- Session Map (2026-11-01 session-map-tab): the legacy logs delta route, and the LIVE / Replay tab (built from the log parts) ---
  const mapSid = `otel01-${run}-map`;
  const mapSpec = (requestIds: string[]): TranscriptSpec => ({ sessionId: mapSid, prompt: `map session ${run}`, repoUrls: [repoUrl], branch: 'main', at: base, requestIds });
  const uploadClaude = async (sessionId: string, body: string): Promise<void> => {
    const res = await api.post('/api/v2/logs', {
      params: { sessionId, type: 'claude' },
      headers: { 'Content-Type': 'application/x-ndjson', 'X-API-Key': key.key },
      data: body,
    });
    expect(res.status(), `claude log of ${sessionId}: ${await res.text()}`).toBe(201);
    await waitForQueueIdle(db, owner.id);
  };
  const delta = async (sessionId: string, cursor?: string): Promise<SessionLogsDelta> => {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const res = await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/logs/delta${q}`);
    expect(res.status(), `logs delta of ${sessionId}: ${await res.text()}`).toBe(200);
    return (await res.json()) as SessionLogsDelta;
  };
  const uuids = (lines: Array<Record<string, unknown>>) => lines.map((l) => l.uuid);

  let mapCursor = '';
  await test.step('Session Map (API). the delta without a cursor is a full snapshot of a session without OTEL: both root logs, no liveness', async () => {
    await uploadTranscript(api, key.key, mapSpec([`m${run}-req-1`]), queue);
    const d = await delta(mapSid);
    if (d.reload) throw new Error('an empty cursor never answers reload');
    expect(uuids(d.rootClaudeLines)).toEqual([`${mapSid}-u0`, `${mapSid}-a0`]);
    expect(d.rootArtisynLines.length).toBeGreaterThan(0);
    expect(d).toMatchObject({ subagentAppends: [], newSubagents: [], liveness: { hasOtel: false, live: false, lastActivityAt: null } });
    expect(d.cursor).not.toBe('');
    mapCursor = d.cursor;
  });

  await test.step('Session Map (API). the hook re-uploads the transcript with one more answer: the cursor call returns exactly the new lines; an unchanged call returns no lines and workflows null', async () => {
    await uploadClaude(mapSid, transcriptBodies(mapSpec([`m${run}-req-1`, `m${run}-req-2`])).claude);
    const grown = await delta(mapSid, mapCursor);
    if (grown.reload) throw new Error('a grown log is not a rewrite');
    expect(uuids(grown.rootClaudeLines)).toEqual([`${mapSid}-u1`, `${mapSid}-a1`]);
    expect(grown.rootArtisynLines).toEqual([]);
    expect(grown.cursor).not.toBe(mapCursor);
    const same = await delta(mapSid, grown.cursor);
    expect(same).toMatchObject({ reload: false, rootArtisynLines: [], rootClaudeLines: [], subagentAppends: [], newSubagents: [], workflows: null, cursor: grown.cursor });
    mapCursor = grown.cursor;
  });

  await test.step('Session Map (API). a shortened body is a rewrite: reload', async () => {
    await uploadClaude(mapSid, transcriptBodies(mapSpec([`m${run}-req-1`])).claude);
    expect(await delta(mapSid, mapCursor)).toMatchObject({ reload: true });
  });

  await test.step('Session Map (UI). a session without OTEL opens in Replay, with no Live button', async () => {
    await openSession(page, owner, repoId, mapSid, { tab: 'session-map' });
    // The SPA's session list was loaded before this session existed.
    await page.reload();
    await expect(page.getByTestId('session-map-badge')).toContainText('Replay', { timeout: 20_000 });
    await expect(page.getByTestId('session-map-live')).toHaveCount(0);
  });

  await test.step('Session Map (UI). the live session opens LIVE following now; a new upload (one Bash call) appears without a refresh', async () => {
    await openSession(page, owner, repoId, live, { tab: 'session-map' });
    await page.reload();
    await expect(page.getByTestId('session-map-badge')).toContainText('LIVE', { timeout: 20_000 });
    await expect(page.getByTestId('session-map-live')).toBeVisible();
    await expect(page.getByTestId('session-map-counter-calls').locator('span').nth(1)).toHaveText('0');
    const now = Date.now();
    const toolId = `toolu_${tag}_map`;
    const extra = [
      {
        type: 'assistant', uuid: `${live}-a9`, parentUuid: `${live}-a1`, sessionId: live, timestamp: new Date(now - 20_000).toISOString(),
        message: { id: `msg-${tag}-map`, role: 'assistant', model: MODEL_A, usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'tool_use', id: toolId, name: 'Bash', input: { command: 'echo map' } }] },
      },
      {
        type: 'user', uuid: `${live}-u9`, parentUuid: `${live}-a9`, sessionId: live, timestamp: new Date(now - 15_000).toISOString(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: 'map' }] },
      },
    ];
    await uploadClaude(live, transcriptBodies(liveSpec).claude + extra.map((l) => JSON.stringify(l)).join('\n') + '\n');
    // SESSION_MAP_POLL_MS is 10 s: the next manifest poll sees the new claude part rev and refetches it, no reload.
    await expect(page.getByTestId('session-map-counter-calls').locator('span').nth(1)).toHaveText('1', { timeout: 25_000 });
    await expect(page.getByTestId('session-map-badge')).toContainText('LIVE');
  });

  await test.step('Session Map (UI). the OTEL state aged past OTEL_SESSION_ENDED_MS (10 min): the next poll switches the tab to Replay', async () => {
    await db.query(
      `UPDATE otel_session_state
          SET rt_last_at = rt_last_at - interval '30 minutes', chunk_last_at = chunk_last_at - interval '30 minutes'
        WHERE session_id = (SELECT id FROM sessions WHERE session_id = $1)`,
      [live],
    );
    expect(await delta(live)).toMatchObject({ reload: false, liveness: { hasOtel: true, live: false } });
    // The Map reads liveness from the parts manifest (2026-11-23 session-logs-streaming).
    const manifestRes = await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(live)}/logs/parts`);
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as { liveness: { hasOtel: boolean; live: boolean }; serverTime: string };
    expect(manifest.liveness).toMatchObject({ hasOtel: true, live: false });
    expect(Number.isNaN(Date.parse(manifest.serverTime)), 'manifest serverTime is an ISO time').toBe(false);
    await expect(page.getByTestId('session-map-badge')).toContainText('Replay', { timeout: 25_000 });
    await expect(page.getByTestId('session-map-live')).toHaveCount(0);
  });
});

// =============================================================================================
// 3. Team tab
// =============================================================================================

interface Person {
  user: ScenarioUser;
  apiKey: string;
}

test('@S-OTEL-01 team OTEL tab: two repositories, shared session counted once, restricted-team access, seven people @mode-a', async ({ api, db, users, page, stand }) => {
  test.setTimeout(360_000);
  const run = randomBytes(4).toString('hex');
  const urlA = `https://git.arrakis.test/scn/${run}/team-a`;
  const urlB = `https://git.arrakis.test/scn/${run}/team-b`;
  const base = floor5m(new Date(Date.now() - 2 * HOUR_MS));
  const person = async (label: string): Promise<Person> => {
    const user = await users.user('user', { label: `otel01-${label}` });
    return { user, apiKey: (await createApiKey(user.api)).key };
  };
  /** One session with one main call of `usd`; `urls` = the repositories its turns are in. */
  const session = async (p: Person, name: string, urls: string[], usd: number, model = MODEL_A, hookVersion?: string) => {
    const sid = `otel01-${run}-${name}`;
    const req = `${name}${run}-req`;
    await uploadTranscript(api, p.apiKey, { sessionId: sid, prompt: `${name} ${run}`, repoUrls: urls, branch: `br-${name}`, at: plus(base, 60), requestIds: [req], hookVersion }, { db, userId: p.user.id });
    await uploadOtelChunk(api, p.apiKey, sid, [apiRequestLine(sid, { requestId: req, querySource: 'repl_main_thread', model, at: plus(base, 120), costUsd: usd, input: 1000, output: 100, cacheRead: 500 })], { db, userId: p.user.id });
    await waitForOtelProjected(db, sid);
    return sid;
  };

  const owner = await person('t-owner');
  const manager = await person('t-manager');
  const member = await person('t-member');
  const trainer = await person('t-trainer');

  const { teamId, shared } = await test.step('setup: a restricted team (owner, manager, plain member, ADLC trainer), repositories A and B; sessions: owner A 0.10, owner A+B 0.20, manager B 0.30, member A 0.40', async () => {
    await session(owner, 'oa', [urlA], 0.1, MODEL_A, '2.28.0');
    const shared = await session(owner, 'oab', [urlA, urlB], 0.2, MODEL_B);
    await session(manager, 'mb', [urlB], 0.3);
    await session(member, 'pa', [urlA], 0.4);
    const teamId = await createTeam(owner.user, `OTEL team ${run}`);
    for (const p of [manager, member, trainer]) await inviteAndAccept(owner.user, p.user, teamId, 'restricted');
    await setMemberRoles(owner.user, teamId, manager.user.id, { isManager: true });
    await setMemberRoles(owner.user, teamId, trainer.user.id, { isAdlcTrainer: true });
    await addTeamRepo(owner.user, teamId, urlA);
    await addTeamRepo(owner.user, teamId, urlB);
    return { teamId, shared };
  });
  const ownerRepoA = await ownRepoId(owner.user.api, urlA);
  const ownerRepoB = await ownRepoId(owner.user.api, urlB);

  await test.step('AC-27 (API). team total = repository A + repository B − the session linked to both; People, Repositories and the cost flow reconcile with it', async () => {
    const t = await teamFacts(owner.user, teamId);
    const a = await repoFacts(owner.user, ownerRepoA, { teamId });
    const b = await repoFacts(owner.user, ownerRepoB, { teamId });
    expect(Number(a.kpis.totalCostUsdMicros)).toBe(micros(0.7));
    expect(Number(b.kpis.totalCostUsdMicros)).toBe(micros(0.5));
    expect(Number(t.kpis.totalCostUsdMicros)).toBe(micros(0.7) + micros(0.5) - micros(0.2));
    expect(t.kpis.sessions).toBe(4);
    expect(sumMicros(t.people)).toBe(micros(1.0));
    expect(t.people.map((p) => p.email).sort()).toEqual([owner, manager, member].map((p) => p.user.email).sort());
    expect(Object.fromEntries(t.repositories.map((r) => [r.repoUrl, Number(r.costUsdMicros)]))).toEqual({ [urlA]: micros(0.7), [urlB]: micros(0.5) });
    expect(sumMicros(t.flows)).toBe(micros(1.0));
    expect(t.filterOptions.people).toHaveLength(3);
    expect(shared).toBeTruthy();
  });

  await test.step('AC-28 (API). the manager sees every acknowledged member; a plain member and an ADLC trainer get 403 on the team and team-repository routes; the plain member’s personal view has their own data', async () => {
    expect((await teamFacts(manager.user, teamId)).people).toHaveLength(3);
    for (const p of [member, trainer]) {
      expect(await teamFactsStatus(p.user, teamId), p.user.email).toBe(403);
    }
    const memberRepoA = await ownRepoId(member.user.api, urlA);
    expect(await repoFactsStatus(member.user, memberRepoA, { teamId })).toBe(403);
    expect(await repoFactsStatus(trainer.user, ownerRepoA, { teamId })).toBe(403);
    const own = await repoFacts(member.user, memberRepoA);
    expect(Number(own.kpis.totalCostUsdMicros)).toBe(micros(0.4));
  });

  await test.step('AC-2 (2026-12-09, API). the manager is a co-owner: the team repository’s OTEL sessions carry every member’s first prompt and e-mail, and the owner’s session OTEL comes with span attributes and the base URL unmasked — the owner’s answer', async () => {
    const asManager = await repoFacts(manager.user, ownerRepoA, { teamId });
    const asOwner = await repoFacts(owner.user, ownerRepoA, { teamId });
    expect(asManager.sessions.length).toBeGreaterThan(0);
    for (const s of asManager.sessions) {
      expect(s.firstPrompt, s.sessionId).toBe(`${s.sessionId.slice(`otel01-${run}-`.length)} ${run}`);
      expect(s.userEmail, s.sessionId).not.toBeNull();
    }
    expect(asManager.sessions).toEqual(asOwner.sessions);
    const ownerSession = await sessionOtel(manager.user, ownerRepoA, shared, { teamId });
    expect(ownerSession.status.attributesMasked).toBe(false);
    const asOwnerSession = await sessionOtel(owner.user, ownerRepoA, shared, { teamId });
    expect(ownerSession.calls).toEqual(asOwnerSession.calls);
    expect(ownerSession.spans).toEqual(asOwnerSession.spans);
    expect(ownerSession.plan).toEqual(asOwnerSession.plan);
  });

  await test.step('AC-27 (UI). the team tab: total, three people, two repositories, the user column; the Repository / Branch switch; a People row filters and the picker keeps everyone', async () => {
    await skipNewUserNudge(page.context());
    await owner.user.signIn(page);
    await page.goto(`/#/teams/${teamId}`);
    await page.getByTestId('tab-team-otel').click();
    const tab = page.getByTestId('team-otel-tab');
    await expect(tab.getByTestId('otel-kpi-total')).toContainText(otelUsd(micros(1.0)), { timeout: 20_000 });
    await expect(tab.getByTestId('otel-person-row')).toHaveCount(3);
    await expect(tab.getByTestId('otel-repository-row')).toHaveCount(2);
    const flow = tab.getByTestId('otel-cost-flow');
    await expect(flow.locator('svg text').filter({ hasText: /^User$/ })).toHaveCount(1);
    await expect(flow.locator('svg text').filter({ hasText: /^Repository$/ })).toHaveCount(1);
    await tab.getByTestId('otel-flow-branch-switch').click();
    await expect(flow.locator('svg text').filter({ hasText: /^Repository · branch$/ })).toHaveCount(1);
    await expect(tab.getByTestId('otel-flow-branch-switch')).toHaveText('show repository');

    await tab.getByTestId('otel-person-row').filter({ hasText: member.user.email }).click();
    await expect(tab.getByTestId('otel-kpi-total')).toContainText(otelUsd(micros(0.4)));
    await expect(tab.getByTestId('otel-people-filter').locator('option')).toHaveCount(4);
    await tab.getByTestId('otel-people-filter').selectOption('');
    await expect(tab.getByTestId('otel-kpi-total')).toContainText(otelUsd(micros(1.0)));
  });

  await test.step('AC-27 (UI), visual. a Repositories row opens that repository’s OTEL tab in the team context (with the user column); the team slow banner names the 2.28.0 hook', async () => {
    const tab = page.getByTestId('team-otel-tab');
    await expect(tab.getByTestId('otel-slow-banner')).toContainText('(hook 2.28.0)');
    await tab.getByTestId('otel-repository-row').filter({ hasText: urlA }).click();
    await expect(page).toHaveURL(new RegExp(`#/teams/${teamId}/repos/\\d+\\?mtab=otel`));
    await expect(page.getByTestId('repo-otel-tab').getByTestId('otel-kpi-total')).toContainText(otelUsd(micros(0.7)), { timeout: 20_000 });
    await expect(page.getByTestId('otel-cost-flow').locator('svg text').filter({ hasText: /^User$/ })).toHaveCount(1);
  });

  await test.step('AC-28 (UI). plain member and ADLC trainer: no OTEL tab on the team page or the team repository; the direct link falls back to Sessions; the member’s personal repository OTEL tab shows their own cost', async () => {
    for (const p of [member, trainer]) {
      const ctx = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin });
      await skipNewUserNudge(ctx);
      const other = await ctx.newPage();
      await p.user.signIn(other);
      await other.goto(`/#/teams/${teamId}`);
      await expect(other.getByTestId('tab-team-members')).toBeVisible();
      await expect(other.getByTestId('tab-team-otel'), p.user.email).toHaveCount(0);
      await other.goto(`/#/teams/${teamId}/repos/${ownerRepoA}?mtab=otel`);
      await expect(other.getByTestId('tab-repo-sessions')).toBeVisible();
      await expect(other.getByTestId('tab-repo-otel')).toHaveCount(0);
      await expect(other.getByTestId('repo-otel-tab')).toHaveCount(0);
      if (p === member) {
        await other.goto(`/#/repos/${await ownRepoId(member.user.api, urlA)}?mtab=otel`);
        await expect(other.getByTestId('otel-kpi-total')).toContainText(otelUsd(micros(0.4)), { timeout: 20_000 });
      }
      await ctx.close();
    }
  });

  await test.step('team realtime: an unconfirmed realtime call of a member shows the team notice', async () => {
    const sid = `otel01-${run}-rt`;
    await uploadTranscript(api, member.apiKey, { sessionId: sid, prompt: `team realtime ${run}`, repoUrls: [urlA], branch: 'main', at: new Date(Date.now() - 120_000), requestIds: [] }, { db, userId: member.user.id });
    await sendRealtime(api, member.apiKey, {
      sessionId: sid,
      receiverId: `rcv-t-${run}`,
      batchSeq: 1,
      lines: [apiRequestLine(sid, { requestId: `rt${run}-req`, querySource: 'repl_main_thread', model: MODEL_A, at: new Date(Date.now() - 60_000), costUsd: 0.05, input: 10, output: 1 })],
    });
    expect((await teamFacts(owner.user, teamId)).realtime.unconfirmedCalls).toBe(1);
    await page.goto(`/#/teams/${teamId}`);
    await page.getByTestId('tab-team-otel').click();
    await expect(page.getByTestId('team-otel-tab').getByTestId('otel-notice-unconfirmed')).toContainText('Includes 1 call received in realtime', { timeout: 20_000 });
  });

  await test.step('seven people: the chart legend and the cost flow show the top five plus «others (2)», the People table lists all seven', async () => {
    for (const [n, usd] of [[1, 0.011], [2, 0.012], [3, 0.013], [4, 0.014]] as const) {
      const p = await person(`t-extra${n}`);
      await inviteAndAccept(owner.user, p.user, teamId, 'restricted');
      await session(p, `x${n}`, [urlA], usd);
    }
    const t = await teamFacts(owner.user, teamId);
    expect(t.people).toHaveLength(7);
    await page.goto(`/#/teams/${teamId}`);
    await page.getByTestId('tab-team-otel').click();
    const tab = page.getByTestId('team-otel-tab');
    await expect(tab.getByTestId('otel-person-row')).toHaveCount(7, { timeout: 20_000 });
    const legend = tab.getByTestId('otel-chart-legend');
    await expect(legend.getByRole('button')).toHaveCount(6);
    await expect(legend).toContainText('others (2)');
    await expect(tab.getByTestId('otel-cost-flow').locator('svg text').filter({ hasText: 'others (2)' })).toHaveCount(1);
  });

  await test.step('AC-C4 (team). a member session without OTEL (project-only): the team coverage counts it once, the team tab shows «OTEL for N of M sessions» with a plain (not clickable) project-only chip and the tile N / M', async () => {
    const before = (await teamFacts(owner.user, teamId)).coverage;
    const countOf = (c: typeof before, reason: string) => c.reasons.find((r) => r.reason === reason)?.count ?? 0;
    const sid = `otel01-${run}-team-no-otel`;
    await uploadTranscript(api, member.apiKey, {
      sessionId: sid, prompt: `team no otel ${run}`, repoUrls: [urlA], branch: 'main', at: plus(base, 90), requestIds: [`tno${run}-req`],
      otelStatus: { state: 'none', reason: 'project-only' },
    }, { db, userId: member.user.id });
    const after = (await teamFacts(owner.user, teamId)).coverage;
    expect(after.totalSessions).toBe(before.totalSessions + 1);
    expect(after.otelSessions).toBe(before.otelSessions);
    expect(countOf(after, 'project-only')).toBe(countOf(before, 'project-only') + 1);

    // The URL already shown keeps the SPA state; a reload fetches fresh facts.
    await page.goto(`/#/teams/${teamId}`);
    await page.reload();
    await page.getByTestId('tab-team-otel').click();
    const tab = page.getByTestId('team-otel-tab');
    const n = after.otelSessions;
    const m = after.totalSessions;
    await expect(tab.getByTestId('otel-coverage-text')).toHaveText(
      `OTEL for ${n} of ${m} sessions — totals and averages below cover these ${n} sessions only; the other ${m - n} are not counted as zero.`,
      { timeout: 20_000 },
    );
    const chip = tab.getByTestId('otel-coverage-chip').filter({ hasText: 'project-only' });
    await expect(chip).toHaveCount(1);
    expect(await chip.evaluate((el) => el.tagName), 'the team tab has no sessions list to filter').toBe('SPAN');
    await expect(tab.getByTestId('otel-kpi-coverage')).toContainText(`${n} / ${m}`);
  });

  await test.step('FR-12 (2026-11-24 traffic-optimization). with 200 more spans and 60 zero-cost calls in the shared session, the team OTEL answer (5-minute buckets) is gzip + Vary to a gzip client and identity (with Vary) without Accept-Encoding; the decoded JSON is identical', async () => {
    await uploadOtelChunk(api, owner.apiKey, shared, bulkOtelLines(shared, `t${run}`, floor5m(new Date(Date.now() - 6 * HOUR_MS))), { db, userId: owner.user.id });
    await waitForOtelProjected(db, shared);
    await expectJsonGzipPair(stand.url, owner.user, `/api/v1/teams/${teamId}/otel/facts?${bulkFactsQuery()}`, true);
  });

  await test.step('AC-10, AC-11, AC-13, AC-14 (2026-12-22 team-repo-tag-subset). session rules of a team repository follow tags as they arrive: only OTEL tags count, the stored match names the tags, a realtime batch with a new tag hides the session at once, and Live shows it to its owner outside the team', async () => {
    const url = `https://git.arrakis.test/scn/${run}/rules`;
    const upload = (name: string) => {
      const sid = `otel01-${run}-rules-${name}`;
      return uploadTranscript(
        api,
        member.apiKey,
        { sessionId: sid, prompt: `rules ${name} ${run}`, repoUrls: [url], branch: 'main', at: plus(new Date(), -120), requestIds: [`${sid}-req-1`] },
        { db, userId: member.user.id },
      ).then(() => sid);
    };
    const call = (sid: string, n: number, tags: Record<string, string>) =>
      apiRequestLine(sid, {
        requestId: `${sid}-req-${n}`, querySource: 'repl_main_thread', model: MODEL_A, at: plus(new Date(), -60 + n), costUsd: 0.01, input: 10, output: 1, resourceAttributes: tags,
      });
    const chunk = async (sid: string, n: number, tags: Record<string, string>) => {
      await uploadOtelChunk(api, member.apiKey, sid, [call(sid, n, tags)], { db, userId: member.user.id });
      await waitForOtelProjected(db, sid);
    };
    const live = await upload('live');
    const rulesTeam = await createTeam(owner.user, `OTEL rules ${run}`);
    await inviteAndAccept(owner.user, member.user, rulesTeam, 'restricted');
    const link = await addTeamRepo(owner.user, rulesTeam, url);
    const repoId = await ownRepoId(member.user.api, url);
    const teamList = async () => {
      const res = await owner.user.api.get(`/api/v1/repositories/${repoId}/sessions?teamId=${rulesTeam}`);
      expect(res.status()).toBe(200);
      return ((await res.json()) as Array<{ sessionId: string }>).map((s) => s.sessionId).sort();
    };
    /** The stored match rows of the team, joined to names and session ids as an analytics query does (AC-11). */
    const matches = async () =>
      (
        await db.query<{ team: string; session_id: string; expression: string; matched_tags: Array<{ key: string; value: string }>; version: string }>(
          `SELECT t.name AS team, s.session_id, r.expression, m.matched_tags, m.xmin::text AS version
             FROM team_repository_session_matches m
             JOIN team_repository_session_rules r ON r.id = m.rule_id
             JOIN team_repositories tr ON tr.id = m.team_repository_id
             JOIN teams t ON t.id = tr.team_id
             JOIN sessions s ON s.id = m.session_id
            WHERE t.id = $1
            ORDER BY s.session_id`,
          [rulesTeam],
        )
      ).rows;
    const liveTeamOf = async (user: ScenarioUser, sid: string): Promise<number | null | 'absent'> => {
      const res = await user.api.get('/api/v1/otel/live?tz=UTC');
      expect(res.status(), await res.text()).toBe(200);
      const { nodes } = (await res.json()) as { nodes: Array<{ type: string; sessionUuid: string | null; teamId: number | null }> };
      const node = nodes.find((n) => n.type === 'session' && n.sessionUuid === sid);
      return node ? node.teamId : 'absent';
    };

    // AC-14: a negated rule matches a session without the tag; there is nothing to name in the row.
    await saveSessionRules(owner.user, rulesTeam, link, 'deny', ['not env=stand']);
    const realtime = (batchSeq: number, tags: Record<string, string>) =>
      sendRealtime(api, member.apiKey, { sessionId: live, receiverId: `rcv-rules-${run}`, batchSeq, lines: [call(live, batchSeq, tags)] });
    await realtime(1, { env: 'dev' });
    const [before] = await matches();
    expect(before).toMatchObject({ session_id: live, expression: 'not env=stand', matched_tags: [] });
    expect(await teamList()).toEqual([live]);
    expect(await liveTeamOf(member.user, live)).toBe(rulesTeam);
    expect(await liveTeamOf(owner.user, live)).toBe(rulesTeam);

    // Known tags again, by both channels: the match is not even written again.
    await realtime(2, { env: 'dev' });
    await chunk(live, 3, { env: 'dev' });
    expect(await matches(), 'no new tag, no new evaluation').toEqual([before]);

    // The synchronous realtime answer already carries the change, without a recalculation (AC-13).
    await realtime(3, { env: 'stand' });
    expect(await matches()).toEqual([]);
    expect(await teamList()).toEqual([]);
    expect(await liveTeamOf(member.user, live), 'its owner sees it under "No team"').toBeNull();
    expect(await liveTeamOf(owner.user, live)).toBe('absent');

    // AC-10, AC-11: a tag that is not from OTEL never matches; `variant=*` stores the actual value.
    await saveSessionRules(owner.user, rulesTeam, link, 'allow', ['env=stand and variant=*']);
    const old = await upload('config');
    const { rows } = await db.query<{ id: number }>('SELECT id FROM sessions WHERE session_id = $1', [old]);
    for (const [key, value] of [['env', 'stand'], ['variant', 'v1']]) {
      await insertRow(db, 'session_tags', { session_id: rows[0].id, key, value, source: 'config' });
    }
    await chunk(old, 1, { feature: 'other' });
    const both = await upload('both');
    await chunk(both, 1, { env: 'stand', variant: 'v2' });
    expect(await teamList()).toEqual([old, live].sort());
    const stored = await matches();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ team: `OTEL rules ${run}`, session_id: both, expression: 'env=stand and variant=*' });
    expect([...stored[0].matched_tags].sort((a, b) => a.key.localeCompare(b.key))).toEqual([
      { key: 'env', value: 'stand' },
      { key: 'variant', value: 'v2' },
    ]);
    // The same through a recalculation of the existing sessions.
    await saveSessionRules(owner.user, rulesTeam, link, 'deny', ['env=stand']);
    expect(await teamList()).toEqual([both, live].sort());
  });
});

// =============================================================================================
// 4. Coverage: why the telemetry total is short (2026-12-10 otel-loss-waf-heal, FR-5 / FR-6 / FR-7)
// =============================================================================================
//
// Synthetic sessions of the two observed shapes, six transcript calls each (one call a minute,
// 100 000 input tokens of a seeded model at $10 / M input = $1.00 a call) and OTEL `api_request`
// records at the same times with cost_usd 1.0:
//   - shape B (OTEL started late): OTEL only for calls 5 and 6 → calls 1–4 «before OTEL start»;
//   - shape A (lost chunks): a chunk confirms calls 1–2, a realtime batch brings calls 4–5 that no
//     chunk ever confirms, calls 3 and 6 never reach OTEL, and one failed OTEL chunk is recorded;
//     its OTEL state is then aged 25 h (realtime silent, session ended) and 15 min.

/** The coverage facts route's answer (`GET …/sessions/:sessionId/otel-coverage`). */
interface CoverageAnswer {
  facts: {
    otelStartAt: string | null;
    firstTranscriptCallAt: string;
    transcriptCallsMissingFromOtel: {
      beforeOtelStart: { calls: number; costUsdMicros: string };
      afterOtelStart: { calls: number; costUsdMicros: string };
    };
    otelStartedLate: { otelStartAt: string; firstCallAt: string } | null;
    unconfirmedRealtimeCalls: { calls: number; costUsdMicros: string };
    failedOtelChunks: number;
  } | null;
}

async function otelCoverage(user: ScenarioUser, repoId: number, sessionId: string): Promise<CoverageAnswer> {
  const res = await user.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/otel-coverage`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as CoverageAnswer;
}

test('@S-OTEL-01 coverage facts, the cost hint and the stale realtime notice for shapes A and B @mode-a', async ({ api, db, users, page }) => {
  test.setTimeout(240_000);
  const run = randomBytes(4).toString('hex');
  const owner = await users.user('user', { label: 'otel01-cov' });
  const key = await createApiKey(owner.api);
  const queue = { db, userId: owner.id };
  const repoUrl = `https://git.arrakis.test/scn/${run}/otel-coverage`;
  // The `r` keeps the id from ending in `-` + 8 digits (a `-YYYYMMDD` snapshot suffix).
  const model = `scn-cov-r${run}`;
  const base = floor5m(new Date(Date.now() - 3 * HOUR_MS));
  const callAt = (i: number) => plus(base, 60 + i * 60);
  const reqId = (sid: string, i: number) => `${sid}-req-${i + 1}`;
  const otelCall = (sid: string, i: number) => apiRequestLine(sid, {
    requestId: reqId(sid, i), querySource: 'repl_main_thread', model, at: callAt(i), costUsd: 1, input: 100_000, output: 0,
  });
  /** artisyn + claude logs of six calls; the assistant line's timestamp is the call time. */
  const uploadSession = async (sid: string) => {
    const artisyn = [{ event: 'prompt_start', timestamp: base.toISOString(), session_id: sid, prompt: `coverage ${sid}`, git: { repo: repoUrl, branch: 'main' } }];
    const claude: object[] = [];
    for (let i = 0; i < 6; i += 1) {
      claude.push(
        { type: 'user', uuid: `${sid}-u${i}`, ...(i > 0 ? { parentUuid: `${sid}-a${i - 1}` } : {}), sessionId: sid, timestamp: plus(callAt(i), -10).toISOString(), message: { role: 'user', content: [{ type: 'text', text: i === 0 ? `coverage ${sid}` : `go on ${i}` }] } },
        { type: 'assistant', uuid: `${sid}-a${i}`, parentUuid: `${sid}-u${i}`, sessionId: sid, requestId: reqId(sid, i), timestamp: callAt(i).toISOString(), message: { id: `msg-${sid}-${i}`, role: 'assistant', model, usage: { input_tokens: 100_000, output_tokens: 0 }, content: [{ type: 'text', text: 'Done.' }] } },
      );
    }
    for (const [type, rows] of [['artisyn', artisyn], ['claude', claude]] as const) {
      const res = await api.post('/api/v2/logs', {
        params: { sessionId: sid, type },
        headers: { 'Content-Type': 'application/x-ndjson', 'X-API-Key': key.key },
        data: rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
      });
      expect(res.status(), `${type} of ${sid}`).toBe(201);
    }
    await waitForQueueIdle(db, owner.id);
  };
  const sb = `otel01-${run}-shape-b`;
  const sa = `otel01-${run}-shape-a`;
  /** The session's mismatch flag and the two totals, as the sessions list carries them. */
  const breakdown = async (repoId: number, sid: string) => {
    const list = (await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions`)).json()) as Array<{
      sessionId: string;
      costBreakdown: { calculatedCost: number | null; telemetryCost: number | null; mismatch: boolean } | null;
    }>;
    return list.find((r) => r.sessionId === sid)?.costBreakdown ?? null;
  };

  const repoId = await test.step('setup: a model priced at $10 / M input tokens; shape B (OTEL for calls 5–6 only) and shape A (chunk for 1–2, realtime-only 4–5, a recorded failed chunk)', async () => {
    await insertRow(db, 'model_pricing', {
      model_id: model, price_in: 10, price_out: 10, price_cache_r: 1, price_cache_w: 10, price_cache_w_5m: 10, price_cache_w_1h: 10,
      price_web_search: 0.01, effective_from: new Date(Date.now() - 30 * 24 * HOUR_MS).toISOString().slice(0, 10), source: 'anthropic',
    });
    await uploadSession(sb);
    await uploadOtelChunk(api, key.key, sb, [otelCall(sb, 4), otelCall(sb, 5)], queue);
    await waitForOtelProjected(db, sb);

    await uploadSession(sa);
    await uploadOtelChunk(api, key.key, sa, [otelCall(sa, 0), otelCall(sa, 1)], queue);
    await waitForOtelProjected(db, sa);
    await sendRealtime(api, key.key, { sessionId: sa, receiverId: `rcv-${run}`, batchSeq: 1, lines: [otelCall(sa, 3), otelCall(sa, 4)] });
    await insertRow(db, 'otel_failed_chunks', { queue_row_id: 900_000_000 + Math.floor(Math.random() * 1_000_000), user_id: owner.id, session_id: sa, reason: 'ingest-error', detail: 'Malformed NDJSON: scenario' });
    return ownRepoId(owner.api, repoUrl);
  });

  await test.step('FR-5 (shape B). the coverage route: four calls ($4) before the OTEL start, otelStartedLate with both times, nothing after, no unconfirmed calls, no failed chunks', async () => {
    const { facts } = await otelCoverage(owner, repoId, sb);
    expect(facts).toEqual({
      otelStartAt: callAt(4).toISOString(),
      firstTranscriptCallAt: callAt(0).toISOString(),
      transcriptCallsMissingFromOtel: {
        beforeOtelStart: { calls: 4, costUsdMicros: '4000000' },
        afterOtelStart: { calls: 0, costUsdMicros: '0' },
      },
      otelStartedLate: { otelStartAt: callAt(4).toISOString(), firstCallAt: callAt(0).toISOString() },
      unconfirmedRealtimeCalls: { calls: 0, costUsdMicros: '0' },
      failedOtelChunks: 0,
    });
  });

  await test.step('FR-5 (shape A). four calls missing after the OTEL start — two of them the unconfirmed realtime ones — and one failed chunk; no «started late» claim', async () => {
    const { facts } = await otelCoverage(owner, repoId, sa);
    expect(facts).toEqual({
      otelStartAt: callAt(0).toISOString(),
      firstTranscriptCallAt: callAt(0).toISOString(),
      transcriptCallsMissingFromOtel: {
        beforeOtelStart: { calls: 0, costUsdMicros: '0' },
        afterOtelStart: { calls: 4, costUsdMicros: '4000000' },
      },
      otelStartedLate: null,
      unconfirmedRealtimeCalls: { calls: 2, costUsdMicros: '2000000' },
      failedOtelChunks: 1,
    });
  });

  await test.step('FR-5. a tree with a NULL call time (a row of an older server) has no facts', async () => {
    await db.query(
      `UPDATE session_request_ids SET call_at = NULL
        WHERE request_id = $1 AND session_id = (SELECT id FROM sessions WHERE session_id = $2)`,
      [reqId(sb, 0), sb],
    );
    expect((await otelCoverage(owner, repoId, sb)).facts).toBeNull();
    await db.query(
      `UPDATE session_request_ids SET call_at = $1
        WHERE request_id = $2 AND session_id = (SELECT id FROM sessions WHERE session_id = $3)`,
      [callAt(0).toISOString(), reqId(sb, 0), sb],
    );
    expect((await otelCoverage(owner, repoId, sb)).facts?.otelStartedLate).not.toBeNull();
  });

  await test.step('FR-6 (shape B). Info tab: the one-line summary names the late start and the missing calls; the hint lists the reason with its fix and the green verdict ($2 + $4 = $6)', async () => {
    await expect.poll(async () => (await breakdown(repoId, sb))?.mismatch, { timeout: 15_000 }).toBe(true);
    expect(await breakdown(repoId, sb)).toMatchObject({ calculatedCost: 6, telemetryCost: 2 });
    await openSession(page, owner, repoId, sb, { tab: 'info' });
    await expect(page.getByTestId('cost-coverage-summary')).toHaveText('Telemetry incomplete: OTEL started 4 min late · 4 calls ($4.0000) not in telemetry');
    await page.getByTestId('cost-mismatch-note').first().hover();
    const hint = page.getByTestId('cost-mismatch-note-hint');
    await expect(hint).toContainText('Claude Code reported $2.0000, Log Hub computed $6.0000.');
    await expect(hint.getByTestId('cost-coverage-reason-started-late')).toContainText('4 min after the session; 4 calls ($4.0000) before that are not in telemetry.');
    await expect(hint.getByTestId('cost-coverage-reason-started-late')).toContainText('Set up OTEL before starting a session.');
    await expect(hint.getByTestId('cost-coverage-verdict')).toHaveText('The missing calls explain the difference — trust the calculated cost.');
  });

  const saRoot = async () => (await db.query<{ id: number }>('SELECT id FROM sessions WHERE session_id = $1', [sa])).rows[0].id;

  await test.step('FR-6 (shape A). Info tab: the missing, unconfirmed and failed-chunk reasons with numbers and the hook fix once', async () => {
    // Ended (so the summary is stable) but not stale yet.
    await db.query("UPDATE otel_session_state SET rt_last_at = now() - interval '15 minutes', chunk_last_at = now() - interval '20 minutes' WHERE session_id = $1", [await saRoot()]);
    await expect.poll(async () => (await breakdown(repoId, sa))?.mismatch, { timeout: 15_000 }).toBe(true);
    await openSession(page, owner, repoId, sa, { tab: 'info' });
    await expect(page.getByTestId('cost-coverage-summary')).toHaveText(/^Telemetry incomplete: 4 calls \(\$4\.0000\) not in telemetry · 1 OTEL chunk failed$/);
    await page.getByTestId('cost-mismatch-note').first().hover();
    const hint = page.getByTestId('cost-mismatch-note-hint');
    await expect(hint.getByTestId('cost-coverage-reason-missing-after')).toContainText('2 calls ($2.0000) after OTEL started are missing from telemetry.');
    await expect(hint.getByTestId('cost-coverage-reason-unconfirmed')).toContainText('2 realtime calls ($2.0000) were never confirmed by a chunk.');
    await expect(hint.getByTestId('cost-coverage-reason-failed-chunks')).toContainText(/1 OTEL chunk failed to upload\.\s*Check the hook's failed uploads \(hook status\)\./);
    await expect(hint.getByText("Check the hook's failed uploads (hook status).")).toHaveCount(1);
  });

  await test.step('FR-7. an ended session idle for 15 min still says «not yet confirmed»; once realtime has been silent over 24 h the notice says the calls ($2.00) arrived only in realtime; the session route carries unconfirmedCostUsdMicros', async () => {
    const snap = await sessionOtel(owner, repoId, sa);
    expect(snap.status.realtime).toMatchObject({ active: false, unconfirmedCalls: 2, unconfirmedCostUsdMicros: '2000000' });
    await openSession(page, owner, repoId, sa, { tab: 'otel' });
    const notice = page.getByTestId('otel-notice-unconfirmed');
    await expect(notice).toContainText('Includes 2 calls received in realtime and not yet confirmed');

    await db.query("UPDATE otel_session_state SET rt_last_at = now() - interval '25 hours', chunk_last_at = now() - interval '26 hours' WHERE session_id = $1", [await saRoot()]);
    await page.reload();
    await expect(notice).toContainText("2 calls ($2.00) arrived only in realtime and have not been delivered by the hook's regular upload so far");
    await expect(notice).toContainText('Realtime has been silent for over 24 h.');
    await expect(notice).not.toContainText('not yet confirmed');
  });
});
