#!/usr/bin/env node
'use strict';
/**
 * Realistic-user load generator for a deployed Log Hub (capacity planning).
 *
 * Simulates N developers whose hooks upload the same requests a real hook 3.x sends, and V
 * viewers who browse sessions in the UI. Not a stress tool: every simulated developer prompts
 * about once per `--prompt-interval` seconds (exponential gaps), so the request rate is what N
 * real people would produce.
 *
 * Per developer and prompt (see docs/knowledgebase/hook-system-overview.md):
 *   - UserPromptSubmit: full upload of the artisyn file + append of the new transcript lines
 *     (`POST /api/v2/logs`, `POST /api/v2/logs/append`), `GET /api/v2/tool-monitoring/config`;
 *   - while the turn runs: `POST /api/v2/otel-realtime` every 5 s;
 *   - Stop: append of the turn's transcript lines, artisyn upload, the post-turn config GET;
 *     every 5th turn also a sub-agent transcript (`type=claude-subagent`).
 * Per viewer (a loop): repo list, a load-test repo, its sessions, one session's part manifest
 * and parts, analytics timeline, then the 15 s session poll for a while.
 *
 * Data is synthetic and goes to repos `https://git.loadtest.invalid/<run>/dev-<n>.git` owned by
 * the load-test user, so `--cleanup` can remove exactly that.
 *
 * Usage (from the repo root):
 *   node scripts/load-test/load-test.js --stages 5,10,20,50 --stage-minutes 15 --viewers 1
 *   node scripts/load-test/load-test.js --cleanup
 * Credentials: tmp/loadtest.env (LT_BASE, LT_EMAIL, LT_PASSWORD). Results: tmp/load-test/<run>/.
 *
 * Async on purpose: a load generator needs many requests in flight, which the sync style of the
 * hook scripts cannot do. No dependencies (Node >= 20 global fetch).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const LOADTEST_HOST = 'git.loadtest.invalid';

function parseArgs(argv) {
  const args = {
    stages: [5, 10, 20, 50],
    stageMinutes: 15,
    viewers: 1,
    promptInterval: 300,
    turnSeconds: 90,
    cleanup: false,
    run: `lt${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}`,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--stages') args.stages = next().split(',').map(Number);
    else if (a === '--stage-minutes') args.stageMinutes = Number(next());
    else if (a === '--viewers') args.viewers = Number(next());
    else if (a === '--prompt-interval') args.promptInterval = Number(next());
    else if (a === '--turn-seconds') args.turnSeconds = Number(next());
    else if (a === '--run') args.run = next();
    else if (a === '--cleanup') args.cleanup = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function loadEnv(envPath) {
  const vars = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq !== -1) vars[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return vars;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expGap = (meanSec) => -Math.log(1 - Math.random()) * meanSec * 1000;
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

// ---------- metrics ----------

const metrics = new Map();
function record(name, ms, ok, status) {
  let m = metrics.get(name);
  if (!m) {
    m = { lat: [], errors: 0, statuses: {} };
    metrics.set(name, m);
  }
  m.lat.push(ms);
  if (!ok) m.errors += 1;
  m.statuses[status] = (m.statuses[status] || 0) + 1;
}
function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}
function snapshotMetrics() {
  const out = {};
  for (const [name, m] of metrics) {
    const s = [...m.lat].sort((x, y) => x - y);
    out[name] = {
      count: s.length,
      errors: m.errors,
      p50: Math.round(pct(s, 50)),
      p95: Math.round(pct(s, 95)),
      max: Math.round(s[s.length - 1] || 0),
      statuses: m.statuses,
    };
  }
  return out;
}

// ---------- HTTP ----------

let BASE = '';
let API_KEY = '';
let COOKIE = '';

async function call(name, method, urlPath, { body, headers = {}, gzip = false, auth = 'key' } = {}) {
  const h = { ...headers };
  if (auth === 'key') h['X-API-Key'] = API_KEY;
  if (auth === 'cookie' && COOKIE) h.Cookie = COOKIE;
  let payload = body;
  if (gzip && payload !== undefined) {
    payload = zlib.gzipSync(Buffer.from(payload));
    h['Content-Encoding'] = 'gzip';
  }
  const t0 = performance.now();
  let status = 0;
  let res;
  try {
    res = await fetch(BASE + urlPath, { method, headers: h, body: payload });
    status = res.status;
    const text = await res.text();
    // A synthetic hook sends no hook_status line, so its repo has no hook state: 404 is the answer.
    const expected = status === 304 || (name === 'ui:hook-state' && status === 404);
    record(name, performance.now() - t0, res.ok || expected, status);
    return { status, text, headers: res.headers };
  } catch (err) {
    record(name, performance.now() - t0, false, `ERR ${err.cause?.code || err.message}`);
    return { status: 0, text: '', headers: new Headers() };
  }
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status} ${await res.text()}`);
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')];
  COOKIE = set.filter(Boolean).map((c) => c.split(';')[0]).join('; ');
}

async function jsonCall(method, urlPath, body) {
  const res = await fetch(BASE + urlPath, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: COOKIE },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${urlPath}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

// ---------- synthetic session data ----------

const WORDS = ('the server reads parser module request session upload agent tool result file line ' +
  'branch commit change test build lint review query index cache token model prompt context ' +
  'handler route config error retry queue worker stream chunk append transcript summary').split(' ');
function text(words) {
  const out = [];
  for (let i = 0; i < words; i += 1) out.push(WORDS[rand(0, WORDS.length - 1)]);
  return out.join(' ');
}

class Developer {
  constructor(run, n) {
    this.n = n;
    this.repo = `https://${LOADTEST_HOST}/${run}/dev-${n}.git`;
    this.sessionId = crypto.randomUUID();
    this.artisyn = [];
    this.claudeLines = 0;
    this.turn = 0;
    this.batchSeq = 0;
    this.receiverId = crypto.randomUUID();
    this.stopped = false;
    this.git = { repo: this.repo, root: `/work/dev-${n}`, worktreeRoot: `/work/dev-${n}`, branch: 'main', user: `Load Dev ${n}` };
  }

  base(type, ts, extra) {
    return { type, uuid: crypto.randomUUID(), timestamp: ts, sessionId: this.sessionId, isSidechain: false,
      userType: 'external', entrypoint: 'cli', cwd: this.git.root, gitBranch: 'main', version: '2.1.330', ...extra };
  }

  /** The user prompt line of a new turn. */
  promptLines(ts, prompt) {
    return [this.base('user', ts, { message: { role: 'user', content: prompt } })];
  }

  /** A turn's assistant / tool lines, roughly 20-40 KB. */
  turnLines(ts) {
    const lines = [];
    const steps = rand(4, 10);
    for (let s = 0; s < steps; s += 1) {
      const id = `toolu_${crypto.randomBytes(8).toString('hex')}`;
      const tool = ['Read', 'Edit', 'Bash', 'Grep'][rand(0, 3)];
      lines.push(this.base('assistant', ts, { requestId: `req_${crypto.randomBytes(6).toString('hex')}`,
        message: { id: `msg_${crypto.randomBytes(6).toString('hex')}`, type: 'message', role: 'assistant',
          model: 'claude-sonnet-4-6', content: [{ type: 'text', text: text(40) },
            { type: 'tool_use', id, name: tool, input: { file_path: `/work/dev-${this.n}/src/f${rand(1, 40)}.ts` } }],
          usage: { input_tokens: rand(50, 400), output_tokens: rand(100, 900), cache_read_input_tokens: rand(20000, 90000),
            cache_creation_input_tokens: rand(500, 4000) } } }));
      lines.push(this.base('user', ts, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
        content: text(rand(200, 600)) }] } }));
    }
    lines.push(this.base('assistant', ts, { requestId: `req_${crypto.randomBytes(6).toString('hex')}`,
      message: { id: `msg_${crypto.randomBytes(6).toString('hex')}`, type: 'message', role: 'assistant',
        model: 'claude-sonnet-4-6', content: [{ type: 'text', text: text(80) }],
        usage: { input_tokens: 120, output_tokens: 400, cache_read_input_tokens: 60000, cache_creation_input_tokens: 900 } } }));
    return lines;
  }

  otelBody(count) {
    this.batchSeq += 1;
    const now = Date.now();
    const lines = [];
    for (let i = 0; i < count; i += 1) {
      const t = now - (count - i) * 400;
      lines.push({ signal: 'logs', receivedAt: new Date(t).toISOString(), hookVersion: '3.5.0',
        resource: { 'service.name': 'claude-code', 'service.version': '2.1.330' },
        scope: { name: 'com.anthropic.claude_code.events' },
        record: { timeUnixNano: String(BigInt(t) * 1000000n), body: { stringValue: 'claude_code.api_request' },
          attributes: [
            { key: 'session.id', value: { stringValue: this.sessionId } },
            { key: 'request_id', value: { stringValue: `req_${this.sessionId}_${this.batchSeq}_${i}` } },
            { key: 'model', value: { stringValue: 'claude-sonnet-4-6' } },
            { key: 'query_source', value: { stringValue: 'repl_main_thread' } },
            { key: 'input_tokens', value: { intValue: String(rand(50, 400)) } },
            { key: 'output_tokens', value: { intValue: String(rand(100, 900)) } },
            { key: 'cache_read_tokens', value: { intValue: String(rand(20000, 90000)) } },
            { key: 'cache_creation_tokens', value: { intValue: String(rand(500, 4000)) } },
            { key: 'cost_usd', value: { doubleValue: Math.random() * 0.05 } },
          ] } });
    }
    return JSON.stringify({ sessionId: this.sessionId, hookVersion: '3.5.0', receiverId: this.receiverId,
      batchSeq: this.batchSeq, droppedLines: 0, lines });
  }
}

const ndjson = (lines) => `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;
const q = (o) => new URLSearchParams(o).toString();

async function uploadArtisyn(d) {
  const body = ndjson(d.artisyn);
  await call('ingest:artisyn', 'POST', `/api/v2/logs?${q({ type: 'artisyn', sessionId: d.sessionId, uploadFeedback: '1' })}`,
    { body, headers: { 'Content-Type': 'application/x-ndjson' }, gzip: true });
}

async function sendClaude(d, lines) {
  const body = ndjson(lines);
  if (d.claudeLines === 0) {
    await call('ingest:claude-full', 'POST', `/api/v2/logs?${q({ type: 'claude', sessionId: d.sessionId, uploadFeedback: '1' })}`,
      { body, headers: { 'Content-Type': 'application/x-ndjson' }, gzip: true });
  } else {
    const sha = crypto.createHash('sha256').update(body).digest('hex');
    await call('ingest:claude-append', 'POST', `/api/v2/logs/append?${q({ type: 'claude', sessionId: d.sessionId,
      startLine: String(d.claudeLines), contentSha256: sha, uploadFeedback: '1' })}`,
    { body, headers: { 'Content-Type': 'application/x-ndjson' }, gzip: Buffer.byteLength(body) >= 16384 });
  }
  d.claudeLines += lines.length;
}

async function developerLoop(d, args, until) {
  await sleep(Math.random() * args.promptInterval * 1000);
  while (!d.stopped && Date.now() < until()) {
    d.turn += 1;
    const ts = new Date().toISOString();
    const prompt = `Turn ${d.turn}: ${text(12)}`;
    if (d.artisyn.length === 0) {
      d.artisyn.push({ type: 'artisyn', hook_event_name: 'SessionStart', timestamp: ts, session_id: d.sessionId, git: d.git });
    }
    d.artisyn.push({ event: 'prompt_start', timestamp: ts, session_id: d.sessionId, prompt, git: d.git });
    // UserPromptSubmit
    await call('hook:tool-config', 'GET', `/api/v2/tool-monitoring/config?${q({ repoUrl: d.repo })}`);
    await uploadArtisyn(d);
    await sendClaude(d, d.promptLines(ts, prompt));
    // the turn: realtime OTEL every 5 s
    const turnEnd = Date.now() + rand(Math.round(args.turnSeconds / 2), args.turnSeconds * 2) * 1000;
    while (Date.now() < turnEnd && !d.stopped) {
      await sleep(5000);
      await call('hook:otel-realtime', 'POST', '/api/v2/otel-realtime',
        { body: d.otelBody(rand(2, 8)), headers: { 'Content-Type': 'application/json' } });
    }
    // Stop
    await sendClaude(d, d.turnLines(new Date().toISOString()));
    await uploadArtisyn(d);
    await call('hook:post-turn-config', 'GET', `/api/v2/post-turn-analysis/config?${q({ repoUrl: d.repo,
      sessionId: d.sessionId, promptWatermark: String(d.turn) })}`);
    if (d.turn % 5 === 0) {
      const agentId = `agent-${crypto.randomBytes(8).toString('hex')}`;
      const sub = d.turnLines(new Date().toISOString()).map((l) => ({ ...l, sessionId: agentId, isSidechain: true }));
      await call('ingest:subagent', 'POST', `/api/v2/logs?${q({ type: 'claude-subagent', sessionId: agentId,
        parentSessionId: d.sessionId, agentDescription: 'Explore code', uploadFeedback: '1' })}`,
      { body: ndjson(sub), headers: { 'Content-Type': 'application/x-ndjson' }, gzip: true });
    }
    const rest = expGap(args.promptInterval) - (Date.now() - Date.parse(ts));
    if (rest > 0) await sleep(Math.min(rest, Math.max(0, until() - Date.now())));
  }
}

async function viewerLoop(args, until) {
  while (Date.now() < until()) {
    const reposRes = await call('ui:repositories', 'GET', '/api/v1/repositories', { auth: 'cookie' });
    await call('ui:auth-me', 'GET', '/api/v1/auth/me', { auth: 'cookie' });
    let repos = [];
    try { repos = JSON.parse(reposRes.text); } catch { repos = []; }
    const lt = (Array.isArray(repos) ? repos : []).filter((r) => JSON.stringify(r).includes(`${LOADTEST_HOST}/${args.run}`));
    if (lt.length === 0) { await sleep(15000); continue; }
    const repo = lt[rand(0, lt.length - 1)];
    const r = `/api/v1/repositories/${repo.id}`;
    await call('ui:repo', 'GET', r, { auth: 'cookie' });
    await call('ui:branches', 'GET', `${r}/sessions/branches`, { auth: 'cookie' });
    const sessRes = await call('ui:sessions', 'GET', `${r}/sessions?branch=main`, { auth: 'cookie' });
    await call('ui:summary', 'GET', `${r}/summary`, { auth: 'cookie' });
    await call('ui:hook-state', 'GET', `${r}/hook-state`, { auth: 'cookie' });
    let sessions = [];
    try { sessions = JSON.parse(sessRes.text); } catch { sessions = []; }
    const s = Array.isArray(sessions) && sessions.length ? sessions[0] : null;
    const sid = s && (s.sessionId || s.session_id);
    if (sid) {
      const base = `${r}/sessions/${encodeURIComponent(sid)}`;
      const manRes = await call('ui:parts-manifest', 'GET', `${base}/logs/parts`, { auth: 'cookie' });
      let parts = [];
      try { parts = JSON.parse(manRes.text).parts || []; } catch { parts = []; }
      await Promise.all(parts.slice(0, 3).map((p) => call(`ui:part-${p.logType}`, 'GET',
        `${base}/logs/parts/${encodeURIComponent(p.sessionId)}/${p.logType}?rev=${encodeURIComponent(p.rev)}`, { auth: 'cookie' })));
      await call('ui:session-otel', 'GET', `${base}/otel`, { auth: 'cookie' });
    }
    const to = new Date();
    const from = new Date(to.getTime() - 7 * 86400000);
    await call('ui:analytics-timeline', 'GET', `${r}/analytics/timeline?${q({ startDate: from.toISOString().slice(0, 10), endDate: to.toISOString().slice(0, 10) })}`, { auth: 'cookie' });
    // stay on the repo page for ~2 min: the 15 s session poll and the 10 s live status
    const stay = Date.now() + 120000;
    while (Date.now() < stay && Date.now() < until()) {
      await sleep(15000);
      await call('ui:poll-session-ids', 'GET', `${r}/sessions/ids?branch=main`, { auth: 'cookie' });
      await call('ui:otel-live-status', 'GET', '/api/v1/otel/live/status', { auth: 'cookie' });
    }
  }
}

async function cleanup(env) {
  await login(env.LT_EMAIL, env.LT_PASSWORD);
  const repos = await jsonCall('GET', '/api/v1/admin/repos');
  const list = Array.isArray(repos) ? repos : repos.repos || repos.items || [];
  const lt = list.filter((r) => JSON.stringify(r).includes(LOADTEST_HOST));
  for (const r of lt) {
    await jsonCall('DELETE', `/api/v1/admin/repos/${r.id}`);
    process.stderr.write(`deleted repo ${r.id} ${r.repo_url || r.repoUrl || ''}\n`);
  }
  const keys = await jsonCall('GET', '/api/v1/api-keys');
  for (const k of keys.filter((x) => String(x.name).startsWith('loadtest-'))) {
    await jsonCall('DELETE', `/api/v1/api-keys/${k.id}`);
    process.stderr.write(`deleted api key ${k.id} ${k.name}\n`);
  }
  try { await jsonCall('DELETE', '/api/v1/admin/upload-queue/failed'); } catch { /* none */ }
  process.stderr.write(`cleanup done: ${lt.length} repo(s)\n`);
}

async function main() {
  const args = parseArgs(process.argv);
  const env = loadEnv(path.join(ROOT, 'tmp', 'loadtest.env'));
  BASE = env.LT_BASE.replace(/\/$/, '');
  if (args.cleanup) { await cleanup(env); return; }

  const outDir = path.join(ROOT, 'tmp', 'load-test', args.run);
  fs.mkdirSync(outDir, { recursive: true });
  await login(env.LT_EMAIL, env.LT_PASSWORD);
  const key = await jsonCall('POST', '/api/v1/api-keys', { name: `loadtest-${args.run}` });
  API_KEY = key.key || key.apiKey || key.plainKey;
  if (!API_KEY) throw new Error(`no key in ${JSON.stringify(Object.keys(key))}`);
  process.stderr.write(`run ${args.run}: stages ${args.stages.join(',')} x ${args.stageMinutes} min, viewers ${args.viewers}\n`);

  const devs = [];
  const loops = [];
  const runEnd = Date.now() + args.stages.length * args.stageMinutes * 60000;
  const until = () => runEnd;
  for (let v = 0; v < args.viewers; v += 1) loops.push(viewerLoop(args, until));

  const timeline = [];
  for (const [i, target] of args.stages.entries()) {
    const stageStart = Date.now();
    while (devs.length < target) {
      const d = new Developer(args.run, devs.length + 1);
      devs.push(d);
      loops.push(developerLoop(d, args, until));
    }
    metrics.clear();
    process.stderr.write(`[${new Date().toISOString()}] stage ${i + 1}: ${target} developers\n`);
    const stageEnd = stageStart + args.stageMinutes * 60000;
    while (Date.now() < stageEnd) {
      await sleep(Math.min(60000, stageEnd - Date.now()));
      const snap = snapshotMetrics();
      const line = Object.entries(snap).map(([n, m]) => `${n} ${m.count}/${m.errors}e p95=${m.p95}`).join(' | ');
      process.stderr.write(`  ${new Date().toISOString().slice(11, 19)} ${line}\n`);
      // Written every minute, so a run stopped mid-stage keeps its data.
      const current = { stage: i + 1, developers: target, viewers: args.viewers, start: new Date(stageStart).toISOString(),
        end: new Date().toISOString(), complete: false, metrics: snap };
      fs.writeFileSync(path.join(outDir, 'client.json'), JSON.stringify([...timeline, current], null, 2), 'utf8');
    }
    const result = { stage: i + 1, developers: target, viewers: args.viewers, start: new Date(stageStart).toISOString(),
      end: new Date().toISOString(), complete: true, metrics: snapshotMetrics() };
    timeline.push(result);
    fs.writeFileSync(path.join(outDir, 'client.json'), JSON.stringify(timeline, null, 2), 'utf8');
  }
  for (const d of devs) d.stopped = true;
  await Promise.race([Promise.all(loops), sleep(30000)]);
  process.stderr.write(`done; results in ${outDir}\n`);
}

main().then(() => process.exit(0), (err) => {
  process.stderr.write(`load-test error: ${err.stack || err.message}\n`);
  process.exit(1);
});
