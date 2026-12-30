// S-SECRETS-01. Secret leak audit end to end (2026-12-06-transcript-secret-audit, AC-5 – AC-13;
// mode A): sessions uploaded through the real hook path are scanned in the background, and the
// findings, OK marks, team views and settings behave as the requirements say.
//
// Uploads: the owner's four sessions go through the CURRENT source hook (UserPromptSubmit, then
// Stop) on a throwaway project whose `.claude/settings.json` holds `Read(...)` deny rules; the
// peer's session goes through the FROZEN 3.4.0 hook (an "older hook": no `denyReadRules` in its
// harness snapshot). The outsider's session goes through `POST /api/v2/logs` the way the hook
// sends it (helpers/prompt-session.ts). Every secret value is generated at run time
// (helpers/secrets.ts) — no literal key lives in the repository.
//
// Fixture sessions of the owner:
//   S1 — a key K1 in a prompt and in a Bash call, a token T1 in a Read result of `.env` and in an
//        MCP call (`mcp__github__create_issue`), and `git status --short` output showing `A pat.key`
//        (the AC-3 / AC-7 shape); later a Bash call with T1 is appended (append scan, new source);
//   S2 — one key K2 in a prompt (session tab "OK, this secret" → clean);
//   S3 — no secret at all (clean session);
//   S4 — one key K4 in a prompt (deleted from the report's occurrence row, AC-13).
// The peer's session SB holds K1 (cross-user linking, AC-6), a team-format token TT (team pattern,
// AC-2b) and a long run of `a` (the catastrophic pattern's time limit).
//
// Step 16b (2026-12-29-profiling-findings-fix, FR-12) adds a repository pattern while a scan batch
// is running: S5 is held at its write by a row lock of the test, after its configuration was read.
//
// Not walked here, by design: the rule-set version bump (AC-8) is a code constant — the backfill
// marks rows of another version pending, which no scenario can change at run time; the rebuild
// governor's pause is the shared drain mechanism, capped to 2 s on the stand (modes.ts); "an older
// server accepts the new snapshot" is the hook API's additive-field rule (no older server here).
//
// Replaces: none (new functionality).
import * as fs from 'fs';
import * as path from 'path';
import type { Locator, Page } from '@playwright/test';
import type { Pool } from 'pg';
import { test, expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import {
  DISCLOSURE_RESTRICTED_BULLETS,
  DISCLOSURE_TRANSPARENT_BULLETS,
  DISCLOSURE_RESTRICTED_CHECKBOX,
  DISCLOSURE_TRANSPARENT_CHECKBOX,
} from '../../../client/src/viewer/lib/access-mode-copy';
import { createApiKey } from '../helpers/api-key';
import {
  REPO_ROOT,
  claudeProjectDir,
  copyToolDir,
  makeFakeGitRepo,
  makeFakeHome,
  readHookLog,
  runScript,
  runToken,
  tempDirs,
  writeStandConfig,
  type HookRun,
  type TempDirs,
} from '../helpers/hook-process';
import { ndjson } from '../helpers/ingest';
import { ownRepoId, uploadPromptSession } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { selectSessionTab } from '../helpers/session-view';
import {
  addTeamRepo,
  browserAs,
  createTeam,
  invite,
  inviteAndAccept,
  setMemberRoles,
  skipNewUserNudge,
} from '../helpers/teams';
import {
  answerLine,
  fakeAwsKeyId,
  fakeGithubToken,
  fakeTeamToken,
  keyFiles,
  leakedValues,
  okMarks,
  promptLine,
  secretReport,
  sessionSecrets,
  toolResultLine,
  toolUseLine,
  transcriptClock,
  waitForSessionSecrets,
  type SecretReport,
  type SessionSecrets,
} from '../helpers/secrets';

// A broken step must fail fast, not eat the whole timeout.
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

const LEGACY_HOOK = path.join(REPO_ROOT, 'tests', 'fixtures', 'legacy-hooks', '3.4.0');
/** `permissions.deny` of the project settings file: what the new hook reports as the default list. */
const PROJECT_DENY = ['Read(./.env)', 'Read(./secrets/**)'];
/** A personal (local settings) rule: never uploaded, never in the repository's list. */
const LOCAL_DENY = 'Read(./local-only.txt)';

interface TeamPatternsView {
  version: number;
  patterns: Array<{ id: number; name: string; disabledReason: string | null }>;
}

interface Aggregates {
  rows: Array<{ ruleId: string; source: string; findings: number; people: number }>;
  perPerson?: Array<{ userId: number; findings: number }>;
}

function expectRunOk(run: HookRun, what: string): void {
  expect(run.code, `${what}: ${run.stderr}`).toBe(0);
}

/** A throwaway copy of the frozen 3.4.0 hook (the fixture itself is never written to). */
function copyLegacyHook(dirs: TempDirs): string {
  const toolDir = dirs.make('legacy-3.4.0');
  fs.cpSync(LEGACY_HOOK, toolDir, { recursive: true, filter: (p) => path.basename(p) !== 'FROZEN.json' });
  return toolDir;
}

/** `.claude/settings.json` (project) and `.claude/settings.local.json` (personal) deny rules. */
function writeDenyRules(repo: string): void {
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: [...PROJECT_DENY, 'Bash(rm:*)'] } }));
  fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { deny: [LOCAL_DENY] } }));
}

interface HookProject {
  toolDir: string;
  repo: string;
  home: string;
}

/** Writes the transcript of `sid` and runs UserPromptSubmit + Stop of the project's hook. */
async function hookSession(p: HookProject, sid: string, rows: object[], prompt: string): Promise<void> {
  fs.writeFileSync(path.join(claudeProjectDir(p.home, p.repo), `${sid}.jsonl`), ndjson(rows));
  expectRunOk(
    await runScript(p.toolDir, 'telemetry-hook.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: p.repo, prompt }, { home: p.home }),
    `UserPromptSubmit ${sid}`,
  );
  expectRunOk(
    await runScript(p.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.repo }, { home: p.home, timeoutMs: 60_000 }),
    `Stop ${sid}`,
  );
}

/** Waits until every transcript of the sessions has a scan-state row that is not pending. */
async function waitScanIdle(db: Pool, sessionIds: string[], timeoutMs = 60_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const { rows } = await db.query<{ n: string }>(
          `SELECT count(*) AS n
             FROM logs l
             JOIN sessions se ON se.id = l.session_id
             LEFT JOIN secret_scan_state s ON s.log_id = l.id
            WHERE se.session_id = ANY($1)
              AND l.log_type IN ('claude', 'claude-subagent')
              AND (s.log_id IS NULL OR s.pending)`,
          [sessionIds],
        );
        return Number(rows[0].n);
      },
      { message: `secret scan idle for ${sessionIds.join(', ')}`, timeout: timeoutMs, intervals: [250, 500, 1000] },
    )
    .toBe(0);
}

/** `[data-testid="tab-session-<id>"]` ids of the session tab row, in screen order. */
async function sessionTabOrder(page: Page): Promise<string[]> {
  const row = page.locator('[role="group"][aria-label="Session tabs"]').first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const ids = await row
    .locator('[data-testid^="tab-session-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
  return ids.map((t) => t.slice('tab-session-'.length));
}

/** The occurrence rows that belong to the report row `row` (the next table row). */
function occurrencesOf(row: Locator): Locator {
  return row.locator('xpath=following-sibling::tr[1]').getByTestId('secret-occurrence');
}

async function openReportRow(page: Page, mask: string): Promise<Locator> {
  const row = page.getByTestId('secret-row').filter({ hasText: mask });
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  if ((await row.locator('xpath=following-sibling::tr[1][@data-testid="secret-occurrences"]').count()) === 0) {
    await row.getByTestId('secret-row-toggle').click();
  }
  await expect(occurrencesOf(row).first()).toBeVisible();
  return row;
}

test('@S-SECRETS-01 secret leak audit: findings, linking, OK marks, team views, settings, append and delete @mode-a @serial', async ({
  api,
  browser,
  db,
  stand,
  users,
}) => {
  test.setTimeout(480_000);
  const run = runToken();
  const dirs = tempDirs();
  const remote = `git@git.arrakis.test:scn/${run}/secrets.git`;
  const repoUrl = `https://git.arrakis.test/scn/${run}/secrets`;
  const sid = (what: string) => `sec-${run}-${what}`;
  const S1 = sid('s1');
  const S2 = sid('s2');
  const S3 = sid('s3');
  const S4 = sid('s4');
  const SB = sid('peer');
  const SN = sid('outsider');

  // Fake values, generated now.
  const K1 = fakeAwsKeyId();
  const K2 = fakeAwsKeyId();
  const K4 = fakeAwsKeyId();
  const T1 = fakeGithubToken();
  const teamPrefix = `zq${run.slice(0, 4).replace(/[^a-z]/g, 'x')}`;
  const TT = fakeTeamToken(teamPrefix);
  const TT_OUTSIDER = fakeTeamToken(teamPrefix);
  const VALUES = [K1, K2, K4, T1, TT, TT_OUTSIDER];
  /** Everything the secret routes answered, for the AC-5 check at the end. */
  const apiAnswers: string[] = [];
  const remember = <T>(value: T): T => {
    apiAnswers.push(JSON.stringify(value));
    return value;
  };

  try {
    const owner = await users.user('user', { label: 'sec-owner' });
    const peer = await users.user('user', { label: 'sec-peer' });
    const outsider = await users.user('user', { label: 'sec-outsider' });
    const admin = await users.user('admin', { label: 'sec-admin' });

    const ownerProject = await test.step('setup: the owner’s sessions S1–S4 through the current hook, deny rules in the project settings', async () => {
      const key = await createApiKey(owner.api);
      const p: HookProject = { toolDir: copyToolDir(dirs), repo: makeFakeGitRepo(dirs, { remote }), home: makeFakeHome(dirs) };
      writeStandConfig(p.repo, stand.url, key.key);
      writeDenyRules(p.repo);
      const clock = transcriptClock();
      const base = (sessionId: string, t: number) => ({ sessionId, cwd: p.repo, clock, t });
      const envFile = path.join(p.repo, '.env');
      await hookSession(
        p,
        S1,
        [
          promptLine({ ...base(S1, 0), uuid: 'p1', text: `deploy with key ${K1} please` }),
          toolUseLine({ ...base(S1, 5), messageId: `m1-${run}`, toolUseId: 'tu-bash', name: 'Bash', input: { command: `aws s3 ls --key ${K1}`, description: 'list' } }),
          toolResultLine({ ...base(S1, 6), uuid: 'r1', toolUseId: 'tu-bash', text: 'ok' }),
          toolUseLine({ ...base(S1, 10), messageId: `m2-${run}`, toolUseId: 'tu-read', name: 'Read', input: { file_path: envFile } }),
          toolResultLine({
            ...base(S1, 11),
            uuid: 'r2',
            toolUseId: 'tu-read',
            text: `1\tGITHUB_TOKEN=${T1}`,
            toolUseResult: { type: 'text', file: { filePath: envFile, content: `GITHUB_TOKEN=${T1}` } },
          }),
          toolUseLine({ ...base(S1, 15), messageId: `m3-${run}`, toolUseId: 'tu-mcp', name: 'mcp__github__create_issue', input: { title: 'bug', body: `token ${T1}` } }),
          toolResultLine({ ...base(S1, 16), uuid: 'r3', toolUseId: 'tu-mcp', text: '{"number":7}' }),
          toolUseLine({ ...base(S1, 20), messageId: `m4-${run}`, toolUseId: 'tu-git', name: 'Bash', input: { command: 'git status --short' } }),
          toolResultLine({ ...base(S1, 21), uuid: 'r4', toolUseId: 'tu-git', text: 'A  pat.key\n M src/app.ts\n' }),
          // A read of a plain config file: no secret in it, not on the default list (AC-4).
          toolUseLine({ ...base(S1, 22), messageId: `m4b-${run}`, toolUseId: 'tu-cfg', name: 'Read', input: { file_path: path.join(p.repo, 'config', 'app.yml') } }),
          toolResultLine({ ...base(S1, 23), uuid: 'r4b', toolUseId: 'tu-cfg', text: '1\tname: demo\n2\tport: 8080' }),
          answerLine({ ...base(S1, 25), messageId: `m5-${run}`, text: 'Done.' }),
        ],
        `secret audit ${run} s1`,
      );
      await hookSession(
        p,
        S2,
        [promptLine({ ...base(S2, 100), uuid: 'p2', text: `try key ${K2}` }), answerLine({ ...base(S2, 105), messageId: `m6-${run}`, text: 'Tried.' })],
        `secret audit ${run} s2`,
      );
      await hookSession(
        p,
        S3,
        [promptLine({ ...base(S3, 200), uuid: 'p3', text: 'rename the login handler' }), answerLine({ ...base(S3, 205), messageId: `m7-${run}`, text: 'Renamed.' })],
        `secret audit ${run} s3`,
      );
      await hookSession(
        p,
        S4,
        [promptLine({ ...base(S4, 300), uuid: 'p4', text: `old key ${K4}` }), answerLine({ ...base(S4, 305), messageId: `m8-${run}`, text: 'Noted.' })],
        `secret audit ${run} s4`,
      );
      await waitForQueueIdle(db, owner.id, { timeoutMs: 30_000 });
      return { ...p, key: key.key, clock };
    });
    const repoId = await ownRepoId(owner.api, repoUrl);

    await test.step('setup: the peer’s session SB through the frozen 3.4.0 hook; the outsider’s session through the API', async () => {
      const key = await createApiKey(peer.api);
      const p: HookProject = { toolDir: copyLegacyHook(dirs), repo: makeFakeGitRepo(dirs, { remote }), home: makeFakeHome(dirs) };
      writeStandConfig(p.repo, stand.url, key.key);
      writeDenyRules(p.repo);
      const clock = transcriptClock();
      await hookSession(
        p,
        SB,
        [
          promptLine({ sessionId: SB, cwd: p.repo, clock, t: 0, uuid: 'pb', text: `use ${K1} with ${TT}; padding ${'a'.repeat(48)}!` }),
          answerLine({ sessionId: SB, cwd: p.repo, clock, t: 5, messageId: `mb-${run}`, text: 'Used.' }),
        ],
        `secret audit ${run} peer`,
      );
      await waitForQueueIdle(db, peer.id, { timeoutMs: 30_000 });

      const outsiderKey = await createApiKey(outsider.api);
      await uploadPromptSession(api, outsiderKey.key, { sessionId: SN, prompt: `ship with ${TT_OUTSIDER}`, repoUrl }, { db, userId: outsider.id });
    });
    const peerRepoId = await ownRepoId(peer.api, repoUrl);

    const s1: SessionSecrets = await test.step('1. AC-3 / AC-7: S1 is scanned — prompt, into:shell, out-of:file-read, into:mcp with their severities; the staged pat.key', async () => {
      const s1 = remember(await waitForSessionSecrets(owner.api, S1, (s) => s.findings.some((f) => f.source === 'into:mcp')));
      const of = (source: string) => s1.findings.filter((f) => f.source === source && f.category !== 'secret-file-read');
      const prompt = of('prompt');
      const shell = of('into:shell');
      const read = of('out-of:file-read');
      const mcp = of('into:mcp');
      // An AWS key id alone (no secret key next to it) is the public half: medium at most.
      expect(prompt.map((f) => [f.ruleId, f.severity])).toEqual([['preset.aws.AWSAccessKeyID', 'medium']]);
      expect(shell.map((f) => [f.ruleId, f.severity])).toEqual([['preset.aws.AWSAccessKeyID', 'medium']]);
      expect(read.map((f) => [f.ruleId, f.severity])).toEqual([['preset.github.GITHUB_TOKEN', 'high']]); // read from .env: a sensitive file, at least high
      expect(mcp.map((f) => [f.ruleId, f.severity, f.mcpServer, f.toolName])).toEqual([
        ['preset.github.GITHUB_TOKEN', 'high', 'github', 'mcp__github__create_issue'],
      ]);
      expect(shell[0].secretId, 'one key, one fingerprint').toBe(prompt[0].secretId);
      expect(mcp[0].secretId, 'read from a file → sent into MCP: one fingerprint').toBe(read[0].secretId);
      expect(prompt[0].mask).toMatch(/^AKIA….. \(len 20\)$/);
      expect(mcp[0].mask).toMatch(/^ghp_….. \(len 40\)$/);
      expect(mcp[0].toolUseId).toBe('tu-mcp');

      const kf = remember(await keyFiles(owner.api, repoId));
      const pat = kf.files.find((f) => f.path === 'pat.key');
      expect(pat, JSON.stringify(kf.files)).toMatchObject({ status: 'A', ok: false });
      expect(kf.files.some((f) => f.path === 'src/app.ts'), 'a non-key file is not listed').toBe(false);
      expect(kf.sessionsWithGitStatus).toBeGreaterThanOrEqual(1);

      const clean = remember(await waitForSessionSecrets(owner.api, S3));
      expect(clean).toMatchObject({ openCount: 0, okCount: 0, findings: [] });
      return s1;
    });

    await test.step('2. AC-9: the new hook’s project deny rules are the owner’s default list; the older hook leaves the peer’s list empty and the page says why', async () => {
      const own = remember(await (await owner.api.get(`/api/v1/repositories/${repoId}/secret-files`)).json()) as { source: string; patterns: string[] };
      expect(own.source).toBe('deny-rules');
      expect([...own.patterns].sort(), 'project entries only: Bash rules and the local file are not in it').toEqual([...PROJECT_DENY].sort());
      const peers = (await (await peer.api.get(`/api/v1/repositories/${peerRepoId}/secret-files`)).json()) as { source: string; patterns: string[] };
      expect(peers).toMatchObject({ source: 'none', patterns: [] });

      const { context, page } = await browserAs(browser, stand.url, peer, `/#/repos/${peerRepoId}?mtab=settings&stab=secret-files`);
      try {
        await expect(page.getByTestId('tab-settings-secret-files')).toHaveAttribute('data-state', 'active');
        await expect(page.getByTestId('secret-files-source')).toContainText('Hooks before the deny-rules release');
      } finally {
        await context.close();
      }
      const ownView = await browserAs(browser, stand.url, owner, `/#/repos/${repoId}?mtab=settings&stab=secret-files`);
      try {
        await expect(ownView.page.getByTestId('secret-files-source')).toContainText('Default from permissions.deny');
        await expect(ownView.page.getByTestId('secret-files-list')).toContainText('Read(./.env)');
        await expect(ownView.page.getByTestId('secret-files-list')).not.toContainText(LOCAL_DENY);
      } finally {
        await ownView.context.close();
      }
    });

    let k1SecretId = '';
    await test.step('3. AC-6: the same key in the owner’s and the peer’s sessions is one fingerprint; no shared team yet, so «others» is 0', async () => {
      k1SecretId = s1.findings.find((f) => f.source === 'prompt')!.secretId!;
      await waitForSessionSecrets(peer.api, SB, (s) => s.findings.length > 0);
      const peerReport = remember(await secretReport(peer.api, peerRepoId));
      const k1ForPeer = peerReport.secrets.find((s) => s.secretId === k1SecretId);
      expect(k1ForPeer, 'the peer’s K1 links to the owner’s fingerprint').toBeTruthy();
      expect(k1ForPeer!.occurrences.every((o) => o.sessionId === SB), 'only the peer’s own occurrences').toBe(true);
      const ownReport = remember(await secretReport(owner.api, repoId));
      const k1 = ownReport.secrets.find((s) => s.secretId === k1SecretId)!;
      expect(k1.origin).toMatchObject({ source: 'prompt', sessionId: S1 });
      expect(k1.sources, 'travel: prompt → shell').toEqual(['prompt', 'into:shell']);
      expect(k1.others).toEqual({ people: 0, sessions: 0 });
    });

    const { teamId, restrictedId } = await test.step('4. AC-10a: the peer accepts a transparent team (secret-findings warning) and a restricted one (none); the repository joins the transparent team', async () => {
      const teamId = await createTeam(owner, `Secrets-${run}`);
      expect((await owner.api.patch(`/api/v1/teams/${teamId}`, { data: { accessMode: 'transparent' } })).status()).toBe(200);
      const restrictedId = await createTeam(owner, `SecretsR-${run}`);
      await invite(owner, teamId, peer.email);
      await invite(owner, restrictedId, peer.email);

      const { context, page } = await browserAs(browser, stand.url, peer);
      try {
        const accept = async (teamName: string) => {
          const item = page.getByRole('listitem').filter({ hasText: teamName });
          // The bell popup may still be open after the previous Accept.
          if (!(await item.isVisible())) await page.getByRole('button', { name: 'Notifications' }).click();
          await item.getByRole('button', { name: 'Accept' }).click();
        };
        const modal = page.getByTestId('team-disclosure-modal');
        await accept(`Secrets-${run}`);
        await expect(modal.getByRole('listitem')).toHaveText(DISCLOSURE_TRANSPARENT_BULLETS);
        await expect(modal).toContainText('Secret findings: the team owner sees per-person counts');
        await modal.getByRole('checkbox', { name: DISCLOSURE_TRANSPARENT_CHECKBOX }).check();
        await modal.getByRole('button', { name: 'Accept invitation' }).click();
        await expect(modal).toHaveCount(0);

        await accept(`SecretsR-${run}`);
        await expect(modal.getByRole('listitem')).toHaveText(DISCLOSURE_RESTRICTED_BULLETS);
        await expect(modal).not.toContainText('Secret findings');
        await modal.getByRole('checkbox', { name: DISCLOSURE_RESTRICTED_CHECKBOX }).check();
        await modal.getByRole('button', { name: 'Accept invitation' }).click();
        await expect(modal).toHaveCount(0);
      } finally {
        await context.close();
      }
      await addTeamRepo(owner, teamId, repoUrl);
      return { teamId, restrictedId };
    });

    await test.step('5. AC-6: sharing a team that holds the repository, the owner’s K1 counts the peer — counts only', async () => {
      await expect
        .poll(async () => (await secretReport(owner.api, repoId)).secrets.find((s) => s.secretId === k1SecretId)?.others, { timeout: 30_000 })
        .toEqual({ people: 1, sessions: 1 });
      const report = remember(await secretReport(owner.api, repoId));
      const k1 = report.secrets.find((s) => s.secretId === k1SecretId)!;
      expect(k1.occurrences.every((o) => o.sessionId === S1), 'never the peer’s occurrences').toBe(true);
    });

    const patternId = await test.step('6. AC-2b: the save check, a failing example and a non-owner are refused; a team pattern finds TT in the member’s session of a team repository only', async () => {
      const base = `/api/v1/teams/${teamId}/secret-patterns`;
      const nested = await owner.api.post(base, { data: { name: 'nested', regex: '(a+)+b', severity: 'high', examplesMatch: ['aab'] } });
      expect(nested.status()).toBe(400);
      expect(await nested.json()).toMatchObject({ error: 'nested-quantifier' });
      const failing = await owner.api.post(base, {
        data: { name: 'failing', regex: `${teamPrefix}_live_[a-z0-9]{24}`, severity: 'high', examplesMatch: [`${teamPrefix}_live_short`] },
      });
      expect(failing.status()).toBe(400);
      expect(await failing.json()).toMatchObject({ error: 'example-failed' });
      const body = {
        name: `Team token ${run}`,
        regex: `${teamPrefix}_live_[a-z0-9]{24}`,
        severity: 'high',
        examplesMatch: [fakeTeamToken(teamPrefix)],
        examplesNoMatch: [`${teamPrefix}_live_<your key>`],
      };
      const dry = await owner.api.post(`${base}/test`, { data: body });
      expect(dry.status()).toBe(200);
      expect(await dry.json()).toMatchObject({ ok: true });
      expect((await peer.api.post(base, { data: body })).status(), 'a plain member does not write patterns (404, never 403)').toBe(404);
      const created = await owner.api.post(base, { data: body });
      expect(created.status(), await created.text()).toBe(201);
      const { id } = (await created.json()) as { id: number };

      const sb = remember(await waitForSessionSecrets(peer.api, SB, (s) => s.findings.some((f) => f.ruleId === `team.${id}`)));
      expect(sb.findings.find((f) => f.ruleId === `team.${id}`)).toMatchObject({ category: 'team', severity: 'high', source: 'prompt' });
      const outsiders = remember(await waitForSessionSecrets(outsider.api, SN));
      expect(outsiders.findings.filter((f) => f.category === 'team'), 'not a team member: no team finding').toEqual([]);

      const list = (await (await peer.api.get(base)).json()) as TeamPatternsView;
      expect(list.patterns.map((p) => p.id), 'a member reads the list').toEqual([id]);
      expect((await outsider.api.get(base)).status(), 'a non-member gets 404').toBe(404);
      return id;
    });

    await test.step('7. a catastrophic pattern passes the save check and is disabled by the per-transcript time limit', async () => {
      const base = `/api/v1/teams/${teamId}/secret-patterns`;
      const slow = await owner.api.post(base, { data: { name: `Slow ${run}`, regex: '(a|aa)*b', severity: 'low', examplesMatch: ['aab'] } });
      expect(slow.status(), await slow.text()).toBe(201);
      const slowId = ((await slow.json()) as { id: number }).id;
      await expect
        .poll(async () => ((await (await owner.api.get(base)).json()) as TeamPatternsView).patterns.find((p) => p.id === slowId)?.disabledReason ?? null, {
          message: 'the slow pattern is disabled',
          timeout: 90_000,
        })
        .toBe('time-limit');
      await waitScanIdle(db, [SB]);
      const sb = await sessionSecrets(peer.api, SB);
      expect(sb.findings.some((f) => f.ruleId === `team.${patternId}`), 'the good pattern keeps finding TT').toBe(true);
      expect(sb.findings.some((f) => f.ruleId === `team.${slowId}`)).toBe(false);

      const member = await browserAs(browser, stand.url, peer, `/#/teams/${teamId}`);
      try {
        await member.page.getByTestId('tab-team-settings').click();
        await expect(member.page.getByTestId('team-secret-patterns')).toBeVisible({ timeout: 15_000 });
        await expect(member.page.getByTestId('team-secret-pattern-row')).toHaveCount(2);
        await expect(member.page.getByTestId('team-secret-pattern-disabled')).toBeVisible();
        await expect(member.page.getByTestId('team-secret-pattern-add'), 'read-only for a member').toHaveCount(0);
      } finally {
        await member.context.close();
      }
    });

    await test.step('8. AC-10: aggregates of the transparent team — the team owner per person, a member without; admin and non-member get 404', async () => {
      const aggregates = (u: ScenarioUser, team: number) => u.api.get(`/api/v1/teams/${team}/secrets/aggregates`);
      const forOwner = remember((await (await aggregates(owner, teamId)).json()) as Aggregates);
      expect(forOwner.rows.length).toBeGreaterThan(0);
      expect(forOwner.perPerson?.find((p) => p.userId === peer.id)?.findings).toBeGreaterThan(0);
      const forPeer = remember((await (await aggregates(peer, teamId)).json()) as Aggregates);
      expect(forPeer.rows).toEqual(forOwner.rows);
      expect(forPeer.perPerson, 'per person only for the team owner').toBeUndefined();
      expect((await aggregates(admin, teamId)).status(), 'the admin role grants nothing').toBe(404);
      expect((await aggregates(outsider, teamId)).status()).toBe(404);

      // The aggregates live on the team page's Secrets tab (2026-12-08 secret-settings-layout); the
      // repository's Secrets tab inside the team shows only that repository and links there.
      const asOwner = await browserAs(browser, stand.url, owner, `/#/teams/${teamId}?ttab=secrets`);
      try {
        await expect(asOwner.page.getByTestId('secrets-team-aggregates')).toBeVisible({ timeout: 15_000 });
        await expect(asOwner.page.getByTestId('secrets-team-per-person')).toBeVisible();
      } finally {
        await asOwner.context.close();
      }
      const peerTeam = await browserAs(browser, stand.url, peer, `/#/teams/${teamId}?ttab=secrets`);
      try {
        await expect(peerTeam.page.getByTestId('secrets-team-aggregates')).toBeVisible({ timeout: 15_000 });
        await expect(peerTeam.page.getByTestId('secrets-team-per-person')).toHaveCount(0);
      } finally {
        await peerTeam.context.close();
      }
      const asPeer = await browserAs(browser, stand.url, peer, `/#/teams/${teamId}/repos/${repoId}?mtab=secrets`);
      try {
        await expect(asPeer.page.getByTestId('secrets-repo-scope')).toBeVisible({ timeout: 15_000 });
        await expect(asPeer.page.getByTestId('secrets-team-aggregates'), 'no team block in a repository').toHaveCount(0);
        // The member's own findings only: K1 from SB, never the owner's T1.
        await expect(asPeer.page.getByTestId('secret-row').filter({ hasText: 'AKIA' })).toHaveCount(1);
        await expect(asPeer.page.getByTestId('secret-row').filter({ hasText: 'ghp_' }), 'no detail of the owner’s findings').toHaveCount(0);
        await asPeer.page.getByTestId('secrets-open-team').click();
        await expect(asPeer.page.getByTestId('secrets-team-aggregates')).toBeVisible({ timeout: 15_000 });
      } finally {
        await asPeer.context.close();
      }
    });

    await test.step('8a. AC-5 (2026-12-09): in the restricted team the owner and a manager get the aggregates and the per-person table; an ADLC trainer and a plain member get 404 and the privacy note', async () => {
      const mgr = await users.user('user', { label: 'sec-mgr' });
      const trainer = await users.user('user', { label: 'sec-trainer' });
      for (const u of [mgr, trainer]) await inviteAndAccept(owner, u, restrictedId, 'restricted');
      await setMemberRoles(owner, restrictedId, mgr.id, { isManager: true });
      await setMemberRoles(owner, restrictedId, trainer.id, { isAdlcTrainer: true });
      await addTeamRepo(owner, restrictedId, repoUrl);
      const aggregates = (u: ScenarioUser) => u.api.get(`/api/v1/teams/${restrictedId}/secrets/aggregates`);
      const forOwner = remember((await (await aggregates(owner)).json()) as Aggregates);
      expect(forOwner.rows.length).toBeGreaterThan(0);
      expect(forOwner.perPerson?.find((p) => p.userId === peer.id)?.findings).toBeGreaterThan(0);
      const forManager = await aggregates(mgr);
      expect(forManager.status()).toBe(200);
      expect(remember(await forManager.json())).toEqual(forOwner);
      for (const u of [trainer, peer]) expect((await aggregates(u)).status(), u.email).toBe(404);

      const asManager = await browserAs(browser, stand.url, mgr, `/#/teams/${restrictedId}?ttab=secrets`);
      try {
        await expect(asManager.page.getByTestId('secrets-team-aggregates')).toBeVisible({ timeout: 15_000 });
        await expect(asManager.page.getByTestId('secrets-team-per-person')).toBeVisible();
      } finally {
        await asManager.context.close();
      }
      const asTrainer = await browserAs(browser, stand.url, trainer, `/#/teams/${restrictedId}?ttab=secrets`);
      try {
        await expect(asTrainer.page.getByTestId('secrets-team-restricted')).toBeVisible({ timeout: 15_000 });
        await expect(asTrainer.page.getByTestId('secrets-team-aggregates')).toHaveCount(0);
      } finally {
        await asTrainer.context.close();
      }
    });

    await test.step('8b. repository key formats: a personal repository outside any team gets its own pattern, only its owner writes it, it finds TT_OUTSIDER as repo.<id>; the owner edits secret settings from a team view too', async () => {
      const outsiderRepoId = await ownRepoId(outsider.api, repoUrl);
      const base = `/api/v1/repositories/${outsiderRepoId}/secret-patterns`;
      const body = {
        name: `Repo token ${run}`,
        regex: `${teamPrefix}_live_[a-z0-9]{24}`,
        severity: 'medium',
        examplesMatch: [fakeTeamToken(teamPrefix)],
      };
      expect((await peer.api.post(base, { data: body })).status(), 'only the repository owner (404, never 403)').toBe(404);
      const created = await outsider.api.post(base, { data: body });
      expect(created.status(), await created.text()).toBe(201);
      const { id } = (await created.json()) as { id: number };
      const sn = remember(await waitForSessionSecrets(outsider.api, SN, (s) => s.findings.some((f) => f.ruleId === `repo.${id}`)));
      expect(sn.findings.find((f) => f.ruleId === `repo.${id}`)).toMatchObject({ category: 'team', severity: 'medium', source: 'prompt' });
      const list = (await (await outsider.api.get(base)).json()) as { canEdit: boolean; patterns: { id: number }[]; teamPatterns: unknown[] };
      expect(list).toMatchObject({ canEdit: true, teamPatterns: [] });
      expect(list.patterns.map((p) => p.id)).toEqual([id]);

      const settings = await browserAs(browser, stand.url, outsider, `/#/repos/${outsiderRepoId}?mtab=settings&stab=secret-files`);
      try {
        await expect(settings.page.getByTestId('repo-secret-pattern-row')).toHaveCount(1, { timeout: 15_000 });
        await expect(settings.page.getByTestId('repo-secret-pattern-add')).toBeVisible();
      } finally {
        await settings.context.close();
      }
      // The team repository's owner edits its secret settings from the team's view of it, and
      // sees the team pattern of step 6 there read-only.
      const ownerTeamView = await browserAs(browser, stand.url, owner, `/#/teams/${teamId}/repos/${repoId}?mtab=settings&stab=secret-files`);
      try {
        await expect(ownerTeamView.page.getByTestId('secret-files-edit')).toBeVisible({ timeout: 15_000 });
        await expect(ownerTeamView.page.getByTestId('repo-secret-pattern-add')).toBeVisible();
        await expect(ownerTeamView.page.getByTestId('repo-secret-team-pattern')).not.toHaveCount(0);
      } finally {
        await ownerTeamView.context.close();
      }

      expect((await outsider.api.delete(`${base}/${id}`)).status()).toBe(204);
      const after = await waitForSessionSecrets(outsider.api, SN, (s) => !s.findings.some((f) => f.ruleId === `repo.${id}`));
      expect(after.findings.filter((f) => f.ruleId.startsWith('repo.')), 'the pattern is gone, so is its finding').toEqual([]);
    });

    await test.step('9. AC-12a: a non-owner sees no Secrets tab and gets 404 for the session’s findings', async () => {
      expect((await peer.api.get(`/api/v1/sessions/${S1}/secrets`)).status()).toBe(404);
      expect((await admin.api.get(`/api/v1/sessions/${S1}/secrets`)).status()).toBe(404);
      const { context, page } = await browserAs(browser, stand.url, peer, `/#/teams/${teamId}/repos/${repoId}?session=${S1}`);
      try {
        await expect(page.getByTestId('tab-session-summary')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('tab-session-secrets')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });

    await test.step('10. AC-12a / AC-12 / AC-12b: Secrets second with a red dot vs last; «OK, this secret» moves it to the end; Logs markers and the red MCP card', async () => {
      await waitScanIdle(db, [S1, S2, S3]);
      // A wide window, so the Cost lens row shows every tab and "last" is on screen, not under More.
      const context = await browser.newContext({ baseURL: stand.url, viewport: { width: 1920, height: 1080 } });
      await skipNewUserNudge(context);
      const page = await context.newPage();
      await owner.signIn(page);
      await page.goto(`/#/repos/${repoId}?session=${S1}`);
      try {
        await expect(async () => {
          const ids = await sessionTabOrder(page);
          expect(ids.indexOf('secrets'), ids.join(',')).toBe(ids.indexOf('summary') + 1);
        }).toPass({ timeout: 20_000 });
        await expect(page.getByTestId('session-secrets-dot')).toBeVisible();
        await selectSessionTab(page, 'secrets');
        await expect(page.getByTestId('session-secret-row')).toHaveCount(s1.findings.filter((f) => !f.ok).length);
        await expect(page.locator('[data-testid="session-secret-row"][data-source="into:mcp"]')).toHaveCount(1);
        await expect(page.getByTestId('secret-mcp-explanation').first()).toContainText('“github”');
        // The plain-language diagnosis names the read file by its base name only, never its local path.
        await expect(
          page.locator('[data-testid="session-secret-row"][data-source="out-of:file-read"]').getByTestId('secret-diagnosis'),
        ).toContainText(/GitHub token \(ghp_…\w{2}, 40 chars\) came back from the Read of \.env\./);

        // AC-12 / AC-12b: Logs marks the findings at their lines; the MCP call is a red card with
        // server and tool, the mask only.
        await selectSessionTab(page, 'logs');
        await expect(page.getByTestId('secret-log-strip')).toBeVisible({ timeout: 20_000 });
        const card = page.getByTestId('secret-mcp-card').first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await expect(card).toHaveAttribute('data-ok', 'false');
        await expect(card).toContainText('github');
        await expect(card).toContainText('create_issue');
        await expect(card).toContainText(s1.findings.find((f) => f.source === 'into:mcp')!.mask);
        expect(leakedValues(await card.innerText(), VALUES), 'the card shows the mask only').toEqual([]);

        // A clean session: Secrets last, no dot, «No leaks found».
        await page.goto(`/#/repos/${repoId}?session=${S3}`);
        await expect(async () => {
          const ids = await sessionTabOrder(page);
          expect(ids[ids.length - 1], ids.join(',')).toBe('secrets');
        }).toPass({ timeout: 20_000 });
        await expect(page.getByTestId('session-secrets-dot')).toHaveCount(0);
        await selectSessionTab(page, 'secrets');
        await expect(page.getByTestId('session-secrets-clean')).toContainText('No leaks found');

        // S2: open → «OK, this secret» → the tab moves to the end, no dot, «1 marked OK».
        await page.goto(`/#/repos/${repoId}?session=${S2}`);
        await expect(page.getByTestId('session-secrets-dot')).toBeVisible({ timeout: 20_000 });
        await selectSessionTab(page, 'secrets');
        await page.getByTestId('session-secret-row').getByTestId('secret-ok-secret').click();
        await expect(page.getByTestId('session-secrets-clean')).toContainText('No leaks found');
        await expect(page.getByTestId('session-secrets-marked-ok')).toHaveText('1 marked OK ↗');
        await expect(page.getByTestId('session-secrets-dot')).toHaveCount(0);
        await expect(async () => {
          const ids = await sessionTabOrder(page);
          expect(ids[ids.length - 1], ids.join(',')).toBe('secrets');
        }).toPass({ timeout: 20_000 });
        expect(leakedValues(await page.locator('body').innerText(), [K2]), 'the Secrets tab never shows the value').toEqual([]);
        // Nothing open any more: Logs still marks the (grey) line, but shows no secret strip.
        await selectSessionTab(page, 'logs');
        await expect(page.getByTestId('secret-line-marker').first()).toBeAttached({ timeout: 20_000 });
        await expect(page.getByTestId('secret-log-strip')).toHaveCount(0);
      } finally {
        await context.close();
      }
      expect(remember(await sessionSecrets(owner.api, S2))).toMatchObject({ openCount: 0, okCount: 1 });
    });

    const t1SecretId = s1.findings.find((f) => f.source === 'into:mcp')!.secretId!;
    await test.step('11. AC-11: «OK, this finding» moves one occurrence, «OK, this secret» every one; the OK count links to Marked OK; Undo restores', async () => {
      const k1Mask = s1.findings.find((f) => f.source === 'prompt')!.mask;
      const t1Mask = s1.findings.find((f) => f.source === 'into:mcp')!.mask;
      const before = await secretReport(owner.api, repoId);
      const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoId}?mtab=secrets`);
      try {
        await expect(page.getByTestId('repo-secrets-tab')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('secrets-scan-status')).toContainText('Rule set v');
        const k1Row = await openReportRow(page, k1Mask);
        await occurrencesOf(k1Row).filter({ has: page.locator('[data-source="into:shell"]') }).getByTestId('secret-ok-finding').click();
        await expect(occurrencesOf(k1Row).filter({ has: page.locator('[data-source="into:shell"]') })).toHaveAttribute('data-ok', 'true');
        await expect(occurrencesOf(k1Row).filter({ has: page.locator('[data-source="prompt"]') })).toHaveAttribute('data-ok', 'false');

        const t1Row = page.getByTestId('secret-row').filter({ hasText: t1Mask });
        await t1Row.getByTestId('secret-ok-secret').click();
        await expect(t1Row, 'every occurrence OK: the secret leaves Findings').toHaveCount(0);
        const after = await secretReport(owner.api, repoId);
        expect(after.okCount, 'one finding + both T1 findings').toBe(before.okCount + 3);
        await expect(page.getByTestId('secrets-ok-count')).toContainText(`${after.okCount} findings marked OK`);
        expect(leakedValues(await page.locator('body').innerText(), VALUES), 'the report shows masks only').toEqual([]);

        await page.getByTestId('secrets-ok-count-link').click();
        await expect(page).toHaveURL(/stab=ok/);
        await expect(page.getByTestId('secret-ok-mark')).toHaveCount((await okMarks(owner.api, repoId)).length);
        await expect(page.locator('[data-testid="secret-ok-mark"][data-scope="secret"]').filter({ hasText: t1Mask })).toHaveCount(1);
        await page.locator('[data-testid="secret-ok-mark"][data-scope="finding"]').filter({ hasText: k1Mask }).getByTestId('secret-ok-undo').click();
        await expect(page.locator('[data-testid="secret-ok-mark"][data-scope="finding"]').filter({ hasText: k1Mask })).toHaveCount(0);
      } finally {
        await context.close();
      }
      const restored = remember(await secretReport(owner.api, repoId));
      const k1 = restored.secrets.find((s) => s.secretId === k1SecretId)!;
      expect(k1.occurrences.every((o) => !o.ok), 'Undo put the finding back').toBe(true);
      expect(restored.secrets.some((s) => s.secretId === t1SecretId)).toBe(false);
    });

    await test.step('12. AC-7: «OK, this file always» on the staged key file, listed under Marked OK, and Undo', async () => {
      const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoId}?mtab=secrets&stab=key-files`);
      try {
        await expect(page.getByTestId('secrets-git-status-known')).toBeVisible({ timeout: 15_000 });
        const row = page.getByTestId('secret-key-file').filter({ hasText: 'pat.key' });
        // A repository with a remote on a host the visibility check does not cover: critical,
        // visibility unknown, with the hint to set it; marked public by hand → the red PUBLIC banner.
        await expect(row).toHaveAttribute('data-level', 'remote');
        await expect(row.getByTestId('secret-key-file-in-git')).toContainText('the next push sends it there');
        await expect(page.getByTestId('secrets-visibility-hint')).toContainText('Is this repository public?');
        const setPublic = async (isPublic: boolean | null) => {
          const res = await owner.api.put(`/api/v1/repositories/${repoId}/secret-visibility`, { data: { isPublic } });
          expect(res.status(), await res.text()).toBe(200);
        };
        await setPublic(true);
        await page.reload();
        await expect(page.getByTestId('secrets-public-key-file-banner')).toContainText('PUBLIC repository', { timeout: 15_000 });
        await expect(row).toHaveAttribute('data-level', 'public');
        await setPublic(null);
        await page.reload();
        await expect(page.getByTestId('secrets-remote-key-file-banner')).toBeVisible({ timeout: 15_000 });
        await row.getByTestId('secret-key-file-ok-always').click();
        await expect.poll(async () => (await keyFiles(owner.api, repoId)).files.find((f) => f.path === 'pat.key')?.ok).toBe(true);
        await page.getByTestId('secrets-subtab-ok').click();
        const mark = page.locator('[data-testid="secret-ok-mark"][data-scope="file"]').filter({ hasText: 'pat.key' });
        await expect(mark).toHaveCount(1);
        await mark.getByTestId('secret-ok-undo').click();
        await expect(mark).toHaveCount(0);
      } finally {
        await context.close();
      }
      expect(remember(await keyFiles(owner.api, repoId)).files.find((f) => f.path === 'pat.key')?.ok).toBe(false);
    });

    await test.step('13. AC-9 / AC-4: an explicit secret-file list re-scans the repository (the plain config read becomes an info finding); Reset goes back to the deny rules', async () => {
      const infoOf = (s: SessionSecrets) => s.findings.filter((f) => f.category === 'secret-file-read');
      expect(infoOf(await sessionSecrets(owner.api, S1)), 'a read with no secret, off the list: no finding').toEqual([]);
      const put = await owner.api.put(`/api/v1/repositories/${repoId}/secret-files`, { data: { patterns: ['Read(./.env)', 'Read(./config/**)'] } });
      expect(put.status(), await put.text()).toBe(200);
      expect(await put.json()).toMatchObject({ source: 'custom' });
      expect((await peer.api.put(`/api/v1/repositories/${repoId}/secret-files`, { data: { patterns: [] } })).status(), 'only the repository owner').toBe(404);
      await waitScanIdle(db, [S1]);
      const s1Now = remember(await sessionSecrets(owner.api, S1));
      expect(
        infoOf(s1Now).map((f) => [f.ruleId, f.severity, f.secretId, f.mask]),
        'the .env read carried a token, so only the config read is informational',
      ).toEqual([['secret-file-read', 'info', null, 'app.yml']]);
      expect((await owner.api.delete(`/api/v1/repositories/${repoId}/secret-files`)).status()).toBe(204);
      const reset = (await (await owner.api.get(`/api/v1/repositories/${repoId}/secret-files`)).json()) as { source: string };
      expect(reset.source).toBe('deny-rules');
      await waitScanIdle(db, [S1]);
      expect(infoOf(await sessionSecrets(owner.api, S1)), 'back to the deny rules: the info finding is gone').toEqual([]);
    });

    await test.step('14. AC-8 / AC-11: an appended Bash call with T1 is scanned alone (earlier findings keep their rows) and the new source re-opens the OK secret', async () => {
      const findingRows = async () =>
        (
          await db.query<{ id: string; occurrence_key: string }>(
            `SELECT f.id, f.occurrence_key FROM secret_findings f JOIN sessions se ON se.id = f.session_id WHERE se.session_id = $1 ORDER BY f.id`,
            [S1],
          )
        ).rows;
      const scanned = async () =>
        (
          await db.query<{ lines_scanned: number }>(
            `SELECT s.lines_scanned FROM secret_scan_state s JOIN logs l ON l.id = s.log_id JOIN sessions se ON se.id = l.session_id
              WHERE se.session_id = $1 AND l.log_type = 'claude'`,
            [S1],
          )
        ).rows[0]?.lines_scanned;
      const before = await findingRows();
      const linesBefore = await scanned();
      expect(linesBefore).toBeGreaterThan(0);

      const p = ownerProject;
      const transcript = path.join(claudeProjectDir(p.home, p.repo), `${S1}.jsonl`);
      const base = { sessionId: S1, cwd: p.repo, clock: p.clock };
      fs.appendFileSync(
        transcript,
        ndjson([
          toolUseLine({ ...base, t: 40, messageId: `m9-${run}`, toolUseId: 'tu-gh', name: 'Bash', input: { command: `gh auth login --with-token <<< ${T1}` } }),
          toolResultLine({ ...base, t: 41, uuid: 'r9', toolUseId: 'tu-gh', text: 'Logged in' }),
        ]),
      );
      expectRunOk(
        await runScript(p.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: S1, cwd: p.repo }, { home: p.home, timeoutMs: 60_000 }),
        'Stop after the append',
      );
      expect(readHookLog(p.repo, 'send-logs-hook.js').some((l) => l.includes(`claude/${S1}.jsonl: appended 2 lines`)), 'the hook sent only the new lines').toBe(true);
      await waitForQueueIdle(db, owner.id, { timeoutMs: 30_000 });
      await waitScanIdle(db, [S1]);
      await expect.poll(scanned, { timeout: 30_000 }).toBe((linesBefore ?? 0) + 2);
      const after = await findingRows();
      expect(after.slice(0, before.length), 'earlier findings were not rewritten').toEqual(before);
      expect(after.length).toBeGreaterThan(before.length);

      const report = remember(await secretReport(owner.api, repoId));
      const t1 = report.secrets.find((s) => s.secretId === t1SecretId);
      expect(t1, 'a new source re-opens the OK secret').toBeTruthy();
      expect(t1!.occurrences.filter((o) => !o.ok).map((o) => o.source)).toEqual(['into:shell']);
      expect(t1!.occurrences.filter((o) => o.ok).map((o) => o.source).sort()).toEqual(['into:mcp', 'out-of:file-read']);
    });

    await test.step('15. AC-13: «Delete session…» on an occurrence asks first, deletes S4 and its findings leave the report', async () => {
      const s4 = remember(await waitForSessionSecrets(owner.api, S4, (s) => s.findings.length > 0));
      const k4Mask = s4.findings[0].mask;
      const k4SecretId = s4.findings[0].secretId;
      const { context, page } = await browserAs(browser, stand.url, owner, `/#/repos/${repoId}?mtab=secrets`);
      try {
        const row = await openReportRow(page, k4Mask);
        await occurrencesOf(row).first().getByTestId('secret-delete-session').click();
        const dialog = page.getByRole('dialog').filter({ hasText: 'Remove Session?' });
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Delete' }).click();
        await expect(page.getByTestId('secret-row').filter({ hasText: k4Mask })).toHaveCount(0, { timeout: 15_000 });
      } finally {
        await context.close();
      }
      const report: SecretReport = remember(await secretReport(owner.api, repoId));
      expect(report.secrets.some((s) => s.secretId === k4SecretId)).toBe(false);
      expect((await owner.api.get(`/api/v1/sessions/${S4}/secrets`)).status()).toBe(404);
      const left = await db.query<{ n: string }>(
        `SELECT count(*) AS n FROM secret_findings f JOIN sessions se ON se.id = f.session_id WHERE se.session_id = $1`,
        [S4],
      );
      expect(Number(left.rows[0].n)).toBe(0);
    });

    await test.step('16. Admin › System: the Secret scan card counts transcripts, the queue and findings (counts only); a non-admin gets 403', async () => {
      expect((await owner.api.get('/api/v1/admin/secret-scan')).status(), 'admin only').toBe(403);
      type ScanStatus = {
        ruleSetVersion: number;
        transcripts: { total: number; scanned: number; pending: number; notQueued: number; failing: number };
        findings: { total: number; sessions: number };
        lastScannedAt: string | null;
        errors: unknown[];
      };
      let status: ScanStatus | undefined;
      await expect
        .poll(
          async () => {
            const res = await admin.api.get('/api/v1/admin/secret-scan');
            expect(res.status()).toBe(200);
            status = (await res.json()) as ScanStatus;
            return status.transcripts.pending + status.transcripts.notQueued;
          },
          { message: 'the scan drains the queue', timeout: 30_000 },
        )
        .toBe(0);
      remember(status);
      const { rows } = await db.query<{ total: string; scanned: string; findings: string; sessions: string }>(
        `SELECT (SELECT count(*) FROM logs l JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
                  WHERE l.log_type IN ('claude', 'claude-subagent')) AS total,
                (SELECT count(*) FROM secret_scan_state WHERE NOT pending) AS scanned,
                (SELECT count(*) FROM secret_findings) AS findings,
                (SELECT count(DISTINCT session_id) FROM secret_findings) AS sessions`,
      );
      expect(status!.ruleSetVersion).toBe(4);
      expect(status!.transcripts.total).toBe(Number(rows[0].total));
      expect(status!.transcripts.scanned).toBe(Number(rows[0].scanned));
      expect(status!.transcripts.failing).toBe(0);
      expect(status!.findings).toEqual({ total: Number(rows[0].findings), sessions: Number(rows[0].sessions) });
      expect(status!.findings.total).toBeGreaterThan(0);
      expect(status!.lastScannedAt).not.toBeNull();

      const { context, page } = await browserAs(browser, stand.url, admin, '/#/admin?tab=system-info');
      try {
        const card = page.getByTestId('secret-scan-card');
        await expect(card).toBeVisible({ timeout: 15_000 });
        await expect(card.getByTestId('secret-scan-progress')).toContainText('Up to date');
        await expect(card.getByTestId('secret-scan-findings')).toContainText(
          `${status!.findings.total.toLocaleString('en-US')} findings`,
        );
      } finally {
        await context.close();
      }
    });

    await test.step('16b. a repository pattern added while a batch is running reaches every transcript of that batch, also the one whose configuration was already read', async () => {
      const S5 = sid('s5');
      const S6 = sid('s6');
      const prefix = `y${teamPrefix}`;
      for (const sessionId of [S5, S6]) {
        const token = fakeTeamToken(prefix);
        const github = fakeGithubToken();
        VALUES.push(token, github);
        await uploadPromptSession(api, ownerProject.key, { sessionId, prompt: `use ${github} and ${token}`, repoUrl }, { db, userId: owner.id });
        await waitForSessionSecrets(owner.api, sessionId, (s) => s.findings.some((f) => f.ruleId === 'preset.github.GITHUB_TOKEN'));
      }

      const blockedBy = async (pid: number): Promise<number | null> => {
        const { rows } = await db.query<{ pid: number }>('SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)) LIMIT 1', [pid]);
        return rows[0]?.pid ?? null;
      };
      const waitForBlocked = async (pid: number, message: string): Promise<number> => {
        let blocked: number | null = null;
        await expect.poll(async () => (blocked = await blockedBy(pid)), { message, timeout: 30_000 }).not.toBeNull();
        return blocked!;
      };

      const lock = await db.connect();
      let create: ReturnType<typeof owner.api.post> | undefined;
      try {
        await lock.query('BEGIN');
        const lockPid = (await lock.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        const held = await lock.query(
          'SELECT f.id FROM secret_findings f JOIN sessions se ON se.id = f.session_id WHERE se.session_id = $1 FOR UPDATE OF f',
          [S5],
        );
        expect(held.rowCount).toBeGreaterThan(0);
        // Both transcripts are due for a full scan at the same moment, so one batch claims both.
        const due = await db.query(
          `UPDATE secret_scan_state SET pending = true, lease_until = NULL, lines_scanned = 0
            WHERE session_id IN (SELECT id FROM sessions WHERE session_id = ANY($1::text[]))`,
          [[S5, S6]],
        );
        expect(due.rowCount).toBe(2);
        const scanPid = await waitForBlocked(lockPid, 'the scan waits to replace the findings of S5');

        create = owner.api.post(`/api/v1/repositories/${repoId}/secret-patterns`, {
          data: { name: `Late token ${run}`, regex: `${prefix}_live_[a-z0-9]{24}`, severity: 'high', examplesMatch: [fakeTeamToken(prefix)] },
        });
        // The pattern is stored; its re-scan mark waits for the state row that the scan holds.
        await waitForBlocked(scanPid, 'the new pattern waits for the running scan');
      } finally {
        await lock.query('ROLLBACK');
        lock.release();
      }
      const created = await create;
      expect(created.status(), await created.text()).toBe(201);
      const { id } = (await created.json()) as { id: number };
      for (const sessionId of [S5, S6]) {
        const found = remember(await waitForSessionSecrets(owner.api, sessionId, (s) => s.findings.some((f) => f.ruleId === `repo.${id}`)));
        expect(found.findings.map((f) => f.ruleId).sort(), sessionId).toEqual(['preset.github.GITHUB_TOKEN', `repo.${id}`]);
      }
    });

    await test.step('17. AC-5: no secret value in the secret tables, in any secret API answer or in the server log', async () => {
      const tables = ['secret_findings', 'secret_ok_marks', 'secret_scan_state', 'team_secret_patterns'];
      for (const table of tables) {
        const { rows } = await db.query<{ t: string }>(`SELECT row_to_json(x)::text AS t FROM ${table} x`);
        expect(leakedValues(rows.map((r) => r.t).join('\n'), VALUES), `values in ${table}`).toEqual([]);
      }
      remember(await okMarks(owner.api, repoId));
      expect(apiAnswers.length).toBeGreaterThan(10);
      expect(leakedValues(apiAnswers.join('\n'), VALUES), 'values in API answers').toEqual([]);
      const logFile = path.join(stand.runDir, 'stand.log');
      if (stand.runDir && fs.existsSync(logFile)) {
        expect(leakedValues(fs.readFileSync(logFile, 'utf8'), VALUES), 'values in the server log').toEqual([]);
      } else {
        test.info().annotations.push({ type: 'note', description: 'no stand log written by the runner: the server-log check was skipped' });
      }
    });
  } finally {
    dirs.cleanup();
  }
});
