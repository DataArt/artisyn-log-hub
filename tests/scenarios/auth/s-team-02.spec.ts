// S-TEAM-02. A `restricted` team: who sees what (member, owner, trainer, manager)
// (docs/qaa-overview/scenarios/01-auth-access-admin.md §S-TEAM-02; any mode → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// Uploads go through POST /api/v2/logs (impl-plan DD SC3). Four representative routes stand for
// the analytics/report families (design «Что теряем»: one guard per family lives in the contract
// suite).
//
// Code facts that differ from the design text:
//   - step 8: a non-member asking for the team scope (`?teamId=`) gets 403 on the session list as
//     well — `assertRepoAccess` refuses before any filtering — not an empty list.
//
// 2026-12-09 team manager as co-owner: a manager (MG, TM) sees what the owner sees — prompts, raw
// logs — and manages the team (steps 5, 11–11d); only the owner's row, transfer and deletion stay
// the owner's. An ADLC trainer without the manager flag (TR) stays a session reader. The roles are
// granted after the members accepted, as on an upgraded install, so the existing acknowledgements
// carry over (AC-7a, step 11a).
//
// Replaces:
//   - server/test/team-access-mode.e2e-spec.ts (≈32 of 46: restricted roles, prompt masking,
//     retroactive trainer, analytics/report gate, personal view)
//   - client/src/viewer/__tests__/components/repository-view.test.tsx (restricted group, ≈15 of 52)
//   - client/src/viewer/__tests__/components/access-mode-badge.test.tsx (13)
import { randomBytes } from 'crypto';
import { test, expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { getSpend, listBudgets, recentAt, usd2 } from '../helpers/budgets';
import { ownRepoId, rangeAround, uploadPromptSession } from '../helpers/prompt-session';
import {
  addTeamRepo,
  browserAs,
  createTeam,
  invite,
  inviteAndAccept,
  listTeamInvitations,
  setMemberRoles,
  unlinkTeamRepo,
  type TeamInvitation,
} from '../helpers/teams';
import { uploadOtelChunk, waitForOtelProjected } from '../helpers/otel';
import { callLines, otelTurn, withResource } from '../fixtures/otel/otel-lines';
import {
  ACCESS_MODE_TOOLTIP_ANALYTICS,
  OWNER_ROW_READONLY_NOTE,
  PROMPT_HIDDEN_LABEL,
  RESTRICTED_SESSIONS_NOTICE,
  ROLE_COLUMN_HINTS,
  ROLE_COLUMN_LABELS,
  ROLE_HELP_ROWS,
  TEAM_ROLE_LINE,
  TRANSFER_OWNER_ONLY_NOTE,
} from '../../../client/src/viewer/lib/access-mode-copy';

/** A valid team secret pattern for the dry-run `…/secret-patterns/test` route. */
const PATTERN_PROBE = {
  name: 'Probe key',
  regex: 'PRB-[A-Z0-9]{10}',
  severity: 'high',
  examplesMatch: ['key PRB-7QX2M9KD4P end'],
  examplesNoMatch: ['PRB-12'],
};

const DAY_MS = 24 * 60 * 60 * 1000;

interface SessionRow {
  sessionId: string;
  firstPrompt: string | null;
  userEmail?: string;
}

test('@S-TEAM-02 restricted team: who sees what (member, owner, trainer, manager) @mode-a', async ({
  stand,
  api,
  db,
  users,
  browser,
}) => {
  test.setTimeout(360_000);
  const runId = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${runId}/restricted`;
  const owner = await users.user('user', { label: 'rst-owner' });
  const m1 = await users.user('user', { label: 'rst-m1' });
  const m2 = await users.user('user', { label: 'rst-m2' });
  const tr = await users.user('user', { label: 'rst-tr' });
  const mg = await users.user('user', { label: 'rst-mg' });
  const tm = await users.user('user', { label: 'rst-tm' });
  const x = await users.user('user', { label: 'rst-x' });
  const uploaders: Array<[string, ScenarioUser]> = [
    ['owner', owner],
    ['m1', m1],
    ['m2', m2],
    ['tr', tr],
    ['mg', mg],
  ];
  const sid = (who: string) => `rst-${runId}-${who}`;
  const prompt = (who: string) => `prompt-${who} ${runId}`;
  const tagOf = (who: string) => `tag-${who}-${runId}`;
  const range = rangeAround();
  const exportRange = `from=${new Date(Date.now() - 5 * DAY_MS).toISOString()}&to=${new Date(Date.now() + DAY_MS).toISOString()}`;

  const { teamId, repoId } = await test.step('setup: team «Restricted-<run>», everyone accepted, one session each, roles after upload', async () => {
    const team = await createTeam(owner, `Restricted-${runId}`);
    for (const member of [m1, m2, tr, mg, tm]) await inviteAndAccept(owner, member, team);
    for (const [who, user] of uploaders) {
      const key = await createApiKey(user.api);
      await uploadPromptSession(api, key.key, { sessionId: sid(who), prompt: prompt(who), repoUrl }, { db, userId: user.id });
      // A session tag from an OTEL resource attribute (2026-11-24 otel-session-tags, AC-8).
      const turn = otelTurn(`r${who}${runId}`, new Date(Date.now() - 60 * 60 * 1000));
      await uploadOtelChunk(api, key.key, sid(who), withResource(callLines(sid(who), turn), { uploader: tagOf(who) }), {
        db,
        userId: user.id,
      });
    }
    for (const [who] of uploaders) await waitForOtelProjected(db, sid(who));
    await addTeamRepo(owner, team, repoUrl);
    await setMemberRoles(owner, team, tr.id, { isAdlcTrainer: true });
    await setMemberRoles(owner, team, mg.id, { isManager: true });
    await setMemberRoles(owner, team, tm.id, { isAdlcTrainer: true, isManager: true });
    return { teamId: team, repoId: await ownRepoId(owner.api, repoUrl) };
  });

  const base = `/api/v1/repositories/${repoId}`;
  const list = async (user: ScenarioUser) => {
    const res = await user.api.get(`${base}/sessions?teamId=${teamId}`);
    expect(res.status(), `${user.email} session list`).toBe(200);
    return (await res.json()) as SessionRow[];
  };
  const status = async (user: ScenarioUser, path: string) => (await user.api.get(path)).status();
  const logsOf = (who: string) => `${base}/sessions/${sid(who)}/logs?teamId=${teamId}`;
  const perSession = (who: string) => [
    logsOf(who),
    `${base}/sessions/${sid(who)}/contexts?teamId=${teamId}`,
    `${base}/sessions/${sid(who)}/change-surface?teamId=${teamId}`,
    `${base}/sessions/${sid(who)}/change-surface/files?teamId=${teamId}`,
  ];
  const teamWide = [
    `${base}/analytics/timeline?teamId=${teamId}&${range}`,
    `${base}/analytics/active-sessions?teamId=${teamId}&${range}`,
    `${base}/reports/active-sessions?teamId=${teamId}&${range}`,
    `${base}/reports/executive-summary?teamId=${teamId}&${range}`,
  ];
  const everyone = uploaders.map(([who]) => sid(who)).sort();

  await test.step('1. API (M1): the team session list holds only M1’s own session', async () => {
    const rows = await list(m1);
    expect(rows.map((r) => r.sessionId)).toEqual([sid('m1')]);
    expect(rows[0].firstPrompt).toBe(prompt('m1'));
  });

  await test.step('2. UI (M1): only the Sessions and Spend tabs, the restricted notice, ?mtab=analytics falls back to Sessions', async () => {
    const { context, page } = await browserAs(browser, stand.url, m1, `/#/teams/${teamId}/repos/${repoId}`);
    try {
      await expect(page.getByTestId('restricted-sessions-notice')).toHaveText(RESTRICTED_SESSIONS_NOTICE);
      await expect(page.getByText(prompt('m1'))).toBeVisible();
      await expect(page.getByText(prompt('m2'))).toHaveCount(0);
      // The Spend tab is open to every member (budgets task DD-16); it shows only the member's own spend.
      // Secrets too: it only ever shows the member's own findings (secret audit FR-13).
      await expect(page.locator('[data-testid^="tab-repo-"]')).toHaveCount(3);
      await expect(page.getByTestId('tab-repo-spend')).toBeVisible();
      await expect(page.getByTestId('tab-repo-secrets')).toBeVisible();
      await expect(page.getByTestId('tab-repo-sessions')).toHaveAttribute('data-state', 'active');
      await expect(page.getByTestId('access-mode-badge')).toContainText('Restricted');
      await page.goto(`/#/teams/${teamId}/repos/${repoId}?mtab=analytics`);
      await expect(page.getByTestId('tab-repo-sessions')).toHaveAttribute('data-state', 'active');
      await expect(page.getByTestId('tab-repo-analytics')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step('3. API (M1): another member’s logs, contexts, change-surface → 404 (FR-6); own → 200; analytics and reports → 403', async () => {
    for (const path of perSession('m2')) expect(await status(m1, path), path).toBe(404);
    for (const path of perSession('m1')) expect(await status(m1, path), path).toBe(200);
    for (const path of teamWide) expect(await status(m1, path), path).toBe(403);
  });

  await test.step('3b. AC-8, AC-10a (2026-11-24 otel-session-tags): tags follow session visibility — M1’s discovery, repository contexts and list rows hold only M1’s own tag; the owner’s hold all five', async () => {
    const tagsOf = async (user: ScenarioUser) => {
      const res = await user.api.get(`${base}/session-tags/values?teamId=${teamId}`);
      expect(res.status(), `${user.email} tag discovery`).toBe(200);
      return ((await res.json()) as { tags: Record<string, Array<{ value: string }>> }).tags.uploader?.map((v) => v.value).sort() ?? [];
    };
    const contextsOf = async (user: ScenarioUser) => {
      const res = await user.api.get(`${base}/contexts?teamId=${teamId}`);
      expect(res.status(), `${user.email} contexts`).toBe(200);
      return ((await res.json()) as Array<{ key: string; value: string }>).map((c) => c.value).sort();
    };
    expect(await tagsOf(m1)).toEqual([tagOf('m1')]);
    expect(await contextsOf(m1)).toEqual([tagOf('m1')]);
    const m1Rows = (await (await m1.api.get(`${base}/sessions?teamId=${teamId}`)).json()) as Array<SessionRow & { tags: Array<{ value: string }> }>;
    expect(m1Rows.flatMap((r) => r.tags.map((t) => t.value))).toEqual([tagOf('m1')]);
    // M1 cannot reach another member's session through a tag filter either.
    const filtered = await m1.api.get(`${base}/sessions?teamId=${teamId}&tag=${encodeURIComponent(`uploader:${tagOf('m2')}`)}`);
    expect(filtered.status()).toBe(200);
    expect(await filtered.json()).toEqual([]);
    const all = uploaders.map(([who]) => tagOf(who)).sort();
    expect(await tagsOf(owner)).toEqual(all);
    expect(await contextsOf(owner)).toEqual(all);
  });

  await test.step('4. API (OWNER): all five sessions with prompts, M2’s raw logs, analytics with prompts', async () => {
    const rows = await list(owner);
    expect(rows.map((r) => r.sessionId).sort()).toEqual(everyone);
    expect(rows.every((r) => r.firstPrompt !== null)).toBe(true);
    const logs = await owner.api.get(logsOf('m2'));
    expect(logs.status()).toBe(200);
    expect(await logs.text()).toContain(prompt('m2'));
    const timeline = await owner.api.get(teamWide[0]);
    expect(timeline.status()).toBe(200);
    expect(await timeline.text()).toContain(prompt('m2'));
  });

  await test.step('5. AC-2, AC-3 (2026-12-09 manager = co-owner). UI+API (MG): all five rows with prompts, like the owner; analytics 200; M2’s raw logs 200 with the prompt', async () => {
    const rows = await list(mg);
    expect(rows.map((r) => r.sessionId).sort()).toEqual(everyone);
    for (const row of rows) expect(row.firstPrompt, row.sessionId).toBe(prompt(row.sessionId.slice(`rst-${runId}-`.length)));
    for (const path of teamWide) expect(await status(mg, path), path).toBe(200);
    const logs = await mg.api.get(logsOf('m2'));
    expect(logs.status()).toBe(200);
    expect(await logs.text()).toContain(prompt('m2'));
    const timeline = await mg.api.get(teamWide[0]);
    expect(await timeline.text()).toContain(prompt('m2'));

    const { context, page } = await browserAs(browser, stand.url, mg, `/#/teams/${teamId}/repos/${repoId}`);
    try {
      for (const [who] of uploaders) await expect(page.getByText(prompt(who))).toBeVisible();
      await expect(page.getByText(PROMPT_HIDDEN_LABEL, { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('tab-repo-analytics')).toBeVisible();
      await expect(page.getByTestId('restricted-sessions-notice')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step('6. API (TR): all five with prompts, raw logs 200; analytics and reports 403', async () => {
    const rows = await list(tr);
    expect(rows.map((r) => r.sessionId).sort()).toEqual(everyone);
    expect(rows.every((r) => r.firstPrompt !== null)).toBe(true);
    expect(await status(tr, logsOf('m2'))).toBe(200);
    for (const path of teamWide) expect(await status(tr, path), path).toBe(403);
  });

  await test.step('7. API (TM, trainer + manager): analytics 200, prompts visible, raw logs 200', async () => {
    for (const path of teamWide) expect(await status(tm, path), path).toBe(200);
    expect((await list(tm)).every((r) => r.firstPrompt !== null)).toBe(true);
    expect(await status(tm, logsOf('m2'))).toBe(200);
  });

  await test.step('8. API (X, not a member): the team scope → 404 for the list and for analytics (FR-6)', async () => {
    expect(await status(x, `${base}/sessions?teamId=${teamId}`)).toBe(404);
    expect(await status(x, teamWide[0])).toBe(404);
  });

  await test.step('9. API: the trainer role given to M1 after the upload opens M2’s existing session at once', async () => {
    expect(await status(m1, logsOf('m2'))).toBe(404);
    await setMemberRoles(owner, teamId, m1.id, { isAdlcTrainer: true });
    expect(await status(m1, logsOf('m2'))).toBe(200);
    expect((await list(m1)).map((r) => r.sessionId).sort()).toEqual(everyone);
  });

  await test.step('10. API: without teamId everyone sees only their own sessions, and analytics is open', async () => {
    for (const [who, user] of uploaders) {
      const own = await ownRepoId(user.api, repoUrl);
      const res = await user.api.get(`/api/v1/repositories/${own}/sessions`);
      expect(res.status()).toBe(200);
      expect(((await res.json()) as SessionRow[]).map((r) => r.sessionId), who).toEqual([sid(who)]);
      expect(await status(user, `/api/v1/repositories/${own}/analytics/timeline?${range}`), who).toBe(200);
    }
  });

  await test.step('11. UI (OWNER): the badge hint names the owner, the managers and the trainers — everyone who reads prompts — not the plain members', async () => {
    const { context, page } = await browserAs(browser, stand.url, owner, `/#/teams/${teamId}`);
    try {
      await page.getByTestId('access-mode-badge').hover();
      const hint = page.getByTestId('access-mode-badge-tooltip');
      await expect(hint).toContainText(`${owner.email} (owner)`);
      for (const manager of [mg, tm]) await expect(hint).toContainText(`${manager.email} (manager)`);
      for (const trainer of [tr, tm, m1]) await expect(hint).toContainText(`${trainer.email} (trainer)`);
      await expect(hint).toContainText(ACCESS_MODE_TOOLTIP_ANALYTICS);
      await expect(hint).not.toContainText(m2.email);
    } finally {
      await context.close();
    }
  });

  await test.step('11a. AC-1, AC-7a. UI (OWNER, Members): the MANAGER and ADLC TRAINER columns carry their one-line explanation and the role table has four rows; nobody whose role came after joining is asked to acknowledge again', async () => {
    const { context, page } = await browserAs(browser, stand.url, owner, `/#/teams/${teamId}`);
    try {
      const header = page.getByTestId('team-member-roles-header');
      await expect(header).toContainText(ROLE_COLUMN_HINTS.manager);
      await expect(header).toContainText(ROLE_COLUMN_HINTS.adlcTrainer);
      const help = page.getByTestId('role-help-table');
      for (const [role] of ROLE_HELP_ROWS) await expect(help).toContainText(role);
      await expect(help.locator('dt')).toHaveCount(ROLE_HELP_ROWS.length);
    } finally {
      await context.close();
    }
    // The acknowledgements given at accept time stay valid: no role asks again, and the
    // owner's and a manager's member list both show them.
    for (const user of [mg, tr, tm, m1]) {
      expect(await (await user.api.get('/api/v1/teams/pending-disclosures')).json(), user.email).toEqual([]);
    }
    for (const viewer of [owner, mg]) {
      const members = (await (await viewer.api.get(`/api/v1/teams/${teamId}/members`)).json()) as Array<{
        email: string;
        disclosureAcknowledgedAt: string | null;
      }>;
      for (const m of members) expect(m.disclosureAcknowledgedAt, `${viewer.email} sees ${m.email}`).not.toBeNull();
    }
  });

  await test.step('11b. AC-4. UI (MG): the manager line, the owner’s row read-only, Remove on another manager’s row, Transfer ownership read-only; Invitations tab lists the team’s invitations with Cancel', async () => {
    const pending = await invite(owner, teamId, x.email);
    const { context, page } = await browserAs(browser, stand.url, mg, `/#/teams/${teamId}`);
    try {
      await expect(page.getByTestId('team-role-line')).toHaveText(TEAM_ROLE_LINE.manager);
      await expect(page.getByTestId('team-owner-row-roles')).toContainText(OWNER_ROW_READONLY_NOTE);
      const rowOf = (email: string) => page.getByTestId('team-member-row').filter({ hasText: email });
      await expect(rowOf(owner.email).getByRole('button', { name: 'Remove' })).toHaveCount(0);
      await expect(rowOf(tm.email).getByRole('button', { name: 'Remove' })).toBeVisible();
      await expect(rowOf(tm.email).getByRole('checkbox', { name: `${ROLE_COLUMN_LABELS.manager} — ${tm.email}` })).toBeChecked();
      await expect(page.getByTestId('transfer-ownership-readonly')).toContainText(TRANSFER_OWNER_ONLY_NOTE);
      await page.getByTestId('tab-team-invitations').click();
      const invRow = page.getByRole('listitem').filter({ hasText: x.email });
      await expect(invRow).toContainText('pending');
      await expect(invRow.getByRole('button', { name: 'Cancel' })).toBeVisible();
    } finally {
      await context.close();
    }
    // The owner and the manager list the same team invitations; the manager cancels the
    // owner's one.
    expect(await listTeamInvitations(mg, teamId)).toEqual(await listTeamInvitations(owner, teamId));
    expect((await mg.api.delete(`/api/v1/teams/${teamId}/invitations/${pending.id}`)).status()).toBe(204);
    expect((await listTeamInvitations(owner, teamId)).map((i) => i.id)).not.toContain(pending.id);
  });

  await test.step('11c. AC-4. API (MG): invites, sets roles (another manager’s too), toggles canInvite, removes, edits the team and its repository settings, links and unlinks a repository, tests a secret pattern, recomputes and exports like the owner; the owner’s row, transfer and team deletion answer 403; the owner removing their own row 400', async () => {
    const extra = await users.user('user', { label: 'rst-extra' });
    const inv = await invite(mg, teamId, extra.email);
    expect(inv.inviterId).toBe(mg.id);
    const accepted = await extra.api.patch(`/api/v1/invitations/${inv.id}`, {
      data: { action: 'accept', acknowledgedAccessMode: 'restricted' },
    });
    expect(accepted.status()).toBe(200);
    // Grant and revoke on another manager, and canInvite on the new member — who then invites.
    await setMemberRoles(mg, teamId, tm.id, { isManager: false });
    await setMemberRoles(mg, teamId, tm.id, { isManager: true });
    await setMemberRoles(mg, teamId, extra.id, { canInvite: true, isAdlcTrainer: true });
    const byExtra = await extra.api.post(`/api/v1/teams/${teamId}/invitations`, { data: { email: x.email } });
    expect(byExtra.status(), 'a member with canInvite still invites').toBe(201);
    expect((await mg.api.delete(`/api/v1/teams/${teamId}/invitations/${((await byExtra.json()) as TeamInvitation).id}`)).status()).toBe(204);

    // Team settings, repository config, monitored tools, secret patterns, recompute, export.
    const renamed = await mg.api.patch(`/api/v1/teams/${teamId}`, { data: { name: `Restricted-${runId}-mg` } });
    expect(renamed.status()).toBe(200);
    expect((await mg.api.patch(`/api/v1/teams/${teamId}`, { data: { name: `Restricted-${runId}` } })).status()).toBe(200);
    const config = await mg.api.put(`${base}/settings/team?teamId=${teamId}`, {
      data: { config: { fileCategories: [{ name: 'Source', patterns: ['^src/'] }] } },
    });
    expect(config.status()).toBe(200);
    expect(((await config.json()) as { canEditTeamConfig: boolean }).canEditTeamConfig).toBe(true);
    const tools = await mg.api.put(`${base}/tool-monitoring/config?teamId=${teamId}`, { data: { paused: false, tools: [] } });
    expect(tools.status()).toBe(200);
    const patternTest = await mg.api.post(`/api/v1/teams/${teamId}/secret-patterns/test`, { data: PATTERN_PROBE });
    expect(patternTest.status()).toBe(200);
    expect((await mg.api.post(`${base}/recompute-all-sessions?teamId=${teamId}`)).status()).toBe(201);
    const exportScope = (who: ScenarioUser) => who.api.get(`${base}/sessions/export-scope?teamId=${teamId}&${exportRange}`);
    const ownerScope = await exportScope(owner);
    expect(ownerScope.status()).toBe(200);
    const mgScope = await exportScope(mg);
    expect(mgScope.status()).toBe(200);
    expect(await mgScope.json()).toEqual(await ownerScope.json());

    // A repository link: the manager uploads to a second URL, links it, unlinks it.
    const urlB = `${repoUrl}-mg`;
    const mgKey = await createApiKey(mg.api);
    await uploadPromptSession(api, mgKey.key, { sessionId: `rst-${runId}-mg-b`, prompt: `mg-b ${runId}`, repoUrl: urlB }, { db, userId: mg.id });
    const linkB = await addTeamRepo(mg, teamId, urlB);
    await unlinkTeamRepo(mg, teamId, linkB);

    // The owner's row is the owner's; transfer and deletion stay owner-only.
    expect((await mg.api.patch(`/api/v1/teams/${teamId}/members/${owner.id}`, { data: { canInvite: false } })).status()).toBe(403);
    expect((await mg.api.delete(`/api/v1/teams/${teamId}/members/${owner.id}`)).status()).toBe(403);
    expect((await mg.api.post(`/api/v1/teams/${teamId}/transfer`, { data: { userId: mg.id } })).status()).toBe(403);
    expect((await mg.api.delete(`/api/v1/teams/${teamId}`)).status()).toBe(403);
    const selfRemove = await owner.api.delete(`/api/v1/teams/${teamId}/members/${owner.id}`);
    expect(selfRemove.status()).toBe(400);
    expect(await selfRemove.text()).toContain('Transfer ownership first');

    // Removing a member, then the team is as before.
    expect((await mg.api.delete(`/api/v1/teams/${teamId}/members/${extra.id}`)).status()).toBe(204);
    const members = (await (await owner.api.get(`/api/v1/teams/${teamId}/members`)).json()) as Array<{ userId: number }>;
    expect(members.map((m) => m.userId)).not.toContain(extra.id);
  });

  await test.step('11d. AC-1, AC-3. API (TR, ADLC trainer only): still a session reader — every management action and the team-wide routes are refused', async () => {
    const links = (await (await owner.api.get(`/api/v1/teams/${teamId}/repositories`)).json()) as Array<{ id: number }>;
    for (const [what, res] of [
      ['rename', await tr.api.patch(`/api/v1/teams/${teamId}`, { data: { name: 'by-trainer' } })],
      ['roles', await tr.api.patch(`/api/v1/teams/${teamId}/members/${m2.id}`, { data: { canInvite: true } })],
      ['remove', await tr.api.delete(`/api/v1/teams/${teamId}/members/${m2.id}`)],
      ['invite', await tr.api.post(`/api/v1/teams/${teamId}/invitations`, { data: { email: x.email } })],
      ['add repo', await tr.api.post(`/api/v1/teams/${teamId}/repositories`, { data: { repoUrl } })],
      ['unlink', await tr.api.delete(`/api/v1/teams/${teamId}/repositories/${links[0].id}/link`)],
      ['repo config', await tr.api.put(`${base}/settings/team?teamId=${teamId}`, { data: { config: { fileCategories: [] } } })],
      ['tools', await tr.api.put(`${base}/tool-monitoring/config?teamId=${teamId}`, { data: { paused: false, tools: [] } })],
      ['recompute', await tr.api.post(`${base}/recompute-all-sessions?teamId=${teamId}`)],
      ['export', await tr.api.get(`${base}/sessions/export-scope?teamId=${teamId}&${exportRange}`)],
      ['transfer', await tr.api.post(`/api/v1/teams/${teamId}/transfer`, { data: { userId: tr.id } })],
      ['delete', await tr.api.delete(`/api/v1/teams/${teamId}`)],
    ] as Array<[string, { status(): number }]>) {
      expect(res.status(), what).toBe(403);
    }
    // Routes that hide themselves from non-managers answer the outsider's 404.
    expect(await status(tr, `/api/v1/teams/${teamId}/invitations`)).toBe(404);
    expect((await tr.api.post(`/api/v1/teams/${teamId}/secret-patterns/test`, { data: PATTERN_PROBE })).status()).toBe(404);
    expect(await status(tr, `/api/v1/teams/${teamId}/secrets/aggregates`)).toBe(404);
    for (const path of teamWide) expect(await status(tr, path), path).toBe(403);
  });

  // The admin role grants no data access and no team powers (2026-10-21-private-repo-visibility).
  const admin = await users.user('admin', { label: 'rst-admin' });

  await test.step('12. API (ADMIN, not a member): no team in GET /teams; team detail, members, repositories, sessions, logs → 404; invite, remove member, unlink → 404 (FR-6)', async () => {
    const teams = (await (await admin.api.get('/api/v1/teams')).json()) as Array<{ id: number }>;
    expect(teams.map((t) => t.id)).not.toContain(teamId);
    for (const path of [
      `/api/v1/teams/${teamId}`,
      `/api/v1/teams/${teamId}/members`,
      `/api/v1/teams/${teamId}/repositories`,
      `${base}/sessions?teamId=${teamId}`,
      logsOf('m2'),
      teamWide[0],
    ]) {
      const res = await admin.api.get(path);
      expect(res.status(), path).toBe(404);
      expect(await res.text(), path).not.toContain(prompt('m2'));
    }
    const links = (await (await owner.api.get(`/api/v1/teams/${teamId}/repositories`)).json()) as Array<{ id: number }>;
    expect((await admin.api.post(`/api/v1/teams/${teamId}/invitations`, { data: { email: x.email } })).status()).toBe(404);
    expect((await admin.api.delete(`/api/v1/teams/${teamId}/members/${m2.id}`)).status()).toBe(404);
    expect((await admin.api.delete(`/api/v1/teams/${teamId}/repositories/${links[0].id}/link`)).status()).toBe(404);
    expect((await (await owner.api.get(`/api/v1/teams/${teamId}/repositories`)).json()) as unknown[]).toHaveLength(links.length);
  });

  await test.step('13. UI (ADMIN, not a member): no «Teams as Admin», no «View as Admin», the team page shows no «Viewing as Admin» and no member', async () => {
    const { context, page } = await browserAs(browser, stand.url, admin, '/#/teams');
    try {
      await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
      await expect(page.getByText('Teams as Admin')).toHaveCount(0);
      await expect(page.getByText('View as Admin')).toHaveCount(0);
      await expect(page.getByText(`Restricted-${runId}`)).toHaveCount(0);
      await page.goto(`/#/teams/${teamId}`);
      await expect(page.getByText('Viewing as Admin')).toHaveCount(0);
      await expect(page.getByText(m2.email)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step('14. API (ADMIN as a plain member): sees what a plain member sees — only own rows, other prompts and logs closed; no acknowledgement data', async () => {
    await inviteAndAccept(owner, admin, teamId);
    expect(((await (await admin.api.get('/api/v1/teams')).json()) as Array<{ id: number }>).map((t) => t.id)).toContain(teamId);
    expect(await list(admin)).toEqual([]);
    expect((await list(m2)).map((r) => r.sessionId)).toEqual([sid('m2')]);
    for (const path of perSession('m2')) expect(await status(admin, path), path).toBe(404);
    for (const path of teamWide) expect(await status(admin, path), path).toBe(403);
    const members = (await (await admin.api.get(`/api/v1/teams/${teamId}/members`)).json()) as Array<{ disclosureAcknowledgedAt: string | null }>;
    expect(members.length).toBeGreaterThan(1);
    expect(members.every((m) => m.disclosureAcknowledgedAt === null)).toBe(true);
  });

  // 2026-11-05 budgets-threshold-alerts (FR-7, DD-9, DD-17): team budgets in a restricted team.
  const teamScope = { teamId };

  await test.step('15. UI (MG, manager): the team Settings tab → «+ Add budget», a $1.00 monthly team budget; the plain member M2 cannot list it (403)', async () => {
    const { context, page } = await browserAs(browser, stand.url, mg, `/#/teams/${teamId}?ttab=settings`);
    try {
      const section = page.getByTestId('budgets-section');
      await expect(section).toBeVisible({ timeout: 15_000 });
      await section.getByTestId('budget-add').click();
      const form = page.getByTestId('budget-form');
      await expect(form).toContainText('Scope:');
      await form.getByTestId('budget-amount').fill('1');
      await form.getByTestId('budget-save').click();
      await expect(page.getByTestId('budget-row-month')).toContainText('$1.00');
    } finally {
      await context.close();
    }
    const listed = await listBudgets(owner.api, teamScope);
    expect(listed.canManage).toBe(true);
    expect(listed.budgets.map((b) => [b.scopeKind, b.period, b.amountMicros])).toEqual([['team', 'month', 1_000_000]]);
    expect(await status(m2, `/api/v1/teams/${teamId}/budgets`)).toBe(403);
    expect(await status(m2, `/api/v1/teams/${teamId}/budgets/events`)).toBe(403);
  });

  await test.step('16. API+UI (M2, plain member): the team Spend tab shows only M2’s own spend and no budget card while it is below the amount', async () => {
    const own = await getSpend(m2.api, teamScope, 'month', 'UTC');
    expect(own.restricted).toBe(true);
    expect(own.budget).toBeNull();
    expect(own.spendMicros).toBeLessThan(1_000_000);
    expect(own.slices).toEqual([]);
    expect(await status(m2, `/api/v1/teams/${teamId}/spend/sessions?period=month&offset=0&tz=UTC&slice=user&key=all`)).toBe(403);
    const { context, page } = await browserAs(browser, stand.url, m2, `/#/teams/${teamId}?ttab=spend`);
    try {
      await expect(page.getByTestId('spend-restricted')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('budget-card')).toHaveCount(0);
      await expect(page.getByTestId('spend-slices')).toHaveCount(0);
      // Team › Settings is visible to every member (its Secret patterns section, read-only);
      // the Budgets section inside it keeps the analytics gate.
      await page.getByTestId('tab-team-settings').click();
      await expect(page.getByTestId('team-secret-patterns')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('budgets-section')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  const heavy = `rst-${runId}-m2-heavy`;
  await test.step('17. M2 uploads a ≈ $3 session: now M2 sees the budget card with M2’s own spend only, still no slices and no User column', async () => {
    const key = await createApiKey(m2.api);
    await uploadPromptSession(
      api,
      key.key,
      { sessionId: heavy, prompt: prompt('m2-heavy'), repoUrl, at: recentAt(), usages: [{ input_tokens: 10, output_tokens: 200_000 }] },
      { db, userId: m2.id },
    );
    const own = await getSpend(m2.api, teamScope, 'month', 'UTC');
    expect(own.restricted).toBe(true);
    expect(own.budget?.amountMicros).toBe(1_000_000);
    expect(own.spendMicros).toBeGreaterThan(1_000_000);
    expect(own.slices).toEqual([]);
    const { context, page } = await browserAs(browser, stand.url, m2, `/#/teams/${teamId}?ttab=spend`);
    try {
      const card = page.getByTestId('budget-card');
      await expect(card).toBeVisible({ timeout: 15_000 });
      await expect(card).toContainText('your own spend');
      await expect(card.getByTestId('spend-total')).toHaveText(usd2(own.spendMicros));
      await expect(page.getByTestId('spend-slices')).toHaveCount(0);
      await expect(page.getByTestId('spend-slice-user')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step('18. UI+API (MG): the team Spend tab shows the whole team’s spend with its slices, including M2 in the User slice', async () => {
    const team = await getSpend(mg.api, teamScope, 'month', 'UTC');
    expect(team.restricted).toBe(false);
    expect(team.canManage).toBe(true);
    const users = team.slices.find((s) => s.kind === 'user');
    expect(users?.rows.map((r) => r.label)).toContain(m2.email);
    const { context, page } = await browserAs(browser, stand.url, mg, `/#/teams/${teamId}?ttab=spend`);
    try {
      await expect(page.getByTestId('budget-card').getByTestId('spend-total')).toHaveText(usd2(team.spendMicros), { timeout: 15_000 });
      const slices = page.getByTestId('spend-slices');
      await expect(slices).toBeVisible();
      await slices.getByTestId('spend-slice-user').click();
      await expect(slices.getByTestId('slice-row').filter({ hasText: m2.email })).toHaveCount(1);
      await expect(slices.getByTestId('slice-total')).toContainText(usd2(team.spendMicros));
    } finally {
      await context.close();
    }
  });
});
