// S-SESS-12. Raw Logs are for the owner (and, in a team view, for the roles that read the team's
// prompts: team owner, managers, ADLC trainers); anyone else is refused
// (docs/qaa-overview/scenarios/03-session-view-reports-golden.md §S-SESS-12; no mode in the design
// → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// Data: GS-01 uploaded by its owner U1 through POST /api/v2/logs (DD SC3). Team T is `restricted`
// (the default) and owned by TO, who adds the repository URL; U1 is a member (acknowledged by
// accepting), U2 is a member with the `manager` flag, U3 a plain member; plus an app admin who is
// not in T — the admin role grants no data access (2026-10-21-private-repo-visibility).
//
// Who is «the second user» (design: «участник общей команды, ограниченной по доступу»): in a
// restricted team a plain member does not see other members' sessions at all. U2 is a manager:
// until 2026-12-09 the one role that listed U1's session (prompt masked) but was refused its logs;
// since then a manager is a co-owner and reads the prompt and the Raw Logs like the team owner, so
// no team role any more sees a session without its Raw Logs tab (steps 4–5).
//
// Code facts that differ from the design text:
//   - the leading rows without a timestamp (`mode`, `permission-mode`, `system-context`) stay at the
//     top; rows without a timestamp further down (`ai-title`, `last-prompt`) inherit their
//     neighbour's position, so «without timestamp first» holds for the leading block only.
//   - GS-01's usage is the legacy shape without `cache_creation`, so the expanded assistant row shows
//     Input/Output/Cache read/Cache write, without TTL buckets.
//   - there is no type filter or sort control on the tab; the rows are read in their order.
//
// Replaces:
//   - tests/e2e/raw-logs-owner-api.spec.ts (5)
//   - tests/e2e/session-raw-logs.spec.ts (13)
//   - client/src/viewer/__tests__/components/RawLogsTab.test.tsx (19)
//   - client/src/viewer/__tests__/unit/raw-logs.test.ts (38, part ≈ 18)
import type { Locator, Page } from '@playwright/test';
import { createHash } from 'crypto';
import { test, expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import { loadExpected } from '../helpers/golden';
import { ndjson, postLogs } from '../helpers/ingest';
import { promptSessionBodies } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { openSession, revealSessionTab, uploadGoldenRepo } from '../helpers/session-view';
import { addTeamRepo, createTeam, inviteAndAccept, setMemberRoles } from '../helpers/teams';

const FIRST_PROMPT = 'Add a /health endpoint to the app and document it';

function rawLogRows(page: Page): Locator {
  return page.locator('table', { has: page.locator('th', { hasText: 'Type' }) }).locator('tbody > tr.cursor-pointer');
}

async function rowTypes(page: Page): Promise<string[]> {
  return (await rawLogRows(page).locator('td:nth-child(2)').allInnerTexts()).map((t) => t.trim());
}

test('@S-SESS-12 Raw Logs only for the owner; anyone else gets 403 @mode-a', async ({ api, db, users, page, browser, stand }) => {
  test.setTimeout(180_000);
  const E = loadExpected('gs-01').roots[0];
  const u1 = await users.user('user', { label: 'ss12-owner' });
  const teamOwner = await users.user('user', { label: 'ss12-teamowner' });
  const u2 = await users.user('user', { label: 'ss12-manager' });
  const u3 = await users.user('user', { label: 'ss12-member' });
  const admin = await users.user('admin', { label: 'ss12-admin' });

  const { repo, teamId } = await test.step('setup: GS-01 by U1; restricted team T (owner TO) with U1, U2 (manager), U3; the repo in T', async () => {
    const repo = await uploadGoldenRepo(api, db, u1, ['gs-01']);
    const teamId = await createTeam(teamOwner, `ss12-${repo.runId}`);
    for (const m of [u1, u2, u3]) await inviteAndAccept(teamOwner, m, teamId, 'restricted');
    await setMemberRoles(teamOwner, teamId, u2.id, { isManager: true });
    await addTeamRepo(teamOwner, teamId, repo.repoUrl);
    return { repo, teamId };
  });
  const sid = repo.rootId('gs-01');
  const logsPath = (teamParam?: number) =>
    `/api/v1/repositories/${repo.repoId}/sessions/${encodeURIComponent(sid)}/logs${teamParam !== undefined ? `?teamId=${teamParam}` : ''}`;

  await test.step('1. U1 opens GS-01: the Raw Logs tab carries the lock hint «Only visible to you»', async () => {
    await openSession(page, u1, repo.repoId, sid);
    const tab = await revealSessionTab(page, 'raw-logs');
    await expect(tab).toBeVisible();
    await tab.hover();
    await expect(page.getByText('Only visible to you', { exact: true })).toBeVisible();
    await tab.click();
    await expect(page).toHaveURL(/tab=raw-logs/);
  });

  await test.step('2. the rows: every service type of the transcript, leading rows without timestamp first; assistant row expands', async () => {
    await expect(rawLogRows(page).first()).toBeVisible();
    const types = await rowTypes(page);
    for (const t of E.rawLogServiceLines as string[]) expect(types, t).toContain(t);
    const timestamps = (await rawLogRows(page).locator('td:nth-child(1)').allInnerTexts()).map((t) => t.trim());
    const firstTimed = timestamps.findIndex((t) => t !== '—');
    expect(firstTimed).toBeGreaterThan(0);
    expect(types.slice(0, firstTimed).sort()).toEqual(['mode', 'permission-mode', 'system-context']);

    const assistant = rawLogRows(page).filter({ has: page.locator('td:nth-child(2)', { hasText: /^\s*assistant\s*$/ }) }).first();
    await assistant.click();
    const details = assistant.locator('xpath=following-sibling::tr[1]');
    await expect(details).toContainText('Model');
    await expect(details).toContainText(E.model);
    await expect(details).toContainText('Stop reason');
    await expect(details).toContainText('Input tokens');
    await expect(details).toContainText('Cache read');

    for (const t of ['permission-mode', 'ai-title', 'system-context']) {
      const row = rawLogRows(page).filter({ has: page.locator('td:nth-child(2)', { hasText: new RegExp(`^\\s*${t}\\s*$`) }) }).first();
      await row.click();
      await expect(row.locator('xpath=following-sibling::tr[1]'), t).toBeVisible();
    }
  });

  await test.step('3. no `type: artisyn` row is shown, although the API returns the artisyn lines', async () => {
    expect(await rowTypes(page)).not.toContain('artisyn');
    const res = await u1.api.get(logsPath());
    expect(res.status()).toBe(200);
    const { main } = (await res.json()) as { main: Array<{ type?: string }> };
    expect(main.some((e) => e.type === 'artisyn')).toBe(true);
  });

  await test.step('4. AC-2 (2026-12-09). U2 (manager in restricted T, a co-owner) opens the session with tab=raw-logs: the prompt and the Raw Logs tab are there, as for the team owner', async () => {
    const list = await u2.api.get(`/api/v1/repositories/${repo.repoId}/sessions?teamId=${teamId}`);
    expect(list.status()).toBe(200);
    const rows = (await list.json()) as Array<{ sessionId: string; firstPrompt: string | null }>;
    expect(rows.map((r) => r.sessionId)).toEqual([sid]);
    expect(rows[0].firstPrompt, 'a manager sees the prompt').toBe(FIRST_PROMPT);

    const context = await browser.newContext({ baseURL: stand.url });
    try {
      const other = await context.newPage();
      await openSession(other, u2, repo.repoId, sid, { tab: 'raw-logs', teamId });
      await expect(other).toHaveURL(/tab=raw-logs/);
      await expect(rawLogRows(other).first()).toBeVisible({ timeout: 15_000 });
    } finally {
      await context.close();
    }
  });

  await test.step('5. U2 and U3: GET .../logs with teamId — the manager 200 with the prompt, the plain member (who does not see the session) 404; without teamId U1’s repository is not theirs → 404 (FR-6)', async () => {
    const managerLogs = await u2.api.get(logsPath(teamId));
    expect(managerLogs.status()).toBe(200);
    expect(await managerLogs.text()).toContain(FIRST_PROMPT);
    for (const [who, user, path] of [
      ['U2 manager', u2, logsPath()],
      ['U3 member', u3, logsPath(teamId)],
      ['U3 member', u3, logsPath()],
    ] as Array<[string, ScenarioUser, string]>) {
      const res = await user.api.get(path);
      expect(res.status(), `${who} ${path}`).toBe(404);
      expect(await res.text(), `${who} ${path}`).not.toContain(FIRST_PROMPT);
    }
  });

  await test.step('6. the app admin (not in T) opens the same session: «Repository not found» (FR-6), no Raw Logs tab, no prompt; the API → 404 with and without teamId (FR-6)', async () => {
    const context = await browser.newContext({ baseURL: stand.url });
    try {
      const other = await context.newPage();
      await openSession(other, admin, repo.repoId, sid, { tab: 'raw-logs' });
      // FR-6: the same answer as for an unknown repository id.
      await expect(other.getByText('Repository not found')).toBeVisible();
      await expect(other.getByTestId('tab-session-raw-logs')).toHaveCount(0);
      await expect(other.getByText(FIRST_PROMPT)).toHaveCount(0);
    } finally {
      await context.close();
    }
    for (const path of [logsPath(), logsPath(teamId)]) {
      const res = await admin.api.get(path);
      expect(res.status(), path).toBe(404);
      expect(await res.text(), path).not.toContain(FIRST_PROMPT);
    }
  });

  await test.step('7. with ?teamId=: the team owner gets the logs (200), a plain member does not (404: not in the plain member’s restricted scope)', async () => {
    const res = await teamOwner.api.get(logsPath(teamId));
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain(FIRST_PROMPT);
    expect((await u3.api.get(logsPath(teamId))).status()).toBe(404);
  });
  await test.step('8. FR-23: the team owner reads U1’s session with only the metadata of U1’s personal harness — user skills, git-untracked files and user-scope MCP configs lose their bodies; tracked project entries keep them; the same holds for the pre-2.22.0 lines a frozen old hook sends; U1 still reads everything', async () => {
    const secret = (what: string) => `SECRET-${what}-${repo.runId}`;
    const s = { sessionId: `ss12-harness-${repo.runId}`, prompt: `harness ${repo.runId}`, repoUrl: repo.repoUrl };
    const snapshotId = createHash('sha256').update(s.sessionId).digest('hex');
    const bodies = promptSessionBodies(s);
    const artisyn = bodies.artisyn.trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    artisyn.push(
      { type: 'harness-snapshot-ref', snapshotId },
      {
        type: 'harness-snapshot',
        snapshotId,
        schemaVersion: 1,
        perToolDetailSupported: true,
        skills: [
          { name: 'personal', kind: 'skill', source: 'user', description: 'mine', body: secret('user-skill'), path: '~/.claude/skills/personal/SKILL.md', bytes: 40, contentHash: 'a'.repeat(64), gitStatus: 'outside-repo' },
          { name: 'scratch', kind: 'skill', source: 'project', description: 'untracked', body: secret('untracked-skill'), path: '.claude/skills/scratch/SKILL.md', bytes: 40, contentHash: 'b'.repeat(64), gitStatus: 'untracked' },
          { name: 'shared', kind: 'skill', source: 'project', description: 'in the repo', body: `SHARED-${repo.runId}`, path: '.claude/skills/shared/SKILL.md', bytes: 40, contentHash: 'c'.repeat(64), gitStatus: 'tracked' },
        ],
        agents: [],
        mcpServers: [
          { name: 'personal-mcp', command: 'C:/tools/mcp.exe', args: `--token ${secret('mcp-token')}`, configSource: 'user' },
          { name: 'team-mcp', command: 'node', args: 'server.js', configSource: 'project' },
        ],
        systemContext: null,
      },
      // What a frozen pre-2.22.0 hook sends instead of the snapshot (synthetic definition lines).
      {
        type: 'skill-definitions',
        timestamp: new Date(Date.now() - 23 * 3_600_000).toISOString(),
        skills: [{ name: 'legacy-personal', source: 'user', description: 'old hook', body: secret('legacy-skill') }],
      },
      {
        type: 'mcp-config',
        timestamp: new Date(Date.now() - 23 * 3_600_000).toISOString(),
        servers: [{ name: 'legacy-mcp', command: 'C:/legacy/mcp.exe', args: `--key ${secret('legacy-mcp')}`, configSource: 'user' }],
      },
    );
    const key = await createApiKey(u1.api);
    const up1 = await postLogs(api, key.key, { sessionId: s.sessionId, type: 'artisyn', snapshotId, snapshotFull: '1' }, ndjson(artisyn));
    expect(up1.status()).toBe(201);
    expect((await postLogs(api, key.key, { sessionId: s.sessionId, type: 'claude' }, bodies.claude)).status()).toBe(201);
    await waitForQueueIdle(db, u1.id);
    const path = (teamParam?: number) =>
      `/api/v1/repositories/${repo.repoId}/sessions/${encodeURIComponent(s.sessionId)}/logs${teamParam !== undefined ? `?teamId=${teamParam}` : ''}`;

    interface Snapshot {
      skills: Array<{ name: string; body: string; description: string }>;
      mcpServers: Array<{ name: string; command: string; args: string }>;
    }
    const own = await u1.api.get(path());
    expect(own.status()).toBe(200);
    const ownText = await own.text();
    for (const what of ['user-skill', 'untracked-skill', 'mcp-token', 'legacy-skill', 'legacy-mcp']) expect(ownText, `owner sees ${what}`).toContain(secret(what));
    const ownSnap = (JSON.parse(ownText) as { harnessSnapshot: Snapshot | null }).harnessSnapshot;
    expect(ownSnap?.skills.find((k) => k.name === 'personal')?.body).toBe(secret('user-skill'));

    const team = await teamOwner.api.get(path(teamId));
    expect(team.status()).toBe(200);
    const teamText = await team.text();
    for (const what of ['user-skill', 'untracked-skill', 'mcp-token', 'legacy-skill', 'legacy-mcp']) {
      expect(teamText, `team owner never sees ${what}`).not.toContain(secret(what));
    }
    const snap = (JSON.parse(teamText) as { harnessSnapshot: Snapshot | null }).harnessSnapshot;
    expect(snap, 'the snapshot is still there, as metadata').not.toBeNull();
    expect(snap!.skills.find((k) => k.name === 'personal')).toMatchObject({ body: '', description: 'mine' });
    expect(snap!.skills.find((k) => k.name === 'scratch')).toMatchObject({ body: '' });
    expect(snap!.skills.find((k) => k.name === 'shared')).toMatchObject({ body: `SHARED-${repo.runId}` });
    expect(snap!.mcpServers.find((m) => m.name === 'personal-mcp')).toMatchObject({ command: '', args: '' });
    expect(snap!.mcpServers.find((m) => m.name === 'team-mcp')).toMatchObject({ command: 'node', args: 'server.js' });
    expect(teamText, 'names stay').toContain('legacy-personal');
  });
});

