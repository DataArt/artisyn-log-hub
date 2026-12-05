// FR-10 research: collect every `type` (namespace) value and sessionId shape that any released hook
// can send to /api/v2/logs*, from (a) the current hook, (b) the frozen legacy hooks under
// tests/fixtures/legacy-hooks/, and (c) every hook version in git history (git show <rev>:<file>).
// Read-only. Usage: node collect-hook-log-types.mjs <repoRoot>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: node collect-hook-log-types.mjs <repoRoot>');
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 1 << 30 });

// Namespace literals handed to the uploader: uploadLogs(..., '<ns>') / namespace: '<ns>' / type: '<ns>'.
const NS_RE = /(?:namespace|logType|type)\s*[:=]\s*['"`]([a-z][a-z0-9-]{1,40})['"`]/g;
const CALL_RE = /upload(?:Logs?|File|Chunked|Append)[A-Za-z]*\([^;]{0,400}?['"`]([a-z][a-z0-9-]{1,40})['"`]/g;
const types = new Map();
function scan(text, origin) {
  for (const re of [NS_RE, CALL_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!types.has(m[1])) types.set(m[1], new Set());
      types.get(m[1]).add(origin);
    }
  }
}

// (a)+(b) working-tree files
const dirs = [path.join(root, 'hook/.claude/telemetry_tool'), path.join(root, 'tests/fixtures/legacy-hooks')];
for (const d of dirs) {
  if (!fs.existsSync(d)) continue;
  for (const e of fs.readdirSync(d, { withFileTypes: true, recursive: true })) {
    if (e.isFile() && e.name.endsWith('.js') && !(e.parentPath ?? e.path).includes('__tests__')) {
      scan(fs.readFileSync(path.join(e.parentPath ?? e.path, e.name), 'utf8'), path.relative(root, d).split(path.sep)[0]);
    }
  }
}
// (c) git history: every commit touching the hook's uploader callers
const revs = git('log', '--format=%h', '--', 'hook/.claude/telemetry_tool', '.claude/telemetry_tool').trim().split('\n').filter(Boolean);
for (const rev of revs) {
  let files;
  try { files = git('ls-tree', '-r', '--name-only', rev).split('\n').filter((f) => /(^|\/)\.claude\/telemetry_tool\/[^/]+\.js$/.test(f) && !f.includes('__tests__')); } catch { continue; }
  for (const f of files) {
    try { scan(git('show', `${rev}:${f}`), 'git-history'); } catch { /* skip */ }
  }
}
console.log(`revisions scanned: ${revs.length}`);
for (const [t, o] of [...types].sort()) console.log(`${t.padEnd(28)} ${[...o].join(',')}`);
