// S-HOOK-04. The hook never blocks Claude: the server is down, hangs or answers 500, and the
// background upload does not slow the prompt down
// (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-HOOK-04; layer «hook
// (child processes)»).
//
// Every sub-step gets its own throwaway project, so a lock or a recommendation left by one case
// cannot leak into the next. Nothing talks to the stand (closed ports and fake log hubs only), so
// the scenario runs once, on the mode-A stand (DD SC4 picks A and C where the mode can matter).
//
// Code facts that differ from the design text:
//   - every request has its own `sendLogsTimeoutMs`; a hanging server costs one timeout per file
//     (sequential uploads), so a Stop with three pending files ends after ≈ 3 × 1500 ms. The
//     design's budget «timeout × number of requests + 2 s» is what is asserted;
//   - guardrail-hook.js was removed in 2.19.0 (S-HOOK-05 retired): step 6 covers telemetry-hook,
//     lifecycle-hook, send-logs-hook and post-turn-analysis-hook. telemetry-hook and lifecycle-hook
//     exit silently on an unknown event or an unreadable stdin (no hook.log line); send-logs-hook
//     and post-turn-analysis-hook write exactly one `exit: …` line. Since hook 4.3.0 (FR-6) a
//     launch dir outside any git checkout is a silent no-op for every entry script, so those
//     stdin / event cases run in a git repo and the non-git case (tool-wrap-powershell too)
//     asserts nothing at all happens;
//   - the `claude -p` wrapper is `claude-invoke-async.js#callLlmAsync`; step 10 drives it with a
//     fake `claude` and checks every failure resolves `{ok: false}` instead of throwing. Garbage
//     on stdout with exit 0 is `{ok: true}` with the raw text (the caller then fails to parse it);
//   - the watchdog's exit code 1 is observable only when prompt-upload-hook runs in the foreground
//     (step 8); launched from telemetry-hook it is detached and unobserved;
//   - the [win] killProcessTree check found a product bug (the timed-out `claude` survives); it
//     is a separate test pinned with test.fail() at the end of this file.
//
// Replaces:
//   - hook/.claude/telemetry_tool/__tests__/telemetry-hook.test.js — prompt-upload launch and throttle (4)
//   - hook/.claude/telemetry_tool/__tests__/prompt-upload-hook.test.js (11)
//   - hook/.claude/telemetry_tool/__tests__/recommendations.test.js (9)
//   - hook/.claude/telemetry_tool/__tests__/claude-invoke-async.test.js (7)
//   - hook/.claude/telemetry_tool/__tests__/send-logs-hook.test.js — timeout, locks, early exits (≈ 10)
//   - hook/.claude/telemetry_tool/__tests__/post-turn-analysis-hook.test.js — does not wait for the worker (6)
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { test, expect } from '../fixtures';
import {
  claudeProjectDir,
  copyToolDir,
  HOOK_SOURCE_DIR,
  isRecord,
  makeFakeGitRepo,
  makeFakeHome,
  ndjsonLines,
  readHookLog,
  readManifest,
  readRecommendations,
  runHook,
  runNodeScript,
  runPromptUpload,
  runScript,
  rawRequest,
  startReceiver,
  stopReceiver,
  waitForExit,
  workDir,
  startFakeLogHub,
  startFakeProxy,
  telemetryDir,
  tempDirs,
  writeConfig,
  writeFakeClaude,
  killWindowsProcessesMatching,
  windowsProcessesMatching,
  QUIET_HOOK_CONFIG,
  FAST_REALTIME_MS,
  HOOK_SPAWN_SLACK_MS,
  type FakeLogHub,
  type FakeRequest,
  type ReceiverProcess,
  type HookConfig,
  type TempDirs,
} from '../helpers/hook-process';
import { scaled } from '../../timeout-scale';

const KEY = 'k-hook04-secret-key';
/** A closed server: nothing listens on loopback port 1, so every connect gets ECONNREFUSED. */
const CLOSED_SERVER_URL = 'http://127.0.0.1:1';
const OK = { status: 201, body: '{"warnings":[]}' };
/**
 * Pins the Node.js the hook judges (`ARTISYN_NODE_VERSION_OVERRIDE`, node-version-check) to a
 * patch level above any advisory minimum on a supported line, so the SessionStart Node warning
 * never lands on stdout when the host's own `node` is older than the hook's latest minimum.
 */
const PATCHED_NODE_ENV = { ARTISYN_NODE_VERSION_OVERRIDE: '26.999.0' };

interface Project {
  repo: string;
  home: string;
  telemetry: string;
}

/** A project with the current session `cur` and two backlog sessions `a` and `b` (artisyn files). */
function project(dirs: TempDirs, serverUrl: string, extra: HookConfig = {}, withKey = true): Project {
  const repo = makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/hook04/app.git' });
  const home = makeFakeHome(dirs);
  const telemetry = telemetryDir(repo);
  writeConfig(repo, {
    base: { ...QUIET_HOOK_CONFIG, serverUrl, sendLogsTimeoutMs: 5000, ...extra },
    ...(withKey ? { local: { apiKey: KEY } } : {}),
  });
  for (const sid of ['cur', 'a', 'b']) {
    fs.writeFileSync(path.join(telemetry, `${sid}.jsonl`), `{"event":"prompt_start","session_id":"${sid}"}\n`);
  }
  return { repo, home, telemetry };
}

function stop(toolDir: string, p: Project) {
  return runHook(toolDir, { hook_event_name: 'Stop', session_id: 'cur', cwd: p.repo }, { home: p.home });
}

/**
 * A tiny script that calls `claude-invoke-async.js#callLlmAsync` (the `claude -p` wrapper the
 * post-turn worker uses) once per fake binary given as JSON in argv and prints the results. It
 * exits explicitly: an orphaned grandchild of a timed-out call can keep its pipes open. It loads the
 * module from `toolDir` = the hook sources (hook 5.0.0+ ships it inside the bundles, not as a file).
 */
function writeLlmDriver(dirs: TempDirs, toolDir: string): string {
  const driverDir = dirs.make('llm-driver');
  fs.writeFileSync(
    path.join(driverDir, 'driver.js'),
    [
      "'use strict';",
      `const { callLlmAsync } = require(${JSON.stringify(path.join(toolDir, 'claude-invoke-async.js'))});`,
      '(async () => {',
      '  const out = {};',
      '  for (const [k, bin] of Object.entries(JSON.parse(process.argv[2]))) {',
      "    out[k] = await callLlmAsync('evaluate this turn', 'haiku', 1500, bin);",
      '  }',
      '  process.stdout.write(JSON.stringify(out), () => process.exit(0));',
      '})();',
      '',
    ].join('\n'),
  );
  return driverDir;
}

async function waitFor(check: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + scaled(timeoutMs);
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return check();
}

// @serial: like S-HOOK-01 it spawns many hook processes, which slow the 6-worker pass (tried in
// parallel 2026-12-08: the suite went red on load). Every wall-clock upper bound here measures a
// process spawn from outside and carries HOOK_SPAWN_SLACK_MS; the hook logic itself stays pinned by
// its own bound (the timeout lower bounds and the hook-log lines).
test('@S-HOOK-04 the hook never blocks Claude: server down, hanging, 500 or 401 @mode-a @serial', async () => {
  test.setTimeout(240_000);
  const dirs = tempDirs();
  const hubs: FakeLogHub[] = [];
  const hub = async (responder?: Parameters<typeof startFakeLogHub>[0]) => {
    const h = await startFakeLogHub(responder);
    hubs.push(h);
    return h;
  };
  try {
    const toolDir = copyToolDir(dirs);

    await test.step('1. server closed: Stop exits 0 in < 3 s after one ECONNREFUSED request and an «aborted: server unreachable» line; files untouched; hook-status arrives on the next good run', async () => {
      // Port 1 is never listened on: a closed server that no parallel worker can grab in between
      // (a released free port could be).
      const p = project(dirs, CLOSED_SERVER_URL);
      const before = fs.readdirSync(p.telemetry).map((n) => [n, fs.readFileSync(path.join(p.telemetry, n), 'utf8')]);
      const res = await stop(toolDir, p);
      expect(res.code, res.stderr).toBe(0);
      // One refused connect is instant; the slack covers the process start-up. «One request, not
      // one per file» is pinned by the log lines below.
      expect(res.elapsedMs).toBeLessThan(1000 + HOOK_SPAWN_SLACK_MS);
      const log = readHookLog(p.repo, 'send-logs-hook.js');
      // DD-13 (hook 3.0.0): the first unreachable result ends the run — one request, not one per
      // file — and the files left over are named in an `aborted:` line (backlog a, b and cur artisyn).
      expect(log.filter((l) => /\[(error|fail)\].*ECONNREFUSED/.test(l)), log.join('\n')).toHaveLength(1);
      expect(log.filter((l) => /\[result\] aborted: server unreachable \(ECONNREFUSED\) — 3 files left for the next run/.test(l)), log.join('\n')).toHaveLength(1);
      for (const [name, content] of before) {
        expect(fs.readFileSync(path.join(p.telemetry, name), 'utf8'), name).toBe(content);
      }
      expect(readManifest(p.telemetry).size).toBe(0);

      const good = await hub();
      writeConfig(p.repo, { base: { ...QUIET_HOOK_CONFIG, serverUrl: good.url, sendLogsTimeoutMs: 5000 } });
      expect((await stop(toolDir, p)).code).toBe(0);
      const curReq = good.requests.find((r) => r.type === 'artisyn' && r.sessionId === 'cur');
      const status = ndjsonLines(curReq!.body.toString('utf8'))[0];
      expect(status.type).toBe('hook-status');
      expect(JSON.stringify(status.logTail)).toContain('ECONNREFUSED');
    });

    await test.step('2. server silent: Stop exits 0 within timeout × requests + 2 s; one timeout-on-upload recommendation, cleared by the next good run', async () => {
      const silent = await hub(() => 'hang');
      const p = project(dirs, silent.url, { sendLogsTimeoutMs: 1500 });
      const res = await stop(toolDir, p);
      expect(res.code, res.stderr).toBe(0);
      expect(silent.requests).toHaveLength(3);
      expect(res.elapsedMs).toBeGreaterThanOrEqual(1500);
      // Process-spawn slack on top of the three timeouts; the request count above already pins
      // «3, not 4».
      expect(res.elapsedMs).toBeLessThan(3 * 1500 + HOOK_SPAWN_SLACK_MS);
      const log = readHookLog(p.repo, 'send-logs-hook.js');
      expect(log.filter((l) => /\[fail\] artisyn\/\w+\.jsonl: timeout after 1500ms/.test(l))).toHaveLength(3);
      const timeouts = readRecommendations(p.repo).filter((r) => r.rule === 'timeout-on-upload');
      expect(timeouts, 'three timed-out files, one recommendation').toHaveLength(1);
      expect(timeouts[0].message).toContain('sendLogsTimeoutMs');

      silent.respond(() => OK);
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(readRecommendations(p.repo).some((r) => r.rule === 'timeout-on-upload')).toBe(false);
    });

    await test.step('3. server answers 500: exit 0, nothing enters the manifest, the next Stop retries', async () => {
      const failing = await hub(() => ({ status: 500, body: '{"message":"Internal server error"}' }));
      const p = project(dirs, failing.url);
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(failing.uploads().sort()).toEqual(['artisyn/a', 'artisyn/b', 'artisyn/cur']);
      expect([...readManifest(p.telemetry).keys()]).toEqual([]);
      failing.requests.length = 0;
      failing.respond(() => OK);
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(failing.uploads().sort()).toEqual(['artisyn/a', 'artisyn/b', 'artisyn/cur']);
      expect([...readManifest(p.telemetry).keys()].sort()).toEqual(['artisyn/a.jsonl', 'artisyn/b.jsonl']);
    });

    await test.step('4. server answers 401: exit 0, a readable line without the key, one request per file (no retry loop)', async () => {
      const denied = await hub(() => ({ status: 401, body: '{"message":"Invalid API key"}' }));
      const p = project(dirs, denied.url);
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(denied.requests).toHaveLength(3);
      const log = readHookLog(p.repo).join('\n');
      expect(log).toMatch(/upload failed for artisyn\/cur: HTTP 401 .*Invalid API key/);
      expect(log).not.toContain(KEY);
    });

    await test.step('5. no serverUrl/apiKey: exit 0, one «exit: serverUrl or apiKey not configured» line, no HTTP', async () => {
      const unused = await hub();
      const p = project(dirs, unused.url, {}, false);
      expect((await stop(toolDir, p)).code).toBe(0);
      const lines = readHookLog(p.repo, 'send-logs-hook.js');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/\[activate\] Stop event received/);
      expect(lines[1]).toMatch(/\[result\] exit: serverUrl or apiKey not configured \(logDir=/);
      expect(unused.requests).toHaveLength(0);
    });

    await test.step('6. non-git dir (FR-6 / AC-7, hook 4.3.0: a silent no-op), empty stdin, non-JSON stdin, unknown event: every hook exits 0 with empty stdout', async () => {
      const scripts: Array<[string, string]> = [
        ['telemetry-hook.js', 'UserPromptSubmit'],
        ['lifecycle-hook.js', 'SessionStart'],
        ['send-logs-hook.js', 'Stop'],
        ['post-turn-analysis-hook.js', 'Stop'],
      ];
      // Non-git dir: a launch dir outside any git checkout means the hook was installed bypassing
      // the installer, so every entry script — the PowerShell tool wrapper too — does nothing at all,
      // even with a config there: no output on either stream, no hook.log, no work dir, no per-user
      // state in the home (no SessionStart bootstrap).
      const entryScripts: Array<[string, string]> = [...scripts, ['tool-wrap-powershell.js', 'PreToolUse']];
      for (const [script, event] of entryScripts) {
        const plain = dirs.make('hook-plain');
        const home = makeFakeHome(dirs);
        writeConfig(plain, { base: { ...QUIET_HOOK_CONFIG } });
        const res = await runScript(
          toolDir,
          script,
          { hook_event_name: event, session_id: 's6', cwd: plain, prompt: 'hi', source: 'startup', tool_name: 'PowerShell', tool_input: { command: 'Get-Date' } },
          { home, env: PATCHED_NODE_ENV },
        );
        expect(res.code, `${script} / non-git dir: ${res.stderr}`).toBe(0);
        expect(res.stdout, `${script} / non-git dir: stdout`).toBe('');
        expect(res.stderr, `${script} / non-git dir: stderr`).toBe('');
        expect(fs.readdirSync(path.join(plain, '.artisyn')), `${script} / non-git dir: only the config, no work dir`).toEqual(['config']);
        // Hook 5.2.0: only Node's compile cache (~/.artisyn/compile-cache) may appear — a cache, not hook state.
        const homeState = path.join(home, '.artisyn');
        expect(fs.existsSync(homeState) ? fs.readdirSync(homeState).filter((n) => n !== 'compile-cache') : [], `${script} / non-git dir: nothing in the home`).toEqual([]);
      }
      // The other cases run in a git repo, where the hook does work: in a non-git dir they would be
      // no-ops too and no longer show the «one `exit:` line» contract.
      const logged = new Set(['send-logs-hook.js', 'post-turn-analysis-hook.js']);
      for (const [script] of scripts) {
        const cases: Array<[string, { rawStdin?: string; event?: string }]> = [
          ['empty stdin', { rawStdin: '' }],
          ['non-JSON stdin', { rawStdin: '{ this is not json' }],
          ['unknown event', { event: 'NoSuchEvent' }],
        ];
        for (const [label, c] of cases) {
          const repo = makeFakeGitRepo(dirs);
          const home = makeFakeHome(dirs);
          writeConfig(repo, { base: { ...QUIET_HOOK_CONFIG } });
          const res = await runScript(
            toolDir,
            script,
            { hook_event_name: c.event, session_id: 's6', cwd: repo },
            { home, env: PATCHED_NODE_ENV, ...(c.rawStdin !== undefined ? { rawStdin: c.rawStdin } : {}) },
          );
          expect(res.code, `${script} / ${label}: ${res.stderr}`).toBe(0);
          expect(res.stdout, `${script} / ${label}`).toBe('');
          const lines = readHookLog(repo, script);
          if (logged.has(script)) {
            expect(lines, `${script} / ${label}: one diagnostic line`).toHaveLength(1);
            expect(lines[0]).toMatch(/ exit: /);
          } else {
            expect(lines, `${script} / ${label}: silent exit`).toHaveLength(0);
          }
        }
      }
    });

    await test.step('7. prompt hook returns fast and starts the background upload once; a second prompt within 60 s is throttled; off means off', async () => {
      const slow = await hub(() => 'hang');
      // The upload hangs until its watchdog; the watchdog is set well past the prompt hook's bound
      // (2 s of logic + the spawn slack), so a prompt hook that waited would blow through it.
      const p = project(dirs, slow.url, { sendLogsOnPromptEnabled: true, sendLogsOnPromptTimeoutMs: 12_000 });
      const prompt = () =>
        runScript(
          toolDir,
          'telemetry-hook.js',
          { hook_event_name: 'UserPromptSubmit', session_id: 'cur', cwd: p.repo, prompt: 'fix it' },
          { home: p.home },
        );
      const first = await prompt();
      expect(first.code, first.stderr).toBe(0);
      // The upload hangs until its 12 000 ms watchdog, so anything under 2 s + the spawn slack
      // (7 s) proves the prompt hook did not wait for it.
      expect(first.elapsedMs, 'the prompt hook never waits for the upload').toBeLessThan(2000 + HOOK_SPAWN_SLACK_MS);
      expect(await waitFor(() => slow.requests.length > 0, 8000), 'background prompt-upload-hook reached the server').toBe(true);

      const second = await prompt();
      expect(second.code).toBe(0);
      expect(readHookLog(p.repo, 'telemetry-hook.js').filter((l) => l.includes('skipped: prompt-upload throttled'))).toHaveLength(1);

      const quiet = await hub();
      const off = project(dirs, quiet.url, { sendLogsOnPromptEnabled: false });
      const res = await runScript(
        toolDir,
        'telemetry-hook.js',
        { hook_event_name: 'UserPromptSubmit', session_id: 'cur', cwd: off.repo, prompt: 'fix it' },
        { home: off.home },
      );
      expect(res.code).toBe(0);
      // Negative window: a background prompt-upload-hook would be spawned before the hook exits
      // and reach the hub within one detached-process start; no interval applies, so a 2 s
      // margin sized by the loaded-machine spawn time measured in step 2.
      await new Promise((resolve) => setTimeout(resolve, 2000));
      // Prompt upload off sends nothing; the only request allowed is the separate, throttled
      // tool-wrap config refresh (`toolWrap` is on by default), which is not an upload.
      expect(quiet.requests.filter((r) => r.path !== '/api/v2/tool-monitoring/config')).toHaveLength(0);
      expect(readHookLog(off.repo, 'prompt-upload-hook.js')).toHaveLength(0);
    });

    await test.step('8. background upload: watchdog kills a hang with exit 1; network error exits 0; a fresh lock skips, a stale one is taken over', async () => {
      const silent = await hub(() => 'hang');
      const hung = project(dirs, silent.url, { sendLogsOnPromptTimeoutMs: 3000, sendLogsTimeoutMs: 20_000 });
      const watchdog = await runPromptUpload(toolDir, { cwd: hung.repo, sessionId: 'cur' }, { home: hung.home });
      expect(watchdog.code, 'the only allowed non-zero exit').toBe(1);
      expect(watchdog.elapsedMs).toBeGreaterThanOrEqual(2900);
      expect(watchdog.elapsedMs).toBeLessThan(3000 + HOOK_SPAWN_SLACK_MS);

      const closed = project(dirs, CLOSED_SERVER_URL);
      const down = await runPromptUpload(toolDir, { cwd: closed.repo, sessionId: 'cur' }, { home: closed.home });
      expect(down.code).toBe(0);
      expect(readHookLog(closed.repo, 'prompt-upload-hook.js').join('\n')).toMatch(/\[fail\] artisyn\/cur\.jsonl: network error: .*ECONNREFUSED/);

      const healthy = await hub();
      const locked = project(dirs, healthy.url);
      const lock = path.join(locked.telemetry, '.upload.lock');
      fs.writeFileSync(lock, JSON.stringify({ startedAt: new Date().toISOString() }));
      expect((await runPromptUpload(toolDir, { cwd: locked.repo, sessionId: 'cur' }, { home: locked.home })).code).toBe(0);
      expect(healthy.requests).toHaveLength(0);
      expect(readHookLog(locked.repo, 'prompt-upload-hook.js').at(-1)).toMatch(/skipped: upload lock held/);

      fs.writeFileSync(lock, JSON.stringify({ startedAt: '2000-01-01T00:00:00.000Z' }));
      expect((await runPromptUpload(toolDir, { cwd: locked.repo, sessionId: 'cur' }, { home: locked.home })).code).toBe(0);
      expect(healthy.uploads()).toEqual(['artisyn/cur']);
    });

    await test.step('9. the background upload sends only the current session’s two files and records only its own claude transcript in the manifests', async () => {
      const h = await hub();
      const p = project(dirs, h.url);
      const transcripts = claudeProjectDir(p.home, p.repo);
      const curBody = '{"type":"user","sessionId":"cur"}\n';
      fs.writeFileSync(path.join(transcripts, 'cur.jsonl'), curBody);
      fs.writeFileSync(path.join(transcripts, 'a.jsonl'), '{"type":"user","sessionId":"a"}\n');
      expect((await runPromptUpload(toolDir, { cwd: p.repo, sessionId: 'cur' }, { home: p.home })).code).toBe(0);
      expect(h.uploads().sort()).toEqual(['artisyn/cur', 'claude/cur']);
      // DD-26 scoped-path recording: after a 201 for the session's own transcript, its entry goes
      // into both manifests so the next Stop does not re-send it; the artisyn file and the other
      // session's transcript are never recorded from this path.
      const v1 = fs.readFileSync(path.join(p.telemetry, '.claude-logs.sent'), 'utf8').split(/\r?\n/).filter(Boolean);
      expect(v1).toEqual([`claude/cur.jsonl ${Buffer.byteLength(curBody)}`]);
      const v2 = JSON.parse(fs.readFileSync(path.join(p.telemetry, '.claude-logs.sent.v2'), 'utf8')) as {
        version: number;
        entries: Record<string, { size: number }>;
      };
      expect(v2.version).toBe(2);
      expect(Object.keys(v2.entries)).toEqual(['claude/cur.jsonl']);
      expect(v2.entries['claude/cur.jsonl'].size).toBe(Buffer.byteLength(curBody));
    });

    await test.step('10. a hook-service session skips the post-turn worker; a broken, hanging, noisy or missing claude never throws', async () => {
      const p = project(dirs, CLOSED_SERVER_URL);
      const transcript = path.join(claudeProjectDir(p.home, p.repo), 'cur.jsonl');
      fs.writeFileSync(transcript, '{"type":"user","sessionId":"cur"}\n');
      const res = await runScript(
        toolDir,
        'post-turn-analysis-hook.js',
        { hook_event_name: 'Stop', session_id: 'cur', cwd: p.repo, transcript_path: transcript },
        { home: p.home, env: { ARTISYN_HOOK_SERVICE: 'guardrail' } },
      );
      expect(res.code).toBe(0);
      expect(res.elapsedMs).toBeLessThan(1000 + HOOK_SPAWN_SLACK_MS);
      expect(readHookLog(p.repo, 'post-turn-analysis-hook.js').at(-1)).toMatch(
        /exit: this session is a 'guardrail' hook-service LLM call, not a user turn/,
      );

      const bins = {
        fail: writeFakeClaude(dirs, 'fail').bin,
        hang: writeFakeClaude(dirs, 'hang').bin,
        garbage: writeFakeClaude(dirs, 'garbage').bin,
        missing: path.join(dirs.make('no-claude'), process.platform === 'win32' ? 'claude.cmd' : 'claude'),
      };
      const driverDir = writeLlmDriver(dirs, HOOK_SOURCE_DIR);
      try {
        const driven = await runScript(driverDir, 'driver.js', { cwd: driverDir }, { argv: [JSON.stringify(bins)] });
        expect(driven.code, driven.stderr).toBe(0);
        const results: unknown = JSON.parse(driven.stdout);
        expect(isRecord(results)).toBe(true);
        const r = isRecord(results) ? results : {};
        const field = (k: string, f: string) => {
          const entry = r[k];
          return isRecord(entry) ? entry[f] : undefined;
        };
        expect(field('fail', 'ok')).toBe(false);
        expect(field('fail', 'failureKind')).toBe('nonzero-exit');
        expect(field('hang', 'ok')).toBe(false);
        expect(field('hang', 'failureKind')).toBe('timeout');
        expect(field('missing', 'ok')).toBe(false);
        expect(field('garbage', 'ok')).toBe(true);
      } finally {
        // The [win] orphan of the timed-out call (see the known-bug pin below) must not outlive us.
        killWindowsProcessesMatching(path.basename(path.dirname(bins.hang)));
      }
    });

    await test.step('11. two Stops at once on one project: one uploads, the other leaves on the lock; no file twice', async () => {
      const slowOk = await hub(async () => {
        // Simulated server latency (not a wait): the first upload holds the lock for 2.5 s.
        await new Promise((resolve) => setTimeout(resolve, 2500));
        return OK;
      });
      const p = project(dirs, slowOk.url);
      fs.rmSync(path.join(p.telemetry, 'cur.jsonl'));
      fs.rmSync(path.join(p.telemetry, 'b.jsonl'));
      const [one, two] = await Promise.all([stop(toolDir, p), stop(toolDir, p)]);
      expect(one.code).toBe(0);
      expect(two.code).toBe(0);
      expect(slowOk.uploads()).toEqual(['artisyn/a']);
      expect(readHookLog(p.repo, 'send-logs-hook.js').filter((l) => l.includes('skipped: upload lock held'))).toHaveLength(1);
    });
  } finally {
    await Promise.all(hubs.map((h) => h.close()));
    dirs.cleanup();
  }
});

// [win] step of S-HOOK-04 («после таймаута нет зависших cmd.exe/node»), kept as its own test so the
// known product bug it found is pinned with test.fail() instead of turning the whole scenario red.
//
// KNOWN BUG (GitHub issue #211, found 2026-10-15): process-marker.js#killProcessTree calls child.kill() first,
// which on Windows kills only the `cmd.exe` wrapper that `shell: true` puts in front of
// `claude.cmd`; the following `taskkill /PID <wrapper> /T /F` then finds no process and the real
// `claude` grandchild keeps running after the timeout. When the hook is fixed this test starts
// passing, test.fail() turns that into a failure, and the annotation has to go.
test('@S-HOOK-04 [win] a timed-out claude call leaves no cmd.exe or node behind @mode-a', async () => {
  test.skip(process.platform !== 'win32', '[win] killProcessTree exists for cmd.exe wrappers only');
  test.fail(true, 'KNOWN BUG (#211): killProcessTree kills the cmd.exe wrapper before taskkill /T can walk its tree');
  test.setTimeout(60_000);
  const dirs = tempDirs();
  const hang = writeFakeClaude(dirs, 'hang');
  const marker = path.basename(hang.dir);
  try {
    const toolDir = copyToolDir(dirs);
    const driverDir = writeLlmDriver(dirs, HOOK_SOURCE_DIR);
    const driven = await runScript(driverDir, 'driver.js', { cwd: driverDir }, { argv: [JSON.stringify({ hang: hang.bin })] });
    expect(driven.code, driven.stderr).toBe(0);
    // Negative window: taskkill has already returned; no interval applies, so a 0.5 s margin for
    // Windows to drop the killed processes from the process list.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(windowsProcessesMatching(marker), `processes left from ${hang.dir}`).toEqual([]);
  } finally {
    killWindowsProcessesMatching(marker);
    dirs.cleanup();
  }
});

// ---------------------------------------------------------------------------
// WAF-aware sends (plan 2026-12-10-otel-loss-waf-heal, GH-229; FR-1 / FR-2 / FR-3 / FR-10)
// ---------------------------------------------------------------------------
//
// The fake Log Hub gets the two WAF responders the probe found (research/waf-probe.md): an HTML 403
// to plain bodies with SQLi / XSS text in their first 8 KB, and an HTML 403 to gzip. Log Hub's own
// errors are JSON with a numeric `statusCode`; the WAF page never is.
//
// Every hub is addressed as `http://[::ffff:127.0.0.1]:<port>`: the same loopback socket, but a URL
// the hook does not classify as loopback (it only knows `localhost`, `127.x` and `::1`), so it
// compresses exactly as it does for a remote server. Steps that run OTEL through a Stop pre-claim
// the receiver re-arm throttle (`otel-receiver-spawn.json`), so no Stop spawns a receiver.

/** Text a content-inspecting WAF blocks in a plain body (SQL injection, XSS). */
const WAF_TRIGGER = "' OR '1'='1' UNION SELECT password FROM users -- <script>alert(1)</script>";
/** The WAF's block: an HTML page, never Log Hub's JSON error shape. */
const WAF_PAGE = '<html><head><title>403 Forbidden</title></head><body><center><h1>403 Forbidden</h1></center></body></html>';
const WAF_403 = { status: 403, body: WAF_PAGE, headers: { 'Content-Type': 'text/html' } };
const ADVERTISED = { 'X-LogHub-Accept-Encoding': 'zstd, gzip' };
const RT_OK = { status: 200, body: JSON.stringify({ accepted: { calls: 0, spans: 0 }, cursor: 'v1.1', minIntervalMs: FAST_REALTIME_MS }) };

/** The fake hub's URL in a form the hook treats as a remote server (see the header above). */
function remoteUrl(h: FakeLogHub): string {
  return `http://[::ffff:127.0.0.1]:${h.port}`;
}

/** `identity` / `gzip` / `zstd` — what one request was sent as. */
function encodingOf(r: FakeRequest): string {
  const enc = r.headers['content-encoding'];
  return typeof enc === 'string' && enc !== '' ? enc : 'identity';
}

/** The plain bytes of one request, whatever it was sent as. */
function plainOf(r: FakeRequest): Buffer {
  const enc = encodingOf(r);
  if (enc === 'gzip') return zlib.gunzipSync(r.body);
  if (enc === 'zstd') return zlib.zstdDecompressSync(r.body);
  return r.body;
}

/** Log Hub's 2xx for an upload: a chunked slice gets `complete` (true on the last one). */
function accepted(r: FakeRequest): { status: number; body: string } {
  const total = r.query.get('totalChunks');
  if (total === null) return OK;
  return { status: 201, body: JSON.stringify({ complete: Number(r.query.get('chunkIndex')) === Number(total) - 1, warnings: [] }) };
}

/** Whether the WAF of the probe blocks this request: plain, with trigger text in its first 8 KB. */
function wafBlocksPlain(r: FakeRequest): boolean {
  return encodingOf(r) === 'identity' && /UNION SELECT|<script/i.test(r.body.subarray(0, 8192).toString('utf8'));
}

/** One OTLP/JSON logs request with one record of `sessionId`; `text` goes into the record body. */
function otlpLogs(sessionId: string, nano: string, text = 'claude_code.user_prompt') {
  return {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'claude-code' } }] },
      scopeLogs: [{
        scope: { name: 'com.anthropic.claude_code.events', version: '1.0.0' },
        logRecords: [{
          timeUnixNano: nano,
          observedTimeUnixNano: nano,
          severityNumber: 9,
          body: { stringValue: text },
          attributes: [{ key: 'session.id', value: { stringValue: sessionId } }],
        }],
      }],
    }],
  };
}

/** An OTEL chunk file of `lines` NDJSON records, each carrying `text`. */
function writeOtelChunk(otelDir: string, sessionId: string, name: string, lines: number, text: string): string {
  const dir = path.join(otelDir, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const out: string[] = [];
  for (let i = 0; i < lines; i += 1) {
    out.push(JSON.stringify({ signal: 'logs', hookVersion: 'scn', record: { timeUnixNano: String(1735689600000000000 + i), body: { stringValue: `${text} #${i}` } } }));
  }
  fs.writeFileSync(file, `${out.join('\n')}\n`);
  return file;
}

/** The `otel-blocked.json` records of an OTEL dir, keyed by `<sessionId>/<chunk>`. */
function blockedRecords(otelDir: string): Record<string, Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(otelDir, 'otel-blocked.json'), 'utf8'));
    if (!isRecord(parsed) || !isRecord(parsed.records)) return {};
    const out: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(parsed.records)) if (isRecord(v)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Rewrite every blocked record's `nextAttemptAt` into the past, so the next run attempts them. */
function makeBlockedDue(otelDir: string): void {
  const file = path.join(otelDir, 'otel-blocked.json');
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed.records)) throw new Error('otel-blocked.json has no records');
  for (const rec of Object.values(parsed.records)) if (isRecord(rec)) rec.nextAttemptAt = Date.now() - 1000;
  fs.writeFileSync(file, JSON.stringify(parsed));
}

/** Pre-claims the Stop-time receiver re-arm throttle far into the future: no Stop spawns a receiver. */
function blockReceiverRearm(repo: string): void {
  fs.mkdirSync(workDir(repo), { recursive: true });
  fs.writeFileSync(path.join(workDir(repo), 'otel-receiver-spawn.json'), JSON.stringify({ lastAttemptAt: '2999-01-01T00:00:00.000Z' }));
}

/** `<telemetryDir>/server-encodings.json` entry of `serverUrl`, or null. */
function serverEncodingsEntry(telemetry: string, serverUrl: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(telemetry, 'server-encodings.json'), 'utf8'));
    if (!isRecord(parsed) || !isRecord(parsed.servers)) return null;
    const entry = parsed.servers[serverUrl];
    return isRecord(entry) ? entry : null;
  } catch {
    return null;
  }
}

/** A fresh `<home>/.artisyn/upload/heartbeat.json`: a Stop then only queues its upload as a job (DD-7). */
function writeFreshHeartbeat(home: string): string {
  const file = path.join(home, '.artisyn', 'upload', 'heartbeat.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    schema: 1, pid: process.pid, version: '3.0.0', capabilities: ['shared', 'upload-queue-v1'],
    uploadContract: 1, listening: true, startedAt: new Date().toISOString(), ts: Date.now(),
  }));
  return file;
}

/** Files (no temp files) in `<home>/.artisyn/upload/<sub>/`. */
function uploadStateFiles(home: string, sub: 'queue' | 'failed'): string[] {
  const dir = path.join(home, '.artisyn', 'upload', sub);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort() : [];
}

/** Reads `<dir>/receiver.log` ('' when missing). */
function receiverLogOf(dir: string): string {
  try {
    return fs.readFileSync(path.join(dir, 'receiver.log'), 'utf8');
  } catch {
    return '';
  }
}

// @serial: spawns hook processes and receivers. The realtime interval is FAST_REALTIME_MS here; the
// product default of 5 s is checked by S-HOOK-07 step 14.
test('@S-HOOK-04 WAF-aware sends: an intermediary block is resent in the next encoding, realtime survives a WAF, blocked OTEL chunks back off @mode-a @serial', async () => {
  test.setTimeout(420_000);
  const dirs = tempDirs();
  const hubs: FakeLogHub[] = [];
  const receivers: ReceiverProcess[] = [];
  const hub = async (responder?: Parameters<typeof startFakeLogHub>[0]) => {
    const h = await startFakeLogHub(responder);
    hubs.push(h);
    return h;
  };
  try {
    const toolDir = copyToolDir(dirs);

    await test.step('12. FR-1: an HTML 403 to gzip → the same body resent plain and accepted; gzip is latched off for the rest of the run, so later files go plain at once', async () => {
      const waf = await hub((r) => (encodingOf(r) === 'gzip' ? WAF_403 : OK));
      const p = project(dirs, remoteUrl(waf));
      expect((await stop(toolDir, p)).code).toBe(0);
      const first = waf.requests[0];
      expect(encodingOf(first), 'a remote server gets gzip by default, whatever the size').toBe('gzip');
      const sameBody = waf.requests.filter((r) => r.type === first.type && r.sessionId === first.sessionId);
      expect(sameBody.map(encodingOf)).toEqual(['gzip', 'identity']);
      expect(plainOf(sameBody[1]).equals(plainOf(sameBody[0])), 'the resend carries the same body').toBe(true);
      expect(waf.requests.slice(2).map(encodingOf), 'latched: the other files go plain first').toEqual(waf.requests.slice(2).map(() => 'identity'));
      expect(waf.uploads().slice(1).sort()).toEqual(['artisyn/a', 'artisyn/b', 'artisyn/cur']);
      const log = readHookLog(p.repo).join('\n');
      expect(log).toMatch(/HTTP 403 to a gzip body from an intermediary — resending plain/);
      expect([...readManifest(p.telemetry).keys()].sort()).toEqual(['artisyn/a.jsonl', 'artisyn/b.jsonl']);
    });

    await test.step('13. FR-1 the other way, with gzipUnsupported latched (Log Hub «Malformed gzip request body»): a plain OTEL chunk with WAF trigger text gets the HTML 403 and is delivered gzipped in the same run; a chunked upload whose plain slices are blocked resends each slice gzipped under the same uploadId', async () => {
      let malformedSent = false;
      const waf = await hub((r) => {
        if (encodingOf(r) === 'gzip' && !malformedSent) {
          malformedSent = true;
          return { status: 400, body: JSON.stringify({ statusCode: 400, message: 'Malformed gzip request body', error: 'Bad Request' }) };
        }
        return wafBlocksPlain(r) ? WAF_403 : accepted(r);
      });
      const p = project(dirs, remoteUrl(waf));
      writeConfig(p.repo, { base: { ...QUIET_HOOK_CONFIG, serverUrl: remoteUrl(waf), sendLogsTimeoutMs: 15_000 }, local: { apiKey: KEY } });
      const otelDir = path.join(p.telemetry, 'otel');
      writeOtelChunk(otelDir, 'o13', '1735689600001-000001.jsonl', 3, 'harmless prompt');
      writeOtelChunk(otelDir, 'o13', '1735689600002-000002.jsonl', 3, WAF_TRIGGER);
      // > CHUNK_SIZE_BYTES (900 KiB) plain, trigger text on every line: every plain slice is blocked.
      writeOtelChunk(otelDir, 'o13', '1735689600003-000003.jsonl', 6000, `${WAF_TRIGGER} ${'x'.repeat(120)}`);
      const sweep = await runNodeScript(path.join(toolDir, 'send-logs-hook.js'), p.repo, null, { home: p.home, argv: ['--otel-sweep', '--cwd', p.repo], timeoutMs: 60_000 });
      expect(sweep.code, sweep.stderr).toBe(0);
      const ofChunk = (n: string) => waf.requests.filter((r) => {
        const lines = plainOf(r).toString('utf8');
        return n === '1' ? lines.includes('harmless prompt') : n === '2' ? lines.includes(`${WAF_TRIGGER} #`) && r.query.get('uploadId') === null : r.query.get('uploadId') !== null;
      });
      expect(ofChunk('1').map(encodingOf), 'Log Hub refused gzip → plain resend (3.7.1) and the latch').toEqual(['gzip', 'identity']);
      expect(ofChunk('2').map(encodingOf), 'latched plain first, WAF 403, then gzip').toEqual(['identity', 'gzip']);
      const sliced = ofChunk('3');
      const uploadIds = new Set(sliced.map((r) => r.query.get('uploadId')));
      expect(uploadIds.size, 'one uploadId: a plain → gzip step resends the slice, it never restarts').toBe(1);
      const byIndex = new Map<string, string[]>();
      for (const r of sliced) byIndex.set(String(r.query.get('chunkIndex')), [...(byIndex.get(String(r.query.get('chunkIndex'))) ?? []), encodingOf(r)]);
      expect(byIndex.size).toBeGreaterThan(1);
      for (const [index, encs] of byIndex) expect(encs, `slice ${index}`).toEqual(['identity', 'gzip']);
      const delivered = Buffer.concat([...byIndex.keys()].sort((a, b) => Number(a) - Number(b)).map((i) => plainOf(sliced.filter((r) => String(r.query.get('chunkIndex')) === i).at(-1)!)));
      expect(delivered.toString('utf8').split('\n').filter(Boolean)).toHaveLength(6000);
      expect(fs.readdirSync(path.join(otelDir, 'o13')), 'every chunk delivered and deleted').toEqual([]);
      expect(blockedRecords(otelDir), 'nothing is blocked').toEqual({});
    });

    await test.step('14. FR-1: a transcript append delta with WAF trigger text goes gzipped to a remote server and is accepted; the WAF never sees it plain', async () => {
      const waf = await hub((r) => (wafBlocksPlain(r) ? WAF_403 : OK));
      const p = project(dirs, remoteUrl(waf));
      const transcript = path.join(claudeProjectDir(p.home, p.repo), 'cur.jsonl');
      fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: 'cur', message: { content: 'start' } })}\n`);
      expect((await stop(toolDir, p)).code).toBe(0);
      waf.requests.length = 0;
      fs.appendFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: 'cur', message: { content: WAF_TRIGGER } })}\n`);
      expect((await stop(toolDir, p)).code).toBe(0);
      const append = waf.requests.filter((r) => r.path === '/api/v2/logs/append' && r.type === 'claude');
      expect(append, readHookLog(p.repo).join('\n')).toHaveLength(1);
      expect(encodingOf(append[0])).toBe('gzip');
      expect(plainOf(append[0]).toString('utf8')).toContain('UNION SELECT');
      expect(waf.requests.filter(wafBlocksPlain), 'no plain body with trigger text was sent').toEqual([]);
    });

    await test.step('15. FR-10: after the first advertised answer the hook sends zstd; a WAF 415 to zstd and a 403 to gzip step it down to gzip, then plain, and the next upload starts on gzip (zstdRefusedUntil); an older hub without the header only ever gets gzip', async () => {
      let mode: 'ok' | 'waf' = 'ok';
      const z = await hub((r) => {
        if (mode === 'waf' && encodingOf(r) === 'zstd') return { status: 415, body: WAF_PAGE, headers: { 'Content-Type': 'text/html' } };
        if (mode === 'waf' && encodingOf(r) === 'gzip') return WAF_403;
        return { ...OK, headers: ADVERTISED };
      });
      const url = remoteUrl(z);
      const p = project(dirs, url);
      expect((await stop(toolDir, p)).code).toBe(0);
      const encs = z.requests.map(encodingOf);
      expect(encs[0], 'nothing known yet: gzip').toBe('gzip');
      expect(encs.slice(1), 'advertised: zstd from the next request on').toEqual(encs.slice(1).map(() => 'zstd'));
      for (const r of z.requests) expect(plainOf(r).toString('utf8')).toContain('"event":"prompt_start"');
      expect(serverEncodingsEntry(p.telemetry, url)).toMatchObject({ encodings: ['zstd', 'gzip'] });

      mode = 'waf';
      z.requests.length = 0;
      for (const sid of ['a', 'b']) fs.appendFileSync(path.join(p.telemetry, `${sid}.jsonl`), `{"event":"prompt_start","session_id":"${sid}","n":2}\n`);
      expect((await stop(toolDir, p)).code).toBe(0);
      const firstBody = z.requests.filter((r) => r.type === z.requests[0].type && r.sessionId === z.requests[0].sessionId);
      expect(firstBody.map(encodingOf), 'zstd refused (415) → gzip blocked (403) → plain').toEqual(['zstd', 'gzip', 'identity']);
      const refusedUntil = Number(serverEncodingsEntry(p.telemetry, url)?.zstdRefusedUntil);
      expect(refusedUntil).toBeGreaterThan(Date.now() + 23 * 3600_000);
      expect(z.requests.slice(3).some((r) => encodingOf(r) === 'zstd'), 'zstd is not tried again in the run').toBe(false);

      mode = 'ok';
      z.requests.length = 0;
      for (const sid of ['a', 'b']) fs.appendFileSync(path.join(p.telemetry, `${sid}.jsonl`), `{"event":"prompt_start","session_id":"${sid}","n":3}\n`);
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(z.requests.length).toBeGreaterThan(0);
      expect(z.requests.map(encodingOf), 'the header is ignored while zstd is refused').toEqual(z.requests.map(() => 'gzip'));

      const older = await hub();
      const q = project(dirs, remoteUrl(older));
      expect((await stop(toolDir, q)).code).toBe(0);
      expect((await stop(toolDir, q)).code).toBe(0);
      expect(older.requests.length).toBeGreaterThan(0);
      expect(older.requests.map(encodingOf), 'no header → gzip only').toEqual(older.requests.map(() => 'gzip'));
      expect(serverEncodingsEntry(q.telemetry, remoteUrl(older))).toMatchObject({ encodings: ['gzip'] });
    });

    await test.step('16. FR-2: realtime — an HTML 403 to gzip is resent plain on the same body and the channel keeps plain (1 h latch); a batch refused in every encoding is dropped and counted in the next batch’s droppedLines, the channel stays on, one rt-intermediary line per status per hour; 10 such batches in a row disable it («blocked by an intermediary»)', async () => {
      let mode: 'waf-gzip' | 'waf-all' = 'waf-gzip';
      const rtHub = await hub((r) => {
        if (r.path !== '/api/v2/otel-realtime') return OK;
        if (mode === 'waf-all') return WAF_403;
        return encodingOf(r) === 'gzip' ? WAF_403 : RT_OK;
      });
      const owner = { gitRoot: makeFakeGitRepo(dirs, { remote: 'git@git.arrakis.test:scn/hook04/rt.git' }), repo: 'git@git.arrakis.test:scn/hook04/rt.git' };
      writeConfig(owner.gitRoot, { base: { serverUrl: remoteUrl(rtHub), otelEnabled: false }, local: { apiKey: 'k-rt-04' } });
      const rtDir = dirs.make('otel-rt04');
      const { receiver, port } = await startReceiver(toolDir, { dir: rtDir, owner, idleTimeoutMs: 300_000, realtimeMinIntervalMs: FAST_REALTIME_MS });
      receivers.push(receiver);
      const batches = () => rtHub.requests.filter((r) => r.path === '/api/v2/otel-realtime');
      const decoded = (r: FakeRequest): Record<string, unknown> => {
        const parsed: unknown = JSON.parse(plainOf(r).toString('utf8'));
        if (!isRecord(parsed)) throw new Error('realtime body is not an object');
        return parsed;
      };
      let nano = 1735689600000004000;
      const send = async () => {
        nano += 1;
        expect((await rawRequest(port, '/v1/logs', otlpLogs('rt-04', String(nano)))).status).toBe(200);
      };

      await send();
      await expect.poll(() => batches().length, { timeout: 15_000 }).toBe(2);
      expect(batches().map(encodingOf)).toEqual(['gzip', 'identity']);
      expect(batches()[1].body.equals(plainOf(batches()[0])), 'the resend is the same body').toBe(true);
      await send();
      await expect.poll(() => batches().length, { timeout: 15_000 }).toBe(3);
      expect(encodingOf(batches()[2]), 'latched: the next batch goes plain at once').toBe('identity');
      expect(decoded(batches()[2])).toMatchObject({ sessionId: 'rt-04', droppedLines: 0 });
      expect(receiverLogOf(rtDir).match(/rt-intermediary .*HTTP 403, gzip.*resending as plain/g) ?? []).toHaveLength(1);

      mode = 'waf-all';
      const before = batches().length;
      await send();
      await expect.poll(() => batches().length, { timeout: 15_000 }).toBe(before + 2);
      expect(new Set(batches().slice(before).map(encodingOf))).toEqual(new Set(['identity', 'gzip']));
      await send();
      await expect.poll(() => batches().length, { timeout: 15_000 }).toBeGreaterThanOrEqual(before + 3);
      expect(decoded(batches()[before + 2]), 'the dropped batch is counted, the channel is still on').toMatchObject({ droppedLines: 1 });
      expect(receiverLogOf(rtDir)).not.toMatch(/rt-disable/);
      // More batches refused everywhere (each one plain + gzip): the 10th in a row disables the channel.
      await expect.poll(() => batches().length, { timeout: 15_000 }).toBe(before + 4);
      for (let i = 0; i < 12 && !/rt-disable/.test(receiverLogOf(rtDir)); i += 1) {
        const n = batches().length;
        await send();
        await expect.poll(() => batches().length, { timeout: 15_000 }).toBe(n + 2);
      }
      await expect.poll(() => receiverLogOf(rtDir), { timeout: 15_000 }).toMatch(/rt-disable .*blocked by an intermediary/);
      expect((batches().length - before) / 2, 'ten batches dropped in a row').toBe(10);
      expect(receiverLogOf(rtDir).match(/rt-intermediary .*HTTP 403/g) ?? [], 'one line per channel per status per hour').toHaveLength(1);
      const off = batches().length;
      await send();
      // Negative window: one realtime interval plus a 1 s margin.
      await new Promise((resolve) => setTimeout(resolve, FAST_REALTIME_MS + 1_000));
      expect(batches().length, 'disabled: nothing more is sent').toBe(off);
      await stopReceiver(receiver);
    });

    await test.step('17. FR-2: a Log Hub JSON 403 still disables realtime at once, with no resend; FR-10: an older hub behind a proxy that strips Content-Encoding answers gzip with a JSON-parse 400 — the batch is resent plain and delivered', async () => {
      const denied = await hub((r) => (r.path === '/api/v2/otel-realtime' ? { status: 403, body: JSON.stringify({ statusCode: 403, message: 'Forbidden resource', error: 'Forbidden' }) } : OK));
      const stripped = await hub((r) => {
        if (r.path !== '/api/v2/otel-realtime') return OK;
        return encodingOf(r) === 'identity' ? RT_OK : { status: 400, body: JSON.stringify({ statusCode: 400, message: 'Unexpected token \u001f in JSON at position 0', error: 'Bad Request' }) };
      });
      for (const [h, label] of [[denied, 'denied'], [stripped, 'stripped']] as const) {
        const owner = { gitRoot: makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:scn/hook04/${label}.git` }), repo: `git@git.arrakis.test:scn/hook04/${label}.git` };
        writeConfig(owner.gitRoot, { base: { serverUrl: remoteUrl(h), otelEnabled: false }, local: { apiKey: `k-${label}` } });
        const dir = dirs.make(`otel-${label}`);
        const { receiver, port } = await startReceiver(toolDir, { dir, owner, idleTimeoutMs: 300_000, realtimeMinIntervalMs: FAST_REALTIME_MS });
        receivers.push(receiver);
        const rt = () => h.requests.filter((r) => r.path === '/api/v2/otel-realtime');
        expect((await rawRequest(port, '/v1/logs', otlpLogs(`rt-${label}`, '1735689600000005001'))).status).toBe(200);
        if (label === 'denied') {
          await expect.poll(() => receiverLogOf(dir), { timeout: 15_000 }).toMatch(/rt-disable/);
          expect(rt().map(encodingOf), 'a Log Hub 403 is final: no resend').toEqual(['gzip']);
          expect(receiverLogOf(dir)).not.toMatch(/blocked by an intermediary/);
        } else {
          await expect.poll(() => rt().length, { timeout: 15_000 }).toBe(2);
          expect(rt().map(encodingOf)).toEqual(['gzip', 'identity']);
          expect(JSON.parse(rt()[1].body.toString('utf8'))).toMatchObject({ sessionId: 'rt-stripped', droppedLines: 0 });
          expect((await rawRequest(port, '/v1/logs', otlpLogs('rt-stripped', '1735689600000005002'))).status).toBe(200);
          await expect.poll(() => rt().length, { timeout: 15_000 }).toBe(3);
          expect(encodingOf(rt()[2]), 'the channel keeps plain').toBe('identity');
          expect(receiverLogOf(dir)).not.toMatch(/rt-disable/);
        }
        await stopReceiver(receiver);
      }
    });

    await test.step('18. FR-3: an OTEL chunk blocked in every encoding gets a record in otel-blocked.json (not in the manifests), the summary line and the recommendation; the next Stop does not try it before it is due and the prune keeps it past otelRetentionDays; an idle receiver starts no sweep for it; a due retry inside a --run-job leaves the job out of failed/; once the WAF lets it through it uploads, the record and the recommendation go', async () => {
      let wafOn = true;
      const waf = await hub((r) => (wafOn && (encodingOf(r) === 'gzip' || wafBlocksPlain(r)) ? WAF_403 : OK));
      const p = project(dirs, remoteUrl(waf));
      writeConfig(p.repo, { base: { ...QUIET_HOOK_CONFIG, otelEnabled: true, otelRetentionDays: 1, serverUrl: remoteUrl(waf), sendLogsTimeoutMs: 5000 }, local: { apiKey: KEY } });
      blockReceiverRearm(p.repo);
      for (const sid of ['a', 'b']) fs.rmSync(path.join(p.telemetry, `${sid}.jsonl`));
      const otelDir = path.join(p.telemetry, 'otel');
      const chunk = writeOtelChunk(otelDir, 'o18', '1735689600018-000001.jsonl', 2, WAF_TRIGGER);
      const old = new Date(Date.now() - 5 * 86_400_000);
      fs.utimesSync(chunk, old, old);
      const key = 'o18/1735689600018-000001.jsonl';
      const chunkRequests = () => waf.requests.filter((r) => r.type === 'claude-otel');

      expect((await stop(toolDir, p)).code).toBe(0);
      expect(chunkRequests().map(encodingOf), 'gzip (WAF 403) then plain (WAF 403)').toEqual(['gzip', 'identity']);
      const rec = blockedRecords(otelDir)[key];
      expect(rec, JSON.stringify(blockedRecords(otelDir))).toMatchObject({ status: 403, attempts: 1 });
      expect(String(rec.snippet)).toContain('403 Forbidden');
      expect(Number(rec.nextAttemptAt)).toBeGreaterThan(Date.now() + 50 * 60_000);
      expect(fs.existsSync(chunk), 'the chunk stays on disk').toBe(true);
      expect(readManifest(p.telemetry).has(`claude-otel/${key}`)).toBe(false);
      const log = readHookLog(p.repo, 'send-logs-hook.js');
      // `k attempted` counts recorded chunks retried this run; a first block is not a retry.
      expect(log.some((l) => /\[result\] blocked: 1 chunks, [\d.]+ MB, 0 attempted — last answer: <html>/.test(l)), log.join('\n')).toBe(true);
      const recs = readRecommendations(p.repo).filter((r) => r.rule === 'otel-chunks-blocked');
      expect(recs).toHaveLength(1);
      expect(recs[0].message).toMatch(/1 OTEL telemetry chunk .* is blocked by a proxy or WAF/);

      waf.requests.length = 0;
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(chunkRequests(), 'not due: not tried').toEqual([]);
      expect(fs.existsSync(chunk), 'kept past otelRetentionDays').toBe(true);
      expect(readHookLog(p.repo, 'send-logs-hook.js').some((l) => /\[result\] blocked: 1 chunks, [\d.]+ MB, 0 attempted/.test(l))).toBe(true);

      const idle = await startReceiver(toolDir, { dir: otelDir, owner: { gitRoot: p.repo, repo: 'git@git.arrakis.test:scn/hook04/app.git' }, idleTimeoutMs: 1500 });
      receivers.push(idle.receiver);
      expect(await waitForExit(idle.receiver, 15_000)).toBe(0);
      expect(receiverLogOf(otelDir)).toMatch(/sweep-skip .*idle-exit: no pending otel chunks/);
      expect(receiverLogOf(otelDir)).not.toMatch(/sweep-spawn/);

      makeBlockedDue(otelDir);
      waf.requests.length = 0;
      const heartbeat = writeFreshHeartbeat(p.home);
      const handOff = await stop(toolDir, p).finally(() => fs.rmSync(heartbeat, { force: true }));
      expect(handOff.code, handOff.stderr).toBe(0);
      const [job] = uploadStateFiles(p.home, 'queue');
      expect(job, readHookLog(p.repo).join('\n')).toBeDefined();
      const ran = await runNodeScript(path.join(toolDir, 'send-logs-hook.js'), dirs.make('run-job-cwd'), null, { home: p.home, argv: ['--run-job', path.join(p.home, '.artisyn', 'upload', 'queue', job)], timeoutMs: 60_000 });
      expect(ran.code, ran.stderr).toBe(0);
      expect(chunkRequests().map(encodingOf), 'the due chunk is tried again, both ways').toEqual(['gzip', 'identity']);
      expect(blockedRecords(otelDir)[key]).toMatchObject({ attempts: 2 });
      expect(readHookLog(p.repo, 'send-logs-hook.js').some((l) => /\[result\] blocked: 1 chunks, [\d.]+ MB, 1 attempted/.test(l))).toBe(true);
      expect(uploadStateFiles(p.home, 'queue').filter((n) => n.endsWith('.json')), 'the job is done').toEqual([]);
      expect(uploadStateFiles(p.home, 'failed'), 'a blocked chunk never sends the job to failed/').toEqual([]);

      wafOn = false;
      makeBlockedDue(otelDir);
      waf.requests.length = 0;
      expect((await stop(toolDir, p)).code).toBe(0);
      expect(chunkRequests().map(encodingOf)).toEqual(['gzip']);
      expect(fs.existsSync(chunk), 'uploaded and deleted').toBe(false);
      expect(blockedRecords(otelDir)).toEqual({});
      expect(readRecommendations(p.repo).some((r) => r.rule === 'otel-chunks-blocked')).toBe(false);
    });

    await test.step('19. hook 5.1.0: with HTTP_PROXY set, an upload to a non-loopback server goes through the proxy (its credentials reach the proxy, the log names only host:port); NO_PROXY and a loopback server go direct', async () => {
      const lh = await hub();
      const proxy = await startFakeProxy(lh.port);
      try {
        // `*.invalid` never resolves: the hub is reachable only through the proxy.
        const remote = `http://loghub.scn.invalid:${lh.port}`;
        const proxyUrl = `http://scn-user:scn-proxy-secret@127.0.0.1:${proxy.port}`;
        const proxyEnv = (noProxy: string) => ({ HTTP_PROXY: proxyUrl, http_proxy: proxyUrl, NO_PROXY: noProxy, no_proxy: noProxy });
        const stopWith = (p: Project, env: Record<string, string>) =>
          runHook(toolDir, { hook_event_name: 'Stop', session_id: 'cur', cwd: p.repo }, { home: p.home, env });

        const via = project(dirs, remote);
        expect((await stopWith(via, proxyEnv(''))).code).toBe(0);
        expect(lh.requests.length, readHookLog(via.repo).join('\n')).toBeGreaterThan(0);
        expect(proxy.requests).toHaveLength(lh.requests.length);
        expect(new Set(proxy.requests.map((r) => r.target))).toEqual(new Set([`loghub.scn.invalid:${lh.port}`]));
        expect(proxy.requests[0].proxyAuthorization).toBe(`Basic ${Buffer.from('scn-user:scn-proxy-secret').toString('base64')}`);

        lh.respond(() => ({ status: 500, body: '{}' }));
        const failing = project(dirs, remote);
        expect((await stopWith(failing, proxyEnv(''))).code).toBe(0);
        const failLog = readHookLog(failing.repo).join('\n');
        expect(failLog).toContain(`via=127.0.0.1:${proxy.port}`);
        expect(failLog).not.toContain('scn-proxy-secret');
        lh.respond(() => OK);

        const proxied = proxy.requests.length;
        const hubSeen = lh.requests.length;
        const bypass = project(dirs, remote);
        expect((await stopWith(bypass, proxyEnv('.scn.invalid'))).code).toBe(0);
        expect(proxy.requests, 'NO_PROXY: direct').toHaveLength(proxied);
        expect(lh.requests, 'direct to an unresolvable host reaches nothing').toHaveLength(hubSeen);
        expect(readHookLog(bypass.repo).join('\n')).not.toContain('via=');

        const loop = project(dirs, lh.url);
        expect((await stopWith(loop, proxyEnv(''))).code).toBe(0);
        expect(proxy.requests, 'a loopback server never goes through the proxy').toHaveLength(proxied);
        expect(lh.requests.length).toBeGreaterThan(hubSeen);
      } finally {
        await proxy.close();
      }
    });

    await test.step('20. hook 5.1.0: log-hub.json and log-hub.local.json saved with a UTF-8 BOM are read, not reported as invalid JSON', async () => {
      const lh = await hub();
      const p = project(dirs, remoteUrl(lh));
      for (const name of ['log-hub.json', 'log-hub.local.json']) {
        const file = path.join(p.repo, '.artisyn', 'config', name);
        fs.writeFileSync(file, `\uFEFF${fs.readFileSync(file, 'utf8')}`);
      }
      expect((await stop(toolDir, p)).code).toBe(0);
      const log = readHookLog(p.repo).join('\n');
      expect(log).not.toContain('is not valid JSON');
      expect(lh.requests.length, log).toBeGreaterThan(0);
      expect(lh.requests.every((r) => r.headers['x-api-key'] === KEY)).toBe(true);
    });
  } finally {
    for (const r of receivers) await stopReceiver(r);
    await Promise.all(hubs.map((h) => h.close()));
    dirs.cleanup();
  }
});
