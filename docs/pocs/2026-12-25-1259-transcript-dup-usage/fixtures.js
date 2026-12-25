'use strict';

/** Synthetic transcripts: made-up ids, times and token counts. */

const PARENT = '00000000-0000-4000-8000-0000000000aa';
const CONTINUED = '00000000-0000-4000-8000-0000000000bb';
const MODEL = 'claude-opus-5';

let clock = 0;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (sessionId, n, parent) => ({
  parentUuid: parent === null ? null : uuid(parent),
  isSidechain: false,
  userType: 'external',
  cwd: '/work/demo',
  sessionId,
  version: '2.1.321',
  gitBranch: 'main',
  uuid: uuid(n),
  timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, (clock += 10))).toISOString(),
});

const user = (s, n, parent, text) => ({
  ...base(s, n, parent), type: 'user', promptId: `prompt-${n}`, message: { role: 'user', content: text },
});

/** `t` = [input, output, cacheRead, cacheWrite5m, cacheWrite1h]. */
const usage = ([i, o, r, w5, w1]) => ({
  input_tokens: i,
  output_tokens: o,
  cache_read_input_tokens: r,
  cache_creation_input_tokens: w5 + w1,
  cache_creation: { ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1 },
  service_tier: 'standard',
});

const assistant = (s, n, parent, call, t, content) => ({
  ...base(s, n, parent),
  type: 'assistant',
  requestId: `req_demo${call}`,
  message: { id: `msg_demo${call}`, type: 'message', role: 'assistant', model: MODEL, content, usage: usage(t) },
});

const text = [{ type: 'text', text: 'done' }];
const edit = (id) => [{
  type: 'tool_use', id, name: 'Edit',
  input: { file_path: '/work/demo/a.ts', old_string: 'a', new_string: 'b\nc' },
}];
const result = (s, n, parent, id) => ({
  ...base(s, n, parent), type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: false }] },
  toolUseResult: { filePath: '/work/demo/a.ts' },
});

const CALLS = {
  1: [100, 200, 10000, 0, 8000],
  2: [4, 50, 18000, 0, 7765],
  3: [10, 100, 5000, 1000, 0],
};

/** The compaction copy (issue ccusage #2672): same ids and time, top counters 0, TTL split kept. */
const compactionCopy = (line, sessionId) => ({
  ...line,
  sessionId,
  message: {
    ...line.message,
    usage: {
      ...line.message.usage,
      input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
    },
  },
});

const boundary = (s, n, tools) => ({
  ...base(s, n, null), type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted',
  compactMetadata: { trigger: 'auto', preTokens: 25769, postTokens: 6000, preCompactDiscoveredTools: tools },
});

function parentLines() {
  return [
    user(PARENT, 1, null, 'first'),
    assistant(PARENT, 2, 1, 1, CALLS[1], edit('toolu_demo1')),
    result(PARENT, 3, 2, 'toolu_demo1'),
    assistant(PARENT, 4, 3, 2, CALLS[2], text),
  ];
}

const ownTail = (s) => [
  user(s, 11, 4, 'next'),
  assistant(s, 12, 11, 3, CALLS[3], text),
];

module.exports = { PARENT, CONTINUED, MODEL, CALLS, compactionCopy, boundary, parentLines, ownTail };
