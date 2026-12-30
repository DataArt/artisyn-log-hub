// S-REPO-16. Team-view analytics follow the team config: the file-category stats of every
// member's sessions are classified by the team's single config (the seed, then the owner's save,
// then the defaults after a `null` save), the personal view is untouched, and «Recompute all
// sessions» restores team stats (docs/qaa-overview/scenarios/02-repos-sessions.md §S-REPO-16;
// mode A).
//
// Uploads go through POST /api/v2/logs (impl-plan DD SC3) with `reads` (Read tool calls of
// `docs/guide.md` and `src/app.ts`). `db` counts stats rows, and deletes the team-scoped rows once
// to stand for the stale pre-migration state no endpoint produces (`db-seed.ts` rule).
//
// Step 6a (2026-12-29-profiling-findings-fix): the stored file counts per category, of a root and a
// sub-agent, under the team's and the personal lists — equal for every upload order, a config save and
// a re-extraction; an upload and a re-extraction give a sub-agent no team row in
// `session_cause_stats` (it has no repository link of its own; saving the team config does write one).
//
// Steps 7–11 — the OKF tab, team vs personal (2026-10-27-okf-usage-tab FR-5 / FR-17, response
// and view of 2026-11-21-okf-tab-minimal): owner and member each upload an OKF session tree
// (helpers/okf.ts, DD-36) whose snapshot has a tracked bundle `docs/kb-<run>` with one gitignored
// article (`secret.md`) and a gitignored bundle `docs/private-<run>`. The personal view counts
// both bundles and the ignored article; the team view (the repo tab and a session's OKF tab)
// drops every ignored path from the summary, the files and the bundle roots (fail-closed).
// «Recompute all sessions» refills `session_okf_access` after its rows are deleted; the bundle
// filter narrows the files and the read numbers and keeps `unitsTotal`. None of the blocks removed
// on 2026-11-21 (verdict card, KPI tiles, value signals, upkeep, thresholds) renders any more.
//
// Steps 12–13 — counting rules (2026-11-21-okf-tab-minimal FR-0): the owner uploads two trees
// against a new, well-formed bundle `docs/clean-<run>` (format 0.3) with a nested bundle: one on
// `main` with a file grep, a folder grep and a read of a `.md` outside every bundle, one on a
// feature branch whose own snapshot adds `gone.md` and reads it. Step 12 checks the response sums
// and the explorer (search row, nested root, «Not in this snapshot», never-opened files), then
// Versions / Wrong format of a clean bundle; step 13 the hot-files table (sort, index line, the
// same numbers as the explorer, the ≈ $ tooltip).
//
// Step 14 — OKF v0.3 front matter (2026-11-19): a hook 3.1.0 tree (bundle `docs/v03-<run>`,
// version 0.1, per-file `meta`): the Versions row, the five Wrong-format groups, no dot-path
// file, the 1600×1000 fit, and a recompute after the extract-version bump (4).
//
// Steps 15–17 — OKF knowledge bases outside the repository (2026-12-11 okf-external-kb-bundles,
// hook 5.0.0 `okf-external-snapshot` lines): a session reads a sibling KB `/work/team-kb-<run>`
// with Read, Bash `cat`, PowerShell `Get-Content` and a sub-agent, and a gitignored sibling KB;
// both show in the session and repository tabs (personal), the gitignored one leaves no trace in
// the team view. Step 16 the binding lifecycle (one snapshot row per key after content changes,
// a malformed line skipped, session delete purges), step 17 the scope (the KB's own repository
// shows no reads of the other repository's session).
//
// Step 18 — Delete repository (Settings › Maintenance, personal view only): the member deletes
// their row of the shared URL through the UI (typed «confirm»); only the member's sessions go, the
// owner's repository, sessions and the team link stay. Then the owner — the last user of the URL —
// deletes it over the API and the whole repository goes with its team link.
//
// Replaces: none (2026-10-16-team-vs-personal-config).
import { randomBytes } from 'crypto';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import {
  expectOkfTreeFits,
  expectOkfViewFits,
  okfSessionTree,
  uploadOkfSessionTree,
  type OkfAction,
  type OkfSessionTreeSpec,
} from '../helpers/okf';
import { postLogs } from '../helpers/ingest';
import { ownRepoId, promptSessionBodies, rangeAround, uploadPromptSession, type PromptSession } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { addTeamRepo, browserAs, createTeam, inviteAndAccept } from '../helpers/teams';

interface RepoConfig {
  fileCategories: Array<{ name: string; patterns: string[] }>;
  highCacheCreationThreshold?: number;
}

/** One file of `OkfUsageResponse.files` (2026-11-21-okf-tab-minimal, "API changes"). */
interface OkfUsageFile {
  bundle: string;
  path: string;
  inSnapshot: boolean;
  index: boolean;
  units: number;
  reads: number;
  tokens: number;
  cost: number | null;
}

interface OkfUsageFolder {
  bundle: string;
  path: string;
  units: number;
  search: { units: number; reads: number; tokens: number; cost: number | null } | null;
}

/** `GET …/reports/okf-usage` and `GET …/sessions/:id/okf-usage` — one shape for both. */
interface OkfUsage {
  unit: 'sessions' | 'agents';
  snapshot: { branch: string | null; takenAt: string; hasMeta: boolean } | null;
  bundleRoots: string[];
  /** Hook 5.0.0+ external KB roots (2026-12-11 okf-external-kb-bundles). */
  externalBundles: Array<{ key: string; takenAt: string; ignored: boolean; omitted?: string }>;
  externalBundlesDropped: number;
  currentFormat: string;
  summary: {
    unitsRead: number;
    unitsTotal: number;
    reads: number;
    tokens: number;
    cost: number | null;
    readsWithoutCost: number;
    spend: number | null;
  };
  versions: Array<{ root: string; files: number; okfVersion: string | null; older: boolean; ignored: boolean; external?: boolean }>;
  format: {
    articles: number;
    indexFiles: number;
    withProblems: number;
    groups: Array<{ problem: string; files: Array<{ path: string; supersededBy?: string }> }>;
  } | null;
  files: OkfUsageFile[];
  folders: OkfUsageFolder[];
  notInSnapshotUnits: number;
}

/** Ids of the OKF blocks removed on 2026-11-21: none of them may render on the repo tab. */
const REMOVED_OKF_IDS = [
  'okf-verdict-card',
  'okf-kpi-tiles',
  'okf-section-b',
  'okf-upkeep-row',
  'okf-analysis-banner',
  'okf-thresholds-chip',
];

/** The ≈ $ tooltip's first paragraph (DD-20, exact). */
const OKF_COST_TIP =
  'For each agent: the KB share of what it put into its context × what that context cost (input + cache write + cache read; output is not included). Assumes KB text is carried and re-read from the cache like the rest of the context. Spend = total cost of the same sessions.';

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

/**
 * The invariants of the response ("API changes"): the files and the folder searches add up to
 * the summary, and the snapshot's files are the versions' files = articles + index files.
 */
function expectOkfSums(u: OkfUsage, label: string): void {
  const searches = u.folders.flatMap((f) => (f.search === null ? [] : [f.search]));
  expect(sum(u.files.map((f) => f.tokens)) + sum(searches.map((s) => s.tokens)), `${label}: tokens add up`).toBeCloseTo(u.summary.tokens, 6);
  expect(sum(u.files.map((f) => f.reads)) + sum(searches.map((s) => s.reads)), `${label}: reads add up`).toBe(u.summary.reads);
  expect(sum(u.files.map((f) => f.cost ?? 0)) + sum(searches.map((s) => s.cost ?? 0)), `${label}: costs add up`).toBeCloseTo(
    u.summary.cost ?? 0,
    9,
  );
  const inSnapshot = u.files.filter((f) => f.inSnapshot).length;
  if (u.snapshot?.hasMeta) {
    expect(sum(u.versions.map((v) => v.files)), `${label}: versions list every snapshot file`).toBe(inSnapshot);
    expect((u.format?.articles ?? 0) + (u.format?.indexFiles ?? 0), `${label}: articles + index files`).toBe(inSnapshot);
  }
}

interface TimelineRow {
  sessionId: string;
  fileStatsByCategory: Record<string, { files: number; bytes: number }>;
}

const TEAM_DOCS: RepoConfig = { fileCategories: [{ name: 'team_docs', patterns: ['^docs/'] }], highCacheCreationThreshold: 55_000 };
const MEMBER_CAT: RepoConfig = { fileCategories: [{ name: 'member_src', patterns: ['^src/'] }] };

test('@S-REPO-16 team-view analytics follow the team config for every member’s sessions @mode-a', async ({
  api,
  browser,
  db,
  stand,
  users,
}) => {
  test.setTimeout(480_000);
  const run = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${run}/team-analytics`;
  const owner = await users.user('user', { label: 'r16-owner' });
  const member = await users.user('user', { label: 'r16-member' });
  const reads = ['docs/guide.md', 'src/app.ts'];
  const sid = (who: string) => `r16-${run}-${who}`;

  const { teamId, repo } = await test.step('setup: transparent team (owner + member); both upload sessions reading docs/guide.md and src/app.ts; the URL is linked', async () => {
    const teamId = await createTeam(owner, `Analytics-${run}`);
    expect((await owner.api.patch(`/api/v1/teams/${teamId}`, { data: { accessMode: 'transparent' } })).status()).toBe(200);
    await inviteAndAccept(owner, member, teamId, 'transparent');
    const repo = new Map<ScenarioUser, number>();
    for (const [who, user] of [
      ['owner', owner],
      ['member', member],
    ] as Array<[string, ScenarioUser]>) {
      const key = await createApiKey(user.api);
      await uploadPromptSession(api, key.key, { sessionId: sid(who), prompt: `${who} ${run}`, repoUrl, reads }, { db, userId: user.id });
      repo.set(user, await ownRepoId(user.api, repoUrl));
    }
    await addTeamRepo(owner, teamId, repoUrl);
    return { teamId, repo };
  });

  const repoOf = (user: ScenarioUser) => repo.get(user)!;
  const timeline = async (user: ScenarioUser, query: string) => {
    const res = await user.api.get(`/api/v1/repositories/${repoOf(user)}/analytics/timeline?${query}${rangeAround()}`);
    expect(res.status(), `${user.email} timeline ${query}`).toBe(200);
    const rows = (await res.json()) as TimelineRow[];
    return new Map(rows.map((r) => [r.sessionId, Object.keys(r.fileStatsByCategory).sort()]));
  };
  const teamTimeline = (user: ScenarioUser) => timeline(user, `teamId=${teamId}&`);
  const personalTimeline = (user: ScenarioUser) => timeline(user, '');
  const putTeam = async (config: RepoConfig | null) => {
    const res = await owner.api.put(`/api/v1/repositories/${repoOf(owner)}/settings/team?teamId=${teamId}`, { data: { config } });
    expect(res.status()).toBe(200);
  };
  const causes = async (user: ScenarioUser, query: string) => {
    const res = await user.api.get(`/api/v1/repositories/${repoOf(user)}/reports/cache-read-ratio?${query}${rangeAround()}`);
    expect(res.status()).toBe(200);
    return ((await res.json()) as { causes: { thresholdTokens: number; thresholdSource: string; sessionsWithoutCauseData: number } })
      .causes;
  };
  const teamRows = async (table: 'session_file_stats' | 'session_cause_stats') =>
    Number(
      (
        await db.query<{ n: string }>(
          `SELECT count(DISTINCT t.session_id) AS n FROM ${table} t JOIN sessions s ON s.id = t.session_id
           WHERE t.team_id = $1 AND s.session_id = ANY($2)`,
          [teamId, [sid('owner'), sid('member')]],
        )
      ).rows[0].n,
    );

  // The member's personal config is set before anything else, so the personal view must keep it
  // through every team-side change below.
  expect((await member.api.put(`/api/v1/repositories/${repoOf(member)}/settings/user`, { data: { config: MEMBER_CAT } })).status()).toBe(
    200,
  );
  const personalBefore = await personalTimeline(member);
  expect(personalBefore.get(sid('member'))).toContain('member_src');

  await test.step('1. FR-9 seed: before any save the member’s team view shows the seeded `docs` for both members’ sessions', async () => {
    const t = await teamTimeline(member);
    expect(t.get(sid('owner'))).toContain('docs');
    expect(t.get(sid('member'))).toContain('docs');
  });

  await test.step('2. AC-6 / FR-7: after the owner saves team_docs, the member’s team view shows team_docs for both sessions; threshold = team', async () => {
    await putTeam(TEAM_DOCS);
    const t = await teamTimeline(member);
    for (const who of ['owner', 'member']) {
      expect(t.get(sid(who)), who).toContain('team_docs');
      expect(t.get(sid(who)), who).not.toContain('docs');
    }
    const c = await causes(member, `teamId=${teamId}&`);
    expect({ tokens: c.thresholdTokens, source: c.thresholdSource }).toEqual({ tokens: 55_000, source: 'team' });
    expect(c.sessionsWithoutCauseData).toBe(0);
    expect(await teamRows('session_file_stats')).toBe(2);
    expect(await teamRows('session_cause_stats')).toBe(2);
  });

  await test.step('3. Personal view is untouched; personal cache-read-ratio has the member’s own cause rows (DD 11)', async () => {
    expect(await personalTimeline(member)).toEqual(personalBefore);
    const c = await causes(member, '');
    expect(c.sessionsWithoutCauseData).toBe(0);
  });

  await test.step('4. UI (FR-12): team view Settings → File Categories shows team_docs; personal view shows the member’s own', async () => {
    const { context, page } = await browserAs(
      browser,
      stand.url,
      member,
      `/#/teams/${teamId}/repos/${repoOf(member)}?mtab=settings&stab=file-categories`,
    );
    try {
      await expect(page.getByPlaceholder('Category name').first()).toHaveValue('team_docs');
      await page.goto(`/#/repos/${repoOf(member)}?mtab=settings&stab=file-categories`);
      await page.reload();
      await expect(page.getByPlaceholder('Category name').first()).toHaveValue('member_src');
    } finally {
      await context.close();
    }
  });

  await test.step('5. FR-9: after PUT null the team view shows the default categories, not team_docs', async () => {
    await putTeam(null);
    const t = await teamTimeline(member);
    for (const who of ['owner', 'member']) {
      expect(t.get(sid(who)), who).toContain('docs');
      expect(t.get(sid(who)), who).not.toContain('team_docs');
    }
    expect(await personalTimeline(member)).toEqual(personalBefore);
  });

  await test.step('6. Recompute all sessions (team view, owner) restores deleted team-scoped stats rows', async () => {
    await db.query(
      `DELETE FROM session_file_stats WHERE team_id = $1 AND session_id IN (SELECT id FROM sessions WHERE session_id = ANY($2))`,
      [teamId, [sid('owner'), sid('member')]],
    );
    await db.query(
      `DELETE FROM session_cause_stats WHERE team_id = $1 AND session_id IN (SELECT id FROM sessions WHERE session_id = ANY($2))`,
      [teamId, [sid('owner'), sid('member')]],
    );
    expect(await teamRows('session_file_stats')).toBe(0);
    const res = await owner.api.post(`/api/v1/repositories/${repoOf(owner)}/recompute-all-sessions?teamId=${teamId}`);
    expect(res.status()).toBe(201);
    expect(await teamRows('session_file_stats')).toBe(2);
    expect(await teamRows('session_cause_stats')).toBe(2);
  });

  await test.step('6a. File counts per category of a root and its sub-agent, by the team list and by the personal one: equal for a config save, both upload orders and a re-extraction; an upload and a re-extraction write the sub-agent cause stats of its uploader only', async () => {
    const filesUrl = `https://git.arrakis.test/scn/${run}/team-files`;
    const key = (await createApiKey(owner.api)).key;
    const spec = (sessionId: string, reads: string[]): PromptSession => ({ sessionId, prompt: `files ${sessionId}`, repoUrl: filesUrl, reads });
    const rootReads = ['docs/a.md', 'docs/b.md', 'docs/knowledgebase/k.md', 'src/app.ts'];
    const agentReads = ['docs/c.md', 'docs/d.md', 'src/x.ts', 'src/y.ts', 'src/z.ts'];
    const uploadTree = async (name: string, order: Array<'artisyn' | 'claude' | 'agent'>) => {
      const root = sid(`files-${name}`);
      const agent = `${root}-agent`;
      const bodies = promptSessionBodies(spec(root, rootReads));
      for (const part of order) {
        const res = part === 'agent'
          ? await postLogs(api, key, { sessionId: agent, type: 'claude-subagent', parentSessionId: root }, promptSessionBodies(spec(agent, agentReads)).claude)
          : await postLogs(api, key, { sessionId: root, type: part }, bodies[part]);
        expect(res.status(), `${part} of ${name}`).toBe(201);
        await waitForQueueIdle(db, owner.id);
      }
      return { root, agent, artisyn: bodies.artisyn };
    };
    /** `{ '<scope> <category>': [files, bytes] }` of one session. */
    const filesOf = async (sessionId: string) => {
      const { rows } = await db.query<{ team_id: number | null; user_id: number | null; category_name: string; file_count: number; byte_count: string }>(
        'SELECT f.* FROM session_file_stats f JOIN sessions s ON s.id = f.session_id WHERE s.session_id = $1',
        [sessionId],
      );
      return Object.fromEntries(
        rows.map((r) => [`${r.team_id === null ? `user ${r.user_id}` : `team ${r.team_id}`} ${r.category_name}`, [r.file_count, Number(r.byte_count)]]),
      );
    };
    const causesOf = async (sessionId: string) =>
      (
        await db.query<{ team_id: number | null; user_id: number | null; threshold: number }>(
          `SELECT c.* FROM session_cause_stats c JOIN sessions s ON s.id = c.session_id WHERE s.session_id = $1
            ORDER BY c.team_id NULLS LAST, c.user_id`,
          [sessionId],
        )
      ).rows;
    // A Read result is «contents of <path>».
    const count = (files: string[]) => [files.length, sum(files.map((f) => `contents of ${f}`.length))];
    const team = `team ${teamId}`;
    const user = `user ${owner.id}`;
    const rootFiles = {
      [`${team} team_docs`]: count(rootReads.slice(0, 3)),
      [`${team} code`]: count(rootReads.slice(3)),
      [`${user} docs`]: count(rootReads.slice(0, 2)),
      [`${user} knowledgebase`]: count(rootReads.slice(2, 3)),
      [`${user} code`]: count(rootReads.slice(3)),
    };
    const agentFiles = {
      [`${team} team_docs`]: count(agentReads.slice(0, 2)),
      [`${team} code`]: count(agentReads.slice(2)),
      [`${user} docs`]: count(agentReads.slice(0, 2)),
      [`${user} code`]: count(agentReads.slice(2)),
    };
    const expectFiles = async (tree: { root: string; agent: string }, label: string) => {
      expect(await filesOf(tree.root), `${label}: root`).toEqual(rootFiles);
      expect(await filesOf(tree.agent), `${label}: sub-agent`).toEqual(agentFiles);
    };
    const expectTree = async (tree: { root: string; agent: string }, label: string) => {
      await expectFiles(tree, label);
      const agentCauses = await causesOf(tree.agent);
      expect(agentCauses.map((c) => [c.team_id, c.user_id]), `${label}: no team row of the sub-agent`).toEqual([[null, owner.id]]);
    };

    const saved = await uploadTree('saved', ['artisyn', 'claude', 'agent']);
    await addTeamRepo(owner, teamId, filesUrl);
    const filesRepo = await ownRepoId(owner.api, filesUrl);
    const put = await owner.api.put(`/api/v1/repositories/${filesRepo}/settings/team?teamId=${teamId}`, { data: { config: TEAM_DOCS } });
    expect(put.status()).toBe(200);
    await expectFiles(saved, 'config saved after the upload');

    const first = await uploadTree('first', ['artisyn', 'claude', 'agent']);
    await expectTree(first, 'artisyn log first');
    const rootCauses = await causesOf(first.root);
    expect(rootCauses.map((c) => [c.team_id, c.user_id])).toEqual([[teamId, null], [null, owner.id]]);
    expect(rootCauses[0].threshold, 'the threshold of the team config').toBe(TEAM_DOCS.highCacheCreationThreshold);
    await expectTree(await uploadTree('last', ['claude', 'agent', 'artisyn']), 'artisyn log last');

    // A new edit record queues the tree for re-extraction, which writes the same rows again.
    const agentCauses = await causesOf(first.agent);
    const editRecord = {
      hook_event_name: 'PostToolUse', timestamp: new Date().toISOString(), session_id: first.root, tool_name: 'Write', tool_use_id: `toolu_${run}_files`,
      edit_result: { added: 1, removed: 0, changeKind: 'added', filePath: 'src/new.ts' },
    };
    const editShas = async () =>
      (
        await db.query<{ sha: string | null }>(
          `SELECT l.stats_edit_sha256 AS sha FROM logs l JOIN sessions s ON s.id = l.session_id
            WHERE s.session_id = ANY($1) AND l.log_type IN ('claude', 'claude-subagent')`,
          [[first.root, first.agent]],
        )
      ).rows.map((r) => r.sha);
    const shaBefore = await editShas();
    expect((await postLogs(api, key, { sessionId: first.root, type: 'artisyn' }, `${first.artisyn}${JSON.stringify(editRecord)}\n`)).status()).toBe(201);
    await waitForQueueIdle(db, owner.id);
    await expect
      .poll(async () => (await editShas()).filter((sha) => sha !== null && !shaBefore.includes(sha)).length, { message: 'both transcripts are extracted again', timeout: 30_000 })
      .toBe(2);
    await expectTree(first, 're-extracted');
    expect(await causesOf(first.root), 're-extracted: cause stats of the root').toEqual(rootCauses);
    expect(await causesOf(first.agent), 're-extracted: cause stats of the sub-agent').toEqual(agentCauses);
  });

  // ── OKF usage tab: team vs personal, recompute, bundle filter ─────────────────────────────
  const kb = `docs/kb-${run}`;
  const priv = `docs/private-${run}`;
  const secret = `${kb}/secret.md`;
  const okfSid = (who: string) => `r16-${run}-okf-${who}`;
  const okfSnapshot = {
    bundles: [
      { root: kb, files: [`${kb}/a.md`, `${kb}/b.md`, { path: secret, ignored: true }] },
      { root: priv, ignored: true, files: [{ path: `${priv}/notes.md`, ignored: true }] },
    ],
  };
  const okfReads: Record<string, OkfAction[]> = {
    owner: [{ read: `${kb}/index.md` }, { read: `${kb}/a.md` }, { read: secret, bytes: 5000 }, { read: `${priv}/notes.md`, bytes: 7000 }],
    member: [{ read: `${kb}/b.md` }, { read: `${priv}/notes.md`, bytes: 7000 }],
  };
  const repoOkf = async (user: ScenarioUser, query: Record<string, string>) => {
    const res = await user.api.get(`/api/v1/repositories/${repoOf(user)}/reports/okf-usage?${rangeAround()}`, { params: query });
    expect(res.status(), `okf-usage ${JSON.stringify(query)}`).toBe(200);
    return (await res.json()) as OkfUsage;
  };
  const sessionOkf = async (user: ScenarioUser, query: Record<string, string>) => {
    const res = await user.api.get(`/api/v1/repositories/${repoOf(user)}/sessions/${okfSid('owner')}/okf-usage`, { params: query });
    expect(res.status(), `session okf-usage ${JSON.stringify(query)}`).toBe(200);
    return (await res.json()) as OkfUsage;
  };
  const okfRowCount = async () =>
    Number(
      (
        await db.query<{ n: string }>(
          `SELECT count(*) AS n FROM session_okf_access a JOIN sessions s ON s.id = a.session_id WHERE s.session_id = ANY($1)`,
          [[okfSid('owner'), okfSid('member')]],
        )
      ).rows[0].n,
    );

  await test.step('7. setup: owner and member each upload an OKF session tree (a tracked bundle with an ignored article, an ignored bundle)', async () => {
    for (const [who, user] of [
      ['owner', owner],
      ['member', member],
    ] as Array<[string, ScenarioUser]>) {
      const key = await createApiKey(user.api);
      await uploadOkfSessionTree(
        api,
        key.key,
        { sessionId: okfSid(who), repoUrl, prompt: `okf ${who} ${run}`, snapshot: okfSnapshot, actions: okfReads[who] },
        { db, userId: user.id },
      );
    }
    expect(await okfRowCount(), 'every read of both trees is stored, ignored paths too (filtered at read time)').toBe(6);
  });

  /** One explorer row by its kind and `data-path` (a folder key ends in `/`, a bundle is its root). */
  const treeRow = (page: Page, kind: 'bundle' | 'folder' | 'file' | 'search', path: string) =>
    page.locator(`[data-testid="okf-tree-row"][data-kind="${kind}"][data-path="${path}"]`);
  /** Opens (or closes) an expandable explorer row. */
  const toggleRow = (row: Locator) => row.getByRole('button').first().click();
  const hotRow = (page: Page, path: string) => page.locator(`[data-testid="okf-hot-row"][data-path="${path}"]`);
  const paths = (u: OkfUsage) => u.files.map((f) => f.path);

  await test.step('8. FR-17 repo OKF tab: the personal view counts both bundles and the ignored article; the team view drops every ignored path; no removed block renders', async () => {
    const personal = await repoOkf(owner, {});
    expect(personal.unit).toBe('sessions');
    expect(personal.snapshot, 'an old-hook snapshot: no metadata').toMatchObject({ branch: 'main', hasMeta: false });
    expect(personal.bundleRoots).toEqual([kb, priv].sort());
    expect(paths(personal), 'every snapshot file, the index files too').toEqual(
      [`${kb}/a.md`, `${kb}/b.md`, `${kb}/index.md`, secret, `${priv}/index.md`, `${priv}/notes.md`].sort(),
    );
    expect(personal.files.every((f) => f.inSnapshot)).toBe(true);
    // The owner's own sessions: the setup prompt session and the OKF tree; the tree read the
    // index, a.md, secret.md (5000 B) and the private notes (7000 B) — bytes / 4.
    expect(personal.summary).toMatchObject({ unitsRead: 1, unitsTotal: 2, reads: 4, tokens: 3500 });
    expect(personal.files.find((f) => f.path === secret)).toMatchObject({ units: 1, reads: 1, tokens: 1250 });
    expect(personal.files.find((f) => f.path === `${kb}/b.md`), 'the member’s read is not in the owner’s view').toMatchObject({ units: 0 });
    expect({ versions: personal.versions, format: personal.format }, 'no metadata: no versions, no format').toEqual({
      versions: [],
      format: null,
    });
    expectOkfSums(personal, 'personal');

    const team = await repoOkf(member, { teamId: String(teamId) });
    expect(team.bundleRoots).toEqual([kb]);
    expect(paths(team), 'a.md, b.md and the index — not secret.md, not the private bundle').toEqual([`${kb}/a.md`, `${kb}/b.md`, `${kb}/index.md`]);
    expect(team.summary, 'both members’ trees read a visible file; 4 sessions of the two members').toMatchObject({
      unitsRead: 2,
      unitsTotal: 4,
      reads: 3,
      tokens: 750,
    });
    expect(team.notInSnapshotUnits, 'a hidden path is not a "not in this snapshot" file either').toBe(0);
    expect(JSON.stringify(team)).not.toContain(secret);
    expect(JSON.stringify(team)).not.toContain(priv);
    expectOkfSums(team, 'team');

    const { context, page } = await browserAs(browser, stand.url, member, `/#/teams/${teamId}/repos/${repoOf(member)}?mtab=okf`);
    try {
      await expect(page.getByTestId('tab-repo-okf')).toHaveAttribute('data-state', 'active');
      const tab = page.getByTestId('repo-okf-tab');
      await expect(page.getByTestId('okf-summary-ratio')).toHaveText('KB read in 2 of 4 sessions');
      await expect(page.getByTestId('okf-summary-tokens')).toHaveText('≈ 0.8K tokens of context');
      await expect(page.getByTestId('okf-summary-snapshot')).toContainText('snapshot from main, ');
      await expect(page.getByTestId('okf-old-hook-line')).toHaveText('Update the hook to see versions and format problems.');
      await expect(page.getByTestId('okf-tree-header')).toHaveText('3 of 3 files opened');
      await expect(treeRow(page, 'bundle', kb)).toHaveCount(1);
      await expect(page.getByTestId('okf-tree-row')).toHaveCount(1);
      await expect(hotRow(page, `${kb}/a.md`)).toHaveCount(1);
      await expect(hotRow(page, `${kb}/b.md`)).toHaveCount(1);
      await toggleRow(treeRow(page, 'bundle', kb));
      await expect(treeRow(page, 'file', `${kb}/a.md`)).toHaveAttribute('data-opened', 'true');
      await expect(tab).not.toContainText('secret.md');
      await expect(tab).not.toContainText(priv);
      for (const id of REMOVED_OKF_IDS) await expect(page.getByTestId(id), `${id} is gone`).toHaveCount(0);
      await expectOkfViewFits(page);

      // The thresholds section left Settings → Analysis with the blocks that used it.
      await page.goto(`/#/teams/${teamId}/repos/${repoOf(member)}?mtab=settings&stab=analysis`);
      await expect(page.getByTestId('cache-creation-threshold-setting')).toBeVisible();
      await expect(page.getByTestId('okf-thresholds-setting')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step('9. FR-17 session OKF tab: the team URL hides the ignored article and bundle; the personal view keeps them', async () => {
    const personal = await sessionOkf(owner, {});
    expect(personal.unit).toBe('agents');
    expect(paths(personal)).toContain(secret);
    expect(paths(personal)).toContain(`${priv}/notes.md`);
    expect(personal.summary, 'one agent, four reads').toMatchObject({ unitsRead: 1, unitsTotal: 1, reads: 4, tokens: 3500 });
    expectOkfSums(personal, 'session personal');

    const team = await sessionOkf(member, { teamId: String(teamId) });
    expect(team.bundleRoots).toEqual([kb]);
    expect(paths(team)).toEqual([`${kb}/a.md`, `${kb}/b.md`, `${kb}/index.md`]);
    expect(team.summary, 'the index and a.md only').toMatchObject({ unitsRead: 1, unitsTotal: 1, reads: 2, tokens: 500 });
    expect(JSON.stringify(team)).not.toContain(secret);
    expect(JSON.stringify(team)).not.toContain(priv);

    const { context, page } = await browserAs(
      browser,
      stand.url,
      member,
      `/#/teams/${teamId}/repos/${repoOf(member)}?session=${encodeURIComponent(okfSid('owner'))}&tab=okf`,
    );
    try {
      const tab = page.getByTestId('session-okf-tab');
      await expect(tab).toBeVisible();
      await expect(tab.getByTestId('okf-summary-ratio')).toHaveText('KB read by 1 of 1 agents');
      await expect(tab.getByTestId('okf-tree-header')).toHaveText('2 of 3 files opened in this session');
      await toggleRow(treeRow(page, 'bundle', kb));
      await expect(treeRow(page, 'file', `${kb}/a.md`)).toHaveAttribute('data-opened', 'true');
      await expect(treeRow(page, 'file', `${kb}/b.md`)).toHaveAttribute('data-opened', 'false');
      await expect(tab).not.toContainText('secret.md');
      await expect(tab).not.toContainText('notes.md');
    } finally {
      await context.close();
    }
  });

  await test.step('10. FR-5: «Recompute all sessions» refills session_okf_access for sessions whose rows are gone', async () => {
    await db.query(`DELETE FROM session_okf_access WHERE session_id IN (SELECT id FROM sessions WHERE session_id = ANY($1))`, [
      [okfSid('owner'), okfSid('member')],
    ]);
    expect(await okfRowCount()).toBe(0);
    expect((await repoOkf(owner, {})).summary).toMatchObject({ unitsRead: 0, reads: 0, tokens: 0 });
    // A repository row is per user: the owner's recompute covers the sessions linked to the
    // owner's row (4 reads), the member's own recompute the member's (2 reads).
    const recompute = async (user: ScenarioUser) =>
      expect((await user.api.post(`/api/v1/repositories/${repoOf(user)}/recompute-all-sessions`)).status()).toBe(201);
    await recompute(owner);
    expect(await okfRowCount()).toBe(4);
    expect((await repoOkf(owner, {})).summary.unitsRead).toBe(1);
    await recompute(member);
    expect(await okfRowCount()).toBe(6);
    expect((await repoOkf(member, { teamId: String(teamId) })).summary.unitsRead).toBe(2);
  });

  await test.step('11. bundle filter (personal view): one bundle narrows the files and the read numbers, keeps the session total and the bundle list; the URL keeps it', async () => {
    const all = await repoOkf(owner, {});
    const one = await repoOkf(owner, { bundle: kb });
    expect(one.bundleRoots, 'the select keeps every bundle').toEqual([kb, priv].sort());
    expect(paths(one), 'the kb bundle’s files only').toEqual([`${kb}/a.md`, `${kb}/b.md`, `${kb}/index.md`, secret]);
    expect(JSON.stringify({ files: one.files, folders: one.folders })).not.toContain(priv);
    expect(one.summary, 'the private notes’ read (7000 B) is out').toMatchObject({ unitsRead: 1, reads: 3, tokens: 1750 });
    expect({ unitsTotal: one.summary.unitsTotal, spend: one.summary.spend }, 'the scope’s totals do not follow the bundle').toEqual({
      unitsTotal: all.summary.unitsTotal,
      spend: all.summary.spend,
    });
    expectOkfSums(one, 'one bundle');

    const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoOf(owner)}?mtab=okf`);
    try {
      await expect(page.getByTestId('okf-tree-header')).toHaveText('4 of 6 files opened');
      await expect(page.getByTestId('okf-summary-ratio')).toHaveText('KB read in 1 of 2 sessions');
      await expect(page.getByTestId('okf-tree')).toContainText(priv);
      await page.getByTestId('okf-bundle-select').click();
      await page.getByRole('option', { name: kb, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`okfBundle=${escapeRe(encodeURIComponent(kb))}`));
      await expect(page.getByTestId('okf-tree-header')).toHaveText('3 of 4 files opened');
      await expect(page.getByTestId('okf-summary-ratio'), 'the session total stays').toHaveText('KB read in 1 of 2 sessions');
      await expect(page.getByTestId('okf-tree')).toContainText(kb);
      await expect(page.getByTestId('okf-tree')).not.toContainText(priv);
      await expect(page.getByTestId('okf-hot-files')).not.toContainText('notes.md');
    } finally {
      await context.close();
    }
  });

  // ── Counting rules (2026-11-21 FR-0): a clean 0.3 bundle with a nested bundle ──────────────
  const clean = `docs/clean-${run}`;
  const nested = `${clean}/deep`;
  const article = { frontMatter: true, hasGenerated: true, hasTimestamp: false, type: 'Article' };
  const indexMeta = { ...article, type: 'Index' };
  const cleanFiles = [
    { path: `${clean}/index.md`, meta: indexMeta },
    { path: `${clean}/grepped.md`, meta: article },
    { path: `${clean}/read.md`, meta: article },
    { path: `${clean}/never.md`, meta: article },
    { path: `${clean}/sub/topic.md`, meta: article },
  ];
  const nestedBundle = {
    root: nested,
    okfVersion: '0.3',
    files: [
      { path: `${nested}/index.md`, meta: indexMeta },
      { path: `${nested}/inner.md`, meta: article },
    ],
  };
  const cleanSnapshot = { bundles: [{ root: clean, okfVersion: '0.3', files: cleanFiles }, nestedBundle] };
  // The feature branch added one article the `main` snapshot does not list.
  const goneSnapshot = {
    bundles: [{ root: clean, okfVersion: '0.3', files: [...cleanFiles, { path: `${clean}/gone.md`, meta: article }] }, nestedBundle],
  };
  const gone = `${clean}/gone.md`;
  const readMd = `${clean}/read.md`;

  await test.step('12. FR-0 counting: a file grep opens the file, a folder grep is a search row, a .md outside the bundle counts nowhere, a nested bundle is its own root, a file of another branch is «Not in this snapshot»; the sums hold', async () => {
    const key = (await createApiKey(owner.api)).key;
    // Older than the `main` tree and on a feature branch: its snapshot is never the reference.
    await uploadOkfSessionTree(
      api,
      key,
      {
        sessionId: okfSid('gone'),
        repoUrl,
        branch: `feat/gone-${run}`,
        prompt: `okf gone ${run}`,
        snapshot: goneSnapshot,
        actions: [{ read: gone, bytes: 2400 }, { read: readMd, bytes: 1200 }],
      },
      { db, userId: owner.id },
    );
    await uploadOkfSessionTree(
      api,
      key,
      {
        sessionId: okfSid('fr0'),
        repoUrl,
        prompt: `okf fr0 ${run}`,
        snapshot: cleanSnapshot,
        actions: [
          { grep: `${clean}/grepped.md`, bytes: 400 },
          { grep: clean, bytes: 800 },
          { read: 'docs/other.md', bytes: 4000 },
          { read: readMd, bytes: 2000 },
          { read: `${clean}/index.md`, bytes: 1200 },
          { read: `${nested}/inner.md`, bytes: 1600 },
        ],
      },
      { db, userId: owner.id },
    );

    const usage = await repoOkf(owner, {});
    expect(usage.snapshot, 'the newest tree on main, not the feature branch’s').toMatchObject({ branch: 'main', hasMeta: true });
    expect(usage.bundleRoots).toEqual([clean, nested]);
    expectOkfSums(usage, 'fr0');
    // Four own sessions (setup, the step-7 tree, the two trees here); the step-7 tree's reads
    // are outside the reference snapshot's bundles, so only the two new trees read this KB.
    expect(usage.summary, '7 reads: 100 + 200 + 500 + 300 + 400 (main) + 600 + 300 (branch) tokens').toMatchObject({
      unitsRead: 2,
      unitsTotal: 4,
      reads: 7,
      tokens: 2400,
    });
    const file = (path: string) => usage.files.find((f) => f.path === path);
    expect(file(`${clean}/grepped.md`), 'a file touched only by grep is opened').toMatchObject({ units: 1, reads: 1, tokens: 100, inSnapshot: true });
    expect(file(readMd), 'read by both trees').toMatchObject({ units: 2, reads: 2, tokens: 800 });
    expect(file(`${clean}/never.md`)).toMatchObject({ units: 0, reads: 0, tokens: 0, cost: 0 });
    expect(file(`${clean}/index.md`)).toMatchObject({ index: true, units: 1, tokens: 300 });
    expect(file(`${nested}/inner.md`), 'a nested bundle’s file belongs to the deepest root').toMatchObject({ bundle: nested, units: 1, tokens: 400 });
    expect(file(gone), 'read, but not in the reference snapshot').toMatchObject({ bundle: clean, inSnapshot: false, units: 1, tokens: 600 });
    expect(usage.notInSnapshotUnits).toBe(1);
    expect(JSON.stringify(usage), 'a .md outside every bundle counts nowhere').not.toContain('docs/other.md');
    const folder = (path: string) => usage.folders.find((f) => f.path === path);
    expect(usage.folders.map((f) => f.path)).toEqual([`${clean}/`, `${nested}/`, `${clean}/sub/`]);
    expect(folder(`${clean}/`), 'the folder grep is in no file; both trees opened a file of the folder').toMatchObject({
      bundle: clean,
      units: 2,
      search: { units: 1, reads: 1, tokens: 200 },
    });
    expect(folder(`${nested}/`)).toMatchObject({ bundle: nested, units: 1, search: null });
    expect(folder(`${clean}/sub/`)).toMatchObject({ units: 0, search: null });
    expect(usage.versions).toEqual([
      { root: clean, files: 5, okfVersion: '0.3', older: false, ignored: false },
      { root: nested, files: 2, okfVersion: '0.3', older: false, ignored: false },
    ]);
    expect(usage.format).toEqual({ articles: 5, indexFiles: 2, withProblems: 0, groups: [] });

    const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoOf(owner)}?mtab=okf`);
    try {
      // X = opened snapshot files (grepped, index, read, inner), Y = snapshot files.
      const opened = usage.files.filter((f) => f.inSnapshot && f.units > 0).length;
      const total = usage.files.filter((f) => f.inSnapshot).length;
      expect({ opened, total }).toEqual({ opened: 4, total: 7 });
      await expect(page.getByTestId('okf-summary-ratio')).toHaveText('KB read in 2 of 4 sessions');
      await expect(page.getByTestId('okf-summary-tokens')).toHaveText('≈ 2.4K tokens of context');
      await expect(page.getByTestId('okf-tree-header')).toHaveText(`${opened} of ${total} files opened`);
      await expect(page.getByTestId('okf-tree-filter-opened')).toHaveText(`Opened (${opened})`);
      await expect(page.getByTestId('okf-tree-filter-never')).toHaveText(`Never opened (${total - opened})`);

      // Collapsed at first: the two bundle roots (the nested one is its own root) and the
      // «Not in this snapshot» root.
      const rows = page.getByTestId('okf-tree-row');
      await expect(rows).toHaveCount(3);
      const cleanRoot = treeRow(page, 'bundle', clean);
      await expect(cleanRoot).toContainText('3 of 5');
      await expect(cleanRoot).toContainText('1.4K');
      await expect(treeRow(page, 'bundle', nested)).toContainText('1 of 2');
      // The nested root carries a warning whose hint names the outer bundle; the outer one does not.
      await expect(cleanRoot.getByTestId('okf-tip-nested-bundle')).toHaveCount(0);
      const nestedTip = treeRow(page, 'bundle', nested).getByTestId('okf-tip-nested-bundle');
      await nestedTip.hover();
      await expect(page.getByRole('tooltip')).toContainText(`separate KB inside ${clean}`);
      await page.mouse.move(0, 0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      const missingRoot = page.locator('[data-testid="okf-tree-row"][data-kind="missing-root"]');
      await expect(missingRoot).toContainText('Not in this snapshot');
      await expect(missingRoot).toContainText('1 file');

      await toggleRow(cleanRoot);
      const search = treeRow(page, 'search', `${clean}/`);
      await expect(search).toContainText('searches across this folder');
      await expect(search).toContainText('0.2K');
      await expect(treeRow(page, 'folder', `${clean}/sub/`)).toContainText('0 of 1');
      await expect(treeRow(page, 'file', `${clean}/grepped.md`)).toHaveAttribute('data-opened', 'true');
      await expect(treeRow(page, 'file', `${clean}/never.md`)).toHaveAttribute('data-opened', 'false');
      await expect(treeRow(page, 'file', `${nested}/inner.md`), 'the nested bundle’s file is not under the outer root').toHaveCount(0);
      await toggleRow(treeRow(page, 'bundle', nested));
      await expect(treeRow(page, 'file', `${nested}/inner.md`)).toHaveAttribute('data-opened', 'true');
      await expect(treeRow(page, 'file', gone)).toHaveCount(0);
      await toggleRow(missingRoot);
      await expect(treeRow(page, 'file', gone)).toHaveText(new RegExp(escapeRe(gone)));
      await expect(page.getByTestId('repo-okf-tab')).not.toContainText('other.md');
      await expectOkfTreeFits(page);

      // «Never opened»: only the never-opened files, no search row, no «Not in this snapshot».
      await page.getByTestId('okf-tree-filter-never').click();
      await expect(missingRoot).toHaveCount(0);
      await expect(search).toHaveCount(0);
      await expect(page.locator('[data-testid="okf-tree-row"][data-kind="file"][data-opened="true"]')).toHaveCount(0);
      await expect(treeRow(page, 'file', `${clean}/never.md`)).toHaveCount(1);
      await toggleRow(treeRow(page, 'folder', `${clean}/sub/`));
      await expect(page.locator('[data-testid="okf-tree-row"][data-kind="file"]')).toHaveCount(total - opened);

      // One clean bundle: Versions is one collapsed line, Wrong format one line.
      await page.getByTestId('okf-bundle-select').click();
      await page.getByRole('option', { name: clean, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`okfBundle=${escapeRe(encodeURIComponent(clean))}`));
      const versions = page.getByTestId('okf-versions');
      await expect(versions).toHaveAttribute('data-collapsed', 'true');
      await expect(versions).toContainText('1 KB folder, on format 0.3');
      await expect(page.getByTestId('okf-version-row')).toHaveCount(0);
      await page.getByTestId('okf-versions-toggle').click();
      await expect(versions).toHaveAttribute('data-collapsed', 'false');
      const versionRow = page.locator(`[data-testid="okf-version-row"][data-root="${clean}"]`);
      await expect(versionRow).toContainText('5 files');
      await expect(versionRow).toContainText('0.3');
      await expect(versionRow.getByTestId('okf-version-older')).toHaveCount(0);
      await expect(page.getByTestId('okf-format-ok')).toHaveText('✓ All 4 articles are well-formed · 1 index file is not checked');
      await expect(page.getByTestId('okf-format-group')).toHaveCount(0);
      await expect(page.getByTestId('okf-summary-ratio'), 'the nested bundle’s read is out, the total stays').toHaveText(
        'KB read in 2 of 4 sessions',
      );
      await expect(page.getByTestId('okf-tree-header')).toHaveText('3 of 5 files opened');
    } finally {
      await context.close();
    }
  });

  await test.step('13. hot files: sorted by ≈ Tokens at first, a click sorts by ≈ $; index files are one line below the table; a file has the same numbers as in the explorer; the ≈ $ tooltip', async () => {
    const usage = await repoOkf(owner, {});
    const hot = usage.files.filter((f) => f.units > 0 && !f.index);
    /** Descending by `value`, ties by path — the table's order. */
    const order = (value: (f: OkfUsageFile) => number) =>
      [...hot].sort((a, b) => value(b) - value(a) || (a.path < b.path ? -1 : 1)).map((f) => f.path);
    const byTokens = order((f) => f.tokens);
    expect(byTokens, 'read.md 800, gone.md 600, inner.md 400, grepped.md 100').toEqual([
      readMd,
      gone,
      `${nested}/inner.md`,
      `${clean}/grepped.md`,
    ]);

    const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoOf(owner)}?mtab=okf`);
    try {
      const table = page.getByTestId('okf-hot-files');
      const header = (key: string) => table.locator('th', { has: page.getByTestId(`okf-hot-sort-${key}`) });
      const shownPaths = () => table.getByTestId('okf-hot-row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-path')));
      await expect(header('tokens')).toHaveAttribute('aria-sort', 'descending');
      await expect(header('cost')).toHaveAttribute('aria-sort', 'none');
      await expect(header('units')).toContainText('Sessions');
      await expect.poll(shownPaths).toEqual(byTokens);
      expect(byTokens.some((p) => p.endsWith('/index.md')), 'no index file among the hot files').toBe(false);
      await expect(table.getByTestId('okf-hot-show-all'), 'four files: nothing to show more of').toHaveCount(0);
      await expect(table.getByTestId('okf-hot-index-line')).toHaveText(
        /^1 index file is not listed: ≈ 0\.3K tokens, ≈ (\$\d+\.\d\d|< \$0\.01|—) — see the explorer$/,
      );

      // A file's sessions and ≈ tokens are the same in the table and in the explorer.
      const cells = hotRow(page, readMd).locator('td');
      await expect(cells.nth(1)).toHaveText('2');
      await expect(cells.nth(2)).toHaveText('2');
      await expect(cells.nth(3)).toHaveText('0.8K');
      await toggleRow(treeRow(page, 'bundle', clean));
      const explorerCells = treeRow(page, 'file', readMd).locator('> span');
      await expect(explorerCells.nth(2), 'sessions').toHaveText('2');
      await expect(explorerCells.nth(3), '≈ tokens').toHaveText('0.8K');

      await page.getByTestId('okf-hot-sort-cost').click();
      await expect(header('cost')).toHaveAttribute('aria-sort', 'descending');
      await expect(header('tokens')).toHaveAttribute('aria-sort', 'none');
      await expect.poll(shownPaths).toEqual(order((f) => f.cost ?? -1));
      await page.getByTestId('okf-hot-sort-cost').click();
      await expect(header('cost'), 'a second click flips the direction').toHaveAttribute('aria-sort', 'ascending');

      await table.getByTestId('okf-tip-cost').hover();
      const tip = page.getByRole('tooltip').first();
      await expect(tip).toContainText(OKF_COST_TIP);
      await expect(tip).toContainText(
        usage.summary.readsWithoutCost > 0
          ? `${usage.summary.readsWithoutCost} reads have no cost (their agent has no computed cost).`
          : 'All reads in this period have a cost.',
      );
    } finally {
      await context.close();
    }
  });

  await test.step('14. OKF v0.3 front matter (2026-11-19): the Versions row of an older bundle, the five Wrong-format groups, no dot-path file, the 1600×1000 fit; recompute after the extract-version bump', async () => {
    const v03 = `docs/v03-${run}`;
    const fm = { frontMatter: true, hasGenerated: true, hasTimestamp: false };
    const noFm = { frontMatter: false, hasGenerated: false, hasTimestamp: false };
    const sid = okfSid('v03');
    const key = await createApiKey(owner.api);
    await uploadOkfSessionTree(
      api,
      key.key,
      {
        sessionId: sid,
        repoUrl,
        prompt: `okf v03 ${run}`,
        snapshot: {
          bundles: [
            {
              root: v03,
              okfVersion: '0.1',
              title: 'Release notes',
              files: [
                { path: `${v03}/index.md`, meta: { ...fm, type: 'Index' } },
                { path: `${v03}/legacy.md`, meta: { ...fm, type: 'Article', status: 'deprecated', superseded_by: '/current.md' } },
                { path: `${v03}/current.md`, meta: { ...fm, type: 'Article', stale_after: '2000-01-01T00:00:00Z' } },
                // v0.1 `timestamp` instead of `generated`, and no `type`.
                { path: `${v03}/v01.md`, meta: { frontMatter: true, hasGenerated: false, hasTimestamp: true } },
                { path: `${v03}/plain.md`, meta: noFm },
                { path: `${v03}/log.md`, meta: noFm },
                { path: `${v03}/nested/index.md`, meta: noFm },
                { path: `${v03}/.drafts/wip.md`, meta: noFm },
              ],
            },
          ],
        },
        actions: [{ read: `${v03}/index.md` }, { read: `${v03}/legacy.md` }],
      },
      { db, userId: owner.id },
    );

    // The repo route takes the newest snapshot on main: this tree's bundle.
    const usage = await repoOkf(owner, {});
    expect(usage.bundleRoots).toEqual([v03]);
    expect(usage.currentFormat).toBe('0.3');
    expect(usage.versions, 'seven files — the dot-path file is not part of the KB').toEqual([
      { root: v03, files: 7, okfVersion: '0.1', older: true, ignored: false },
    ]);
    // `/current.md` is relative to the bundle root. index.md, log.md and nested/index.md are
    // index files: not checked.
    expect(usage.format).toEqual({
      articles: 4,
      indexFiles: 3,
      withProblems: 4,
      groups: [
        { problem: 'no_front_matter', files: [{ path: `${v03}/plain.md` }] },
        { problem: 'no_type', files: [{ path: `${v03}/v01.md` }] },
        { problem: 'v01_timestamp', files: [{ path: `${v03}/v01.md` }] },
        { problem: 'deprecated', files: [{ path: `${v03}/legacy.md`, supersededBy: `${v03}/current.md` }] },
        { problem: 'past_stale_after', files: [{ path: `${v03}/current.md` }] },
      ],
    });
    expect(JSON.stringify(usage)).not.toContain('wip.md');
    expect(usage.summary, 'only this tree read the reference snapshot’s bundle').toMatchObject({ unitsRead: 1, unitsTotal: 5, reads: 2 });
    expectOkfSums(usage, 'v03');

    const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoOf(owner)}?mtab=okf`);
    try {
      // A bundle behind the current format: Versions starts expanded.
      const versions = page.getByTestId('okf-versions');
      await expect(versions).toHaveAttribute('data-collapsed', 'false');
      await expect(versions).toContainText('1 KB folder, 1 older than the current format 0.3');
      const versionRow = page.locator(`[data-testid="okf-version-row"][data-root="${v03}"]`);
      await expect(versionRow).toContainText('7 files');
      await expect(versionRow).toContainText('0.1');
      await expect(versionRow.getByTestId('okf-version-older')).toHaveText('older than the current format 0.3');

      const format = page.getByTestId('okf-format');
      await expect(format).toContainText('Wrong format — 4 of 4 articles');
      await expect(format.getByTestId('okf-format-ok')).toHaveCount(0);
      const group = (problem: string) => format.locator(`[data-testid="okf-format-group"][data-problem="${problem}"]`);
      for (const [problem, title] of [
        ['no_front_matter', 'No front matter'],
        ['no_type', 'No "type" in the front matter'],
        ['v01_timestamp', 'Old "timestamp" key (format 0.1)'],
        ['deprecated', 'Deprecated'],
        ['past_stale_after', 'Past its "stale after" date'],
      ]) {
        const spans = group(problem).locator('button > span');
        await expect(spans.first(), problem).toHaveText(title);
        await expect(spans.last(), `${problem}: one article`).toHaveText('1');
      }
      await expect(format.getByTestId('okf-format-group')).toHaveCount(5);
      await group('deprecated').getByRole('button').click();
      await expect(group('deprecated').getByTestId('okf-format-file')).toHaveText(`${v03}/legacy.md → replaced by ${v03}/current.md`);
      await group('deprecated').getByRole('button').click();

      // Index files are in the explorer, never among the hot files.
      await expect(page.getByTestId('okf-hot-row')).toHaveCount(1);
      await expect(hotRow(page, `${v03}/legacy.md`)).toHaveCount(1);
      await expect(page.getByTestId('okf-hot-index-line')).toContainText('1 index file is not listed');
      await toggleRow(treeRow(page, 'bundle', v03));
      await expect(treeRow(page, 'file', `${v03}/log.md`)).toHaveAttribute('data-opened', 'false');
      await expect(treeRow(page, 'folder', `${v03}/nested/`)).toContainText('0 of 1');
      await expect(page.getByTestId('repo-okf-tab')).not.toContainText('wip.md');
      for (const id of REMOVED_OKF_IDS) await expect(page.getByTestId(id), `${id} is gone`).toHaveCount(0);
      await expectOkfTreeFits(page);
      await expectOkfViewFits(page);
    } finally {
      await context.close();
    }

    // Recompute after the extract-version bump: a session stamped by the previous extractor (3)
    // carries the current version (5) once recomputed.
    await db.query('UPDATE sessions SET okf_extract_version = 3 WHERE session_id = $1', [sid]);
    expect((await owner.api.post(`/api/v1/repositories/${repoOf(owner)}/recompute-all-sessions`)).status()).toBe(201);
    const after = await db.query<{ v: number | null }>('SELECT okf_extract_version AS v FROM sessions WHERE session_id = $1', [sid]);
    expect(after.rows[0].v).toBe(5);
    expect((await repoOkf(owner, {})).summary, 'the recompute keeps the reads').toMatchObject({ unitsRead: 1, reads: 2 });
  });

  // ── External OKF knowledge bases (2026-12-11 okf-external-kb-bundles) ─────────────────────
  const teamKbKey = `/work/team-kb-${run}`;
  const privKbKey = `/work/private-kb-${run}`;
  const extSid = okfSid('ext');
  const extFile = (rel: string) => `ext:${teamKbKey}/${rel}`;
  const teamKbFiles = ['guide.md', 'bash.md', 'ps.md', 'sub.md'];
  const extTree = (
    teamFiles: string[],
    extra: Array<{ raw: Record<string, unknown> }> = [],
    sessionId = extSid,
  ): OkfSessionTreeSpec => ({
    sessionId,
    repoUrl,
    prompt: `okf ext ${run}`,
    snapshot: null,
    external: [
      { key: teamKbKey, takenAt: '2026-12-01T10:00:00.000Z', files: teamFiles },
      { key: privKbKey, takenAt: '2026-12-01T10:00:00.000Z', ignored: true, files: ['secret.md'] },
      ...extra,
    ],
    // A sibling KB read with the Read tool, a Bash `cat` and a PowerShell `Get-Content` (all
    // `../` from the repository root), a read of a gitignored sibling KB, and a sub-agent read.
    actions: [
      { read: `../team-kb-${run}/guide.md`, bytes: 400 },
      { bash: `cat ../team-kb-${run}/bash.md`, result: 'b'.repeat(800) },
      { psRead: `../team-kb-${run}/ps.md` },
      { read: `../private-kb-${run}/secret.md`, bytes: 2000 },
    ],
    subAgents: [{ agentId: `${sessionId}-sub`, task: 'read the team KB', actions: [{ read: `../team-kb-${run}/sub.md`, bytes: 1200 }] }],
  });
  const extOnly = (u: OkfUsage) => u.files.filter((f) => f.path.startsWith('ext:'));
  const countRows = async (query: string, params: unknown[]) => Number((await db.query<{ n: string }>(query, params)).rows[0].n);

  await test.step('15. external KB: sibling-KB reads via Read, Bash, PowerShell and a sub-agent show in the session and repository tabs; a gitignored external KB is hidden in the team view', async () => {
    const key = (await createApiKey(owner.api)).key;
    await uploadOkfSessionTree(api, key, extTree(teamKbFiles), { db, userId: owner.id });

    // Session route, personal: both external roots; every read counts like an in-repo one.
    const session = await owner.api.get(`/api/v1/repositories/${repoOf(owner)}/sessions/${extSid}/okf-usage`);
    expect(session.status()).toBe(200);
    const s = (await session.json()) as OkfUsage;
    expect(s.bundleRoots, 'no in-repo bundle').toEqual([]);
    expect(s.externalBundles.map((e) => ({ key: e.key, ignored: e.ignored }))).toEqual([
      { key: privKbKey, ignored: true },
      { key: teamKbKey, ignored: false },
    ]);
    expect(s.externalBundlesDropped).toBe(0);
    expect(s.summary, 'main agent and sub-agent; 400 + 800 + 1000 + 2000 + 1200 bytes / 4').toMatchObject({
      unitsRead: 2,
      unitsTotal: 2,
      reads: 5,
      tokens: 1350,
    });
    const byPath = new Map(s.files.map((f) => [f.path, f]));
    expect(byPath.get(extFile('guide.md')), 'Read').toMatchObject({ bundle: teamKbKey, inSnapshot: true, units: 1, reads: 1, tokens: 100 });
    expect(byPath.get(extFile('bash.md')), 'Bash cat').toMatchObject({ units: 1, reads: 1, tokens: 200 });
    expect(byPath.get(extFile('ps.md')), 'PowerShell Get-Content').toMatchObject({ units: 1, reads: 1, tokens: 250 });
    expect(byPath.get(extFile('sub.md')), 'sub-agent Read').toMatchObject({ units: 1, reads: 1, tokens: 300 });
    expect(byPath.get(`ext:${privKbKey}/secret.md`), 'the gitignored KB in the personal view').toMatchObject({ reads: 1, tokens: 500 });
    expect(s.versions.filter((v) => v.external).map((v) => ({ root: v.root, ignored: v.ignored }))).toEqual([
      { root: privKbKey, ignored: true },
      { root: teamKbKey, ignored: false },
    ]);
    expectOkfSums(s, 'external session');

    // Session route, team view: the gitignored KB leaves no trace.
    const teamRes = await member.api.get(`/api/v1/repositories/${repoOf(member)}/sessions/${extSid}/okf-usage`, {
      params: { teamId: String(teamId) },
    });
    expect(teamRes.status()).toBe(200);
    const st = (await teamRes.json()) as OkfUsage;
    expect(st.externalBundles.map((e) => e.key)).toEqual([teamKbKey]);
    expect(st.summary).toMatchObject({ unitsRead: 2, reads: 4, tokens: 850 });
    expect(JSON.stringify(st)).not.toContain(privKbKey);

    // Repository route: the same external files, personal and team.
    const repoPersonal = await repoOkf(owner, {});
    expect(repoPersonal.externalBundles.map((e) => e.key)).toEqual([privKbKey, teamKbKey]);
    expect(repoPersonal.bundleRoots.some((r) => r.startsWith('/')), 'bundleRoots stays in-repo only').toBe(false);
    expect(extOnly(repoPersonal).filter((f) => f.reads > 0).map((f) => f.path)).toEqual(
      [`ext:${privKbKey}/secret.md`, ...['bash.md', 'guide.md', 'ps.md', 'sub.md'].map(extFile)],
    );
    expect(extOnly(repoPersonal).every((f) => f.reads === 0 || f.units === 1), 'one session read each').toBe(true);
    const repoTeam = await repoOkf(member, { teamId: String(teamId) });
    expect(repoTeam.externalBundles.map((e) => e.key)).toEqual([teamKbKey]);
    expect(JSON.stringify(repoTeam)).not.toContain(privKbKey);
    const filtered = await repoOkf(owner, { bundle: teamKbKey });
    expect(filtered.files.map((f) => f.path).sort(), 'the bundle filter takes an external key').toEqual(
      [...teamKbFiles, 'index.md'].map(extFile).sort(),
    );

    // The session tab, personal then team.
    const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoOf(owner)}?session=${encodeURIComponent(extSid)}&tab=okf`);
    try {
      const tab = page.getByTestId('session-okf-tab');
      await expect(tab.getByTestId('okf-summary-external')).toHaveText('2 external KBs');
      // Versions is folded when every KB folder is on the current format.
      await tab.getByTestId('okf-versions-toggle').click();
      await expect(tab.locator(`[data-testid="okf-version-row"][data-root="${teamKbKey}"]`)).toHaveAttribute('data-external', 'true');
      await expect(tab.locator(`[data-testid="okf-version-row"][data-root="${privKbKey}"]`).getByTestId('okf-external-not-in-git')).toHaveCount(1);
      await expect(hotRow(page, extFile('guide.md'))).toHaveCount(1);
      // Hot files group by external KB: a header per bundle (chip + file count), its rows show
      // the path inside the bundle and carry no chip of their own.
      const hotGroup = (root: string) => tab.locator(`[data-testid="okf-hot-group"][data-root="${root}"]`);
      await expect(hotGroup(teamKbKey).getByTestId('okf-hot-group-header')).toContainText(teamKbKey);
      await expect(hotGroup(teamKbKey).getByTestId('okf-hot-group-header')).toContainText(/\d+ files?/);
      await expect(hotGroup(teamKbKey).locator(`[data-testid="okf-hot-row"][data-path="${extFile('guide.md')}"]`)).toHaveText(/^guide\.md/);
      await expect(hotGroup(teamKbKey).getByTestId('okf-hot-row').getByTestId('okf-external-chip')).toHaveCount(0);
      await expect(hotGroup(privKbKey).locator(`[data-testid="okf-hot-row"][data-path="ext:${privKbKey}/secret.md"]`)).toHaveCount(1);
      await page.goto(`/#/teams/${teamId}/repos/${repoOf(owner)}?session=${encodeURIComponent(extSid)}&tab=okf`);
      await page.reload();
      await expect(tab.getByTestId('okf-summary-external')).toHaveText('1 external KB');
      await expect(hotRow(page, extFile('sub.md'))).toHaveCount(1);
      await expect(tab).not.toContainText(privKbKey);
      await expect(tab).not.toContainText('secret.md');
    } finally {
      await context.close();
    }

    // The repository tab's KB folder select: "In this repo" and "External" groups; an external
    // key filters the tab (wireframe okf-kb-folder-select-external.svg).
    const repoTab = await browserAs(browser, stand.url, owner, `/#/repos/${repoOf(owner)}?mtab=okf`);
    try {
      const rp = repoTab.page;
      await expect(rp.getByTestId('repo-okf-tab').getByTestId('okf-summary-external')).toHaveText('2 external KBs');
      await expect(rp.getByTestId('okf-filter-strip')).toContainText(/KB folder \(\d+ in this repo · 2 external\)/);
      await rp.getByTestId('okf-bundle-select').click();
      await expect(rp.getByTestId('okf-bundle-group-in-repo')).toContainText('In this repo');
      const extGroup = rp.getByTestId('okf-bundle-group-external');
      await expect(extGroup).toContainText('External');
      await expect(extGroup.getByTestId('okf-bundle-option-external')).toHaveCount(2);
      await expect(extGroup.locator(`[data-key="${privKbKey}"]`)).toContainText('not tracked in git');
      await extGroup.locator(`[data-key="${teamKbKey}"]`).click();
      await expect(rp).toHaveURL(new RegExp(`okfBundle=${escapeRe(encodeURIComponent(teamKbKey))}`));
      await expect(hotRow(rp, extFile('guide.md'))).toHaveCount(1);
      await expect(rp.getByTestId('okf-hot-files')).not.toContainText('secret.md');
    } finally {
      await repoTab.context.close();
    }
  });

  await test.step('16. external KB lifecycle: content-changing uploads leave one snapshot row per key, a malformed line is skipped while the upload succeeds, deleting the session removes its external rows', async () => {
    const key = (await createApiKey(owner.api)).key;
    const snapshotRows = (k: string) => countRows('SELECT count(*) AS n FROM okf_external_snapshots WHERE bundle_key = $1', [k]);
    const bindings = () =>
      countRows(
        'SELECT count(*) AS n FROM session_okf_external_bundles b JOIN sessions s ON s.id = b.session_id WHERE s.session_id = $1',
        [extSid],
      );
    const boundId = async () =>
      (
        await db.query<{ id: string }>(
          `SELECT b.snapshot_id AS id FROM session_okf_external_bundles b JOIN sessions s ON s.id = b.session_id
            WHERE s.session_id = $1 AND b.bundle_key = $2`,
          [extSid, teamKbKey],
        )
      ).rows[0].id;
    const reuploadArtisyn = async (tree: OkfSessionTreeSpec) => {
      const res = await api.post('/api/v2/logs', {
        params: { sessionId: extSid, type: 'artisyn' },
        headers: { 'Content-Type': 'application/x-ndjson', 'X-API-Key': key },
        data: okfSessionTree(tree).uploads[0].body,
      });
      expect(res.status(), 'the upload succeeds').toBe(201);
      await waitForQueueIdle(db, owner.id);
    };
    expect(await snapshotRows(teamKbKey)).toBe(1);
    const firstId = await boundId();
    // Two uploads whose team KB changed (a new article each time): one row per key remains.
    await reuploadArtisyn(extTree([...teamKbFiles, 'new-1.md']));
    await reuploadArtisyn(extTree([...teamKbFiles, 'new-1.md', 'new-2.md']));
    expect(await snapshotRows(teamKbKey), 'the replaced snapshots are deleted').toBe(1);
    expect(await boundId(), 'the latest upload wins').not.toBe(firstId);
    expect(await bindings()).toBe(2);
    expect(extOnly(await repoOkf(owner, { bundle: teamKbKey })).map((f) => f.path), 'the newest listing').toContain(extFile('new-2.md'));

    // A malformed external line (bad id, relative key) is skipped; the valid lines still bind.
    const latest = await boundId();
    await reuploadArtisyn(
      extTree([...teamKbFiles, 'new-1.md', 'new-2.md'], [
        { raw: { type: 'okf-external-snapshot', schemaVersion: 1, okfExternalSnapshotId: 'not-hex', key: 'relative/kb', takenAt: 'x', bundles: [] } },
      ]),
    );
    expect(await bindings()).toBe(2);
    expect(await boundId()).toBe(latest);
    expect(await countRows('SELECT count(*) AS n FROM okf_external_snapshots WHERE bundle_key = $1', ['relative/kb'])).toBe(0);

    // Deleting the session purges its bindings and the snapshots no session uses any more.
    expect((await owner.api.delete(`/api/v1/sessions/${encodeURIComponent(extSid)}`)).status()).toBe(204);
    expect(await bindings()).toBe(0);
    expect(await snapshotRows(teamKbKey)).toBe(0);
    expect(await snapshotRows(privKbKey)).toBe(0);
  });

  await test.step('17. scope: the external KB’s own repository, registered in Log Hub, shows no reads from the other repository’s session', async () => {
    const key = (await createApiKey(owner.api)).key;
    const kbRepoUrl = `https://git.arrakis.test/scn/${run}/team-kb`;
    // The other repository's session reads the KB again (step 16 deleted the first one).
    await uploadOkfSessionTree(api, key, extTree(teamKbFiles, [], okfSid('ext2')), { db, userId: owner.id });
    // The KB's own repository: rooted at the KB folder, its snapshot lists the same files.
    await uploadOkfSessionTree(
      api,
      key,
      {
        sessionId: okfSid('kbrepo'),
        repoUrl: kbRepoUrl,
        repoRoot: teamKbKey,
        prompt: `okf kb repo ${run}`,
        snapshot: { bundles: [{ root: 'docs', files: ['docs/guide.md'] }] },
        actions: [],
      },
      { db, userId: owner.id },
    );
    const kbRepoId = await ownRepoId(owner.api, kbRepoUrl);
    const res = await owner.api.get(`/api/v1/repositories/${kbRepoId}/reports/okf-usage?${rangeAround()}`);
    expect(res.status()).toBe(200);
    const kbRepo = (await res.json()) as OkfUsage;
    expect(kbRepo.summary, 'its only session read nothing').toMatchObject({ unitsRead: 0, reads: 0, tokens: 0 });
    expect(kbRepo.externalBundles).toEqual([]);
    expect(kbRepo.files.every((f) => f.reads === 0 && !f.path.startsWith('ext:'))).toBe(true);
    // The reading repository still counts the KB reads of its own session.
    expect(extOnly(await repoOkf(owner, {})).filter((f) => f.reads > 0)).toHaveLength(5);
  });

  await test.step('18. Delete repository (Settings › Maintenance): the member’s delete removes only the member’s share; the last owner’s delete removes the whole repository', async () => {
    const countOf = async (query: string, params: unknown[]) =>
      Number((await db.query<{ n: string }>(query, params)).rows[0].n);
    const sessionsOf = (userId: number) =>
      countOf(
        `SELECT count(DISTINCT l.session_id) AS n FROM logs l
           JOIN log_repositories lr ON lr.log_id = l.id JOIN repositories r ON r.id = lr.repo_id
          WHERE r.repo_url = $1 AND l.user_id = $2`,
        [repoUrl, userId],
      );
    expect(await sessionsOf(member.id)).toBeGreaterThan(0);
    const ownerSessionsBefore = await sessionsOf(owner.id);

    const { context, page } = await browserAs(browser, stand.url, member, `/#/teams/${teamId}/repos/${repoOf(member)}?mtab=settings&stab=maintenance`);
    try {
      // The team view never offers it — it is the caller's own row only.
      await expect(page.getByText('Recompute file and session statistics')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Delete repository' })).toHaveCount(0);
      await page.goto(`/#/repos/${repoOf(member)}?mtab=settings&stab=maintenance`);
      await page.reload();
      await page.getByRole('button', { name: 'Delete repository' }).click();
      const confirmButton = page.getByRole('button', { name: 'Delete', exact: true });
      await expect(confirmButton).toBeDisabled();
      await page.getByPlaceholder('Type "confirm" to confirm').fill('confirm');
      await confirmButton.click();
      await expect(page).toHaveURL(/#\/main/);
    } finally {
      await context.close();
    }

    const memberRepos = (await (await member.api.get('/api/v1/repositories')).json()) as Array<{ repoUrl: string }>;
    expect(memberRepos.map((r) => r.repoUrl)).not.toContain(repoUrl);
    expect(await sessionsOf(member.id), 'the member’s sessions are gone').toBe(0);
    expect(await countOf('SELECT count(*) AS n FROM sessions WHERE session_id = $1', [sid('member')])).toBe(0);
    expect(await sessionsOf(owner.id), 'the owner’s sessions stay').toBe(ownerSessionsBefore);
    expect((await owner.api.get(`/api/v1/repositories/${repoOf(owner)}`)).status()).toBe(200);
    expect(await countOf('SELECT count(*) AS n FROM team_repositories WHERE repo_url = $1', [repoUrl]), 'the team link stays').toBe(1);

    // The owner is the URL's last user now: the whole repository and its team link go.
    const res = await owner.api.delete(`/api/v1/repositories/${repoOf(owner)}`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ removed: 'repository' });
    expect(await countOf('SELECT count(*) AS n FROM repositories WHERE repo_url = $1', [repoUrl])).toBe(0);
    expect(await countOf('SELECT count(*) AS n FROM team_repositories WHERE repo_url = $1', [repoUrl])).toBe(0);
    expect(await countOf('SELECT count(*) AS n FROM sessions WHERE session_id = $1', [sid('owner')])).toBe(0);
  });
});
