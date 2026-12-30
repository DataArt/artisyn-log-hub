/**
 * One-off check of 2026-12-29-profiling-findings-fix, chunk 11: sends the same uploads to two Log Hub
 * images and compares every table of their databases, once after the uploads and once after every
 * tree was extracted again. Exit code 1 when a row differs.
 *
 * From the repository root (needs Docker, `npm install` in the root and `bun install` in client/):
 *
 *   node client/node_modules/esbuild/bin/esbuild \
 *     docs/tasks/todo/2026-12-29-profiling-findings-fix/research/compare-derived.ts \
 *     --bundle --platform=node --format=esm --packages=external --outfile=tmp/compare-derived.mjs
 *   node tmp/compare-derived.mjs <old image> <new image>
 *
 * What is not compared: generated ids (replaced by the natural key of the row they point to),
 * times of the run itself (all times in the uploads are days older), `seq` columns (replaced by their
 * rank within a root) and the tables in SKIPPED_TABLES. Any other timestamp is compared.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import transcriptGen from '../../../../../scripts/load-test/transcript-gen.js';
import {
  callLines,
  chunkBody,
  otelTurn,
  type OtelLine,
  plus,
  spanLines,
  transcriptBodies,
  withResource,
} from '../../../../../tests/scenarios/fixtures/otel/otel-lines';
import {
  defaultGoldenBase,
  GOLDEN_FIXTURE_IDS,
  GOLDEN_STANDALONE_FIXTURE_IDS,
  materializeGolden,
} from '../../../../../tests/scenarios/helpers/golden';
import { okfSessionTree, type OkfSessionTreeSpec } from '../../../../../tests/scenarios/helpers/okf';
import { fakeAwsKeyId, fakeGithubToken } from '../../../../../tests/scenarios/helpers/secrets';
import { buildToolCallsLog, TOOL_REPO_ROOT, toolSessionTree } from '../../../../../tests/scenarios/helpers/tool-monitoring';

const DB_IMAGE = 'postgres:18.7-alpine';
export const RUN = `cmp${randomBytes(3).toString('hex')}`;
export const HOUR = 3_600_000;
const STARTED = Date.now();
const HOST = 'https://git.compare.invalid';
export const REPO = { gold: `${HOST}/gold`, effort: `${HOST}/effort`, kb: `${HOST}/kb`, tools: `${HOST}/tools`, big: `${HOST}/big`, tree: `${HOST}/tree`, otel: `${HOST}/otel` };

const APP_ENV: Record<string, string> = {
  AUTH_MODE: 'none', COOKIE_SECURE: 'false', LOGHUB_WORKERS: '1',
  AI_TOOL_VERSION_CHECK_ENABLED: 'false', MODEL_PRICING_FETCH_ENABLED: 'false', LOG_HUB_RELEASE_CHECK_ENABLED: 'false', SECRET_REPO_VISIBILITY_CHECK: 'off',
  UPLOAD_QUEUE_INTERVAL_MS: '200', TOOL_USAGE_REBUILD_INTERVAL_MS: '1000', LOG_BODY_GZ_INTERVAL_MS: '1000', WORKFLOWS_BACKFILL_INTERVAL_MS: '1000',
  SESSION_REEXTRACT_INTERVAL_MS: '1000', SECRET_SCAN_INTERVAL_MS: '1000', SESSION_COST_RECOMPUTE_INTERVAL_MS: '1000', TEAM_REPO_RECOMPUTE_INTERVAL_MS: '1000',
  OTEL_PROJECTION_INTERVAL_MS: '500', REBUILD_HARD_CAP_MS: '2000',
};

/** Not derived from uploads, or different by nature. */
const SKIPPED_TABLES = new Set(['api_keys', 'auth_sessions', 'server_secrets', 'upload_queue_measurements']);
/** OTEL times that the second stage moves back one hour. */
const MOVED_TIMES = new Set(['chunk_last_at', 'rt_last_at']);
/** HMACs with a key that every server makes for itself. */
const KEYED_COLUMNS = new Set(['fingerprint', 'fp_key_id', 'config_key']);
const SEQ_COLUMNS = ['seq', 'first_seq', 'transcript_seq'];

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);
export const ndjson = (rows: readonly object[]) => `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const log = (text: string) => process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);

type Json = Record<string, unknown>;

/** `value` with every time that is not older than this run replaced. */
function withoutRunTimes(value: unknown): unknown {
  if (typeof value === 'string') return /^\d{4}-\d\d-\d\dT/.test(value) && Date.parse(value) >= STARTED ? 'time of the run' : value;
  if (Array.isArray(value)) return value.map(withoutRunTimes);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutRunTimes(item)]));
}
export type Who = 'owner' | 'member';
export type Step =
  | { kind: 'upload'; who: Who; params: Record<string, string>; body: string }
  | { kind: 'append'; who: Who; params: Record<string, string>; body: string }
  | { kind: 'realtime'; who: Who; body: object }
  | { kind: 'settle' }
  /** Personal and team configuration; every repository exists by now. */
  | { kind: 'configure' }
  /** The team gets the repository after its sessions: a recompute of the team figures. */
  | { kind: 'link'; repoUrl: string };

// ---------- the uploads: built once, so both images get the same bytes ----------

/** Used by profiling-workload.ts too. */
export function buildSteps(): Step[] {
  const steps: Step[] = [];
  const upload = (params: Record<string, string>, body: string, who: Who = 'owner') => steps.push({ kind: 'upload', who, params, body });
  const base = defaultGoldenBase();
  const day = (n: number) => new Date(base.getTime() + n * 24 * HOUR + 9 * HOUR);

  // 1. All golden sessions: delegation, compaction, workflows, skills, rules, sidechains, effort levels.
  for (const id of [...GOLDEN_FIXTURE_IDS, ...GOLDEN_STANDALONE_FIXTURE_IDS]) {
    const repoUrl = id === 'gs-10' ? REPO.effort : REPO.gold;
    for (const { body, file: _file, sessionId, type, ...meta } of materializeGolden(id, { base, runId: RUN, repoUrl }).uploads) {
      upload({ sessionId, type, ...(meta as Record<string, string>) }, body);
    }
  }

  // 2. Knowledge-base reads of a root and two sub-agents, of both users in one repository.
  const kb = (who: Who): OkfSessionTreeSpec => ({
    sessionId: `${RUN}-kb-${who}`, repoUrl: REPO.kb, at: day(2),
    actions: [
      { read: 'docs/kb/a.md', result: 'See `src/app.ts` and [b](b.md).' }, { read: 'docs/kb/b.md', bytes: 9000 }, { grep: 'docs/kb/', pattern: 'TODO' },
      { bash: 'cat docs/kb/b.md', result: 'text '.repeat(300) }, { psRead: 'docs/kb/a.md' }, { edit: 'docs/kb/a.md' }, { read: 'docs/kb/a.md', offset: 2, limit: 5 }, { read: 'src/app.ts' },
      { read: 'docs/private/secret.md' },
    ],
    subAgents: [
      { agentId: `agent-${RUN}-kb-${who}-1`, task: 'Read `src/app.ts`', description: 'first', actions: [{ read: 'docs/kb/a.md', result: 'See `src/app.ts` and `src/new.ts`.' }, { read: 'src/new.ts' }] },
      { agentId: `agent-${RUN}-kb-${who}-2`, task: 'Search the KB', actions: [{ grep: 'docs/kb/', result: 'docs/kb/b.md:1: x' }, { read: 'docs/kb/b.md' }, { edit: 'src/new.ts' }] },
    ],
    snapshot: {
      bundles: [
        { root: 'docs/kb', okfVersion: '0.3', files: ['docs/kb/a.md', 'docs/kb/b.md', 'docs/kb/never.md'] },
        { root: 'docs/private', ignored: true, files: [{ path: 'docs/private/secret.md', ignored: true }] },
      ],
    },
    external: [{ key: '/work/team-kb', takenAt: day(2).toISOString(), files: ['x.md'] }],
  });
  for (const who of ['owner', 'member'] as const) for (const { params, body } of okfSessionTree(kb(who)).uploads) upload(params, body, who);

  // 3. MCP and command-line calls with the records of the hook's wrapper.
  const toolSession = `${RUN}-tools`;
  const tools = toolSessionTree({
    sessionId: toolSession, repoUrl: REPO.tools, at: day(3),
    steps: [
      { mcp: 'mcp__tracker__get_issue', input: { id: 1 }, result: '{"title":"x"}' }, { mcp: 'mcp__tracker__get_issue', input: { id: 1 }, result: 'not found', isError: true },
      { bash: 'rg TODO src | head -1', result: 'src/a.ts:1: TODO' }, { bash: 'rg NOPE src; jq . a.json', result: '', isError: true }, { mcp: 'mcp__docs__search__deep', result: 'a'.repeat(5000) },
      { bash: 'git commit -m "x" && gh pr create', result: 'ok' },
    ],
  });
  for (const { params, body } of tools.uploads) upload(params, body);
  upload(
    { sessionId: toolSession, type: 'tool-calls' },
    buildToolCallsLog(
      [
        { callId: `${RUN}-c1`, sessionId: toolSession, tool: 'rg', args: ['TODO', 'src'], startedAt: plus(tools.steps[2].toolUseAt, 0.2), exitCode: 0, stdout: 'src/a.ts:1: TODO\n', consumerClosed: true, cwd: TOOL_REPO_ROOT },
        { callId: `${RUN}-c2`, sessionId: toolSession, tool: 'rg', args: ['NOPE', 'src'], startedAt: plus(tools.steps[3].toolUseAt, 0.2), exitCode: 1, stderr: 'none' },
        { callId: `${RUN}-c3`, sessionId: toolSession, tool: 'rg', args: ['lost'], startedAt: plus(tools.steps[5].resultAt, 100), exitCode: null },
      ],
      { hookVersion: '5.0.0', os: 'linux', at: tools.steps[5].resultAt },
    ),
  );

  steps.push({ kind: 'settle' }, { kind: 'configure' }, { kind: 'link', repoUrl: REPO.gold }, { kind: 'link', repoUrl: REPO.kb }, { kind: 'settle' });

  // 4. A long generated transcript (several body blocks, the last part as an append) with three
  //    sub-agents, one of them of another sub-agent, and two secrets. Uploaded after the
  //    configuration, so the team and the personal lists apply at the upload.
  const big = `${RUN}-big`;
  const artisyn = (sessionId: string, repo: string, root: string, at: Date, extra: object[] = []) =>
    ndjson([
      { event: 'prompt_start', timestamp: at.toISOString(), session_id: sessionId, prompt: `Start ${sessionId}`, git: { repo, branch: 'feature/x', root } },
      ...extra,
      { event: 'prompt_stop', timestamp: new Date(at.getTime() + HOUR).toISOString(), session_id: sessionId },
    ]);
  const generated = (sessionId: string, megabytes: number, extra: object[] = []) => [
    ...transcriptGen.transcriptLines({ sessionId, bytes: megabytes * transcriptGen.MB, bigLineBytes: 200_000, start: day(4).getTime(), lastPrompt: 'the end' }),
    ...extra,
  ];
  const leak = (sessionId: string, n: number, text: string) => [
    {
      type: 'assistant', uuid: `${sessionId}-l${n}`, sessionId, timestamp: day(5).toISOString(), requestId: `req-l${n}`,
      message: { id: `msg-l${n}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 5, output_tokens: 5 }, content: [{ type: 'tool_use', id: `toolu_l${n}`, name: 'Bash', input: { command: 'cat .env' } }] },
    },
    { type: 'user', uuid: `${sessionId}-r${n}`, parentUuid: `${sessionId}-l${n}`, sessionId, timestamp: day(5).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_l${n}`, content: text }] } },
  ];
  const bigLines = generated(big, 9, leak(big, 1, `TOKEN=${fakeGithubToken()}`));
  const cut = bigLines.length - 40;
  upload({ sessionId: big, type: 'artisyn' }, artisyn(big, REPO.big, transcriptGen.ROOT, day(4)));
  steps.push({ kind: 'link', repoUrl: REPO.big });
  upload({ sessionId: big, type: 'claude' }, ndjson(bigLines.slice(0, cut)));
  const agents: [string, string][] = [[`agent-${big}-1`, big], [`agent-${big}-2`, big], [`agent-${big}-3`, `agent-${big}-1`]];
  agents.forEach(([sessionId, parentSessionId], n) => {
    const lines = generated(sessionId, 1, n === 1 ? leak(sessionId, 2, `aws_access_key_id = ${fakeAwsKeyId()}`) : []);
    upload({ sessionId, type: 'claude-subagent', parentSessionId, agentDescription: `agent ${n}` }, ndjson(lines));
  });
  steps.push({ kind: 'append', who: 'owner', params: { sessionId: big, type: 'claude', startLine: String(cut) }, body: ndjson(bigLines.slice(cut)) });

  // 5. A tree whose edit records come after its transcripts: the re-extraction job.
  const tree = `${RUN}-tree`;
  const nodes: [string, string | undefined, string | null][] = [[tree, undefined, 'src/root.ts'], [`agent-${RUN}t1`, tree, 'lib/one.ts'], [`agent-${RUN}t2`, tree, 'lib/two.ts'], [`agent-${RUN}t3`, `agent-${RUN}t1`, null]];
  const at = day(6);
  upload({ sessionId: tree, type: 'artisyn' }, artisyn(tree, REPO.tree, '/work/tree', at));
  for (const [sessionId, parentSessionId, file] of nodes) {
    const rows: object[] = [
      { type: 'user', uuid: `${sessionId}-u1`, sessionId, timestamp: at.toISOString(), message: { role: 'user', content: [{ type: 'text', text: 'Change it' }] } },
      {
        type: 'assistant', uuid: `${sessionId}-a1`, parentUuid: `${sessionId}-u1`, sessionId, requestId: `req-${sessionId}`, timestamp: plus(at, 60).toISOString(),
        message: {
          id: `msg-${sessionId}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 40_000 },
          content: file === null ? [{ type: 'text', text: 'Nothing.' }] : [{ type: 'tool_use', id: `toolu_${sessionId}`, name: 'Write', input: { file_path: `/work/tree/${file}`, content: 'x\n' } }],
        },
      },
    ];
    if (file !== null) rows.push({ type: 'user', uuid: `${sessionId}-u2`, parentUuid: `${sessionId}-a1`, sessionId, timestamp: plus(at, 90).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${sessionId}`, content: 'File created' }] } });
    upload(parentSessionId === undefined ? { sessionId, type: 'claude' } : { sessionId, type: 'claude-subagent', parentSessionId }, ndjson(rows));
  }
  steps.push({ kind: 'settle' });
  const records = nodes.flatMap(([sessionId, , file], n) =>
    file === null ? [] : [{
      hook_event_name: 'PostToolUse', timestamp: plus(at, 90).toISOString(), session_id: tree, tool_name: 'Write', tool_use_id: `toolu_${sessionId}`,
      ...(sessionId === tree ? {} : { agent_id: sessionId.replace('agent-', '') }),
      edit_result: { added: 5 + n, removed: n, changeKind: 'modified', filePath: `/work/tree/${file}` },
    }]);
  upload({ sessionId: tree, type: 'artisyn' }, artisyn(tree, REPO.tree, '/work/tree', at, records));

  // 6. OTEL: a chunk before the transcript, one after it, one sent twice, a sub-agent with request ids of
  //    its own, realtime batches that stay provisional, and tags.
  const otel = (n: number) => `${RUN}-otel-${n}`;
  const transcript = (n: number, requestIds: string[]) => {
    const { artisyn: hook, claude } = transcriptBodies({ sessionId: otel(n), prompt: `otel ${n}`, repoUrls: [REPO.otel], branch: 'main', at: day(7 + n), requestIds, hookVersion: '2.30.0', otelStatus: { state: 'ok', reason: null } });
    upload({ sessionId: otel(n), type: 'artisyn' }, hook);
    upload({ sessionId: otel(n), type: 'claude' }, claude);
  };
  const lines = (n: number, tag = `${RUN}o${n}`): OtelLine[] => {
    const turn = otelTurn(tag, day(7 + n));
    return withResource([...callLines(otel(n), turn), ...spanLines(otel(n), turn)], { feature: `f${n}`, 'team.name': 'payments' });
  };
  const chunk = (n: number, rows: OtelLine[]) => upload({ sessionId: otel(n), type: 'claude-otel' }, chunkBody(rows));
  chunk(1, lines(1));
  transcript(1, otelTurn(`${RUN}o1`, day(8)).transcriptRequestIds);
  transcript(2, otelTurn(`${RUN}o2`, day(9)).transcriptRequestIds);
  chunk(2, lines(2));
  steps.push({ kind: 'settle' });
  chunk(2, [...lines(2).slice(0, 4), ...lines(2, `${RUN}p2`)]);
  // Request ids of the second turn arrive with a sub-agent that joins later.
  upload(
    { sessionId: `agent-${RUN}-otel`, type: 'claude-subagent', parentSessionId: otel(2) },
    transcriptBodies({ sessionId: `agent-${RUN}-otel`, prompt: 'agent', repoUrls: [REPO.otel], branch: null, at: day(9), requestIds: otelTurn(`${RUN}p2`, day(9)).transcriptRequestIds }).claude,
  );
  transcript(3, []);
  const live = lines(3);
  [live.slice(0, 5), live.slice(5), live.slice(2, 8)].forEach((rows, n) =>
    steps.push({ kind: 'realtime', who: 'owner', body: { sessionId: otel(3), hookVersion: '2.30.0', receiverId: 'r1', batchSeq: n + 1, droppedLines: 0, lines: rows } }));
  // Its request ids arrive while no more OTEL data does: finalised as an idle root in the second stage.
  transcript(4, []);
  steps.push({ kind: 'realtime', who: 'owner', body: { sessionId: otel(4), hookVersion: '2.30.0', receiverId: 'r1', batchSeq: 1, droppedLines: 0, lines: lines(4) } });
  steps.push({ kind: 'settle' });
  return steps;
}

// ---------- one image ----------

class Stand {
  readonly name: string;
  private url = '';
  private db!: pg.Pool;
  private readonly cookies = {} as Record<Who, string>;
  private readonly keys = {} as Record<Who, string>;
  private teamId = 0;
  private started = false;

  constructor(private readonly image: string, label: string) {
    this.name = `loghub-${RUN}-${label}`;
  }

  async up(): Promise<void> {
    this.started = true;
    docker('network', 'create', this.name);
    docker('run', '-d', '--name', `${this.name}-db`, '--network', this.name, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD=cmp', '-e', 'POSTGRES_DB=loghub', DB_IMAGE);
    await this.until('the database', async () => {
      try {
        docker('exec', `${this.name}-db`, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
        return true;
      } catch {
        return false;
      }
    });
    const env = { ...APP_ENV, DATABASE_URL: `postgresql://postgres:cmp@${this.name}-db:5432/loghub` };
    docker('run', '-d', '--name', `${this.name}-app`, '--network', this.name, '-p', '127.0.0.1::3000', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), this.image);
    this.url = `http://${docker('port', `${this.name}-app`, '3000/tcp').split('\n')[0]}`;
    this.db = new pg.Pool({ connectionString: `postgresql://postgres:cmp@${docker('port', `${this.name}-db`, '5432/tcp').split('\n')[0]}/loghub` });
    await this.until('the server', async () => (await fetch(`${this.url}/health`).catch(() => null))?.ok === true);
    for (const who of ['owner', 'member'] as const) {
      const res = await fetch(`${this.url}/api/v1/auth/identify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${who}@example.com` }) });
      if (!res.ok) throw new Error(`identify ${res.status}`);
      this.cookies[who] = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      this.keys[who] = String((await this.api(who, 'POST', '/api/v1/api-keys', { name: 'compare' })).key);
    }
    this.teamId = Number((await this.api('owner', 'POST', '/api/v1/teams', { name: 'Compare' })).id);
    const invitation = await this.api('owner', 'POST', `/api/v1/teams/${this.teamId}/invitations`, { email: 'member@example.com' });
    await this.api('member', 'PATCH', `/api/v1/invitations/${invitation.id}`, { action: 'accept', acknowledgedAccessMode: 'restricted' });
  }

  async down(): Promise<void> {
    if (!this.started) return;
    await this.db?.end();
    for (const args of [['rm', '-f', '-v', `${this.name}-app`, `${this.name}-db`], ['network', 'rm', this.name]]) {
      try {
        docker(...args);
      } catch (err) {
        log(`cleanup: ${(err as Error).message}`);
      }
    }
  }

  private async until(what: string, done: () => Promise<boolean>, timeoutMs = 180_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await done())) {
      if (Date.now() > deadline) throw new Error(`${this.name}: timeout: ${what}`);
      await sleep(300);
    }
  }

  private async api(who: Who, method: string, url: string, body?: object): Promise<Json> {
    const res = await fetch(`${this.url}${url}`, { method, headers: { 'Content-Type': 'application/json', cookie: this.cookies[who] }, body: body && JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 300)}`);
    return (text === '' ? {} : JSON.parse(text)) as Json;
  }

  private async post(who: Who, url: string, type: string, body: string): Promise<void> {
    const res = await fetch(`${this.url}${url}`, { method: 'POST', headers: { 'Content-Type': type, 'X-API-Key': this.keys[who] }, body });
    if (!res.ok) throw new Error(`POST ${url}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }

  private async rows(sql: string, params: unknown[] = []): Promise<Json[]> {
    return (await this.db.query(sql, params)).rows as Json[];
  }

  private async repoId(who: Who, repoUrl: string): Promise<number> {
    const [row] = await this.rows('SELECT r.id FROM repositories r JOIN users u ON u.id = r.user_id WHERE u.email = $1 AND r.repo_url = $2', [`${who}@example.com`, repoUrl]);
    if (!row) throw new Error(`no repository ${repoUrl} of ${who}`);
    return Number(row.id);
  }

  /**
   * After every upload: the next one starts when all jobs of this one are done, so both images do the
   * same work in the same order. `seq` values depend on it.
   */
  private async queueEmpty(): Promise<void> {
    await this.until('the upload queue', async () => {
      const left = await this.rows('SELECT session_id, log_type, status, attempts, error_message FROM upload_queue');
      const bad = left.find((row) => row.status === 'failed' || Number(row.attempts) > 1);
      if (bad) throw new Error(`upload failed: ${JSON.stringify(bad)}`);
      return left.length === 0;
    });
    await this.until('the background queues', async () => (await this.pendingWork()) === 0);
  }

  /** Rows that a background job still has to process. */
  private async pendingWork(): Promise<number> {
    const [work] = await this.rows(`SELECT (SELECT count(*) FROM upload_queue) + (SELECT count(*) FROM session_reextract_queue) + (SELECT count(*) FROM otel_reclass_queue)
      + (SELECT count(*) FROM team_repo_recompute_queue) + (SELECT count(*) FROM team_session_rules_queue) + (SELECT count(*) FROM logs_otel WHERE otel_projection_version IS NULL)
      + (SELECT count(*) FROM secret_scan_state WHERE pending) + (SELECT count(*) FROM log_blocks WHERE gz IS NULL) AS n`);
    return Number(work.n);
  }

  async run(steps: Step[]): Promise<void> {
    for (const step of steps) {
      switch (step.kind) {
        case 'upload':
        case 'append':
          await this.post(step.who, `/api/v2/logs${step.kind === 'append' ? '/append' : ''}?${new URLSearchParams(step.params)}`, 'application/x-ndjson', step.body);
          await this.queueEmpty();
          break;
        case 'realtime':
          await this.post(step.who, '/api/v2/otel-realtime', 'application/json', JSON.stringify(step.body));
          await this.queueEmpty();
          break;
        case 'settle':
          await this.settle();
          break;
        case 'link':
          await this.api('owner', 'POST', `/api/v1/teams/${this.teamId}/repositories`, { repoUrl: step.repoUrl });
          break;
        case 'configure': {
          const own = { fileCategories: [{ name: 'kb', patterns: ['docs/kb/.*'] }, { name: 'source', patterns: ['src/.*'] }], highCacheCreationThreshold: 5000 };
          for (const url of [REPO.gold, REPO.kb]) await this.api('owner', 'PUT', `/api/v1/repositories/${await this.repoId('owner', url)}/settings/user`, { config: own });
          await this.api('owner', 'PUT', `/api/v1/repositories/${await this.repoId('owner', REPO.tools)}/tool-monitoring/config`, { paused: false, tools: ['rg', 'jq'].map((name) => ({ name, enabled: true, capture: 'full' })) });
        }
      }
    }
  }

  /** The team gets a list and a threshold of its own, which rewrites its figures. */
  async configureTeam(): Promise<void> {
    const team = { fileCategories: [{ name: 'team-docs', patterns: ['docs/.*'] }], highCacheCreationThreshold: 1000 };
    for (const url of [REPO.gold, REPO.kb]) await this.api('owner', 'PUT', `/api/v1/repositories/${await this.repoId('owner', url)}/settings/team?teamId=${this.teamId}`, { config: team });
    await this.settle();
  }

  /** Every tree is extracted again, its tool usage rebuilt, and quiet OTEL roots are old enough to be finalised. */
  async redo(steps: Step[]): Promise<void> {
    await this.run(steps);
    await this.db.query("UPDATE otel_session_state SET rt_last_at = rt_last_at - interval '1 hour', chunk_last_at = chunk_last_at - interval '1 hour'");
    await this.db.query('UPDATE sessions SET tool_usage_version = NULL');
    await this.db.query('INSERT INTO session_reextract_queue (session_pk) SELECT id FROM sessions WHERE parent_session_id IS NULL ON CONFLICT DO NOTHING');
    await this.settle();
  }

  /** No queue has work left and nothing changed for 16 s (the idle OTEL roots are looked for every 6 s). */
  private async settle(): Promise<void> {
    let last = '';
    let same = 0;
    await this.until('the background jobs', async () => {
      if ((await this.pendingWork()) > 0) {
        same = 0;
        return false;
      }
      const now = sha(JSON.stringify(await this.dump()));
      same = now === last ? same + 1 : 0;
      last = now;
      if (same < 4) await sleep(4000);
      return same >= 4;
    }, 600_000);
  }

  /** Every table as sorted rows that do not depend on ids, processing times and `seq` values. */
  async dump(): Promise<Record<string, string[]>> {
    const tables = (await this.rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).map((row) => String(row.tablename)).filter((t) => !SKIPPED_TABLES.has(t));
    const keys = await this.rows(`SELECT c.conrelid::regclass::text AS tab, a.attname AS col, c.confrelid::regclass::text AS target
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] WHERE c.contype = 'f' AND cardinality(c.conkey) = 1`);
    const target = new Map(keys.map((k) => [`${k.tab}.${k.col}`, String(k.target)]));
    const names = async (sql: string) => new Map((await this.rows(sql)).map((row) => [String(row.id), String(row.name)]));
    const natural: Record<string, Map<string, string>> = {
      sessions: await names('SELECT id, session_id AS name FROM sessions'),
      users: await names('SELECT id, email AS name FROM users'),
      teams: await names('SELECT id, name FROM teams'),
      repositories: await names("SELECT r.id, u.email || ' ' || r.repo_url AS name FROM repositories r JOIN users u ON u.id = r.user_id"),
      team_repositories: await names("SELECT id, 'team ' || repo_url AS name FROM team_repositories"),
      logs: await names("SELECT l.id, s.session_id || ' ' || l.log_type AS name FROM logs l JOIN sessions s ON s.id = l.session_id"),
    };
    const data: Record<string, Json[]> = {};
    for (const table of tables) {
      // The body of a block and its compressed form, each as a hash.
      const big = table === 'log_blocks' ? " - 'body' - 'gz' || jsonb_build_object('body', md5(t.body::text), 'gz', md5(t.gz))" : '';
      data[table] = (await this.rows(`SELECT to_jsonb(t)${big} AS row FROM ${table} t`)).map((row) => row.row as Json);
    }

    // Rank of every seq value within its root, over all OTEL tables together.
    const seqs = new Map<string, Set<number>>();
    for (const row of Object.values(data).flat()) {
      for (const column of SEQ_COLUMNS) {
        if (typeof row[column] !== 'number') continue;
        const root = String(row.session_id);
        seqs.set(root, (seqs.get(root) ?? new Set()).add(row[column]));
      }
    }
    const ranks = new Map([...seqs].map(([root, values]) => [root, [...values].sort((a, b) => a - b)]));

    const out: Record<string, string[]> = {};
    for (const table of tables) {
      out[table] = data[table].map((row) => {
        const clean: Json = {};
        for (const [column, value] of Object.entries(row)) {
          const points = target.get(`${table}.${column}`) ?? (column === 'user_id' ? 'users' : undefined);
          if (column === 'id' && typeof value === 'number') continue;
          if (value !== null && points !== undefined && natural[points]) clean[column] = natural[points].get(String(value)) ?? `unknown ${points}`;
          else if (value !== null && MOVED_TIMES.has(column)) clean[column] = 'time of the run';
          else if (SEQ_COLUMNS.includes(column) && typeof value === 'number') clean[column] = `#${ranks.get(String(row.session_id))?.indexOf(value)}`;
          else if (KEYED_COLUMNS.has(column)) clean[column] = value === null ? null : 'set';
          else clean[column] = withoutRunTimes(value);
        }
        return JSON.stringify(clean);
      }).sort();
    }
    return out;
  }
}

// ---------- the comparison ----------

function compare(stage: string, before: Record<string, string[]>, after: Record<string, string[]>): number {
  let differences = 0;
  const lines: string[] = [];
  const empty: string[] = [];
  for (const table of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const [a, b] = [before[table] ?? [], after[table] ?? []];
    const count = (rows: string[]) => rows.reduce((m, row) => m.set(row, (m.get(row) ?? 0) + 1), new Map<string, number>());
    const [inA, inB] = [count(a), count(b)];
    const onlyA = [...inA].filter(([row, n]) => (inB.get(row) ?? 0) < n).map(([row]) => row);
    const onlyB = [...inB].filter(([row, n]) => (inA.get(row) ?? 0) < n).map(([row]) => row);
    differences += onlyA.length + onlyB.length;
    if (a.length + b.length === 0) empty.push(table);
    else lines.push(`  ${onlyA.length + onlyB.length === 0 ? 'equal    ' : 'DIFFERENT'} ${table}: ${a.length} / ${b.length} rows`);
    for (const row of onlyA.slice(0, 3)) lines.push(`      old: ${row.slice(0, 1500)}`);
    for (const row of onlyB.slice(0, 3)) lines.push(`      new: ${row.slice(0, 1500)}`);
  }
  console.log(`${stage}: ${differences} different rows\n${lines.join('\n')}\n  empty in both: ${empty.join(', ')}`);
  return differences;
}

async function main(): Promise<void> {
  const [oldImage, newImage] = process.argv.slice(2);
  if (!oldImage || !newImage) throw new Error('usage: compare-derived.mjs <old image> <new image>');
  const steps = buildSteps();
  const uploads = steps.filter((step) => step.kind === 'upload' || step.kind === 'append' || step.kind === 'realtime');
  log(`${uploads.length} uploads, run ${RUN}`);
  // The request ids of the root that stayed provisional, without any new OTEL data.
  const late = transcriptBodies({ sessionId: `${RUN}-otel-4`, prompt: 'otel 4', repoUrls: [REPO.otel], branch: 'main', at: new Date(defaultGoldenBase().getTime() + 11 * 24 * HOUR + 9 * HOUR), requestIds: [`${RUN}o4-req-1`, `${RUN}o4-req-2`] });
  const dumps: Record<string, string[]>[][] = [];
  const stands = [new Stand(oldImage, 'old'), new Stand(newImage, 'new')];
  try {
    for (const stand of stands) {
      await stand.up();
      await stand.run(steps);
      const uploaded = await stand.dump();
      log(`${stand.name}: uploads done`);
      await stand.configureTeam();
      const configured = await stand.dump();
      await stand.redo([{ kind: 'upload', who: 'owner', params: { sessionId: `${RUN}-otel-4`, type: 'claude' }, body: late.claude }]);
      dumps.push([uploaded, configured, await stand.dump()]);
      log(`${stand.name}: done`);
    }
  } finally {
    for (const stand of stands) await stand.down();
  }
  const outDir = path.join('tmp', 'compare-derived');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${RUN}.json`), JSON.stringify(dumps));
  const total = ['After the uploads', 'After the team configuration', 'After a re-extraction of every tree'].reduce((sum, stage, n) => sum + compare(stage, dumps[0][n], dumps[1][n]), 0);
  console.log(total === 0 ? 'No difference.' : `${total} differences.`);
  process.exitCode = total === 0 ? 0 : 1;
}

if (path.basename(process.argv[1] ?? '').startsWith('compare-derived')) await main();
