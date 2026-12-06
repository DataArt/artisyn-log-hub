'use strict';
// Probe: lines where "jira" sits next to a token / PAT / password assignment, in any project.
// Prints only counts and value shapes (length / placeholder), never values.
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = process.argv[2] || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const RE = /jira[\w.\- ]{0,30}?(?:token|pat|password|api[_-]?key)["'\\]*\s*[:=]\s*["'\\]*([^\s"'\\,;]{8,})/gi;
const PLACEHOLDER = /^[$<{%]|your|xxx|example|\*|changeme|token_here/i;

const stack = [root];
const shapes = new Map();
const projects = new Set();
let jiraFiles = 0;
let hits = 0;
while (stack.length) {
  const d = stack.pop();
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { stack.push(p); continue; }
    if (!e.name.endsWith('.jsonl')) continue;
    const s = fs.readFileSync(p, 'utf8');
    if (!/jira/i.test(s)) continue;
    jiraFiles++;
    for (const m of s.matchAll(RE)) {
      hits++;
      projects.add(path.relative(root, p).split(path.sep)[0]);
      const v = m[1];
      const k = PLACEHOLDER.test(v) ? 'placeholder' : `len ${v.length}`;
      shapes.set(k, (shapes.get(k) || 0) + 1);
    }
  }
}
process.stdout.write(`transcripts mentioning jira: ${jiraFiles}\njira+secret assignments: ${hits} in ${projects.size} projects\n`);
for (const [k, v] of [...shapes].sort((a, b) => b[1] - a[1])) process.stdout.write(`${String(v).padStart(5)}  ${k}\n`);
