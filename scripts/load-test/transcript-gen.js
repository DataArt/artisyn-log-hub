'use strict';
/**
 * Synthetic `claude` transcript of text (no base64) for `large-transcript.js`. Deterministic for a
 * given size. Shapes copied from what the server's extractors read: prompts, Read / Edit / Write /
 * Bash / Grep calls with results (each text twice, `tool_result` and `toolUseResult`, as Claude
 * Code writes it), knowledge-base reads with links, compaction boundaries, sidechain lines; about
 * one result in ten is Cyrillic, which V8 keeps as two-byte strings.
 */

const MB = 1024 * 1024;
const ROOT = '/work/proj';
/** The tool call whose edit result the load tool sends later in an `artisyn` upload. */
const WRITE_CALL_ID = 'toolu_write';

/**
 * Yields the lines (objects) of a transcript of about `bytes` bytes.
 * `bigLineBytes`: the size of the one very long line in the middle.
 * `lastPrompt`: the text of an extra last prompt and its answer, to look for in the UI.
 */
function* transcriptLines({ sessionId, bytes, bigLineBytes, start, lastPrompt }) {
  let seed = 42;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = (a) => a[int(0, a.length - 1)];
  const words = (count, first, letters) =>
    Array.from({ length: count }, () => {
      let w = '';
      for (let n = int(3, 11); n > 0; n -= 1) w += String.fromCharCode(first + int(0, letters - 1));
      return w;
    });
  const LATIN = words(3000, 97, 26);
  const CYRILLIC = words(1000, 0x430, 32);
  const text = (chars, from = LATIN) => {
    const parts = [];
    let len = 0;
    while (len < chars) {
      const w = rnd() < 0.05 ? String(int(0, 1e9)) : pick(from);
      parts.push(w, rnd() < 0.12 ? '\n' : ' ');
      len += w.length + 1;
    }
    return parts.join('');
  };
  const code = () => `src/m${int(0, 40)}/file${int(0, 60)}.ts`;

  let clock = start;
  let n = 0;
  let parent = null;
  let written = 0;
  const count = (rec) => {
    written += Buffer.byteLength(JSON.stringify(rec)) + 1;
    return rec;
  };
  const base = (type) => {
    clock += int(200, 4000);
    n += 1;
    const uuid = `${sessionId}-u${n}`;
    const rec = {
      parentUuid: parent,
      isSidechain: rnd() < 0.01,
      cwd: ROOT,
      sessionId,
      version: '2.1.300',
      type,
      uuid,
      timestamp: new Date(clock).toISOString(),
    };
    parent = uuid;
    return rec;
  };
  const answer = (content, id, requestId, usage) => ({
    ...base('assistant'),
    requestId,
    message: { id, role: 'assistant', model: 'claude-sonnet-4-6', usage, content },
  });
  function* call(name, input, resultText, toolUseResult, { isError = false, callId } = {}) {
    const id = callId ?? `toolu_${n}`;
    const usage = {
      input_tokens: int(1, 50),
      output_tokens: int(20, 900),
      cache_read_input_tokens: int(10000, 150000),
      cache_creation_input_tokens: int(0, 9000),
      service_tier: 'standard',
    };
    const mid = `msg_${n}`;
    const requestId = `req_${n}`;
    yield count(answer([{ type: 'text', text: text(int(40, 500)) }], mid, requestId, usage));
    yield count(answer([{ type: 'tool_use', id, name, input }], mid, requestId, usage));
    const result = base('user');
    result.message = {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: resultText, is_error: isError }],
    };
    result.toolUseResult = toolUseResult;
    yield count(result);
  }
  const prompt = (body) => {
    const p = base('user');
    p.isSidechain = false;
    p.promptId = `p-${n}`;
    p.message = { role: 'user', content: body };
    return count(p);
  };

  yield prompt('Large transcript: first prompt');
  yield* call('Write', { file_path: `${ROOT}/src/new.ts`, content: 'a\nb\n' }, 'File created.', { type: 'create' }, { callId: WRITE_CALL_ID });
  // Only sessions with a PowerShell call are taken by the shell-figures backfill.
  yield* call('PowerShell', { command: 'git commit -m "Large transcript"' }, 'done', { stdout: 'done', stderr: '', interrupted: false });
  let bigDone = false;
  while (written < bytes) {
    if (rnd() < 0.02) {
      yield count({ ...base('system'), subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: int(120000, 170000), postTokens: int(8000, 30000) } });
    }
    yield prompt(text(int(50, 2000), rnd() < 0.3 ? CYRILLIC : LATIN));
    for (let k = int(5, 40); k > 0 && written < bytes; k -= 1) {
      const r = rnd();
      const from = rnd() < 0.1 ? CYRILLIC : LATIN;
      if (!bigDone && written > bytes / 2) {
        bigDone = true;
        const t = text(bigLineBytes / 2);
        yield* call('Bash', { command: 'cat big.log' }, t, { stdout: t, stderr: '', interrupted: false });
      } else if (r < 0.42) {
        const isDoc = r >= 0.35;
        const file = `${ROOT}/${isDoc ? `docs/kb/a${int(0, 149)}.md` : code()}`;
        let t = text(isDoc ? int(1000, 12000) : int(2000, 40000), isDoc ? LATIN : from);
        for (let i = isDoc ? int(1, 8) : 0; i > 0; i -= 1) t += `See [note](a${int(0, 149)}.md) and \`${code()}\`.\n`;
        yield* call('Read', { file_path: file }, t, { type: 'text', file: { filePath: file, content: t } });
      } else if (r < 0.6) {
        const file = `${ROOT}/${code()}`;
        const o = text(int(100, 3000), from);
        const w = text(int(100, 3000), from);
        const lines = [...o.split('\n').map((l) => `-${l}`), ...w.split('\n').map((l) => `+${l}`)];
        yield* call('Edit', { file_path: file, old_string: o, new_string: w }, 'The file has been updated.', {
          filePath: file,
          originalFile: text(int(5000, 40000), from),
          structuredPatch: [{ lines }],
        });
      } else if (r < 0.92) {
        const isError = rnd() < 0.08;
        const t = text(int(200, 30000), from);
        yield* call('Bash', { command: `npm test -- ${pick(LATIN)} && cat ${code()}` }, t, { stdout: t, stderr: '', interrupted: false }, { isError });
      } else {
        const t = Array.from({ length: int(0, 60) }, () => `${code()}:${int(1, 900)}: ${text(60)}`).join('\n');
        yield* call('Grep', { pattern: pick(LATIN), path: `${ROOT}/src` }, t || 'No matches found', { mode: 'content', numFiles: 3 });
      }
    }
  }
  yield prompt(lastPrompt);
  yield count(answer([{ type: 'text', text: 'The last answer.' }], 'msg_last', 'req_last', { input_tokens: 10, output_tokens: 5 }));
}

module.exports = { MB, ROOT, WRITE_CALL_ID, transcriptLines };
