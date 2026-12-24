#!/usr/bin/env node
'use strict';

/**
 * Writes a synthetic `claude` transcript of text (no base64) of a given size.
 *   node gen.js <out.jsonl> <MB> [largest line MB = 5]
 * Deterministic. Shapes copied from what the extractors read: prompts, Read / Edit / Bash / Grep
 * calls with results (each file text twice: `tool_result` and `toolUseResult`, as Claude Code
 * writes it), knowledge-base reads with links, compaction boundaries, sidechain lines; about one
 * result in ten is Cyrillic, which V8 keeps as two-byte strings.
 */

const fs = require('fs');

const [out, mbArg, bigArg] = process.argv.slice(2);
if (!out || !mbArg) {
  process.stderr.write('usage: gen.js <out.jsonl> <MB> [largest line MB]\n');
  process.exit(1);
}
const target = Number(mbArg) * 1024 * 1024;
const bigLine = Number(bigArg ?? 5) * 1024 * 1024;

let seed = 42;
function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (a) => a[int(0, a.length - 1)];
const LATIN = Array.from({ length: 3000 }, () => {
  let w = '';
  for (let n = int(3, 11); n > 0; n--) w += String.fromCharCode(97 + int(0, 25));
  return w;
});
const CYR = Array.from({ length: 1000 }, () => {
  let w = '';
  for (let n = int(3, 11); n > 0; n--) w += String.fromCharCode(0x430 + int(0, 31));
  return w;
});
function text(chars, words = LATIN) {
  const parts = [];
  let len = 0;
  while (len < chars) {
    const w = rnd() < 0.05 ? String(int(0, 1e9)) : pick(words);
    parts.push(w, rnd() < 0.12 ? '\n' : ' ');
    len += w.length + 1;
  }
  return parts.join('');
}

const fd = fs.openSync(out, 'w');
let written = 0;
let buf = [];
let buffered = 0;
let lines = 0;
function flush() {
  fs.writeSync(fd, buf.join(''));
  buf = [];
  buffered = 0;
}
function emit(obj) {
  const s = JSON.stringify(obj) + '\n';
  const bytes = Buffer.byteLength(s);
  buf.push(s);
  written += bytes;
  buffered += bytes;
  lines += 1;
  if (buffered > 8 * 1024 * 1024) flush();
}

let clock = Date.parse('2026-01-01T00:00:00Z');
let n = 0;
let parent = null;
const ROOT = '/work/proj';
function base(type) {
  clock += int(200, 4000);
  const uuid = `u-${++n}`;
  const rec = {
    parentUuid: parent,
    isSidechain: rnd() < 0.01,
    cwd: ROOT,
    sessionId: 'poc-session',
    version: '2.1.300',
    type,
    uuid,
    timestamp: new Date(clock).toISOString(),
  };
  parent = uuid;
  return rec;
}
const code = () => `src/m${int(0, 40)}/file${int(0, 60)}.ts`;
const kb = () => `docs/kb/a${int(0, 149)}.md`;

function call(name, input, resultText, toolUseResult, isError = false) {
  const id = `toolu_${n}`;
  const usage = {
    input_tokens: int(1, 50),
    output_tokens: int(20, 900),
    cache_read_input_tokens: int(10000, 150000),
    cache_creation_input_tokens: int(0, 9000),
    service_tier: 'standard',
  };
  const mid = `msg_${n}`;
  const a1 = base('assistant');
  a1.requestId = `req_${n}`;
  a1.message = { id: mid, model: 'claude-opus-5-6', usage, content: [{ type: 'text', text: text(int(40, 500)) }] };
  emit(a1);
  const a2 = base('assistant');
  a2.requestId = a1.requestId;
  a2.message = { id: mid, model: 'claude-opus-5-6', usage, content: [{ type: 'tool_use', id, name, input }] };
  emit(a2);
  const u = base('user');
  u.message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: resultText, is_error: isError }] };
  u.toolUseResult = toolUseResult;
  emit(u);
}

let bigDone = bigLine <= 0;
while (written < target) {
  if (rnd() < 0.02) {
    const c = base('system');
    c.subtype = 'compact_boundary';
    c.compactMetadata = { trigger: 'auto' };
    emit(c);
  }
  const p = base('user');
  p.isSidechain = false;
  p.promptId = `p-${n}`;
  p.message = { role: 'user', content: text(int(50, 2000), rnd() < 0.3 ? CYR : LATIN) };
  emit(p);
  for (let k = int(5, 40); k > 0 && written < target; k--) {
    const r = rnd();
    const words = rnd() < 0.1 ? CYR : LATIN;
    if (!bigDone && written > target / 2) {
      bigDone = true;
      const t = text(bigLine / 2);
      call('Bash', { command: 'cat big.log' }, t, { stdout: t, stderr: '', interrupted: false });
    } else if (r < 0.35) {
      const f = code();
      const t = text(int(2000, 40000), words);
      call('Read', { file_path: `${ROOT}/${f}` }, t, { type: 'text', file: { filePath: `${ROOT}/${f}`, content: t } });
    } else if (r < 0.42) {
      const f = kb();
      let t = text(int(1000, 12000));
      for (let i = int(1, 8); i > 0; i--) t += `See [note](a${int(0, 149)}.md) and \`${code()}\`.\n`;
      call('Read', { file_path: `${ROOT}/${f}` }, t, { type: 'text', file: { filePath: `${ROOT}/${f}`, content: t } });
    } else if (r < 0.6) {
      const f = code();
      const o = text(int(100, 3000), words);
      const w = text(int(100, 3000), words);
      call(
        'Edit',
        { file_path: `${ROOT}/${f}`, old_string: o, new_string: w },
        'The file has been updated.',
        {
          filePath: `${ROOT}/${f}`,
          originalFile: text(int(5000, 40000), words),
          structuredPatch: [{ lines: [...o.split('\n').map((l) => `-${l}`), ...w.split('\n').map((l) => `+${l}`)] }],
        },
      );
    } else if (r < 0.92) {
      const err = rnd() < 0.08;
      const t = text(int(200, 30000), words);
      call('Bash', { command: `npm test -- ${pick(LATIN)} && cat ${code()}` }, t, { stdout: t, stderr: '', interrupted: false }, err);
    } else {
      const t = Array.from({ length: int(0, 60) }, () => `${code()}:${int(1, 900)}: ${text(60)}`).join('\n');
      call('Grep', { pattern: pick(LATIN), path: `${ROOT}/src` }, t || 'No matches found', { mode: 'content', numFiles: 3 });
    }
  }
}
flush();
fs.closeSync(fd);
process.stdout.write(`${JSON.stringify({ out, lines, bytes: written })}\n`);
