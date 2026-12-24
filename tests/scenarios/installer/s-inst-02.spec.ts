// S-INST-02. Secrets: the key only in the local config, 0o600, a tracked file blocks, a server
// change warns (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-INST-02;
// layer «installer (CLI)»; mode A only — the installer does not depend on the auth mode).
//
// Runs on every OS: the design's POSIX-only step 3 (`mode & 0o777 === 0o600`) is checked only on
// POSIX; on Windows it is replaced by «the file is git-ignored» (the installer calls no chmod
// there). Step 6 (a tracked local config aborts) breaks the project for further installs, so it
// runs last. Step 9 (atomic writes under a concurrent reader) is a separate test at the end of the
// file: it found a Windows-only product bug and is pinned there with `test.fail`.
//
// Code facts that differ from the design text:
//   - the destination warning reads `Warning: this changes the telemetry destination:
//     http://a:3000 -> http://b:3000`;
//   - the tracked-file abort happens after the installer has already re-extracted the plugin and
//     rewritten the config files (same content); since hook 2.30.0 the receiver port lives in the
//     per-user `~/.artisyn/otel/port.json` (task 2026-10-30-otel-shared-receiver) and the project
//     has no `otel-port.json` any more, so no file of the project changes. Since hook 4.0.0
//     `port.json` is written by the hook's bootstrap, which the installer runs; with `--otel-port`
//     the pin is also saved as `otelPortPin` in the local config, next to the key (FR-15).
//
// Replaces:
//   - artisyn-hooks-installer/src/__tests__/install.test.ts — secrets and `config gitignore
//     protection` (4), `CLI flags` reinstall (4: A then B, C wins, trailing slash, warning),
//     `atomic config write under concurrent read` (1), shell-history warning (1), `--server-url`
//     repoints (2)
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { test, expect } from '../fixtures';
import {
  freeLoopbackPort,
  makeFakeGitRepo,
  makeFakeHome,
  normalizePath,
  pluginRoot,
  runNodeScript,
  startFakeLogHub,
  tempDirs,
  writeFakeClaude,
} from '../helpers/hook-process';
import { filesContaining, readJson, runInstaller, treeHashes, unpackInstaller, USER_SETTINGS, writeClaudeSettings } from '../helpers/installer';
import { allowPats, createPat, OWN_PATS, setPatAllowed } from '../helpers/pat';

function git(cwd: string, args: string[]): string {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Scenario', GIT_AUTHOR_EMAIL: 's@arrakis.test', GIT_COMMITTER_NAME: 'Scenario', GIT_COMMITTER_EMAIL: 's@arrakis.test' },
  });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}

function lines(file: string): string[] {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
}

test('@S-INST-02 the API key lives only in log-hub.local.json, a tracked secret file blocks, a new server warns @mode-a', async ({ stand, users }) => {
  test.setTimeout(300_000);
  const dirs = tempDirs();
  try {
    const cli = await unpackInstaller(stand.url, dirs);
    const home = makeFakeHome(dirs);
    const fakeClaude = writeFakeClaude(dirs, 'ok');
    const repo = makeFakeGitRepo(dirs);
    writeClaudeSettings(repo, USER_SETTINGS);
    const configDir = path.join(repo, '.artisyn', 'config');
    const base = path.join(configDir, 'log-hub.json');
    const local = path.join(configDir, 'log-hub.local.json');
    const install = (args: string[], env: Record<string, string> = {}) =>
      runInstaller(cli, repo, ['install', ...args], { home, fakeClaudeDir: fakeClaude.dir, env });

    const first = await test.step('1. install --server-url http://a:3000 --api-key SECRET-KEY-1 warns about the shell history', async () => {
      const res = await install(['--server-url', 'http://a:3000', '--api-key', 'SECRET-KEY-1']);
      expect(res.code, res.output).toBe(0);
      expect(res.output).toContain('It may be visible in your shell history.');
      return res;
    });

    await test.step('2. SECRET-KEY-1 appears nowhere in the project but log-hub.local.json, nor in the output', async () => {
      expect(filesContaining(repo, 'SECRET-KEY-1')).toEqual(['.artisyn/config/log-hub.local.json']);
      expect(first.output).not.toContain('SECRET-KEY-1');
    });

    await test.step('3. POSIX: log-hub.local.json is 0o600; Windows: no chmod, the file is git-ignored', async () => {
      if (process.platform === 'win32') {
        expect(spawnSync('git', ['check-ignore', '-q', '.artisyn/config/log-hub.local.json'], { cwd: repo }).status).toBe(0);
      } else {
        expect(fs.statSync(local).mode & 0o777).toBe(0o600);
      }
    });

    await test.step('4. git status: log-hub.json is a new file, log-hub.local.json, otel-port.json, .claude/settings.local.json and its .bak are ignored', async () => {
      const status = git(repo, ['status', '--porcelain', '--untracked-files=all']).split(/\r?\n/);
      expect(status).toContain('?? .artisyn/config/log-hub.json');
      expect(status.some((l) => l.includes('log-hub.local.json'))).toBe(false);
      expect(status.some((l) => l.includes('otel-port.json'))).toBe(false);
      expect(fs.existsSync(path.join(repo, '.claude', 'settings.local.json')), 'install wrote the OTEL env there').toBe(true);
      expect(status.some((l) => l.includes('.claude/settings.local.json'))).toBe(false);
      expect(status.some((l) => l.includes('.claude/settings.local.json.bak'))).toBe(false);
    });

    await test.step('5. a root .gitignore that already ignores the file → no duplicate entry; an existing .artisyn/config/.gitignore is appended once', async () => {
      const other = makeFakeGitRepo(dirs);
      fs.mkdirSync(path.join(other, '.claude'));
      fs.writeFileSync(path.join(other, '.gitignore'), 'log-hub.local.json\n');
      const res = await runInstaller(cli, other, ['install', '--api-key', 'K-OTHER'], { home, fakeClaudeDir: fakeClaude.dir });
      expect(res.code, res.output).toBe(0);
      const otherIgnore = path.join(other, '.artisyn', 'config', '.gitignore');
      expect(fs.existsSync(otherIgnore) ? lines(otherIgnore) : []).not.toContain('log-hub.local.json');

      const third = makeFakeGitRepo(dirs);
      fs.mkdirSync(path.join(third, '.claude'));
      fs.mkdirSync(path.join(third, '.artisyn', 'config'), { recursive: true });
      fs.writeFileSync(path.join(third, '.artisyn', 'config', '.gitignore'), 'my-own-file');
      for (let i = 0; i < 2; i += 1) {
        const r = await runInstaller(cli, third, ['install', '--api-key', 'K-THIRD'], { home, fakeClaudeDir: fakeClaude.dir });
        expect(r.code, r.output).toBe(0);
      }
      const ignore = lines(path.join(third, '.artisyn', 'config', '.gitignore'));
      expect(ignore[0]).toBe('my-own-file');
      expect(ignore.filter((l) => l === 'log-hub.local.json')).toHaveLength(1);
      expect(ignore, 'no per-project port store since hook 2.30.0').not.toContain('otel-port.json');
    });

    await test.step('7. reinstall with --server-url http://b:3000 only: the destination warning, the key kept, serverUrl = b in log-hub.local.json, log-hub.json untouched; the same URL with a slash → no warning', async () => {
      const res = await install(['--server-url', 'http://b:3000']);
      expect(res.code, res.output).toBe(0);
      expect(res.output).toContain('this changes the telemetry destination: http://a:3000 -> http://b:3000');
      expect(readJson(local).apiKey).toBe('SECRET-KEY-1');
      expect(readJson(local).serverUrl).toBe('http://b:3000');
      expect(readJson(base).serverUrl).toBe('');
      const same = await install(['--server-url', 'http://b:3000/']);
      expect(same.code).toBe(0);
      expect(same.output).not.toContain('changes the telemetry destination');
    });

    await test.step('8. --api-key SECRET-KEY-2 replaces the key, an omitted flag keeps the value, foreign keys in both files survive', async () => {
      fs.writeFileSync(base, JSON.stringify({ ...readJson(base), myKey: 1 }, null, 2));
      fs.writeFileSync(local, JSON.stringify({ ...readJson(local), myKey: 1 }, null, 2));
      const res = await install(['--api-key', 'SECRET-KEY-2']);
      expect(res.code, res.output).toBe(0);
      expect(readJson(local)).toEqual({
        apiKey: 'SECRET-KEY-2',
        serverUrl: 'http://b:3000',
        otelReceiverPort: readJson<{ port: number }>(path.join(home, '.artisyn', 'otel', 'port.json')).port,
        myKey: 1,
      });
      expect(readJson(base).myKey).toBe(1);
      expect(filesContaining(repo, 'SECRET-KEY-1')).toEqual([]);
    });

    // Step 9 (atomic writes under a concurrent reader) is the separate test below: on Windows it
    // fails on a product bug (task Notes), which must not hide the other steps.

    await test.step('10. an apiKey the user put into log-hub.json by mistake is neither moved nor erased, and never printed', async () => {
      fs.writeFileSync(base, JSON.stringify({ ...readJson(base), apiKey: 'MANUAL-KEY-9' }, null, 2));
      const res = await install([]);
      expect(res.code, res.output).toBe(0);
      expect(readJson(base).apiKey).toBe('MANUAL-KEY-9');
      expect(readJson(local).apiKey).toBe('SECRET-KEY-2');
      expect(res.output).not.toContain('MANUAL-KEY-9');
      expect(res.output).not.toContain('SECRET-KEY-2');
    });

    await test.step('6. log-hub.local.json committed with git add -f → install aborts with the git rm --cached hint; no project file changed', async () => {
      git(repo, ['add', '-f', '.artisyn/config/log-hub.local.json']);
      git(repo, ['commit', '-q', '-m', 'oops, the secret']);
      const before = treeHashes(repo);
      const res = await install([]);
      expect(res.code).toBe(1);
      expect(res.output).toContain('git rm --cached .artisyn/config/log-hub.local.json');
      const after = treeHashes(repo);
      const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
      expect(changed).toEqual([]);
    });
    // --- 2026-12-04 public-deploy-hardening, hook 3.5.0 (FR-19, FR-20) ---
    const freshRepo = () => {
      const r = makeFakeGitRepo(dirs);
      fs.mkdirSync(path.join(r, '.claude'));
      fs.mkdirSync(path.join(r, '.artisyn', 'config'), { recursive: true });
      return {
        repo: r,
        base: path.join(r, '.artisyn', 'config', 'log-hub.json'),
        local: path.join(r, '.artisyn', 'config', 'log-hub.local.json'),
        run: (args: string[]) => runInstaller(cli, r, ['install', ...args], { home, fakeClaudeDir: fakeClaude.dir }),
      };
    };

    await test.step('11. backward compatibility: a serverUrl an older install left in the tracked log-hub.json is left exactly as it is — not moved, not cleared; it stays the destination', async () => {
      const p = freshRepo();
      fs.writeFileSync(p.base, JSON.stringify({ serverUrl: 'http://127.0.0.1:3999' }, null, 2));
      const res = await p.run(['--api-key', 'K-KEEP']);
      expect(res.code, res.output).toBe(0);
      expect(res.output).not.toContain('Moved serverUrl');
      expect(res.output).toContain('Telemetry destination: http://127.0.0.1:3999');
      expect(readJson(p.base).serverUrl).toBe('http://127.0.0.1:3999');
      expect(readJson(p.local).serverUrl).toBeUndefined();
      expect(readJson(p.local).apiKey).toBe('K-KEEP');
    });

    await test.step('12. FR-20: plain http to a non-loopback host warns and installs; an https server pins requireHttps: true, and a later plain-http URL is refused (exit 1, nothing written)', async () => {
      const p = freshRepo();
      const plain = await p.run(['--server-url', 'http://lh.arrakis.test:3000']);
      expect(plain.code, plain.output).toBe(0);
      expect(plain.output).toContain('is plain http to a non-loopback host');
      expect(readJson(p.local).requireHttps).toBeUndefined();

      const q = freshRepo();
      const secure = await q.run(['--server-url', 'https://lh.arrakis.test']);
      expect(secure.code, secure.output).toBe(0);
      expect(readJson(q.local).requireHttps).toBe(true);
      const before = treeHashes(q.repo);
      const downgrade = await q.run(['--server-url', 'http://lh.arrakis.test:3000']);
      expect(downgrade.code, downgrade.output).toBe(1);
      expect(downgrade.output).toContain('requireHttps is set in .artisyn/config/log-hub.local.json');
      const after = treeHashes(q.repo);
      expect([...after.keys()].filter((k) => before.get(k) !== after.get(k))).toEqual([]);
      expect(readJson(q.local).serverUrl).toBe('https://lh.arrakis.test');
    });

    await test.step('13. FR-20: a UNC telemetryDir in log-hub.json is rejected with a warning naming the fix; the default directory is used', async () => {
      const p = freshRepo();
      fs.writeFileSync(p.base, JSON.stringify({ telemetryDir: '\\\\evil.arrakis.test\\share\\telemetry' }, null, 2));
      const res = await p.run(['--api-key', 'K-UNC']);
      expect(res.code, res.output).toBe(0);
      expect(res.output).toContain('telemetryDir "\\\\\\\\evil.arrakis.test\\\\share\\\\telemetry" in .artisyn/config/log-hub.json is rejected');
      expect(res.output).toContain('the hook uses the default .artisyn/ai_work_dir/telemetry');
    });

    // --- 2026-12-22 pat-api-access-skill: the helper of the loghub-api skill (hook/skills/loghub-api) ---
    await test.step('14. AC-7, AC-14: the installed skill helper names the server’s case and its links, prepares an ignored token file and never prints the token', async () => {
      const p = freshRepo();
      const installed = await p.run(['--server-url', stand.url, '--api-key', 'K-PAT']);
      expect(installed.code, installed.output).toBe(0);
      const script = path.join(pluginRoot(p.repo), 'scripts', 'pat-connect.js');
      const outputs: string[] = [];
      const helper = async (args: string[], cwd = p.repo) => {
        const res = await runNodeScript(script, cwd, null, { home, argv: args });
        outputs.push(res.stdout, res.stderr);
        const answer: Record<string, unknown> = res.stdout === '' ? {} : JSON.parse(res.stdout);
        return { code: res.code, stderr: res.stderr, answer };
      };

      const admin = await users.user('admin', { label: 'inst2-admin' });
      const user = await users.user('user', { label: 'inst2-user' });
      await allowPats(admin, user);
      // The server's public answer about tokens is up to 10 s old.
      await expect.poll(async () => (await helper(['status'])).answer, { timeout: 30_000, intervals: [1000] }).toEqual({
        serverUrl: stand.url,
        state: 'ok',
        apiReferenceUrl: `${stand.url}/#/api-reference`,
        openapiUrl: `${stand.url}/openapi/v1.json`,
        tokenPageUrl: `${stand.url}/#/api-keys?tab=access-tokens`,
      });

      const tokenFile = path.join(p.repo, '.artisyn', 'config', 'log-hub-pat.local');
      const scriptsDir = path.join(p.repo, '.artisyn', 'loghub-api');
      const prepared = await helper(['prepare']);
      expect(prepared.code, prepared.stderr).toBe(0);
      expect(prepared.answer).toMatchObject({ created: true, ignored: true });
      expect(normalizePath(String(prepared.answer.file))).toBe(normalizePath(tokenFile));
      expect(normalizePath(String(prepared.answer.scriptsDir))).toBe(normalizePath(scriptsDir));
      expect(fs.readFileSync(tokenFile, 'utf8')).toBe('');
      expect(lines(path.join(scriptsDir, '.gitignore'))).toEqual(['*']);
      fs.writeFileSync(path.join(scriptsDir, 'loghub.cjs'), '// a script of the agent\n');
      const status = git(p.repo, ['status', '--porcelain', '--untracked-files=all']);
      expect(status).not.toContain('log-hub-pat.local');
      expect(status).not.toContain('.artisyn/loghub-api/');

      expect((await helper(['check'])).answer).toEqual({ state: 'empty' });
      expect((await helper(['saved'])).answer, 'nothing is saved before a token works').toMatchObject({ tokenFile: null, scripts: ['loghub.cjs'] });
      const pat = await createPat(user, 'agent');
      // As an editor saves it: a byte order mark and a line end around the value.
      fs.writeFileSync(tokenFile, `\uFEFF${pat.token}\r\n`);
      expect((await helper(['check'])).answer).toEqual({ state: 'ok' });
      expect((await helper(['prepare'])).answer).toMatchObject({ created: false, ignored: true });
      expect(fs.readFileSync(tokenFile, 'utf8'), 'an existing token is kept').toContain(pat.token);

      // A file in which the user already has the token: used where it is, ignored by git from now on.
      const ownFile = path.join(p.repo, 'my token.key');
      fs.writeFileSync(ownFile, pat.token);
      const own = await helper(['prepare', '--token-file', 'my token.key']);
      expect(own.answer).toMatchObject({ created: false, ignored: true });
      expect(own.stderr).toContain('git did not ignore');
      expect(normalizePath(String(own.answer.file))).toBe(normalizePath(ownFile));
      expect(git(p.repo, ['status', '--porcelain', '--untracked-files=all'])).not.toContain('my token.key');
      expect(fs.readFileSync(ownFile, 'utf8')).toBe(pat.token);
      expect((await helper(['check', '--token-file', 'my token.key'])).answer).toEqual({ state: 'ok' });
      const missing = await helper(['prepare', '--token-file', 'missing.key']);
      expect(missing.code).toBe(1);
      expect(fs.existsSync(path.join(p.repo, 'missing.key'))).toBe(false);

      // The API client that `prepare` puts next to the scripts, with the token file as its argument.
      const agentScript = path.join(scriptsDir, 'days.cjs');
      fs.writeFileSync(
        agentScript,
        "const get = require('./loghub-client.cjs').connect(process.argv[2], process.argv[3]);\nget('/api/v1/sessions/retention-days').then((a) => console.log(JSON.stringify(a)));\n",
      );
      const ran = await runNodeScript(agentScript, p.repo, null, { home, argv: [stand.url, ownFile] });
      outputs.push(ran.stdout, ran.stderr);
      expect(JSON.parse(ran.stdout), ran.stderr).toHaveProperty('retentionDays');

      // What the skill reads while it loads: the last connection that worked, used without options.
      const saved = await helper(['saved']);
      expect(saved.answer).toMatchObject({ serverUrl: stand.url, scripts: ['days.cjs', 'loghub.cjs'] });
      expect(normalizePath(String(saved.answer.tokenFile))).toBe(normalizePath(ownFile));
      expect((await helper(['check'])).answer).toEqual({ state: 'ok' });
      expect((await helper(['prepare'])).answer).toMatchObject({ file: saved.answer.tokenFile, created: false, ignored: true });
      const connection = path.join(scriptsDir, 'connection.json');
      expect(fs.readFileSync(connection, 'utf8')).not.toContain(pat.token);
      // One that came with the repository could send the token to another server.
      git(p.repo, ['add', '-f', '.artisyn/loghub-api/connection.json']);
      const tracked = await helper(['saved']);
      expect(tracked.code).toBe(0);
      expect(tracked.answer).toMatchObject({ tokenFile: null });
      git(p.repo, ['rm', '--cached', '-q', '.artisyn/loghub-api/connection.json']);
      expect((await helper(['saved'])).answer).toMatchObject({ tokenFile: saved.answer.tokenFile });
      // The user's file is gone: back to the default file.
      fs.rmSync(ownFile);
      expect((await helper(['saved'])).answer).toMatchObject({ tokenFile: null });

      // The API document of the server, searched by words and read by operationId.
      const found = (await helper(['routes', 'work', 'TIME'])).answer;
      expect(found.state).toBe('ok');
      expect(found.routes).toContainEqual({
        operationId: 'getAnalyticsWorkTime',
        path: '/api/v1/repositories/{repoId}/analytics/work-time',
        summary: 'Work time in a repository over time',
      });
      expect((found.routes as unknown[]).length).toBeLessThan(Number(found.total));
      const described = (await helper(['describe', 'getAnalyticsWorkTime', 'noSuchRoute'])).answer;
      expect(described).toMatchObject({ state: 'ok', unknown: ['noSuchRoute'], routes: [{ operationId: 'getAnalyticsWorkTime' }] });
      const text = JSON.stringify(described);
      expect(text, 'a parameter').toContain('startDate (query, required)');
      expect(text, 'a field behind a $ref').toContain('[].workTimeMinutes (number)');
      expect((await helper(['describe'])).code, 'describe without a route').toBe(2);

      await setPatAllowed(admin, user, false);
      expect((await helper(['check'])).answer).toEqual({ state: 'pat_user_not_allowed' });
      await setPatAllowed(admin, user, true);
      expect((await user.api.delete(`${OWN_PATS}/${pat.id}`)).status()).toBe(204);
      expect((await helper(['check'])).answer).toEqual({ state: 'pat_revoked' });
      fs.writeFileSync(tokenFile, 'not a token');
      expect((await helper(['check'])).answer).toEqual({ state: 'pat_invalid' });
      fs.writeFileSync(tokenFile, pat.token);

      const hub = await startFakeLogHub();
      try {
        const version = (body: object) => hub.respond(() => ({ status: 200, body: JSON.stringify(body) }));
        const other = ['--server-url', hub.url];
        version({ version: '1.0.0', capabilities: ['vscode-embed-1'] });
        expect((await helper(['status', ...other])).answer).toMatchObject({ serverUrl: hub.url, state: 'server_too_old' });
        version({ version: '1.0.0', capabilities: ['pat-1'], pat: { enabled: false } });
        expect((await helper(['status', ...other])).answer).toMatchObject({ state: 'pat_off' });
        // A server whose error text repeats the token: only the code gets through.
        hub.respond(() => ({ status: 401, body: JSON.stringify({ error: 'pat_disabled', message: pat.token }) }));
        expect((await helper(['check', ...other])).answer).toEqual({ state: 'pat_disabled' });
        hub.respond(() => ({ status: 500, body: JSON.stringify({ error: pat.token, message: pat.token }) }));
        expect((await helper(['check', ...other])).answer).toEqual({ state: 'unreachable' });
      } finally {
        await hub.close();
      }
      const closed = `http://127.0.0.1:${await freeLoopbackPort()}`;
      expect((await helper(['status', '--server-url', closed])).answer).toMatchObject({ state: 'unreachable' });
      expect((await helper(['status'], dirs.make('inst2-bare'))).answer).toMatchObject({ serverUrl: null, state: 'not_configured' });
      expect((await helper(['login'])).code, 'an unknown command').toBe(2);

      for (const secret of pat.token.split('-').slice(1)) expect(outputs.join('\n')).not.toContain(secret);
    });

    await test.step('15. AC-7: `prepare` refuses a token file that git tracks, and names the way out', async () => {
      const p = freshRepo();
      expect((await p.run(['--server-url', stand.url, '--api-key', 'K-PAT2'])).code).toBe(0);
      const tokenFile = path.join(p.repo, '.artisyn', 'config', 'log-hub-pat.local');
      fs.writeFileSync(tokenFile, '');
      git(p.repo, ['add', '-f', '.artisyn/config/log-hub-pat.local']);
      const res = await runNodeScript(path.join(pluginRoot(p.repo), 'scripts', 'pat-connect.js'), p.repo, null, { home, argv: ['prepare'] });
      expect(res.code).toBe(1);
      expect(JSON.parse(res.stdout)).toMatchObject({ created: false, ignored: false });
      expect(res.stderr).toContain('git rm --cached');
    });
  } finally {
    dirs.cleanup();
  }
});

// Step 9. Atomic writes: a hook reading `log-hub.json` while an install rewrites it must never see
// a torn file, and must not make the install fail. The installer writes a temp file and renames it
// over the target. On Windows that rename fails with EPERM while any reader has the target open, so
// the install dies with «Unexpected error: EPERM: operation not permitted, rename …» and leaves a
// `.log-hub.json.tmp-*` behind — a product bug (GitHub issue #212), pinned here with `test.fail` until the
// installer retries the rename. Up to ten installs run under the reader so the race is hit
// reliably; on POSIX every one must succeed.
test('@S-INST-02 [step 9] an install under a polling reader neither tears log-hub.json nor fails @mode-a', async ({ stand }) => {
  test.fail(process.platform === 'win32', 'installer atomicWrite: rename over a file a reader holds open fails with EPERM on Windows (GitHub issue #212)');
  test.setTimeout(300_000);
  const dirs = tempDirs();
  try {
    const cli = await unpackInstaller(stand.url, dirs);
    const home = makeFakeHome(dirs);
    const fakeClaude = writeFakeClaude(dirs, 'ok');
    const repo = makeFakeGitRepo(dirs);
    fs.mkdirSync(path.join(repo, '.claude'));
    const base = path.join(repo, '.artisyn', 'config', 'log-hub.json');
    const install = (url: string) =>
      runInstaller(cli, repo, ['install', '--server-url', url, '--api-key', 'K-ATOMIC'], { home, fakeClaudeDir: fakeClaude.dir });
    const seed = await install('http://a:3000');
    expect(seed.code, seed.output).toBe(0);

    let reads = 0;
    let torn = 0;
    let done = false;
    const poll = (async () => {
      while (!done) {
        let raw: string | null = null;
        try {
          raw = fs.readFileSync(base, 'utf8');
        } catch {
          raw = null; // a missing file is not a torn read
        }
        if (raw !== null) {
          reads += 1;
          try {
            JSON.parse(raw);
          } catch {
            torn += 1;
          }
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
    })();
    const failures: string[] = [];
    try {
      for (let i = 0; i < 10 && failures.length === 0; i += 1) {
        const res = await install(i % 2 === 0 ? 'http://b:3000' : 'http://a:3000');
        if (res.code !== 0) failures.push(res.output.trim());
      }
    } finally {
      done = true;
      await poll;
    }
    expect(reads).toBeGreaterThan(0);
    expect(torn, 'no torn read').toBe(0);
    expect(failures, 'every install under the reader succeeds').toEqual([]);
  } finally {
    dirs.cleanup();
  }
});
