#!/usr/bin/env node
// PoC experiment: run a few `claude -p` sessions on the default effort (no --effort, no
// effortLevel, no /effort) and record which effort Claude Code sends for every call.
// Spends a few cents of real Claude credits.
//
// Set "levels" (--set levels): the same hard prompt in fresh sessions with an explicit
// --effort low / medium / high / xhigh, 3 runs each, to measure tokens and cost per level.
//
// Usage (from this folder):  node run-experiments.js [--set default|levels] [--model claude-opus-5-5]
// Creates a NEW empty work folder under the OS temp dir (never deletes anything) and writes
// out/experiments-<set>.json with the session ids; then run:  node report-experiments.js --set <set>

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const HARD = 'Think carefully. A 3x3 magic square uses the numbers 1..9 once each. Prove that the centre must be 5, '
  + 'then list all magic squares up to rotation and reflection and justify that the list is complete.';

const EXPERIMENTS = [
  { id: 'A1-trivial', session: 'A', prompt: 'Reply with the single word OK.' },
  { id: 'A2-hard', session: 'A', prompt: HARD },
  { id: 'A3-trivial', session: 'A', prompt: 'Reply with the single word OK again.' },
  { id: 'B1-hard-first', session: 'B', prompt: HARD },
  {
    id: 'C1-subagents-default', session: 'C',
    prompt: 'Use the Agent tool to launch two general-purpose subagents in parallel. Do not set their effort or model. '
      + 'Subagent 1: reply with the result of 17*23. Subagent 2: give a short proof that sqrt(2) is irrational. '
      + 'Then report both answers in two lines.',
  },
  {
    id: 'D1-subagent-explicit-low', session: 'D',
    prompt: 'Use the Agent tool to launch one general-purpose subagent with effort set to "low". '
      + 'Its task: reply with the result of 12*12. Then report its answer.',
  },
];

const LEVELS = [];
for (const level of ['low', 'medium', 'high', 'xhigh']) {
  for (let i = 1; i <= 3; i++) LEVELS.push({ id: `L-${level}-${i}`, session: `L-${level}-${i}`, prompt: HARD, effort: level });
}

function argValue(name, def) {
  const i = process.argv.indexOf(name);
  return i === -1 ? def : process.argv[i + 1];
}

try {
  const model = argValue('--model', 'claude-opus-5-5');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-poc-'));
  const sessions = {};
  const results = [];
  const set = argValue('--set', 'default');
  for (const e of set === 'levels' ? LEVELS : EXPERIMENTS) {
    const resume = Boolean(sessions[e.session]);
    if (!resume) sessions[e.session] = crypto.randomUUID();
    const args = ['-p', e.prompt, '--model', model, '--output-format', 'json', '--max-turns', '8'];
    args.push(...(resume ? ['--resume', sessions[e.session]] : ['--session-id', sessions[e.session]]));
    if (e.effort) args.push('--effort', e.effort);
    process.stderr.write(`running ${e.id} ...\n`);
    const r = spawnSync('claude', args, { cwd: work, encoding: 'utf8', timeout: 600000 });
    let out = null;
    try { out = JSON.parse(r.stdout); } catch { out = { raw: (r.stdout || '').slice(0, 500), err: (r.stderr || '').slice(0, 500) }; }
    results.push({ id: e.id, session: sessions[e.session], cost: out.total_cost_usd ?? null, result: String(out.result ?? out.raw ?? '').slice(0, 200) });
  }
  const outDir = path.join(__dirname, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `experiments-${set}.json`), JSON.stringify({ model, work, sessions, results }, null, 2), 'utf8');
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
  process.exit(0);
} catch (err) {
  process.stderr.write(`run-experiments error: ${err.stack || err.message}\n`);
  process.exit(1);
}
