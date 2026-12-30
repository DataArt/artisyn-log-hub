// S-PROF-01. The profiling mode finds heavy operations and shows them to an admin
// (docs/tasks/*/2026-12-29-heavy-op-profiling-mode; mode A).
//
// It also guards the probe itself: the probe patches the server's own classes by name inside the
// built bundle, so a renamed job method or a changed bundle loader silently switches a part of it
// off. Step 2 names every part that was not found and every unit that did not run; what must be
// there is listed in server/profiling/units.cjs. Run it on the built stand (not --dev) for that.
//
// A stand of its own (helpers/own-stand.ts), with LOGHUB_PROFILING=1 and two cluster workers.
// `@serial` because it starts a server twice.
//
// Covered elsewhere: the rules and the merge (algorithm profiling-findings), the answers with the
// mode off (contract family f01, S-PLAT-01 step 12).
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import type { Request } from '@playwright/test';
import { expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { ownStandTest } from '../helpers/own-stand';
import { ownRepoId, uploadPromptSession } from '../helpers/prompt-session';
import { openSession, selectSessionTab } from '../helpers/session-view';
import { addTeamRepo, browserAs, createTeam } from '../helpers/teams';
import { scaled } from '../../timeout-scale';
import type { ProfilingFinding } from '../../../client/src/models/profiling';
import type { UnitEvidence } from '../../../server/profiling/rules.cjs';
import { EXPECTED_UNITS } from '../../../server/profiling/units.cjs';

const TAB_SUMMARY = '/api/v1/perf/tab-summary';
const ADMIN_PROFILING = '/api/v1/admin/profiling';
/** The probe writes its findings once a minute. */
const FINDINGS_TIMEOUT_MS = scaled(90_000);

const test = ownStandTest('a', { LOGHUB_PROFILING: '1', CLUSTER_MODE: 'primary', LOGHUB_WORKERS: '2' });

/** The lists that the left menu and Home share, sorted. */
const LIST_ROUTES = ['GET /api/v1/repositories', 'GET /api/v1/teams', 'GET /api/v1/teams/:teamId/repositories'];

/** The body of `POST /api/v1/perf/tab-summary`. */
interface TabSummary {
  records: Array<{ tab: string; requests: Array<{ route: string; repeats: number }> }>;
}

/** Empty for the beacon of a page that is left: Playwright does not see its body. */
const recordsOf = (request: Request): TabSummary['records'] => {
  const body: TabSummary | null = request.postDataJSON();
  return body?.records ?? [];
};

/** The page load of step 5, by its two identical requests. */
const isForcedPageLoad = ({ tab, requests }: TabSummary['records'][number]) =>
  tab === 'page-load' && requests.some(({ route, repeats }) => route === 'GET /api/v1/auth/config' && repeats === 2);

/** A line of `units-<date>-<instance>.jsonl`. */
type UnitLine = { time: string } & (({ unit: string } & UnitEvidence) | { missing: string });

/** The day `days` ago as in the names of the probe's files (local time). */
function dayAgo(days: number): string {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
}

test('@S-PROF-01 profiling mode: units, findings, the admin tab, refusals and retention @mode-a @serial', async ({
  ownStand,
  api,
  db,
  users,
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const run = randomBytes(4).toString('hex');
  const perfDir = path.join(ownStand.runDir, 'logs', 'perf');
  const filesOf = (prefix: string) => fs.readdirSync(perfDir).filter((name) => name.startsWith(`${prefix}-`));

  const unitLines = (): UnitLine[] => {
    if (!fs.existsSync(perfDir)) return [];
    return filesOf('units').flatMap((name) => {
      // The text after the last line end may be a line that is being written.
      const lines = fs.readFileSync(path.join(perfDir, name), 'utf8').split('\n').slice(0, -1);
      return lines.map((line): UnitLine => JSON.parse(line));
    });
  };
  /** The recorded runs of a unit: one per worker and day. */
  const runsOf = (unit: string) => unitLines().flatMap((line) => ('unit' in line && line.unit === unit ? [line] : []));

  const admin = await users.user('admin', { label: 'prof-admin' });
  const owner = await users.user('user', { label: 'prof-owner' });
  const sessionId = `prof-${run}`;
  const repoUrl = `https://git.arrakis.test/scn/${run}/profiled`;

  await test.step('1. The page carries the browser probe first in <head>, and an API answer names its route', async () => {
    const index = await api.get('/');
    expect(index.status()).toBe(200);
    expect(await index.text()).toMatch(/<head>\s*<script src="\/profiling\/tab-probe\.js"><\/script>/);
    expect(index.headers()['content-encoding']).toBeUndefined();
    expect(index.headers()['cache-control']).toContain('no-store');
    expect((await api.get('/profiling/tab-probe.js')).status()).toBe(200);
    const { key } = await createApiKey(owner.api);
    await uploadPromptSession(api, key, { sessionId, prompt: `profiled ${run}`, repoUrl }, { db, userId: owner.id });
    const repoId = await ownRepoId(owner.api, repoUrl);
    const sessions = await owner.api.get(`/api/v1/repositories/${repoId}/sessions`);
    expect(sessions.status()).toBe(200);
    expect(sessions.headers()['x-loghub-route']).toBe('/api/v1/repositories/:repoId/sessions');
  });

  await test.step('2. Session tabs opened; two identical requests and two walks forced on Info; nothing is missing and every expected unit ran', async () => {
    const repoId = await ownRepoId(owner.api, repoUrl);
    await openSession(page, owner, repoId, sessionId);
    await expect(page.getByTestId('tab-session-summary')).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect.poll(() => runsOf('tab page-load').length, { message: 'the page load', timeout: scaled(30_000) }).toBeGreaterThan(0);
    await selectSessionTab(page, 'logs');
    await expect.poll(() => runsOf('tab logs').length, { message: 'the Logs tab', timeout: scaled(30_000) }).toBeGreaterThan(0);
    // The page load took the first Summary in, so it is opened again.
    await selectSessionTab(page, 'summary');
    await expect.poll(() => runsOf('tab summary').length, { message: 'the Summary tab', timeout: scaled(30_000) }).toBeGreaterThan(0);

    const recorded = page.waitForRequest((r) => r.url().endsWith(TAB_SUMMARY) && (r.postData() ?? '').includes('"tab":"info"'), {
      timeout: scaled(30_000),
    });
    await selectSessionTab(page, 'info');
    await page.evaluate(async () => {
      const probe: unknown = Reflect.get(window, '__loghubTabProbe');
      if (typeof probe !== 'object' || probe === null) throw new Error('the page has no browser probe');
      const walk: unknown = Reflect.get(probe, 'walk');
      if (typeof walk !== 'function') throw new Error('the browser probe has no walk()');
      const lines: object[] = [];
      walk(lines);
      walk(lines);
      await Promise.all([fetch('/api/v1/auth/config?probe=1'), fetch('/api/v1/auth/config?probe=1')]);
    });
    await recorded;

    // One list, so that a failure names every broken part at once.
    const broken = () => {
      const lines = unitLines();
      const ran = new Set(lines.flatMap((line) => ('unit' in line ? [line.unit] : [])));
      return [
        ...new Set(lines.flatMap((line) => ('missing' in line ? [`not patched: ${line.missing}`] : []))),
        ...EXPECTED_UNITS.filter((unit) => !ran.has(unit)).map((unit) => `did not run: ${unit}`),
      ];
    };
    await expect
      .poll(broken, {
        message: 'parts of the server the probe did not find (server/profiling/units.cjs), and expected units without a run',
        timeout: scaled(60_000),
      })
      .toEqual([]);
  });

  await test.step('3. An API call, an upload and the ticks have their counts, from both workers', async () => {
    const [sessionList] = runsOf('api GET /api/v1/repositories/:repoId/sessions');
    expect(sessionList.sql?.some(({ shape, count }) => /^SELECT\b.*\bsessions\b/i.test(shape) && count > 0), 'SQL of the session list').toBe(true);
    expect(sessionList.dbMs, 'database time of the session list').toBeGreaterThan(0);
    expect(sessionList.cpuMs, 'CPU time of the session list').toBeGreaterThan(0);

    const [upload] = runsOf('upload claude');
    expect(upload.sql?.some(({ shape }) => /\bINSERT INTO\b/i.test(shape)), 'SQL of the upload').toBe(true);
    expect(upload.files?.some(({ role, passes }) => role === 'staged-upload' && passes >= 1), `files of the upload: ${JSON.stringify(upload.files)}`).toBe(true);

    for (const job of ['upload-queue-tick', 'otel-projection-tick']) {
      const runs = runsOf(`job ${job}`);
      expect(runs.some(({ sql = [] }) => sql.some(({ count }) => count > 0)), `SQL of ${job}`).toBe(true);
    }
    expect(filesOf('units').map((name) => /-(\d+)\.jsonl$/.exec(name)?.[1]).sort()).toEqual(expect.arrayContaining(['0', '1']));
  });

  await test.step('4. tab-summary: 401 without a login, 400 for a bad body, 413 over 16 KB; unknown fields and routes with an id are dropped', async () => {
    const record = { tab: 'scn-check', requests: [], walks: 0 };
    expect((await api.post(TAB_SUMMARY, { data: { records: [record] } })).status()).toBe(401);
    const bad: Array<[string, object]> = [
      ['no records', {}],
      ['a bad tab id', { records: [{ ...record, tab: 'Not A Tab' }] }],
      ['51 records', { records: Array.from({ length: 51 }, () => record) }],
    ];
    for (const [what, data] of bad) expect((await owner.api.post(TAB_SUMMARY, { data })).status(), what).toBe(400);
    const oversized = await owner.api.post(TAB_SUMMARY, { data: { records: [record], padding: 'x'.repeat(17_000) } });
    expect(oversized.status()).toBe(413);
    expect(runsOf('tab scn-check'), 'nothing of a refused body is stored').toEqual([]);

    const secret = `leak-${run}`;
    const good = { route: 'GET /api/v1/repositories/:repoId/sessions', count: 3, repeats: 1 };
    const accepted = await owner.api.post(TAB_SUMMARY, {
      data: {
        extra: secret,
        records: [
          {
            tab: 'scn-check',
            walks: 1,
            extra: secret,
            requests: [
              { ...good, extra: secret },
              { ...good, route: 'GET /api/v1/repositories/4711/sessions' },
              { ...good, route: 'GET /api/v1/sessions/0b6f3c1e-7a52-4a0e-9a63-5d3f0c9b1a77/logs' },
              { ...good, route: `GET /elsewhere/${secret}` },
            ],
          },
        ],
      },
    });
    expect(accepted.status()).toBe(204);
    const [stored] = runsOf('tab scn-check');
    expect(stored).toEqual({ unit: 'tab scn-check', time: expect.any(String), sql: [], files: [], requests: [good], walks: 1 });
    const { findings } = await profilingState();
    for (const text of [JSON.stringify(unitLines()), JSON.stringify(findings)]) expect(text).not.toContain(secret);
  });

  async function profilingState(): Promise<{ enabled: boolean; findings: ProfilingFinding[] }> {
    const res = await admin.api.get(ADMIN_PROFILING);
    expect(res.status()).toBe(200);
    return res.json();
  }

  await test.step('5. A page load of Home asks for the repositories, the teams and the repositories of a team once', async () => {
    const teamId = await createTeam(owner, `Profiled-${run}`);
    await addTeamRepo(owner, teamId, repoUrl);
    const { context, page: home } = await browserAs(browser, ownStand.url, owner, '/#/main');
    try {
      // Home mounts after the left menu has its lists: the case that used to ask for them again.
      let lateChunks = 0;
      await home.route(/\/workspace-lazy-group[^/]*\.js$/, async (route) => {
        lateChunks++;
        await listsLoaded;
        await route.continue();
      });
      // Two identical requests in the same page load. Their finding is written together with the
      // others of this load, so once it is there, a missing one is really missing.
      await home.addInitScript(() => {
        addEventListener('DOMContentLoaded', () => {
          for (let i = 0; i < 2; i++) void fetch('/api/v1/auth/config?probe=1');
        });
      });
      const answered = (list: string) => home.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/${list}`);
      const pageLoad = home.waitForRequest(
        (r) => r.url().endsWith(TAB_SUMMARY) && recordsOf(r).some(isForcedPageLoad),
        { timeout: scaled(30_000) },
      );
      const listsLoaded = Promise.all([answered('repositories'), answered('teams')]);
      await home.reload();
      await expect(home.getByTestId(`home-repo-${await ownRepoId(owner.api, repoUrl)}`)).toBeVisible();
      expect(lateChunks, 'the code of Home was held back').toBeGreaterThan(0);

      const record = recordsOf(await pageLoad).find(isForcedPageLoad);
      expect(record?.requests.filter(({ route }) => LIST_ROUTES.includes(route)).map(({ route, repeats }) => `${route} ${repeats}`).sort()).toEqual(
        LIST_ROUTES.map((route) => `${route} 1`),
      );
      const repeated = async () =>
        (await profilingState()).findings.filter(({ rule }) => rule === 'repeated-request').map(({ fingerprint, detail }) => ({ fingerprint, detail }));
      await expect
        .poll(async () => (await repeated()).map(({ fingerprint }) => fingerprint), { timeout: FINDINGS_TIMEOUT_MS, intervals: [1_000] })
        .toContain('repeated-request|tab page-load|GET /api/v1/auth/config');
      expect((await repeated()).filter(({ detail }) => LIST_ROUTES.includes(detail))).toEqual([]);
    } finally {
      await context.close();
    }
  });

  await test.step('6. The forced requests and walks become findings', async () => {
    const forced = async () => {
      const { enabled, findings } = await profilingState();
      expect(enabled).toBe(true);
      return findings.filter(({ unit, rule }) => unit === 'tab info' && rule !== 'n-plus-one');
    };
    await expect
      .poll(async () => (await forced()).map(({ fingerprint }) => fingerprint), { timeout: FINDINGS_TIMEOUT_MS, intervals: [1_000] })
      .toEqual(expect.arrayContaining(['repeated-request|tab info|GET /api/v1/auth/config', 'repeated-walk|tab info|log-lines']));
    const found = await forced();
    const request = found.find(({ detail }) => detail === 'GET /api/v1/auth/config');
    expect(request?.example).toMatchObject({ requests: [{ route: 'GET /api/v1/auth/config', count: 2, repeats: 2 }] });
    expect(request?.count).toBe(1);
    expect(found.find(({ rule }) => rule === 'repeated-walk')?.example).toMatchObject({ walks: 2 });
  });

  await test.step('7. UI (ADMIN): Admin → Profiling shows the table; a row expands to its example; Last seen reverses the order', async () => {
    const { context, page: adminPage } = await browserAs(browser, ownStand.url, admin, '/#/admin');
    try {
      await adminPage.getByTestId('tab-admin-profiling').click();
      const panel = adminPage.getByRole('tabpanel');
      await expect(panel.getByRole('columnheader')).toHaveText(['Rule', 'Unit', 'Detail', 'First seen', 'Last seen', 'Count']);
      const row = panel
        .getByTestId('profiling-finding')
        .filter({ hasText: 'repeated-request' })
        .filter({ hasText: 'tab info' })
        .filter({ hasText: 'GET /api/v1/auth/config' });
      await expect(row).toHaveCount(1);
      await expect(panel.getByTestId('profiling-example')).toHaveCount(0);
      await row.getByRole('button').click();
      const example = panel.getByTestId('profiling-example');
      await expect(example).toContainText('Requests');
      await expect(example).toContainText('GET /api/v1/auth/config');
      await expect(example).toContainText('2×, 2 identical');
      await row.getByRole('button').click();
      await expect(example).toHaveCount(0);

      const lastSeen = panel.getByRole('columnheader', { name: 'Last seen' });
      await expect(lastSeen).toHaveAttribute('aria-sort', 'descending');
      await lastSeen.getByRole('button').click();
      await expect(lastSeen).toHaveAttribute('aria-sort', 'ascending');
    } finally {
      await context.close();
    }
  });

  await test.step('8. Another user gets 403 and is sent away from the tab; without a login 401', async () => {
    expect((await owner.api.get(ADMIN_PROFILING)).status()).toBe(403);
    expect((await api.get(ADMIN_PROFILING)).status()).toBe(401);
    await page.goto('/#/admin?tab=profiling');
    await expect(page).toHaveURL(/#\/main$/);
  });

  await test.step('9. A restart removes a file older than 14 days and keeps the younger one and the findings', async () => {
    const old = `findings-${dayAgo(16)}-0.jsonl`;
    const young = `findings-${dayAgo(13)}-0.jsonl`;
    for (const name of [old, young]) fs.writeFileSync(path.join(perfDir, name), '');
    await ownStand.restart();
    await expect.poll(() => filesOf('findings'), { timeout: scaled(15_000) }).not.toContain(old);
    expect(filesOf('findings')).toContain(young);
    const { findings } = await profilingState();
    expect(findings.map(({ fingerprint }) => fingerprint)).toContain('repeated-walk|tab info|log-lines');
  });
});
