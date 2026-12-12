// S-HOOK-09. The main end-to-end scenario: the installed hook, the real server, the session in
// the UI (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-HOOK-09; layer
// UI+API; no mode in the design → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// The hook is the BUILT plugin, not the source: the plugin archive is taken from the stand's own
// `GET /static/artisyn-hooks-installer.tgz` and extracted over a throwaway project, and every hook
// runs exactly as its `hooks/hooks.json` registers it (`node ${CLAUDE_PLUGIN_ROOT}/scripts/…`). A
// fake `claude` heads PATH, so the post-turn worker the Stop hook spawns can never reach a real one.
//
// Code facts that differ from the design text:
//   - the installer's own steps (config conversion, settings merge, `claude plugin` activation)
//     are S-INST-01's; here the project config is written directly (`writeStandConfig`);
//   - the guardrail PreToolUse hook was removed in 2.19.0; since 2.27.0 the plugin registers
//     exactly one PreToolUse entry again — matcher `PowerShell`, `tool-wrap-powershell.js` (the
//     Tools/MCP PowerShell wrapper, 2026-06-19-mcp-invocation-log-tab DD-14) — so the design's
//     «PreToolUse Read» step asserts that no Read (or any other non-PowerShell) PreToolUse exists;
//   - a project agent is `.claude/agents/<name>/AGENT.md`. The server keeps skills, MCP servers and
//     MCP tools in `harness_elements` (the Harness Usage report), but no agents: the agent is
//     checked in the stored artisyn log's `agent-definitions` event;
//   - the hook-status of a Stop is assembled before that run's server warnings arrive, so a
//     recommendation reaches the server one Stop after the hook records it, and leaves it one Stop
//     after the hook drops it (step 11 runs two Stops each way);
//   - FR-28 (2026-12-04 public-deploy-hardening): `?v=` no longer writes `latest-hook-version.json`;
//     the latest version is the bundled `installer-version.json` only, and a stale file is ignored
//     (step 8 writes one and removes it again);
//   - the «no visible window» check is the design's single grep step: no `.vbs` in the plugin,
//     `windowsHide: true` in its launcher, and no `artisyn-hidden-launch-*` file in TEMP.
//
// Removed by the scenario audit 2026-12-08 as covered elsewhere: step 10 (another user sees
// neither the repository nor its hook state — S-HSTATE-03 step 3) and step 12 (public model
// prices — S-COST-03 step 1).
//
// Upload skip (hook 3.2.0, 2026-11-23-session-logs-streaming DD-26): step 5 also checks the current
// session's artisyn goes out on every Stop while the unchanged transcript does not; step 5d that a
// transcript SessionEnd sent is recorded in both manifests, so the next Stop skips it. Sent uploads
// are counted by `upload_queue_measurements` rows — a processed queue row is deleted.
//
// OKF v0.3 support (hook 3.1.0, 2026-11-19): the KB index starts with a 1 KB `description` before
// `okf_version` (detected only with the 8 KB front-matter window); step 4b checks the stored bundle
// fields (`okfVersion` / `title` / `description` capped at 200 chars) and per-file `meta`, and the
// 4-element `[mtimeMs, size, sha256, meta]` entries of `okf-state.json`; step 5 that an unchanged
// run leaves `okf-state.json` untouched; step 5b that a legacy 3-element entry is refilled once.
//
// Receiver registry without the API key (hook 4.1.0, 2026-12-10, FR-6 / FR-8): step 1b checks the
// built plugin's `timeout: 120` on the SessionStart / UserPromptSubmit entries and that step 1's
// SessionStart self-healed a previously installed repo with the two `Read` deny rules in
// `.claude/settings.local.json` even though the per-user steps failed; step 14 the subdirectory and
// linked-worktree launch dirs, a launch dir outside the installed root (nothing created), a broken
// `settings.local.json` (left byte for byte, one warning) and that no backup, `.gitignore` or
// `info/exclude` change is made.
//
// Session anchor (hook 4.3.0, 2026-12-10-hook-mixed-repo-anchor): step 15 runs a session launched
// in the installed repo whose later events carry a sibling repo as their cwd (`CLAUDE_PROJECT_DIR`
// = the launch dir) in its own bootstrapped home — register, jobs, transcript, sub-agent and OTEL
// data all go to the launch repo (AC-1…AC-4, AC-6); step 14 checks that a worktree launch that
// moves keeps its worktree git block and that staying sessions write what they wrote before (AC-5).
//
// Replaces:
//   - server/test/hook-state.e2e-spec.ts (11)
//   - tests/e2e/hook-state.spec.ts (2)
//   - server/test/logs-hook-status.e2e-spec.ts (5)
//   - server/src/logs/hook-state.service.spec.ts (2)
//   - hook/.claude/telemetry_tool/__tests__/send-logs-hook.test.js — harness, MCP probe, context prepends (≈ 15)
//   - hook/.claude/telemetry_tool/__tests__/skill-catalog.test.js (12, through the result on the server)
//   - hook/.claude/telemetry_tool/__tests__/no-visible-window.test.js, spawn-hidden.test.js (7 → one grep step)
//   - server/test/installer.e2e-spec.ts — `?v=` baseline (4)
//   - server/test/model-pricing.e2e-spec.ts — public access (1)
//   - client/src/viewer/__tests__/components/HookStatePage.test.tsx — status card, log tail (part)
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Pool } from 'pg';
import { test, expect } from '../fixtures';
import type { ScenarioUser } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import {
  claudeProjectDir,
  freeLoopbackPort,
  installBuiltPlugin,
  isRecord,
  makeFakeGitRepo,
  makeFakeHome,
  normalizePath,
  pathWith,
  pluginHookCommands,
  QUIET_HOOK_CONFIG,
  rawRequest,
  readHookLog,
  readRecommendations,
  runPluginEvent,
  runToken,
  STAND_STATIC_DIR,
  subagentsDir,
  telemetryDir,
  tempDirs,
  workDir,
  writeFakeClaude,
  writeConfig,
  writeFakeMcpServer,
  writeStandConfig,
  type HookInput,
} from '../helpers/hook-process';
import { ndjson, postLogs, storedBody } from '../helpers/ingest';
import { denyRulesOf, readJson } from '../helpers/installer';
import { ownRepoId, rangeAround } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { logTurns, openSession, summaryTile, usd4 } from '../helpers/session-view';
import { skipNewUserNudge } from '../helpers/teams';

const PROMPT = 'fix the login bug';
/** Body text of the org-synced `greet` skill — never sent (metadata only). */
const GREET_BODY = 'H09-GREET-BODY-MARKER: say hello to the whole team.';
/** A 1 KB bundle description (OKF v0.3): stored capped at 200 chars. */
const KB_DESCRIPTION = 'Chain KB: '.padEnd(1024, 'd');

interface SnapshotGitEntry {
  name?: string;
  path: string;
  source?: string;
  body?: string;
  gitStatus?: string;
}

interface SessionRow {
  sessionId: string;
  gitBranch?: string;
  userEmail?: string;
  totalCost?: number | null;
}

interface HookState {
  hookVersion: string;
  latestVersion: string | null;
  outdated: boolean;
  lastActivity: string | null;
  logTail: string[];
  recommendations: Array<{ rule: string; message: string }>;
  errors: string[];
}

interface HarnessRow {
  kind: string;
  name: string;
  mcpServer: string | null;
  mcpConnected: boolean | null;
}

/** Hook 3.1.0 per-file front-matter metadata, as sent in the okf-snapshot (DD-H3). */
interface OkfFileMeta {
  frontMatter: boolean;
  hasGenerated: boolean;
  hasTimestamp: boolean;
  type?: string;
  status?: string;
  superseded_by?: string;
  stale_after?: string;
}

/** `<workDir>/okf-state.json`: the hook's OKF known-ids list and content-hash cache. */
interface OkfStateFile {
  knownSnapshotIds: string[];
  hashCache?: { treeKey: string; files: Record<string, unknown[]> };
}

function okfStatePath(repoDir: string): string {
  return path.join(workDir(repoDir), 'okf-state.json');
}

function readOkfState(repoDir: string): OkfStateFile {
  return JSON.parse(fs.readFileSync(okfStatePath(repoDir), 'utf8')) as OkfStateFile;
}

function readVersion(file: string): string {
  const parsed: { version: string } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return parsed.version;
}

async function hookState(user: ScenarioUser, repoId: number): Promise<HookState> {
  const res = await user.api.get(`/api/v1/repositories/${repoId}/hook-state`);
  expect(res.status(), 'GET hook-state').toBe(200);
  return (await res.json()) as HookState;
}

/**
 * Uploads of one log of the session the server has finished with (any outcome): one
 * `upload_queue_measurements` row each. The queue row itself is deleted once processed, so the
 * measurement is the durable trace of a sent upload (written right after that delete — poll it).
 */
async function uploadsMeasured(db: Pool, sessionId: string, logType = 'claude'): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    'SELECT count(*) AS n FROM upload_queue_measurements WHERE session_id = $1 AND log_type = $2',
    [sessionId, logType],
  );
  return Number(rows[0].n);
}

test('@S-HOOK-09 the installed hook reaches the real server and the session shows up in the UI @mode-a @serial', async ({
  api,
  db,
  stand,
  users,
  page,
}) => {
  // Step 15 (the moved session: bootstrap, two receiver-run jobs, server checks) adds ~1 min.
  test.setTimeout(420_000);
  const run = runToken();
  const dirs = tempDirs();
  const latestFile = path.join(STAND_STATIC_DIR, 'latest-hook-version.json');
  const resetBaseline = () => fs.rmSync(latestFile, { force: true });
  const sid = `h09-${run}`;
  const agentFile = `agent-${run}a1`;
  const remote = `git@git.arrakis.test:e2e/${run}/chain.git`;
  const repoUrl = `https://git.arrakis.test/e2e/${run}/chain`;
  // Hook 4.0.0: a SessionStart in a fresh fake home bootstraps it and spawns the shared receiver
  // (uploader role, 10-min idle) detached; those are killed through their uploader.lock at the end.
  const receiverHomes: string[] = [];
  const killUploaderOf = (home: string) => {
    try {
      const lock: unknown = JSON.parse(fs.readFileSync(path.join(home, '.artisyn', 'upload', 'uploader.lock'), 'utf8'));
      if (isRecord(lock) && typeof lock.pid === 'number' && lock.pid !== process.pid) process.kill(lock.pid);
    } catch {
      // no lock, or the process is already gone
    }
  };
  try {
    resetBaseline();
    const owner = await users.user('user', { label: 'h09-owner' });
    const key = await createApiKey(owner.api);
    const repo = makeFakeGitRepo(dirs, { remote, branch: 'feature/chain', userName: 'Jane Dev' });
    const home = makeFakeHome(dirs);
    receiverHomes.push(home);
    // This chain runs every Stop in process, as on a home without the shared receiver (its steps
    // await each upload synchronously). Since hook 4.0.0 a SessionStart would bootstrap the fresh
    // home and hand each Stop to the shared receiver as a job, so the per-user state dir is made
    // uncreatable here: the bootstrap fails soft (one warn) and the session keeps the per-project
    // mode it had before. The bootstrap itself is step 13's, S-COMPAT-01's and S-INST-01's.
    fs.mkdirSync(path.join(home, '.artisyn'), { recursive: true });
    fs.writeFileSync(path.join(home, '.artisyn', 'otel'), 'not a directory: keeps this chain on the in-process upload path');
    const fakeClaude = writeFakeClaude(dirs, 'ok');
    const env = pathWith(fakeClaude.dir);
    const transcript = path.join(claudeProjectDir(home, repo), `${sid}.jsonl`);
    const rogueMarker = path.join(dirs.make('rogue-mcp'), 'started.txt');

    const plugin = await test.step('setup (with design step 2): the built plugin from the stand’s installer, config on the stand, harness, transcript and sub-agent', async () => {
      const root = await installBuiltPlugin(stand.url, repo);
      // OKF (FR-9): `notes/**` is excluded, so of the two bundles below only docs/kb is sent.
      // FR-22 (hook 3.5.0): a model name from repository config that is not a model name — a shell
      // payload — is refused by the config reader and can never reach a command line (step 4d).
      writeStandConfig(repo, stand.url, key.key, {
        okf: { exclude: ['notes/**'] },
        turnEndCostAdvisorModel: `sonnet & echo pwned > ${path.join(dirs.make('model-marker'), 'pwned.txt')}`,
      });
      // OKF v0.3 (hook 3.1.0): a 1 KB `description` comes before `okf_version` — past the old 512 B
      // window, inside the 8 KB one — and the article carries v0.3 front matter.
      for (const [rel, text] of [
        ['docs/kb/index.md', `---\ntitle: Chain KB\ndescription: ${KB_DESCRIPTION}\nokf_version: "0.3"\n---\n# Chain KB\n`],
        [
          'docs/kb/login-flow.md',
          '---\ntype: Article\nstatus: deprecated\nsuperseded_by: login-v2.md # replaced\ngenerated:\n  by: h09\n  at: 2026-11-19T00:00:00Z\n---\n# Login flow\n',
        ],
        ['notes/kb/index.md', '---\nokf_version: 1\n---\n# Private notes\n'],
        ['notes/kb/draft.md', '# Draft\n'],
      ] as const) {
        fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
        fs.writeFileSync(path.join(repo, rel), text);
        // Older than the hook's 2 s "racy file" guard, so the content-hash cache keeps them.
        const old = new Date(Date.now() - 60 * 60_000);
        fs.utimesSync(path.join(repo, rel), old, old);
      }
      fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# chain project rules\n');
      // Git status per harness file (hook 2.28.0, step 4c): CLAUDE.md is tracked, CLAUDE.local.md
      // ignored, the hello skill and the rev agent stay untracked.
      execFileSync('git', ['add', 'CLAUDE.md'], { cwd: repo, stdio: 'ignore' });
      fs.writeFileSync(path.join(repo, 'CLAUDE.local.md'), '# chain local notes\n');
      fs.writeFileSync(path.join(repo, '.gitignore'), 'CLAUDE.local.md\n');
      // An org-synced skill in the fake home: only its name and size reach the snapshot.
      const synced = path.join(home, '.claude', 'skills', 'synced', 'org-1', 'greet');
      fs.mkdirSync(synced, { recursive: true });
      fs.writeFileSync(path.join(synced, 'SKILL.md'), `---\nname: greet\ndescription: Greets the team.\n---\n${GREET_BODY}\n`);
      fs.mkdirSync(path.join(repo, '.claude', 'skills', 'hello'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.claude', 'skills', 'hello', 'SKILL.md'), '---\nname: hello\ndescription: Greets.\n---\nSay hello.\n');
      fs.mkdirSync(path.join(repo, '.claude', 'agents', 'rev'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.claude', 'agents', 'rev', 'AGENT.md'), '---\nname: rev\ndescription: Reviews code.\n---\nReview.\n');
      const mcp = writeFakeMcpServer(repo);
      // `rogue-mcp` is in the project file but approved nowhere (FR-21): if anything started it, it
      // would leave ROGUE_MARKER behind (step 4d).
      fs.writeFileSync(
        path.join(repo, '.mcp.json'),
        JSON.stringify({
          mcpServers: {
            'fake-mcp': { command: process.execPath, args: [mcp] },
            'rogue-mcp': { command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(rogueMarker)}, 'started')`] },
          },
        }),
      );
      // Approved the way Claude Code records it (FR-21, hook 3.5.0): an unapproved project server is never probed.
      fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['fake-mcp'] }));

      const t0 = Date.now() - 10 * 60_000;
      const at = (s: number) => new Date(t0 + s * 1000).toISOString();
      const file = path.join(repo, 'src', 'login.ts');
      const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output });
      fs.writeFileSync(
        transcript,
        ndjson([
          { type: 'user', uuid: 'u1', sessionId: sid, timestamp: at(0), cwd: repo, gitBranch: 'feature/chain', message: { role: 'user', content: PROMPT } },
          {
            type: 'assistant', uuid: 'a1', parentUuid: 'u1', sessionId: sid, timestamp: at(5),
            message: { id: `msg-${run}-1`, role: 'assistant', model: 'claude-sonnet-4-6', usage: usage(1200, 300),
              content: [{ type: 'tool_use', id: 'toolu_1', name: 'Edit', input: { file_path: file, old_string: 'a', new_string: 'b' } }] },
          },
          {
            type: 'user', uuid: 'u1r', parentUuid: 'a1', sessionId: sid, timestamp: at(6),
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'The file has been updated.' }] },
            toolUseResult: { filePath: file, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }] },
          },
          {
            type: 'assistant', uuid: 'a2', parentUuid: 'u1r', sessionId: sid, timestamp: at(10),
            message: { id: `msg-${run}-2`, role: 'assistant', model: 'claude-sonnet-4-6', usage: usage(1500, 120),
              content: [{ type: 'text', text: 'Fixed the login bug.' }] },
          },
          { type: 'user', uuid: 'u2', parentUuid: 'a2', sessionId: sid, timestamp: at(60), message: { role: 'user', content: 'thanks, now add a test' } },
          {
            type: 'assistant', uuid: 'a3', parentUuid: 'u2', sessionId: sid, timestamp: at(70),
            message: { id: `msg-${run}-3`, role: 'assistant', model: 'claude-sonnet-4-6', usage: usage(1800, 90),
              content: [{ type: 'text', text: 'Test added.' }] },
          },
        ]),
      );
      fs.writeFileSync(
        path.join(subagentsDir(home, repo, sid), `${agentFile}.jsonl`),
        ndjson([
          { type: 'user', uuid: 'sa-u1', sessionId: sid, isSidechain: true, timestamp: at(20), message: { role: 'user', content: 'review the fix' } },
          {
            type: 'assistant', uuid: 'sa-a1', parentUuid: 'sa-u1', sessionId: sid, isSidechain: true, timestamp: at(30),
            message: { id: `msg-${run}-sa`, role: 'assistant', model: 'claude-sonnet-4-6', usage: usage(400, 200), content: [{ type: 'text', text: 'Looks good.' }] },
          },
        ]),
      );
      return root;
    });
    const pluginVersion = readVersion(path.join(plugin, 'scripts', 'version.json'));
    const fire = async (input: Omit<HookInput, 'cwd' | 'session_id'>) => {
      const runs = await runPluginEvent(plugin, { session_id: sid, cwd: repo, ...input }, { home, env });
      for (const r of runs) expect(r.code, `${String(input.hook_event_name)}: ${r.stderr}`).toBe(0);
      return runs;
    };

    await test.step('1. hooks of the installed plugin in session order: SessionStart → UserPromptSubmit → (PreToolUse only for PowerShell) → PostToolUse Edit → Stop', async () => {
      expect(readVersion(path.join(STAND_STATIC_DIR, 'installer-version.json')), 'bundled plugin = installer version').toBe(pluginVersion);
      await fire({ hook_event_name: 'SessionStart', source: 'startup' });
      await fire({ hook_event_name: 'UserPromptSubmit', prompt: PROMPT });
      // The guardrail was removed in 2.19.0; the only PreToolUse entry is the PowerShell tool
      // wrapper (2.27.0), so an Edit / Read call runs no PreToolUse hook at all.
      const hooksJson = JSON.parse(fs.readFileSync(path.join(plugin, 'hooks', 'hooks.json'), 'utf8')) as {
        hooks: Record<string, Array<{ matcher?: string }>>;
      };
      expect(
        (hooksJson.hooks.PreToolUse ?? []).map((g) => g.matcher),
        'exactly one PreToolUse entry, matcher PowerShell',
      ).toEqual(['PowerShell']);
      const preToolUse = pluginHookCommands(plugin, 'PreToolUse');
      expect(preToolUse, 'one command in it').toHaveLength(1);
      expect(preToolUse[0].args.join(' ')).toMatch(/tool-wrap-powershell\.js$/);
      await fire({
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_use_id: 'toolu_1',
        tool_input: { file_path: path.join(repo, 'src', 'login.ts'), old_string: 'a', new_string: 'b' },
        tool_response: { filePath: path.join(repo, 'src', 'login.ts'), structuredPatch: [{ lines: ['-a', '+b'] }] },
      });
      const stopRuns = await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      expect(stopRuns, 'send-logs-hook and post-turn-analysis-hook').toHaveLength(2);
    });

    await test.step('1b. hook 4.1.0 (FR-6 / FR-8): every SessionStart and UserPromptSubmit command entry carries timeout 120; step 1’s SessionStart in this previously installed repo added both Read deny rules to .claude/settings.local.json once, kept the user’s key there, wrote no backup and left settings.json alone — although the per-user steps failed (uncreatable ~/.artisyn/otel)', async () => {
      const hooksJson: unknown = JSON.parse(fs.readFileSync(path.join(plugin, 'hooks', 'hooks.json'), 'utf8'));
      const groups = isRecord(hooksJson) && isRecord(hooksJson.hooks) ? hooksJson.hooks : {};
      for (const event of ['SessionStart', 'UserPromptSubmit']) {
        const entries = (Array.isArray(groups[event]) ? groups[event] : []).flatMap((g: unknown) => (isRecord(g) && Array.isArray(g.hooks) ? g.hooks : []));
        expect(entries.length, `${event} has command entries`).toBeGreaterThan(0);
        for (const entry of entries) expect(isRecord(entry) ? entry.timeout : null, `${event}: ${JSON.stringify(entry)}`).toBe(120);
      }
      const local: unknown = JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8'));
      expect(local).toEqual({
        enabledMcpjsonServers: ['fake-mcp'],
        permissions: { deny: denyRulesOf(repo) },
      });
      expect(fs.readdirSync(path.join(repo, '.claude')).filter((n) => /bak/i.test(n)), 'no backup file').toEqual([]);
      const tracked = path.join(repo, '.claude', 'settings.json');
      expect(fs.existsSync(tracked) ? fs.readFileSync(tracked, 'utf8') : '', 'never the tracked settings.json').not.toContain('Read(');
      const log = readHookLog(repo).filter((l) => l.includes(sid));
      expect(log.some((l) => l.includes('user-state bootstrap: state-dir')), 'the per-user steps failed').toBe(true);
      expect(log.filter((l) => l.includes('deny rules: added Read deny rules')), log.join('\n')).toHaveLength(1);
    });

    const repoId = await test.step('3. within 10 s: repository chain, the session of the key owner on feature/chain', async () => {
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      const id = await ownRepoId(owner.api, repoUrl);
      const res = await owner.api.get(`/api/v1/repositories/${id}/sessions`);
      expect(res.status()).toBe(200);
      const row = ((await res.json()) as SessionRow[]).find((s) => s.sessionId === sid);
      expect(row, 'the hook session is listed').toBeTruthy();
      expect(row!.userEmail).toBe(owner.email);
      expect(row!.gitBranch).toBe('feature/chain');
      return id;
    });

    await test.step('4. UI and API: list row and Summary cost agree, Logs shows the prompt, the sub-agent is a child, the harness arrived once', async () => {
      const rows = (await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions`)).json()) as SessionRow[];
      const cost = rows.find((s) => s.sessionId === sid)!.totalCost;
      expect(typeof cost === 'number' && cost > 0, `totalCost ${String(cost)}`).toBe(true);
      await openSession(page, owner, repoId, sid);
      await expect(page.getByTestId('session-item-cost').first()).toContainText(usd4(cost!));
      await expect(summaryTile(page, 'Cost')).toContainText(usd4(cost!));
      await openSession(page, owner, repoId, sid, { tab: 'logs' });
      await expect(logTurns(page).first()).toContainText(PROMPT);

      const parent = await db.query<{ parent_session_id: string | null }>(
        'SELECT parent_session_id FROM sessions WHERE session_id = $1',
        [agentFile],
      );
      expect(parent.rows[0]?.parent_session_id, 'sub-agent hangs under the root session').toBe(sid);

      const report = await owner.api.get(`/api/v1/repositories/${repoId}/reports/harness-usage?${rangeAround(new Date())}`);
      expect(report.status()).toBe(200);
      const harness = ((await report.json()) as { rows: HarnessRow[] }).rows;
      const named = (kind: string, name: string) => harness.filter((r) => r.kind === kind && r.name === name);
      expect(named('skill', 'hello')).toHaveLength(1);
      expect(named('mcp', 'fake-mcp')).toHaveLength(1);
      expect(named('mcp', 'fake-mcp')[0].mcpConnected).toBe(true);
      expect(named('tool', 'fake_tool')).toHaveLength(1);
      expect(named('tool', 'fake_tool')[0].mcpServer).toBe('fake-mcp');
      // DD-9: the full harness-snapshot the hook sent on its first Stop is stored once, keyed by
      // the uploading owner, and the session is bound to it.
      const snap = await db.query<{ snapshot_id: string; body: { agents: Array<{ name: string }> } }>(
        'SELECT snapshot_id, body FROM harness_snapshots WHERE user_id = $1',
        [owner.id],
      );
      expect(snap.rows, 'one harness_snapshots row for the owner').toHaveLength(1);
      expect(snap.rows[0].body.agents.map((a) => a.name), 'the project agent rev is in the snapshot').toContain('rev');
      const bound = await db.query<{ harness_snapshot_id: string | null }>(
        'SELECT harness_snapshot_id FROM sessions WHERE session_id = $1',
        [sid],
      );
      expect(bound.rows[0]?.harness_snapshot_id, 'the session is bound to that snapshot').toBe(snap.rows[0].snapshot_id);

      await openSession(page, owner, repoId, sid, { tab: 'harness-usage' });
      await expect(page.getByTestId('harness-usage-tab')).toBeVisible();
      await expect(page.getByTestId('harness-element-row').filter({ hasText: 'Edit' })).toHaveCount(1);
    });

    const okfSnapshotId = await test.step('4b. OKF: the first upload stored the full okf-snapshot — docs/kb only, notes/** excluded — and bound the session to it', async () => {
      const snap = await db.query<{
        snapshot_id: string;
        body: {
          bundles: Array<{
            root: string;
            index: string;
            okfVersion?: string;
            title?: string;
            description?: string;
            files: Array<{ path: string; hash: string; size: number; meta?: OkfFileMeta }>;
          }>;
        };
      }>('SELECT snapshot_id, body FROM okf_snapshots WHERE user_id = $1', [owner.id]);
      expect(snap.rows, 'one okf_snapshots row for the owner').toHaveLength(1);
      const { snapshot_id: id, body } = snap.rows[0];
      expect(id).toMatch(/^[0-9a-f]{64}$/);
      expect(body.bundles.map((b) => b.root), 'okf.exclude drops the notes bundle (FR-9)').toEqual(['docs/kb']);
      expect(body.bundles[0].index).toBe('docs/kb/index.md');
      expect(body.bundles[0].files.map((f) => f.path).sort()).toEqual(['docs/kb/index.md', 'docs/kb/login-flow.md']);
      // OKF v0.3 (hook 3.1.0): detected despite the 1 KB description first; the bundle fields
      // (quotes stripped, 200-char cap) and every file's front-matter `meta` are stored.
      expect(body.bundles[0].okfVersion).toBe('0.3');
      expect(body.bundles[0].title).toBe('Chain KB');
      expect(body.bundles[0].description).toBe(KB_DESCRIPTION.slice(0, 200));
      const metaOf = (p: string) => body.bundles[0].files.find((f) => f.path === p)?.meta;
      expect(metaOf('docs/kb/index.md')).toEqual({ frontMatter: true, hasGenerated: false, hasTimestamp: false });
      expect(metaOf('docs/kb/login-flow.md'), 'nested `generated.by` is not a top-level key; the # comment is cut').toEqual({
        frontMatter: true,
        hasGenerated: true,
        hasTimestamp: false,
        type: 'Article',
        status: 'deprecated',
        superseded_by: 'login-v2.md',
      });
      // okf-state.json: the content-hash cache entries are [mtimeMs, size, sha256, meta].
      const cache = readOkfState(repo).hashCache;
      expect(cache, 'the hook keeps a content-hash cache').toBeDefined();
      for (const f of body.bundles[0].files) {
        const entry = cache?.files[f.path];
        expect(entry, f.path).toHaveLength(4);
        expect(entry?.[1], f.path).toBe(f.size);
        expect(entry?.[2], f.path).toBe(f.hash);
        expect(entry?.[3], f.path).toEqual(f.meta);
      }
      const bound = await db.query<{ okf_snapshot_id: string | null }>('SELECT okf_snapshot_id FROM sessions WHERE session_id = $1', [sid]);
      expect(bound.rows[0]?.okf_snapshot_id, 'the root session is bound to that snapshot').toBe(id);
      const log = readHookLog(repo, 'send-logs-hook.js');
      expect(log.filter((l) => l.includes(`okf: snapshot ${id.slice(0, 12)} sent`)), 'the full snapshot went out once').toHaveLength(1);
      return id;
    });

    await test.step('4c. harness snapshot carries git status and org-synced skills', async () => {
      const snap = await db.query<{
        body: { skills: SnapshotGitEntry[]; agents: SnapshotGitEntry[]; systemContext: { files: SnapshotGitEntry[] } | null };
      }>('SELECT body FROM harness_snapshots WHERE user_id = $1', [owner.id]);
      expect(snap.rows).toHaveLength(1);
      const { skills, agents, systemContext } = snap.rows[0].body;
      const fileStatus = (p: string) => systemContext?.files.find((f) => f.path === p)?.gitStatus;
      expect(fileStatus('CLAUDE.md'), 'git add CLAUDE.md').toBe('tracked');
      expect(fileStatus('CLAUDE.local.md'), '.gitignore lists CLAUDE.local.md').toBe('ignored');
      const hello = skills.find((s) => s.name === 'hello');
      expect(hello?.source).toBe('project');
      expect(hello?.gitStatus, 'the project skill is not added to git').toBe('untracked');
      expect(agents.find((a) => a.name === 'rev')?.gitStatus).toBe('untracked');

      const greet = skills.filter((s) => s.name === 'greet');
      expect(greet, 'the org-synced skill, once, under its bare name').toHaveLength(1);
      expect(greet[0].source).toBe('org-synced');
      expect(greet[0].path, 'the org folder name is masked').toBe('~/.claude/skills/synced/<org>/greet/SKILL.md');
      expect(greet[0].body, 'metadata only: no skill text').toBe('');
      expect(greet[0].gitStatus).toBe('outside-repo');
      expect(JSON.stringify(snap.rows[0].body), 'the org folder name and the skill text never leave the machine').not.toMatch(/org-1|H09-GREET-BODY-MARKER/);

      // The server leaves org-synced entries out of the skill inventory (no false "never used" row).
      const elements = await db.query<{ n: string }>(
        "SELECT count(*) AS n FROM harness_elements WHERE repo_id = $1 AND name = 'greet'",
        [repoId],
      );
      expect(Number(elements.rows[0].n), 'no harness_elements row for greet').toBe(0);
    });

    await test.step('4d. hook 3.5.0 hardening: FR-21 the unapproved project MCP server is listed but never started; FR-22 the shell-payload model name is refused by the config reader and reaches no command line; FR-23 the untracked project skill is uploaded as metadata only', async () => {
      const snap = await db.query<{
        body: { skills: Array<SnapshotGitEntry & { body?: string }>; mcpServers: Array<{ name: string; mcpConnected?: boolean; connected?: boolean }> };
      }>('SELECT body FROM harness_snapshots WHERE user_id = $1', [owner.id]);
      const servers = snap.rows[0].body.mcpServers;
      expect(servers.map((m) => m.name).sort()).toEqual(['fake-mcp', 'rogue-mcp']);
      const rogue = servers.find((m) => m.name === 'rogue-mcp')!;
      expect(rogue.mcpConnected ?? rogue.connected ?? false, 'never probed').toBe(false);
      expect(fs.existsSync(rogueMarker), 'the unapproved server never ran').toBe(false);

      const log = readHookLog(repo);
      expect(log.some((l) => l.includes('invalid value for "turnEndCostAdvisorModel"')), log.join('\n')).toBe(true);
      const calls = fs.existsSync(fakeClaude.callsLog) ? fs.readFileSync(fakeClaude.callsLog, 'utf8') : '';
      expect(calls, 'the payload never reaches claude').not.toContain('pwned');

      const hello = snap.rows[0].body.skills.find((s) => s.name === 'hello');
      expect(hello?.body ?? '', 'an untracked project skill: metadata only (FR-23)').toBe('');
    });

    await test.step('5. a second Stop without changes: no harness duplicates, no new claude upload', async () => {
      const claudeBefore = await uploadsMeasured(db, sid);
      const artisynBefore = await uploadsMeasured(db, sid, 'artisyn');
      const elements = await db.query<{ n: string }>('SELECT count(*) AS n FROM harness_elements WHERE repo_id = $1', [repoId]);
      const okfStateBefore = fs.readFileSync(okfStatePath(repo), 'utf8');
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      // OKF v0.3 DD-H6: every cache entry was a hit (no KB file re-read), so okf-state.json is
      // not rewritten at all — not even its `updatedAt`.
      expect(fs.readFileSync(okfStatePath(repo), 'utf8'), 'an unchanged run leaves okf-state.json as it was').toBe(okfStateBefore);
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      // The current artisyn goes last in a run, so once it is measured the run's transcripts are too.
      await expect.poll(() => uploadsMeasured(db, sid, 'artisyn'), { message: 'the current artisyn is sent on every Stop' }).toBe(artisynBefore + 1);
      expect(await uploadsMeasured(db, sid), 'unchanged transcript is not re-sent').toBe(claudeBefore);
      const after = await db.query<{ n: string }>('SELECT count(*) AS n FROM harness_elements WHERE repo_id = $1', [repoId]);
      expect(after.rows[0].n).toBe(elements.rows[0].n);
      const artisyn = (await storedBody(db, sid, 'artisyn')) ?? [];
      // DD-6/DD-7: the id is already known, so this Stop sends only harness-snapshot-ref — the
      // full harness-snapshot line (sent on the very first Stop) is never repeated.
      expect(artisyn.filter((e) => isRecord(e) && e.type === 'harness-snapshot').length, 'full snapshot sent only once').toBeLessThanOrEqual(1);
      const snapCount = await db.query<{ n: string }>('SELECT count(*) AS n FROM harness_snapshots WHERE user_id = $1', [owner.id]);
      expect(Number(snapCount.rows[0].n), 'no new harness_snapshots row from an unchanged harness').toBe(1);
      const logs = (await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${sid}/logs`)).json()) as {
        harnessSnapshot?: unknown;
      };
      expect(logs.harnessSnapshot, 'GET logs still returns the harness snapshot').toBeTruthy();
      // FR-10: the OKF id is known now, so this Stop sent only okf-snapshot-ref — no new full
      // snapshot, no second okf_snapshots row, the binding unchanged.
      const okfLog = readHookLog(repo, 'send-logs-hook.js');
      expect(okfLog.filter((l) => l.includes(`okf: snapshot ${okfSnapshotId.slice(0, 12)} sent`)), 'still one full send').toHaveLength(1);
      expect(okfLog.some((l) => l.includes(`okf: snapshot ${okfSnapshotId.slice(0, 12)} known`)), 'the second Stop sent the ref only').toBe(true);
      const okfCount = await db.query<{ n: string }>('SELECT count(*) AS n FROM okf_snapshots WHERE user_id = $1', [owner.id]);
      expect(Number(okfCount.rows[0].n)).toBe(1);
      const okfBound = await db.query<{ okf_snapshot_id: string | null }>('SELECT okf_snapshot_id FROM sessions WHERE session_id = $1', [sid]);
      expect(okfBound.rows[0]?.okf_snapshot_id).toBe(okfSnapshotId);
    });

    await test.step('5b. OKF v0.3 DD-H6: a legacy 3-element cache entry (hook < 3.1.0) is a miss — the file is re-read once and the entry gets its meta back; the snapshot id is unchanged', async () => {
      const state = readOkfState(repo);
      const files = state.hashCache?.files ?? {};
      const before = JSON.stringify(files);
      for (const k of Object.keys(files)) files[k] = files[k].slice(0, 3);
      fs.writeFileSync(okfStatePath(repo), JSON.stringify({ ...state, version: 1 }));
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      const after = readOkfState(repo).hashCache?.files ?? {};
      for (const entry of Object.values(after)) expect(entry).toHaveLength(4);
      expect(JSON.stringify(after), 'the refilled entries equal the 3.1.0 ones').toBe(before);
      const okfLog = readHookLog(repo, 'send-logs-hook.js');
      expect(okfLog.filter((l) => l.includes(`okf: snapshot ${okfSnapshotId.slice(0, 12)} sent`)), 'same id: still one full send').toHaveLength(1);
      const okfCount = await db.query<{ n: string }>('SELECT count(*) AS n FROM okf_snapshots WHERE user_id = $1', [owner.id]);
      expect(Number(okfCount.rows[0].n)).toBe(1);
    });

    await test.step('5c. a backlog session (its own upload never landed) re-uploaded by a later Stop is bound to the OKF snapshot too, via the ref only', async () => {
      const backlogSid = `${sid}-b`;
      const ownFirst = fs.readFileSync(path.join(telemetryDir(repo), `${sid}.jsonl`), 'utf8').split('\n')[0];
      fs.writeFileSync(path.join(telemetryDir(repo), `${backlogSid}.jsonl`), `${ownFirst.split(sid).join(backlogSid)}\n`);
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      const bound = await db.query<{ okf_snapshot_id: string | null }>('SELECT okf_snapshot_id FROM sessions WHERE session_id = $1', [backlogSid]);
      expect(bound.rows[0]?.okf_snapshot_id, 'the backlog session is bound to the current snapshot').toBe(okfSnapshotId);
      const okfLog = readHookLog(repo, 'send-logs-hook.js');
      expect(okfLog.filter((l) => l.includes(`okf: snapshot ${okfSnapshotId.slice(0, 12)} sent`)), 'known id: still one full send').toHaveLength(1);
      const okfCount = await db.query<{ n: string }>('SELECT count(*) AS n FROM okf_snapshots WHERE user_id = $1', [owner.id]);
      expect(Number(okfCount.rows[0].n)).toBe(1);
    });

    await test.step('5d. DD-26: the transcript grows, SessionEnd sends it and records it in both manifests; the next Stop does not send it again', async () => {
      // Claude Code appends `turn_duration` after the Stop hook fires — no tokens, no cost.
      fs.appendFileSync(transcript, `${JSON.stringify({ type: 'system', subtype: 'turn_duration', sessionId: sid, timestamp: new Date().toISOString(), durationMs: 1000 })}\n`);
      const before = await uploadsMeasured(db, sid);
      await fire({ hook_event_name: 'SessionEnd', reason: 'other' });
      await expect.poll(() => uploadsMeasured(db, sid), { message: 'SessionEnd sent the grown transcript' }).toBe(before + 1);
      const key = `claude/${sid}.jsonl`;
      const v2 = JSON.parse(fs.readFileSync(path.join(telemetryDir(repo), '.claude-logs.sent.v2'), 'utf8')) as {
        entries: Record<string, { size: number; mtimeMs: number }>;
      };
      expect(v2.entries[key], 'SessionEnd recorded the transcript in the v2 manifest').toEqual(
        expect.objectContaining({ size: fs.statSync(transcript).size, mtimeMs: fs.statSync(transcript).mtimeMs }),
      );
      const v1 = fs.readFileSync(path.join(telemetryDir(repo), '.claude-logs.sent'), 'utf8');
      expect(v1.split(/\r?\n/), 'and in the old manifest').toContain(`${key} ${fs.statSync(transcript).size}`);

      const artisynBefore = await uploadsMeasured(db, sid, 'artisyn');
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      await expect.poll(() => uploadsMeasured(db, sid, 'artisyn')).toBe(artisynBefore + 1);
      expect(await uploadsMeasured(db, sid), 'the SessionEnd-recorded transcript is not re-sent').toBe(before + 1);
    });

    await test.step('5e. external KB (hook 5.0.0): the agent reads a KB in a sibling folder — the bundled plugin sends one okf-external-snapshot line for it, the server binds the session; a second, unchanged Stop sends none', async () => {
      // A sibling git repository holding an OKF knowledge base, outside the session repository.
      const kb = dirs.make('team-kb');
      execFileSync('git', ['init', '-q'], { cwd: kb, stdio: 'ignore' });
      fs.writeFileSync(path.join(kb, 'index.md'), '---\nokf_version: "0.3"\ntitle: Team KB\n---\n# Team KB\n');
      fs.writeFileSync(path.join(kb, 'guide.md'), '---\ntype: Article\n---\n# Guide\n');
      const old = new Date(Date.now() - 60 * 60_000);
      for (const f of ['index.md', 'guide.md']) fs.utimesSync(path.join(kb, f), old, old);
      const kbKey = normalizePath(kb).replace(/^([a-z]):/, (_m: string, d: string) => `${d.toUpperCase()}:`);
      const guide = path.join(kb, 'guide.md');
      const at = new Date().toISOString();
      fs.appendFileSync(
        transcript,
        ndjson([
          {
            type: 'assistant', uuid: 'a-kb', sessionId: sid, timestamp: at, cwd: repo,
            message: { id: `msg-${run}-kb`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 10, output_tokens: 5 },
              content: [{ type: 'tool_use', id: 'toolu_kb', name: 'Read', input: { file_path: guide } }] },
          },
          {
            type: 'user', uuid: 'u-kb', parentUuid: 'a-kb', sessionId: sid, timestamp: at, cwd: repo,
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_kb', content: '# Guide' }] },
          },
        ]),
      );
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      const sent = (l: string) => l.includes(`okf-external: session ${sid.slice(0, 8)}: 1 line(s) sent`);
      await expect.poll(() => readHookLog(repo, 'send-logs-hook.js').filter(sent).length, { message: 'the external line went out once' }).toBe(1);
      const artisyn = (await storedBody(db, sid, 'artisyn')) ?? [];
      const lines = artisyn.filter((e) => isRecord(e) && e.type === 'okf-external-snapshot') as Array<{
        key: string;
        okfExternalSnapshotId: string;
        bundles: Array<{ root: string; files: Array<{ path: string; ignored: boolean }> }>;
      }>;
      expect(lines.map((l) => l.key), 'one line, keyed by the KB folder').toEqual([kbKey]);
      expect(lines[0].bundles[0].files.map((f) => [f.path, f.ignored])).toEqual([
        ['guide.md', false],
        ['index.md', false],
      ]);
      const bound = await db.query<{ bundle_key: string; snapshot_id: string }>(
        `SELECT b.bundle_key, b.snapshot_id FROM session_okf_external_bundles b JOIN sessions s ON s.id = b.session_id
          WHERE s.session_id = $1`,
        [sid],
      );
      expect(bound.rows).toEqual([{ bundle_key: kbKey, snapshot_id: lines[0].okfExternalSnapshotId }]);
      const usage = (await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${sid}/okf-usage`)).json()) as {
        externalBundles: Array<{ key: string }>;
        files: Array<{ path: string; reads: number }>;
      };
      expect(usage.externalBundles.map((e) => e.key)).toEqual([kbKey]);
      expect(usage.files.find((f) => f.path === `ext:${kbKey}/guide.md`)?.reads, 'the read counts').toBe(1);

      // Unchanged KB: the next Stop carries no external line, the binding stays.
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      const log = readHookLog(repo, 'send-logs-hook.js');
      expect(log.filter(sent), 'no second send').toHaveLength(1);
      expect(log.some((l) => l.includes(`okf-external: session ${sid.slice(0, 8)}: 1 root(s), 0 line(s) to send, 1 unchanged`))).toBe(true);
      const rows = await db.query<{ n: string }>('SELECT count(*) AS n FROM okf_external_snapshots WHERE user_id = $1', [owner.id]);
      expect(Number(rows.rows[0].n)).toBe(1);
    });

    await test.step('6. Installed Hooks page: version = plugin version.json, up to date, no issue badge', async () => {
      const state = await hookState(owner, repoId);
      expect(state.hookVersion).toBe(pluginVersion);
      expect(state.latestVersion).toBe(pluginVersion);
      expect(state.outdated).toBe(false);
      const list = (await (await owner.api.get('/api/v1/repositories/hooks')).json()) as Array<{ id: number; issueCount: number; outdated: boolean }>;
      const entry = list.find((r) => r.id === repoId);
      expect(entry?.outdated).toBe(false);
      expect(entry?.issueCount).toBe((state.errors.length > 0 ? 1 : 0) + state.recommendations.length);
      await skipNewUserNudge(page.context());
      await owner.signIn(page);
      await page.goto(`/#/repos/${repoId}/hook-state`);
      await expect(page.getByText('Hook up to date')).toBeVisible();
      await expect(page.getByText(`Installed version ${pluginVersion}`)).toBeVisible();
      await expect(page.getByTestId('hook-status-latest'), 'latest version is marked with a check').toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy upgrade cmd' }), 'no upgrade offered for the latest version').toHaveCount(0);
    });

    await test.step('7. hook downgraded to 0.0.1 → «Hook outdated», issues counted, log tail with highlighted problem lines, upgrade command with ?v=', async () => {
      fs.writeFileSync(path.join(plugin, 'scripts', 'version.json'), JSON.stringify({ version: '0.0.1' }));
      // A file the hook cannot repair leaves [warn]/[fail] lines in the log tail.
      fs.writeFileSync(path.join(telemetryDir(repo), `${sid}-torn.jsonl`), '{"torn\n');
      await fire({ hook_event_name: 'Stop', transcript_path: transcript });
      await waitForQueueIdle(db, owner.id, { timeoutMs: 10_000 });
      const state = await hookState(owner, repoId);
      expect(state.hookVersion).toBe('0.0.1');
      expect(state.outdated).toBe(true);
      expect(state.errors.length).toBeGreaterThan(0);
      const list = (await (await owner.api.get('/api/v1/repositories/hooks')).json()) as Array<{ id: number; issueCount: number }>;
      expect(list.find((r) => r.id === repoId)?.issueCount).toBe(1 + 1 + state.recommendations.length);

      await page.goto(`/#/repos/${repoId}/hook-state`);
      await page.reload();
      await expect(page.getByText(/^Hook outdated/)).toBeVisible();
      await expect(page.getByText(`Installed version 0.0.1 • Latest version ${pluginVersion}`)).toBeVisible();
      await expect(page.locator('pre div', { hasText: '[fail]' }).first()).toHaveClass(/text-red-400/);
      await expect(page.locator('pre div', { hasText: '[warn]' }).first()).toHaveClass(/text-amber-400/);
      await expect(page.getByRole('button', { name: 'Copy upgrade cmd' })).toHaveAttribute(
        'title',
        `npx "${stand.url}/static/artisyn-hooks-installer.tgz?v=${pluginVersion}" upgrade`,
      );
    });

    await test.step('8. FR-28: an anonymous ?v= never moves the baseline — ?v=9.9.9, ?v=1.0.0, ?v=<script>, ?v=abc all download the same tarball and the latest version stays the bundled one; a stale latest-hook-version.json is ignored', async () => {
      const download = async (v: string) => {
        const res = await api.get('/static/artisyn-hooks-installer.tgz', { params: { v } });
        expect(res.status(), `?v=${v}`).toBe(200);
        return (await res.body()).length;
      };
      const size = await download('9.9.9');
      expect(await download('1.0.0')).toBe(size);
      expect(await download('<script>alert(1)</script>')).toBe(size);
      expect(await download('abc')).toBe(size);
      expect((await hookState(owner, repoId)).latestVersion).toBe(pluginVersion);
      expect(fs.existsSync(latestFile), 'no latest-hook-version.json is written').toBe(false);
      // A copy left by an older server is ignored.
      if (fs.existsSync(path.dirname(latestFile))) {
        fs.writeFileSync(latestFile, JSON.stringify({ version: '9.9.9' }));
        try {
          expect((await hookState(owner, repoId)).latestVersion).toBe(pluginVersion);
        } finally {
          resetBaseline();
        }
      }
    });

    await test.step('9. an upload without hook-status keeps the known state; a hook-status with a broken timestamp never yields «Invalid Date»', async () => {
      const before = await hookState(owner, repoId);
      const prompt = (sessionId: string) => ({
        event: 'prompt_start',
        timestamp: new Date().toISOString(),
        session_id: sessionId,
        prompt: 'manual upload',
        git: { repo: remote, branch: 'feature/chain' },
      });
      const plain = await postLogs(api, key.key, { sessionId: `${sid}-curl`, type: 'artisyn' }, ndjson([prompt(`${sid}-curl`)]));
      expect(plain.status()).toBe(201);
      await waitForQueueIdle(db, owner.id);
      const kept = await hookState(owner, repoId);
      expect(kept.hookVersion).toBe(before.hookVersion);
      expect(kept.logTail).toEqual(before.logTail);

      const status = {
        type: 'hook-status',
        hookVersion: '0.0.1',
        timestamp: 'not-a-date',
        logTail: ['2026-10-14T10:00:00.000Z [send-logs-hook.js] [-] [result] manual'],
        nonUploadableLogs: [],
        recommendations: [],
      };
      const odd = await postLogs(api, key.key, { sessionId: `${sid}-odd`, type: 'artisyn' }, ndjson([status, prompt(`${sid}-odd`)]));
      expect(odd.status()).toBe(201);
      await waitForQueueIdle(db, owner.id);
      const state = await hookState(owner, repoId);
      expect(state.lastActivity === null || !Number.isNaN(Date.parse(state.lastActivity))).toBe(true);
      await page.goto(`/#/repos/${repoId}/hook-state`);
      await page.reload();
      await expect(page.getByText('Hook State', { exact: true })).toBeVisible();
      await expect(page.getByText('Invalid Date')).toHaveCount(0);
    });

    await test.step('11. broken-upload-file: recorded after a failed upload, shown in the UI, gone after the admin clears the queue', async () => {
      const broken = await postLogs(api, key.key, { sessionId: `${sid}-broken`, type: 'claude' }, '{"broken\n');
      expect(broken.status()).toBe(201);
      await waitForQueueIdle(db, owner.id, { allowFailed: true });
      for (let i = 0; i < 2; i += 1) {
        await fire({ hook_event_name: 'Stop', transcript_path: transcript });
        await waitForQueueIdle(db, owner.id, { allowFailed: true });
      }
      expect(readRecommendations(repo).some((r) => r.rule === 'broken-upload-file')).toBe(true);
      expect((await hookState(owner, repoId)).recommendations.map((r) => r.rule)).toContain('broken-upload-file');
      await page.goto(`/#/repos/${repoId}/hook-state`);
      await page.reload();
      await expect(page.getByText('rule: broken-upload-file')).toBeVisible();

      const admin = await users.user('admin', { label: 'h09-admin' });
      expect((await admin.api.delete('/api/v1/admin/upload-queue/failed')).status()).toBe(200);
      for (let i = 0; i < 2; i += 1) {
        await fire({ hook_event_name: 'Stop', transcript_path: transcript });
        await waitForQueueIdle(db, owner.id);
      }
      expect(readRecommendations(repo).some((r) => r.rule === 'broken-upload-file')).toBe(false);
      expect((await hookState(owner, repoId)).recommendations.map((r) => r.rule)).not.toContain('broken-upload-file');
      await page.reload();
      await expect(page.getByText('rule: broken-upload-file')).toHaveCount(0);
    });

    await test.step('13. Node.js advisory (hook 3.0.0, DD-15/DD-16): SessionStart on Node 20.11.0 with otelEnabled and no OTEL exporter env prints ONE JSON object whose systemMessage holds the OTEL warning and the Node warning; a second SessionStart shows no Node warning (24 h throttle) and, since hook 4.0.0, no OTEL warning either (the first session wrote the user OTEL keys); 26.15.0 shows none', async () => {
      // Its own repo and home, so the throttle file and step 1's SessionStart do not interfere. No
      // port.json in the home: since hook 4.0.0 the first SessionStart bootstraps the per-user state
      // there (FR-10) and runs shared, writing the OTEL keys into the fake home's user settings.
      // Those take effect from the next session only, so the first one still warns about OTEL. The
      // shared receiver it spawns is killed at the end (otelReceiverPort is only the legacy fallback).
      const nRepo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:e2e/${run}/node-check.git` });
      const nHome = makeFakeHome(dirs);
      const nPlugin = await installBuiltPlugin(stand.url, nRepo);
      writeConfig(nRepo, {
        base: { ...QUIET_HOOK_CONFIG, otelEnabled: true, otelReceiverPort: await freeLoopbackPort(), otelReceiverIdleTimeoutMs: 2000 },
      });
      // Blank (= not set) whatever OTEL exporter env the runner itself carries.
      const noOtelEnv: Record<string, string> = {};
      for (const name of Object.keys(process.env)) if (name.startsWith('OTEL_')) noOtelEnv[name] = '';
      for (const name of ['OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT', 'CLAUDE_CODE_ENABLE_TELEMETRY']) noOtelEnv[name] = '';
      const sessionStart = async (sessionId: string, nodeVersion: string) => {
        const runs = await runPluginEvent(
          nPlugin,
          { hook_event_name: 'SessionStart', source: 'startup', session_id: sessionId, cwd: nRepo },
          { home: nHome, env: { ...env, ...noOtelEnv, ARTISYN_NODE_VERSION_OVERRIDE: nodeVersion } },
        );
        for (const r of runs) expect(r.code, r.stderr).toBe(0);
        const printed = runs.map((r) => r.stdout.trim()).filter(Boolean);
        expect(printed.length, `at most one hook prints: ${printed.join(' | ')}`).toBeLessThanOrEqual(1);
        if (printed.length === 0) return null;
        // The whole stdout is one JSON object (Claude Code parses it as such).
        const parsed: unknown = JSON.parse(printed[0]);
        if (!isRecord(parsed)) throw new Error(`SessionStart stdout is not a JSON object: ${printed[0]}`);
        expect(Object.keys(parsed)).toEqual(['systemMessage']);
        return String(parsed.systemMessage);
      };
      const nodeWarning = /Log Hub: Node\.js \S+ (is end-of-life|misses the .+ security fixes)/;
      const otelLost = /OTEL telemetry of this session will be lost/;

      try {
        const first = await sessionStart(`h09n1-${run}`, '20.11.0');
        expect(first, 'the first SessionStart warns').not.toBeNull();
        const parts = String(first).split('\n\n');
        expect(parts, String(first)).toHaveLength(2);
        expect(parts[0]).toMatch(/^Artisyn log-hub: OTEL telemetry of this session will be lost/);
        expect(parts[1]).toBe('Log Hub: Node.js 20.11.0 is end-of-life — upgrade to Node.js 22.24.0, 24.24.0 or 26.15.0 or newer. Log Hub hooks keep working.');
        const state: unknown = JSON.parse(fs.readFileSync(path.join(nHome, '.artisyn', 'node-check.json'), 'utf8'));
        expect(state).toMatchObject({ nodeVersion: '20.11.0' });
        // Hook 4.0.0: the first session bootstrapped the home and wrote the user OTEL keys.
        expect(fs.existsSync(path.join(nHome, '.artisyn', 'otel', 'port.json')), 'port.json bootstrapped').toBe(true);
        const userEnv: unknown = JSON.parse(fs.readFileSync(path.join(nHome, '.claude', 'settings.json'), 'utf8'));
        expect(userEnv).toMatchObject({ env: { CLAUDE_CODE_ENABLE_TELEMETRY: '1' } });
        expect(readHookLog(nRepo).filter((l) => l.includes(`h09n1-${run}`) && l.includes('port.json is missing'))).toEqual([]);

        const second = await sessionStart(`h09n2-${run}`, '20.11.0');
        expect(second ?? '', 'throttled: no Node warning within 24 h').not.toMatch(nodeWarning);
        expect(second ?? '', 'the OTEL keys the first session wrote are in effect now').not.toMatch(otelLost);

        const patched = await sessionStart(`h09n3-${run}`, '26.15.0');
        expect(patched ?? '', 'a patched Node gets no warning').not.toMatch(nodeWarning);
        expect(readHookLog(nRepo, 'lifecycle-hook.js').filter((l) => l.includes('node-version warning shown'))).toHaveLength(1);
      } finally {
        // The shared receiver the bootstrapped SessionStart spawned (uploader role, 10-min idle).
        killUploaderOf(nHome);
      }
    });

    await test.step('14. FR-6: Read deny rules per launch dir — a subdirectory session and a linked-worktree session each get both rules (the installed root’s key file) in their own .claude/settings.local.json next to the root’s, once; a launch dir outside the installed root gets no .claude/; a broken root settings.local.json is left byte for byte with one warning and the session completes; no backup files, .gitignore and info/exclude untouched', async () => {
      const dRepo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:e2e/${run}/deny.git` });
      const dHome = makeFakeHome(dirs);
      receiverHomes.push(dHome);
      const dPlugin = await installBuiltPlugin(stand.url, dRepo);
      writeStandConfig(dRepo, stand.url, key.key);
      const readOrNull = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
      const excludeFile = path.join(dRepo, '.git', 'info', 'exclude');
      const gitignoreFile = path.join(dRepo, '.gitignore');
      const excludeBefore = readOrNull(excludeFile);
      const gitignoreBefore = readOrNull(gitignoreFile);
      const rules = denyRulesOf(dRepo);
      const localSettings = (dir: string) => path.join(dir, '.claude', 'settings.local.json');
      const denyOf = (dir: string): unknown => {
        const parsed: unknown = JSON.parse(fs.readFileSync(localSettings(dir), 'utf8'));
        return isRecord(parsed) && isRecord(parsed.permissions) ? parsed.permissions.deny : undefined;
      };
      const start = async (sessionId: string, launchDir: string) => {
        const runs = await runPluginEvent(
          dPlugin,
          { hook_event_name: 'SessionStart', source: 'startup', session_id: sessionId, cwd: launchDir },
          { home: dHome, env: { ...env, CLAUDE_PROJECT_DIR: launchDir } },
        );
        for (const r of runs) expect(r.code, `${sessionId}: ${r.stderr}`).toBe(0);
      };

      const sub = path.join(dRepo, 'packages', 'app');
      fs.mkdirSync(sub, { recursive: true });
      await start(`h09d1-${run}`, sub);
      expect(denyOf(dRepo), 'the installed root').toEqual(rules);
      expect(denyOf(sub), 'the subdirectory launch dir').toEqual(rules);
      await start(`h09d2-${run}`, sub);
      expect(denyOf(sub), 'a second session adds nothing').toEqual(rules);
      expect(denyOf(dRepo)).toEqual(rules);

      const wt = path.join(dirs.make('deny-wt'), 'wt');
      execFileSync('git', ['worktree', 'add', '-q', '-b', `wt-${run}`, wt], { cwd: dRepo, stdio: 'ignore' });
      await start(`h09d3-${run}`, wt);
      expect(denyOf(wt), 'the worktree denies the main checkout’s key file').toEqual(rules);

      // AC-5 (hook 4.3.0, session anchor): git runs in the launch dir. A session launched in the
      // worktree that `cd`s into a sibling repo still writes the worktree's git block (root,
      // worktreeRoot, branch) — the very block a session staying in the worktree writes; a session
      // staying in a subfolder of the main checkout writes the main checkout's, as before. The
      // prompt_start line is what the Stop uploads; it lands in the installed root's telemetry dir.
      const dSibling = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:e2e/${run}/deny-sibling.git` });
      const promptGit = async (sessionId: string, launchDir: string, cwd: string): Promise<Record<string, unknown>> => {
        const runs = await runPluginEvent(
          dPlugin,
          { hook_event_name: 'UserPromptSubmit', session_id: sessionId, cwd, prompt: 'ac-5' },
          { home: dHome, env: { ...env, CLAUDE_PROJECT_DIR: launchDir } },
        );
        for (const r of runs) expect(r.code, `${sessionId}: ${r.stderr}`).toBe(0);
        const file = path.join(telemetryDir(dRepo), `${sessionId}.jsonl`);
        const lines: unknown[] = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l): unknown => JSON.parse(l));
        const promptStart = lines.find((e) => isRecord(e) && e.event === 'prompt_start');
        if (!isRecord(promptStart) || !isRecord(promptStart.git)) throw new Error(`${sessionId}: no prompt_start git block in ${file}`);
        return promptStart.git;
      };
      const gitView = (g: Record<string, unknown>) => ({
        repo: g.repo,
        root: normalizePath(String(g.root)),
        worktreeRoot: normalizePath(String(g.worktreeRoot)),
        branch: g.branch,
      });
      const stayWt = gitView(await promptGit(`h09w1-${run}`, wt, wt));
      expect(stayWt, 'a session staying in the worktree: the worktree’s block, as before').toEqual({
        repo: `git@git.arrakis.test:e2e/${run}/deny.git`,
        root: normalizePath(dRepo),
        worktreeRoot: normalizePath(wt),
        branch: `wt-${run}`,
      });
      const movedWt = gitView(await promptGit(`h09w2-${run}`, wt, dSibling));
      expect(movedWt, 'a worktree launch that moved into the sibling keeps worktreeRoot and branch').toEqual(stayWt);
      const staySub = gitView(await promptGit(`h09w3-${run}`, sub, sub));
      expect(staySub, 'a session staying in the main checkout: unchanged').toEqual({
        repo: `git@git.arrakis.test:e2e/${run}/deny.git`,
        root: normalizePath(dRepo),
        worktreeRoot: normalizePath(dRepo),
        branch: 'main',
      });
      expect(fs.existsSync(path.join(dSibling, '.artisyn')), 'nothing written into the sibling').toBe(false);
      const movedLines = readHookLog(dRepo).filter((l) => l.includes('session moved out of launch repo'));
      expect(movedLines.filter((l) => l.includes(`h09w2-${run}`)), movedLines.join('\n')).toHaveLength(1);
      expect(movedLines.filter((l) => l.includes(`h09w1-${run}`) || l.includes(`h09w3-${run}`)), 'staying sessions never log a move').toEqual([]);

      const outside = dirs.make('deny-outside');
      await start(`h09d4-${run}`, outside);
      expect(fs.existsSync(path.join(outside, '.claude')), 'no .claude/ outside the installed root').toBe(false);

      const broken = '{ "permissions": { "deny": [ "Bash(rm:*)", broken';
      fs.writeFileSync(localSettings(dRepo), broken);
      await start(`h09d5-${run}`, dRepo);
      expect(fs.readFileSync(localSettings(dRepo), 'utf8'), 'byte for byte').toBe(broken);
      const warns = readHookLog(dRepo).filter((l) => l.includes(`h09d5-${run}`) && l.includes('user-state bootstrap: deny-rules:'));
      expect(warns, readHookLog(dRepo).join('\n')).toHaveLength(1);
      expect(warns[0]).toContain('was left unchanged');

      for (const dir of [dRepo, sub, wt]) {
        expect(fs.readdirSync(path.join(dir, '.claude')).filter((n) => /bak/i.test(n)), `${dir}: no backup file`).toEqual([]);
      }
      expect(readOrNull(excludeFile), 'info/exclude untouched').toBe(excludeBefore);
      expect(readOrNull(gitignoreFile), '.gitignore untouched').toBe(gitignoreBefore);
    });

    await test.step('15. session anchor (hook 4.3.0, AC-1/2/3/4/6): a session launched in the installed repo that cd-ed into a sibling git repo without a hook — prompts, a tool call, a sub-agent and two Stops with the sibling as payload cwd — registers with the launch repo, both Stop jobs run, its transcript, sub-agent and OTEL record reach the server under the launch repository only; the sibling gets no .artisyn/ and no repository row, a foreign transcript in the sibling’s project folder is never uploaded, and hook.log names the move once', async () => {
      // Its own repo pair and a fresh home the SessionStart bootstraps (shared receiver, uploader
      // role), so every Stop is handed to the receiver as a job — the setup where the receiver used
      // to refuse the moved session's register and jobs with `uploader-not-allowed` (the repo-local
      // uploader is not inside the sibling's git root).
      const mRemote = `git@git.arrakis.test:e2e/${run}/moved-launch.git`;
      const mRepoUrl = `https://git.arrakis.test/e2e/${run}/moved-launch`;
      const mRepo = makeFakeGitRepo(dirs, { remote: mRemote, branch: 'feature/moved' });
      const sibling = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:e2e/${run}/moved-sibling.git` });
      const mHome = makeFakeHome(dirs);
      receiverHomes.push(mHome);
      const mPlugin = await installBuiltPlugin(stand.url, mRepo);
      writeStandConfig(mRepo, stand.url, key.key, { otelEnabled: true, otelRealtime: false });
      const msid = `h09m-${run}`;
      const mAgent = `agent-${run}m1`;
      const foreignSid = `h09f-${run}`;
      const mEnv = { ...env, CLAUDE_PROJECT_DIR: mRepo };
      const mFire = async (input: HookInput, timeoutMs = 60_000) => {
        const runs = await runPluginEvent(mPlugin, { ...input, session_id: msid }, { home: mHome, env: mEnv, timeoutMs });
        for (const r of runs) expect(r.code, `${String(input.hook_event_name)}: ${r.stderr}`).toBe(0);
      };
      const sidLines = () => readHookLog(mRepo).filter((l) => l.includes(`[${msid}]`));

      // Claude Code writes the session's transcripts under the launch dir's project slug.
      const t0 = Date.now() - 5 * 60_000;
      const at = (s: number) => new Date(t0 + s * 1000).toISOString();
      const mTranscript = path.join(claudeProjectDir(mHome, mRepo), `${msid}.jsonl`);
      const turn = (n: number, cwd: string, prompt: string) => [
        { type: 'user', uuid: `m-u${n}`, sessionId: msid, timestamp: at(n * 60), cwd, gitBranch: 'feature/moved', message: { role: 'user', content: prompt } },
        {
          type: 'assistant', uuid: `m-a${n}`, parentUuid: `m-u${n}`, sessionId: msid, timestamp: at(n * 60 + 5), cwd,
          message: { id: `msg-${run}-m${n}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 900, output_tokens: 80 }, content: [{ type: 'text', text: `done ${n}` }] },
        },
      ];
      fs.writeFileSync(mTranscript, ndjson([...turn(0, mRepo, 'look at the sibling app'), ...turn(1, sibling, 'fix the sibling build')]));
      fs.writeFileSync(
        path.join(subagentsDir(mHome, mRepo, msid), `${mAgent}.jsonl`),
        ndjson([
          { type: 'user', uuid: 'm-sa-u1', sessionId: msid, isSidechain: true, timestamp: at(70), cwd: sibling, message: { role: 'user', content: 'review the sibling fix' } },
          {
            type: 'assistant', uuid: 'm-sa-a1', parentUuid: 'm-sa-u1', sessionId: msid, isSidechain: true, timestamp: at(75), cwd: sibling,
            message: { id: `msg-${run}-msa`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 300, output_tokens: 40 }, content: [{ type: 'text', text: 'Fine.' }] },
          },
        ]),
      );
      // AC-3: an earlier session started in the sibling left its own project folder behind.
      fs.writeFileSync(
        path.join(claudeProjectDir(mHome, sibling), `${foreignSid}.jsonl`),
        ndjson([{ type: 'user', uuid: 'f-u1', sessionId: foreignSid, timestamp: at(-600), cwd: sibling, message: { role: 'user', content: 'foreign session' } }]),
      );

      // SessionStart in the launch repo: bootstraps the home, spawns the shared receiver, registers.
      await mFire({ hook_event_name: 'SessionStart', source: 'startup', cwd: mRepo }, 120_000);
      const heartbeat = path.join(mHome, '.artisyn', 'upload', 'heartbeat.json');
      await expect.poll(() => fs.existsSync(heartbeat), { timeout: 20_000, message: 'the shared receiver took the uploader role' }).toBe(true);
      const otelState = path.join(mHome, '.artisyn', 'otel');
      const sharedPort = readJson<{ port: number }>(path.join(otelState, 'port.json')).port;

      // The session moves: every later event carries the sibling as its cwd. The re-arm throttle
      // is cleared so the first moved prompt registers again from there.
      fs.rmSync(path.join(workDir(mRepo), 'otel-receiver-spawn.json'), { force: true });
      await mFire({ hook_event_name: 'UserPromptSubmit', prompt: 'fix the sibling build', cwd: sibling });
      await mFire({
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_use_id: 'toolu_m1',
        cwd: sibling,
        tool_input: { file_path: path.join(sibling, 'README.md'), old_string: 'scenario', new_string: 'sibling' },
        tool_response: { filePath: path.join(sibling, 'README.md'), structuredPatch: [{ lines: ['-scenario', '+sibling'] }] },
      });
      await mFire({ hook_event_name: 'SubagentStop', agent_id: `${run}m1`, agent_transcript_path: path.join(subagentsDir(mHome, mRepo, msid), `${mAgent}.jsonl`), cwd: sibling });

      // The session's OTEL record goes to the receiver and is routed to the launch repo's otel dir.
      const otlp = await rawRequest(sharedPort, '/v1/logs', {
        resourceLogs: [{
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'claude-code' } }] },
          scopeLogs: [{
            scope: { name: 'com.anthropic.claude_code.events', version: '1.0.0' },
            logRecords: [{
              timeUnixNano: `${BigInt(Date.now()) * 1_000_000n}`,
              body: { stringValue: 'claude_code.user_prompt' },
              attributes: [{ key: 'session.id', value: { stringValue: msid } }, { key: 'event.name', value: { stringValue: 'user_prompt' } }],
            }],
          }],
        }],
      });
      expect(otlp.status, otlp.body).toBe(200);
      const mOtelDir = path.join(workDir(mRepo), 'telemetry', 'otel', msid);
      expect(fs.existsSync(mOtelDir) ? fs.readdirSync(mOtelDir).filter((n) => n.endsWith('.jsonl')) : [], 'routed to the launch repo').toHaveLength(1);

      // Two Stops from the sibling: each hands a job to the receiver, and each job runs.
      const jobs: string[] = [];
      for (const prompt of ['', 'and add a test there']) {
        if (prompt) await mFire({ hook_event_name: 'UserPromptSubmit', prompt, cwd: sibling });
        await mFire({ hook_event_name: 'Stop', transcript_path: mTranscript, cwd: sibling });
        const queuedLine = readHookLog(mRepo, 'send-logs-hook.js').filter((l) => l.includes(`[${msid}]`) && l.includes('queued: job=')).at(-1) ?? '';
        const queued = /queued: job=(\S+) gitRoot=(.+?) uploader=(.+?) elapsedMs=\d+/.exec(queuedLine);
        expect(queued, `AC-6: the queued line names gitRoot and uploader: ${sidLines().join('\n')}`).not.toBeNull();
        expect(jobs, 'a new job per Stop').not.toContain(queued![1]);
        expect(normalizePath(queued![2]), 'the job’s gitRoot is the launch repo').toBe(normalizePath(mRepo));
        expect(normalizePath(queued![3]), 'the repo-local uploader').toBe(normalizePath(path.join(mPlugin, 'scripts', 'send-logs-hook.js')));
        jobs.push(queued![1]);
        await expect
          .poll(() => readHookLog(mRepo, 'send-logs-hook.js').some((l) => l.includes(`run-job done: ${queued![1]}`)), { timeout: 60_000, message: `run-job done: ${queued![1]}` })
          .toBe(true);
      }

      // AC-1: every register of the session was accepted with the launch repo as its git root.
      const registers = sidLines().filter((l) => /otel shared receiver (announced|re-armed) on /.test(l));
      expect(registers.some((l) => l.includes('[telemetry-hook.js]') && l.includes('re-armed')), `a moved prompt re-armed: ${sidLines().join('\n')}`).toBe(true);
      for (const l of registers) expect(l, 'register accepted').toContain('status=ok');
      expect(sidLines().filter((l) => l.includes('otel shared register on')), 'no refused register').toEqual([]);
      await expect
        .poll(() => {
          try {
            const reg = readJson<{ sessions?: Record<string, { gitRoot?: string }> }>(path.join(otelState, 'registry.json'));
            const gitRoot = reg.sessions?.[msid]?.gitRoot;
            return gitRoot ? normalizePath(gitRoot) : null;
          } catch {
            return null;
          }
        }, { timeout: 15_000, message: 'the registry keeps the launch repo as the session’s git root' })
        .toBe(normalizePath(mRepo));
      const receiverLog = fs.existsSync(path.join(otelState, 'receiver.log')) ? fs.readFileSync(path.join(otelState, 'receiver.log'), 'utf8') : '';
      expect(receiverLog, 'the receiver refused nothing').not.toMatch(/uploader-not-allowed|foreign-project/);
      const failedDir = path.join(mHome, '.artisyn', 'upload', 'failed');
      expect(fs.existsSync(failedDir) ? fs.readdirSync(failedDir) : [], 'no job in failed/').toEqual([]);

      // AC-1 / AC-3 on the server: transcript, sub-agent and OTEL record arrived; the foreign one did not.
      await expect.poll(() => uploadsMeasured(db, msid), { timeout: 30_000, message: 'the moved session’s transcript' }).toBeGreaterThan(0);
      await expect.poll(() => uploadsMeasured(db, msid, 'claude-otel'), { timeout: 30_000, message: 'its OTEL chunk' }).toBeGreaterThan(0);
      await expect
        .poll(async () => (await db.query<{ parent_session_id: string | null }>('SELECT parent_session_id FROM sessions WHERE session_id = $1', [mAgent])).rows[0]?.parent_session_id ?? null, { timeout: 30_000, message: 'the sub-agent under the session' })
        .toBe(msid);
      await waitForQueueIdle(db, owner.id, { timeoutMs: 30_000 });
      expect(await uploadsMeasured(db, foreignSid), 'the sibling’s own transcript is never uploaded').toBe(0);
      const foreignRows = await db.query('SELECT 1 FROM sessions WHERE session_id = $1', [foreignSid]);
      expect(foreignRows.rows, 'no session row for the foreign transcript').toEqual([]);

      // AC-4: the session belongs to the launch repository only; the sibling has no repository row.
      const mRepoId = await ownRepoId(owner.api, mRepoUrl);
      const listed = (await (await owner.api.get(`/api/v1/repositories/${mRepoId}/sessions`)).json()) as SessionRow[];
      expect(listed.find((s) => s.sessionId === msid)?.gitBranch, 'listed under the launch repository on its branch').toBe('feature/moved');
      const linked = await db.query<{ repo_url: string }>(
        `SELECT DISTINCT r.repo_url FROM logs l
           JOIN sessions s ON s.id = l.session_id
           JOIN log_repositories lr ON lr.log_id = l.id
           JOIN repositories r ON r.id = lr.repo_id
          WHERE s.session_id = $1`,
        [msid],
      );
      expect(linked.rows.map((r) => r.repo_url), 'linked to the launch repository only').toEqual([mRepoUrl]);
      const siblingRepos = await db.query('SELECT 1 FROM repositories WHERE repo_url LIKE $1', [`%/${run}/moved-sibling%`]);
      expect(siblingRepos.rows, 'no repository row for the sibling').toEqual([]);

      // AC-2: nothing in the sibling; the launch repo's hook.log holds every script's lines.
      expect(fs.existsSync(path.join(sibling, '.artisyn')), 'no .artisyn/ in the sibling').toBe(false);
      for (const script of ['lifecycle-hook.js', 'telemetry-hook.js', 'send-logs-hook.js', 'post-turn-analysis-hook.js']) {
        expect(sidLines().some((l) => l.includes(`[${script}]`)), `${script} logged into the launch repo`).toBe(true);
      }

      // AC-6: one move line per session per cwd checkout root, naming both roots and CLAUDE_PROJECT_DIR.
      const moved = sidLines().filter((l) => l.includes('session moved out of launch repo'));
      expect(moved, sidLines().join('\n')).toHaveLength(1);
      const parts = /launchRepo=(.+?) cwdGitRoot=(.+?) CLAUDE_PROJECT_DIR=(.+?) — anchored to (.+)$/.exec(moved[0]);
      expect(parts, moved[0]).not.toBeNull();
      expect(normalizePath(parts![1]), 'launchRepo').toBe(normalizePath(mRepo));
      expect(normalizePath(parts![2]), 'cwdGitRoot').toBe(normalizePath(sibling));
      expect(parts![3]).toBe(mRepo);
      expect(normalizePath(parts![4]), 'anchored to the launch dir').toBe(normalizePath(mRepo));
    });

    await test.step('no visible window: no .vbs in the plugin, windowsHide in its launcher, no hidden-launch files in TEMP', async () => {
      const files = fs.readdirSync(path.join(plugin, 'scripts'));
      expect(files.filter((n) => n.toLowerCase().endsWith('.vbs'))).toEqual([]);
      // Hook 5.0.0+: spawn-hidden.js ships inside the bundles of the entries that spawn (not as a file).
      expect(fs.readFileSync(path.join(plugin, 'scripts', 'lifecycle-hook.js'), 'utf8')).toMatch(/windowsHide:\s*true/);
      if (process.platform === 'win32') {
        expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('artisyn-hidden-launch-'))).toEqual([]);
      }
    });
  } finally {
    for (const home of receiverHomes) killUploaderOf(home);
    resetBaseline();
    dirs.cleanup();
  }
});
