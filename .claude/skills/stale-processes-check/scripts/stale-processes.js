#!/usr/bin/env node
// Processes that development work left running on this machine (Windows only).
// Usage: node stale-processes.js                      list them, stop nothing
//        node stale-processes.js --stop <kind> […]    stop the listed ones of these kinds
// The list goes to tmp/stale-processes.json, a summary to stdout. `--stop` looks again and stops only
// what is both in that file and still stale, so nobody loses a process that the user has not seen, a
// reused pid is never hit, and a session that is in use again stays.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '../../../..');
const LIST_FILE = path.join(REPO, 'tmp', 'stale-processes.json');
const OLD_SESSION_HOURS = 24;
const MIN_AGE_MINUTES = 15;
const IDLE_SAMPLE_MS = 5000;
const IDLE_CPU_SECONDS = 0.3;

const KINDS = {
  'old-session': `Claude Code session older than ${OLD_SESSION_HOURS} h, idle and running no command, with its MCP servers; the conversation stays on disk and can be resumed`,
  'mcp-orphan': 'MCP server without a living parent process',
  'repo-run': 'dev server, stand, browser or test hook of this repository; can belong to a run that is still going',
};
const MCP = /@playwright[\\/]+mcp|@modelcontextprotocol[\\/]+server-/i;
const CLAUDE = /^claude(\.exe)?$/i;
// Claude Code only: the desktop app is a claude.exe too.
const CLAUDE_CODE = /claude-code|[\\/]\.local[\\/]/i;
const SHELL = /^(bash|sh|pwsh|powershell)(\.exe)?$/i;
const RUNTIME = /^(node|bun|esbuild|chrome|chrome-headless-shell|headless_shell)(\.exe)?$/i;
const DEV_TOOL = /\/(vite|@nestjs\/cli|playwright|playwright-core)\/|\/server\/dist\/main/;

function snapshot() {
  const command = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8;',
    'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{',
    'pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; cmd = $_.CommandLine;',
    'started = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 };',
    'cpu = ($_.KernelModeTime + $_.UserModeTime) / 1e7; mb = [int]($_.WorkingSetSize / 1MB) } } | ConvertTo-Json -Compress',
  ].join(' ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
  });
  return new Map(JSON.parse(out).map(p => [p.pid, { ...p, cmd: p.cmd ?? '' }]));
}

const idOf = p => `${p.pid}@${p.started}`;

/** From the parent up. A "parent" younger than its child only reuses the pid of the real one. */
function ancestorsOf(all, p) {
  const chain = [];
  let child = p;
  for (;;) {
    const parent = all.get(child.ppid);
    if (parent === undefined || parent.started > child.started || parent.pid === child.pid || chain.includes(parent)) return chain;
    chain.push(parent);
    child = parent;
  }
}

/** Every stale process as { kind, p }, a session before the processes below it. */
function findStale() {
  const before = snapshot();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, IDLE_SAMPLE_MS);
  const all = snapshot();
  const list = [...all.values()];
  const chains = new Map(list.map(p => [p.pid, ancestorsOf(all, p)]));
  const self = all.get(process.pid);
  if (self === undefined) throw new Error('this process is not in the process list');
  const own = new Set([self, ...chains.get(self.pid)].map(p => p.pid));
  const ageMinutes = p => (Date.now() - p.started) / 60000;
  const isIdle = p => before.has(p.pid) && p.cpu - before.get(p.pid).cpu < IDLE_CPU_SECONDS;

  // The topmost Claude process is the session; the ones below are its helpers.
  const sessionOf = p => [p, ...chains.get(p.pid)].reverse().find(a => CLAUDE.test(a.name) && CLAUDE_CODE.test(a.cmd));
  const working = new Set(list.filter(p => SHELL.test(p.name)).map(p => sessionOf(p)?.pid));
  const isOldSession = s => !own.has(s.pid) && ageMinutes(s) > OLD_SESSION_HOURS * 60 && isIdle(s) && !working.has(s.pid);

  const repo = `${REPO.replaceAll('\\', '/').toLowerCase()}/`;
  const isRepoRun = (p) => {
    const cmd = p.cmd.replaceAll('\\', '/').toLowerCase();
    return RUNTIME.test(p.name) && (cmd.includes(`${repo}tmp/`) || (cmd.includes(repo) && DEV_TOOL.test(cmd)));
  };

  const kindOf = (p) => {
    if (own.has(p.pid)) return undefined;
    const session = sessionOf(p);
    if (session !== undefined && isOldSession(session)) return 'old-session';
    const mcp = [p, ...chains.get(p.pid)].reverse().find(a => MCP.test(a.cmd));
    if (mcp !== undefined) {
      // Any living parent (an editor, another agent) may still use the server.
      return chains.get(mcp.pid).length === 0 && ageMinutes(mcp) > MIN_AGE_MINUTES ? 'mcp-orphan' : undefined;
    }
    return isRepoRun(p) && ageMinutes(p) > MIN_AGE_MINUTES ? 'repo-run' : undefined;
  };
  return list
    .map(p => ({ kind: kindOf(p), p, session: sessionOf(p) === p }))
    .filter(({ kind }) => kind !== undefined)
    .sort((a, b) => chains.get(a.p.pid).length - chains.get(b.p.pid).length);
}

function printList() {
  const stale = findStale();
  const rows = stale.map(({ kind, p, session }) => ({
    kind,
    id: idOf(p),
    name: p.name,
    started: new Date(p.started).toISOString(),
    mb: p.mb,
    ...(session && { session }),
    // Without the password of a connection string.
    command: p.cmd.replace(/\/\/[^/@\s]+@/g, '//***@').slice(0, 200),
  }));
  fs.mkdirSync(path.dirname(LIST_FILE), { recursive: true });
  fs.writeFileSync(LIST_FILE, JSON.stringify(rows, null, 1), 'utf8');
  if (rows.length === 0) {
    process.stdout.write('CLEAN: no stale processes\n');
    return;
  }
  process.stdout.write(`STALE: ${rows.length} processes; the full list is in tmp/stale-processes.json\n`);
  for (const [kind, meaning] of Object.entries(KINDS)) {
    const group = rows.filter(row => row.kind === kind);
    if (group.length === 0) continue;
    const sessions = group.filter(row => row.session).length;
    const oldest = group.map(row => row.started).sort()[0];
    process.stdout.write(`\n${kind}: ${sessions > 0 ? `${sessions} sessions, ` : ''}${group.length} processes, ${group.reduce((sum, row) => sum + row.mb, 0)} MB, oldest from ${oldest}\n  (${meaning})\n`);
    if (kind !== 'old-session') {
      for (const row of group.slice(0, 15)) process.stdout.write(`  ${row.id.split('@')[0]} ${row.name} ${row.started} ${row.command}\n`);
      if (group.length > 15) process.stdout.write(`  … ${group.length - 15} more\n`);
    }
  }
}

function stopListed(kinds) {
  const shown = new Set(JSON.parse(fs.readFileSync(LIST_FILE, 'utf8')).filter(row => kinds.includes(row.kind)).map(row => row.id));
  const targets = findStale().filter(({ kind, p }) => kinds.includes(kind) && shown.has(idOf(p)));
  const failed = [];
  for (const { p } of targets) {
    try {
      process.kill(p.pid);
    } catch (err) {
      // Ended by itself when its parent did.
      if (err.code !== 'ESRCH') failed.push(`${p.pid} ${p.name}: ${err.message}`);
    }
  }
  const after = snapshot();
  const alive = targets.filter(({ p }) => after.has(p.pid) && after.get(p.pid).started === p.started);
  process.stdout.write(`stopped ${targets.length - alive.length} of ${shown.size} listed processes; ${shown.size - targets.length} had ended or are in use again\n`);
  for (const line of failed) process.stdout.write(`not stopped: ${line}\n`);
  return alive.length === 0;
}

try {
  const [flag, ...kinds] = process.argv.slice(2);
  if (flag !== undefined && (flag !== '--stop' || kinds.length === 0 || kinds.some(kind => !Object.hasOwn(KINDS, kind)))) {
    throw new Error(`usage: node stale-processes.js [--stop <${Object.keys(KINDS).join('|')}> …]`);
  }
  if (process.platform !== 'win32') {
    process.stdout.write('SKIPPED: only Windows is supported\n');
    process.exit(0);
  }
  if (flag === undefined) {
    printList();
    process.exit(0);
  }
  process.exit(stopListed(kinds) ? 0 : 1);
} catch (err) {
  process.stderr.write(`stale-processes: ${err.message}\n`);
  process.exit(2);
}
