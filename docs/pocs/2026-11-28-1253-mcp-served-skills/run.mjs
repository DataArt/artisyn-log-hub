// Runs one real Claude Code 2.1.332 session (`claude -p`) against the fixture MCP server and
// captures everything Log Hub could see: the MCP traffic, the OTEL log events (local OTLP/HTTP
// JSON receiver), the stream-json output, the debug log and a copy of the session transcript.
//
// Usage (from this folder):
//   node run.mjs <label> "<prompt>"
// Output goes to run/<label>/ (gitignored). The sandbox project is run/<label>/project.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [label, prompt] = process.argv.slice(2);
if (!label || !prompt || !/^[a-z0-9-]+$/.test(label)) {
  console.error('usage: node run.mjs <label (a-z0-9-)> "<prompt>"');
  process.exit(2);
}

const runRoot = path.join(here, 'run');
const out = path.join(runRoot, label);
if (fs.existsSync(out) && fs.readdirSync(out).length > 0) {
  console.error(`refusing to reuse non-empty ${out}; pick another label`);
  process.exit(2);
}
const project = path.join(out, 'project');
fs.mkdirSync(project, { recursive: true });

const claudeBin = path.join(here, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const mcpConfig = path.join(out, 'mcp-config.json');
fs.writeFileSync(
  mcpConfig,
  JSON.stringify(
    {
      mcpServers: {
        fixture: {
          type: 'stdio',
          command: process.execPath,
          args: [path.join(here, 'fixture-mcp-server.mjs'), path.join(out, 'mcp-traffic.jsonl')],
        },
      },
    },
    null,
    2,
  ),
);

// Local OTLP/HTTP JSON receiver: stores every POST body as one line.
const otelFile = path.join(out, 'otel.jsonl');
const receiver = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    fs.appendFileSync(otelFile, JSON.stringify({ path: req.url, body: Buffer.concat(chunks).toString('utf8') }) + '\n');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
});
await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
const port = receiver.address().port;

// OTEL settings go through --settings (flag settings), because env vars from the user's own
// settings.json would otherwise override the process env and send the events elsewhere.
const otelEnv = {
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  OTEL_LOGS_EXPORTER: 'otlp',
  OTEL_METRICS_EXPORTER: 'none',
  OTEL_TRACES_EXPORTER: 'none',
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
  OTEL_EXPORTER_OTLP_COMPRESSION: 'none',
  OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${port}/v1/logs`,
  OTEL_LOGS_EXPORT_INTERVAL: '1000',
  OTEL_LOG_USER_PROMPTS: '1',
  OTEL_LOG_TOOL_DETAILS: '1',
};
const flagSettings = path.join(out, 'flag-settings.json');
fs.writeFileSync(flagSettings, JSON.stringify({ env: otelEnv }, null, 2));
const env = { ...process.env, ...otelEnv };

const args = [
  '-p',
  prompt,
  '--settings',
  flagSettings,
  '--mcp-config',
  mcpConfig,
  '--strict-mcp-config',
  '--output-format',
  'stream-json',
  '--verbose',
  '--debug',
  '--allowedTools',
  'mcp__fixture__add,Skill',
  '--max-turns',
  '8',
];

const stdout = fs.createWriteStream(path.join(out, 'stream.jsonl'));
const stderr = fs.createWriteStream(path.join(out, 'debug.log'));
const child = spawn(claudeBin, args, { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(stdout);
child.stderr.pipe(stderr);
const code = await new Promise((r) => child.on('close', r));
// give the exporter's last flush a moment to land
await new Promise((r) => setTimeout(r, 1500));
receiver.close();

// Copy the transcript (read-only on the Claude projects dir).
let sessionId;
for (const line of fs.readFileSync(path.join(out, 'stream.jsonl'), 'utf8').split('\n')) {
  try {
    const m = JSON.parse(line);
    if (m.session_id) {
      sessionId = m.session_id;
      break;
    }
  } catch {
    // ignore partial lines
  }
}
if (sessionId) {
  const debugFile = path.join(os.homedir(), '.claude', 'debug', `${sessionId}.txt`);
  if (fs.existsSync(debugFile)) fs.copyFileSync(debugFile, path.join(out, 'debug.txt'));
  const projectsDir = path.join(os.homedir(), '.claude', 'projects');
  for (const d of fs.readdirSync(projectsDir)) {
    const f = path.join(projectsDir, d, `${sessionId}.jsonl`);
    if (fs.existsSync(f)) {
      fs.copyFileSync(f, path.join(out, 'transcript.jsonl'));
      break;
    }
  }
}
console.log(JSON.stringify({ label, exitCode: code, sessionId, out: path.relative(here, out) }));
