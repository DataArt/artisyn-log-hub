'use strict';
// Prints a masked overview of one transcript: user prompts (truncated) and every place a keyword
// (jira / pat / token / password / secret) appears, with ~100 chars of context. Any run of 16+
// token-ish characters is masked, so no value is printed in full.
// Usage: node inspect-session.cjs <file.jsonl> [keywordRegex]
const fs = require('fs');

const file = process.argv[2];
const kw = new RegExp(process.argv[3] || 'jira|\\bpat\\b|token|password|passwd|secret|api[_-]?key|credential', 'gi');
function maskRuns(s) {
  return s.replace(/[A-Za-z0-9+/_=.-]{16,}/g, (m) => (/^[a-z][a-z-]+$/i.test(m) || m.includes('/') && !/[0-9]/.test(m) ? m : `${m.slice(0, 4)}…[${m.length}]`));
}
function leaves(v, acc) {
  if (typeof v === 'string') acc.push(v);
  else if (Array.isArray(v)) v.forEach((x) => leaves(x, acc));
  else if (v && typeof v === 'object') Object.keys(v).forEach((k) => leaves(v[k], acc));
  return acc;
}
const toolNames = new Map();
let n = 0;
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  n++;
  let o;
  try { o = JSON.parse(line); } catch { continue; }
  const msg = o.message;
  if (o.type === 'assistant' && msg && Array.isArray(msg.content)) {
    for (const p of msg.content) if (p && p.type === 'tool_use') toolNames.set(p.id, p.name);
  }
  if (o.type === 'user' && msg && typeof msg.content === 'string' && !o.isMeta) {
    process.stdout.write(`#${n} PROMPT: ${maskRuns(msg.content.replace(/\s+/g, ' ').slice(0, 300))}\n`);
  }
  let where = o.type;
  if (o.type === 'user' && msg && Array.isArray(msg.content)) {
    const tr = msg.content.find((p) => p && p.type === 'tool_result');
    if (tr) where = `tool_result(${toolNames.get(tr.tool_use_id) || '?'})`;
  } else if (o.type === 'assistant' && msg && Array.isArray(msg.content)) {
    const tu = msg.content.find((p) => p && p.type === 'tool_use');
    if (tu) where = `tool_use(${tu.name})`;
  }
  const text = leaves(o.message || o, []).join(' · ').replace(/\s+/g, ' ');
  const seen = new Set();
  for (const m of text.matchAll(kw)) {
    const a = Math.max(0, m.index - 60);
    const ctx = maskRuns(text.slice(a, m.index + 100));
    if (seen.has(ctx)) continue;
    seen.add(ctx);
    if (seen.size > 3) break;
    process.stdout.write(`   #${n} ${where}: …${ctx}…\n`);
  }
}
