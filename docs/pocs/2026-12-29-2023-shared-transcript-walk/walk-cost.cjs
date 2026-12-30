'use strict';
// Time and live heap of every walk that extractClaudeDerived makes over one transcript file.
// node --expose-gc walk-cost.cjs [megabytes=100]   (needs a built server: npm run build)
const fs = require('fs');
const path = require('path');
const repo = path.resolve(__dirname, '../../..');
const dist = (p) => require(path.join(repo, 'server/dist/logs', p));
const { transcriptLines, MB, ROOT } = require(path.join(repo, 'scripts/load-test/transcript-gen.js'));
const { ArrayLineSource } = dist('body-blocks/line-source.js');
const claude = dist('claude-extractor.js');
const { walkTurns } = dist('turn-walk.js');
const { computeSessionListFlags } = dist('session-list-flags.js');
const { extractWorkflows } = dist('workflow-extractor.js');
const { collectBackgroundTaskNotifications } = dist('background-mcp.js');
const { lineKind } = dist('body-blocks/line-source.js');

const size = Number(process.argv[2] ?? 100);
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const file = path.join(out, `t${size}.ndjson`);
if (!fs.existsSync(file)) {
  const fd = fs.openSync(file, 'w');
  for (const l of transcriptLines({ sessionId: 's', bytes: size * MB, bigLineBytes: MB, start: Date.now(), lastPrompt: 'end' })) {
    fs.writeSync(fd, JSON.stringify(l) + '\n');
  }
  fs.closeSync(fd);
}
// Kinds are known up front, as the spool file has them; a filtered walk parses only its lines.
const offsets = [];
{
  const buf = fs.readFileSync(file);
  for (let at = 0; at < buf.length; ) {
    const end = buf.indexOf(10, at);
    offsets.push([at, end - at, lineKind(JSON.parse(buf.toString('utf8', at, end)))]);
    at = end + 1;
  }
}
const fd = fs.openSync(file, 'r');
const read = ([at, len]) => {
  const b = Buffer.allocUnsafe(len);
  fs.readSync(fd, b, 0, len, at);
  return JSON.parse(b.toString('utf8'));
};
const heap = () => { global.gc(); return process.memoryUsage().heapUsed / MB; };
let walks = [];
let base = 0;
class Probe {
  constructor(kinds = null) { this.kinds = kinds; this.length = offsets.length; }
  at(i) { return offsets[i] && read(offsets[i]); }
  only(kinds) { return new Probe(new Set([...kinds, '?'])); }
  *walk() {
    const t = process.hrtime.bigint();
    let parsed = 0;
    for (let i = 0; i < offsets.length; i++) {
      if (this.kinds && !this.kinds.has(offsets[i][2])) continue;
      parsed++;
      yield [i, read(offsets[i])];
    }
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    // The accumulators of the extractor are still alive here.
    walks.push({ ms: Math.round(ms), parsed, heapMb: Number((heap() - base).toFixed(1)) });
  }
  *[Symbol.iterator]() { for (const [, l] of this.walk()) yield l; }
  forEach(fn) { for (const [i, l] of this.walk()) fn(l, i); }
}
const cats = claude.DEFAULT_FILE_CATEGORIES;
const steps = {
  'claude stats (all its walks)': (s) => claude.extractClaudeStats(s, '', false, new Map()),
  '  background notifications': (s) => collectBackgroundTaskNotifications(s),
  '  harness usage': (s) => claude.extractHarnessUsage(s, false),
  '  skill and rule usage': (s) => claude.extractHarnessSkillAndRuleUsage(s, false),
  '  list flags': (s) => computeSessionListFlags(s),
  '  workflows': (s) => extractWorkflows(s),
  'file stats, one category list': (s) => claude.extractFileStatsByCategory(s, [ROOT], cats),
  'turn walk': (s) => walkTurns(s, false),
};
const rows = [];
for (const [name, run] of Object.entries(steps)) {
  walks = [];
  base = heap();
  run(new Probe());
  rows.push({ step: name, walks: walks.length, ms: walks.reduce((a, w) => a + w.ms, 0), peakHeapMb: Math.max(...walks.map((w) => w.heapMb)), perWalk: walks });
}
// One pass over every line without any extractor: the cost a shared walk pays once.
walks = []; base = heap();
for (const l of new Probe()) void l;
rows.push({ step: 'bare parse of all lines', walks: 1, ms: walks[0].ms, peakHeapMb: walks[0].heapMb });
console.log(JSON.stringify({ sizeMb: size, lines: offsets.length, rows }, null, 1));
