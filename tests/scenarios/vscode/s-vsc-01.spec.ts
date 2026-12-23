// S-VSC-01. The Log Hub VS Code extension (task 2026-12-19-vscode-extension, impl-plan «Test
// coverage plan»), a genuinely new feature no other scenario covers. The packaged `.vsix` is
// installed into a separate VS Code copy with its own profile (tests/scenarios/helpers/vscode.ts)
// and driven through VS Code's real UI with Playwright's `_electron`.
//
// It runs only the non-destructive flows, against the scenario stand: the extension's `logHub.url`
// points at a proxy in front of the stand, so a step can stop "the server" and start it again on
// the same port (what the extension sees of a restart) and make it look older (no
// `vscode-embed-1` capability). Install, update and stop are never run on a developer's host (the
// kit's port 5003 and container name collide with any Log Hub there): the manual `vscode-dind-check`
// skill covers them in an isolated Docker-in-Docker container.
//
// VS Code and everything the extension starts run with a fake HOME and a fake `claude`
// (`vscodeSandboxEnv`): Connect runs the stand's real hook installer with npx, which writes
// `~/.claude` and `~/.artisyn/otel`. The fake HOME also means the stand is never the extension's
// own managed install. The two fixture repositories, the fake HOME and the profile live under
// `tmp/scenarios/vscode/<run>/` and are left there.
//
// Mode A (`AUTH_MODE=none`): the only auth mode the extension works with.
//
// The Log Hub view container holds three native trees: Live, Sessions and Servers («Local server»
// with its steps — email, the Log Hub, one row per project — then «Connect to another Log Hub…»).
//
// Steps: FR-0 email first (the Servers view's welcome button); Connect shows the data collection notice in the panel first; detection (found with the version, no Update and no Stop, the FR-5
// note); FR-8 Connect of the window's folder (a `vscode-<folder>` key of the FR-0 user, the
// installer run in the git root, the fixture repo's hook config pointing at this Log Hub) and a
// re-connect that keeps the key; FR-9 a second window connects a second repository, both windows
// list their folder as connected, and a session from each connected repository, sent concurrently by
// the installed hook, reaches the server; the Live view is a native tree of the window's
// repositories only (a live session in a repository no window opens stays out) and a click on a
// node opens its view and details in the panel without the web UI's tree; the badge / status bar
// count the user's live sessions; a node selected in Live drives «View Claude
// Sessions» to that repository in the panel; while the server is down the tree keeps its rows
// under «Offline since hh:mm», the panel greys out and the server view stops saying «Running», and all recover after it is back, with no
// user action; the panel frame fills the editor with the content on screen (screenshots
// attached); a loading frame shows «Loading Log Hub…» and one that never boots «Log Hub did not
// load in this view» instead of a blank box; «Open this page in browser» is an editor title button; the «too old» notice offers Update only when a newer release could help; the FR-5a note says why a non-Docker Log Hub gets no Try update; a server
// without `vscode-embed-1` gets «Update Log Hub to see Live here» and the panel's «too old» notice.
import { request as pwRequest, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { createHash, randomBytes } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import * as path from 'path';
import { test, expect } from '../fixtures';
import { apiRequestLine, MODEL_A, plus } from '../fixtures/otel/otel-lines';
import { createApiKey } from '../helpers/api-key';
import {
  claudeProjectDir,
  isRecord,
  makeFakeGitRepo,
  pluginHookCommands,
  pluginRoot,
  runNodeScript,
  writeFakeClaude,
  type HookInput,
} from '../helpers/hook-process';
import { uploadOtelChunk, uploadTranscript, waitForOtelProjected } from '../helpers/otel';
import { bearer, expectRefused, OWN_PATS } from '../helpers/pat';
import { ownRepoId } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import {
  contextMenu,
  contextMenuItems,
  expectFrameFillsView,
  liveMessage,
  liveRow,
  expectLogHubFrame,
  launchVsCode,
  logHubFrame,
  prepareVsCode,
  projectRow,
  projectStatus,
  runCommand,
  serversRow,
  startLogHubProxy,
  viewPane,
  vscodeRunDirs,
  vscodeSandboxEnv,
  webviewFrame,
  type LogHubProxy,
  type VsCodeSession,
} from '../helpers/vscode';

/** A JSON file as a plain object (`{}` when it is missing or not an object). */
function readObject(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return isRecord(parsed) ? parsed : {};
}

/** The repo's effective hook config: `log-hub.local.json` over `log-hub.json`, per key (the hook's merge). */
function hookConfig(repo: string): Record<string, unknown> {
  const dir = path.join(repo, '.artisyn', 'config');
  return { ...readObject(path.join(dir, 'log-hub.json')), ...readObject(path.join(dir, 'log-hub.local.json')) };
}

/** `version` of the `log-hub-hooks` plugin the installer put into the repo. */
function installedHookVersion(repo: string): unknown {
  return readObject(path.join(pluginRoot(repo), '.claude-plugin', 'plugin.json')).version;
}

/** Names of the user's API keys that Connect made (`vscode-…`), sorted. */
async function connectKeyNames(api: APIRequestContext): Promise<string[]> {
  const res = await api.get('/api/v1/api-keys');
  expect(res.status()).toBe(200);
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error(`GET /api/v1/api-keys answered ${JSON.stringify(body)}`);
  return body
    .map((k: unknown) => (isRecord(k) && typeof k.name === 'string' ? k.name : ''))
    .filter((name) => name.startsWith('vscode-'))
    .sort();
}

/**
 * Waits until the folder row of the Servers tree says «connected». A failed Connect gives one error
 * notification («Log Hub connect of <folder> failed: …»): its text fails the step at once.
 */
async function expectConnected(page: Page, row: Locator, folder: string, timeoutMs = 300_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = (await projectStatus(row).allTextContents()).join('').trim();
    if (status === 'connected') return;
    const failed = await page.locator('.notification-list-item-message', { hasText: `Log Hub connect of ${folder} failed` }).allInnerTexts();
    if (failed.length > 0) throw new Error(failed.join('\n'));
    if (Date.now() > deadline) throw new Error(`${folder} is still «${status}» after ${timeoutMs} ms`);
    await page.waitForTimeout(500);
  }
}

/** Runs the installed plugin's `event` command whose script is `script`, the way Claude Code starts it. */
async function runPluginScript(root: string, event: string, script: string, input: HookInput, home: string, env: Record<string, string>): Promise<void> {
  const cmd = pluginHookCommands(root, event).find((c) => c.command === 'node' && c.args[0]?.endsWith(script));
  if (!cmd) throw new Error(`the installed plugin registers no ${script} for ${event}`);
  const res = await runNodeScript(cmd.args[0], input.cwd, JSON.stringify(input), {
    home,
    env: { ...env, CLAUDE_PLUGIN_ROOT: root },
    argv: cmd.args.slice(1),
    timeoutMs: 90_000,
  });
  expect(res.code, `${script} (${event}): ${res.stderr}`).toBe(0);
}

/**
 * One Claude Code turn in a connected repo, through the hook the installer put there:
 * UserPromptSubmit (telemetry-hook records the prompt with the repo's git context), the turn's
 * transcript where Claude Code keeps it, then Stop (send-logs-hook uploads with the folder's key).
 */
async function sessionInRepo(repo: string, sid: string, home: string, env: Record<string, string>): Promise<void> {
  const root = pluginRoot(repo);
  const prompt = `vsc01 connected prompt ${sid}`;
  const transcript = path.join(claudeProjectDir(home, repo), `${sid}.jsonl`);
  await runPluginScript(root, 'UserPromptSubmit', 'telemetry-hook.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: repo, prompt, transcript_path: transcript }, home, env);
  const t0 = Date.now() - 60_000;
  const at = (s: number) => new Date(t0 + s * 1000).toISOString();
  writeFileSync(
    transcript,
    [
      { type: 'user', uuid: `${sid}-u1`, sessionId: sid, timestamp: at(0), cwd: repo, gitBranch: 'main', message: { role: 'user', content: prompt } },
      {
        type: 'assistant', uuid: `${sid}-a1`, parentUuid: `${sid}-u1`, sessionId: sid, timestamp: at(5), cwd: repo, gitBranch: 'main',
        message: { id: `msg-${sid}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 100, output_tokens: 20 }, content: [{ type: 'text', text: 'Done.' }] },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join('\n') + '\n',
  );
  await runPluginScript(root, 'Stop', 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo, transcript_path: transcript }, home, env);
}

test('@S-VSC-01 VS Code extension: FR-0 email, detection, Connect and re-connect, two windows, Live view and badge, View Claude Sessions in the panel, recovery after a server restart, older server @mode-a @serial', async ({ api, db, users, stand }) => {
  test.setTimeout(1_500_000);
  const run = randomBytes(4).toString('hex');
  // The first window's fixture repository (`vsc01-connect-a`, see the sandbox step) holds the live
  // session; `vsc01-other` is live too but open in no window, so the window's tree leaves it out.
  const repoName = 'vsc01-connect-a';
  const repoUrl = `https://git.arrakis.test/scn/${run}/${repoName}`;
  const otherRepoUrl = `https://git.arrakis.test/scn/${run}/vsc01-other`;
  /** What the finally block stops (assigned inside the steps). */
  const open: { proxy?: LogHubProxy; code?: VsCodeSession } = {};

  try {
    const prepared = await test.step('setup: the test VS Code and the packaged .vsix', () => prepareVsCode());

    const setup = await test.step('setup: the FR-0 user with a live session in the first window\'s repository and one in a repository no window opens; a proxy in front of the stand', async () => {
      // Not accepted yet: Connect must show the data collection notice before it installs a hook.
      const owner = await users.user('user', { label: 'vsc01', acceptNotice: false });
      const apiKey = (await createApiKey(owner.api)).key;
      const sid = `vsc01-${run}`;
      const at = new Date(Date.now() - 2 * 60_000);
      const queue = { db, userId: owner.id };
      await uploadTranscript(api, apiKey, { sessionId: sid, prompt: `vsc01 live prompt ${run}`, repoUrls: [repoUrl], branch: 'main', at, requestIds: [`vsc01${run}-req`] }, queue);
      await uploadOtelChunk(api, apiKey, sid, [apiRequestLine(sid, { requestId: `vsc01${run}-req`, querySource: 'repl_main_thread', model: MODEL_A, at: plus(at, 30), costUsd: 0.25, input: 1000, output: 100 })], queue);
      await waitForOtelProjected(db, sid);
      const otherSid = `vsc01-other-${run}`;
      await uploadTranscript(api, apiKey, { sessionId: otherSid, prompt: `vsc01 other prompt ${run}`, repoUrls: [otherRepoUrl], branch: 'main', at, requestIds: [`vsc01o${run}-req`] }, queue);
      await uploadOtelChunk(api, apiKey, otherSid, [apiRequestLine(otherSid, { requestId: `vsc01o${run}-req`, querySource: 'repl_main_thread', model: MODEL_A, at: plus(at, 30), costUsd: 0.25, input: 1000, output: 100 })], queue);
      await waitForOtelProjected(db, otherSid);
      const { rows } = await db.query<{ id: number }>('SELECT id FROM sessions WHERE session_id = $1', [sid]);
      const proxy = await startLogHubProxy(stand.url);
      open.proxy = proxy;
      return { owner, sid, rootId: rows[0].id, repoId: await ownRepoId(owner.api, repoUrl), proxy };
    });
    const { owner, sid, rootId, repoId } = setup;
    const lh = setup.proxy;
    const keepLive = () => db.query(`UPDATE otel_session_state SET chunk_last_at = now() WHERE session_id IN (SELECT id FROM sessions WHERE session_id = ANY($1))`, [[sid, `vsc01-other-${run}`]]);
    const sessionKey = `session:${rootId}@noteam`;
    const repoKey = `repo:${repoId}@noteam`;

    await test.step('AC-15 (2026-12-22 pat-api-access-skill): the extension’s own token works as before — it reads and writes — but cannot manage personal access tokens', async () => {
      const verifier = randomBytes(32).toString('base64url');
      const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
      const redirectUri = 'http://127.0.0.1:43219/callback';
      const issued = await owner.api.post('/api/v1/vscode/auth/code', { data: { codeChallenge, redirectUri, clientName: 'S-VSC-01' } });
      expect(issued.status()).toBe(201);
      const { code }: { code: string } = await issued.json();
      const extension = await pwRequest.newContext({ baseURL: stand.url });
      try {
        const exchanged = await extension.post('/api/v1/vscode/auth/token', { data: { code, codeVerifier: verifier, redirectUri } });
        expect(exchanged.status()).toBe(201);
        const { token, keyId }: { token: string; keyId: number } = await exchanged.json();
        const headers = bearer(token);
        expect((await extension.get('/api/v1/repositories', { headers })).status()).toBe(200);
        await expectRefused(extension.get(OWN_PATS, { headers }), 403, 'cookie_session_required');
        await expectRefused(extension.post(OWN_PATS, { headers, data: { name: 'x', expiresAt: null } }), 403, 'cookie_session_required');
        expect((await extension.delete(`/api/v1/api-keys/${keyId}`, { headers })).status(), 'a write: it revokes itself').toBe(204);
      } finally {
        await extension.dispose();
      }
    });

    const sandbox = await test.step('setup: two fixture git repositories (one per window), a fake HOME and a fake claude for VS Code and the hook installer it runs', async () => {
      const dirs = vscodeRunDirs(run);
      const home = dirs.make('home');
      const fakeClaude = writeFakeClaude(dirs);
      const fixture = (letter: string) => {
        const remote = `https://git.arrakis.test/scn/${run}/vsc01-connect-${letter}`;
        const repo = makeFakeGitRepo(dirs, { remote });
        return { repo, remote, name: path.basename(repo), sid: `vsc01-connect-${letter}-${run}` };
      };
      const res = await fetch(`${stand.url}/static/installer-version.json`);
      expect(res.status).toBe(200);
      const body: unknown = await res.json();
      const hookVersion = isRecord(body) && typeof body.version === 'string' ? body.version : '';
      expect(hookVersion, 'the stand serves its hook version').not.toBe('');
      return { home, env: vscodeSandboxEnv(home, fakeClaude.dir), a: fixture('a'), b: fixture('b'), hookVersion };
    });
    const { a, b } = sandbox;

    const page = await test.step('setup: install the .vsix into an isolated profile and start VS Code on the first fixture repository', async () => {
      const code = await launchVsCode(prepared, run, { 'logHub.url': lh.url }, { folder: a.repo, env: sandbox.env });
      open.code = code;
      return code.page;
    });

    await test.step('FR-0: the Servers view asks for the email before anything else (its welcome content, no steps yet); the Live tree asks for it too (a running Log Hub is not «not found»)', async () => {
      await runCommand(page, 'Log Hub: Focus on Servers View');
      const servers = viewPane(page, 'Servers');
      const setEmail = servers.getByRole('button', { name: 'Set your email' });
      await expect(setEmail).toBeVisible({ timeout: 30_000 });
      await expect(serversRow(page, 'Local server')).toHaveCount(0);
      await expect(liveMessage(page)).toContainText('Set your email in Servers to see Live here.', { timeout: 30_000 });
      await setEmail.click();
      const input = page.locator('.quick-input-widget input');
      await expect(input).toBeVisible();
      await input.fill(owner.email);
      await input.press('Enter');
      await expect(serversRow(page, 'Your email')).toContainText(owner.email, { timeout: 30_000 });
      await test.info().attach('servers-steps', { body: await page.screenshot(), contentType: 'image/png' });
    });

    await test.step('FR-1 / FR-2 / FR-5: «Log Hub is running» with its version; no install is offered; an install the extension did not make offers no Update and no Stop and says why', async () => {
      await expect(serversRow(page, 'Log Hub is running')).toBeVisible({ timeout: 60_000 });
      await expect(serversRow(page, 'Log Hub is running')).toHaveAttribute('aria-label', /version .+, [\s\S]*AUTH_MODE none/);
      await expect(serversRow(page, 'Local server')).toContainText('running');
      await expect(serversRow(page, 'Install Log Hub')).toHaveCount(0);
      await expect(serversRow(page, 'Open Log Hub')).toBeVisible();
      // The fake HOME has no `artisyn-log-hub/` kit folder, so the stand is never the extension's own install.
      // FR-5a: the stand is not a Docker container, so Try update is not offered either.
      const outside = serversRow(page, 'Installed outside VS Code');
      await expect(outside).toContainText('update it the way you installed it');
      await expect(outside).toHaveAttribute('aria-label', /Not installed by this extension\. It cannot be updated from here: it does not run in a Docker container/);
      await expect(serversRow(page, 'Update to')).toHaveCount(0);
      await expect(serversRow(page, 'Try update')).toHaveCount(0);
      const menu = await contextMenuItems(page, serversRow(page, 'Log Hub is running'));
      expect(menu, 'the server row\'s menu opens it, but offers no Update or Stop').toEqual(expect.arrayContaining(['Open Log Hub panel', 'Open Log Hub in browser']));
      expect(menu.filter((t) => /Update|Stop/.test(t))).toEqual([]);
    });

    await test.step('FR-8 Connect: the folder is «not connected» with a «Connect <folder>» action; before the FR-0 user accepted the data collection notice Connect opens it in the panel and installs nothing; after «I understand and accept» Connect makes the key vscode-<folder> for the FR-0 user and runs the stand\'s hook installer in the git root; the row turns «connected» and the fixture repo\'s hook config points at this Log Hub with that key', async () => {
      const row = projectRow(page, a.name);
      await expect(projectStatus(row)).toHaveText('not connected', { timeout: 60_000 });
      const connect = serversRow(page, `Connect ${a.name}`);
      await expect(connect).toBeVisible({ timeout: 60_000 });
      await connect.click();
      // The notice first: the hook records sessions from the moment it is installed.
      const notice = await logHubFrame(page, lh.url, (u) => u.includes('embed=vscode'));
      await expect(notice.getByTestId('data-collection-consent-screen')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('.notification-list-item-message', { hasText: 'read and accept the data collection notice in the Log Hub panel' })).toBeVisible();
      await expect(projectStatus(row)).toHaveText('not connected');
      expect(await connectKeyNames(owner.api), 'no key before the notice is accepted').toEqual([]);
      await test.info().attach('connect-notice-in-panel', { body: await page.screenshot(), contentType: 'image/png' });
      await notice.getByRole('button', { name: 'I understand and accept' }).click();
      await expect(notice.getByTestId('data-collection-consent-screen')).toHaveCount(0, { timeout: 30_000 });
      await connect.click();
      await expectConnected(page, row, a.name);
      await expect(row).toHaveAttribute('aria-label', new RegExp(`hook ${sandbox.hookVersion.replace(/\./g, '\\.')}`));
      await expect(serversRow(page, `Connect ${a.name}`)).toHaveCount(0);

      const config = hookConfig(a.repo);
      expect(config.serverUrl, 'the hook uploads to the URL the extension found').toBe(lh.url);
      expect(typeof config.apiKey === 'string' && config.apiKey !== '', 'the folder holds its own API key').toBe(true);
      expect(installedHookVersion(a.repo), 'the stand\'s hook is installed in the git root').toBe(sandbox.hookVersion);
      expect(await connectKeyNames(owner.api), 'one new key, named after the folder, owned by the FR-0 user').toEqual([`vscode-${a.name}`]);
    });

    await test.step('FR-8 re-connect: Reconnect (the connected folder row\'s context menu) runs the installer again with no new key; the hook config keeps the key it held', async () => {
      const keyBefore = hookConfig(a.repo).apiKey;
      const row = projectRow(page, a.name);
      await contextMenu(page, row, 'Reconnect');
      // «connecting…» while the installer runs, «connected» again when it is done.
      await expect(projectStatus(row)).toHaveText('connecting…', { timeout: 60_000 });
      await expectConnected(page, row, a.name);
      await expect(page.locator('.notification-list-item-message', { hasText: `Log Hub connect of ${a.name} failed` })).toHaveCount(0);
      expect(hookConfig(a.repo).apiKey, 'the re-connect kept the key').toBe(keyBefore);
      expect(hookConfig(a.repo).serverUrl).toBe(lh.url);
      expect(await connectKeyNames(owner.api), 'no second key').toEqual([`vscode-${a.name}`]);
    });

    await test.step('Log Hubs list: the window works with the Log Hub its connected folder uploads to; the local Log Hub is listed below it as another one to switch to; Switch Log Hub… lists both and marks this window\'s', async () => {
      const servers = viewPane(page, 'Servers');
      const local = servers.locator('.monaco-list-row', { hasText: 'Log Hub at localhost:5003' }).filter({ hasText: 'click to switch' });
      await expect(local).toBeVisible({ timeout: 30_000 });
      // The active row (the stand) is the first root and says why this window uses it.
      await expect(servers.locator('.monaco-list-row').first()).toHaveAttribute('aria-label', /folder’s hook uploads to it/);
      await runCommand(page, 'Log Hub: Switch Log Hub…', { opensInput: true });
      const picks = page.locator('.quick-input-widget .monaco-list-row');
      await expect(picks.filter({ hasText: 'this window' })).toHaveCount(1);
      await expect(picks.filter({ hasText: 'this window' })).toContainText(new URL(lh.url).host);
      await expect(picks.filter({ hasText: 'Local server' })).toHaveCount(1);
      await page.keyboard.press('Escape');
    });

    await test.step('FR-9 two windows: a second window on another repository connects it too; each window lists its folder as connected; a session from each connected repository, sent at the same time by the installed hook, reaches the server', async () => {
      const code = open.code;
      if (!code) throw new Error('VS Code is not running');
      const second = await code.openWindow(b.repo);
      await runCommand(second, 'Log Hub: Focus on Servers View');
      // The FR-0 email is the profile's, so the second window does not ask again.
      await expect(serversRow(second, 'Your email')).toContainText(owner.email, { timeout: 60_000 });
      const rowB = projectRow(second, b.name);
      await expect(projectStatus(rowB)).toHaveText('not connected', { timeout: 60_000 });
      await expect(projectRow(second, a.name)).toHaveCount(0);
      const connect = serversRow(second, `Connect ${b.name}`);
      await expect(connect).toBeVisible({ timeout: 60_000 });
      await connect.click();
      await expectConnected(second, rowB, b.name);
      expect(hookConfig(b.repo).serverUrl).toBe(lh.url);
      expect(hookConfig(b.repo).apiKey, 'its own key, not the first folder\'s').not.toBe(hookConfig(a.repo).apiKey);
      expect(await connectKeyNames(owner.api)).toEqual([`vscode-${a.name}`, `vscode-${b.name}`].sort());

      await expect(projectStatus(projectRow(page, a.name))).toHaveText('connected');

      await Promise.all([
        sessionInRepo(a.repo, a.sid, sandbox.home, sandbox.env),
        sessionInRepo(b.repo, b.sid, sandbox.home, sandbox.env),
      ]);
      await waitForQueueIdle(db, owner.id, { timeoutMs: 60_000 });
      for (const f of [a, b]) {
        const res = await owner.api.get(`/api/v1/repositories/lookup?repo=${encodeURIComponent(f.remote)}`);
        expect(res.status()).toBe(200);
        const body: unknown = await res.json();
        expect(isRecord(body) && typeof body.repoId === 'number', `${f.remote} is the FR-0 user's repository: ${JSON.stringify(body)}`).toBe(true);
        const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM sessions WHERE session_id = $1', [f.sid]);
        expect(Number(rows[0].n), `session ${f.sid} reached the server`).toBe(1);
      }

      await code.closeWindow(second);
      await code.focus(page);
    });

    await test.step('FR-11: the Live view is a native tree of this window\'s repository only — its live session, not the one in a repository no window opens; the badge and the spinning status bar item count every live session of the FR-0 user', async () => {
      await keepLive();
      await runCommand(page, 'Log Hub: Focus on Live View');
      await runCommand(page, 'Log Hub: Refresh Live');
      await expect(liveRow(page, a.name)).toBeVisible({ timeout: 30_000 });
      await expect(liveRow(page, `vsc01 live prompt ${run}`)).toBeVisible({ timeout: 30_000 });
      await expect(liveRow(page, 'vsc01-other')).toHaveCount(0);
      await expect(liveRow(page, `vsc01 other prompt ${run}`)).toHaveCount(0);
      await expect(liveMessage(page)).toHaveCount(0);
      await test.info().attach('live-tree', { body: await page.screenshot(), contentType: 'image/png' });
      const status = page.locator('.statusbar-item', { hasText: 'Log Hub · Live 2 · ' });
      await expect(status).toBeVisible({ timeout: 30_000 });
      await expect(status).toContainText('$0.50');
      await expect(status.locator('.codicon-modifier-spin')).toHaveCount(1);
      await expect(page.locator('.activitybar .badge-content', { hasText: /^2$/ })).toBeVisible();
    });

    await test.step('FR-11 node: a click on the live session opens its view and details in the panel as the FR-0 user, without the web UI\'s tree, filling the editor', async () => {
      await liveRow(page, `vsc01 live prompt ${run}`).click();
      const frame = await logHubFrame(page, lh.url, (u) => u.includes('#/embed/live') && u.includes('tree=0'));
      expect(frame.url()).toContain(`live=${encodeURIComponent(sessionKey)}`);
      expect(frame.url()).toContain(`as=${encodeURIComponent(owner.email)}`);
      await expect(frame.getByTestId('embed-live')).toBeVisible({ timeout: 30_000 });
      await expect(frame.getByTestId('live-view')).toHaveAttribute('data-key', sessionKey, { timeout: 30_000 });
      await expect(frame.getByTestId('live-tree-pane')).toHaveCount(0);
      await expect(frame.getByTestId('nav-live')).toHaveCount(0);
      await expectFrameFillsView(page, frame, frame.getByTestId('live-view'), 'live-node-panel');
    });

    await test.step('Sessions: the web session list of this window\'s repository only (its own view-mode, tag and date controls, no app nav), grouped by branch by default; By date regroups it and lists the session the installed hook uploaded too; a click opens the session in the panel without the app\'s left nav and session list (panes=0)', async () => {
      await runCommand(page, 'Log Hub: Focus on Sessions View');
      const list = await logHubFrame(page, lh.url, (u) => u.includes('#/embed/sessions') && u.includes(`repo=${repoId}`));
      expect(list.url()).toContain(`as=${encodeURIComponent(owner.email)}`);
      await expect(list.getByTestId('embed-sessions')).toBeVisible({ timeout: 30_000 });
      await expect(list.getByTestId('app-left-nav')).toHaveCount(0);
      const live = list.getByTestId('session-item').filter({ hasText: `vsc01 live prompt ${run}` });
      await expect(live).toBeVisible({ timeout: 60_000 });
      await expect(list.getByTestId('session-item').filter({ hasText: 'vsc01 other prompt' })).toHaveCount(0);
      // One repository in this window: no repository picker.
      await expect(list.getByTestId('embed-sessions-repo')).toHaveCount(0);
      const mode = list.getByTestId('session-list-view-mode');
      await expect(mode).toHaveValue('branch');
      await mode.selectOption('date');
      await expect(live).toBeVisible({ timeout: 15_000 });
      const connected = list.getByTestId('session-item').filter({ hasText: 'vsc01 connected prompt' });
      await expect(connected).toBeVisible({ timeout: 15_000 });
      await test.info().attach('sessions-list', { body: await page.screenshot(), contentType: 'image/png' });

      await connected.click();
      const frame = await logHubFrame(page, lh.url, (u) => u.includes(`#/repos/${repoId}`) && u.includes('panes=0'));
      expect(frame.url()).toContain(`session=${encodeURIComponent(a.sid)}`);
      await expect(frame.getByTestId('session-header-cost')).toBeVisible({ timeout: 30_000 });
      await expect(frame.locator('#session-list')).toHaveCount(0);
      await expect(frame.getByTestId('app-left-nav')).toHaveCount(0);
      // Only the session: no top nav, no repository header line, no repository tab bar.
      await expect(frame.getByTestId('nav-home')).toHaveCount(0);
      await expect(frame.getByTestId('tab-repo-sessions')).toBeHidden();
      await expect(frame.getByText(repoUrl, { exact: true })).toHaveCount(0);
      // A dead end on purpose: leaving the session from inside the panel comes straight back.
      await frame.evaluate(() => {
        window.location.hash = '#/main';
      });
      await expect.poll(() => frame.url(), { timeout: 10_000 }).toContain(`#/repos/${repoId}`);
      expect(frame.url()).toContain('panes=0');
      await expect(frame.getByTestId('session-header-cost')).toBeVisible();
      await expect(frame.getByTestId('nav-home')).toHaveCount(0);
      await expectFrameFillsView(page, frame, frame.getByTestId('session-header-cost'), 'session-in-panel');
    });

    await test.step('FR-7 / FR-11 navigation: with the repository selected in the Live tree, View Claude Sessions opens that repository in the panel with the FR-0 user\'s data', async () => {
      await liveRow(page, a.name).click();
      await runCommand(page, 'Log Hub: View Claude Sessions');
      const panel = await logHubFrame(page, lh.url, (u) => u.includes(`#/repos/${repoId}`));
      expect(panel.url()).toContain('embed=vscode');
      await expect(panel.getByText(repoName).first()).toBeVisible({ timeout: 30_000 });
      await expectFrameFillsView(page, panel, panel.getByText(repoName).first(), 'panel');
      // "Open this page in browser" is the editor title button, not a strip above the frame.
      const panelPage = await webviewFrame(page, 'panel');
      await expect(panelPage.getByRole('button', { name: 'Open in browser' })).toHaveCount(0);
      await expect(page.locator('.editor-actions .action-label[aria-label^="Open this page in browser"]')).toBeVisible();
    });

    await test.step('FR-11 offline / identity: the server stops — the Live tree keeps its rows under «Offline since hh:mm» and the panel greys out; it starts again — both recover without user action', async () => {
      await lh.stop();
      const panelPage = await webviewFrame(page, 'panel');
      await expect(liveMessage(page)).toContainText(/Offline since \d\d:\d\d/, { timeout: 45_000 });
      await expect(liveRow(page, a.name)).toBeVisible();
      await expect(panelPage.getByTestId('loghub-offline')).toContainText(/offline since \d\d:\d\d/, { timeout: 15_000 });
      await expect(page.locator('.statusbar-item', { hasText: 'Log Hub · Live' })).toHaveCount(0);
      await expect(serversRow(page, 'Local server')).toContainText('not found', { timeout: 30_000 });
      await expect(serversRow(page, 'Log Hub is running')).toHaveCount(0);

      await keepLive();
      await lh.start();
      await expect(liveMessage(page)).toHaveCount(0, { timeout: 90_000 });
      await expect(liveRow(page, `vsc01 live prompt ${run}`)).toBeVisible({ timeout: 30_000 });
      await expect(panelPage.getByTestId('loghub-online')).toHaveCount(1, { timeout: 30_000 });
      await expectLogHubFrame(page, lh.url, (u) => u.includes(`#/repos/${repoId}`), async (panel) => {
        await expect(panel.getByText(repoName).first()).toBeVisible({ timeout: 5_000 });
      });
      await expect(page.locator('.statusbar-item', { hasText: 'Log Hub · Live 2 · ' })).toBeVisible({ timeout: 30_000 });
      await expect(serversRow(page, 'Log Hub is running')).toBeVisible({ timeout: 30_000 });
    });

    await test.step('a frame that never boots (the page served without its scripts) is not left blank: the panel says «Log Hub did not load in this view» with Retry and Open in browser; Retry on the healthy page shows the node again', async () => {
      lh.setPage('blank');
      await liveRow(page, `vsc01 live prompt ${run}`).click();
      await runCommand(page, 'Log Hub: Open Log Hub panel');
      const panelPage = await webviewFrame(page, 'panel');
      await expect(panelPage.getByTestId('loghub-loading')).toHaveText('Loading Log Hub…');
      const stall = panelPage.getByTestId('loghub-stall');
      await expect(stall).toContainText('Log Hub did not load in this view', { timeout: 45_000 });
      await expect(stall.getByRole('button', { name: 'Open in browser' })).toBeVisible();
      await expect(panelPage.getByTestId('loghub-loading')).toHaveCount(0);
      await test.info().attach('panel-did-not-load', { body: await page.screenshot(), contentType: 'image/png' });
      lh.setPage('app');
      await stall.getByRole('button', { name: 'Retry' }).click();
      await expectLogHubFrame(page, lh.url, (u) => u.includes('#/main'), async (frame) => {
        await expect(frame.getByText(repoName).first()).toBeVisible({ timeout: 5_000 });
      });
      await expect(panelPage.getByTestId('loghub-stall')).toHaveCount(0);
      await expect(panelPage.getByTestId('loghub-loading')).toHaveCount(0);
    });

    await test.step('older server: without vscode-embed-1 the panel shows the «too old» notice with Open in browser; Update is offered only when a newer release could help — the stand (version dev) with a known latest release gets «a later release will», no Update; with the latest release unknown (offline) Update stays', async () => {
      lh.setVersion('old');
      // The extension asks GitHub for the latest release; the server row's details show what it learnt.
      const latestKnown = /Latest release: \d+\.\d+\.\d+/.test((await serversRow(page, 'Log Hub').first().getAttribute('aria-label')) ?? '');
      await runCommand(page, 'Log Hub: Focus on Live View');
      await runCommand(page, 'Log Hub: Refresh Live');
      await expect(liveMessage(page)).toContainText(latestKnown ? 'Live here needs a later Log Hub release' : 'Update Log Hub to see Live here', { timeout: 30_000 });
      await runCommand(page, 'Log Hub: Open Log Hub panel');
      const panelPage = await webviewFrame(page, 'panel');
      const notice = panelPage.getByTestId('loghub-notice');
      await expect(notice).toContainText('This Log Hub is too old to show inside VS Code', { timeout: 30_000 });
      await expect(notice.getByRole('button', { name: 'Open in browser' })).toBeVisible();
      if (latestKnown) {
        await expect(notice).toContainText('is the latest release and does not support it yet; a later release will.');
        await expect(notice.getByRole('button', { name: 'Update…' })).toHaveCount(0);
      } else {
        await expect(notice.getByRole('button', { name: 'Update…' })).toBeVisible();
      }
    });
  } finally {
    await open.code?.close();
    await open.proxy?.close();
  }
});
