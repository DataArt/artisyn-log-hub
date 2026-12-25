// S-M2M-01. A larger platform sets up Log Hub for its users with one token
// (docs/tasks/*/2026-12-23-m2m-platform-token, AC-1 to AC-17; mode A).
//
// The scenario is the operator and the platform's server who follow m2m/README.md: the token comes
// from the real generator, the installer command is taken from the document's text, and the session
// is written by the hook that command installed. Everything runs on a stand of its own
// (helpers/own-stand.ts): the behaviour depends on M2M_TOKEN_HASHES at server start, and the on/off
// switch would disturb scenarios on a shared stand. `@serial` for the same reason: several server
// starts and an `npx` run.
//
// Needs `npm ci` in m2m/ (the generator's build) and the `docker compose` CLI (no daemon).
//
// Step 12b: session rules of a team repository (2026-12-22-team-repo-tag-subset, AC-17).
//
// Covered elsewhere: the first sign-in per auth mode (S-AUTH-07 step 7, S-AUTH-10 step 18), the
// token on session, analytics, admin and hook routes (contract rows F28-token-on-*), every route's
// answers and errors (contract family f28).
import { spawn, spawnSync } from 'child_process';
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import { SCENARIO_EMAIL_DOMAIN } from '../modes';
import {
  claudeProjectDir,
  fakeHomeEnv,
  makeFakeGitRepo,
  makeFakeHome,
  pluginRoot,
  REPO_ROOT,
  runPluginEvent,
  tempDirs,
  writeFakeClaude,
  type TempDirs,
} from '../helpers/hook-process';
import { killUploaderOf, pathWithoutClaude, stateFile, stopSharedReceiver } from '../helpers/installer';
import { createM2mUser, createOrGet, idOf, keyOf, M2M_TOKEN_HEADER, m2mClient, type M2mClient } from '../helpers/m2m';
import { ownStandTest } from '../helpers/own-stand';
import { postSessionLog, promptSessionBodies, uploadPromptSession, type PromptSession } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { browserAs, skipNewUserNudge } from '../helpers/teams';
import { AWAITING_DISCLOSURE_LABEL } from '../../../client/src/viewer/lib/access-mode-copy';
import type { M2mAdminState, M2mLogItem, M2mLogPage } from '../../../client/src/models/m2m';

const test = ownStandTest('a', { M2M_TOKEN_HASHES: null });

interface GeneratedToken {
  token: string;
  id: string;
  hash: string;
}

function runGenerator(file: string, args: string[]): string {
  const run = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', windowsHide: true });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout;
}

/** The value the app container gets when `line` stands in the `.env` of an install directory. */
function valueThroughCompose(dirs: TempDirs, line: string): string {
  const dir = dirs.make('m2m-install');
  const compose = fs.readFileSync(path.join(REPO_ROOT, 'release-template', 'docker-compose.yml'), 'utf8');
  fs.writeFileSync(path.join(dir, 'docker-compose.yml'), compose.replaceAll('{{VERSION}}', '0.0.0'));
  fs.writeFileSync(path.join(dir, '.env'), `POSTGRES_PASSWORD=pw\nLOG_HUB_DATA_DIR=/srv/log-hub\n${line}\n`);
  const run = spawnSync('docker', ['compose', 'config', '--format', 'json'], { cwd: dir, encoding: 'utf8', windowsHide: true });
  expect(run.status, `docker compose config: ${run.error?.message ?? run.stderr}`).toBe(0);
  const config: { services: { app: { environment: Record<string, string> } } } = JSON.parse(run.stdout);
  return config.services.app.environment.M2M_TOKEN_HASHES;
}

/** The installer command of the document with its placeholders filled in. */
function documentedInstallCommand(server: string, hookVersion: string, key: string): string {
  const document = fs.readFileSync(path.join(REPO_ROOT, 'm2m', 'README.md'), 'utf8');
  const command = /^ *(npx --yes .+?)\r?$/m.exec(document)?.[1];
  if (!command) throw new Error('m2m/README.md has no npx command');
  const filled = command.replaceAll('<server>', server).replaceAll('<hook version>', hookVersion).replaceAll('<key>', key);
  expect(filled, 'every placeholder is known').not.toMatch(/[<>]/);
  return process.platform === 'win32' ? filled.replace(/^npx/, 'npx.cmd') : filled;
}

/** Runs a shell command as the platform's CLI does: no terminal, standard input ignored. */
function runWithoutTerminal(command: string, cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    child.stdout.on('data', (c: Buffer) => (output += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (output += c.toString('utf8')));
    const timer = setTimeout(() => {
      // The shell's children keep the pipes open, so end the whole tree on Windows.
      if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
      reject(new Error(`the installer did not exit:\n${output}`));
    }, 180_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/** `text` with the character at `index` replaced by another letter. */
function altered(text: string, index: number): string {
  return text.slice(0, index) + (text[index] === 'a' ? 'b' : 'a') + text.slice(index + 1);
}

test('@S-M2M-01 M2M API: a platform sets up users, teams, keys, settings and hooks with one token; rotation, log and switch @mode-a @serial', async ({
  ownStand,
  stand,
  api,
  db,
  users,
  page,
  browser,
}) => {
  test.setTimeout(600_000);
  const run = randomBytes(4).toString('hex');
  const addr = (local: string) => `${local}-${run}@${SCENARIO_EMAIL_DOMAIN}`;
  const teamName = `Payments-${run}`;
  const repoUrl = `https://git.arrakis.test/acme-${run}/api`;
  const soloUrl = `https://git.arrakis.test/acme-${run}/solo`;
  const dirs = tempDirs();
  const home = makeFakeHome(dirs);
  /** Values that must appear in no log. */
  const secrets: string[] = [];

  const count = async (sql: string, params: unknown[] = []) =>
    Number((await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${sql}`, params)).rows[0].n);
  const uploadStatus = async (key: string, session: PromptSession) =>
    (await postSessionLog(api, session, 'artisyn', { 'X-API-Key': key })).status();
  const newSession = (label: string, url = repoUrl): PromptSession => ({
    sessionId: `m2m-${run}-${label}`,
    prompt: `${label} prompt ${run}`,
    repoUrl: url,
  });

  /** "Set up a user from nothing", steps 2 to 8 of the document. */
  const provision = async (platform: M2mClient) => {
    const ann = await createOrGet(platform, '/users', { email: addr('ann') });
    const lead = await createOrGet(platform, '/users', { email: addr('lead') });
    const team = await createOrGet(platform, '/teams', { name: teamName, ownerEmail: addr('lead') });
    const teamRepo = await createOrGet(platform, `/teams/${idOf(team)}/repositories`, { repoUrl: `${repoUrl}.git` });
    const member = await createOrGet(platform, `/teams/${idOf(team)}/members`, {
      email: addr('ann'),
      acknowledgedAccessMode: 'restricted',
    });
    const userRepo = await createOrGet(platform, `/users/${idOf(ann)}/repositories`, { repoUrl: `${repoUrl}.git` });
    const apiKey = await createOrGet(platform, `/users/${idOf(ann)}/api-keys`, { name: 'ann-laptop' });
    return { ann, lead, team, teamRepo, member, userRepo, apiKey };
  };

  try {
    await test.step('1. AC-2: without the variable every M2M route answers 404', async () => {
      await m2mClient(stand.url, null).expectError(404, 'm2m_not_configured', 'GET', '/status');
      await m2mClient(stand.url, 'lhm_00000000-a-b').expectError(404, 'm2m_not_configured', 'POST', '/users', { email: addr('nobody') });
    });

    const { first, generatorFile } = await test.step('2. AC-1, AC-3: the generator prints a token and an .env line, and the value reaches the container unchanged through Docker Compose', async () => {
      const { buildGenerator }: { buildGenerator(): string } = require(path.join(REPO_ROOT, 'm2m', 'scripts', 'build.js'));
      const generatorFile = buildGenerator();
      const printed = runGenerator(generatorFile, []);
      const token = /^lhm_([0-9a-f]{8})-[a-z0-9]+-[a-z0-9]+$/m.exec(printed);
      const line = /^M2M_TOKEN_HASHES=(\S+)$/m.exec(printed);
      if (!token || !line) throw new Error('the generator printed no token or no .env line');
      expect(valueThroughCompose(dirs, line[0])).toBe(line[1]);
      const first: GeneratedToken = { token: token[0], id: token[1], hash: line[1] };
      secrets.push(first.token);
      return { first, generatorFile };
    });
    const m2m = m2mClient(stand.url, first.token);

    await test.step('3. AC-2: with a malformed value the server does not start; the message names the variable and does not repeat the value', async () => {
      const malformed = `${first.hash.slice(0, -20)}!`;
      const failure = await ownStand.restart({ M2M_TOKEN_HASHES: malformed }).then(
        () => 'the server started',
        (err: unknown) => String(err),
      );
      expect(failure).toContain('M2M_TOKEN_HASHES');
      expect(failure).not.toContain('the server started');
      expect(ownStand.readLog()).not.toContain(malformed);
      await ownStand.restart({ M2M_TOKEN_HASHES: first.hash });
    });

    await test.step('4. AC-1, AC-11: the status route accepts the token; with either secret part changed, or without a token, it answers 401', async () => {
      const status = await m2m.expectCall(200, 'GET', '/status');
      expect(status).toMatchObject({ authMode: 'none', apiVersion: 1, tokenId: first.id });
      const health: { version: string } = await (await api.get('/health/version')).json();
      expect(status.version).toBe(health.version);
      const partA = first.token.indexOf('-') + 1;
      const partB = first.token.lastIndexOf('-') + 1;
      for (const token of [altered(first.token, partA), altered(first.token, partB), null]) {
        await m2mClient(stand.url, token).expectError(401, 'm2m_token_invalid', 'GET', '/status');
      }
    });

    const ids = await test.step('5. AC-3, AC-5, AC-8: a user before the first admin is refused; then the calls of the document create the account, team, link, membership and key', async () => {
      await m2m.expectError(409, 'no_admin_yet', 'POST', '/users', { email: addr('ann') });
      expect(await count('users')).toBe(0);
      // The first person to sign in becomes the admin; the platform makes nobody an admin.
      const admin = await users.user('admin', { email: addr('admin') });
      const made = await provision(m2m);
      expect(made.ann).toMatchObject({ email: addr('ann'), role: 'user' });
      expect(made.team).toMatchObject({ name: teamName, ownerEmail: addr('lead'), accessMode: 'restricted' });
      expect(made.teamRepo.repoUrl).toBe(repoUrl);
      expect(made.member).toMatchObject({ email: addr('ann'), isOwner: false });
      expect(made.member.disclosureAcknowledgedAt).toBeTruthy();
      secrets.push(keyOf(made.apiKey));
      await m2m.expectError(400, 'repo_url_not_remote', 'POST', `/teams/${idOf(made.team)}/repositories`, { repoUrl: '/home/ann/api' });
      return {
        ann: idOf(made.ann),
        lead: idOf(made.lead),
        team: idOf(made.team),
        teamRepo: idOf(made.teamRepo),
        userRepo: idOf(made.userRepo),
        apiKey: idOf(made.apiKey),
        key: keyOf(made.apiKey),
        admin: admin.id,
        first: made,
      };
    });

    const lead = await test.step('6. AC-4: the owner signs in to the prepared account and sees the team and its repository', async () => {
      const lead = await users.user('user', { email: addr('lead') });
      expect(lead.id).toBe(ids.lead);
      const { context, page: leadPage } = await browserAs(browser, stand.url, lead);
      try {
        await leadPage.getByText(teamName, { exact: true }).filter({ visible: true }).first().click();
        await expect(leadPage).toHaveURL(new RegExp(`#/teams/${ids.team}$`));
        await leadPage.getByTestId('tab-team-repositories').click();
        await expect(leadPage.getByTestId('team-repo-row')).toContainText(repoUrl);
      } finally {
        await context.close();
      }
      return lead;
    });

    /** Session ids of the linked repository that `viewer` sees in the team. */
    const teamSessions = async (viewer: ScenarioUser): Promise<string[]> => {
      const repos: Array<{ repoUrl: string; repositoryId: number | null }> = await (
        await viewer.api.get(`/api/v1/teams/${ids.team}/repositories`)
      ).json();
      const repositoryId = repos.find((r) => r.repoUrl === repoUrl)?.repositoryId;
      if (!repositoryId) return [];
      const res = await viewer.api.get(`/api/v1/repositories/${repositoryId}/sessions?teamId=${ids.team}`);
      if (res.status() === 404) return [];
      expect(res.status()).toBe(200);
      const list: Array<{ sessionId: string }> = await res.json();
      return list.map((s) => s.sessionId);
    };

    const repo = await test.step('7. AC-3: the installer command of the document, without a terminal and in a repository without .claude/, leaves working hooks', async () => {
      // The remote is written another way than the platform's repoUrl; it is the same repository.
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:acme-${run}/api.git` });
      expect(fs.existsSync(path.join(repo, '.claude'))).toBe(false);
      const version: { version: string } = await (await fetch(`${stand.url}/static/installer-version.json`)).json();
      const [[pathKey, pathValue]] = Object.entries(pathWithoutClaude(writeFakeClaude(dirs, 'ok').dir));
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ...fakeHomeEnv(home),
        // `npx` lives next to node, which pathWithoutClaude drops when a real `claude` is there too.
        [pathKey]: [pathValue, path.dirname(process.execPath)].join(path.delimiter),
        CLAUDECODE: '',
        CLAUDE_CODE_ENTRYPOINT: '',
        ARTISYN_MANAGED_SETTINGS_DIR: path.join(home, '.no-managed-settings'),
        npm_config_cache: dirs.make('npm-cache'),
        npm_config_audit: 'false',
        npm_config_fund: 'false',
        npm_config_update_notifier: 'false',
      };
      delete env.ARTISYN_HOOKS_ARCHIVE_PATH;
      const res = await runWithoutTerminal(documentedInstallCommand(stand.url, version.version, ids.key), repo, env);
      expect(res.code, res.output).toBe(0);
      expect(res.output).toContain('Hooks are fully configured and ready to use.');
      expect(fs.existsSync(path.join(repo, '.claude', 'settings.json'))).toBe(true);
      return repo;
    });

    const annSession = await test.step('8. AC-3, AC-6, AC-8, AC-13, AC-17: the next Claude Code session is uploaded by the installed hook as ann, who has never opened Log Hub, and the owner sees it in the restricted team; no second repository appears', async () => {
      const session: PromptSession = { sessionId: randomUUID(), prompt: `add a refund endpoint ${run}`, repoUrl, at: new Date(Date.now() - 120_000) };
      const transcript = path.join(claudeProjectDir(home, repo), `${session.sessionId}.jsonl`);
      fs.writeFileSync(transcript, promptSessionBodies(session).claude, 'utf8');
      const input = { session_id: session.sessionId, cwd: repo, transcript_path: transcript };
      for (const event of [
        { hook_event_name: 'SessionStart', source: 'startup' },
        { hook_event_name: 'UserPromptSubmit', prompt: session.prompt },
        { hook_event_name: 'Stop' },
      ]) {
        for (const r of await runPluginEvent(pluginRoot(repo), { ...input, ...event }, { home })) {
          expect(r.code, `${event.hook_event_name}: ${r.stderr}`).toBe(0);
        }
      }
      await expect.poll(() => teamSessions(lead), { timeout: 60_000, message: 'the session reaches the team' }).toContain(session.sessionId);

      const { rows } = await db.query<{ user_id: number }>(
        'SELECT DISTINCT l.user_id FROM logs l JOIN sessions s ON s.id = l.session_id WHERE s.session_id = $1',
        [session.sessionId],
      );
      expect(rows.map((r) => r.user_id)).toEqual([ids.ann]);
      const repos = await db.query<{ id: number }>('SELECT id FROM repositories WHERE user_id = $1', [ids.ann]);
      expect(repos.rows).toEqual([{ id: ids.userRepo }]);

      const { context, page: leadPage } = await browserAs(browser, stand.url, lead, `/#/teams/${ids.team}/repos/${ids.userRepo}`);
      try {
        await expect(leadPage.getByTestId('session-item').filter({ hasText: session.prompt })).toBeVisible();
      } finally {
        await context.close();
      }
      return session.sessionId;
    });

    const ben = await test.step('9. AC-13: a member added without the acknowledgement is hidden from the owner until they acknowledge the disclosure at the first sign-in; an acknowledgement of another mode is refused', async () => {
      const created = await createM2mUser(m2m, { email: addr('ben') });
      const members = `/teams/${ids.team}/members`;
      await m2m.expectError(409, 'access_mode_mismatch', 'POST', members, { email: created.email, acknowledgedAccessMode: 'transparent' });
      const member = await m2m.expectCall(201, 'POST', members, { email: created.email });
      expect(member.disclosureAcknowledgedAt).toBeNull();
      const key = keyOf(await m2m.expectCall(201, 'POST', `/users/${created.id}/api-keys`, { name: 'ben-laptop' }));
      secrets.push(key);
      const session = newSession('ben');
      await uploadPromptSession(api, key, session, { db, userId: created.id });
      expect(await teamSessions(lead)).not.toContain(session.sessionId);

      const user = await users.user('user', { email: created.email });
      expect(user.id).toBe(created.id);
      const { context, page: benPage } = await browserAs(browser, stand.url, user);
      try {
        const gate = benPage.getByTestId('team-disclosure-modal');
        await expect(gate.getByText(`You were added to ${teamName}`)).toBeVisible();
        await gate.getByRole('checkbox').check();
        await gate.getByRole('button', { name: 'Acknowledge' }).click();
        await expect(gate).toHaveCount(0);
      } finally {
        await context.close();
      }
      expect(await teamSessions(lead)).toContain(session.sessionId);
      return { id: created.id, email: created.email, key, sessionId: session.sessionId };
    });

    await test.step('10. AC-10: the same provisioning run again returns the same objects and creates nothing; a team that exists with another owner stays as it is', async () => {
      const tables = ['users', 'teams', 'team_members', 'team_repositories', 'repositories', 'api_keys'];
      const counts = async () => Promise.all(tables.map((t) => count(t)));
      const before = await counts();
      const again = await provision(m2m);
      expect(await counts()).toEqual(before);
      expect(again.member.userId).toBe(ids.ann);
      expect(again.apiKey).not.toHaveProperty('key');
      for (const name of ['ann', 'lead', 'team', 'teamRepo', 'userRepo', 'apiKey'] as const) {
        expect(idOf(again[name]), name).toBe(idOf(ids.first[name]));
      }
      const taken = await m2m.expectError(409, 'team_exists', 'POST', '/teams', { name: teamName, ownerEmail: addr('ann') });
      expect(taken.existing).toMatchObject({ id: ids.team, ownerId: ids.lead, ownerEmail: addr('lead') });
      expect(await m2m.expectCall(200, 'GET', `/teams/${ids.team}`)).toMatchObject({ ownerId: ids.lead });
    });

    const annKey = await test.step('11. AC-6: after a rotation only the new key uploads; a revoked key is refused; a vscode key cannot be issued', async () => {
      const keys = `/users/${ids.ann}/api-keys`;
      const rotated = await m2m.expectCall(200, 'POST', `${keys}/${ids.apiKey}/rotate`, {});
      const annKey = keyOf(rotated);
      secrets.push(annKey);
      expect(await uploadStatus(ids.key, newSession('ann-old-key'))).toBe(401);
      expect(await uploadStatus(annKey, newSession('ann-new-key'))).toBe(201);
      const spare = await m2m.expectCall(201, 'POST', keys, { name: 'ann-desktop' });
      secrets.push(keyOf(spare));
      await m2m.expectCall(204, 'DELETE', `${keys}/${idOf(spare)}`);
      expect(await uploadStatus(keyOf(spare), newSession('ann-revoked'))).toBe(401);
      await m2m.expectError(400, 'validation_failed', 'POST', keys, { name: 'editor', kind: 'vscode' });
      return annKey;
    });

    const config = (category: string, threshold: number) => ({
      config: {
        fileCategories: [{ name: category, patterns: ['^test/'] }],
        highCacheCreationThreshold: threshold,
        turnEndCostAdvisor: { enabled: true },
        sessionAttribution: { enabled: true, attributes: [{ key: 'ticket', label: 'Ticket', type: 'string', prompt: 'The ticket key' }] },
      },
    });
    const tools = (name: string) => ({ paused: false, tools: [{ name, enabled: true, capture: 'full' }] });
    const budget = (amountUsd: number) => ({ period: 'day', amountUsd, timeZone: 'UTC' });
    const pattern = (name: string) => ({
      name,
      regex: 'DUNE-[A-Z0-9]{10}',
      severity: 'high',
      examplesMatch: ['key DUNE-7QX2M9KD4P end'],
      examplesNoMatch: ['DUNE-12'],
    });

    await test.step('12. AC-7, team and team repository: member flags, access mode, budgets, patterns, repository settings and monitored tools change through M2M, and the owner sees each change', async () => {
      const team = `/teams/${ids.team}`;
      const teamRepo = `${team}/repositories/${ids.teamRepo}`;
      const benMember = `${team}/members/${ben.id}`;
      await m2m.expectError(409, 'team_has_members', 'PATCH', team, { accessMode: 'transparent' });
      const open = await m2m.expectCall(201, 'POST', '/teams', { name: `Open-${run}`, ownerEmail: addr('lead') });
      await m2m.expectCall(200, 'PATCH', `/teams/${idOf(open)}`, { accessMode: 'transparent' });

      await m2m.expectCall(201, 'POST', `${team}/budgets`, budget(7.5));
      await m2m.expectCall(201, 'POST', `${team}/secret-patterns`, pattern(`Team key ${run}`));
      await m2m.expectCall(200, 'PUT', `${teamRepo}/settings`, config('TeamTests', 31_000));
      await m2m.expectCall(200, 'PUT', `${teamRepo}/tool-monitoring`, tools('find'));
      await m2m.expectCall(201, 'POST', `${teamRepo}/budgets`, budget(8.5));

      const { context, page: leadPage } = await browserAs(browser, stand.url, lead, `/#/teams/${ids.team}`);
      try {
        const row = leadPage.getByTestId('team-member-row').filter({ hasText: ben.email });
        for (const [flag, label] of [
          ['canInvite', 'Can invite'],
          ['isManager', 'Manager'],
          ['isAdlcTrainer', 'ADLC trainer'],
        ] as const) {
          await expect(row).toContainText('Member');
          await expect(row).not.toContainText(label);
          await m2m.expectCall(200, 'PATCH', benMember, { [flag]: true });
          await leadPage.reload();
          await expect(row).toContainText(label);
        }
        await expect(row).not.toContainText(AWAITING_DISCLOSURE_LABEL);

        await leadPage.goto(`/#/teams/${idOf(open)}`);
        await expect(leadPage.getByTestId('team-access-mode-cards').getByRole('radio', { name: 'Transparent' })).toBeChecked();

        await leadPage.goto(`/#/teams/${ids.team}?ttab=settings`);
        await expect(leadPage.getByTestId('team-secret-pattern-row')).toContainText(`Team key ${run}`);
        await expect(leadPage.getByTestId('budget-row-day')).toContainText('$7.50');

        const settings = `/#/teams/${ids.team}/repos/${ids.userRepo}?mtab=settings&stab=`;
        await leadPage.goto(`${settings}file-categories`);
        await expect(leadPage.getByPlaceholder('Category name').first()).toHaveValue('TeamTests');
        await leadPage.goto(`${settings}analysis`);
        await expect(leadPage.getByLabel(/High cache-creation threshold/)).toHaveValue('31000');
        await expect(leadPage.getByRole('checkbox', { name: 'Turn-End Cost Advisor' })).toBeChecked();
        await leadPage.goto(`${settings}session-attribution`);
        await expect(leadPage.getByPlaceholder('Label', { exact: true })).toHaveValue('Ticket');
        await leadPage.goto(`${settings}monitored-tools`);
        await expect(leadPage.getByTestId('tools-config-name')).toHaveValue('find');
        await leadPage.goto(`${settings}budgets`);
        await expect(leadPage.getByTestId('budget-row-day')).toContainText('$8.50');
      } finally {
        await context.close();
      }
    });

    await test.step('12b. AC-17 (2026-12-22 team-repo-tag-subset). the platform sets the session rules of the team repository: the owner sees the rule and only the sessions it allows; an invalid expression names its place and changes nothing', async () => {
      const rules = `/teams/${ids.team}/repositories/${ids.teamRepo}/session-rules`;
      const applied = () => expect.poll(async () => (await m2m.expectCall(200, 'GET', rules)).status, { timeout: 30_000 }).toBe('applied');
      expect(await m2m.expectCall(200, 'GET', rules)).toEqual({ defaultPolicy: 'allow', rules: [], status: 'applied' });
      expect(await teamSessions(lead)).toEqual(expect.arrayContaining([annSession, ben.sessionId]));

      const saved = await m2m.expectCall(200, 'PUT', rules, { defaultPolicy: 'deny', rules: [{ expression: 'env=dev and not variant=v2' }] });
      const rule = { id: expect.any(Number), expression: 'env=dev and not variant=v2' };
      expect(saved).toEqual({ defaultPolicy: 'deny', rules: [rule], status: 'applying' });
      await applied();
      expect(await teamSessions(lead)).toEqual([]);

      const refused = await m2m.expectError(400, 'validation_failed', 'PUT', rules, {
        defaultPolicy: 'allow',
        rules: [{ expression: 'env=dev' }, { expression: 'env=dev and' }],
      });
      expect(refused).toMatchObject({ ruleIndex: 1, position: expect.any(Number) });
      expect(await m2m.expectCall(200, 'GET', rules)).toEqual({ defaultPolicy: 'deny', rules: [rule], status: 'applied' });

      const { context, page: leadPage } = await browserAs(browser, stand.url, lead, `/#/teams/${ids.team}`);
      try {
        await leadPage.getByTestId('tab-team-repositories').click();
        await expect(leadPage.getByTestId('team-repo-session-rules')).toContainText('Deny all');
        await expect(leadPage.getByTestId('team-repo-session-rule')).toHaveText(['env=dev and not variant=v2']);
      } finally {
        await context.close();
      }

      await m2m.expectCall(200, 'PUT', rules, { defaultPolicy: 'allow', rules: [] });
      await applied();
      expect(await teamSessions(lead)).toEqual(expect.arrayContaining([annSession, ben.sessionId]));
    });

    await test.step('13. AC-7, AC-17, a user’s own repository: added before any upload it is in the user’s UI with all its settings; the first upload uses the same repository', async () => {
      const created = await createM2mUser(m2m, { email: addr('cleo') });
      const added = await m2m.expectCall(201, 'POST', `/users/${created.id}/repositories`, { repoUrl: `${soloUrl}.git` });
      const repoId = idOf(added);
      const solo = `/users/${created.id}/repositories/${repoId}`;
      await m2m.expectCall(200, 'PUT', `${solo}/settings`, config('OwnTests', 32_000));
      await m2m.expectCall(200, 'PUT', `${solo}/tool-monitoring`, tools('psql'));
      await m2m.expectCall(201, 'POST', `${solo}/budgets`, budget(9.5));
      await m2m.expectCall(201, 'POST', `${solo}/secret-patterns`, pattern(`Own key ${run}`));
      await m2m.expectCall(200, 'PUT', `${solo}/secret-files`, { patterns: ['certs/*.pem'] });
      await m2m.expectCall(200, 'PUT', `${solo}/secret-visibility`, { isPublic: true });

      const cleo = await users.user('user', { email: created.email });
      const { context, page: cleoPage } = await browserAs(browser, stand.url, cleo, '/#/main');
      try {
        await expect(cleoPage.getByTitle(soloUrl, { exact: true }).filter({ visible: true }).first()).toBeVisible();
        const settings = `/#/repos/${repoId}?mtab=settings&stab=`;
        await cleoPage.goto(`${settings}file-categories`);
        await expect(cleoPage.getByPlaceholder('Category name').first()).toHaveValue('OwnTests');
        await cleoPage.goto(`${settings}analysis`);
        await expect(cleoPage.getByLabel(/High cache-creation threshold/)).toHaveValue('32000');
        await cleoPage.goto(`${settings}monitored-tools`);
        await expect(cleoPage.getByTestId('tools-config-name')).toHaveValue('psql');
        await cleoPage.goto(`${settings}budgets`);
        await expect(cleoPage.getByTestId('budget-row-day')).toContainText('$9.50');
        await cleoPage.goto(`${settings}secret-files`);
        await expect(cleoPage.getByTestId('secret-files-list')).toHaveText('certs/*.pem');
        await expect(cleoPage.getByTestId('secret-visibility-current')).toContainText('public (set by hand)');
        await expect(cleoPage.getByTestId('repo-secret-pattern-row')).toContainText(`Own key ${run}`);
      } finally {
        await context.close();
      }

      const key = keyOf(await m2m.expectCall(201, 'POST', `/users/${created.id}/api-keys`, { name: 'cleo-laptop' }));
      secrets.push(key);
      await uploadPromptSession(api, key, newSession('cleo', soloUrl), { db, userId: created.id });
      expect((await db.query('SELECT id FROM repositories WHERE user_id = $1', [created.id])).rows).toEqual([{ id: repoId }]);
    });

    await test.step('14. AC-9: disabling stops sign-in and uploads until enabled; the last active admin stays; the token can neither make someone an admin nor change an email address', async () => {
      const identify = async (email: string) => (await api.post('/api/v1/auth/identify', { data: { email } })).status();
      await m2m.expectCall(204, 'POST', `/users/${ben.id}/disable`);
      expect(await identify(ben.email)).toBe(403);
      expect(await uploadStatus(ben.key, newSession('ben-disabled'))).toBe(401);
      await m2m.expectCall(204, 'POST', `/users/${ben.id}/enable`);
      expect(await identify(ben.email)).toBe(200);
      expect(await uploadStatus(ben.key, newSession('ben-enabled'))).toBe(201);

      await m2m.expectError(409, 'last_active_admin', 'POST', `/users/${ids.admin}/disable`);

      const account = async () => (await db.query('SELECT email, role FROM users WHERE id = $1', [ben.id])).rows;
      const before = await account();
      for (const change of [{ role: 'admin' }, { email: addr('benjamin') }]) {
        await m2m.expectError(404, 'route_not_found', 'PATCH', `/users/${ben.id}`, change);
      }
      expect(await account()).toEqual(before);
      const wouldBeAdmin = await m2m.expectCall(201, 'POST', '/users', { email: addr('eve'), role: 'admin' });
      expect(wouldBeAdmin).toMatchObject({ role: 'user' });
    });

    await test.step('15. AC-4, AC-7, AC-8, AC-14: rename, transfer and delete a team, remove a member, unlink a repository; accounts and sessions stay, and there is no route that deletes them', async () => {
      for (const userId of [ids.ann, ben.id]) await waitForQueueIdle(db, userId);
      const storedSessions = () => count('sessions WHERE NOT deleted');
      const sessions = await storedSessions();
      const accounts = await count('users');
      const team = `/teams/${idOf(await m2m.expectCall(201, 'POST', '/teams', { name: `Billing-${run}`, ownerEmail: addr('lead') }))}`;
      expect(await m2m.expectCall(200, 'PATCH', team, { name: `Invoices-${run}` })).toMatchObject({ name: `Invoices-${run}` });
      await m2m.expectError(409, 'new_owner_not_member', 'POST', `${team}/transfer-ownership`, { ownerEmail: addr('ann') });
      await m2m.expectCall(201, 'POST', `${team}/members`, { email: addr('ann') });
      expect(await m2m.expectCall(200, 'POST', `${team}/transfer-ownership`, { ownerEmail: addr('ann') })).toMatchObject({ ownerId: ids.ann });
      const teamNames = async () => {
        const list: Array<{ name: string }> = await (await lead.api.get('/api/v1/teams')).json();
        return list.map((t) => t.name);
      };
      expect(await teamNames()).toContain(`Invoices-${run}`);
      await m2m.expectCall(204, 'DELETE', team);
      expect(await teamNames()).not.toContain(`Invoices-${run}`);

      expect(await teamSessions(lead)).toContain(ben.sessionId);
      await m2m.expectCall(204, 'DELETE', `/teams/${ids.team}/members/${ben.id}`);
      expect(await teamSessions(lead)).not.toContain(ben.sessionId);

      await m2m.expectCall(204, 'DELETE', `/teams/${ids.team}/repositories/${ids.teamRepo}`);
      expect(await teamSessions(lead)).toEqual([]);
      await m2m.expectCall(201, 'POST', `/teams/${ids.team}/repositories`, { repoUrl });
      await expect.poll(() => teamSessions(lead), { timeout: 30_000 }).toContain(annSession);

      await m2m.expectError(404, 'route_not_found', 'DELETE', `/users/${ben.id}`);
      await m2m.expectError(404, 'route_not_found', 'DELETE', `/users/${ids.ann}/repositories/${ids.userRepo}`);
      expect(await storedSessions()).toBe(sessions);
      expect(await count('users')).toBe(accounts);
    });

    await skipNewUserNudge(page.context());
    const admin = await users.user('admin', { email: addr('admin') });
    await admin.signIn(page);
    const openM2mPage = async () => {
      await page.goto('about:blank');
      await page.goto('/#/admin?tab=m2m');
      await expect(page.getByTestId('admin-m2m')).toBeVisible();
    };
    const adminState = async (): Promise<M2mAdminState> => (await admin.api.get('/api/v1/admin/m2m')).json();

    const second = await test.step('16. AC-1: rotation without an outage — with two hash values both tokens work, after the old one is removed only the new one does', async () => {
      const second: GeneratedToken = JSON.parse(runGenerator(generatorFile, ['--json']));
      secrets.push(second.token);
      const next = m2mClient(stand.url, second.token);
      await next.expectError(401, 'm2m_token_invalid', 'GET', '/status');
      // Refused calls reach the log every two seconds, and the stand is stopped hard.
      await expect.poll(async () => (await refusedRecords('wrong_token')).reduce((n, r) => n + r.count, 0), { timeout: 15_000 }).toBe(3);

      await ownStand.restart({ M2M_TOKEN_HASHES: `${first.hash},${second.hash}` });
      expect(await m2m.expectCall(200, 'GET', '/status')).toMatchObject({ tokenId: first.id });
      expect(await next.expectCall(200, 'GET', '/status')).toMatchObject({ tokenId: second.id });
      await openM2mPage();
      await expect(page.getByTestId('m2m-token-card')).toContainText(`id ${first.id}`);
      await expect(page.getByTestId('m2m-token-card')).toContainText(`id ${second.id}`);

      await ownStand.restart({ M2M_TOKEN_HASHES: second.hash });
      await m2m.expectError(401, 'm2m_token_invalid', 'GET', '/status');
      await next.expectCall(200, 'GET', '/status');
      return second;
    });
    const platform = m2mClient(stand.url, second.token);

    await test.step('17. AC-15: the admin page shows the changes, the failed call and the wrong tokens; the records survived the restarts and hold no secret; others cannot open the page or its data', async () => {
      const name = `Logged-${run}`;
      const created = await platform.expectCall(201, 'POST', '/teams', { name, ownerEmail: addr('lead') });
      await platform.expectError(409, 'team_exists', 'POST', '/teams', { name, ownerEmail: addr('lead') });
      await platform.expectCall(204, 'DELETE', `/teams/${idOf(created)}`);
      const records = await logRecords();
      expect(records.slice(0, 3).map((r) => [r.kind, r.action, r.status, r.errorCode, r.tokenId])).toEqual([
        ['call', 'team.delete', 204, null, second.id],
        ['call', 'team.create', 409, 'team_exists', second.id],
        ['call', 'team.create', 201, null, second.id],
      ]);
      // Made with the first token, before two restarts.
      expect(records).toContainEqual(expect.objectContaining({ action: 'api-key.rotate', tokenId: first.id, status: 200 }));

      const wrong = m2mClient(stand.url, first.token);
      for (let i = 0; i < 4; i += 1) await wrong.expectError(401, 'm2m_token_invalid', 'GET', '/teams');
      await expect
        .poll(async () => Math.max(0, ...(await refusedRecords('wrong_token')).map((r) => r.count)), { timeout: 15_000 })
        .toBeGreaterThanOrEqual(4);

      await openM2mPage();
      const rows = page.getByTestId('m2m-log-row');
      const createdRow = rows.filter({ hasText: 'Create team' }).filter({ hasText: name });
      await expect(createdRow).toHaveCount(2);
      await expect(createdRow.nth(0)).toContainText('Failed · 409');
      await expect(createdRow.nth(1)).toContainText('OK');
      await expect(createdRow.nth(1)).toContainText(second.id);
      await expect(createdRow.nth(1)).toContainText(/127\.0\.0\.1|::1/);
      await expect(createdRow.nth(1)).toContainText(/\d{2}:\d{2}/);
      await expect(rows.filter({ hasText: 'Delete team' }).first()).toContainText(name);
      // A record of refused calls stands where its first call was made (step 4), so it is on an older page.
      const wrongTokens = rows.filter({ hasText: /Wrong token · \d+ calls/ }).first();
      await expect(async () => {
        if (!(await wrongTokens.isVisible())) await page.getByTestId('m2m-log-older').click({ timeout: 2_000 });
        await expect(wrongTokens).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });

      const stored = JSON.stringify((await db.query('SELECT * FROM m2m_log')).rows);
      const serverLog = ownStand.readLog();
      for (const secret of secrets) {
        expect(stored.includes(secret), 'a secret in m2m_log').toBe(false);
        expect(serverLog.includes(secret), 'a secret in the server log').toBe(false);
      }

      for (const route of ['/api/v1/admin/m2m', '/api/v1/admin/m2m/log']) {
        expect((await lead.api.get(route)).status(), route).toBe(403);
      }
      const { context, page: leadPage } = await browserAs(browser, stand.url, lead, '/#/admin?tab=m2m');
      try {
        await expect(leadPage).toHaveURL(/#\/main$/);
        await expect(leadPage.getByTestId('admin-m2m')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });

    await test.step('18. AC-16: the admin turns the API off — calls are refused and change nothing, also after a restart, and the token cannot turn it on; turned on again the same token works', async () => {
      const newcomer = { email: addr('newcomer') };
      expect((await adminState()).enabled, 'on since the first start').toBe(true);
      await page.getByTestId('m2m-switch').click();
      await page.getByRole('button', { name: 'Turn off' }).click();
      await expect(page.getByTestId('m2m-switch-state')).toHaveText('Off');

      await platform.expectError(403, 'm2m_disabled', 'POST', '/users', newcomer);
      await expect.poll(async () => (await refusedRecords('m2m_disabled')).length, { timeout: 15_000 }).toBe(1);
      await ownStand.restart();
      await platform.expectError(403, 'm2m_disabled', 'POST', '/users', newcomer);
      const bySwitch = await fetch(`${stand.url}/api/v1/admin/m2m/enabled`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', [M2M_TOKEN_HEADER]: second.token },
        body: JSON.stringify({ enabled: true }),
      });
      expect(bySwitch.status).toBe(401);
      expect((await adminState()).enabled).toBe(false);
      expect(await count('users WHERE email = $1', [newcomer.email])).toBe(0);

      await openM2mPage();
      await expect(page.getByTestId('m2m-switch-state')).toHaveText('Off');
      await page.getByTestId('m2m-switch').click();
      await expect(page.getByTestId('m2m-switch-state')).toHaveText('On');
      await platform.expectCall(201, 'POST', '/users', newcomer);

      await openM2mPage();
      const rows = page.getByTestId('m2m-log-row');
      for (const action of ['Switch M2M off', 'Switch M2M on']) {
        await expect(rows.filter({ hasText: action })).toContainText(`by ${admin.email}`);
      }
      await expect(rows.filter({ hasText: 'M2M disabled' }).first()).toContainText(second.id);
    });

    await test.step('19. AC-2: with the variable removed the API is gone again and the admin area has no M2M page; what was set up keeps working', async () => {
      await ownStand.restart({ M2M_TOKEN_HASHES: null });
      await platform.expectError(404, 'm2m_not_configured', 'GET', '/status');
      expect((await adminState()).configured).toBe(false);
      await page.goto('about:blank');
      await page.goto('/#/admin?tab=m2m');
      await expect(page.getByTestId('tab-admin-system-info')).toBeVisible();
      await expect(page.getByTestId('tab-admin-m2m')).toHaveCount(0);
      await expect(page.getByTestId('admin-m2m')).toHaveCount(0);

      const later = newSession('ann-later');
      await uploadPromptSession(api, annKey, later, { db, userId: ids.ann });
      expect(await teamSessions(lead)).toEqual(expect.arrayContaining([annSession, later.sessionId]));
    });

    /** All log records, newest first, as the admin page reads them. */
    async function logRecords(): Promise<M2mLogItem[]> {
      const items: M2mLogItem[] = [];
      let before: number | null = null;
      do {
        const res = await admin.api.get('/api/v1/admin/m2m/log', { params: before === null ? {} : { before } });
        expect(res.status()).toBe(200);
        const log: M2mLogPage = await res.json();
        items.push(...log.items);
        before = log.nextBefore;
      } while (before !== null);
      return items;
    }
    async function refusedRecords(reason: M2mLogItem['reason']): Promise<M2mLogItem[]> {
      return (await logRecords()).filter((r) => r.kind === 'refused' && r.reason === reason);
    }
  } finally {
    // The installed hook started a detached receiver for the fake home.
    try {
      if (fs.existsSync(stateFile(home, 'port.json'))) await stopSharedReceiver(home);
    } finally {
      killUploaderOf(home);
      dirs.cleanup();
    }
  }
});
