// S-TEAM-05. Session rules of a team's repository link: the team sees only the sessions that the
// default policy and the rules on session tags let through (task 2026-12-22-team-repo-tag-subset,
// AC-1 to AC-3, AC-6 to AC-9, AC-12, AC-15, AC-16, AC-19 to AC-21). A feature no other scenario
// covers (the unrelated S-TEAM-05 planned in docs/qaa-overview was never written); it does not
// depend on the auth mode → mode A.
//
// Every session comes from `upload` below: a transcript with one MCP call and a fake secret in the
// prompt, and one OTEL call whose cost is a power of two, so a cost total names the exact set of
// sessions behind it. `expectTeamSees` compares every team view of a repository with that set.
//
// Covered elsewhere: the rules' language (algorithm rows session-tag-rules), the route answers and
// refusals (contract rows F12 / F17 / F28), a tag that changes the match, tags that are not from OTEL
// and Live (S-OTEL-01), the budget (S-BUDG-01), the M2M API (S-M2M-01), a deleted session (S-SLIFE-07).
//
// An unfinished recalculation is made by hand (`pauseRulesCheck`): a real one takes milliseconds here.
import type { Locator } from '@playwright/test';
import { randomBytes } from 'crypto';
import { test, expect, type ScenarioUser } from '../fixtures';
import { apiRequestLine, micros, MODEL_A, plus } from '../fixtures/otel/otel-lines';
import { createApiKey } from '../helpers/api-key';
import { getSpend, recentAt } from '../helpers/budgets';
import { exportRepo } from '../helpers/export-import';
import { repoFacts, teamFacts, uploadOtelChunk, uploadTranscript, waitForOtelProjected } from '../helpers/otel';
import { ownRepoId, rangeAround } from '../helpers/prompt-session';
import { fakeAwsKeyId, waitForSessionSecrets } from '../helpers/secrets';
import { openSession } from '../helpers/session-view';
import {
  addTeamRepo,
  browserAs,
  createTeam,
  inviteAndAccept,
  saveSessionRules,
  setMemberRoles,
  skipNewUserNudge,
  teamRepoLink,
  waitForSessionRules,
} from '../helpers/teams';
import { fetchToolSummary, uploadToolSessionTree, waitForToolUsage } from '../helpers/tool-monitoring';
import { readZip } from '../helpers/zip';

interface Person {
  user: ScenarioUser;
  key: string;
}

interface Session {
  id: string;
  prompt: string;
  usd: number;
  by: Person;
}

/** A repository as one team sees it: its link and the owner's repository row. */
interface TeamRepo {
  teamId: number;
  linkId: number;
  repoId: number;
}

interface VisibilityEntry {
  teamId: number;
  repoUrl: string;
  visible: boolean;
  reason: string;
  expression: string | null;
  matchedTags: Array<{ key: string; value: string }>;
}

test('@S-TEAM-05 session rules of a team repository: editor, every team view, reasons, several teams, late members @mode-a', async ({
  stand,
  api,
  db,
  users,
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const run = randomBytes(4).toString('hex');
  const repoUrl = `https://git.arrakis.test/scn/${run}/rules`;
  const base = recentAt(30);
  const range = rangeAround(base);
  const person = async (label: string): Promise<Person> => {
    const user = await users.user('user', { label: `tm05-${label}` });
    return { user, key: (await createApiKey(user.api)).key };
  };
  const owner = await person('owner');
  const manager = await person('mgr');
  const member = await person('mem');

  /** One more OTEL call of the session, with `tags` as the user's resource attributes. */
  const otelCall = async (s: Pick<Session, 'id' | 'by'>, usd: number, tags: Record<string, string>, n = 1) => {
    await uploadOtelChunk(
      api,
      s.by.key,
      s.id,
      [
        apiRequestLine(s.id, {
          requestId: `${s.id}-req-${n}`,
          querySource: 'repl_main_thread',
          model: MODEL_A,
          at: plus(base, 60 + n),
          costUsd: usd,
          input: 10,
          output: 5,
          resourceAttributes: tags,
        }),
      ],
      { db, userId: s.by.user.id },
    );
    await waitForOtelProjected(db, s.id);
  };
  const upload = async (by: Person, name: string, usd: number, tags: Record<string, string>): Promise<Session> => {
    const s: Session = { id: `tm05-${run}-${name}`, prompt: `${name} ${run} ${fakeAwsKeyId()}`, usd, by };
    await uploadToolSessionTree(
      api,
      by.key,
      { sessionId: s.id, repoUrl, prompt: s.prompt, at: base, steps: [{ mcp: 'mcp__scn__ping', result: 'pong' }] },
      { db, userId: by.user.id },
    );
    await otelCall(s, usd, tags);
    await waitForSessionSecrets(by.user.api, s.id, (r) => r.findings.length > 0);
    return s;
  };

  const { dev, stage, plain, theirs, repoId } = await test.step('setup: one repository; the owner’s sessions env=dev, env=stand and without a tag, the member’s env=stand', async () => {
    const dev = await upload(owner, 'dev', 1, { env: 'dev' });
    const stage = await upload(owner, 'stage', 2, { env: 'stand', variant: 'v2' });
    const plain = await upload(owner, 'plain', 4, {});
    const theirs = await upload(member, 'theirs', 8, { env: 'stand' });
    const repoId = await ownRepoId(owner.user.api, repoUrl);
    await waitForToolUsage(owner.user.api, repoId, { minCalls: 3 });
    await waitForToolUsage(member.user.api, await ownRepoId(member.user.api, repoUrl), { minCalls: 1 });
    return { dev, stage, plain, theirs, repoId };
  });
  const all = [dev, stage, plain, theirs];
  const R = `/api/v1/repositories/${repoId}`;

  const get = async <T>(viewer: ScenarioUser, path: string): Promise<T> => {
    const res = await viewer.api.get(path);
    expect(res.status(), path).toBe(200);
    const body: T = await res.json();
    return body;
  };
  const ids = (list: Array<{ sessionId: string }>) => list.map((s) => s.sessionId).sort();
  const idsOf = (sessions: Session[]) => sessions.map((s) => s.id).sort();
  const costOf = (sessions: Session[]) => micros(sessions.reduce((sum, s) => sum + s.usd, 0));

  /** Every view of a team with this one repository shows the owner exactly these sessions. */
  const expectTeamSees = async ({ teamId, linkId }: TeamRepo, sessions: Session[], when: string) => {
    const viewer = owner.user;
    const team = `teamId=${teamId}`;
    const [list, listIds, timeline, active, summary, facts, repoSpend, teamSpend, teamOtel, tools, tags, exportScope, link, secrets] =
      await Promise.all([
        get<Array<{ sessionId: string }>>(viewer, `${R}/sessions?${team}`),
        get<unknown>(viewer, `${R}/sessions/ids?${team}`),
        get<Array<{ sessionId: string }>>(viewer, `${R}/analytics/timeline?${team}&${range}`),
        get<{ sessions: Array<{ sessionId: string }> }>(viewer, `${R}/analytics/active-sessions?${team}&${range}`),
        get<{ totalSessions: number }>(viewer, `${R}/reports/executive-summary?${team}&${range}`),
        repoFacts(viewer, repoId, { teamId }),
        getSpend(viewer.api, { repoId, teamId }),
        getSpend(viewer.api, { teamId }),
        teamFacts(viewer, teamId),
        fetchToolSummary(viewer.api, repoId, teamId),
        get<{ tags: Record<string, Array<{ value: string; sessionCount: number }>> }>(viewer, `${R}/session-tags/values?${team}`),
        get<Array<{ sessionId: string }>>(
          viewer,
          `${R}/sessions/export-scope?${team}&from=${plus(base, -86_400).toISOString()}&to=${plus(base, 86_400).toISOString()}`,
        ),
        teamRepoLink(viewer, teamId, linkId),
        get<{ rows: Array<{ source: string; distinctSecrets: number }> }>(viewer, `/api/v1/teams/${teamId}/secrets/aggregates`),
      ]);
    const inIds = JSON.stringify(listIds);
    expect(
      {
        list: ids(list),
        listIds: all.filter((s) => inIds.includes(s.id)).map((s) => s.id).sort(),
        timeline: ids(timeline),
        activeSessions: ids(active.sessions),
        report: summary.totalSessions,
        otel: ids(facts.sessions),
        otelCost: Number(facts.kpis.totalCostUsdMicros),
        spend: { sessions: repoSpend.sessions, micros: repoSpend.spendMicros },
        teamSpend: { sessions: teamSpend.sessions, micros: teamSpend.spendMicros },
        teamOtel: { sessions: teamOtel.kpis.sessions, micros: Number(teamOtel.kpis.totalCostUsdMicros) },
        toolCalls: tools.body?.totals.calls,
        envTags: (tags.tags.env ?? []).reduce((n, v) => n + v.sessionCount, 0),
        exportScope: ids(exportScope),
        sessionCount: link.sessionCount,
        secrets: secrets.rows.filter((r) => r.source === 'prompt').reduce((n, r) => n + r.distinctSecrets, 0),
      },
      when,
    ).toEqual({
      list: idsOf(sessions),
      listIds: idsOf(sessions.filter((s) => all.includes(s))),
      timeline: idsOf(sessions),
      activeSessions: idsOf(sessions),
      report: sessions.length,
      otel: idsOf(sessions),
      otelCost: costOf(sessions),
      spend: { sessions: sessions.length, micros: costOf(sessions) },
      teamSpend: { sessions: sessions.length, micros: costOf(sessions) },
      teamOtel: { sessions: sessions.length, micros: costOf(sessions) },
      toolCalls: sessions.length,
      envTags: sessions.filter((s) => s !== plain).length,
      exportScope: idsOf(sessions),
      sessionCount: sessions.length,
      secrets: sessions.length,
    });
    // By a direct link too, for the owner of the session as well.
    for (const s of all) {
      const status = (await viewer.api.get(`${R}/sessions/${s.id}/logs?${team}`)).status();
      expect(status, `${when}: ${s.id} by a direct link`).toBe(sessions.includes(s) ? 200 : 404);
    }
  };

  const reasonsOf = (viewer: ScenarioUser, inRepo: number, s: Session, teamId?: number) =>
    get<VisibilityEntry[]>(
      viewer,
      `/api/v1/repositories/${inRepo}/sessions/${s.id}/team-visibility${teamId === undefined ? '' : `?teamId=${teamId}`}`,
    );

  const devTeam = await test.step('1. AC-1: a new link is "allow all" without rules and the team sees every session', async () => {
    const teamId = await createTeam(owner.user, `Dev-${run}`);
    await inviteAndAccept(owner.user, manager.user, teamId);
    await setMemberRoles(owner.user, teamId, manager.user.id, { isManager: true });
    await inviteAndAccept(owner.user, member.user, teamId);
    const devTeam: TeamRepo = { teamId, linkId: await addTeamRepo(owner.user, teamId, repoUrl), repoId };
    expect((await teamRepoLink(member.user, teamId, devTeam.linkId)).sessionRules).toEqual({
      defaultPolicy: 'allow',
      rules: [],
      status: 'applied',
    });
    await expectTeamSees(devTeam, all, 'before any rule');
    expect(await reasonsOf(owner.user, repoId, stage)).toEqual([]);
    return devTeam;
  });

  const dialog = page.getByTestId('session-rules-dialog');
  const preview = dialog.getByTestId('session-rules-preview');
  const save = dialog.getByTestId('session-rules-save');
  const openDialog = async (teamId: number) => {
    await page.goto('about:blank');
    await page.goto(`/#/teams/${teamId}`);
    await page.getByTestId('tab-team-repositories').click();
    await page.getByTestId('team-repo-edit-rules').click();
    await expect(dialog).toBeVisible();
  };
  /** Types into the key or value picker of a term; returns the first suggestion. */
  const search = async (term: Locator, picker: 'rule-key' | 'rule-value', text: string): Promise<Locator> => {
    await term.getByTestId(picker).click();
    await page.getByTestId('tag-picker-input').fill(text);
    return page.getByTestId('tag-picker-option').first();
  };

  await test.step('2. AC-6, UI: the constructor suggests the known tags, shows the text and the count, and refuses an incomplete rule', async () => {
    await skipNewUserNudge(page.context());
    await owner.user.signIn(page);
    await openDialog(devTeam.teamId);
    await expect(dialog.getByTestId('session-policy-allow')).toBeChecked();
    await expect(preview).toContainText('4 of 4 sessions will be visible, 1 of them untagged');

    await dialog.getByTestId('session-rules-add').click();
    const rule = dialog.getByTestId('session-rule');
    await expect(preview).toContainText('Fix rule 1');
    await expect(rule.getByTestId('rule-problem')).toContainText('Rule 1');
    await expect(save).toBeDisabled();

    const term = rule.getByTestId('rule-term');
    await term.getByTestId('rule-key').click();
    await expect(page.getByTestId('tag-picker-option')).toHaveText(['env', 'variant']);
    await page.getByTestId('tag-picker-option').filter({ hasText: 'env' }).click();
    const value = await search(term, 'rule-value', 'st');
    await expect(value, 'an unfinished word can be used as it is').toContainText('Use "st"');
    const known = page.getByTestId('tag-picker-option').filter({ hasText: /^stand/ });
    await expect(known).toContainText('2 sessions');
    await known.click();
    await expect(rule.getByTestId('rule-expression')).toHaveText('env=stand');
    await expect(preview).toContainText('2 of 4 sessions will be visible, 1 of them untagged');

    // A second term: `or not variant=v2` matches every other session.
    await rule.getByTestId('rule-add-term').click();
    await (await search(term.nth(1), 'rule-key', 'variant')).click();
    await (await search(term.nth(1), 'rule-value', 'v2')).click();
    await term.nth(1).getByTestId('rule-not').click();
    await rule.getByTestId('rule-joiner').selectOption('or');
    await expect(rule.getByTestId('rule-expression')).toHaveText('env=stand or not variant=v2');
    await expect(preview).toContainText('0 of 4 sessions will be visible, 0 of them untagged');
    await term.nth(1).getByTestId('rule-remove-term').click();
    await expect(preview).toContainText('2 of 4 sessions will be visible');

    await save.click();
    await expect(dialog).toHaveCount(0);
    await waitForSessionRules(owner.user, devTeam.teamId, devTeam.linkId);
  });

  await test.step('3. AC-2, AC-7, AC-12: "allow all" + deny env=stand hides those sessions, which existed before the rule, from every team view; personal views keep all sessions', async () => {
    await expectTeamSees(devTeam, [dev, plain], 'allow all, deny env=stand');
    expect(ids(await get(owner.user, `${R}/sessions`))).toEqual(idsOf([dev, stage, plain]));
    expect(Number((await repoFacts(owner.user, repoId)).kpis.totalCostUsdMicros)).toBe(costOf([dev, stage, plain]));
    expect((await getSpend(owner.user.api, { repoId })).spendMicros).toBe(costOf([dev, stage, plain]));

    // The member's own session is hidden from the member in the team view, not in the personal one.
    const theirRepo = `/api/v1/repositories/${await ownRepoId(member.user.api, repoUrl)}`;
    expect(ids(await get(member.user, `${theirRepo}/sessions?teamId=${devTeam.teamId}`))).toEqual([]);
    expect(ids(await get(member.user, `${theirRepo}/sessions`))).toEqual([theirs.id]);

    const { zip } = await exportRepo(owner.user.api, repoId, { scope: 'all', teamId: devTeam.teamId });
    const archive = [...readZip(zip).values()].map((b) => b.toString('utf8')).join('\n');
    expect(all.filter((s) => archive.includes(s.id))).toEqual([dev, plain]);
  });

  await test.step('4. AC-9, UI: a plain member sees the policy and the expression of the link, and no way to edit them', async () => {
    const { context, page: memberPage } = await browserAs(browser, stand.url, member.user, `/#/teams/${devTeam.teamId}`);
    try {
      await memberPage.getByTestId('tab-team-repositories').click();
      const row = memberPage.getByTestId('team-repo-row');
      await expect(row.getByTestId('team-repo-session-rules')).toContainText('Allow all');
      await expect(row.getByTestId('team-repo-session-rule')).toHaveText(['env=stand']);
      await expect(memberPage.getByTestId('team-repo-edit-rules')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step('5. AC-16: the Summary tab shows the owner and the manager the rule of the team it is opened in; the personal view and a plain member get nothing', async () => {
    const tile = page.getByTestId('session-team-rule');
    expect(await reasonsOf(owner.user, repoId, stage)).toMatchObject([
      { teamId: devTeam.teamId, visible: false, reason: 'rule', expression: 'env=stand' },
    ]);
    await openSession(page, owner.user, repoId, stage.id, { tab: 'summary' });
    await expect(page.getByTestId('summary-executive-band')).toBeVisible({ timeout: 20_000 });
    await expect(tile).toHaveCount(0);
    await openSession(page, owner.user, repoId, plain.id, { tab: 'summary', teamId: devTeam.teamId });
    await expect(tile).toHaveText('Team ruleAllow allnone of 1 rule', { timeout: 20_000 });

    const asManager = await browserAs(browser, stand.url, manager.user);
    try {
      await openSession(asManager.page, manager.user, repoId, dev.id, { tab: 'summary', teamId: devTeam.teamId });
      await expect(asManager.page.getByTestId('session-team-rule')).toHaveText('Team ruleAllow allnone of 1 rule', { timeout: 20_000 });
    } finally {
      await asManager.context.close();
    }

    const theirRepoId = await ownRepoId(member.user.api, repoUrl);
    expect(await reasonsOf(member.user, theirRepoId, theirs)).toEqual([]);
  });

  const standTeam = await test.step('6. AC-3, AC-8, AC-12: "deny all" shows nothing without a rule; the dev team allows env=dev, the stand team env=stand, and each sees its own part', async () => {
    const teamId = await createTeam(owner.user, `Stand-${run}`);
    await inviteAndAccept(owner.user, member.user, teamId);
    const standTeam: TeamRepo = { teamId, linkId: await addTeamRepo(owner.user, teamId, repoUrl), repoId };
    await saveSessionRules(owner.user, teamId, standTeam.linkId, 'deny');
    await expectTeamSees(standTeam, [], 'deny all without rules');

    await saveSessionRules(owner.user, teamId, standTeam.linkId, 'deny', ['env=stand']);
    await saveSessionRules(manager.user, devTeam.teamId, devTeam.linkId, 'deny', ['env=dev']);
    await expectTeamSees(standTeam, [stage, theirs], 'deny all, allow env=stand');
    await expectTeamSees(devTeam, [dev], 'deny all, allow env=dev');

    // AC-16: the owner sees the expression that lets the session in, the plain member sees no rule.
    await openSession(page, owner.user, repoId, stage.id, { tab: 'summary', teamId });
    await expect(page.getByTestId('session-team-rule')).toHaveText('Team ruleenv=stand1 of 1 rule', { timeout: 20_000 });
    const asMember = await browserAs(browser, stand.url, member.user);
    try {
      const answered = asMember.page.waitForResponse((r) => r.url().includes('/team-visibility'));
      await openSession(asMember.page, member.user, await ownRepoId(member.user.api, repoUrl), theirs.id, { tab: 'summary', teamId });
      expect((await answered).status()).toBe(200);
      await expect(asMember.page.getByTestId('summary-executive-band')).toBeVisible({ timeout: 20_000 });
      await expect(asMember.page.getByTestId('session-team-rule')).toHaveCount(0);
    } finally {
      await asMember.context.close();
    }

    // Many long rules must not break the tile, its dialog or the row of the Repositories tab.
    const long = `(env=stand or region=eu) and not (variant=v3 or ${Array.from({ length: 30 }, (_, i) => `team.name=payments-${i}`).join(' or ')})`;
    const many = [...Array.from({ length: 10 }, (_, i) => `feature=f${i} and not env=dev`), long, 'not env=dev'];
    await saveSessionRules(owner.user, teamId, standTeam.linkId, 'deny', many);
    await page.reload();
    const tile = page.getByTestId('session-team-rule');
    await expect(tile).toContainText('2 of 12 rules', { timeout: 20_000 });
    expect((await tile.boundingBox())!.height, 'the tile stays a tile').toBeLessThan(140);
    await tile.click();
    const dialog = page.getByTestId('team-rule-dialog');
    await expect(dialog.getByTestId('team-rule-result')).toHaveText('Deny allexcept sessions that match a rule: 2 of 12 match this session');
    const rows = dialog.getByTestId('team-rule-row');
    await expect(rows).toHaveCount(12);
    await expect(rows.nth(0)).toHaveText(`11Matched${long}`);
    await expect(rows.nth(1)).toHaveText('12Matchednot env=dev');
    await expect(rows.nth(2)).toHaveText('1No matchfeature=f0 and not env=dev');
    await expect(dialog.getByTestId('team-rule-tags').locator('code')).toHaveText(['env=stand', 'variant=v2']);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await page.goto(`/#/teams/${teamId}`);
    await page.getByTestId('tab-team-repositories').click();
    const summary = page.getByTestId('team-repo-session-rules');
    await expect(summary.getByTestId('team-repo-session-rule')).toHaveCount(3);
    await summary.getByRole('button', { name: '+9 more' }).click();
    await expect(summary.getByTestId('team-repo-session-rule')).toHaveCount(12);
    await page.getByTestId('team-repo-edit-rules').click();
    // region=eu, variant=v3 and 30 teams: one hint, not 32.
    await expect(page.getByTestId('session-rule').nth(10).getByTestId('rule-hint-not-seen')).toHaveText(
      'Not seen yet: region=eu, variant=v3, team.name=payments-0 and 29 more. The rule takes them into account as soon as a session gets them.',
    );
    await page.getByTestId('session-rules-dialog').getByRole('button', { name: 'Cancel' }).click();
    await saveSessionRules(owner.user, teamId, standTeam.linkId, 'deny', ['env=stand']);
    return standTeam;
  });

  /** The state of a recalculation that has checked the sessions up to `last` and stopped there. */
  const pauseRulesCheck = async ({ linkId }: TeamRepo, last: Session | null) => {
    await db.query(
      `INSERT INTO team_session_rules_queue (team_repository_id, cursor_session_id, next_attempt_at)
       VALUES ($1, coalesce((SELECT id FROM sessions WHERE session_id = $2), 0), now() + interval '1 day')
       ON CONFLICT (team_repository_id) DO UPDATE SET cursor_session_id = excluded.cursor_session_id`,
      [linkId, last?.id ?? null],
    );
  };
  const resumeRulesCheck = async ({ teamId, linkId }: TeamRepo) => {
    await db.query('UPDATE team_session_rules_queue SET next_attempt_at = now() WHERE team_repository_id = $1', [linkId]);
    await waitForSessionRules(owner.user, teamId, linkId);
  };

  await test.step('7. AC-15: until the recalculation reaches a session, no team view shows it, under either policy; then the view fills up', async () => {
    await saveSessionRules(owner.user, devTeam.teamId, devTeam.linkId, 'allow', ['env=stand']);
    await pauseRulesCheck(devTeam, null);
    await pauseRulesCheck(standTeam, null);
    await expectTeamSees(devTeam, [], 'allow all, nothing checked');
    await expectTeamSees(standTeam, [], 'deny all, nothing checked');
    await pauseRulesCheck(devTeam, stage);
    await pauseRulesCheck(standTeam, stage);
    await expectTeamSees(devTeam, [dev], 'allow all, checked up to the second session');
    await expectTeamSees(standTeam, [stage], 'deny all, checked up to the second session');

    expect((await reasonsOf(owner.user, repoId, plain)).map((e) => [e.visible, e.reason])).toEqual([
      [false, 'not-checked-yet'],
      [false, 'not-checked-yet'],
    ]);
    await page.goto('about:blank');
    await page.goto(`/#/teams/${devTeam.teamId}`);
    await page.getByTestId('tab-team-repositories').click();
    const status = page.getByTestId('team-repo-rules-status');
    await expect(status).toContainText('Applying rules');

    await resumeRulesCheck(devTeam);
    await resumeRulesCheck(standTeam);
    await expect(status, 'the open tab notices the end by itself').toHaveCount(0, { timeout: 15_000 });
    await expectTeamSees(devTeam, [dev, plain], 'allow all, all checked');
    await expectTeamSees(standTeam, [stage, theirs], 'deny all, all checked');
  });

  await test.step('8. AC-21, UI: a rule on a tag typed by hand that no session has yet is saved with a hint; the first session that gets the tag leaves the team at once', async () => {
    await openDialog(devTeam.teamId);
    const rule = dialog.getByTestId('session-rule');
    await expect(rule.getByTestId('rule-expression'), 'a saved rule is shown').toHaveText('env=stand');
    await rule.getByTestId('rule-remove').click();
    await dialog.getByTestId('session-rules-add').click();
    const term = rule.getByTestId('rule-term');

    // A key Log Hub never stores is a warning, not an error.
    await (await search(term, 'rule-key', 'service.name')).click();
    await expect(rule.getByTestId('rule-hint-never-stored')).toContainText('Log Hub never stores');

    const key = await search(term, 'rule-key', 'tag1');
    await expect(key).toContainText('Use "tag1"');
    await expect(key).toContainText('not seen yet');
    await key.click();
    await (await search(term, 'rule-value', 'value1')).click();
    await expect(rule.getByTestId('rule-expression')).toHaveText('tag1=value1');
    await expect(rule.getByTestId('rule-hint-not-seen')).toContainText('Sessions will be hidden as soon as they get this tag.');
    await expect(preview).toContainText('4 of 4 sessions will be visible');
    await save.click();
    await expect(dialog).toHaveCount(0);
    await waitForSessionRules(owner.user, devTeam.teamId, devTeam.linkId);
    await expectTeamSees(devTeam, all, 'deny a tag nobody has');

    await otelCall(plain, 0, { tag1: 'value1' }, 2);
    expect(ids(await get(owner.user, `${R}/sessions?teamId=${devTeam.teamId}`))).toEqual(idsOf([dev, stage, theirs]));
    await expectTeamSees(devTeam, [dev, stage, theirs], 'a session got the denied tag');
  });

  await test.step('9. AC-19: sessions that a new member recorded before joining follow the rules from the first moment', async () => {
    await saveSessionRules(owner.user, devTeam.teamId, devTeam.linkId, 'allow', ['env=stand']);
    const late = await person('late');
    const lateStand = await upload(late, 'latestand', 16, { env: 'stand' });
    const lateDev = await upload(late, 'latedev', 32, { env: 'dev' });
    await waitForToolUsage(late.user.api, await ownRepoId(late.user.api, repoUrl), { minCalls: 2 });
    await inviteAndAccept(owner.user, late.user, devTeam.teamId);
    all.push(lateStand, lateDev);
    await expectTeamSees(devTeam, [dev, plain, lateDev], 'a member joined');
    expect((await teamRepoLink(owner.user, devTeam.teamId, devTeam.linkId)).sessionRules.status).toBe('applied');
  });

  await test.step('10. AC-20: a session in two repositories of one team, allowed by one link and denied by the other, is only in the allowing one and counts once for the team', async () => {
    const urls = [`https://git.arrakis.test/scn/${run}/allows`, `https://git.arrakis.test/scn/${run}/denies`];
    const session = async (name: string, repoUrls: string[], usd: number, tags: Record<string, string>): Promise<Session> => {
      const s: Session = { id: `tm05-${run}-${name}`, prompt: `${name} ${run}`, usd, by: owner };
      const requestIds = repoUrls.map((_, i) => `${s.id}-req-${i + 1}`);
      await uploadTranscript(api, owner.key, { sessionId: s.id, prompt: s.prompt, repoUrls, branch: 'main', at: base, requestIds }, { db, userId: owner.user.id });
      await otelCall(s, usd, tags);
      return s;
    };
    const both = await session('both', urls, 1, { env: 'dev' });
    const other = await session('other', [urls[1]], 2, {});
    const teamId = await createTeam(owner.user, `Both-${run}`);
    const [allowing, denying] = [await addTeamRepo(owner.user, teamId, urls[0]), await addTeamRepo(owner.user, teamId, urls[1])];
    await saveSessionRules(owner.user, teamId, allowing, 'deny', ['env=dev']);
    await saveSessionRules(owner.user, teamId, denying, 'allow', ['env=dev']);
    const [allowingRepo, denyingRepo] = [await ownRepoId(owner.user.api, urls[0]), await ownRepoId(owner.user.api, urls[1])];

    for (const [inRepo, visible] of [
      [allowingRepo, both],
      [denyingRepo, other],
    ] as const) {
      expect(ids(await get(owner.user, `/api/v1/repositories/${inRepo}/sessions?teamId=${teamId}`))).toEqual([visible.id]);
      const spend = await getSpend(owner.user.api, { repoId: inRepo, teamId });
      expect([spend.sessions, spend.spendMicros]).toEqual([1, costOf([visible])]);
      expect(ids((await repoFacts(owner.user, inRepo, { teamId })).sessions)).toEqual([visible.id]);
    }
    const teamSpend = await getSpend(owner.user.api, { teamId });
    expect([teamSpend.sessions, teamSpend.spendMicros]).toEqual([2, costOf([both, other])]);
    const facts = await teamFacts(owner.user, teamId);
    expect([facts.kpis.sessions, Number(facts.kpis.totalCostUsdMicros)]).toEqual([2, costOf([both, other])]);
    expect(Object.fromEntries(facts.repositories.map((r) => [r.repoUrl, Number(r.costUsdMicros)]))).toEqual({
      [urls[0]]: costOf([both]),
      [urls[1]]: costOf([other]),
    });

    expect((await reasonsOf(owner.user, allowingRepo, both)).map((e) => [e.repoUrl, e.visible, e.matchedTags])).toEqual([
      [urls[0], true, [{ key: 'env', value: 'dev' }]],
      [urls[1], false, [{ key: 'env', value: 'dev' }]],
    ]);
    // The tile shows the rule that lets the session into this team, not the one that refuses it.
    await openSession(page, owner.user, allowingRepo, both.id, { tab: 'summary', teamId });
    await expect(page.getByTestId('session-team-rule')).toHaveText(['Team ruleenv=dev1 of 1 rule'], { timeout: 20_000 });
  });
});
