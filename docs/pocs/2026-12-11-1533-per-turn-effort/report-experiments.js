#!/usr/bin/env node
// Prints, for every call of the sessions run by run-experiments.js, the effort Claude Code
// recorded in the transcript (assistant line: effort / perTurnEffort / madeBy) and the effort
// it actually sent to the API (api-request line: params.output_config.effort).
//
// Usage (from this folder):  node report-experiments.js [--set default|levels]
// For --set levels it also prints, per effort level, the mean output tokens and the mean cost
// (Claude Code's own total_cost_usd) of the same prompt.

const fs = require('fs');
const path = require('path');
const os = require('os');

function readLines(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((s) => {
    try { return JSON.parse(s); } catch { return null; }
  }).filter(Boolean);
}

function findSessionFile(root, sid) {
  for (const d of fs.readdirSync(root)) {
    const f = path.join(root, d, `${sid}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

function describe(file, label) {
  const lines = readLines(file);
  const rows = [];
  let turn = 0;
  let sent = null;
  const seen = new Set();
  for (const l of lines) {
    if (l.type === 'user' && !l.isMeta && l.message) {
      const c = l.message.content;
      const real = typeof c === 'string' ? !c.startsWith('<') : Array.isArray(c) && !c.some((b) => b.type === 'tool_result');
      if (real) turn++;
    }
    if (l.type === 'api-request') sent = l.params && l.params.output_config ? l.params.output_config.effort : '(none)';
    if (l.type === 'assistant' && l.message && l.message.usage && !seen.has(l.message.id)) {
      seen.add(l.message.id);
      const agentCalls = (l.message.content || []).filter((b) => b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task'))
        .map((b) => `Agent(effort=${b.input.effort ?? '-'}, model=${b.input.model ?? '-'})`).join(' ');
      rows.push(`${label} turn=${turn} model=${l.message.model} effort=${l.effort} perTurn=${l.perTurnEffort} madeBy=${l.madeBy} sent=${sent} out=${l.message.usage.output_tokens} ${agentCalls}`);
    }
  }
  return rows;
}

try {
  const si = process.argv.indexOf('--set');
  const set = si === -1 ? 'default' : process.argv[si + 1];
  const exp = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', `experiments-${set}.json`), 'utf8'));
  if (set === 'levels') {
    const per = new Map();
    for (const r of exp.results) {
      const lvl = r.id.split('-')[1];
      const f = findSessionFile(path.join(os.homedir(), '.claude', 'projects'), r.session);
      let out = 0;
      let sent = new Set();
      if (f) {
        const seen = new Set();
        for (const l of readLines(f)) {
          if (l.type === 'assistant' && l.message && l.message.usage && !seen.has(l.message.id)) {
            seen.add(l.message.id);
            out += l.message.usage.output_tokens || 0;
            sent.add(l.effort);
          }
        }
      }
      const e = per.get(lvl) || { runs: 0, out: 0, cost: 0, sent: new Set() };
      e.runs++; e.out += out; e.cost += r.cost || 0; sent.forEach((s) => e.sent.add(s));
      per.set(lvl, e);
    }
    process.stdout.write('level | runs | recorded effort | mean output tokens | mean cost $\n');
    for (const [lvl, e] of per) {
      process.stdout.write(`${lvl} | ${e.runs} | ${[...e.sent].join(',')} | ${Math.round(e.out / e.runs)} | ${(e.cost / e.runs).toFixed(4)}\n`);
    }
    process.exit(0);
  }
  const root = path.join(os.homedir(), '.claude', 'projects');
  const out = [];
  for (const [name, sid] of Object.entries(exp.sessions)) {
    const f = findSessionFile(root, sid);
    if (!f) { out.push(`${name}: transcript not found`); continue; }
    out.push(`== session ${name} (${exp.results.filter((r) => r.session === sid).map((r) => r.id).join(', ')})`);
    out.push(...describe(f, 'lead'));
    const subDir = path.join(path.dirname(f), sid, 'subagents');
    if (fs.existsSync(subDir)) {
      for (const s of fs.readdirSync(subDir).filter((n) => n.endsWith('.jsonl'))) {
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(path.join(subDir, s.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch { meta = {}; }
        const m = `sub:${meta.agentType} launchedWithDefaults=${meta.launchedWithDefaults} modelNotNamed=${meta.modelNotNamed} pickedEffortModel=${meta.pickedEffortModel}`;
        out.push(`  ${m}`);
        out.push(...describe(path.join(subDir, s), '  sub'));
      }
    }
  }
  out.push('', 'costs: ' + exp.results.map((r) => `${r.id}=$${r.cost}`).join(' '));
  process.stdout.write(out.join('\n') + '\n');
  process.exit(0);
} catch (err) {
  process.stderr.write(`report error: ${err.stack || err.message}\n`);
  process.exit(1);
}
