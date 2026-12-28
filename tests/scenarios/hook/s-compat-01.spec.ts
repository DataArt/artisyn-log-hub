// S-COMPAT-01. Old hooks against the new server
// (docs/qaa-overview/scenarios/04-ingest-hook-installer-platform.md §S-COMPAT-01; layer API; no
// mode in the design → mode A only — the auth mode does not matter here, scenario audit 2026-12-08).
//
// The «frozen clients» are the real hook scripts of two historical versions, frozen once by
// `scripts/scenarios/freeze-legacy-hook.mjs` into tests/fixtures/legacy-hooks/<ver>/ (FROZEN.json
// names the commit). They run unchanged, from a throwaway copy, as Claude Code would run them:
// UserPromptSubmit (`telemetry-hook.js`) then Stop (`send-logs-hook.js`). Expectations follow
// impl-plan DD SC5, which overrides the design text:
//   - 1.6.2 — the last version before 1.7.0. It uploads only to `POST /api/v1/logs`, which the
//     server no longer has (DD SC3): every upload is a 404, and the hook fails OPEN — exit 0
//     within its timeout, every file counted as failed (`done: … failed=N`, N > 0), the manifest
//     untouched so nothing is lost locally, and nothing reaches the server;
//   - 2.6.1 — the last version before 2.8.0 (there is no 2.7.x in the history of version.json):
//     its v2 uploads succeed — single requests, sub-agents with their parents and workflow run,
//     a hook-status older than the baseline («outdated»), and the chunked form of that version
//     (900 KB chunks, `uploadId`/`chunkIndex`/`totalChunks`, `totalSize` on chunk 0) including a
//     resume from `.claude-logs.pending` after a failed chunk.
//
// Code facts that differ from the design text:
//   - the design's three hand-written clients (`legacy-1.6.0`, `-1.8.0`, `-2.7.0`) became the two
//     real frozen hooks above (DD SC5), so steps 1–3 (v1 201/400) are now «v1 is gone, the old
//     hook fails open», and steps 4–6 run on 2.6.1;
//   - step 7 (`perToolDetailSupported` in `mcp-config`) is not exercised: 2.6.1's MCP config
//     shape is covered by its harness upload being accepted, the per-tool contract is
//     S-HOOK-09's;
//   - step 9's «snapshot» is the response form each frozen client depends on, asserted inline:
//     201 + JSON `{warnings: []}` for a single request, `{complete: false}` then
//     `{complete: true, warnings: [...]}` for chunks.
//
// Steps 9–9b (2026-11-23-session-logs-streaming, DD-34): 2.6.1 sends none of the new upload
// params, gets none of the new response fields, and a second Stop is accepted exactly as before
// (its own old-format manifest keeps working next to the server-side hash skip).
//
// Steps 10–11 (OKF tab, 2026-11-21): 2.6.1 predates the OKF snapshot AND the `git.root` field, so
// its session is never bound (`okf_snapshot_id` null); a hook between the two (root sent, no
// snapshot; no frozen copy exists) is uploaded inline with helpers/okf.ts. Without a snapshot the
// KB folders are unknown: both get `snapshot: null`, no numbers, and the one-line «No KB snapshot
// — update the hook.» state.
// Step 11b: a hook from 2.26.0 to 3.0.x sends a snapshot without front-matter metadata — reads
// are counted (hot files, explorer) and one «Update the hook…» line replaces Versions and Wrong
// format.
//
// Steps 12–13 (2026-10-30 OTEL tabs, AC-10 / AC-11):
//   - 2.28.0 — the last hook without OTEL traces and the realtime channel. Its real Stop uploads
//     the transcript, and its `--otel-sweep` run (what the 2.28.0 receiver launches on a quiet
//     minute) ships the OTEL chunk the receiver wrote: `signal:"logs"` lines only, no
//     `hookVersion` field. The OTEL tabs show the full chart and the hidden breakdown, the
//     waterfall's place says «No traces — upgrade the hook», and the slow banner names the hook;
//   - 1.6.2 never reaches the server (steps 1–3) and 2.6.1 predates OTEL in the project config
//     (its OTEL is off): the 2.6.1 session and its repository show the OTEL empty state, every
//     other session view is unchanged.
//
// Steps 14–15 (2026-10-30 shared receiver, AC-A3, DD-22): 2.28.0 is also the last per-project-
// receiver hook. Next to a running shared receiver (current hook, fake home with port.json and
// token) it keeps re-arming and registering on its own `otelReceiverPort`; pointed at the shared
// port by a stale config, its unauthenticated register and shutdown get 401, the shared receiver
// stays up, and its own receiver launched there exits 0 on EADDRINUSE.
//
// Steps 16–17 (2026-11-18 receiver upload queue, hook 3.0.0): 2.32.3 — the last hook before the
// upload job queue — on the same repo and the same user as a 3.0.0 hook:
//   - 16: the frozen 2.32.3 `Stop`, the 3.0.0 `prompt-upload-hook.js` and a 3.0.0 `--run-job`
//     started together share the per-repo `.upload.lock`: a recording proxy that holds each log
//     upload 500 ms never sees two in flight, the losers skip (or exit 12, busy), and a retry gets
//     every session onto the server;
//   - 17: the frozen 2.32.3 `otel-receiver.js` holds the shared port and writes no heartbeat. A
//     3.0.0 `Stop` therefore uploads in-process and spawns its own 3.0.0 receiver, which takes the
//     uploader role queue-only (port busy); the next `Stop` hands off a job and that receiver runs
//     it. The detached 3.0.0 receiver is killed through its `uploader.lock` pid at the end.
//
// Steps 18–19 (2026-11-24 traffic optimization, hook 3.3.0 append uploads): 3.1.0 — the hook of
// the last release (`v1.5.1`) — re-sends a grown transcript whole on `POST /api/v2/logs` and the new
// server stores it as before; the current hook sends the second Stop's new lines to
// `POST /api/v2/logs/append` and the stored body still equals the file.
//
// Step 20 (2026-12-04 public-deploy-hardening, FR-29): 3.4.0 — the hook of the previous release
// (`v1.5.5`) — uploads with a format-2 key (`<slug>-<26>-<26>`): hooks treat the key as opaque.
// Every frozen hook in this scenario runs with the run's key, which the server now issues as format 2.
//
// Steps 21–25 (2026-12-09 hook 4.0.0 self-bootstrap, FR-10 / FR-11, AC-10 / 10a / 10b / 11): on
// fresh fake homes where no installer ever ran, the current hook's SessionStart creates the
// per-user state itself and runs shared at once; a frozen 2.28.0 keeps its own per-project
// receiver and a frozen 3.4.0 uses the state the current hook wrote without writing it; `bin/` is
// upgraded but never downgraded; a foreign collector is left byte for byte with one warn; an
// unwritable state dir degrades to the legacy mode with one warn and still uploads.
//
// Steps 26–32 (2026-12-10 receiver registry without the API key, hook 4.1.0, FR-5 / FR-8; a
// second test of this file, no stand): the frozen 4.0.0 receiver loads the keyless registry and
// accepts the 4.1.0 register body; a 4.1.0 SessionStart replaces it (authenticated shutdown, own
// copy), at most once per 60 s, never a same-version one; a 4.0.0 hook shares the new receiver and
// streams with its registered key while nothing persists a key; a receiver started mid-session is
// replaced at the UserPromptSubmit re-arm; a replacement that still comes up older leaves a
// receiver answering and backs off after 3 failures; a key only in the tracked log-hub.json streams.
//
// Steps 33–34 (2026-12-10 otel-loss-waf-heal, FR-8; in the first test, after step 25): the frozen
// 4.0.0 hook (same upload and gzip code as 3.7.1; no 3.7.x fixture exists) against the new server
// that stages bodies as received, and the current hook against a fake older Log Hub that never
// advertises zstd — it only ever sends gzip.
//
// Step 35 (2026-12-10 strip transcript images): the frozen 4.0.0 hook uploads base64 image / PDF
// payloads as is; the new server stores stubs and derives the same image stats as from the
// current hook's (already stubbed) upload.
//
// Replaces:
//   - server/test/upload-queue.e2e-spec.ts — «v1 unmodified» (1)
//   - server/test/logs.e2e-spec.ts — empty-response checks (2)
//   - server/src/logs/artisyn-extractor.spec.ts — «old hook compatibility» (≈ 3)
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import * as zlib from 'zlib';
import { test, expect } from '../fixtures';
import { createApiKey } from '../helpers/api-key';
import {
  authedRequest,
  claudeProjectDir,
  copyToolDir,
  copyToolDirTo,
  freeLoopbackPort,
  isRecord,
  makeFakeGitRepo,
  makeFakeHome,
  QUIET_HOOK_CONFIG,
  rawRequest,
  readHookLog,
  REPO_ROOT,
  runNodeScript,
  runPromptUpload,
  runScript,
  runToken,
  sharedHello,
  spawnReceiver,
  startFakeLogHub,
  startSharedReceiver,
  startTcpForwarder,
  stopReceiver,
  subagentsDir,
  tempDirs,
  waitForExit,
  waitForPort,
  writeConfig,
  writeSharedState,
  writeStandConfig,
  type FakeLogHub,
  type HookRun,
  type ReceiverProcess,
  type TempDirs,
} from '../helpers/hook-process';
import { ndjson, queueRowCount, sessionRowCount, storedBody } from '../helpers/ingest';
import { writeClaudeSettings } from '../helpers/installer';
import { uploadOkfSessionTree } from '../helpers/okf';
import { callLines, chunkBody, floor5m, otelTurn, transcriptBodies } from '../fixtures/otel/otel-lines';
import { COUNTED_IMAGES, imageTranscript, payloadsIn, stubbedRows } from '../fixtures/binary/binary-payloads';
import { repoFacts, sessionOtel, waitForOtelProjected } from '../helpers/otel';
import { ownRepoId } from '../helpers/prompt-session';
import { waitForQueueIdle } from '../helpers/queue';
import { openSession, selectSessionTab } from '../helpers/session-view';
import { scaled } from '../../timeout-scale';

const LEGACY_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'legacy-hooks');
const PROMPT = 'compat: fix the old bug';

interface Frozen {
  commit: string;
  version: string;
}

/** A throwaway copy of a frozen hook (the fixture itself is never written to). */
function copyFrozenHook(dirs: TempDirs, version: string): { toolDir: string; frozen: Frozen } {
  const src = path.join(LEGACY_DIR, version);
  const frozen = JSON.parse(fs.readFileSync(path.join(src, 'FROZEN.json'), 'utf8')) as Frozen;
  const toolDir = dirs.make(`legacy-${version}`);
  fs.cpSync(src, toolDir, { recursive: true, filter: (p) => path.basename(p) !== 'FROZEN.json' });
  return { toolDir, frozen };
}

function hookLogLines(file: string): string[] {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  } catch {
    return [];
  }
}

/** `done: uploaded=… skipped=… failed=… total=…` of the last Stop in a hook.log. */
function lastDone(lines: string[]): { uploaded: number; failed: number; total: number } {
  const done = [...lines].reverse().find((l) => l.includes('done: uploaded='));
  const m = done?.match(/uploaded=(\d+) skipped=\d+ failed=(\d+) total=(\d+)/);
  if (!m) throw new Error(`no «done:» line in hook.log:\n${lines.join('\n')}`);
  return { uploaded: Number(m[1]), failed: Number(m[2]), total: Number(m[3]) };
}

function transcriptLines(sid: string, branch: string, cwd: string, turns: number, padBytes = 0): object[] {
  const t0 = Date.now() - 30 * 60_000;
  const rows: object[] = [];
  for (let i = 0; i < turns; i += 1) {
    const at = (s: number) => new Date(t0 + (i * 60 + s) * 1000).toISOString();
    rows.push({ type: 'user', uuid: `u${i}`, sessionId: sid, timestamp: at(0), cwd, gitBranch: branch, message: { role: 'user', content: i === 0 ? PROMPT : `turn ${i}` } });
    rows.push({
      type: 'assistant', uuid: `a${i}`, parentUuid: `u${i}`, sessionId: sid, timestamp: at(5),
      message: {
        id: `msg-${sid}-${i}`, role: 'assistant', model: 'claude-sonnet-4-6',
        usage: { input_tokens: 100 + i, output_tokens: 20 },
        content: [{ type: 'text', text: padBytes > 0 ? 'x'.repeat(padBytes) : `answer ${i}` }],
      },
    });
  }
  return rows;
}

interface ProxiedCall {
  /** The request path, e.g. `/api/v2/logs` or `/api/v2/logs/append` (hook 3.3.0). */
  path: string;
  query: URLSearchParams;
  status: number;
  contentType: string;
  body: string;
}

interface StandProxy {
  url: string;
  calls: ProxiedCall[];
  /** When set, a chunk with this `chunkIndex` is answered 500 without reaching the stand. */
  failChunk: string | null;
  /** Each log upload (`…/logs`) is held this long before it is forwarded (default 0). */
  delayMs: number;
  /** The most log uploads that were in flight at the same time (step 16: the upload lock). */
  maxInFlight: number;
  close(): Promise<void>;
}

/** A loopback proxy in front of the stand that records every log upload and its response. */
async function startStandProxy(standUrl: string): Promise<StandProxy> {
  const target = new URL(standUrl);
  const calls: ProxiedCall[] = [];
  const proxy: StandProxy = { url: '', calls, failChunk: null, delayMs: 0, maxInFlight: 0, close: async () => undefined };
  let inFlight = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    const isUpload = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.endsWith('/logs');
    if (isUpload) {
      inFlight += 1;
      proxy.maxInFlight = Math.max(proxy.maxInFlight, inFlight);
      res.on('close', () => {
        inFlight -= 1;
      });
    }
    const forward = () => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const query = reqUrl.searchParams;
      const reqPath = reqUrl.pathname;
      if (proxy.failChunk !== null && query.get('chunkIndex') === proxy.failChunk) {
        calls.push({ path: reqPath, query, status: 500, contentType: 'application/json', body: '{"message":"injected"}' });
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{"message":"injected"}');
        return;
      }
      const body = Buffer.concat(chunks);
      const headers = { ...req.headers, host: target.host, 'content-length': String(body.length) };
      const upstream = http.request(
        { host: target.hostname, port: target.port, path: req.url, method: req.method, headers, agent: false },
        (up) => {
          const out: Buffer[] = [];
          up.on('data', (c: Buffer) => out.push(c));
          up.on('end', () => {
            const text = Buffer.concat(out).toString('utf8');
            calls.push({ path: reqPath, query, status: up.statusCode ?? 0, contentType: String(up.headers['content-type'] ?? ''), body: text });
            res.writeHead(up.statusCode ?? 502, up.headers);
            res.end(text);
          });
        },
      );
      upstream.on('error', () => {
        res.writeHead(502);
        res.end();
      });
      upstream.end(body);
    };
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (isUpload && proxy.delayMs > 0) setTimeout(forward, proxy.delayMs);
      else forward();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('proxy has no TCP address');
  proxy.url = `http://127.0.0.1:${addr.port}`;
  proxy.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return proxy;
}

function expectRunOk(run: HookRun, what: string): void {
  expect(run.code, `${what}: ${run.stderr}`).toBe(0);
}

/** `<home>/.artisyn/upload` — the per-user upload queue state of hook 3.0.0 (DD-2). */
function uploadStateDir(home: string): string {
  return path.join(home, '.artisyn', 'upload');
}

/** Job files (no claims, no temp files) in `<home>/.artisyn/upload/queue/`. */
function queuedJobs(home: string): string[] {
  const dir = path.join(uploadStateDir(home), 'queue');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => !n.startsWith('.') && (n.endsWith('.json') || n.endsWith('.claim'))).sort() : [];
}

function readJsonOrNull(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** A fresh uploader heartbeat (DD-6), as if a 3.0.0 receiver held the uploader role. */
function writeFakeHeartbeat(home: string): string {
  const file = path.join(uploadStateDir(home), 'heartbeat.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    schema: 1, pid: process.pid, version: '3.0.0', capabilities: ['shared', 'upload-queue-v1'],
    uploadContract: 1, listening: true, startedAt: new Date().toISOString(), ts: Date.now(),
  }));
  return file;
}

/**
 * Best effort: kill the receiver that holds `<home>/.artisyn/upload/uploader.lock` — one a hook run
 * spawned detached (DD-7), so the scenario has no handle on it.
 */
function killUploaderOf(home: string | undefined): void {
  if (!home) return;
  const lock = readJsonOrNull(path.join(uploadStateDir(home), 'uploader.lock'));
  if (!lock || typeof lock.pid !== 'number' || lock.pid === process.pid) return;
  try {
    process.kill(lock.pid);
  } catch {
    // already gone
  }
}

/** `GET …/sessions/:id/okf-usage` — the fields this scenario reads. */
interface OkfUsage {
  snapshot: { branch: string | null; takenAt: string; hasMeta: boolean } | null;
  summary: { unitsRead: number; unitsTotal: number; reads: number; tokens: number; cost: number | null; spend: number | null };
  versions: unknown[];
  format: unknown;
  files: Array<{ path: string; units: number }>;
  folders: unknown[];
}

/** The response without a KB snapshot: every array empty, every number zero. */
const NO_OKF_SNAPSHOT = {
  snapshot: null,
  summary: { unitsRead: 0, reads: 0, tokens: 0, cost: null, spend: null },
  versions: [],
  format: null,
  files: [],
  folders: [],
};

test('@S-COMPAT-01 frozen 1.6.2, 2.6.1 and 2.28.0 hooks against the current server @mode-a', async ({ api, db, users, stand, page }) => {
  test.setTimeout(480_000);
  const run = runToken();
  const dirs = tempDirs();
  let proxy: StandProxy | undefined;
  let lockProxy: StandProxy | undefined;
  let appendProxy: StandProxy | undefined;
  let shared: ReceiverProcess | undefined;
  let legacyReceiver: ReceiverProcess | undefined;
  let legacyShared: ReceiverProcess | undefined;
  let queueHome: string | undefined;
  // Fake homes whose current-hook SessionStart spawned a detached shared receiver (steps 21–25).
  const bootHomes: string[] = [];
  try {
    const owner = await users.user('user', { label: 'compat-owner' });
    const key = await createApiKey(owner.api);

    await test.step('1–3. 1.6.2 (v1 only): every upload is a 404, the hook fails open, nothing reaches the server', async () => {
      const { toolDir, frozen } = copyFrozenHook(dirs, '1.6.2');
      expect(frozen.version).toBe('1.6.2');
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v16.git` });
      const home = makeFakeHome(dirs);
      const sid = `c16-${run}`;
      fs.writeFileSync(path.join(toolDir, '.env'), `SERVER_URL=${stand.url}\nSEND_LOGS_TIMEOUT_MS=5000\nCTX_PROJECT=compat\n`);
      fs.writeFileSync(path.join(toolDir, '.env.local'), `API_KEY=${key.key}\n`);
      fs.writeFileSync(path.join(claudeProjectDir(home, repo), `${sid}.jsonl`), ndjson(transcriptLines(sid, 'main', repo, 1)));

      const prompt = await runScript(toolDir, 'telemetry-hook.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: repo, prompt: PROMPT }, { home });
      expectRunOk(prompt, 'UserPromptSubmit');
      const telemetry = path.join(repo, '.ai_work_dir', 'telemetry');
      expect(fs.existsSync(path.join(telemetry, `${sid}.jsonl`)), '1.6.2 writes its own telemetry dir').toBe(true);

      const stop = await runScript(toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 20_000 });
      expectRunOk(stop, 'Stop');
      expect(stop.elapsedMs, 'a 404 is answered at once — no waiting out the timeout').toBeLessThan(scaled(15_000));

      const log = hookLogLines(path.join(repo, '.ai_work_dir', 'hook.log'));
      const fails = log.filter((l) => l.includes('[fail]'));
      expect(fails.length, log.join('\n')).toBeGreaterThan(0);
      expect(log.some((l) => l.includes('HTTP 404')), 'the log names the 404').toBe(true);
      const done = lastDone(log);
      expect(done.failed).toBeGreaterThan(0);
      expect(done.uploaded).toBe(0);
      expect(done.failed).toBe(done.total);
      expect(fs.existsSync(path.join(telemetry, '.claude-logs.sent')) ? fs.readFileSync(path.join(telemetry, '.claude-logs.sent'), 'utf8').trim() : '', 'nothing marked as sent, so nothing is lost locally').toBe('');

      expect(await sessionRowCount(db, sid)).toBe(0);
      expect(await queueRowCount(db, sid)).toBe(0);
      const v1 = await api.post('/api/v1/logs', {
        params: { type: 'artisyn', sessionId: sid },
        headers: { 'Content-Type': 'application/x-ndjson', 'X-API-Key': key.key },
        data: ndjson([{ event: 'prompt_start', session_id: sid, prompt: PROMPT }]),
      });
      expect(v1.status(), 'the request 1.6.2 sends').toBe(404);
    });

    const v26 = await test.step('setup 2.6.1: frozen hook, project config on the stand through a recording proxy, a session with nested and workflow sub-agents', async () => {
      const { toolDir, frozen } = copyFrozenHook(dirs, '2.6.1');
      expect(frozen.version).toBe('2.6.1');
      proxy = await startStandProxy(stand.url);
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v26.git`, branch: 'feature/compat' });
      const home = makeFakeHome(dirs);
      writeStandConfig(repo, proxy.url, key.key);
      const sid = `c26-${run}`;
      // The main agent also reads a KB article (step 10): 2.6.1 sends no repo root, so the server
      // cannot place the read in the repository and stores no OKF row for it.
      const kbRead = [
        {
          type: 'assistant', uuid: 'kb-a', parentUuid: 'a1', sessionId: sid, timestamp: new Date(Date.now() - 25 * 60_000).toISOString(), cwd: repo,
          message: { id: `msg-${sid}-kb`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 50, output_tokens: 5 },
            content: [{ type: 'tool_use', id: 'toolu_kb_1', name: 'Read', input: { file_path: path.join(repo, 'docs', 'kb', 'guide.md') } }] },
        },
        {
          type: 'user', uuid: 'kb-r', parentUuid: 'kb-a', sessionId: sid, timestamp: new Date(Date.now() - 25 * 60_000 + 1000).toISOString(), cwd: repo,
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_kb_1', content: '# Guide\n'.repeat(50) }] },
        },
      ];
      fs.writeFileSync(path.join(claudeProjectDir(home, repo), `${sid}.jsonl`), ndjson([...transcriptLines(sid, 'feature/compat', repo, 2), ...kbRead]));
      const agents = subagentsDir(home, repo, sid);
      const sub = (agentId: string) => ndjson([
        { type: 'user', uuid: `${agentId}-u`, sessionId: sid, isSidechain: true, timestamp: new Date(Date.now() - 20 * 60_000).toISOString(), message: { role: 'user', content: 'sub task' } },
        { type: 'assistant', uuid: `${agentId}-a`, parentUuid: `${agentId}-u`, sessionId: sid, isSidechain: true, timestamp: new Date(Date.now() - 19 * 60_000).toISOString(),
          message: { id: `msg-${agentId}`, role: 'assistant', model: 'claude-haiku-4-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: 'done' }] } },
      ]);
      const outer = `agent-${run}o1`;
      const inner = `agent-${run}i1`;
      const plain = `agent-${run}p1`;
      fs.writeFileSync(path.join(agents, `${outer}.jsonl`), sub(outer));
      fs.writeFileSync(path.join(agents, `${inner}.jsonl`), sub(inner));
      fs.writeFileSync(path.join(agents, `${inner}.meta.json`), JSON.stringify({ parentAgentId: `${run}o1` }));
      fs.writeFileSync(path.join(agents, `${plain}.jsonl`), sub(plain));
      const wfDir = path.join(agents, 'workflows', `wf_${run}`);
      fs.mkdirSync(wfDir, { recursive: true });
      const wfAgent = `agent-${run}w1`;
      fs.writeFileSync(path.join(wfDir, `${wfAgent}.jsonl`), sub(wfAgent));
      return { toolDir, repo, home, sid, outer, inner, plain, wfAgent, wfRun: `wf_${run}` };
    });

    const fire = async (event: 'UserPromptSubmit' | 'Stop') => {
      const script = event === 'Stop' ? 'send-logs-hook.js' : 'telemetry-hook.js';
      const r = await runScript(v26.toolDir, script, { hook_event_name: event, session_id: v26.sid, cwd: v26.repo, prompt: PROMPT }, { home: v26.home, timeoutMs: 30_000 });
      expectRunOk(r, event);
      return r;
    };
    const hookLog = () => hookLogLines(path.join(v26.repo, '.artisyn', 'ai_work_dir', 'hook.log'));

    await test.step('6. 2.6.1 uploads by v2: the session, its repository and branch, sub-agents under their parents, the workflow run', async () => {
      await fire('UserPromptSubmit');
      await fire('Stop');
      const done = lastDone(hookLog());
      expect(done.failed, hookLog().join('\n')).toBe(0);
      expect(done.uploaded).toBeGreaterThanOrEqual(6);
      await waitForQueueIdle(db, owner.id);

      const repoId = await ownRepoId(owner.api, `https://git.arrakis.test/compat/${run}/v26`);
      const list = (await (await owner.api.get(`/api/v1/repositories/${repoId}/sessions`)).json()) as Array<{ sessionId: string; gitBranch?: string; userEmail?: string }>;
      const row = list.find((s) => s.sessionId === v26.sid);
      expect(row, 'the 2.6.1 session is listed').toBeTruthy();
      expect(row!.gitBranch).toBe('feature/compat');
      expect(row!.userEmail).toBe(owner.email);

      const parents = await db.query<{ session_id: string; parent_session_id: string | null; workflow_run_id: string | null }>(
        'SELECT session_id, parent_session_id, workflow_run_id FROM sessions WHERE session_id = ANY($1)',
        [[v26.outer, v26.inner, v26.plain, v26.wfAgent]],
      );
      const by = new Map(parents.rows.map((r) => [r.session_id, r]));
      expect(by.get(v26.outer)?.parent_session_id, 'no meta → the root session').toBe(v26.sid);
      expect(by.get(v26.plain)?.parent_session_id).toBe(v26.sid);
      expect(by.get(v26.inner)?.parent_session_id, 'meta parentAgentId → the parent agent').toBe(v26.outer);
      expect(by.get(v26.wfAgent)?.parent_session_id).toBe(v26.sid);
      expect(by.get(v26.wfAgent)?.workflow_run_id).toBe(v26.wfRun);

      // 2.6.1 predates the agent meta labels (agentDescription / workflowPhase upload params):
      // its workflow agent is stored with both columns NULL, and /logs reports null for both.
      const meta = await db.query<{ agent_description: string | null; workflow_phase: string | null }>(
        'SELECT agent_description, workflow_phase FROM sessions WHERE session_id = $1',
        [v26.wfAgent],
      );
      expect(meta.rows).toHaveLength(1);
      expect(meta.rows[0].agent_description).toBeNull();
      expect(meta.rows[0].workflow_phase).toBeNull();
      const logsRes = await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(v26.sid)}/logs`);
      expect(logsRes.status()).toBe(200);
      const logs = (await logsRes.json()) as { subagents?: Array<{ sessionId: string; agentDescription?: string | null; workflowPhase?: string | null }> };
      const wfSub = (logs.subagents ?? []).find((s) => s.sessionId === v26.wfAgent);
      expect(wfSub, 'the 2.6.1 workflow agent is in /logs subagents').toBeTruthy();
      expect(wfSub!.agentDescription).toBeNull();
      expect(wfSub!.workflowPhase).toBeNull();

      // 2.6.1 predates the harness-snapshot lines (DD-1): it never sends snapshotId, so the
      // session is never bound to one.
      const bound = await db.query<{ harness_snapshot_id: string | null }>(
        'SELECT harness_snapshot_id FROM sessions WHERE session_id = $1',
        [v26.sid],
      );
      expect(bound.rows[0]?.harness_snapshot_id).toBeNull();
    });

    await test.step('9. response form of a single v2 request: 201, JSON, {warnings: [...]} — what 2.6.1 parses', async () => {
      const singles = proxy!.calls.filter((c) => !c.query.has('chunkIndex'));
      expect(singles.length).toBeGreaterThan(0);
      for (const c of singles) {
        expect(c.status).toBe(201);
        expect(c.contentType).toMatch(/application\/json/);
        const body: unknown = JSON.parse(c.body);
        expect(isRecord(body) && Array.isArray(body.warnings), c.body).toBe(true);
      }
      // 2026-11-23-session-logs-streaming (DD-24/DD-25/DD-34): 2.6.1 sends neither `uploadFeedback`
      // nor `contentSha256`, so the new server answers it exactly as before — no `failedUploads`, no
      // `sessionDeleted` field in any response.
      for (const c of proxy!.calls) {
        expect(c.query.has('uploadFeedback')).toBe(false);
        expect(c.query.has('contentSha256')).toBe(false);
        const body: unknown = JSON.parse(c.body);
        expect(isRecord(body) && ('failedUploads' in body || 'sessionDeleted' in body), c.body).toBe(false);
      }
    });

    await test.step('9b. a second 2.6.1 Stop: whatever it re-sends is accepted as before (201, no new fields), nothing fails, the session is unchanged', async () => {
      const before = proxy!.calls.length;
      await fire('Stop');
      const done = lastDone(hookLog());
      expect(done.failed, hookLog().join('\n')).toBe(0);
      await waitForQueueIdle(db, owner.id);
      for (const c of proxy!.calls.slice(before)) {
        expect(c.status, c.body).toBe(201);
        const body: unknown = JSON.parse(c.body);
        expect(isRecord(body) && ('failedUploads' in body || 'sessionDeleted' in body), c.body).toBe(false);
      }
      expect(await sessionRowCount(db, v26.sid)).toBe(1);
      const status = await db.query<{ n: string }>(
        "SELECT count(*) AS n FROM upload_queue WHERE session_id = $1 AND status = 'failed'",
        [v26.sid],
      );
      expect(Number(status.rows[0].n), 'no failed queue row').toBe(0);
    });

    await test.step('8. the hook-status of 2.6.1 is below the baseline: hook state «outdated», ingest unaffected', async () => {
      const repoId = await ownRepoId(owner.api, `https://git.arrakis.test/compat/${run}/v26`);
      const res = await owner.api.get(`/api/v1/repositories/${repoId}/hook-state`);
      expect(res.status()).toBe(200);
      const state = (await res.json()) as { hookVersion: string; outdated: boolean };
      expect(state.hookVersion).toBe('2.6.1');
      expect(state.outdated).toBe(true);
      const hooks = (await (await owner.api.get('/api/v1/repositories/hooks')).json()) as Array<{ id: number; outdated: boolean }>;
      expect(hooks.find((r) => r.id === repoId)?.outdated).toBe(true);
    });

    await test.step('10. 2.6.1 sends no OKF snapshot and no repo root: okf_snapshot_id stays null, the response has `snapshot: null` and no numbers, the OKF tab is the one-line «No KB snapshot» state', async () => {
      const bound = await db.query<{ okf_snapshot_id: string | null }>(
        'SELECT okf_snapshot_id FROM sessions WHERE session_id = $1',
        [v26.sid],
      );
      expect(bound.rows[0]?.okf_snapshot_id).toBeNull();
      const repoId = await ownRepoId(owner.api, `https://git.arrakis.test/compat/${run}/v26`);
      const res = await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(v26.sid)}/okf-usage`);
      expect(res.status()).toBe(200);
      expect((await res.json()) as OkfUsage).toMatchObject(NO_OKF_SNAPSHOT);
      await openSession(page, owner, repoId, v26.sid, { tab: 'okf' });
      await expect(page.getByTestId('okf-no-snapshot')).toContainText('No KB snapshot — update the hook.');
      await expect(page.getByTestId('okf-summary')).toHaveCount(0);
    });

    await test.step('11. a pre-OKF hook that does send the repo root (2.8 … 2.25): unbound session — without a snapshot the KB folders are unknown, so `snapshot: null`, no numbers, and the one-line state with «How to update»', async () => {
      // No frozen hook of that range exists; its upload shape is the current one minus the OKF
      // lines and query params, which is exactly helpers/okf.ts with `snapshot: null`.
      const sid = `c25-${run}`;
      const repoUrl = `https://git.arrakis.test/compat/${run}/pre-okf`;
      await uploadOkfSessionTree(
        api,
        key.key,
        { sessionId: sid, repoUrl, snapshot: null, actions: [{ read: 'docs/kb/guide.md', bytes: 400 }] },
        { db, userId: owner.id },
      );
      const bound = await db.query<{ okf_snapshot_id: string | null }>('SELECT okf_snapshot_id FROM sessions WHERE session_id = $1', [sid]);
      expect(bound.rows[0]?.okf_snapshot_id).toBeNull();
      const repoId = await ownRepoId(owner.api, repoUrl);
      const res = await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sid)}/okf-usage`);
      expect(res.status()).toBe(200);
      expect((await res.json()) as OkfUsage).toMatchObject(NO_OKF_SNAPSHOT);

      await openSession(page, owner, repoId, sid, { tab: 'okf' });
      const line = page.getByTestId('okf-no-snapshot');
      await expect(line).toContainText('No KB snapshot — update the hook.');
      await expect(page.getByTestId('okf-summary')).toHaveCount(0);
      await expect(page.getByTestId('okf-hot-row')).toHaveCount(0);
      await expect(page.getByTestId('okf-tree-row')).toHaveCount(0);
      await line.getByRole('button', { name: 'How to update' }).click();
      await expect(page).toHaveURL(/#\/api-keys/);
    });

    await test.step('11b. a hook from 2.26.0 to 3.0.x sends a snapshot without front-matter metadata: `versions: []`, `format: null`, the «Update the hook…» line in place of Versions and Wrong format; hot files and the explorer are populated', async () => {
      // 3.0.0's okf-snapshot is the current shape minus the optional bundle fields and the
      // per-file `meta`, which is exactly helpers/okf.ts without them.
      const sid = `c30-${run}`;
      const repoUrl = `https://git.arrakis.test/compat/${run}/okf-30`;
      await uploadOkfSessionTree(
        api,
        key.key,
        {
          sessionId: sid,
          repoUrl,
          snapshot: { bundles: [{ root: 'docs/kb', files: ['docs/kb/guide.md', 'docs/kb/old.md'] }] },
          actions: [{ read: 'docs/kb/index.md', bytes: 300 }, { read: 'docs/kb/guide.md', bytes: 400 }],
        },
        { db, userId: owner.id },
      );
      const repoId = await ownRepoId(owner.api, repoUrl);
      const res = await owner.api.get(`/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sid)}/okf-usage`);
      expect(res.status()).toBe(200);
      const usage = (await res.json()) as OkfUsage;
      expect(usage.snapshot).toMatchObject({ branch: 'main', hasMeta: false });
      expect({ versions: usage.versions, format: usage.format }, 'no metadata: no versions, no format').toEqual({ versions: [], format: null });
      expect(usage.summary, 'index.md 300 B + guide.md 400 B, / 4').toMatchObject({ unitsRead: 1, unitsTotal: 1, reads: 2, tokens: 175 });
      expect(usage.files.map((f) => [f.path, f.units])).toEqual([
        ['docs/kb/guide.md', 1],
        ['docs/kb/index.md', 1],
        ['docs/kb/old.md', 0],
      ]);

      await openSession(page, owner, repoId, sid, { tab: 'okf' });
      const tab = page.getByTestId('session-okf-tab');
      await expect(tab).toBeVisible();
      await expect(tab.getByTestId('okf-no-snapshot')).toHaveCount(0);
      await expect(tab.getByTestId('okf-summary-ratio')).toHaveText('KB read by 1 of 1 agents');
      await expect(tab.getByTestId('okf-old-hook-line')).toHaveText('Update the hook to see versions and format problems.');
      await expect(tab.getByTestId('okf-versions')).toHaveCount(0);
      await expect(tab.getByTestId('okf-format')).toHaveCount(0);
      const hot = tab.getByTestId('okf-hot-row');
      await expect(hot).toHaveCount(1);
      await expect(hot).toHaveAttribute('data-path', 'docs/kb/guide.md');
      await expect(tab.getByTestId('okf-tree-header')).toHaveText('2 of 3 files opened in this session');
      const root = tab.locator('[data-testid="okf-tree-row"][data-kind="bundle"][data-path="docs/kb"]');
      await expect(root).toContainText('2 of 3');
      await root.getByRole('button').first().click();
      await expect(tab.locator('[data-testid="okf-tree-row"][data-path="docs/kb/guide.md"]')).toHaveAttribute('data-opened', 'true');
      await expect(tab.locator('[data-testid="okf-tree-row"][data-path="docs/kb/old.md"]')).toHaveAttribute('data-opened', 'false');
    });

    const v228 = await test.step('12. AC-10: frozen 2.28.0 — Stop uploads the transcript, its --otel-sweep ships the OTEL logs chunk; the OTEL tabs show chart and hidden breakdown, «No traces — upgrade the hook» instead of the waterfall, no error', async () => {
      const { toolDir, frozen } = copyFrozenHook(dirs, '2.28.0');
      expect(frozen.version).toBe('2.28.0');
      const repoUrl = `https://git.arrakis.test/compat/${run}/v228`;
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v228.git` });
      const home = makeFakeHome(dirs);
      writeStandConfig(repo, stand.url, key.key);
      const sid = `c228-${run}`;
      const tag = `k${run}`;
      const turn = otelTurn(tag, floor5m(new Date(Date.now() - 30 * 60_000)));
      const { claude } = transcriptBodies({ sessionId: sid, prompt: PROMPT, repoUrls: [repoUrl], branch: 'main', at: new Date(Date.now() - 31 * 60_000), requestIds: turn.transcriptRequestIds });
      fs.writeFileSync(path.join(claudeProjectDir(home, repo), `${sid}.jsonl`), claude);
      const prompt = await runScript(toolDir, 'telemetry-hook.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: repo, prompt: PROMPT }, { home });
      expectRunOk(prompt, '2.28.0 UserPromptSubmit');
      expectRunOk(await runScript(toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 30_000 }), '2.28.0 Stop');

      // What the 2.28.0 receiver writes: one chunk per OTLP request, logs only, no hookVersion.
      const otelDir = path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry', 'otel', sid);
      fs.mkdirSync(otelDir, { recursive: true });
      fs.writeFileSync(path.join(otelDir, `${Date.now()}-0.jsonl`), chunkBody(callLines(sid, turn, { hookVersion: null })));
      const sweep = await runNodeScript(path.join(toolDir, 'send-logs-hook.js'), repo, null, { home, argv: ['--otel-sweep', '--cwd', repo], timeoutMs: 30_000 });
      expectRunOk(sweep, '2.28.0 --otel-sweep');
      expect(fs.readdirSync(otelDir), 'the uploaded chunk is deleted').toEqual([]);
      await waitForQueueIdle(db, owner.id);
      await waitForOtelProjected(db, sid);

      const repoId = await ownRepoId(owner.api, repoUrl);
      const snap = await sessionOtel(owner, repoId, sid);
      expect(snap.status).toMatchObject({ hasOtel: true, hasSpans: false, slowUpdates: true, slowReason: 'old-hook', otelHookVersion: null });
      expect(Number(snap.kpis?.totalCostUsdMicros)).toBe(turn.totalMicros);
      expect(Number(snap.kpis?.hiddenCostUsdMicros)).toBe(turn.hiddenMicros);
      expect(snap.spans).toEqual([]);
      const facts = await repoFacts(owner, repoId);
      expect(facts).toMatchObject({ hasOtel: true, slowUpdates: true, hookVersion: '2.28.0' });

      await openSession(page, owner, repoId, sid, { tab: 'otel' });
      const tab = page.getByTestId('session-otel-tab');
      await expect(tab.getByTestId('otel-cost-chart')).toBeVisible();
      await expect(tab.getByTestId('otel-hidden-bars')).toContainText('prompt_suggestion');
      await expect(tab.getByTestId('otel-empty-B')).toContainText('No traces — upgrade the hook');
      await expect(tab.getByTestId('otel-slow-banner')).toHaveAttribute('data-reason', 'old-hook');
      await expect(tab.getByText('Could not load OTEL data.')).toHaveCount(0);
      return { sid, repoId, totalMicros: turn.totalMicros };
    });

    await test.step('12a. AC-8 (2026-11-03 otel-cost-attribution): the 2.28.0 OTEL lines carry no attribution and no account — each new stack-by is one «not reported» bucket equal to the total, the session route returns plan: null, and the UI shows no Account row, plan note, plan chip or plan mix', async () => {
      for (const stackBy of ['skill', 'mcpServer', 'effort', 'speed']) {
        const facts = await repoFacts(owner, v228.repoId, { stackBy });
        expect(new Set(facts.buckets.map((b) => b.key)), `repository stackBy=${stackBy}`).toEqual(new Set(['']));
        expect(facts.buckets.reduce((n, b) => n + Number(b.costUsdMicros), 0), `repository stackBy=${stackBy}`).toBe(v228.totalMicros);
        const session = await sessionOtel(owner, v228.repoId, v228.sid, { stackBy });
        expect(new Set(session.buckets.map((b) => b.key)), `session stackBy=${stackBy}`).toEqual(new Set(['']));
        expect(session.buckets.reduce((n, b) => n + Number(b.costUsdMicros), 0), `session stackBy=${stackBy}`).toBe(v228.totalMicros);
      }
      expect((await sessionOtel(owner, v228.repoId, v228.sid)).plan).toBeNull();
      const facts = await repoFacts(owner, v228.repoId);
      expect(facts.planMix?.every((r) => r.plan === null), 'no session reports a plan').toBe(true);

      await openSession(page, owner, v228.repoId, v228.sid, { tab: 'otel' });
      const tab = page.getByTestId('session-otel-tab');
      await expect(tab.getByTestId('otel-kpi-total')).toBeVisible({ timeout: 20_000 });
      await expect(tab.getByTestId('session-otel-account')).toHaveCount(0);
      await expect(tab.getByTestId('session-otel-plan-note')).toHaveCount(0);
      await expect(tab.getByTestId('otel-kpi-plan-chip')).toHaveCount(0);
      await page.goto(`/#/repos/${v228.repoId}?mtab=otel`);
      await page.reload();
      await expect(page.getByTestId('repo-otel-tab').getByTestId('otel-kpi-total')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('otel-plan-mix')).toHaveCount(0);
    });

    await test.step('13. AC-11: 1.6.2 reached nothing (steps 1–3); the 2.6.1 session, recorded with OTEL off, shows the OTEL empty state in its session and repository tabs, and its other views are unchanged', async () => {
      const repoId = await ownRepoId(owner.api, `https://git.arrakis.test/compat/${run}/v26`);
      const snap = await sessionOtel(owner, repoId, v26.sid);
      expect(snap.status.hasOtel).toBe(false);
      expect(snap.calls).toEqual([]);
      expect((await repoFacts(owner, repoId)).hasOtel).toBe(false);
      await openSession(page, owner, repoId, v26.sid, { tab: 'otel' });
      // 2.6.1 reports no otel-status: the generic `no-status` reason panel (shared-receiver task, DD-31).
      await expect(page.getByTestId('otel-reason-panel')).toContainText('No OTEL data for this session');
      await expect(page.getByTestId('otel-reason-status-line')).toHaveCount(0);
      await selectSessionTab(page, 'summary');
      await expect(page.getByTestId('summary-executive-band')).toBeVisible();
      await selectSessionTab(page, 'logs');
      await expect(page.locator('[data-turn-index]').first()).toBeVisible();
      await page.goto(`/#/repos/${repoId}?mtab=otel`);
      // 0 of M sessions with OTEL: the `reason` variant, dominated by the old hook's `no-status`.
      const repoEmpty = page.getByTestId('otel-empty-reason');
      await expect(repoEmpty).toHaveAttribute('data-reason', 'no-status');
      await expect(repoEmpty).toContainText(/No OTEL data in this period \(0 of \d+ sessions?\)/);
    });

    await test.step('4–5. a 1.5 MB transcript in 900 KB chunks: chunk 1 fails, the next Stop resumes from .claude-logs.pending and the server assembles it byte for byte', async () => {
      const bigSid = `c26big-${run}`;
      const rows = transcriptLines(bigSid, 'feature/compat', v26.repo, 30, 50_000);
      const bigFile = path.join(claudeProjectDir(v26.home, v26.repo), `${bigSid}.jsonl`);
      fs.writeFileSync(bigFile, ndjson(rows));
      const size = fs.statSync(bigFile).size;
      expect(size).toBeGreaterThan(900 * 1024);
      expect(size).toBeLessThan(1800 * 1024);
      const pendingFile = path.join(v26.repo, '.artisyn', 'ai_work_dir', 'telemetry', '.claude-logs.pending');

      proxy!.failChunk = '1';
      const before = proxy!.calls.length;
      await fire('Stop');
      const first = proxy!.calls.slice(before).filter((c) => c.query.get('sessionId') === bigSid);
      expect(first.map((c) => `${c.query.get('chunkIndex')}:${c.status}`)).toEqual(['0:201', '1:500']);
      const chunk0 = first[0];
      expect(chunk0.query.get('totalChunks')).toBe('2');
      expect(chunk0.query.get('totalSize')).toBe(String(size));
      expect(chunk0.query.get('uploadId')).toMatch(/^[0-9a-f-]{36}$/);
      expect(JSON.parse(chunk0.body)).toEqual({ complete: false });
      expect(fs.readFileSync(pendingFile, 'utf8'), 'the acked chunk is recorded for resume').toContain(chunk0.query.get('uploadId')!);
      expect(lastDone(hookLog()).failed).toBe(1);

      proxy!.failChunk = null;
      const mid = proxy!.calls.length;
      await fire('Stop');
      const second = proxy!.calls.slice(mid).filter((c) => c.query.get('sessionId') === bigSid);
      expect(second.map((c) => `${c.query.get('chunkIndex')}:${c.status}`), 'the resumed upload replays the recorded chunk, then finishes').toEqual(['0:201', '1:201']);
      for (const c of second) expect(c.query.get('uploadId')).toBe(chunk0.query.get('uploadId'));
      const final: unknown = JSON.parse(second[1].body);
      expect(isRecord(final) && final.complete === true && Array.isArray(final.warnings), second[1].body).toBe(true);
      expect(lastDone(hookLog()).failed).toBe(0);
      expect(fs.readFileSync(pendingFile, 'utf8').includes(chunk0.query.get('uploadId')!), 'pending record cleared').toBe(false);

      await waitForQueueIdle(db, owner.id);
      const stored = (await storedBody(db, bigSid, 'claude')) ?? [];
      expect(stored).toHaveLength(rows.length);
      expect(stored[0]).toEqual(rows[0]);
      expect(stored[stored.length - 1]).toEqual(rows[rows.length - 1]);
    });

    // Steps 14–15 (2026-10-30 shared receiver, AC-A3, DD-22): a user who upgraded one repo keeps
    // frozen 2.28.0 in another. Nothing here talks to the stand.
    const current = copyToolDir(dirs);
    const legacyHook = copyFrozenHook(dirs, '2.28.0').toolDir;
    const shHome = makeFakeHome(dirs);
    const shState = await writeSharedState(shHome);
    const shAuth = { token: shState.token, home: shHome };
    const sharedLog = () => fs.readFileSync(path.join(shState.stateDir, 'receiver.log'), 'utf8');
    const legacyConfig = (port: number) => ({ base: { otelEnabled: true, sendLogsOnPromptEnabled: false, otelReceiverPort: port, otelReceiverIdleTimeoutMs: 5000 } });

    await test.step('14. AC-A3: frozen 2.28.0 keeps its own per-project port next to a running shared receiver — its Stop re-arms and registers there, never on the shared port, and changes neither port', async () => {
      shared = await startSharedReceiver(current, { home: shHome, stateDir: shState.stateDir, port: shState.port });
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v228-port.git` });
      const otelDir = path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry', 'otel');
      fs.mkdirSync(otelDir, { recursive: true });
      const legacyPort = await freeLoopbackPort();
      legacyReceiver = spawnReceiver(legacyHook, { port: legacyPort, dir: otelDir, owner: { gitRoot: repo, repo: `git@git.arrakis.test:compat/${run}/v228-port.git` }, idleTimeoutMs: 30_000 });
      await waitForPort(legacyPort);
      writeConfig(repo, legacyConfig(legacyPort));
      const configBefore = fs.readFileSync(path.join(repo, '.artisyn', 'config', 'log-hub.json'), 'utf8');
      const portFileBefore = fs.readFileSync(path.join(shState.stateDir, 'port.json'), 'utf8');

      // The home has the shared port.json — 2.28.0 never reads it (FR-A11).
      expectRunOk(await runScript(legacyHook, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: `c228p-${run}`, cwd: repo }, { home: shHome, timeoutMs: 30_000 }), '2.28.0 Stop');
      const log = readHookLog(repo);
      expect(log.some((l) => l.includes(`otel receiver re-armed on 127.0.0.1:${legacyPort}`)), log.join('\n')).toBe(true);
      expect(log.some((l) => l.includes(`:${shState.port}`)), 'the shared port is never used').toBe(false);
      expect(sharedLog()).not.toMatch(/auth-reject|register /);
      expect(fs.readFileSync(path.join(repo, '.artisyn', 'config', 'log-hub.json'), 'utf8')).toBe(configBefore);
      expect(fs.readFileSync(path.join(shState.stateDir, 'port.json'), 'utf8')).toBe(portFileBefore);
      // Its own receiver still serves it.
      const owner = { gitRoot: repo, repo: `git@git.arrakis.test:compat/${run}/v228-port.git` };
      expect((await rawRequest(legacyPort, '/artisyn/register', { sessionId: 'p1', ...owner })).status).toBe(200);
      expect(legacyReceiver.exitCode()).toBeUndefined();
    });

    await test.step('15. DD-22: a legacy register and shutdown on the shared port (a stale otelReceiverPort) → 401, the shared receiver stays up; the frozen receiver launched on that port exits 0 (EADDRINUSE)', async () => {
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v228-stale.git` });
      writeConfig(repo, legacyConfig(shState.port));
      expectRunOk(await runScript(legacyHook, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: `c228s-${run}`, cwd: repo }, { home: shHome, timeoutMs: 30_000 }), '2.28.0 Stop on the shared port');
      await expect.poll(() => sharedLog().includes('auth-reject route=/artisyn/register reason=missing-header'), { timeout: 5000 }).toBe(true);

      const owner = { gitRoot: repo, repo: `git@git.arrakis.test:compat/${run}/v228-stale.git` };
      const register = await rawRequest(shState.port, '/artisyn/register', { sessionId: 'stale-1', ...owner });
      expect(register.status).toBe(401);
      expect(register.json).toEqual({ error: 'unauthorized' });
      const shutdown = await rawRequest(shState.port, '/artisyn/shutdown', { gitRoot: repo, sessionId: 'stale-1' });
      expect(shutdown.status).toBe(401);
      expect(sharedLog()).toContain('auth-reject route=/artisyn/shutdown reason=missing-header');

      const loser = spawnReceiver(legacyHook, { port: shState.port, dir: path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry', 'otel'), owner, idleTimeoutMs: 5000 });
      expect(await waitForExit(loser), 'EADDRINUSE is the normal second-receiver path').toBe(0);

      expect(shared!.exitCode(), 'the shared receiver is still running').toBeUndefined();
      const hello = await sharedHello(shState.port, shAuth);
      expect(hello.res.status).toBe(200);
      expect(hello.proofValid).toBe(true);
      expect((await authedRequest(shState.port, '/artisyn/session-status', { sessionId: 'stale-1' }, shAuth)).json).toMatchObject({ registered: false });
    });

    // Steps 16–17 (2026-11-18 receiver upload queue): frozen 2.32.3 next to hook 3.0.0.
    const legacy232 = copyFrozenHook(dirs, '2.32.3');
    const hook3Version = (dir: string) => String(readJsonOrNull(path.join(dir, 'version.json'))?.version);
    const hook3Major = (dir: string) => Number(hook3Version(dir).split('.')[0]);

    await test.step('16. one repo, one user: the frozen 2.32.3 Stop, the 3.0.0 prompt-upload-hook.js and a 3.0.0 --run-job started together never upload at the same time (the shared .upload.lock); the losers skip or exit 12 (busy), and after a retry every session reaches the server', async () => {
      expect(legacy232.frozen.version).toBe('2.32.3');
      const hook3 = copyToolDir(dirs);
      expect(hook3Major(hook3), 'the current hook has the upload queue (3.0.0+)').toBeGreaterThanOrEqual(3);
      lockProxy = await startStandProxy(stand.url);
      lockProxy.delayMs = 500;
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v232-lock.git` });
      const home = makeFakeHome(dirs);
      writeStandConfig(repo, lockProxy.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const telemetry = path.join(repo, '.artisyn', 'ai_work_dir', 'telemetry');
      fs.mkdirSync(telemetry, { recursive: true });
      const sids = { legacy: `c232s-${run}`, prompt: `c30p-${run}`, job: `c30j-${run}` };
      for (const sid of Object.values(sids)) {
        fs.writeFileSync(path.join(claudeProjectDir(home, repo), `${sid}.jsonl`), ndjson(transcriptLines(sid, 'main', repo, 1)));
        fs.writeFileSync(path.join(telemetry, `${sid}.jsonl`), ndjson([{ event: 'prompt_start', session_id: sid, prompt: PROMPT }]));
      }

      // The 3.0.0 job: a Stop under a fresh (faked) uploader heartbeat only queues it (DD-7).
      const heartbeat = writeFakeHeartbeat(home);
      const handOff = await runScript(hook3, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sids.job, cwd: repo }, { home }).finally(() => fs.rmSync(heartbeat, { force: true }));
      expectRunOk(handOff, '3.0.0 hand-off Stop');
      const [job] = queuedJobs(home);
      expect(job).toMatch(new RegExp(`^${sids.job}_\\d{8}T\\d{9}Z_stop_\\d+-[0-9a-f]{4}\\.json$`));
      expect(lockProxy.calls, 'a hand-off Stop uploads nothing').toHaveLength(0);
      const jobPath = path.join(uploadStateDir(home), 'queue', job);
      const runJob = () => runNodeScript(path.join(hook3, 'send-logs-hook.js'), dirs.make('run-job-cwd'), null, { home, argv: ['--run-job', jobPath], timeoutMs: 90_000 });

      const [legacyStop, prompt, jobRun] = await Promise.all([
        runScript(legacy232.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sids.legacy, cwd: repo }, { home, timeoutMs: 90_000 }),
        runPromptUpload(hook3, { cwd: repo, sessionId: sids.prompt }, { home, timeoutMs: 90_000 }),
        runJob(),
      ]);
      expectRunOk(legacyStop, '2.32.3 Stop');
      expectRunOk(prompt, '3.0.0 prompt-upload-hook.js');
      expect([0, 12], `--run-job exit: ${jobRun.stderr}`).toContain(jobRun.code);
      expect(lockProxy.calls.length, 'the runs uploaded something').toBeGreaterThan(0);
      expect(lockProxy.maxInFlight, 'never two uploads at once: the lock is honoured across 2.32.3 and 3.0.0').toBe(1);
      const log = readHookLog(repo);
      const skipped = log.filter((l) => l.includes('skipped: upload lock held')).length;
      expect(skipped + (jobRun.code === 12 ? 1 : 0), `someone lost the race:\n${log.join('\n')}`).toBeGreaterThan(0);

      // Retry what lost: a busy job is left untouched for the receiver's retry, and the next 2.32.3
      // Stop's full scan picks up whatever the skipped runs left.
      if (jobRun.code === 12) {
        expect(queuedJobs(home), 'exit 12 leaves the job and no claim').toEqual([job]);
        expectRunOk(await runJob(), '--run-job retry');
      }
      expect(queuedJobs(home), 'the job is done and deleted').toEqual([]);
      expectRunOk(await runScript(legacy232.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sids.legacy, cwd: repo }, { home, timeoutMs: 90_000 }), '2.32.3 Stop retry');
      expect(lockProxy.maxInFlight).toBe(1);
      expect(lockProxy.calls.every((c) => c.status === 201), lockProxy.calls.map((c) => `${c.status} ${c.body}`).join('\n')).toBe(true);
      expect(fs.existsSync(path.join(telemetry, '.upload.lock')), 'the lock is released').toBe(false);
      expect(readHookLog(repo, 'send-logs-hook.js').some((l) => l.includes(`run-job done: ${job}`))).toBe(true);

      await waitForQueueIdle(db, owner.id);
      for (const sid of Object.values(sids)) {
        expect(await sessionRowCount(db, sid), `${sid} reached the server`).toBe(1);
        expect(await storedBody(db, sid, 'claude'), `${sid} transcript stored`).toHaveLength(2);
      }
    });

    await test.step('17. the frozen 2.32.3 otel-receiver.js is the shared receiver (no heartbeat): a 3.0.0 Stop uploads in-process and spawns a 3.0.0 receiver that goes queue-only (port busy, uploader role); the next 3.0.0 Stop queues a job and that receiver uploads it', async () => {
      const home = makeFakeHome(dirs);
      queueHome = home;
      const state = await writeSharedState(home);
      // The 3.0.0 hook as a plugin under the fake home, so its receiver accepts its send-logs-hook.js as a job's uploader.
      const hook3 = copyToolDirTo(path.join(home, '.claude', 'plugins', 'log-hub-hooks', 'scripts'));
      expect(hook3Major(hook3), 'the current hook has the upload queue (3.0.0+)').toBeGreaterThanOrEqual(3);
      legacyShared = await startSharedReceiver(legacy232.toolDir, { home, stateDir: state.stateDir, port: state.port });
      const heartbeatFile = path.join(uploadStateDir(home), 'heartbeat.json');
      const legacyHello = await sharedHello(state.port, { token: state.token, home });
      expect(legacyHello.proofValid, 'the 2.32.3 receiver serves the shared port').toBe(true);
      expect(fs.existsSync(heartbeatFile), '2.32.3 writes no uploader heartbeat').toBe(false);

      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v232-queue.git` });
      writeStandConfig(repo, stand.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const sid = `c232q-${run}`;
      const transcript = path.join(claudeProjectDir(home, repo), `${sid}.jsonl`);
      fs.writeFileSync(transcript, ndjson(transcriptLines(sid, 'main', repo, 1)));
      const stop = () => runScript(hook3, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 60_000 });

      // No fresh heartbeat → in-process Stop (DD-7), plus a receiver spawn for the queue.
      expectRunOk(await stop(), '3.0.0 Stop without an uploader');
      const firstLog = readHookLog(repo, 'send-logs-hook.js');
      expect(firstLog.some((l) => /\[result\] done: uploaded=\d+ skipped=\d+ failed=0/.test(l)), firstLog.join('\n')).toBe(true);
      expect(firstLog.some((l) => l.includes('receiver: spawned for upload queue')), firstLog.join('\n')).toBe(true);
      expect(firstLog.some((l) => l.includes('queued:')), 'nothing queued yet').toBe(false);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude')).toHaveLength(2);

      // The spawned 3.0.0 receiver finds the port held by 2.32.3 and keeps the uploader role queue-only (DD-8).
      await expect
        .poll(() => {
          const hb = readJsonOrNull(heartbeatFile);
          return hb && hb.pid !== legacyShared!.child.pid ? hb.listening : undefined;
        }, { timeout: 15_000 })
        .toBe(false);
      const hb = readJsonOrNull(heartbeatFile)!;
      expect(hb).toMatchObject({ schema: 1, version: hook3Version(hook3), uploadContract: 1, listening: false });
      expect(hb.capabilities).toContain('upload-queue-v1');
      expect(readJsonOrNull(path.join(uploadStateDir(home), 'uploader.lock'))).toMatchObject({ pid: hb.pid });
      expect(fs.readFileSync(path.join(state.stateDir, 'receiver.log'), 'utf8')).toContain(`queue-only: port ${state.port} busy`);
      expect(legacyShared.exitCode(), 'the 2.32.3 receiver keeps the port').toBeUndefined();

      // A second turn; the next Stop sees the fresh heartbeat and only queues a job.
      fs.writeFileSync(transcript, ndjson(transcriptLines(sid, 'main', repo, 2)));
      const handOff = await stop();
      expectRunOk(handOff, '3.0.0 hand-off Stop');
      const queuedLine = readHookLog(repo, 'send-logs-hook.js').find((l) => l.includes('[result] queued: job='));
      const job = /queued: job=(\S+)/.exec(queuedLine ?? '')?.[1];
      expect(job, readHookLog(repo).join('\n')).toMatch(new RegExp(`^${sid}_\\d{8}T\\d{9}Z_stop_\\d+-[0-9a-f]{4}\\.json$`));

      // The queue-only receiver runs it: the job is deleted and the second turn is on the server.
      await expect.poll(() => queuedJobs(home), { timeout: 30_000 }).toEqual([]);
      await expect
        .poll(() => readHookLog(repo, 'send-logs-hook.js').some((l) => l.includes(`run-job done: ${job}`)), { timeout: 15_000 })
        .toBe(true);
      // The receiver logs `job-done` after the job's own process ended: wait for the line.
      await expect
        .poll(() => fs.readFileSync(path.join(state.stateDir, 'receiver.log'), 'utf8'), { timeout: 10_000 })
        .toContain(`job-done job=${job}`);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude'), 'the queued upload reached the server').toHaveLength(4);
      expect(legacyShared.exitCode(), 'the 2.32.3 receiver is still up').toBeUndefined();
    });

    // Steps 18–19 (2026-11-24 traffic optimization, hook 3.3.0): append uploads against the stand.
    appendProxy = await startStandProxy(stand.url);
    /** A transcript of `turns` turns, written as its first `firstTurns` turns, then grown to all of them. */
    const growingTranscript = (sid: string, repo: string, home: string, turns: number, firstTurns: number) => {
      const rows = transcriptLines(sid, 'main', repo, turns);
      const file = path.join(claudeProjectDir(home, repo), `${sid}.jsonl`);
      fs.writeFileSync(file, ndjson(rows.slice(0, firstTurns * 2)));
      return { rows, file, grow: () => fs.appendFileSync(file, ndjson(rows.slice(firstTurns * 2))) };
    };

    await test.step('18. frozen 3.1.0 (the last release before append uploads): two Stops on a growing transcript re-send it whole on POST /api/v2/logs, never the append route, and the stored body is the whole file', async () => {
      const legacy31 = copyFrozenHook(dirs, '3.1.0');
      expect(legacy31.frozen.version).toBe('3.1.0');
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v31.git` });
      const home = makeFakeHome(dirs);
      writeStandConfig(repo, appendProxy!.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const sid = `c31-${run}`;
      const t = growingTranscript(sid, repo, home, 3, 2);
      const stop = () => runScript(legacy31.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 60_000 });

      expectRunOk(await stop(), '3.1.0 first Stop');
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude')).toEqual(t.rows.slice(0, 4));

      t.grow();
      const before = appendProxy!.calls.length;
      expectRunOk(await stop(), '3.1.0 second Stop');
      const second = appendProxy!.calls.slice(before).filter((c) => c.query.get('sessionId') === sid && c.query.get('type') === 'claude');
      expect(second.map((c) => `${c.path} ${c.status}`), 'the grown transcript went whole through the full route').toEqual(['/api/v2/logs 201']);
      expect(appendProxy!.calls.some((c) => c.path.endsWith('/append')), '3.1.0 never calls the append route').toBe(false);
      expect(lastDone(readHookLog(repo, 'send-logs-hook.js')).failed).toBe(0);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude'), 'the body is the whole grown file').toEqual(t.rows);
    });

    await test.step('19. the current hook against the stand: the first Stop is a full upload, the second sends only the new lines to POST /api/v2/logs/append (startLine = the stored line count) and the stored body equals the file', async () => {
      const hook = copyToolDir(dirs);
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v33.git` });
      const home = makeFakeHome(dirs);
      writeStandConfig(repo, appendProxy!.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const sid = `c33-${run}`;
      const t = growingTranscript(sid, repo, home, 3, 2);
      const stop = () => runScript(hook, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 60_000 });
      const callsOf = (from: number) => appendProxy!.calls.slice(from).filter((c) => c.query.get('sessionId') === sid && c.query.get('type') === 'claude');

      const start = appendProxy!.calls.length;
      expectRunOk(await stop(), 'first Stop');
      expect(callsOf(start).map((c) => `${c.path} ${c.status}`), 'no append state yet: a full upload').toEqual(['/api/v2/logs 201']);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude')).toEqual(t.rows.slice(0, 4));

      t.grow();
      const before = appendProxy!.calls.length;
      expectRunOk(await stop(), 'second Stop');
      const second = callsOf(before);
      expect(second.map((c) => `${c.path} ${c.status}`), 'only the delta, through the append route').toEqual(['/api/v2/logs/append 201']);
      expect(second[0].query.get('startLine')).toBe('4');
      const answer: unknown = JSON.parse(second[0].body);
      expect(isRecord(answer) && Array.isArray(answer.warnings), second[0].body).toBe(true);
      const log = readHookLog(repo, 'send-logs-hook.js');
      expect(log.some((l) => l.includes(`claude/${sid}.jsonl: appended 2 lines from line 4: `)), log.join('\n')).toBe(true);
      expect(lastDone(log).failed).toBe(0);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude'), 'the stored body equals the file').toEqual(t.rows);
    });

    await test.step('20. FR-29: frozen 3.4.0 (the hook of the previous release, v1.5.5) with a format-2 key — the key is opaque to it: two Stops upload (full, then append), nothing fails, the stored body equals the file; every frozen hook above ran with a format-2 key too', async () => {
      expect(key.key, 'this run’s key is format 2').toMatch(/^[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}$/);
      const legacy34 = copyFrozenHook(dirs, '3.4.0');
      expect(legacy34.frozen.version).toBe('3.4.0');
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v34.git` });
      const home = makeFakeHome(dirs);
      writeStandConfig(repo, appendProxy!.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const sid = `c34-${run}`;
      const t = growingTranscript(sid, repo, home, 3, 2);
      const stop = () => runScript(legacy34.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 60_000 });
      const callsOf = (from: number) => appendProxy!.calls.slice(from).filter((c) => c.query.get('sessionId') === sid);

      const start = appendProxy!.calls.length;
      expectRunOk(await stop(), '3.4.0 first Stop');
      expect(callsOf(start).length, 'uploads reached the stand').toBeGreaterThan(0);
      expect(callsOf(start).every((c) => c.status === 201), callsOf(start).map((c) => `${c.path} ${c.status}`).join(', ')).toBe(true);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude')).toEqual(t.rows.slice(0, 4));

      t.grow();
      const before = appendProxy!.calls.length;
      expectRunOk(await stop(), '3.4.0 second Stop');
      const second = callsOf(before).filter((c) => c.query.get('type') === 'claude');
      expect(second.map((c) => `${c.path} ${c.status}`)).toEqual(['/api/v2/logs/append 201']);
      expect(lastDone(readHookLog(repo, 'send-logs-hook.js')).failed).toBe(0);
      await waitForQueueIdle(db, owner.id);
      expect(await storedBody(db, sid, 'claude'), 'the stored body equals the file').toEqual(t.rows);
    });

    // Steps 21–25 (2026-12-09 hook 4.0.0 self-bootstrap, FR-10 / FR-11): no installer runs here.
    const STATE = ['port.json', 'token', 'repos.json', 'bin/otel-receiver.js', 'bin/otel-ensure-receiver.js', 'bin/version.json'];
    const otelState = (home: string, name: string) => path.join(home, '.artisyn', 'otel', name);
    const stateHashes = (home: string) => Object.fromEntries(STATE.map((n) => [n, fs.existsSync(otelState(home, n)) ? fs.readFileSync(otelState(home, n), 'utf8') : null]));
    const boot = makeFakeHome(dirs);
    bootHomes.push(boot);
    // The current hook as a plugin under the fake home, so its shared receiver accepts its
    // send-logs-hook.js as a job's uploader (as in step 17).
    const hook4 = copyToolDirTo(path.join(boot, '.claude', 'plugins', 'log-hub-hooks', 'scripts'));
    const hook4Version = hook3Version(hook4);
    const sessionStart = (toolDir: string, repo: string, sid: string, home: string) =>
      runScript(toolDir, 'lifecycle-hook.js', { hook_event_name: 'SessionStart', session_id: sid, cwd: repo, source: 'startup' }, { home, timeoutMs: 30_000 });
    const writeTranscript = (home: string, repo: string, sid: string) =>
      fs.writeFileSync(path.join(claudeProjectDir(home, repo), `${sid}.jsonl`), ndjson(transcriptLines(sid, 'main', repo, 1)));
    const reachedServer = (sid: string) => expect.poll(() => sessionRowCount(db, sid), { timeout: 60_000, intervals: [1000] }).toBe(1);
    const legacyWarn = (repo: string, sid: string) => readHookLog(repo).filter((l) => l.includes(sid) && l.includes('port.json is missing'));
    const repo4 = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v4-boot.git` });
    writeStandConfig(repo4, stand.url, key.key, { sendLogsTimeoutMs: 15_000 });
    const sid4 = `c40b-${run}`;

    await test.step('21. AC-10 / AC-11: a fresh fake home with no ~/.artisyn and no installer run — the current hook’s first SessionStart creates port.json, token, its repos.json entry and bin/ of its own version and runs shared (no legacy warning); a second SessionStart rewrites nothing; a frozen 2.28.0 hook in another repo of the same home keeps its own per-project receiver; both sessions reach the server', async () => {
      expect(fs.existsSync(path.join(boot, '.artisyn')), 'a fresh home').toBe(false);
      expectRunOk(await sessionStart(hook4, repo4, sid4, boot), 'current SessionStart');
      for (const name of STATE) expect(fs.existsSync(otelState(boot, name)), name).toBe(true);
      const port = Number(readJsonOrNull(otelState(boot, 'port.json'))?.port);
      expect(port).toBeGreaterThanOrEqual(25000);
      expect(String(readJsonOrNull(otelState(boot, 'bin/version.json'))?.version)).toBe(hook4Version);
      const repos = readJsonOrNull(otelState(boot, 'repos.json'))?.repos;
      expect(Array.isArray(repos) && repos.length, 'one repos.json entry').toBe(1);
      expect(legacyWarn(repo4, sid4), readHookLog(repo4).join('\n')).toEqual([]);

      const before = stateHashes(boot);
      expectRunOk(await sessionStart(hook4, repo4, `${sid4}-2`, boot), 'second SessionStart');
      expect(stateHashes(boot), 'a second session rewrites nothing').toEqual(before);

      const repo228 = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v228-boot.git` });
      const legacyPort = await freeLoopbackPort();
      writeStandConfig(repo228, stand.url, key.key, { sendLogsTimeoutMs: 15_000, otelEnabled: true, otelReceiverPort: legacyPort, otelReceiverIdleTimeoutMs: 5000 });
      const sid228 = `c228b-${run}`;
      writeTranscript(boot, repo4, sid4);
      writeTranscript(boot, repo228, sid228);
      expectRunOk(await runScript(hook4, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid4, cwd: repo4 }, { home: boot, timeoutMs: 60_000 }), 'current Stop');
      expectRunOk(await runScript(legacyHook, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid228, cwd: repo228 }, { home: boot, timeoutMs: 60_000 }), '2.28.0 Stop');
      const log228 = readHookLog(repo228);
      expect(log228.some((l) => l.includes(`otel receiver re-armed on 127.0.0.1:${legacyPort}`)), log228.join('\n')).toBe(true);
      expect(log228.some((l) => l.includes(`:${port}`)), '2.28.0 never uses the shared port').toBe(false);
      await reachedServer(sid4);
      await reachedServer(sid228);
      expect(stateHashes(boot), 'the 2.28.0 hook changes no per-user file').toEqual(before);
    });

    await test.step('22. AC-11 / FR-11: a frozen 3.4.0 hook (2.30.0–3.x) in a third repo of that home finds the port.json the current hook wrote and runs shared, with no legacy warning; it writes neither repos.json nor bin/', async () => {
      const legacy34 = copyFrozenHook(dirs, '3.4.0');
      const repo34 = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v34-boot.git` });
      writeStandConfig(repo34, stand.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const before = stateHashes(boot);
      const sid = `c34b-${run}`;
      expectRunOk(await sessionStart(legacy34.toolDir, repo34, sid, boot), '3.4.0 SessionStart');
      expect(legacyWarn(repo34, sid), readHookLog(repo34).join('\n')).toEqual([]);
      expect(stateHashes(boot), '3.4.0 never writes bin/ or repos.json').toEqual(before);
    });

    await test.step('23. FR-10.4: an older bin/ (an older installer ran later) is upgraded by the next current SessionStart; a newer bin/ is never downgraded', async () => {
      const binVersion = otelState(boot, 'bin/version.json');
      fs.writeFileSync(binVersion, JSON.stringify({ version: '3.4.0' }));
      expectRunOk(await sessionStart(hook4, repo4, `${sid4}-up`, boot), 'SessionStart over an older bin/');
      expect(String(readJsonOrNull(binVersion)?.version), 'upgraded').toBe(hook4Version);
      expect(fs.readFileSync(otelState(boot, 'bin/otel-receiver.js'), 'utf8')).toBe(fs.readFileSync(path.join(hook4, 'otel-receiver.js'), 'utf8'));

      fs.writeFileSync(binVersion, JSON.stringify({ version: '99.0.0' }));
      const receiverBefore = fs.readFileSync(otelState(boot, 'bin/otel-receiver.js'), 'utf8');
      expectRunOk(await sessionStart(hook4, repo4, `${sid4}-down`, boot), 'SessionStart under a newer bin/');
      expect(String(readJsonOrNull(binVersion)?.version), 'never downgraded').toBe('99.0.0');
      expect(fs.readFileSync(otelState(boot, 'bin/otel-receiver.js'), 'utf8')).toBe(receiverBefore);
      fs.writeFileSync(binVersion, JSON.stringify({ version: hook4Version }));
    });

    await test.step('24. AC-10a: a fresh home whose ~/.claude/settings.json sends OTEL to a collector of the user’s own — the SessionStart bootstraps the receiver state but leaves the user settings byte for byte (no backup, no forward.json) and writes exactly one warn naming the installer', async () => {
      const fHome = makeFakeHome(dirs);
      bootHomes.push(fHome);
      const userFile = writeClaudeSettings(fHome, {
        env: { CLAUDE_CODE_ENABLE_TELEMETRY: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://collector.example.com:4318' },
      });
      const seed = fs.readFileSync(userFile);
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v4-foreign.git` });
      writeStandConfig(repo, stand.url, key.key);
      const sid = `c40f-${run}`;
      expectRunOk(await sessionStart(hook4, repo, sid, fHome), 'SessionStart with a foreign collector');
      expect(fs.readFileSync(userFile).equals(seed), 'the user settings are byte-identical').toBe(true);
      expect(fs.existsSync(`${userFile}.artisyn-bak`)).toBe(false);
      expect(fs.existsSync(otelState(fHome, 'forward.json'))).toBe(false);
      expect(fs.existsSync(otelState(fHome, 'port.json')), 'the receiver state is still bootstrapped').toBe(true);
      const warns = readHookLog(repo).filter((l) => l.includes(sid) && l.includes('run the log-hub installer to choose proxy / keep / replace'));
      expect(warns, readHookLog(repo).join('\n')).toHaveLength(1);
    });

    await test.step('25. AC-10b / FR-10.6: a home where ~/.artisyn/otel cannot be created — the session still runs in the per-project (legacy) mode, hook.log has one warn naming the failed step, and the Stop uploads', async () => {
      const rHome = makeFakeHome(dirs);
      // A file where the state directory must go makes every per-user write fail, on every OS.
      fs.mkdirSync(path.join(rHome, '.artisyn'), { recursive: true });
      fs.writeFileSync(path.join(rHome, '.artisyn', 'otel'), 'not a directory');
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v4-readonly.git` });
      writeStandConfig(repo, stand.url, key.key, { sendLogsTimeoutMs: 15_000 });
      const sid = `c40r-${run}`;
      expectRunOk(await sessionStart(hook4, repo, sid, rHome), 'SessionStart with an unwritable state dir');
      const log = readHookLog(repo).filter((l) => l.includes(sid));
      expect(log.filter((l) => l.includes('user-state bootstrap: state-dir')), log.join('\n')).toHaveLength(1);
      expect(log.filter((l) => l.includes('user-state bootstrap:') && !l.includes('state-dir')), 'no other bootstrap step ran or warned').toEqual([]);
      // Legacy mode with OTEL off (the quiet config): no receiver is wanted, so no other warning.
      writeTranscript(rHome, repo, sid);
      expectRunOk(await runScript(hook4, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home: rHome, timeoutMs: 60_000 }), 'Stop in legacy mode');
      await reachedServer(sid);
    });

    // Steps 33–34 (2026-12-10 otel-loss-waf-heal, FR-8): the server now stages bodies as received
    // and advertises zstd; the hook compresses every remote send and steps down its encoding
    // ladder. The current hook (step 34) gets a URL that addresses loopback in a form the hooks do
    // not treat as loopback (`[::ffff:127.0.0.1]`), so it compresses exactly as for a remote server.
    // The frozen 4.0.0 hook (step 33) passes that host to getaddrinfo with its brackets, which only
    // Windows resolves (fixed in 5.2.1, GH-253), so it reaches the stand through a TCP forwarder on
    // this machine's external IPv4 instead — remote-looking and bracket-free on every OS.
    const remote = (url: string) => `http://[::ffff:127.0.0.1]:${new URL(url).port}`;

    await test.step('33. FR-8: the frozen 4.0.0 hook (the last before this change; same upload and gzip code as 3.7.1) against the new server as a remote one — a full upload and an append, gzipped above its size gates, are accepted and the stored body equals the file', async () => {
      const forwarder = await startTcpForwarder(Number(new URL(stand.url).port));
      if (!forwarder) {
        test.info().annotations.push({ type: 'skipped-step', description: 'step 33: no external IPv4 to address the stand as a remote server' });
        return;
      }
      try {
        const legacy40 = copyFrozenHook(dirs, '4.0.0');
        expect(legacy40.frozen.version).toBe('4.0.0');
        const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/v40-waf.git` });
        const home = makeFakeHome(dirs);
        writeStandConfig(repo, forwarder.url, key.key, { sendLogsTimeoutMs: 15_000 });
        const sid = `c40w-${run}`;
        const file = path.join(claudeProjectDir(home, repo), `${sid}.jsonl`);
        // ≈ 40 KB: over 4.0.0's 16 KB append and 8 KB realtime gates, so it sends gzip.
        const rows = transcriptLines(sid, 'main', repo, 20, 1000);
        fs.writeFileSync(file, ndjson(rows));
        const stop = () => runScript(legacy40.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 60_000 });
        expectRunOk(await stop(), '4.0.0 first Stop');
        expect(lastDone(readHookLog(repo, 'send-logs-hook.js')).failed).toBe(0);
        await waitForQueueIdle(db, owner.id);
        expect(await storedBody(db, sid, 'claude')).toEqual(rows);

        const more = transcriptLines(sid, 'main', repo, 40, 1000).slice(rows.length).map((r, i) => ({ ...r, uuid: `g${i}` }));
        fs.appendFileSync(file, ndjson(more));
        expectRunOk(await stop(), '4.0.0 second Stop');
        expect(lastDone(readHookLog(repo, 'send-logs-hook.js')).failed).toBe(0);
        await waitForQueueIdle(db, owner.id);
        expect(await storedBody(db, sid, 'claude'), 'the append delta landed').toEqual([...rows, ...more]);
      } finally {
        await forwarder.close();
      }
    });

    await test.step('34. FR-8: the current hook against a fake older Log Hub (no X-LogHub-Accept-Encoding, zstd → 415): every upload goes gzip, never zstd, nothing fails; the append delta goes gzip too', async () => {
      const older = await startFakeLogHub((req) =>
        req.headers['content-encoding'] === 'zstd'
          ? { status: 415, body: JSON.stringify({ statusCode: 415, message: 'Unsupported Content-Encoding: zstd', error: 'Unsupported Media Type' }) }
          : { status: 201, body: JSON.stringify({ warnings: [] }) },
      );
      try {
        const current = copyToolDir(dirs);
        const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/old-hub.git` });
        const home = makeFakeHome(dirs);
        writeStandConfig(repo, remote(older.url), key.key, { sendLogsTimeoutMs: 15_000 });
        const sid = `cnew-old-${run}`;
        const file = path.join(claudeProjectDir(home, repo), `${sid}.jsonl`);
        fs.writeFileSync(file, ndjson(transcriptLines(sid, 'main', repo, 3)));
        const stop = () => runScript(current, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: sid, cwd: repo }, { home, timeoutMs: 60_000 });
        expectRunOk(await stop(), 'current Stop, first');
        fs.appendFileSync(file, ndjson([{ type: 'user', uuid: 'late', sessionId: sid, timestamp: new Date().toISOString(), message: { role: 'user', content: 'one more' } }]));
        expectRunOk(await stop(), 'current Stop, second');
        const uploads = older.requests.filter((r) => r.path.startsWith('/api/v2/logs'));
        expect(uploads.length).toBeGreaterThan(0);
        expect(uploads.map((r) => r.headers['content-encoding']), 'an older hub never gets zstd').toEqual(uploads.map(() => 'gzip'));
        expect(uploads.filter((r) => r.path === '/api/v2/logs/append' && r.type === 'claude')).toHaveLength(1);
        expect(lastDone(readHookLog(repo, 'send-logs-hook.js')).failed).toBe(0);
      } finally {
        await older.close();
      }
    });

    await test.step('35. transcript binary stub: the frozen 4.0.0 hook uploads a transcript with PNG, JPEG and PDF payloads as is — the new server stores stubs only, and session_stats image count / bytes equal those of the same transcript uploaded by the current hook (stubbed by the hook)', async () => {
      const imageStats = async (sid: string) =>
        (
          await db.query<{ count: number; bytes: string }>(
            `SELECT ss.image_count AS count, ss.image_total_bytes::text AS bytes
               FROM session_stats ss JOIN sessions s ON s.id = ss.session_id WHERE s.session_id = $1`,
            [sid],
          )
        ).rows[0] ?? null;
      const legacy40 = copyFrozenHook(dirs, '4.0.0');
      const hooks = [
        { label: '4.0.0', toolDir: legacy40.toolDir, sid: `c40img-${run}`, rows: imageTranscript(`c40img-${run}`) },
        { label: 'current', toolDir: copyToolDir(dirs), sid: `cnewimg-${run}`, rows: imageTranscript(`cnewimg-${run}`) },
      ];
      for (const h of hooks) {
        const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/${run}/img-${h.label}.git` });
        const home = makeFakeHome(dirs);
        writeStandConfig(repo, stand.url, key.key, { sendLogsTimeoutMs: 15_000 });
        fs.writeFileSync(path.join(claudeProjectDir(home, repo), `${h.sid}.jsonl`), ndjson(h.rows));
        expectRunOk(
          await runScript(h.toolDir, 'send-logs-hook.js', { hook_event_name: 'Stop', session_id: h.sid, cwd: repo }, { home, timeoutMs: 60_000 }),
          `${h.label} Stop`,
        );
        expect(lastDone(readHookLog(repo, 'send-logs-hook.js')).failed).toBe(0);
      }
      await waitForQueueIdle(db, owner.id);
      for (const h of hooks) {
        const stored = await storedBody(db, h.sid, 'claude');
        expect(payloadsIn(JSON.stringify(stored)), `${h.label}: no payload stored`).toEqual([]);
        expect(stored, `${h.label}: every record kept, payloads as stubs`).toEqual(stubbedRows(h.rows));
      }
      const legacyStats = await imageStats(hooks[0].sid);
      expect(legacyStats, 'the tool_result images of the transcript').toEqual({ count: COUNTED_IMAGES.count, bytes: String(COUNTED_IMAGES.bytes) });
      expect(await imageStats(hooks[1].sid), 'the same numbers as the current hook’s upload').toEqual(legacyStats);
    });
  } finally {
    for (const home of bootHomes) killUploaderOf(home);
    killUploaderOf(queueHome);
    await stopReceiver(shared);
    await stopReceiver(legacyReceiver);
    await stopReceiver(legacyShared);
    await proxy?.close();
    await lockProxy?.close();
    await appendProxy?.close();
    dirs.cleanup();
  }
});

// Steps 26–32 (2026-12-10 receiver registry without the API key, hook 4.1.0, FR-5 / FR-8): the
// frozen 4.0.0 hook (tag v1.6.7) and its receiver next to the current hook in one fake home. Nothing
// here talks to the stand: the repos point at a fake Log Hub, whose realtime requests show which
// key each session streamed with. The current hook runs from `<home>/.claude/plugins/…`, so its
// `send-logs-hook.js` is an allowed uploader; the frozen copy too.
test('@S-COMPAT-01 hook 4.1.0 next to the frozen 4.0.0: keyless registry across versions and the forced replacement of an older receiver @mode-a', async () => {
  test.setTimeout(480_000);
  const dirs = tempDirs();
  const handles: ReceiverProcess[] = [];
  let hub: FakeLogHub | undefined;
  const mHome = makeFakeHome(dirs);
  const mState = await writeSharedState(mHome);
  const auth = { token: mState.token, home: mHome };
  let port = mState.port;
  try {
    hub = await startFakeLogHub((req) =>
      req.path === '/api/v2/otel-realtime'
        ? { status: 200, body: JSON.stringify({ accepted: { calls: 0, spans: 0 }, cursor: 'v1.1', minIntervalMs: 5000 }) }
        : { status: 201, body: JSON.stringify({ warnings: [] }) },
    );
    const fakeHub = hub;
    const plugins = path.join(mHome, '.claude', 'plugins');
    const hook41 = copyToolDirTo(path.join(plugins, 'log-hub-hooks', 'scripts'));
    const version41 = String(readJsonOrNull(path.join(hook41, 'version.json'))?.version);
    const frozen40 = path.join(plugins, 'log-hub-hooks-400', 'scripts');
    fs.cpSync(path.join(LEGACY_DIR, '4.0.0'), frozen40, { recursive: true, filter: (p) => path.basename(p) !== 'FROZEN.json' });
    expect(String(readJsonOrNull(path.join(frozen40, 'version.json'))?.version)).toBe('4.0.0');
    expect(version41, 'the current hook is newer than the frozen one').not.toBe('4.0.0');

    const stateDir = mState.stateDir;
    const registryFile = path.join(stateDir, 'registry.json');
    const replaceFile = path.join(stateDir, 'receiver-replace.json');
    const receiverLog = () => {
      try {
        return fs.readFileSync(path.join(stateDir, 'receiver.log'), 'utf8');
      } catch {
        return '';
      }
    };
    const starts = () => (receiverLog().match(/ start listening on /g) ?? []).length;
    const registry = (): Record<string, Record<string, unknown>> => {
      const sessions = readJsonOrNull(registryFile)?.sessions;
      const out: Record<string, Record<string, unknown>> = {};
      if (isRecord(sessions)) for (const [id, entry] of Object.entries(sessions)) if (isRecord(entry)) out[id] = entry;
      return out;
    };
    const helloVersion = async (): Promise<unknown> => {
      const hello = await sharedHello(port, auth);
      return hello.proofValid ? hello.res.json?.receiverVersion : `no answer (${hello.res.status})`;
    };
    const startReceiverFrom = async (toolDir: string): Promise<ReceiverProcess> => {
      const receiver = await startSharedReceiver(toolDir, { home: mHome, stateDir, port });
      handles.push(receiver);
      port = receiver.port;
      return receiver;
    };
    /** Authenticated shutdown of whatever answers, then wait until the port is free. */
    const stopAnswering = async () => {
      const bye = await authedRequest(port, '/artisyn/shutdown', {}, auth);
      expect(bye.status, bye.body).toBe(200);
      const answers = async () => {
        try {
          return (await sharedHello(port, auth)).res.status === 200;
        } catch {
          return false; // ECONNRESET / ECONNREFUSED while it goes down
        }
      };
      await expect.poll(answers, { timeout: 15_000, message: 'the receiver went down' }).toBe(false);
    };
    const ageReplaceAttempt = (msAgo: number) => {
      const state = readJsonOrNull(replaceFile) ?? {};
      fs.writeFileSync(replaceFile, JSON.stringify({ ...state, lastAttemptAt: Date.now() - msAgo }), 'utf8');
    };
    const failuresOf = (pair: string) => {
      const failures = readJsonOrNull(replaceFile)?.failures;
      return isRecord(failures) && typeof failures[pair] === 'number' ? failures[pair] : 0;
    };
    const repoWith = (name: string, base: Record<string, unknown>, apiKey?: string) => {
      const repo = makeFakeGitRepo(dirs, { remote: `git@git.arrakis.test:compat/mixed/${name}.git` });
      writeConfig(repo, {
        base: { ...QUIET_HOOK_CONFIG, otelEnabled: true, serverUrl: fakeHub.url, sendLogsTimeoutMs: 5000, ...base },
        ...(apiKey !== undefined ? { local: { apiKey } } : {}),
      });
      return repo;
    };
    const repoN = repoWith('new', {}, 'k-new');
    const repoL = repoWith('legacy', {}, 'k-legacy');
    const sessionStart = async (toolDir: string, repo: string, sid: string) => {
      const res = await runScript(toolDir, 'lifecycle-hook.js', { hook_event_name: 'SessionStart', session_id: sid, cwd: repo, source: 'startup' }, { home: mHome, timeoutMs: 150_000 });
      expectRunOk(res, `SessionStart ${sid}`);
    };
    const promptSubmit = async (toolDir: string, repo: string, sid: string) => {
      const res = await runScript(toolDir, 'telemetry-hook.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: repo, prompt: 'compat: mixed versions' }, { home: mHome, timeoutMs: 150_000 });
      expectRunOk(res, `UserPromptSubmit ${sid}`);
    };
    const sidLog = (repo: string, sid: string) => readHookLog(repo).filter((l) => l.includes(sid));
    /** One OTLP log record of `sid`; then the session's `received.logs` grows (routed, not pending). */
    let seq = 0;
    const routes = async (sid: string) => {
      const before = await authedRequest(port, '/artisyn/session-status', { sessionId: sid }, auth);
      expect(before.json, `${sid} is registered`).toMatchObject({ registered: true });
      const received = (json: unknown) => (isRecord(json) && isRecord(json.received) ? Number(json.received.logs) : NaN);
      seq += 1;
      const body = {
        resourceLogs: [{
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'claude-code' } }] },
          scopeLogs: [{
            scope: { name: 'com.anthropic.claude_code.events', version: '1.0.0' },
            logRecords: [{
              timeUnixNano: `17356896000000${String(70000 + seq)}`,
              body: { stringValue: 'claude_code.user_prompt' },
              attributes: [{ key: 'session.id', value: { stringValue: sid } }, { key: 'event.name', value: { stringValue: 'user_prompt' } }],
            }],
          }],
        }],
      };
      expect((await rawRequest(port, '/v1/logs', body)).status).toBe(200);
      const after = await authedRequest(port, '/artisyn/session-status', { sessionId: sid }, auth);
      expect(received(after.json), `${sid}: the record was routed to its repo`).toBe(received(before.json) + 1);
    };
    const rtKeys = (sid: string): string[] =>
      fakeHub.requests
        .filter((r) => r.path === '/api/v2/otel-realtime')
        .filter((r) => {
          const raw = r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body) : r.body;
          const parsed: unknown = JSON.parse(raw.toString('utf8'));
          return isRecord(parsed) && parsed.sessionId === sid;
        })
        .map((r) => String(r.headers['x-api-key'] ?? ''));
    /** Routes one record of `sid` and returns the key of its next realtime batch. */
    const streamsWith = async (sid: string): Promise<string> => {
      const before = rtKeys(sid).length;
      await routes(sid);
      await expect.poll(() => rtKeys(sid).length, { timeout: 20_000, message: `a realtime batch of ${sid}` }).toBeGreaterThan(before);
      return rtKeys(sid)[before];
    };

    /**
     * The `realtime` of `sid` in registry.json, for `expect.poll`; the receiver's log tail while it
     * is not there. On Windows the receiver's tmp + rename fails with EPERM when this test (or a virus
     * scanner) is reading registry.json at that moment; the receiver logs `registry-error` and writes
     * again only after the next change. So after such a line — and only then — one more record is routed.
     */
    let persistErrorsSeen = 0;
    const persistedRealtime = async (sid: string): Promise<unknown> => {
      const realtime = registry()[sid]?.realtime;
      if (realtime) return realtime;
      const errors = (receiverLog().match(/registry-error/g) ?? []).length;
      if (errors > persistErrorsSeen) {
        persistErrorsSeen = errors;
        await routes(sid);
      }
      return `${sid} is not in registry.json; receiver.log: ${receiverLog().slice(-1500)}`;
    };

    let legacy: ReceiverProcess | undefined;

    await test.step('26. FR-5: the frozen 4.0.0 receiver loads a registry.json the 4.1.0 receiver wrote (keyPath, apiKey "") without an error and routes its session; it accepts a 4.1.0 register body (keyPath, no apiKey) and persists no key from it', async () => {
      await startReceiverFrom(hook41);
      await sessionStart(hook41, repoN, 'mn-1');
      await expect.poll(() => persistedRealtime('mn-1'), { timeout: 15_000 }).toMatchObject({ apiKey: '', keySource: 'keyPath' });
      await stopAnswering();

      const logBefore = receiverLog().length;
      legacy = await startReceiverFrom(frozen40);
      expect(await helloVersion()).toBe('4.0.0');
      const since = receiverLog().slice(logBefore);
      expect(since).toMatch(/registry-load sessions=1 expired=0/);
      expect(since, 'no error line while loading the new-format registry').not.toMatch(/error/i);
      await routes('mn-1');

      // The 4.1.0 body, as the current hook builds it, registered with the 4.0.0 receiver.
      const res = await authedRequest(port, '/artisyn/register', {
        sessionId: 'mn-direct', gitRoot: repoN, otelDir: path.join(repoN, '.artisyn', 'ai_work_dir', 'telemetry', 'otel'), hookVersion: version41,
        contract: 1, signals: { logs: true, metrics: true, spans: false },
        realtime: { enabled: true, serverUrl: fakeHub.url, intervalMs: 5000, keyPath: path.join(repoN, '.artisyn', 'config', 'log-hub.local.json') },
      }, auth);
      expect(res.status, res.body).toBe(200);
      await routes('mn-direct');
    });

    await test.step('27. FR-8: with the 4.0.0 receiver running, a 4.1.0 SessionStart stops it (authenticated), starts its own copy and registers there; receiver-replace.json records the attempt; that session streams with the key from its log-hub.local.json', async () => {
      const startsBefore = starts();
      await sessionStart(hook41, repoN, 'mn-2');
      expect(await waitForExit(legacy!, 15_000), 'the 4.0.0 receiver was shut down').toBe(0);
      expect(await helloVersion()).toBe(version41);
      expect(starts(), 'one new receiver').toBe(startsBefore + 1);
      const log = sidLog(repoN, 'mn-2');
      expect(log.some((l) => l.includes(`otel shared receiver replaced: 4.0.0 → ${version41}`)), log.join('\n')).toBe(true);
      expect(receiverLog(), 'the hook used the authenticated shutdown').not.toMatch(/auth-reject route=\/artisyn\/shutdown/);
      expect(Number(readJsonOrNull(replaceFile)?.lastAttemptAt)).toBeGreaterThan(Date.now() - 120_000);
      expect(failuresOf(`4.0.0|${version41}`)).toBe(0);
      expect(await streamsWith('mn-2')).toBe('k-new');
    });

    await test.step('28. FR-5: a frozen 4.0.0 SessionStart in another repo of the same home registers with the 4.1.0 receiver and never stops it; both sessions route and stream — 4.0.0 with its registered key (memory only), 4.1.0 with its file key — and registry.json holds neither key', async () => {
      const startsBefore = starts();
      await sessionStart(frozen40, repoL, 'ml-1');
      expect(await helloVersion()).toBe(version41);
      expect(starts(), 'a 4.0.0 hook never restarts a receiver').toBe(startsBefore);
      expect(await streamsWith('ml-1')).toBe('k-legacy');
      expect(await streamsWith('mn-2')).toBe('k-new');
      await expect.poll(() => persistedRealtime('ml-1'), { timeout: 15_000 }).toMatchObject({ apiKey: '', keySource: 'register' });
      const raw = fs.readFileSync(registryFile, 'utf8');
      expect(raw).not.toContain('k-legacy');
      expect(raw).not.toContain('k-new');
      expect(registry()['ml-1'].realtime).toMatchObject({ apiKey: '', keySource: 'register' });
    });

    await test.step('29. FR-8: a receiver of the same version is never restarted; a 4.0.0 receiver within 60 s of the last attempt is left running (skip-throttled) and a 4.1.0 SessionStart registers with it — its persisted entry shows the 4.1.0 body carried no apiKey', async () => {
      const startsBefore = starts();
      await sessionStart(hook41, repoN, 'mn-3');
      expect(starts(), 'same version: not restarted').toBe(startsBefore);
      expect(sidLog(repoN, 'mn-3').some((l) => l.includes('replacing it')), 'no replacement').toBe(false);

      await stopAnswering();
      legacy = await startReceiverFrom(frozen40);
      ageReplaceAttempt(1000);
      await sessionStart(hook41, repoN, 'mn-4');
      const log = sidLog(repoN, 'mn-4');
      expect(log.some((l) => l.includes(`older than hook ${version41} — replacement skip-throttled`)), log.join('\n')).toBe(true);
      expect(legacy.exitCode(), 'the 4.0.0 receiver keeps running').toBeUndefined();
      expect(await helloVersion()).toBe('4.0.0');
      await routes('mn-4');
      // The 4.0.0 receiver persists the register's realtime as sent: no apiKey in the 4.1.0 body.
      await expect.poll(() => persistedRealtime('mn-4'), { timeout: 15_000 }).toMatchObject({ apiKey: '' });
    });

    await test.step('30. FR-8: the 4.0.0 receiver started mid-session is replaced at the next UserPromptSubmit re-arm once 60 s passed since the last attempt; both the 4.0.0 hook’s session and the 4.1.0 one keep routing without the 4.0.0 hook re-registering', async () => {
      ageReplaceAttempt(61_000);
      await promptSubmit(hook41, repoN, 'mn-4');
      expect(await waitForExit(legacy!, 15_000), 'replaced at the prompt').toBe(0);
      expect(await helloVersion()).toBe(version41);
      const log = sidLog(repoN, 'mn-4');
      expect(log.some((l) => l.includes(`otel shared receiver replaced: 4.0.0 → ${version41}`)), log.join('\n')).toBe(true);
      await routes('mn-4');
      // No 4.0.0 hook ran since step 28: ml-1 routes from the registry the receivers handed on.
      await routes('ml-1');
    });

    await test.step('31. FR-8: when the copy a hook starts is still older (a broken install), a receiver answers after each attempt and records keep flowing; each failed attempt warns once; after 3 failures for the same version pair the hook stops trying', async () => {
      // The current hook whose own receiver copy is the 4.0.0 one (it reads its version from the
      // frozen version.json): every replacement it starts comes up older than the hook — a failure.
      const broken = copyToolDirTo(path.join(plugins, 'log-hub-hooks-broken', 'scripts'));
      const versionRead = "path.join(__dirname, 'version.json')";
      const frozenReceiver = fs.readFileSync(path.join(frozen40, 'otel-receiver.js'), 'utf8');
      expect(frozenReceiver.split(versionRead)).toHaveLength(2);
      fs.writeFileSync(path.join(broken, 'otel-receiver.js'), frozenReceiver.replace(versionRead, JSON.stringify(path.join(frozen40, 'version.json'))), 'utf8');
      await stopAnswering();
      legacy = await startReceiverFrom(frozen40);
      const pair = `4.0.0|${version41}`;
      for (let i = 1; i <= 3; i += 1) {
        const sid = `mb-${i}`;
        ageReplaceAttempt(61_000);
        await sessionStart(broken, repoN, sid);
        const log = sidLog(repoN, sid);
        expect(log.filter((l) => l.includes('could not be replaced')), log.join('\n')).toHaveLength(1);
        expect(await helloVersion(), 'a receiver still answers').toBe('4.0.0');
        expect(failuresOf(pair)).toBe(i);
        await routes(sid);
      }
      expect(legacy.exitCode(), 'the first attempt stopped the scenario’s receiver').toBe(0);
      const startsBefore = starts();
      ageReplaceAttempt(61_000);
      await sessionStart(broken, repoN, 'mb-4');
      const log = sidLog(repoN, 'mb-4');
      expect(log.some((l) => l.includes('replacement skip-backoff')), log.join('\n')).toBe(true);
      expect(log.some((l) => l.includes('replacing it'))).toBe(false);
      expect(starts(), 'backed off: nothing restarted').toBe(startsBefore);
      expect(failuresOf(pair)).toBe(3);
      await routes('mb-4');
    });

    await test.step('32. FR-5: a repo whose API key is only in the tracked log-hub.json (no log-hub.local.json) streams with it, also after a receiver restart', async () => {
      await stopAnswering();
      await startReceiverFrom(hook41);
      const repoT = repoWith('tracked', { apiKey: 'k-tracked' });
      expect(fs.existsSync(path.join(repoT, '.artisyn', 'config', 'log-hub.local.json'))).toBe(false);
      await sessionStart(hook41, repoT, 'mt-1');
      expect(await streamsWith('mt-1')).toBe('k-tracked');
      await stopAnswering();
      await startReceiverFrom(hook41);
      expect(await streamsWith('mt-1'), 'after a restart').toBe('k-tracked');
    });
  } finally {
    try {
      await authedRequest(port, '/artisyn/shutdown', {}, auth);
    } catch {
      // nothing answers
    }
    for (const h of handles) await stopReceiver(h);
    killUploaderOf(mHome);
    await hub?.close();
    dirs.cleanup();
  }
});
