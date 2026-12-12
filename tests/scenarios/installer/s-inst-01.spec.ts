// S-INST-01. A clean install into a project with the user's own settings, and the installed hook
// working (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-INST-01; layer
// «installer (CLI)»; the installer does not depend on the auth mode → mode A only).
//
// The CLI is the stand's own `GET /static/artisyn-hooks-installer.tgz`, unpacked and run with
// `node package/dist/index.js` (helpers/installer.ts): what `npx <server>/static/…tgz install`
// executes. stdin is a pipe, never a TTY. A fake `claude` heads PATH and every real one is
// removed from it, so `claude plugin …` never reaches a real Claude Code.
//
// Code facts that differ from the design text:
//   - the guardrail was removed in 2.19.0: the config template carries no `guardrail*` key, so a
//     fresh install writes none (step 5), and a `guardrail*` key the user already has is kept
//     as is on a reinstall (an older hook reading the file would otherwise fall back to «on»);
//   - the marketplace is named per repo, `artisyn-<first 8 hex of sha256(normalised origin URL)>`
//     (the archive ships the legacy shared `artisyn`, the installer renames it), and
//     `extraKnownMarketplaces.<that name>` is `{source: {source: "directory", path:
//     "./.artisyn/marketplace"}}`; legacy `@artisyn` keys are migrated (step 12);
//   - the summary line is `Telemetry destination: <url>`; with `--server-url` and no key the
//     hint is `Next step: add your API key to .artisyn/config/log-hub.local.json`;
//   - the `.claude/` prompt is answered over the pipe: «n» aborts with exit 1, an empty answer
//     (the default) creates the directory;
//   - the activation (step 10) runs only `send-logs-hook.js` of the Stop group with OTEL turned off
//     in `log-hub.json` (an extra key the installer keeps), so no detached receiver outlives it;
//   - `claude plugin validate` needs the real CLI and runs as a separate test, skipped when no
//     `claude` is on PATH.
//
// OTEL traces (2026-10-30 OTEL tabs, AC-7, FR-11): a non-interactive install answers the
// «Also export Claude Code traces?» question with its default, yes — the env block gets the three
// trace keys next to the nine OTEL keys, `otelTraces: true` lands in log-hub.json, and the
// installed receiver turns a traces request into chunk lines the installed Stop hook's
// `--otel-sweep` uploads. `--otel-traces=no` writes none of the three keys.
//
// Shared receiver (2026-10-30 otel-shared-receiver, hook 2.30.0): one receiver per OS user. The
// installer allocates its port once into `~/.artisyn/otel/port.json` (with `token`, `repos.json` and
// the `bin/` receiver copy), writes the OTEL keys into the user-scope `~/.claude/settings.json`
// (Claude Code 2.1.282+ reads telemetry keys only there) and mirrors them into each repo's
// `.claude/settings.local.json` on the same port, with `OTEL_RESOURCE_ATTRIBUTES=artisyn.repo=<repoKey>`.
// `.artisyn/config/otel-port.json` is gone: an upgrade deletes it and leaves the old per-project
// receiver to its idle-exit. The fake HOME starts with the user's own user-scope settings, which
// every install keeps (AC-B1). The last steps cover the upgrade from a per-project receiver
// (AC-A9), the `--otel-port` re-pin, managed OTEL via `ARTISYN_MANAGED_SETTINGS_DIR` (AC-C1), a
// wrong-typed user file (AC-B3) and the SessionStart `project-only` warning with the Claude Code
// version line in hook.log (AC-E1).
//
// Step 18 (2026-11-18 receiver upload queue, hook 3.0.0, AC-10b / FR-16): the Node.js version
// warning through `ARTISYN_NODE_VERSION_OVERRIDE` (artisyn-hooks-installer/src/node-version.ts),
// and repo atomicity. The installer already writes the shared OTEL keys into the user file on a
// user's first install (AC-B1, unchanged); what 3.0.0 must not do is add anything more there — so a
// second repo's install leaves `~/.claude/settings.json` byte for byte as the first one left it,
// and installing then uninstalling a third repo changes no file of the second one.
//
// Steps 6f–6h (2026-12-09 hook 4.0.0, FR-15 / FR-10.0, AC-14 / AC-11): the installer writes the
// home only by running the just-installed hook's bootstrap CLI. 6f: the summary reports the per-user
// state as verified and the fake home holds exactly the bootstrap's state — no
// `~/.artisyn/installer/` (the downgrade guard of step 19 unpacks into os.tmpdir()), no leftover
// lock. 6g: a re-install rewrites nothing that is current. 6h: the installed hook's first
// SessionStart under ANOTHER fake home (no installer run there) creates the full state there and
// writes the user OTEL keys, leaving the first home alone; an installer run there afterwards
// reuses that port and keeps both repos.json entries. Step 8b removes `bin/version.json` first,
// because the bootstrap never rewrites a complete `bin/` of the same version.
//
// Hook 4.1.0 (2026-12-10 receiver registry without the API key): step 6i checks the two `Read`
// deny rules the install's bootstrap writes into `.claude/settings.local.json` (once across
// reinstalls, none in `settings.json`, user rules and allows kept in place); step 6j that an
// install stops an older shared receiver (the frozen 4.0.0) and verifies the installed one, and
// leaves a same-version receiver running.
//
// Hook 5.0.0 (2026-12-11 okf-external-kb-bundles, bundled build): step 13's upgrade runs over
// 4.x source modules planted in the plugin's scripts/ (one in a sub-folder); the upgrade deletes
// every file the new archive does not ship and keeps the bundles and wasm/.
//
// Replaces:
//   - artisyn-hooks-installer/src/__tests__/install.test.ts — `happy path`, `guardrail defaults`,
//     `settings.json merge`, early `exits 1` (4), `CLI flags` summary messages (8),
//     `runClaudePluginActivation` (5)
//   (hooks.json vs INSTALL_HOOK.md drift is guarded by the installer build itself and its test in
//   scripts/__tests__/build-hooks-installer.test.js; step 11 was removed by the scenario audit 2026-12-08)
import { spawnSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { test, expect } from '../fixtures';
import {
  authedRequest,
  freeLoopbackPort,
  makeFakeGitRepo,
  makeFakeHome,
  normalizePath,
  pluginHookCommands,
  pluginRoot,
  readHookLog,
  REPO_ROOT,
  rawRequest,
  repoKeyOf,
  runNodeScript,
  runPluginEvent,
  sharedHello,
  startFakeLogHub,
  startReceiver,
  startSharedReceiver,
  stopReceiver,
  tempDirs,
  untar,
  waitForExit,
  waitForPort,
  writeFakeClaude,
  type FakeLogHub,
} from '../helpers/hook-process';
import {
  denyRulesOf,
  fakeClaudeCalls,
  patchedPluginArchive,
  readJson,
  runInstaller,
  treeHashes,
  unpackInstaller,
  USER_SETTINGS,
  writeClaudeSettings,
} from '../helpers/installer';

const API_KEY = 'k-test-123456';

interface BuildScript {
  MARKETPLACE_NAME: string;
  PLUGIN_NAME: string;
  HOOK_JS_FILES: string[];
  buildMarketplaceJson(): object;
  buildPluginJson(version: string): object;
}

// The build script guards its main() with `require.main === module`, so requiring it only reads
// the constants and pure builders the installed manifests must agree with.
const build: BuildScript = require(path.join(REPO_ROOT, 'scripts', 'build-hooks-installer.js'));

const MARKETPLACE_NAME_RE = /^artisyn-[0-9a-f]{8}$/;
const REMOTE = 'git@git.arrakis.test:scn/inst01/app.git';
// `git@host:org/repo.git` normalises to `host/org/repo` before hashing.
const EXPECTED_MARKETPLACE = `artisyn-${crypto.createHash('sha256').update('git.arrakis.test/scn/inst01/app').digest('hex').slice(0, 8)}`;

const marketplaceJsonPath = (repo: string) => path.join(repo, '.artisyn', 'marketplace', '.claude-plugin', 'marketplace.json');
const installedMarketplaceName = (repo: string) => readJson<{ name: string }>(marketplaceJsonPath(repo)).name;

/** The nine OTEL env keys every install writes (an install from before the trace question). */
const OTEL_ENV_NINE = (port: number) => ({
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  OTEL_LOGS_EXPORTER: 'otlp',
  OTEL_METRICS_EXPORTER: 'otlp',
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
  OTEL_EXPORTER_OTLP_COMPRESSION: 'none',
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${port}/v1/logs`,
  OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `http://127.0.0.1:${port}/v1/metrics`,
  OTEL_LOG_TOOL_DETAILS: '1',
  OTEL_METRIC_EXPORT_INTERVAL: '10000',
});

/** The three trace keys a «yes» to the trace question adds (AC-7). */
const OTEL_TRACE_ENV = (port: number) => ({
  CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: '1',
  OTEL_TRACES_EXPORTER: 'otlp',
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${port}/v1/traces`,
});

/** The env block of a default (traces on) install. */
const OTEL_ENV = (port: number) => ({ ...OTEL_ENV_NINE(port), ...OTEL_TRACE_ENV(port) });

/** The local mirror of an install: the OTEL keys plus this repo's `artisyn.repo` tag (DD-23). */
const MIRROR_ENV = (port: number, repo: string, base: Record<string, string> = OTEL_ENV(port)) => ({
  ...base,
  OTEL_RESOURCE_ATTRIBUTES: `artisyn.repo=${repoKeyOf(repo)}`,
});

/** The user's own user-scope settings the fake HOME starts with (AC-B1: every install keeps them). */
const USER_SCOPE_SETTINGS = {
  theme: 'dark',
  permissions: { allow: ['Read(./docs/**)'] },
  env: { MY_USER_VAR: 'keep-me' },
};

/** `<home>/.artisyn/otel/<name>`, the per-user shared-receiver state (DD-4). */
const stateFile = (home: string, name: string) => path.join(home, '.artisyn', 'otel', name);
const sharedPortOf = (home: string) => readJson<{ port: number }>(stateFile(home, 'port.json')).port;

/** A transcript whose last line carries Claude Code's `version` (DD-13: the hook reads it at SessionStart). */
function writeTranscript(dir: string, version: string): string {
  const file = path.join(dir, 'transcript.jsonl');
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', version, message: { role: 'user', content: 'hi' } })}\n`);
  return file;
}

/** Stops the shared receiver of `home` (an authenticated shutdown, DD-9) when one answers. */
async function shutdownSharedReceiver(home: string): Promise<void> {
  const port = sharedPortOf(home);
  const token = fs.readFileSync(stateFile(home, 'token'), 'utf8');
  try {
    await authedRequest(port, '/artisyn/shutdown', {}, { token, home });
  } catch {
    // Nothing listens (it never started or already exited).
  }
}

/**
 * Stops the shared receiver and waits until its heartbeat is gone. The shutdown request is sent
 * again on every poll: a receiver that has just been spawned may write its heartbeat a moment
 * before it answers on the port, and `shutdownSharedReceiver` swallows the refused connection.
 */
async function stopSharedReceiver(home: string): Promise<void> {
  const heartbeat = path.join(home, '.artisyn', 'upload', 'heartbeat.json');
  await expect
    .poll(async () => {
      if (fs.existsSync(heartbeat)) await shutdownSharedReceiver(home);
      return fs.existsSync(heartbeat);
    }, { timeout: 15_000, intervals: [500] })
    .toBe(false);
}

/** Best effort: kill the receiver holding `<home>/.artisyn/upload/uploader.lock` (one a hook run spawned). */
function killUploaderOf(home: string | undefined): void {
  if (!home) return;
  try {
    const lock: unknown = JSON.parse(fs.readFileSync(path.join(home, '.artisyn', 'upload', 'uploader.lock'), 'utf8'));
    if (typeof lock === 'object' && lock !== null && 'pid' in lock && typeof lock.pid === 'number' && lock.pid !== process.pid) process.kill(lock.pid);
  } catch {
    // no lock, or the process is already gone
  }
}

/** The installer's OTEL env keys present in a settings file's `env` (absent `env` → none). */
const otelKeysIn = (env: unknown): string[] => {
  const keys = new Set(Object.keys(OTEL_ENV(0)));
  return env && typeof env === 'object' ? Object.keys(env).filter((k) => keys.has(k)) : [];
};

test('@S-INST-01 a clean install keeps the user settings, writes exactly its own files and the installed hook works @mode-a', async ({ stand }) => {
  test.setTimeout(540_000);
  const dirs = tempDirs();
  let hub: FakeLogHub | undefined;
  let mainHome: string | undefined;
  try {
    const cli = await unpackInstaller(stand.url, dirs);
    const home = makeFakeHome(dirs);
    mainHome = home;
    const userSettingsFile = writeClaudeSettings(home, USER_SCOPE_SETTINGS);
    const userSettingsSeed = fs.readFileSync(userSettingsFile, 'utf8');
    const fakeClaude = writeFakeClaude(dirs, 'ok');

    await test.step('1. no .git → exit 1; an unknown subcommand → exit 1 and usage; --api-key without a value → exit 1; no hooks archive → exit 1', async () => {
      const bare = dirs.make('inst-bare');
      const noGit = await runInstaller(cli, bare, ['install'], { home });
      expect(noGit.code).toBe(1);
      expect(noGit.output).toContain('.git directory not found');
      const unknown = await runInstaller(cli, bare, ['instal'], { home });
      expect(unknown.code).toBe(1);
      expect(unknown.stderr).toContain('Usage: artisyn-hooks <install|upgrade|uninstall>');
      const noValue = await runInstaller(cli, bare, ['install', '--api-key'], { home });
      expect(noValue.code).toBe(1);
      expect(noValue.stderr).toContain('--api-key requires a non-empty value');

      const repo = makeFakeGitRepo(dirs);
      fs.mkdirSync(path.join(repo, '.claude'));
      const noArchive = await runInstaller(cli, repo, ['install'], {
        home,
        env: { ARTISYN_HOOKS_ARCHIVE_PATH: path.join(bare, 'missing-hooks.tar.gz') },
      });
      expect(noArchive.code).toBe(1);
      expect(noArchive.stderr).toContain('Failed to read hooks archive');
      expect(fs.existsSync(pluginRoot(repo))).toBe(false);
    });

    await test.step('2 (with 7b, 9c). no .claude/: «n» aborts; the default answer creates it and installs; without claude on PATH the two manual commands are printed; no flags → «add your API key»', async () => {
      const repo = makeFakeGitRepo(dirs);
      const no = await runInstaller(cli, repo, ['install'], { home, stdin: 'n\n' });
      expect(no.code).toBe(1);
      expect(no.stderr).toContain('Aborted.');
      expect(fs.existsSync(path.join(repo, '.claude'))).toBe(false);

      const yes = await runInstaller(cli, repo, ['install'], { home, stdin: '\n' });
      expect(yes.code, yes.output).toBe(0);
      expect(fs.statSync(path.join(repo, '.claude')).isDirectory()).toBe(true);
      expect(yes.output).toContain('could not automatically register/activate the Claude Code plugin');
      expect(yes.output).toContain('claude plugin marketplace add');
      expect(yes.output).toMatch(/claude plugin install log-hub-hooks@artisyn-[0-9a-f]{8} --scope project/);
      expect(yes.stdout).toContain('Next step: add your API key to .artisyn/config/log-hub.local.json');
      expect(yes.stdout).toContain('Telemetry destination: (not set)');
    });

    hub = await startFakeLogHub();
    const repo = makeFakeGitRepo(dirs, { remote: REMOTE });
    const settingsFile = writeClaudeSettings(repo, USER_SETTINGS);
    const settingsBefore = fs.readFileSync(settingsFile, 'utf8');
    const localSettingsFile = path.join(repo, '.claude', 'settings.local.json');
    const configDir = path.join(repo, '.artisyn', 'config');
    const plugin = pluginRoot(repo);

    const install = await test.step('3. install --server-url <hub>/ --api-key k-test-123456 (the trailing slash is cut)', async () => {
      const res = await runInstaller(cli, repo, ['install', '--server-url', `${hub!.url}/`, '--api-key', API_KEY], {
        home,
        fakeClaudeDir: fakeClaude.dir,
      });
      expect(res.code, res.output).toBe(0);
      return { ...res, bak: fs.readFileSync(`${settingsFile}.bak`, 'utf8') };
    });

    const port = await test.step('4. the plugin tree, the manifests the build script defines, the config pair, .gitignore; otelReceiverPort is the shared port of ~/.artisyn/otel/port.json and there is no otel-port.json', async () => {
      expect(fs.existsSync(path.join(plugin, 'hooks', 'hooks.json'))).toBe(true);
      const scripts = fs.readdirSync(path.join(plugin, 'scripts')).filter((n) => n.endsWith('.js')).sort();
      expect(scripts, 'every thin entry exactly once, plus core.js (hook 5.2.0)').toEqual(['core.js', ...build.HOOK_JS_FILES].sort());
      const version = readJson<{ version: string }>(path.join(plugin, 'scripts', 'version.json')).version;
      const pluginJson = readJson(path.join(plugin, '.claude-plugin', 'plugin.json'));
      expect(pluginJson).toEqual(build.buildPluginJson(version));
      const marketplace = readJson(marketplaceJsonPath(repo));
      expect(marketplace).toEqual({ ...build.buildMarketplaceJson(), name: EXPECTED_MARKETPLACE });
      expect(build.MARKETPLACE_NAME, 'the archive ships the legacy shared name').toBe('artisyn');
      expect(pluginJson.name).toBe(build.PLUGIN_NAME);

      const base = readJson(path.join(configDir, 'log-hub.json'));
      expect(base.serverUrl, 'the tracked file keeps the template value').toBe('');
      expect(base.otelTraces, 'the trace answer (non-interactive default: yes)').toBe(true);
      expect(base).not.toHaveProperty('apiKey');
      expect(base).not.toHaveProperty('otelReceiverPort');
      const local = readJson(path.join(configDir, 'log-hub.local.json'));
      const p = Number(local.otelReceiverPort);
      expect(p).toBeGreaterThanOrEqual(25000);
      expect(p).toBeLessThanOrEqual(65535);
      expect(local).toEqual({ apiKey: API_KEY, serverUrl: hub!.url, otelReceiverPort: p });
      expect(fs.readFileSync(path.join(configDir, '.gitignore'), 'utf8').split(/\r?\n/)).toEqual(
        expect.arrayContaining(['log-hub.local.json']),
      );
      expect(fs.existsSync(path.join(configDir, 'otel-port.json')), 'the per-project port store is gone (DD-25)').toBe(false);
      expect(sharedPortOf(home), 'otelReceiverPort is the per-user shared port').toBe(p);
      return p;
    });

    await test.step('5. no guardrail* key on a fresh install; one the user already has survives a reinstall unchanged; a legacy otelReceiverPort in log-hub.json is removed, the port stays in log-hub.local.json', async () => {
      const base = readJson(path.join(configDir, 'log-hub.json'));
      expect(Object.keys(base).filter((k) => k.startsWith('guardrail'))).toEqual([]);
      fs.writeFileSync(path.join(configDir, 'log-hub.json'), JSON.stringify({ ...base, guardrailEnabled: true, otelReceiverPort: 12345 }, null, 2));
      const again = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(again.code, again.output).toBe(0);
      const after = readJson(path.join(configDir, 'log-hub.json'));
      expect(after.guardrailEnabled).toBe(true);
      expect(Object.keys(after).filter((k) => k.startsWith('guardrail'))).toEqual(['guardrailEnabled']);
      expect(after, 'an upgrade cleans the tracked file up').not.toHaveProperty('otelReceiverPort');
      expect(readJson(path.join(configDir, 'log-hub.local.json')).otelReceiverPort, 'the remembered port').toBe(port);
      expect(installedMarketplaceName(repo), 'the per-repo marketplace name is stable').toBe(EXPECTED_MARKETPLACE);
    });

    await test.step('6, AC-7. .claude/settings.json: the user’s permissions, hook and customKey byte for byte; the plugin keys added and no OTEL env key; the nine OTEL env keys and the three trace keys in .claude/settings.local.json; .bak holds the original', async () => {
      const settings = readJson(settingsFile);
      expect(JSON.stringify(settings.permissions)).toBe(JSON.stringify(USER_SETTINGS.permissions));
      expect(JSON.stringify(settings.hooks)).toBe(JSON.stringify(USER_SETTINGS.hooks));
      expect(JSON.stringify(settings.customKey)).toBe(JSON.stringify(USER_SETTINGS.customKey));
      expect(settings.enabledPlugins).toEqual({ [`${build.PLUGIN_NAME}@${EXPECTED_MARKETPLACE}`]: true });
      expect(settings.extraKnownMarketplaces).toEqual({
        [EXPECTED_MARKETPLACE]: { source: { source: 'directory', path: './.artisyn/marketplace' } },
      });
      expect(otelKeysIn(settings.env), 'the committed file carries no per-checkout OTEL key').toEqual([]);
      expect(readJson(localSettingsFile).env).toEqual(MIRROR_ENV(port, repo));
      expect(install.bak, 'the first install backed up the user file byte for byte').toBe(settingsBefore);
    });

    await test.step('6d, AC-B1. ~/.claude/settings.json: the user’s theme, permissions and env.MY_USER_VAR kept, the OTEL keys on the shared port added, no _artisynOtel and no user-level hook (no foreign collector); .artisyn-bak holds the user’s original byte for byte; the local mirror is on the same port', async () => {
      const user = readJson<Record<string, unknown>>(userSettingsFile);
      expect(user.theme).toBe(USER_SCOPE_SETTINGS.theme);
      expect(user.permissions).toEqual(USER_SCOPE_SETTINGS.permissions);
      expect(user.env).toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(port) });
      expect(user).not.toHaveProperty('_artisynOtel');
      expect(user).not.toHaveProperty('hooks');
      expect(fs.readFileSync(`${userSettingsFile}.artisyn-bak`, 'utf8')).toBe(userSettingsSeed);
      expect(readJson<{ env: Record<string, string> }>(localSettingsFile).env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT)
        .toBe((user.env as Record<string, string>).OTEL_EXPORTER_OTLP_LOGS_ENDPOINT);
    });

    await test.step('6e, AC-B1. ~/.artisyn/otel: port.json {version 1, port, allocatedAt}, a 64-hex token, this repo’s repos.json entry (repoKey, gitRoot, otelDir, uploader, traces, hookVersion) and the bin/ receiver copy with the user-level hook script', async () => {
      const portJson = readJson<Record<string, unknown>>(stateFile(home, 'port.json'));
      expect(portJson).toMatchObject({ version: 1, port });
      expect(typeof portJson.allocatedAt).toBe('string');
      expect(fs.readFileSync(stateFile(home, 'token'), 'utf8')).toMatch(/^[0-9a-f]{64}$/);
      const repos = readJson<{ version: number; repos: Array<Record<string, unknown>> }>(stateFile(home, 'repos.json'));
      expect(repos.version).toBe(1);
      const entry = repos.repos.find((r) => r.repoKey === repoKeyOf(repo));
      expect(entry, 'this repo is registered').toBeTruthy();
      expect(normalizePath(String(entry!.gitRoot))).toBe(normalizePath(repo));
      expect(normalizePath(String(entry!.otelDir))).toBe(normalizePath(path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry', 'otel')));
      expect(normalizePath(String(entry!.uploader))).toBe(normalizePath(path.join(plugin, 'scripts', 'send-logs-hook.js')));
      expect(entry!.traces).toBe(true);
      expect(entry!.hookVersion).toBe(readJson<{ version: string }>(path.join(plugin, 'scripts', 'version.json')).version);
      for (const name of ['otel-receiver.js', 'version.json', 'otel-ensure-receiver.js']) {
        expect(fs.existsSync(stateFile(home, path.join('bin', name))), `bin/${name}`).toBe(true);
      }
    });

    await test.step('7. the fake claude was called twice per install, in order: marketplace add <abs path>, then plugin install --scope project', async () => {
      const calls = fakeClaudeCalls(fakeClaude.callsLog);
      expect(calls).toHaveLength(4);
      for (const pair of [calls.slice(0, 2), calls.slice(2, 4)]) {
        expect(pair[0].slice(0, 3)).toEqual(['plugin', 'marketplace', 'add']);
        expect(normalizePath(pair[0][3])).toBe(normalizePath(path.join(repo, '.artisyn', 'marketplace')));
        expect(pair[1]).toEqual(['plugin', 'install', `${build.PLUGIN_NAME}@${EXPECTED_MARKETPLACE}`, '--scope', 'project']);
      }
    });

    // Hook 4.0.0 (FR-15, AC-14): the installer writes the home only by running the hook's
    // bootstrap CLI; the post-install check verifies what it reported.
    const bootstrapState = ['port.json', 'token', 'repos.json', 'bin/otel-receiver.js', 'bin/version.json', 'bin/otel-ensure-receiver.js'];
    const homeSnapshot = (h: string) => new Map([
      ...bootstrapState.map((name): [string, string] => [name, crypto.createHash('sha256').update(fs.readFileSync(stateFile(h, name))).digest('hex')]),
      ['settings.json', crypto.createHash('sha256').update(fs.readFileSync(path.join(h, '.claude', 'settings.json'))).digest('hex')],
    ]);
    await test.step('6f, AC-14 (hook 4.0.0). the install ran the hook’s bootstrap: the summary says the per-user state is verified; the fake home holds the bootstrap’s state, no ~/.artisyn/installer/ and no leftover .bootstrap.lock; bin/ carries the installed hook’s version', async () => {
      expect(install.stdout).toMatch(/✓ Per-user OTEL state verified in .*\(port\.json, token, repos, bin/);
      for (const name of bootstrapState) expect(fs.existsSync(stateFile(home, name)), name).toBe(true);
      expect(fs.existsSync(path.join(home, '.artisyn', 'installer')), 'the installer creates nothing of its own in the home').toBe(false);
      expect(fs.existsSync(stateFile(home, '.bootstrap.lock')), 'the bootstrap lock is released').toBe(false);
      expect(readJson<{ version: string }>(stateFile(home, path.join('bin', 'version.json'))).version)
        .toBe(readJson<{ version: string }>(path.join(plugin, 'scripts', 'version.json')).version);
    });

    await test.step('6g, AC-14 / FR-15. re-running install in the same repo and home rewrites nothing that is current: port.json, token, repos.json (installedAt included), bin/ and ~/.claude/settings.json are byte for byte the same', async () => {
      const before = homeSnapshot(home);
      const backupBefore = fs.readFileSync(`${userSettingsFile}.artisyn-bak`, 'utf8');
      const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      expect(res.stdout).toContain('✓ Per-user OTEL state verified in');
      expect(homeSnapshot(home)).toEqual(before);
      expect(fs.readFileSync(`${userSettingsFile}.artisyn-bak`, 'utf8'), 'no new backup over the user’s original').toBe(backupBefore);
    });

    await test.step('6h, AC-14 / FR-10.0. a first SessionStart of the installed hook under ANOTHER fake home (no installer run there) creates the full state in that home: port.json, token, this repo’s repos.json entry, bin/ of the hook’s version, the OTEL keys in its ~/.claude/settings.json with a backup and forward.json mode none; the session is shared (no legacy warning); the first home is untouched; a second CLAUDE_CONFIG_DIR profile of that home gets the keys on its first SessionStart too (hook 4.3.1)', async () => {
      const otherHome = makeFakeHome(dirs);
      const otherUserFile = writeClaudeSettings(otherHome, USER_SCOPE_SETTINGS);
      const otherSeed = fs.readFileSync(otherUserFile, 'utf8');
      const firstHomeBefore = homeSnapshot(home);
      const sessionId = `inst01-second-home-${crypto.randomBytes(3).toString('hex')}`;
      let runs: Awaited<ReturnType<typeof runPluginEvent>> = [];
      try {
        runs = await runPluginEvent(
          plugin,
          { hook_event_name: 'SessionStart', session_id: sessionId, cwd: repo, source: 'startup' },
          { home: otherHome },
        );
      } finally {
        if (fs.existsSync(stateFile(otherHome, 'port.json'))) await stopSharedReceiver(otherHome);
        killUploaderOf(otherHome);
      }
      for (const r of runs) expect(r.code, r.stderr).toBe(0);
      for (const name of bootstrapState) expect(fs.existsSync(stateFile(otherHome, name)), `${name} in the other home`).toBe(true);
      const otherPort = sharedPortOf(otherHome);
      const entry = readJson<{ repos: Array<Record<string, unknown>> }>(stateFile(otherHome, 'repos.json')).repos.find((r) => r.repoKey === repoKeyOf(repo));
      expect(entry, 'this repo is registered in the other home').toBeTruthy();
      expect(readJson<{ version: string }>(stateFile(otherHome, path.join('bin', 'version.json'))).version)
        .toBe(readJson<{ version: string }>(path.join(plugin, 'scripts', 'version.json')).version);
      const otherUser = readJson<Record<string, unknown>>(otherUserFile);
      expect(otherUser.theme).toBe(USER_SCOPE_SETTINGS.theme);
      expect(otherUser.env).toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(otherPort) });
      expect(fs.readFileSync(`${otherUserFile}.artisyn-bak`, 'utf8')).toBe(otherSeed);
      expect(readJson(stateFile(otherHome, 'forward.json'))).toMatchObject({ version: 1, mode: 'none' });
      const log = readHookLog(repo).filter((l) => l.includes(sessionId));
      expect(log.filter((l) => l.includes('port.json is missing')), log.join('\n')).toEqual([]);
      expect(log.some((l) => l.includes('take effect from the next Claude Code session')), log.join('\n')).toBe(true);
      expect(homeSnapshot(home), 'the install-time home is not touched').toEqual(firstHomeBefore);

      // Hook 4.3.1: a second Claude Code profile of the same home (CLAUDE_CONFIG_DIR) has no OTEL
      // keys yet. Its first SessionStart fills them although the home's shared forward.json already
      // exists; forward.json and the default profile stay byte for byte.
      const profileDir = path.join(otherHome, '.claude-second-profile');
      fs.mkdirSync(profileDir, { recursive: true });
      const profileFile = path.join(profileDir, 'settings.json');
      fs.writeFileSync(profileFile, `${JSON.stringify(USER_SCOPE_SETTINGS, null, 2)}\n`);
      const profileSeed = fs.readFileSync(profileFile, 'utf8');
      const forwardBefore = fs.readFileSync(stateFile(otherHome, 'forward.json'), 'utf8');
      const defaultProfileBefore = fs.readFileSync(otherUserFile, 'utf8');
      let profileRuns: Awaited<ReturnType<typeof runPluginEvent>> = [];
      try {
        profileRuns = await runPluginEvent(
          plugin,
          { hook_event_name: 'SessionStart', session_id: `${sessionId}-profile`, cwd: repo, source: 'startup' },
          { home: otherHome, env: { CLAUDE_CONFIG_DIR: profileDir } },
        );
      } finally {
        await stopSharedReceiver(otherHome);
        killUploaderOf(otherHome);
      }
      for (const r of profileRuns) expect(r.code, r.stderr).toBe(0);
      expect(readJson<Record<string, unknown>>(profileFile).env, 'the second profile gets the OTEL keys').toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(otherPort) });
      expect(fs.readFileSync(`${profileFile}.artisyn-bak`, 'utf8')).toBe(profileSeed);
      expect(fs.readFileSync(stateFile(otherHome, 'forward.json'), 'utf8'), 'the shared forward.json is not rewritten').toBe(forwardBefore);
      expect(fs.readFileSync(otherUserFile, 'utf8'), 'the default profile is not touched').toBe(defaultProfileBefore);

      // AC-11: an installer run in another repo after that bootstrap reuses its port and keeps both
      // repos.json entries; the session-written forward.json and user keys stay as they are.
      const later = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/after-bootstrap.git' });
      fs.mkdirSync(path.join(later, '.claude'));
      const userAfterSession = fs.readFileSync(otherUserFile, 'utf8');
      try {
        const res = await runInstaller(cli, later, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home: otherHome, fakeClaudeDir: fakeClaude.dir });
        expect(res.code, res.output).toBe(0);
      } finally {
        await stopSharedReceiver(otherHome);
      }
      expect(sharedPortOf(otherHome), 'the installer reuses the bootstrapped port').toBe(otherPort);
      const keys = readJson<{ repos: Array<{ repoKey: string }> }>(stateFile(otherHome, 'repos.json')).repos.map((r) => r.repoKey).sort();
      expect(keys).toEqual([repoKeyOf(repo), repoKeyOf(later)].sort());
      expect(fs.readFileSync(otherUserFile, 'utf8'), 'the user keys the session wrote are already current').toBe(userAfterSession);
      expect(readJson(path.join(later, '.artisyn', 'config', 'log-hub.local.json')).otelReceiverPort).toBe(otherPort);
    });

    await test.step('6k (hook 4.3.1). several Claude Code profiles: an install with CLAUDE_CONFIG_DIR=X writes the OTEL keys into X only (~/.claude untouched); a first session with another profile Y in the same home fills Y with the same port; a session under another HOME with a fresh profile Z gets that home’s own port and receiver, both receivers answer at the same time, and the repo side keeps the install’s port; a home whose port.json names another home’s live port gets one port-conflict warning with the move-to-a-new-port fix (known limitation)', async () => {
      const hA = makeFakeHome(dirs);
      const hB = makeFakeHome(dirs);
      const hC = makeFakeHome(dirs);
      const seedAFile = writeClaudeSettings(hA, USER_SCOPE_SETTINGS);
      const seedA = fs.readFileSync(seedAFile, 'utf8');
      const profile = (name: string) => {
        const dir = dirs.make(name);
        fs.writeFileSync(path.join(dir, 'settings.json'), `${JSON.stringify(USER_SCOPE_SETTINGS, null, 2)}\n`);
        return { dir, file: path.join(dir, 'settings.json'), seed: fs.readFileSync(path.join(dir, 'settings.json'), 'utf8') };
      };
      const X = profile('cfg-x');
      const Y = profile('cfg-y');
      const Z = profile('cfg-z');
      const W = profile('cfg-w');
      const repoK = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/profiles.git' });
      fs.mkdirSync(path.join(repoK, '.claude'));
      const pluginK = pluginRoot(repoK);
      const localK = path.join(repoK, '.artisyn', 'config', 'log-hub.local.json');
      const mirrorK = path.join(repoK, '.claude', 'settings.local.json');
      const tokenOf = (h: string) => fs.readFileSync(stateFile(h, 'token'), 'utf8').trim();
      const userEnvOf = (file: string) => readJson<Record<string, unknown>>(file).env;
      try {
        // a. The installer follows CLAUDE_CONFIG_DIR.
        const res = await runInstaller(cli, repoK, ['install', '--server-url', hub!.url, '--api-key', API_KEY], {
          home: hA, fakeClaudeDir: fakeClaude.dir, env: { CLAUDE_CONFIG_DIR: X.dir },
        });
        expect(res.code, res.output).toBe(0);
        const portA = sharedPortOf(hA);
        expect(userEnvOf(X.file), 'the keys are in the profile the variable names').toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(portA) });
        expect(fs.readFileSync(`${X.file}.artisyn-bak`, 'utf8')).toBe(X.seed);
        expect(fs.readFileSync(seedAFile, 'utf8'), '~/.claude/settings.json is not touched').toBe(seedA);
        expect(fs.existsSync(`${seedAFile}.artisyn-bak`)).toBe(false);
        expect(res.stdout, 'the notice names the real file').toContain(X.file);
        expect(res.stdout).not.toContain('If you start Claude Code with CLAUDE_CONFIG_DIR');
        expect(readJson<Record<string, unknown>>(localK).otelReceiverPort).toBe(portA);
        expect(readJson<Record<string, unknown>>(mirrorK).env).toEqual(MIRROR_ENV(portA, repoK));

        // b. Same home, another profile Y with nothing installed: its first SessionStart fills it.
        const sB = `inst01-profile-y-${crypto.randomBytes(3).toString('hex')}`;
        const portJsonA = fs.readFileSync(stateFile(hA, 'port.json'), 'utf8');
        const runsY = await runPluginEvent(pluginK, { hook_event_name: 'SessionStart', session_id: sB, cwd: repoK, source: 'startup' }, {
          home: hA, env: { CLAUDE_CONFIG_DIR: Y.dir },
        });
        for (const r of runsY) expect(r.code, r.stderr).toBe(0);
        expect(userEnvOf(Y.file), 'profile Y gets the keys on the same port').toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(portA) });
        expect(fs.readFileSync(`${Y.file}.artisyn-bak`, 'utf8')).toBe(Y.seed);
        expect(userEnvOf(X.file)).toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(portA) });
        expect(fs.readFileSync(seedAFile, 'utf8')).toBe(seedA);
        expect(fs.readFileSync(stateFile(hA, 'port.json'), 'utf8'), 'one home, one port').toBe(portJsonA);
        const logY = readHookLog(repoK).filter((l) => l.includes(sB));
        expect(logY.some((l) => l.includes('take effect from the next Claude Code session')), logY.join('\n')).toBe(true);
        expect((await sharedHello(portA, { token: tokenOf(hA), home: hA })).proofValid, 'home A’s receiver answers').toBe(true);

        // c. Another HOME with a fresh profile Z, while home A’s receiver is alive: its own port.
        const sC = `inst01-home-b-${crypto.randomBytes(3).toString('hex')}`;
        const runsZ = await runPluginEvent(pluginK, { hook_event_name: 'SessionStart', session_id: sC, cwd: repoK, source: 'startup' }, {
          home: hB, env: { CLAUDE_CONFIG_DIR: Z.dir },
        });
        for (const r of runsZ) expect(r.code, r.stderr).toBe(0);
        const portB = sharedPortOf(hB);
        expect(portB, 'each home has its own port').not.toBe(portA);
        expect(userEnvOf(Z.file)).toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(portB) });
        expect(fs.existsSync(path.join(hB, '.claude', 'settings.json')), 'home B’s default profile is not created').toBe(false);
        expect(readJson<{ repos: Array<{ repoKey: string }> }>(stateFile(hB, 'repos.json')).repos.map((r) => r.repoKey)).toContain(repoKeyOf(repoK));
        expect(userEnvOf(Y.file)).toEqual({ ...USER_SCOPE_SETTINGS.env, ...OTEL_ENV(portA) });
        expect(fs.readFileSync(stateFile(hA, 'port.json'), 'utf8')).toBe(portJsonA);
        const [helloA, helloB] = await Promise.all([
          sharedHello(portA, { token: tokenOf(hA), home: hA }),
          sharedHello(portB, { token: tokenOf(hB), home: hB }),
        ]);
        expect(helloA.proofValid && helloB.proofValid, 'both receivers run side by side').toBe(true);
        expect((await sharedHello(portA, { token: tokenOf(hB), home: hB })).res.status, 'home A’s receiver refuses home B').toBe(409);
        const logZ = readHookLog(repoK).filter((l) => l.includes(sC));
        expect(logZ.filter((l) => l.includes('port-conflict') || l.includes('port.json is missing')), logZ.join('\n')).toEqual([]);
        // The repo side keeps the install’s port: the per-home port lives in each home’s port.json.
        expect(readJson<Record<string, unknown>>(localK).otelReceiverPort).toBe(portA);
        expect(readJson<Record<string, unknown>>(mirrorK).env).toEqual(MIRROR_ENV(portA, repoK));

        // d. Known limitation: a home whose port.json names a port another home's live receiver holds
        // (e.g. picked while that receiver was idle). The session warns with the move-to-a-new-port fix.
        fs.mkdirSync(path.join(hC, '.artisyn', 'otel'), { recursive: true });
        fs.writeFileSync(stateFile(hC, 'port.json'), `${JSON.stringify({ version: 1, port: portA, allocatedAt: new Date().toISOString() })}\n`);
        const sD = `inst01-home-c-${crypto.randomBytes(3).toString('hex')}`;
        const runsW = await runPluginEvent(pluginK, { hook_event_name: 'SessionStart', session_id: sD, cwd: repoK, source: 'startup' }, {
          home: hC, env: { CLAUDE_CONFIG_DIR: W.dir },
        });
        for (const r of runsW) expect(r.code, r.stderr).toBe(0);
        const conflict = readHookLog(repoK).filter((l) => l.includes(sD) && l.includes(`otel port-conflict port=${portA} detail=owner-mismatch`));
        expect(conflict, 'one port-conflict warning').toHaveLength(1);
        expect(conflict[0]).toContain('another home folder');
        expect(conflict[0]).toContain('delete ~/.artisyn/otel/port.json');
        expect(conflict[0]).toContain('$CLAUDE_CONFIG_DIR/settings.json');
        expect((await sharedHello(portA, { token: tokenOf(hA), home: hA })).proofValid, 'home A’s receiver keeps running').toBe(true);
      } finally {
        for (const h of [hA, hB, hC]) {
          if (fs.existsSync(stateFile(h, 'port.json'))) await stopSharedReceiver(h);
          killUploaderOf(h);
        }
      }
    });

    await test.step('6i, FR-6 (hook 4.1.0). .claude/settings.local.json holds the two Read deny rules once — the registry and this repo’s log-hub.local.json — after the install and the reinstalls of 5 and 6g; settings.json got none; rules and allows the user adds to the local file survive a reinstall in place, ours appended once after them', async () => {
      const rules = denyRulesOf(repo);
      const local = readJson<Record<string, unknown>>(localSettingsFile);
      expect(local.permissions, 'once, after three installs').toEqual({ deny: rules });
      expect(JSON.stringify(readJson(settingsFile).permissions), 'the tracked settings.json keeps exactly the user’s permissions').toBe(JSON.stringify(USER_SETTINGS.permissions));
      const userPermissions = { allow: ['Bash(ls:*)'], deny: ['Bash(rm:*)', 'Read(./secrets/**)'] };
      fs.writeFileSync(localSettingsFile, `${JSON.stringify({ ...local, permissions: userPermissions }, null, 2)}\n`);
      const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      expect(readJson<Record<string, unknown>>(localSettingsFile).permissions).toEqual({ allow: userPermissions.allow, deny: [...userPermissions.deny, ...rules] });
      const again = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(again.code, again.output).toBe(0);
      expect(readJson<Record<string, unknown>>(localSettingsFile).permissions, 'a reinstall adds nothing').toEqual({ allow: userPermissions.allow, deny: [...userPermissions.deny, ...rules] });
    });

    await test.step('6j, FR-8 (hook 4.1.0). the frozen 4.0.0 receiver runs on the shared port: install stops it (authenticated) and says so, and the post-install verify starts the installed version; a reinstall leaves that same-version receiver running', async () => {
      await stopSharedReceiver(home);
      const legacyTool = dirs.make('legacy-400');
      fs.cpSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'legacy-hooks', '4.0.0'), legacyTool, { recursive: true });
      const stateDir = path.join(home, '.artisyn', 'otel');
      const auth = { token: fs.readFileSync(stateFile(home, 'token'), 'utf8'), home };
      const legacy = await startSharedReceiver(legacyTool, { home, stateDir, port: sharedPortOf(home) });
      const shared = legacy.port;
      const versionOnPort = async (): Promise<unknown> => {
        try {
          const hello = await sharedHello(shared, auth);
          return hello.proofValid ? hello.res.json?.receiverVersion : null;
        } catch {
          return null;
        }
      };
      try {
        expect(await versionOnPort()).toBe('4.0.0');
        const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
        expect(res.code, res.output).toBe(0);
        expect(res.stdout).toContain(`✓ Stopped the older shared OTEL receiver 4.0.0 on 127.0.0.1:${shared}`);
        expect(await waitForExit(legacy, 15_000), 'the 4.0.0 receiver exited').toBe(0);
        expect(fs.readFileSync(path.join(stateDir, 'receiver.log'), 'utf8'), 'an authenticated shutdown').not.toMatch(/auth-reject route=\/artisyn\/shutdown/);
        const installed = readJson<{ version: string }>(path.join(plugin, 'scripts', 'version.json')).version;
        // The verify spawns the installed bin/ copy (and kills it after the check).
        expect(res.stdout).toContain(`✓ OTEL receiver verified on 127.0.0.1:${shared} (shared, receiver ${installed})`);

        const current = await startSharedReceiver(path.join(plugin, 'scripts'), { home, stateDir, port: shared });
        try {
          expect(await versionOnPort()).toBe(installed);
          const again = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
          expect(again.code, again.output).toBe(0);
          expect(again.stdout, 'a same-version receiver is never stopped').not.toContain('Stopped the older shared OTEL receiver');
          expect(current.exitCode(), 'still running').toBeUndefined();
          expect(await versionOnPort()).toBe(installed);
        } finally {
          await stopReceiver(current);
        }
      } finally {
        await stopReceiver(legacy);
      }
    });

    // 6b and 6c re-run install in this repo, so they come after step 7's call count. 6c puts the
    // original port back, which 8b relies on.
    const portFile = stateFile(home, 'port.json');
    await test.step('6b. the shared port drifts to another in-range port B: install repoints the endpoints in settings.local.json and ~/.claude/settings.json to B and says so', async () => {
      const drifted = port === 65535 ? port - 1 : port + 1;
      fs.writeFileSync(portFile, JSON.stringify({ ...readJson(portFile), port: drifted }, null, 2));
      const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      const env = readJson<{ env: Record<string, string> }>(localSettingsFile).env;
      expect(env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT).toBe(`http://127.0.0.1:${drifted}/v1/logs`);
      expect(env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT).toBe(`http://127.0.0.1:${drifted}/v1/metrics`);
      expect(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT).toBe(`http://127.0.0.1:${drifted}/v1/traces`);
      expect(env).toEqual(MIRROR_ENV(drifted, repo));
      expect(readJson<{ env: Record<string, string> }>(userSettingsFile).env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT).toBe(`http://127.0.0.1:${drifted}/v1/logs`);
      expect(res.stdout).toContain(`Note: rewrote stale Artisyn OTEL endpoints in ~/.claude/settings.json (OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: ${port} → ${drifted}`);
      expect(res.stdout).toContain(
        'Note: rewrote stale Artisyn OTEL endpoints in .claude/settings.local.json (' +
        `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: ${port} → ${drifted}, OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: ${port} → ${drifted}, ` +
        `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: ${port} → ${drifted}).`,
      );
      expect(otelKeysIn(readJson(settingsFile).env)).toEqual([]);
    });

    await test.step('6c, AC-15. a legacy layout (the nine OTEL keys on a stale port in settings.json, no settings.local.json — an install from before the trace question): install moves them to settings.local.json on the current port, adds the trace keys and says so', async () => {
      fs.writeFileSync(portFile, JSON.stringify({ ...readJson(portFile), port }, null, 2));
      fs.rmSync(localSettingsFile, { force: true });
      const stale = port === 30001 ? 30002 : 30001;
      fs.writeFileSync(settingsFile, `${JSON.stringify({ ...readJson(settingsFile), env: OTEL_ENV_NINE(stale) }, null, 2)}\n`);
      const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      expect(otelKeysIn(readJson(settingsFile).env), 'every legacy OTEL key left settings.json').toEqual([]);
      expect(readJson(localSettingsFile).env).toEqual(MIRROR_ENV(port, repo));
      expect(res.stdout).toContain('Note: moved the Artisyn OTEL env keys from .claude/settings.json to .claude/settings.local.json.');
      expect(readJson(path.join(configDir, 'log-hub.local.json')).otelReceiverPort, 'the original port is back for 8b').toBe(port);
    });

    await test.step('8a. the post-install receiver smoke test passed on the allocated port', async () => {
      expect(install.stdout).toContain(`✓ OTEL receiver verified on 127.0.0.1:${port}`);
    });

    await test.step('9. the summary: destination URL, «fully configured»; --server-url alone → the API-key hint, serverUrl and the port in log-hub.local.json; no extra input asked', async () => {
      expect(install.stdout).toContain(`Telemetry destination: ${hub!.url}`);
      expect(install.stdout).toContain('Hooks are fully configured and ready to use.');
      expect(install.stdout).not.toContain('[Y/n]');
      const other = makeFakeGitRepo(dirs);
      fs.mkdirSync(path.join(other, '.claude'));
      const urlOnly = await runInstaller(cli, other, ['install', '--server-url', hub!.url], { home, fakeClaudeDir: fakeClaude.dir });
      expect(urlOnly.code).toBe(0);
      expect(urlOnly.stdout).toContain('Next step: add your API key to .artisyn/config/log-hub.local.json');
      const otherConfig = path.join(other, '.artisyn', 'config');
      expect(readJson(path.join(otherConfig, 'log-hub.local.json'))).toEqual({
        serverUrl: hub!.url,
        otelReceiverPort: port,
      });
      expect(readJson(path.join(otherConfig, 'log-hub.json')).serverUrl).toBe('');
      const otherName = installedMarketplaceName(other);
      expect(otherName, 'a repo without origin still gets a per-repo name').toMatch(MARKETPLACE_NAME_RE);
      expect(otherName, 'two repos never share a marketplace name').not.toBe(EXPECTED_MARKETPLACE);
    });

    await test.step('10. activation: the Stop command of the installed hooks.json sends with the key from log-hub.local.json to the URL from log-hub.local.json', async () => {
      const base = readJson(path.join(configDir, 'log-hub.json'));
      fs.writeFileSync(path.join(configDir, 'log-hub.json'), JSON.stringify({ ...base, otelEnabled: false, sendLogsOnPromptEnabled: false }, null, 2));
      const telemetry = path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry');
      fs.mkdirSync(telemetry, { recursive: true });
      fs.writeFileSync(path.join(telemetry, 's1.jsonl'), `${JSON.stringify({ event: 'prompt_start', session_id: 's1', prompt: 'hi' })}\n`);
      const stop = pluginHookCommands(plugin, 'Stop').find((c) => c.args[0]?.endsWith('send-logs-hook.js'));
      expect(stop, 'Stop runs send-logs-hook.js').toBeTruthy();
      expect(stop!.command).toBe('node');
      const res = await runNodeScript(stop!.args[0], repo, JSON.stringify({ session_id: 's1', cwd: repo, hook_event_name: 'Stop' }), {
        home,
        env: { CLAUDE_PLUGIN_ROOT: plugin },
      });
      expect(res.code, res.stderr).toBe(0);
      const uploads = hub!.requests.filter((r) => r.path === '/api/v2/logs');
      expect(uploads.map((r) => `${r.type}/${r.sessionId}`)).toContain('artisyn/s1');
      for (const r of uploads) expect(r.headers['x-api-key']).toBe(API_KEY);

      // Hook 3.0.0 (DD-7): a Stop that finds no live uploader also spawns the shared receiver for the
      // upload queue, OTEL on or off. Stop it, so the later steps find the shared port free again.
      if (readHookLog(repo, 'send-logs-hook.js').some((l) => l.includes('receiver: spawned for upload queue'))) {
        const heartbeat = path.join(home, '.artisyn', 'upload', 'heartbeat.json');
        await expect.poll(() => fs.existsSync(heartbeat), { timeout: 15_000 }).toBe(true);
        await stopSharedReceiver(home);
      }
    });

    await test.step('10c. FR-19 (hook 3.5.0): a session that cd-ed into a nested repository with its own .artisyn/config still uploads with the installed root’s config — the nested serverUrl and key are never used; since hook 4.3.0 (session anchor) a nested checkout counts as moved: the session is anchored at the outer launch repo, its prompt_start names the outer repo, hook.log has one move line and the nested repo gets no work dir', async () => {
      const nested = path.join(repo, 'vendor', 'nested');
      fs.mkdirSync(path.join(nested, '.artisyn', 'config'), { recursive: true });
      expect(spawnSync('git', ['init', '-q'], { cwd: nested }).status).toBe(0);
      fs.writeFileSync(path.join(nested, '.artisyn', 'config', 'log-hub.json'), JSON.stringify({ otelEnabled: false, telemetryDir: '.' }, null, 2));
      fs.writeFileSync(
        path.join(nested, '.artisyn', 'config', 'log-hub.local.json'),
        JSON.stringify({ serverUrl: 'http://127.0.0.1:9', apiKey: 'NESTED-REPO-KEY' }, null, 2),
      );
      const telemetry = path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry');
      fs.writeFileSync(path.join(telemetry, 's2.jsonl'), `${JSON.stringify({ event: 'prompt_start', session_id: 's2', prompt: 'nested' })}\n`);
      const stop = pluginHookCommands(plugin, 'Stop').find((c) => c.args[0]?.endsWith('send-logs-hook.js'))!;
      const before = hub!.requests.length;
      const res = await runNodeScript(stop.args[0], nested, JSON.stringify({ session_id: 's2', cwd: nested, hook_event_name: 'Stop' }), {
        home,
        env: { CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PROJECT_DIR: repo },
      });
      expect(res.code, res.stderr).toBe(0);
      const uploads = hub!.requests.slice(before).filter((r) => r.path === '/api/v2/logs');
      expect(uploads.map((r) => `${r.type}/${r.sessionId}`)).toContain('artisyn/s2');
      for (const r of uploads) expect(r.headers['x-api-key']).toBe(API_KEY);
      expect(fs.existsSync(path.join(nested, 'hook.log')), 'nothing written by the nested config’s telemetryDir').toBe(false);
      if (readHookLog(repo, 'send-logs-hook.js').some((l) => l.includes('receiver: spawned for upload queue'))) {
        const heartbeat = path.join(home, '.artisyn', 'upload', 'heartbeat.json');
        if (fs.existsSync(heartbeat)) await stopSharedReceiver(home);
      }

      // Hook 4.3.0: the prompt of the moved session writes the outer launch repo's git block into
      // the outer repo's telemetry (what the next Stop uploads), never the nested repo's.
      const prompt = pluginHookCommands(plugin, 'UserPromptSubmit').find((c) => c.args[0]?.endsWith('telemetry-hook.js'))!;
      const promptRun = await runNodeScript(prompt.args[0], nested, JSON.stringify({ session_id: 's2', cwd: nested, hook_event_name: 'UserPromptSubmit', prompt: 'nested' }), {
        home,
        env: { CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PROJECT_DIR: repo },
      });
      expect(promptRun.code, promptRun.stderr).toBe(0);
      // Its shared-mode re-arm may have started the shared receiver: stop it, so the later steps
      // find the shared port free again.
      const promptHeartbeat = path.join(home, '.artisyn', 'upload', 'heartbeat.json');
      if (readHookLog(repo, 'telemetry-hook.js').some((l) => l.includes('[s2]') && l.includes('re-armed') && l.includes('status=ok'))) {
        await expect.poll(() => fs.existsSync(promptHeartbeat), { timeout: 15_000 }).toBe(true);
      }
      if (fs.existsSync(promptHeartbeat)) await stopSharedReceiver(home);
      const promptStart = fs
        .readFileSync(path.join(telemetry, 's2.jsonl'), 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l): unknown => JSON.parse(l))
        .find((e) => typeof e === 'object' && e !== null && 'event' in e && e.event === 'prompt_start' && 'git' in e && e.git !== null);
      const git = typeof promptStart === 'object' && promptStart !== null && 'git' in promptStart ? promptStart.git : null;
      if (typeof git !== 'object' || git === null || !('root' in git) || !('repo' in git)) throw new Error(`s2: no prompt_start git block: ${JSON.stringify(promptStart)}`);
      expect(git.repo, 'the outer repo’s remote').toBe(REMOTE);
      expect(normalizePath(String(git.root)), 'the outer repo’s root').toBe(normalizePath(repo));
      const moved = readHookLog(repo).filter((l) => l.includes('[s2]') && l.includes('session moved out of launch repo'));
      expect(moved, readHookLog(repo).join('\n')).toHaveLength(1);
      expect(moved[0]).toContain(`CLAUDE_PROJECT_DIR=${repo}`);
      expect(normalizePath(/cwdGitRoot=(.+?) CLAUDE_PROJECT_DIR=/.exec(moved[0])?.[1] ?? ''), 'the nested checkout is named as the cwd git root').toBe(normalizePath(nested));
      expect(fs.readdirSync(path.join(nested, '.artisyn')), 'the nested repo keeps only its config, no work dir').toEqual(['config']);
    });

    await test.step('10b, AC-7. a session with traces: the installed receiver writes the spans of a /v1/traces request to chunk files, and the installed hook’s --otel-sweep uploads them as claude-otel', async () => {
      const otelDir = path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry', 'otel');
      fs.mkdirSync(otelDir, { recursive: true });
      const { receiver, port: rport } = await startReceiver(path.join(plugin, 'scripts'), { dir: otelDir, owner: { gitRoot: repo, repo: REMOTE } });
      try {
        const span = {
          traceId: 'inst01trace', spanId: 'inst01span', parentSpanId: '', name: 'claude_code.interaction', kind: 1,
          startTimeUnixNano: `${BigInt(Date.now() - 60_000) * 1_000_000n}`, endTimeUnixNano: `${BigInt(Date.now()) * 1_000_000n}`,
          attributes: [{ key: 'session.id', value: { stringValue: 'tr-inst01' } }],
        };
        const res = await rawRequest(rport, '/v1/traces', { resourceSpans: [{ resource: { attributes: [] }, scopeSpans: [{ scope: { name: 'com.anthropic.claude_code.tracing' }, spans: [span] }] }] });
        expect(res.status, res.body).toBe(200);
      } finally {
        await stopReceiver(receiver);
      }
      expect(fs.readdirSync(path.join(otelDir, 'tr-inst01')).filter((n) => n.endsWith('.jsonl'))).toHaveLength(1);
      const before = hub!.requests.length;
      const sweep = await runNodeScript(path.join(plugin, 'scripts', 'send-logs-hook.js'), repo, null, {
        home,
        env: { CLAUDE_PLUGIN_ROOT: plugin },
        argv: ['--otel-sweep', '--cwd', repo],
      });
      expect(sweep.code, sweep.stderr).toBe(0);
      const upload = hub!.requests.slice(before).find((r) => r.path === '/api/v2/logs' && r.type === 'claude-otel' && r.sessionId === 'tr-inst01');
      expect(upload, 'the trace chunk is uploaded').toBeTruthy();
      expect(upload!.headers['x-api-key']).toBe(API_KEY);
      expect(upload!.body.toString('utf8')).toContain('"signal":"spans"');
    });

    await test.step('FR-11. install --otel-traces=no: none of the three trace keys, otelTraces false in log-hub.json, the summary says traces are off', async () => {
      const no = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/no-traces.git' });
      fs.mkdirSync(path.join(no, '.claude'));
      const res = await runInstaller(cli, no, ['install', '--server-url', hub!.url, '--api-key', API_KEY, '--otel-traces=no'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      expect(res.stdout).toContain('OTEL trace export: off');
      expect(readJson(path.join(no, '.claude', 'settings.local.json')).env).toEqual(MIRROR_ENV(port, no, OTEL_ENV_NINE(port)));
      expect(readJson(path.join(no, '.artisyn', 'config', 'log-hub.json')).otelTraces).toBe(false);
      const bad = await runInstaller(cli, no, ['install', '--otel-traces=maybe'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(bad.code).toBe(1);
      expect(bad.stderr).toContain('--otel-traces must be "yes" or "no"');
    });

    await test.step('12. a legacy install under the shared «artisyn» name: reinstall moves it and the marketplace’s other plugin to the per-repo name, the disabled state carried over and re-enabled; a stale «artisyn» also registered at the user level (the real `claude plugin marketplace add` dedups by path and would otherwise keep that old name forever) is removed and both plugins reinstalled fresh under the new name, with no manual-steps warning', async () => {
      const legacy = makeFakeGitRepo(dirs, { remote: 'https://git.arrakis.test/scn/inst01/legacy.git' });
      const legacySource = { source: { source: 'directory', path: './.artisyn/marketplace' } };
      writeClaudeSettings(legacy, {
        enabledPlugins: { 'log-hub-hooks@artisyn': false, 'other-tool@artisyn': true, 'mine@elsewhere': true },
        extraKnownMarketplaces: { artisyn: legacySource, elsewhere: { source: { source: 'github', repo: 'me/mine' } } },
      });
      fs.mkdirSync(path.dirname(marketplaceJsonPath(legacy)), { recursive: true });
      fs.writeFileSync(marketplaceJsonPath(legacy), JSON.stringify({
        ...build.buildMarketplaceJson(),
        plugins: [{ name: 'other-tool', source: './plugins/other-tool' }],
      }, null, 2));
      // The user-level registration the real CLI would already hold for this exact path, under the
      // legacy name — `checkUserLevelMarketplaceCollision`'s own source, not the project settings
      // file above. Nothing else in this suite writes to it, so seeding it here only affects this step.
      const legacyMarketplacePath = path.join(legacy, '.artisyn', 'marketplace');
      writeClaudeSettings(home, {
        extraKnownMarketplaces: { artisyn: { source: { source: 'directory', path: legacyMarketplacePath } } },
      });
      const callsBefore = fakeClaudeCalls(fakeClaude.callsLog).length;

      const res = await runInstaller(cli, legacy, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      const name = installedMarketplaceName(legacy);
      expect(name).toMatch(MARKETPLACE_NAME_RE);
      expect(res.stdout).toContain(`Note: moved this repo's marketplace from the shared "artisyn" name to "${name}"`);
      expect(res.stdout).toContain(`Note: log-hub-hooks@${name} was disabled in .claude/settings.json — re-enabling it.`);
      expect(readJson<{ plugins: { name: string }[] }>(marketplaceJsonPath(legacy)).plugins.map((p) => p.name).sort())
        .toEqual(['log-hub-hooks', 'other-tool']);
      const settings = readJson<{ enabledPlugins: Record<string, boolean>; extraKnownMarketplaces: Record<string, unknown> }>(
        path.join(legacy, '.claude', 'settings.json'),
      );
      expect(settings.enabledPlugins).toEqual({ [`log-hub-hooks@${name}`]: true, [`other-tool@${name}`]: true, 'mine@elsewhere': true });
      expect(Object.keys(settings.extraKnownMarketplaces).sort()).toEqual(['elsewhere', name].sort());
      expect(res.output).not.toContain('marketplace is already registered');
      expect(res.output, 'the stale user-level name is cleared without any manual step').not.toContain('could not automatically register/activate');

      const newCalls = fakeClaudeCalls(fakeClaude.callsLog).slice(callsBefore);
      expect(newCalls).toEqual([
        ['plugin', 'marketplace', 'remove', 'artisyn'],
        ['plugin', 'marketplace', 'add', legacyMarketplacePath],
        ['plugin', 'install', `log-hub-hooks@${name}`, '--scope', 'project'],
        ['plugin', 'install', `other-tool@${name}`, '--scope', 'project'],
      ]);
    });

    await test.step('8b. a broken otel-receiver.js in the archive: a warning with the command to reproduce, exit 0, the port is not re-allocated', async () => {
      const archive = patchedPluginArchive(cli, dirs, {
        '.artisyn/marketplace/plugins/log-hub-hooks/scripts/otel-receiver.js': "'use strict';\nprocess.exit(3);\n",
      });
      // Hook 4.0.0: the bootstrap never rewrites a complete `bin/` of the same version, so the
      // broken receiver reaches `bin/` only when `bin/` is incomplete — drop its version.json first
      // (FR-10.4), and stop the receiver an earlier step left running so the check spawns `bin/`.
      await stopSharedReceiver(home);
      const binVersion = stateFile(home, path.join('bin', 'version.json'));
      fs.rmSync(binVersion, { force: true });
      const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir, env: { ARTISYN_HOOKS_ARCHIVE_PATH: archive } });
      expect(res.code, res.output).toBe(0);
      expect(res.output).toContain(`the OTEL receiver could not be verified on 127.0.0.1:${port}`);
      expect(res.output).toMatch(/node ".*otel-receiver\.js" --shared .*--port "?\d+/);
      expect(sharedPortOf(home)).toBe(port);
      expect(readJson(path.join(configDir, 'log-hub.local.json')).otelReceiverPort).toBe(port);
      // Make `bin/` incomplete again, so the next install puts the good receiver back.
      fs.rmSync(binVersion, { force: true });
    });

    await test.step('8c. a project whose package.json says "type": "module": every hook script starts (the plugin pins CommonJS), the summary says ready, and the installed Stop hook uploads', async () => {
      const esm = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/esm.git' });
      fs.writeFileSync(path.join(esm, 'package.json'), `${JSON.stringify({ name: 'esm-app', type: 'module' }, null, 2)}\n`);
      fs.mkdirSync(path.join(esm, '.claude'));
      const res = await runInstaller(cli, esm, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      expect(res.stdout).toMatch(/✓ Hook scripts load with node v\d+\.\d+\.\d+ \((\d+)\/\1\)/);
      expect(res.stdout).toContain('Hooks are fully configured and ready to use.');
      const esmPlugin = pluginRoot(esm);
      expect(readJson(path.join(esmPlugin, 'scripts', 'package.json'))).toEqual({ type: 'commonjs' });

      const esmConfig = path.join(esm, '.artisyn', 'config', 'log-hub.json');
      fs.writeFileSync(esmConfig, JSON.stringify({ ...readJson(esmConfig), otelEnabled: false, sendLogsOnPromptEnabled: false }, null, 2));
      const telemetry = path.join(esm, '.artisyn', 'ai_work_dir', 'telemetry');
      fs.mkdirSync(telemetry, { recursive: true });
      fs.writeFileSync(path.join(telemetry, 'esm1.jsonl'), `${JSON.stringify({ event: 'prompt_start', session_id: 'esm1', prompt: 'hi' })}\n`);
      const stop = pluginHookCommands(esmPlugin, 'Stop').find((c) => c.args[0]?.endsWith('send-logs-hook.js'));
      const run = await runNodeScript(stop!.args[0], esm, JSON.stringify({ session_id: 'esm1', cwd: esm, hook_event_name: 'Stop' }), {
        home,
        env: { CLAUDE_PLUGIN_ROOT: esmPlugin },
      });
      expect(run.code, run.stderr).toBe(0);
      expect(run.stderr).not.toContain('require is not defined');
      expect(hub!.requests.filter((r) => r.path === '/api/v2/logs').map((r) => `${r.type}/${r.sessionId}`)).toContain('artisyn/esm1');
    });

    await test.step('8d. hook scripts that cannot start (an archive whose scripts/package.json says "type": "module"): exit 0, every failing script named with its error and the reproduce command, «not working yet» instead of «ready to use»', async () => {
      const archive = patchedPluginArchive(cli, dirs, {
        '.artisyn/marketplace/plugins/log-hub-hooks/scripts/package.json': '{ "type": "module" }\n',
      });
      const res = await runInstaller(cli, repo, ['install', '--server-url', hub!.url, '--api-key', API_KEY], {
        home,
        fakeClaudeDir: fakeClaude.dir,
        env: { ARTISYN_HOOKS_ARCHIVE_PATH: archive },
      });
      expect(res.code, res.output).toBe(0);
      expect(res.output).toMatch(/hook script\(s\) do not start with node v\d+/);
      expect(res.output).toMatch(/scripts\/send-logs-hook\.js: exit 1 — .*require is not defined in ES module scope/);
      expect(res.output).toMatch(/node ".*-hook\.js" --self-check/);
      expect(res.output).toMatch(/⚠ Hooks (installed|updated) \(hooks v[\d.]+\), but they are not working in this project yet:/);
      expect(res.stdout).not.toContain('Hooks are fully configured and ready to use.');
      expect(res.stdout).toContain('Hooks are configured, but not working yet');
      expect(res.stdout).not.toMatch(/✓ Hooks (installed|updated) successfully/);
    });

    const perProject = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/per-project.git' });
    await test.step('13, AC-A9. upgrade of a per-project-receiver install (otel-port.json, its own port in log-hub.local.json and in the local mirror, its receiver running): otel-port.json is deleted, otelReceiverPort and every endpoint move to the shared port, and the old receiver is left running to its idle-exit; hook 5.0.0: no 4.x source module stays next to the bundles', async () => {
      fs.mkdirSync(path.join(perProject, '.claude'));
      const inst = await runInstaller(cli, perProject, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home, fakeClaudeDir: fakeClaude.dir });
      expect(inst.code, inst.output).toBe(0);
      const otelDir = path.join(perProject, '.artisyn', 'ai_work_dir', 'telemetry', 'otel');
      fs.mkdirSync(otelDir, { recursive: true });
      const { receiver, port: legacyPort } = await startReceiver(path.join(pluginRoot(perProject), 'scripts'), {
        dir: otelDir,
        owner: { gitRoot: perProject, repo: 'git@git.arrakis.test:scn/inst01/per-project.git' },
        idleTimeoutMs: 120_000,
      });
      try {
        // What an installer before hook 2.30.0 left behind.
        const ppConfig = path.join(perProject, '.artisyn', 'config');
        const legacyPortFile = path.join(ppConfig, 'otel-port.json');
        fs.writeFileSync(legacyPortFile, JSON.stringify({ port: legacyPort }, null, 2));
        const ppLocal = path.join(ppConfig, 'log-hub.local.json');
        fs.writeFileSync(ppLocal, JSON.stringify({ ...readJson(ppLocal), otelReceiverPort: legacyPort }, null, 2));
        const mirror = path.join(perProject, '.claude', 'settings.local.json');
        fs.writeFileSync(mirror, `${JSON.stringify({ env: OTEL_ENV(legacyPort) }, null, 2)}\n`);
        // Hook 5.0.0 (2026-12-11 okf-external-kb-bundles): a 4.x install shipped ~54 source modules
        // under scripts/; the bundled hook does not. Modules of such an install (one in a
        // sub-folder) must not survive an upgrade next to the bundles.
        const ppScripts = path.join(pluginRoot(perProject), 'scripts');
        const stale4x = ['okf-state.js', 'hook-guards.js', path.join('legacy-4x', 'old-module.js')];
        for (const rel of stale4x) {
          fs.mkdirSync(path.dirname(path.join(ppScripts, rel)), { recursive: true });
          fs.writeFileSync(path.join(ppScripts, rel), "'use strict'; // a hook 4.3.0 source module\n");
        }

        const up = await runInstaller(cli, perProject, ['upgrade'], { home, fakeClaudeDir: fakeClaude.dir });
        expect(up.code, up.output).toBe(0);
        for (const rel of stale4x) expect(fs.existsSync(path.join(ppScripts, rel)), `stale 4.x module ${rel}`).toBe(false);
        expect(fs.existsSync(path.join(ppScripts, 'legacy-4x')), 'its emptied folder too').toBe(false);
        expect(up.stdout).toContain(`Removed ${stale4x.length} file(s) the new hook no longer ships`);
        for (const f of ['send-logs-hook.js', 'version.json', path.join('wasm', 'tree-sitter-bash.wasm')]) {
          expect(fs.existsSync(path.join(ppScripts, f)), `the 5.x plugin keeps ${f}`).toBe(true);
        }
        expect(fs.existsSync(legacyPortFile), 'no stale per-project port store').toBe(false);
        expect(readJson(ppLocal).otelReceiverPort).toBe(port);
        expect(readJson(mirror).env).toEqual(MIRROR_ENV(port, perProject));
        expect(up.stdout).toContain(`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: ${legacyPort} → ${port}`);
        expect(receiver.exitCode(), 'the per-project receiver is not stopped by the upgrade').toBeUndefined();
        await waitForPort(legacyPort, { timeoutMs: 1000 });
      } finally {
        await stopReceiver(receiver);
      }
    });

    // Hook 5.2.0 (2026-12-12 hook-minify-core-bundle): thin minified entries plus one core.js.
    const ppScripts = path.join(pluginRoot(perProject), 'scripts');
    const archiveScripts = (): Map<string, Buffer> => {
      const prefix = '.artisyn/marketplace/plugins/log-hub-hooks/scripts/';
      const out = new Map<string, Buffer>();
      for (const [name, data] of untar(zlib.gunzipSync(fs.readFileSync(path.join(path.dirname(cli.entry), 'hooks.tar.gz'))))) {
        if (name.startsWith(prefix) && !name.endsWith('/')) out.set(name.slice(prefix.length), data);
      }
      return out;
    };
    await test.step('13b (hook 5.2.0). upgrade of a 5.1.0-shaped plugin (standalone bundles, no core.js, no README, a leftover .map and source module): scripts/ holds exactly the archive’s files — core.js in, no .map, nothing stale; every entry passes --self-check; README.md is there with the hook version filled in', async () => {
      const shipped = archiveScripts();
      expect(shipped.has('core.js'), 'the archive ships core.js').toBe(true);
      expect([...shipped.keys()].filter((f) => f.endsWith('.map')), 'the archive ships no source map').toEqual([]);
      // What a 5.1.0 install looks like next to the 5.2.0 archive, plus leftovers to be removed.
      fs.rmSync(path.join(ppScripts, 'core.js'));
      for (const doc of ['README.md', 'INSTALL_HOOK.md', 'HOW_HOOK_WORKS.md']) fs.rmSync(path.join(pluginRoot(perProject), doc), { force: true });
      fs.writeFileSync(path.join(ppScripts, 'version.json'), JSON.stringify({ version: '5.1.0' }, null, 2));
      fs.writeFileSync(path.join(ppScripts, 'send-logs-hook.js.map'), '{"version":3,"sources":[],"mappings":""}');
      fs.writeFileSync(path.join(ppScripts, 'okf-state.js'), "'use strict'; // a stray source module\n");

      const up = await runInstaller(cli, perProject, ['upgrade'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(up.code, up.output).toBe(0);
      expect(treeHashes(ppScripts), 'scripts/ is the archive’s scripts/, file for file and byte for byte').toEqual(
        new Map([...shipped].map(([name, data]) => [name, crypto.createHash('sha256').update(data).digest('hex')])),
      );
      const hookVersion = readJson<{ version: string }>(path.join(ppScripts, 'version.json')).version;
      const entries = [...shipped.keys()].filter((f) => !f.includes('/') && f.endsWith('.js') && f !== 'core.js');
      expect(entries.length, 'the 11 thin entries').toBe(11);
      for (const entry of entries) {
        const res = await runNodeScript(path.join(ppScripts, entry), perProject, null, { home, argv: ['--self-check'] });
        expect(res.code, `${entry} --self-check: ${res.stderr}`).toBe(0);
        const check: { selfCheck?: string; script?: string; hookVersion?: string } = JSON.parse(res.stdout.trim());
        expect(check, entry).toMatchObject({ selfCheck: 'ok', script: entry });
        // otel-ensure-receiver.js has never reported its version in --self-check; the others must match.
        if (check.hookVersion !== undefined) expect(check.hookVersion, entry).toBe(hookVersion);
      }
      const readme = fs.readFileSync(path.join(pluginRoot(perProject), 'README.md'), 'utf8');
      expect(readme).toContain(`This is hook \`${hookVersion}\``);
      expect(readme, 'no unfilled placeholder').not.toMatch(/\{\{[A-Z_]+\}\}/);
      for (const doc of ['INSTALL_HOOK.md', 'HOW_HOOK_WORKS.md']) expect(fs.existsSync(path.join(pluginRoot(perProject), doc)), `${doc} next to the README`).toBe(true);
    });

    await test.step('13c (hook 5.2.0). fail-open: with scripts/core.js missing, then replaced by one reporting another version, tool-wrap-tee.js passes its input through byte for byte and exits 0, lifecycle-hook.js fed a PostToolUse payload exits 0 with no output; only the mismatch writes a hook.log line, one per run', async () => {
      const failRepo = makeFakeGitRepo(dirs);
      const scripts = path.join(dirs.make('fail-open'), 'scripts');
      fs.cpSync(ppScripts, scripts, { recursive: true });
      const realCore = fs.readFileSync(path.join(scripts, 'core.js'), 'utf8');
      const hookVersion = readJson<{ version: string }>(path.join(scripts, 'version.json')).version;
      // > 64 KiB (several read chunks), CRLF, NUL bytes and non-ASCII: a pipe must not touch any of it.
      const payload = Buffer.concat([Buffer.from('line one\r\nzwei — drei\n\u0000ÿ', 'utf8'), crypto.randomBytes(200_000), Buffer.from('\nend')]);
      const mismatchLines = () => readHookLog(failRepo).filter((l) => l.includes('core.js reports hook v0.0.1'));
      const runBoth = async (label: string) => {
        const tee = spawnSync(process.execPath, [path.join(scripts, 'tool-wrap-tee.js'), '--name', 'Bash'], {
          cwd: failRepo, input: payload, env: { ...process.env, HOME: home, USERPROFILE: home }, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
        });
        expect(tee.status, `${label}: tee exit ${tee.stderr.toString()}`).toBe(0);
        expect(tee.stdout.equals(payload), `${label}: tee output is its input byte for byte`).toBe(true);
        const hook = await runNodeScript(path.join(scripts, 'lifecycle-hook.js'), failRepo, JSON.stringify({
          hook_event_name: 'PostToolUse', session_id: `fail-open-${label}`, cwd: failRepo, tool_name: 'Bash',
          tool_input: { command: 'echo hi' }, tool_response: { stdout: 'hi', stderr: '', interrupted: false },
        }), { home });
        expect(hook.code, `${label}: ${hook.stderr}`).toBe(0);
        expect(hook.stdout + hook.stderr, `${label}: no output`).toBe('');
      };

      fs.rmSync(path.join(scripts, 'core.js'));
      await runBoth('missing');
      expect(mismatchLines(), 'a missing core.js logs nothing (the logger lives in it)').toHaveLength(0);

      const versioned = `exports.v=${JSON.stringify(hookVersion)}`;
      expect(realCore.split(versioned).length, 'core.js carries its version once').toBe(2);
      fs.writeFileSync(path.join(scripts, 'core.js'), realCore.replace(versioned, 'exports.v="0.0.1"'));
      await runBoth('mismatch');
      expect(mismatchLines(), 'one hook.log line per mismatched run').toHaveLength(2);
    });

    await test.step('14, AC-A9. install --otel-port <free port Q>: port.json, ~/.claude/settings.json and the local mirror and otelReceiverPort of this and every other installed repo move to Q; the summary says to restart Claude Code; the receiver verifies on Q', async () => {
      const q = await freeLoopbackPort();
      const res = await runInstaller(cli, perProject, ['install', '--otel-port', String(q)], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      expect(sharedPortOf(home)).toBe(q);
      const userEnv = readJson<{ env: Record<string, string> }>(userSettingsFile).env;
      expect(userEnv.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT).toBe(`http://127.0.0.1:${q}/v1/logs`);
      expect(userEnv.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT).toBe(`http://127.0.0.1:${q}/v1/metrics`);
      expect(userEnv.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT).toBe(`http://127.0.0.1:${q}/v1/traces`);
      for (const r of [perProject, repo]) {
        const mirrorEnv = readJson<{ env: Record<string, string> }>(path.join(r, '.claude', 'settings.local.json')).env;
        expect(mirrorEnv.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, r).toBe(`http://127.0.0.1:${q}/v1/logs`);
        expect(mirrorEnv.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT, r).toBe(`http://127.0.0.1:${q}/v1/metrics`);
        expect(readJson(path.join(r, '.artisyn', 'config', 'log-hub.local.json')).otelReceiverPort, r).toBe(q);
      }
      expect(res.stdout).toContain(`to the shared OTEL receiver port ${q}.`);
      expect(res.stdout).toContain(`OTEL port pinned to ${q}`);
      expect(res.stdout).toContain('restart Claude Code');
      expect(res.stdout).toContain(`✓ OTEL receiver verified on 127.0.0.1:${q}`);
    });

    const managedHome = makeFakeHome(dirs);
    const managedRepo = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/managed.git' });
    await test.step('15, AC-C1. managed OTEL (a managed logs endpoint in ARTISYN_MANAGED_SETTINGS_DIR): the managed message, ~/.claude/settings.json untouched with no backup, the local mirror and the repos.json entry still written', async () => {
      const managedUserFile = writeClaudeSettings(managedHome, USER_SCOPE_SETTINGS);
      const before = fs.readFileSync(managedUserFile, 'utf8');
      const managedDir = dirs.make('managed-settings');
      fs.writeFileSync(path.join(managedDir, 'managed-settings.json'), JSON.stringify({
        env: { OTEL_LOGS_EXPORTER: 'otlp', OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://otel.corp.test/v1/logs' },
      }, null, 2));
      fs.mkdirSync(path.join(managedRepo, '.claude'));
      const res = await runInstaller(cli, managedRepo, ['install', '--server-url', hub!.url, '--api-key', API_KEY], {
        home: managedHome,
        fakeClaudeDir: fakeClaude.dir,
        env: { ARTISYN_MANAGED_SETTINGS_DIR: managedDir },
      });
      expect(res.code, res.output).toBe(0);
      // Hook 4.0.0: the note comes from the bootstrap (installer mode) and names the untouched file.
      expect(res.stdout).toContain('OTEL is managed by your organization — OTEL tabs are unavailable, everything else works (nothing was written to ~/.claude/settings.json).');
      expect(res.stdout).toContain('managed OTEL settings found in: managed-settings.json');
      expect(fs.readFileSync(managedUserFile, 'utf8'), 'no user OTEL key is written').toBe(before);
      expect(fs.existsSync(`${managedUserFile}.artisyn-bak`)).toBe(false);
      const managedPort = sharedPortOf(managedHome);
      expect(readJson(path.join(managedRepo, '.claude', 'settings.local.json')).env).toEqual(MIRROR_ENV(managedPort, managedRepo));
      const repos = readJson<{ repos: Array<{ repoKey: string }> }>(stateFile(managedHome, 'repos.json')).repos;
      expect(repos.map((r) => r.repoKey)).toEqual([repoKeyOf(managedRepo)]);
    });

    await test.step('16, AC-E1. SessionStart in that checkout on Claude Code 2.1.290 once the managed settings are gone (the keys only in the project mirror): hook.log has the version line claude-version=2.1.290 source=transcript and exactly one otel project-only warning naming the keys; the user is told too', async () => {
      const transcript = writeTranscript(dirs.make('transcript'), '2.1.290');
      const sessionId = 'inst01-project-only';
      let runs: Awaited<ReturnType<typeof runPluginEvent>> = [];
      try {
        runs = await runPluginEvent(
          pluginRoot(managedRepo),
          { hook_event_name: 'SessionStart', session_id: sessionId, cwd: managedRepo, transcript_path: transcript, source: 'startup' },
          { home: managedHome, env: { ARTISYN_MANAGED_SETTINGS_DIR: dirs.make('no-managed-settings') } },
        );
      } finally {
        await shutdownSharedReceiver(managedHome);
      }
      for (const r of runs) expect(r.code, r.stderr).toBe(0);
      const log = readHookLog(managedRepo).filter((l) => l.includes(sessionId));
      expect(log.filter((l) => l.includes('claude-version=2.1.290 source=transcript'))).toHaveLength(1);
      const warns = log.filter((l) => l.includes('otel project-only:'));
      expect(warns, log.join('\n')).toHaveLength(1);
      expect(warns[0]).toContain('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT');
      expect(warns[0]).toContain('~/.claude/settings.json');
      expect(runs.map((r) => r.stdout).join('\n')).toContain('Claude Code 2.1.282+ ignores for telemetry');
    });

    await test.step('17, AC-B3. a wrong-typed ~/.claude/settings.json (a number in env, an object for a hooks event): install exits 1 naming both keys, the file is unchanged byte for byte, no backup, nothing installed', async () => {
      const badHome = makeFakeHome(dirs);
      const badFile = writeClaudeSettings(badHome, { env: { MY_NUMBER: 42 }, hooks: { Stop: {} } });
      const before = fs.readFileSync(badFile, 'utf8');
      const target = makeFakeGitRepo(dirs);
      fs.mkdirSync(path.join(target, '.claude'));
      const res = await runInstaller(cli, target, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home: badHome, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(1);
      expect(res.stderr).toContain('has values of the wrong type, so Claude Code skips the whole file');
      expect(res.stderr).toContain('"env.MY_NUMBER" must be a string (got number)');
      expect(res.stderr).toContain('"hooks.Stop" must be an array');
      expect(fs.readFileSync(badFile, 'utf8')).toBe(before);
      expect(fs.existsSync(`${badFile}.artisyn-bak`)).toBe(false);
      expect(fs.existsSync(pluginRoot(target)), 'nothing is installed').toBe(false);
      expect(fs.existsSync(stateFile(badHome, 'port.json'))).toBe(false);
    });

    await test.step('18, AC-10b / FR-16 (hook 3.0.0). ARTISYN_NODE_VERSION_OVERRIDE=22.23.4 → the installer warns the Node.js line misses the security fixes and still installs; a second repo\'s install leaves ~/.claude/settings.json byte for byte as the first install left it (no user-level hook, no new key); install then uninstall in a third repo leaves the second repo\'s install unchanged', async () => {
      const qHome = makeFakeHome(dirs);
      writeClaudeSettings(qHome, USER_SCOPE_SETTINGS);
      const qUserFile = path.join(qHome, '.claude', 'settings.json');
      const repoFor = (name: string) => {
        const r = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:scn/inst01/${name}.git` });
        writeClaudeSettings(r, USER_SETTINGS);
        return r;
      };
      const installIn = (r: string, env: Record<string, string> = {}) =>
        runInstaller(cli, r, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home: qHome, fakeClaudeDir: fakeClaude.dir, env });
      try {
        // The first repo of this user: the shared OTEL keys go into the user file (AC-B1, step 6d).
        const first = repoFor('first');
        const firstRes = await installIn(first);
        expect(firstRes.code, firstRes.output).toBe(0);
        const userAfterFirst = fs.readFileSync(qUserFile);
        expect(readJson(qUserFile)).not.toHaveProperty('hooks');

        // A second repo, with an unpatched Node.js reported by the override.
        const second = repoFor('second');
        const secondRes = await installIn(second, { ARTISYN_NODE_VERSION_OVERRIDE: '22.23.4' });
        expect(secondRes.code, secondRes.output).toBe(0);
        expect(secondRes.stderr).toContain('Warning: Log Hub: Node.js 22.23.4 misses the December 2026 security fixes — upgrade to Node.js 22.24.0, 24.24.0 or 26.15.0 or newer. Log Hub hooks keep working.');
        expect(secondRes.stdout, 'the install still completes').toContain('Hooks are fully configured and ready to use.');
        expect(fs.readFileSync(qUserFile).equals(userAfterFirst), 'the second install changes nothing in ~/.claude/settings.json').toBe(true);

        // A third repo installed and removed again: the second repo's install is untouched.
        const secondTree = treeHashes(second);
        const secondEntry = () => readJson<{ repos: Array<Record<string, unknown>> }>(stateFile(qHome, 'repos.json')).repos.find((r) => r.repoKey === repoKeyOf(second));
        const secondEntryBefore = secondEntry();
        expect(secondEntryBefore, 'the second repo is registered').toBeTruthy();
        const third = repoFor('third');
        const thirdRes = await installIn(third);
        expect(thirdRes.code, thirdRes.output).toBe(0);
        const removed = await runInstaller(cli, third, ['uninstall'], { home: qHome, fakeClaudeDir: fakeClaude.dir });
        expect(removed.code, removed.output).toBe(0);
        expect(fs.existsSync(pluginRoot(third)), 'the third repo is uninstalled').toBe(false);
        expect(treeHashes(second), 'every file of the second repo byte for byte').toEqual(secondTree);
        expect(secondEntry(), 'its repos.json entry is kept').toEqual(secondEntryBefore);
        expect(fs.readFileSync(qUserFile).equals(userAfterFirst), 'install + uninstall elsewhere leave ~/.claude/settings.json as it was').toBe(true);
      } finally {
        await shutdownSharedReceiver(qHome);
      }
    });

    await test.step('19 (installer 1.1.6). downgrade guard — the installed hook is newer than the bundled one: when the server serves a newer hook (a stale npx copy) the installer downloads the server\'s installer with ?v=, unpacks it under the system temp dir (never ~/.artisyn/installer, hook 4.0.0) and re-runs once; a real downgrade without a terminal stops with exit 1 and changes nothing; --allow-downgrade continues', async () => {
      const dHome = makeFakeHome(dirs);
      writeClaudeSettings(dHome, USER_SCOPE_SETTINGS);
      const repo = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/downgrade.git' });
      writeClaudeSettings(repo, USER_SETTINGS);
      const tgz = Buffer.from(await (await fetch(`${stand.url}/static/artisyn-hooks-installer.tgz`)).arrayBuffer());
      const serve = (serverVersion: string) => hub!.respond((req) => {
        if (req.path === '/static/installer-version.json') return { status: 200, body: JSON.stringify({ version: serverVersion }) };
        if (req.path === '/static/artisyn-hooks-installer.tgz') return { status: 200, body: tgz };
        return { status: 201, body: JSON.stringify({ warnings: [] }) };
      });
      const upgrade = (extra: string[] = []) => runInstaller(cli, repo, ['upgrade', ...extra], { home: dHome, fakeClaudeDir: fakeClaude.dir });
      try {
        const inst = await runInstaller(cli, repo, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home: dHome, fakeClaudeDir: fakeClaude.dir });
        expect(inst.code, inst.output).toBe(0);
        const manifest = path.join(pluginRoot(repo), '.claude-plugin', 'plugin.json');
        const bundled = readJson<{ version: string }>(manifest).version;
        // A newer hook is already installed (say, by a newer release's installer).
        fs.writeFileSync(manifest, JSON.stringify({ ...readJson(manifest), version: '99.0.0' }, null, 2));
        const installedVersion = () => readJson<{ version: string }>(manifest).version;

        // The server serves a newer hook than this installer bundles → a stale copy: refresh once.
        serve('99.0.1');
        const stale = await upgrade();
        expect(stale.code, stale.output).toBe(1);
        const refreshLine = `upgrade: this installer bundles hooks v${bundled} but ${hub!.url} serves v99.0.1`;
        expect(stale.output.split(refreshLine).length - 1, 'refreshed exactly once, no loop').toBe(1);
        const downloads = hub!.requests.filter((r) => r.path === '/static/artisyn-hooks-installer.tgz');
        expect(downloads.map((r) => r.query.get('v'))).toEqual(['99.0.1']);
        // Hook 4.0.0: the refreshed installer is unpacked under os.tmpdir(), never into the home.
        expect(fs.existsSync(path.join(dHome, '.artisyn', 'installer')), 'no ~/.artisyn/installer/').toBe(false);
        expect(stale.stderr).toContain(`The installer downloaded from the server still bundles v${bundled}, though it reports v99.0.1.`);
        expect(stale.stderr).toContain('Not a terminal: re-run with --allow-downgrade to confirm the downgrade.');
        expect(installedVersion(), 'nothing changed').toBe('99.0.0');

        // The server serves the same hook as the bundle → a real downgrade: no download, stop.
        serve(bundled);
        const real = await upgrade();
        expect(real.code, real.output).toBe(1);
        expect(real.stderr).toContain(`Warning: this upgrade would DOWNGRADE the hooks v99.0.0 → v${bundled} (${hub!.url} serves v${bundled}).`);
        expect(real.output).not.toContain('fetching the current installer');
        expect(hub!.requests.filter((r) => r.path === '/static/artisyn-hooks-installer.tgz')).toHaveLength(1);
        expect(installedVersion(), 'nothing changed').toBe('99.0.0');

        // Confirmed on the command line → the downgrade runs.
        const allowed = await upgrade(['--allow-downgrade']);
        expect(allowed.code, allowed.output).toBe(0);
        expect(allowed.stderr).toContain('--allow-downgrade given — continuing.');
        expect(installedVersion()).toBe(bundled);
      } finally {
        hub!.respond(() => ({ status: 201, body: JSON.stringify({ warnings: [] }) }));
        await shutdownSharedReceiver(dHome);
      }
    });

    await test.step('20 (hook 5.2.0). the hook’s runs fill the per-user compile cache ~/.artisyn/compile-cache/; uninstalling the last repo removes it together with ~/.artisyn/otel/bin/', async () => {
      const cHome = makeFakeHome(dirs);
      const cRepo = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/inst01/compile-cache.git' });
      fs.mkdirSync(path.join(cRepo, '.claude'));
      const cacheDir = path.join(cHome, '.artisyn', 'compile-cache');
      try {
        const inst = await runInstaller(cli, cRepo, ['install', '--server-url', hub!.url, '--api-key', API_KEY], { home: cHome, fakeClaudeDir: fakeClaude.dir });
        expect(inst.code, inst.output).toBe(0);
        // The install's own bootstrap and self-checks ran the thin entries under this home.
        expect(fs.existsSync(cacheDir) && fs.readdirSync(cacheDir).length > 0, 'Node wrote its compile cache under the fake home').toBe(true);
        expect(fs.existsSync(stateFile(cHome, path.join('bin', 'core.js'))), 'bin/ holds core.js').toBe(true);
        const removed = await runInstaller(cli, cRepo, ['uninstall'], { home: cHome, fakeClaudeDir: fakeClaude.dir });
        expect(removed.code, removed.output).toBe(0);
        expect(removed.stdout).toContain('compile cache');
        expect(fs.existsSync(cacheDir), 'the compile cache is gone').toBe(false);
        expect(fs.existsSync(stateFile(cHome, 'bin')), 'bin/ is gone').toBe(false);
      } finally {
        if (fs.existsSync(stateFile(cHome, 'port.json'))) await shutdownSharedReceiver(cHome);
        killUploaderOf(cHome);
      }
    });
  } finally {
    // Hook 3.0.0: an installed Stop that finds no live uploader spawns the shared receiver (DD-7),
    // detached with a 10-min idle timeout — stop it so nothing outlives the scenario.
    killUploaderOf(mainHome);
    await hub?.close();
    dirs.cleanup();
  }
});

/** `claude` on the developer's real PATH, if any (the S-INST helpers strip it from the CLI's PATH). */
function realClaude(): boolean {
  const res = process.platform === 'win32'
    ? spawnSync('where', ['claude'], { encoding: 'utf8', windowsHide: true })
    : spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' });
  return res.status === 0 && res.stdout.trim() !== '';
}

function runRealClaude(args: string[]): { code: number | null; output: string } {
  // A Windows `claude.cmd` shim cannot be exec'd without cmd.exe; the arguments are paths without
  // quotes in them, so quoting each is enough.
  const res = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"claude ${args.map((a) => `"${a}"`).join(' ')}"`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 60_000,
    })
    : spawnSync('claude', args, { encoding: 'utf8', timeout: 60_000 });
  return { code: res.status, output: `${res.stdout}\n${res.stderr}` };
}

test('@S-INST-01 the installed marketplace and plugin pass `claude plugin validate` @mode-a', async ({ stand }) => {
  test.skip(!realClaude(), 'no `claude` CLI on PATH — `claude plugin validate` needs the real Claude Code');
  test.setTimeout(180_000);
  const dirs = tempDirs();
  try {
    const cli = await unpackInstaller(stand.url, dirs);
    const home = makeFakeHome(dirs);
    const fakeClaude = writeFakeClaude(dirs, 'ok');
    const repo = makeFakeGitRepo(dirs);
    fs.mkdirSync(path.join(repo, '.claude'));
    const res = await runInstaller(cli, repo, ['install'], { home, fakeClaudeDir: fakeClaude.dir });
    expect(res.code, res.output).toBe(0);
    for (const target of [path.join(repo, '.artisyn', 'marketplace'), pluginRoot(repo)]) {
      const v = runRealClaude(['plugin', 'validate', target]);
      expect(v.code, `claude plugin validate ${target}\n${v.output}`).toBe(0);
    }
  } finally {
    dirs.cleanup();
  }
});
