// Prints what a captured run shows Log Hub: the skill_listing attachment shape, Skill / MCP
// tool_use blocks, invoked_skills attachments, and the OTEL log events with their attributes.
// Usage: node inspect.mjs <run label>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const label = process.argv[2];
if (!label) {
  console.error('usage: node inspect.mjs <run label>');
  process.exit(2);
}
const dir = path.join(here, 'run', label);

function lines(file) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return undefined;
      }
    })
    .filter(Boolean);
}

const short = (v, n = 600) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n)}…(${s.length} chars)` : s;
};

console.log('=== transcript: skill_listing attachment ===');
for (const e of lines('transcript.jsonl')) {
  const a = e.attachment;
  if (e.type === 'attachment' && a?.type === 'skill_listing') {
    console.log('keys:', Object.keys(a));
    const content = a.content ?? a.text ?? '';
    console.log('first 700 chars:', short(content, 700));
    const s = typeof content === 'string' ? content : JSON.stringify(content);
    console.log('mentions fixture:', s.includes('fixture'));
  }
  if (e.type === 'attachment' && (a?.type === 'invoked_skills' || a?.type === 'deferred_tools_delta')) {
    console.log(`--- ${a.type}:`, short(a, 900));
  }
}

console.log('\n=== transcript: tool_use blocks (Skill, mcp__*) and their results ===');
for (const e of lines('transcript.jsonl')) {
  const content = e.message?.content;
  if (!Array.isArray(content)) continue;
  for (const b of content) {
    if (b.type === 'tool_use' && (b.name === 'Skill' || b.name.startsWith('mcp__'))) {
      console.log('tool_use:', b.name, short(b.input, 300));
    }
    if (b.type === 'tool_result') {
      const r = Array.isArray(b.content) ? b.content.map((c) => c.text ?? c.type).join(' | ') : b.content;
      console.log('tool_result:', short(r, 300));
    }
  }
}

console.log('\n=== OTEL log events ===');
for (const row of lines('otel.jsonl')) {
  let body;
  try {
    body = JSON.parse(row.body);
  } catch {
    continue;
  }
  for (const rl of body.resourceLogs ?? []) {
    for (const sl of rl.scopeLogs ?? []) {
      for (const lr of sl.logRecords ?? []) {
        const attrs = Object.fromEntries((lr.attributes ?? []).map((a) => [a.key, Object.values(a.value ?? {})[0]]));
        const name = attrs['event.name'] ?? lr.body?.stringValue;
        const keep = Object.fromEntries(
          Object.entries(attrs).filter(([k]) => /tool|skill|mcp|plugin|source|event\.name|success|decision/.test(k)),
        );
        console.log(name, short(keep, 700));
      }
    }
  }
}
