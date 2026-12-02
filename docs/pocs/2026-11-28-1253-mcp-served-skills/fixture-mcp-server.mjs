// Minimal stdio MCP server for the PoC: two skills (greet, summarize) via the
// `io.modelcontextprotocol/skills` extension, plus one tool add(a, b).
// Every JSON-RPC message in and out is appended to the traffic log given as argv[2]
// (one JSON object per line), so the PoC can see exactly what Claude Code asks for.
// Usage (as an MCP server command): node fixture-mcp-server.mjs <traffic-log-path>
import fs from 'node:fs';
import crypto from 'node:crypto';
import readline from 'node:readline';

const logPath = process.argv[2];
const SKILLS_EXT = 'io.modelcontextprotocol/skills';
const MODERN = '2026-07-28';

function log(dir, msg) {
  if (!logPath) return;
  try {
    fs.appendFileSync(logPath, JSON.stringify({ at: new Date().toISOString(), dir, msg }) + '\n');
  } catch {
    // logging is best-effort; never break the protocol because of it
  }
}

function skillMd(name, description, body) {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
}

const SKILLS = [
  {
    name: 'greet',
    description: 'Greets the user by name. Use when the user asks to be greeted.',
    body: 'Reply with exactly: "Hello from the fixture MCP skill greet, <name>!" and nothing else.',
  },
  {
    name: 'summarize',
    description: 'Summarizes a short text in one sentence. Use when the user asks for a one-line summary.',
    body: 'Summarize the given text in exactly one sentence that starts with "Summary:".',
  },
].map((s) => {
  const text = skillMd(s.name, s.description, s.body);
  const bytes = Buffer.from(text, 'utf8');
  const uri = `skill://fixture/${s.name}/SKILL.md`;
  return {
    ...s,
    text,
    uri,
    entry: {
      uri,
      frontmatter: { name: s.name, description: s.description },
      resources: [{ uri, digest: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`, size: bytes.length }],
    },
  };
});

const CAPABILITIES = { tools: {}, resources: {}, extensions: { [SKILLS_EXT]: {} } };
const SERVER_INFO = { name: 'fixture-mcp', version: '0.0.1' };

const TOOLS = [
  {
    name: 'add',
    description: 'Adds two numbers and returns the sum.',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
];

function send(msg) {
  log('out', msg);
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function result(id, res) {
  send({ jsonrpc: '2.0', id, result: res });
}

function error(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notification
  switch (method) {
    // Modern era (MCP 2026-07-28): a stateless probe, no initialize handshake.
    case 'server/discover':
      return result(id, {
        supportedVersions: [MODERN],
        capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO,
      });
    // Legacy era: echo the client's version; Claude Code does not ask a legacy server for skills.
    case 'initialize':
      return result(id, {
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-11-25',
        capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO,
      });
    case 'ping':
      return result(id, {});
    case 'tools/list':
      return result(id, { tools: TOOLS });
    case 'tools/call': {
      if (params?.name !== 'add') return error(id, -32602, `unknown tool ${params?.name}`);
      const a = Number(params.arguments?.a);
      const b = Number(params.arguments?.b);
      return result(id, { content: [{ type: 'text', text: String(a + b) }] });
    }
    case 'skills/list':
      return result(id, { skills: SKILLS.map((s) => s.entry) });
    case 'skills/get': {
      const s = SKILLS.find((x) => x.uri === params?.uri);
      return result(id, s ? { skill: s.entry } : {});
    }
    case 'resources/list':
      return result(id, { resources: SKILLS.map((s) => ({ uri: s.uri, name: `${s.name}/SKILL.md`, mimeType: 'text/markdown' })) });
    case 'resources/templates/list':
      return result(id, { resourceTemplates: [] });
    case 'resources/read': {
      const s = SKILLS.find((x) => x.uri === params?.uri);
      if (!s) return error(id, -32002, `resource not found: ${params?.uri}`);
      return result(id, { contents: [{ uri: s.uri, mimeType: 'text/markdown', text: s.text }] });
    }
    case 'prompts/list':
      return result(id, { prompts: [] });
    default:
      return error(id, -32601, `method not found: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    log('in-unparsed', line);
    return;
  }
  log('in', msg);
  handle(msg);
});
