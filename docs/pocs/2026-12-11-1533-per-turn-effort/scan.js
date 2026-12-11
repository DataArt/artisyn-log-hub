#!/usr/bin/env node
// PoC: how does the effort level of each LLM call vary when the user never changes it?
// Reads Claude Code transcripts (main + subagents/agent-*.jsonl), takes the per-call effort
// fields of every deduplicated assistant usage and prints counts, tokens and cost per level.
//
// Usage (from this folder):
//   node scan.js [--dir <transcripts root>] [--since YYYY-MM-DD] [--rates rates.json] [--json out/report.json]
// Defaults: --dir = <home>/.claude/projects, --rates = ./rates.json.
// Session ids are printed shortened; no paths are printed.

const fs = require('fs');
const path = require('path');
const os = require('os');

function parseArgs(argv) {
  const a = { dir: path.join(os.homedir(), '.claude', 'projects'), since: null, rates: path.join(__dirname, 'rates.json'), json: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--dir') { a.dir = v; i++; }
    else if (k === '--since') { a.since = new Date(v).getTime(); i++; }
    else if (k === '--rates') { a.rates = v; i++; }
    else if (k === '--json') { a.json = v; i++; }
    else throw new Error(`unknown arg ${k}`);
  }
  return a;
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

// Same formula as packages/pricing computeCostBreakdown (aggregate path, base rates).
function callCost(u, r) {
  if (!r) return 0;
  const fastExtra = u.fast ? 1 : 0; // FAST_MODE_MULTIPLIER - 1
  return (u.input * (1 + fastExtra) / 1e6) * r.priceIn
    + (u.output * (1 + fastExtra) / 1e6) * r.priceOut
    + (u.cacheRead / 1e6) * r.priceCacheR
    + (u.cw5 / 1e6) * r.priceCacheW5m
    + (u.cw1 / 1e6) * r.priceCacheW1h
    + u.web * r.priceWebSearch;
}

function usageOf(m) {
  const u = m.usage || {};
  const cc = u.cache_creation || {};
  const cw5 = cc.ephemeral_5m_input_tokens ?? (cc.ephemeral_1h_input_tokens == null ? (u.cache_creation_input_tokens || 0) : 0);
  return {
    input: u.input_tokens || 0,
    output: u.output_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
    cw5,
    cw1: cc.ephemeral_1h_input_tokens || 0,
    web: (u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
    fast: u.speed === 'fast',
  };
}

function isRealPrompt(line) {
  if (line.type !== 'user' || line.isMeta || !line.message) return false;
  const c = line.message.content;
  if (typeof c === 'string') return !c.startsWith('<local-command') && !c.startsWith('<command-');
  if (Array.isArray(c)) return c.some((b) => b.type === 'text') && !c.some((b) => b.type === 'tool_result');
  return false;
}

function readStream(file) {
  const isSub = file.split(path.sep).includes('subagents');
  let role = 'lead';
  let meta = null;
  if (isSub) {
    try { meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { meta = null; }
    role = `sub:${(meta && meta.agentType) || '?'}`;
  }
  const agentToolUses = new Map(); // tool_use id -> { effort, model } of Agent/Task calls made by this stream
  const calls = new Map();
  const userEffortCmds = [];
  let turn = 0;
  let sessionId = null;
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!raw) continue;
    let line;
    try { line = JSON.parse(raw); } catch { continue; }
    sessionId = sessionId || line.sessionId;
    if (isRealPrompt(line)) {
      turn++;
      const c = line.message.content;
      const text = typeof c === 'string' ? c : c.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
      if (/ultrathink|think hard/i.test(text)) userEffortCmds.push({ turn, kind: 'keyword' });
    }
    if (line.type === 'user' && typeof line.message?.content === 'string' && line.message.content.includes('<command-name>/effort</command-name>')) {
      userEffortCmds.push({ turn, kind: '/effort' });
    }
    if (line.type !== 'assistant' || !line.message || !line.message.usage) continue;
    for (const b of Array.isArray(line.message.content) ? line.message.content : []) {
      if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && b.input) {
        agentToolUses.set(b.id, { effort: b.input.effort ?? null, model: b.input.model ?? null });
      }
    }
    const key = line.message.id || line.uuid;
    calls.set(key, {
      turn,
      ts: line.timestamp,
      model: line.message.model,
      effort: line.effort ?? null,
      perTurnEffort: line.perTurnEffort ?? null,
      madeBy: line.madeBy ?? null,
      u: usageOf(line.message),
    });
  }
  return { file, role, meta, sessionId, agentToolUses, calls: [...calls.values()].filter((c) => c.model !== '<synthetic>'), userEffortCmds };
}

function add(map, key, c, cost) {
  const e = map.get(key) || { calls: 0, output: 0, input: 0, cacheRead: 0, cost: 0 };
  e.calls++;
  e.output += c.u.output;
  e.input += c.u.input + c.u.cw5 + c.u.cw1;
  e.cacheRead += c.u.cacheRead;
  e.cost += cost;
  map.set(key, e);
}

function table(title, map, totalCost) {
  process.stdout.write(`\n## ${title}\n`);
  const rows = [...map.entries()].sort((a, b) => b[1].cost - a[1].cost || b[1].calls - a[1].calls);
  process.stdout.write('key | calls | out tok | out/call | in+cw tok | cache read | cost $ | cost %\n');
  for (const [k, e] of rows) {
    process.stdout.write(`${k} | ${e.calls} | ${e.output} | ${Math.round(e.output / e.calls)} | ${e.input} | ${e.cacheRead} | ${e.cost.toFixed(2)} | ${totalCost ? (100 * e.cost / totalCost).toFixed(1) : '-'}\n`);
  }
}

try {
  const args = parseArgs(process.argv.slice(2));
  const rates = JSON.parse(fs.readFileSync(args.rates, 'utf8'));
  const files = walk(args.dir, []).filter((f) => !args.since || fs.statSync(f).mtimeMs >= args.since);
  const allStreams = files.map(readStream);
  const streams = allStreams.filter((s) => s.calls.length);

  // Who set a subagent's level: the parent model through the Agent tool's `effort` parameter,
  // or nobody (inherited default / frontmatter). Join subagent meta.toolUseId to the Agent call.
  const agentUses = new Map();
  for (const s of allStreams) for (const [id, v] of s.agentToolUses) agentUses.set(id, v);
  const agentParam = new Map(); // `effort param=<x>` -> count of Agent calls
  for (const v of agentUses.values()) agentParam.set(v.effort || '(not set)', (agentParam.get(v.effort || '(not set)') || 0) + 1);
  const subSource = new Map();
  for (const s of streams) {
    if (!s.meta) continue;
    const use = s.meta.toolUseId ? agentUses.get(s.meta.toolUseId) : undefined;
    const lvl = s.calls[0].perTurnEffort || s.calls[0].effort || '(none)';
    let src;
    if (!use) src = 'no Agent tool call found (workflow / other spawner)';
    else if (use.effort) src = use.effort === lvl ? 'parent model set Agent(effort) = level' : `parent set ${use.effort}, ran ${lvl}`;
    else src = 'Agent(effort) not set -> default';
    const k = `${src} @ ${lvl}`;
    subSource.set(k, (subSource.get(k) || 0) + 1);
  }

  const combos = new Map();
  const byLevel = new Map();
  const byRoleLevel = new Map();
  const unknownModels = new Set();
  let totalCost = 0;
  let calls = 0;
  let withField = 0;
  let effortNePerTurn = 0;
  let turnsMixed = 0;
  let turnsTotal = 0;
  const streamStats = { single: 0, mixed: 0 };
  const mixedExamples = [];
  const userCmds = { '/effort': 0, keyword: 0 };

  for (const s of streams) {
    for (const u of s.userEffortCmds) userCmds[u.kind]++;
    const levels = new Set();
    const perTurn = new Map();
    for (const c of s.calls) {
      calls++;
      const r = rates[c.model];
      if (!r) unknownModels.add(c.model);
      const cost = callCost(c.u, r);
      totalCost += cost;
      const lvl = c.perTurnEffort || c.effort || '(none)';
      if (c.effort != null || c.perTurnEffort != null) withField++;
      if (c.effort != null && c.perTurnEffort != null && c.effort !== c.perTurnEffort) effortNePerTurn++;
      add(combos, `effort=${c.effort} perTurn=${c.perTurnEffort} madeBy=${c.madeBy}`, c, cost);
      add(byLevel, `${c.model} @ ${lvl}`, c, cost);
      add(byRoleLevel, `${s.role} @ ${lvl}`, c, cost);
      levels.add(lvl);
      if (!perTurn.has(c.turn)) perTurn.set(c.turn, new Set());
      perTurn.get(c.turn).add(lvl);
    }
    for (const set of perTurn.values()) { turnsTotal++; if (set.size > 1) turnsMixed++; }
    if (levels.size > 1) {
      streamStats.mixed++;
      if (mixedExamples.length < 8) {
        const seq = s.calls.map((c) => (c.perTurnEffort || c.effort || '-')[0]).join('');
        mixedExamples.push(`${(s.sessionId || '?').slice(0, 8)} ${s.role} calls=${s.calls.length} turns=${perTurn.size} seq=${seq.slice(0, 80)}${seq.length > 80 ? '…' : ''}`);
      }
    } else streamStats.single++;
  }

  process.stdout.write(`files=${files.length} streams(with calls)=${streams.length} calls=${calls} with effort field=${withField} (${(100 * withField / Math.max(calls, 1)).toFixed(1)}%)\n`);
  process.stdout.write(`calls where effort != perTurnEffort: ${effortNePerTurn}\n`);
  process.stdout.write(`streams with one level=${streamStats.single}, with mixed levels=${streamStats.mixed}\n`);
  process.stdout.write(`turns (between real user prompts) with mixed levels: ${turnsMixed} of ${turnsTotal}\n`);
  process.stdout.write(`user effort actions seen: /effort=${userCmds['/effort']} ultrathink/think-hard keyword=${userCmds.keyword}\n`);
  process.stdout.write(`total cost $${totalCost.toFixed(2)}; models without rates: ${[...unknownModels].join(', ') || 'none'}\n`);
  table('field combinations (effort / perTurnEffort / madeBy)', combos, totalCost);
  table('model @ level', byLevel, totalCost);
  table('agent role @ level', byRoleLevel, totalCost);
  process.stdout.write('\n## Agent tool calls by `effort` parameter\n');
  for (const [k, n] of [...agentParam.entries()].sort((a, b) => b[1] - a[1])) process.stdout.write(`${k} | ${n}\n`);
  process.stdout.write('\n## subagent streams: who set the level\n');
  for (const [k, n] of [...subSource.entries()].sort((a, b) => b[1] - a[1])) process.stdout.write(`${k} | ${n}\n`);
  process.stdout.write('\n## mixed-level streams (h=high, m=medium, l=low, x=xhigh/max shown by first letter)\n');
  for (const l of mixedExamples) process.stdout.write(`${l}\n`);

  if (args.json) {
    fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true });
    fs.writeFileSync(args.json, JSON.stringify({
      calls, withField, effortNePerTurn, streamStats, turnsMixed, turnsTotal, userCmds, totalCost,
      agentParam: Object.fromEntries(agentParam), subSource: Object.fromEntries(subSource),
      combos: Object.fromEntries(combos), byLevel: Object.fromEntries(byLevel), byRoleLevel: Object.fromEntries(byRoleLevel),
    }, null, 2), 'utf8');
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`scan error: ${err.stack || err.message}\n`);
  process.exit(1);
}
