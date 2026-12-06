'use strict';
// Aggregates out/report.json from scan.cjs. Prints only counts, rule ids, sources, masks and
// fingerprints — never secret values. Usage: node summarize.cjs [out/report.json] [--examples]
const path = require('path');

const file = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('--')) || path.join(__dirname, 'out', 'report.json'));
const showExamples = process.argv.includes('--examples');
const r = require(file);

function inc(map, key, n = 1) { map.set(key, (map.get(key) || 0) + n); }
function table(title, map, limit = 40) {
  process.stdout.write(`\n## ${title}\n`);
  for (const [k, v] of [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)) process.stdout.write(`${String(v).padStart(7)}  ${k}\n`);
}

process.stdout.write(`files ${r.files}, ${r.mb} MB, lines ${r.lines} (bad ${r.badLines}), total ${r.totalSec}s, lint ${r.lintSec}s, ${r.mbPerSecLint} MB/s lint\n`);
process.stdout.write(`hook regex on prompts: ${r.hookStats.prompts} prompts, avg ${r.hookStats.avgUs} us, max ${r.hookStats.maxMs.toFixed(2)} ms, hits ${JSON.stringify(r.hookStats.hits)}\n`);

const f = r.findings;
const real = f.filter((x) => !x.placeholderLike);
process.stdout.write(`findings ${f.length} (placeholder-like ${f.length - real.length}), distinct fingerprints ${new Set(f.map((x) => x.fp)).size}\n`);

const bySource = new Map(); const byRule = new Map(); const bySrcRule = new Map();
for (const x of f) { inc(bySource, x.source); inc(byRule, x.rule); inc(bySrcRule, `${x.source}  ${x.rule}${x.placeholderLike ? ' (placeholder-like)' : ''}`); }
table('Findings by source', bySource);
table('Findings by rule', byRule);
table('Source x rule', bySrcRule, 60);

// Per secret (fingerprint): where it first appeared and where it travelled.
const byFp = new Map();
for (const x of [...f].sort((a, b) => String(a.ts).localeCompare(String(b.ts)))) {
  if (!byFp.has(x.fp)) byFp.set(x.fp, { first: x, sources: new Set(), sessions: new Set(), projects: new Set(), n: 0 });
  const e = byFp.get(x.fp);
  e.sources.add(x.source); e.sessions.add(x.file); e.projects.add(x.project); e.n++;
}
const originMap = new Map(); const travelMap = new Map();
for (const e of byFp.values()) {
  inc(originMap, `${e.first.source}  ${e.first.rule}${e.first.placeholderLike ? ' (placeholder-like)' : ''}`);
  const into = [...e.sources].filter((s) => s.startsWith('into:'));
  if (into.length) inc(travelMap, `${e.first.source} -> ${into.sort().join(', ')}`);
}
table('Distinct secrets by ORIGIN (first appearance)', originMap);
table('Distinct secrets that went INTO a tool (origin -> tools)', travelMap);

const readFiles = new Map();
for (const x of f) if (x.source === 'out-of:file-read' && x.detail) inc(readFiles, `${path.basename(x.detail.replace(/\\/g, '/'))}  ${x.rule}`);
table('file-read findings by file name (basename only)', readFiles, 25);

// Cross-check: broader regexes; "missed" = hit in a field where secretlint reported nothing.
const xc = r.xcFindings || [];
const xcRule = new Map(); const xcMissSrc = new Map(); const xcMissDistinct = new Map();
const seenMiss = new Set();
for (const x of xc) {
  inc(xcRule, `${x.rule}  ${x.alsoSecretlint ? 'covered' : 'MISSED'}${x.placeholderLike ? ' (placeholder-like)' : ''}`);
  if (!x.alsoSecretlint && !x.placeholderLike) {
    inc(xcMissSrc, `${x.rule}  ${x.source}`);
    if (!seenMiss.has(x.fp)) { seenMiss.add(x.fp); inc(xcMissDistinct, x.rule); }
  }
}
table('Cross-check hits by rule (covered by secretlint or not)', xcRule);
table('Cross-check MISSED (non-placeholder) by rule x source', xcMissSrc, 50);
table('Cross-check MISSED distinct values by rule', xcMissDistinct);
if (showExamples) {
  process.stdout.write('\n## Cross-check missed examples (mask only, non-generic rules)\n');
  const shown = new Set();
  for (const x of xc) {
    if (x.alsoSecretlint || x.placeholderLike || x.rule === 'generic-assign' || shown.has(x.fp)) continue;
    shown.add(x.fp);
    process.stdout.write(`${x.fp}  ${x.rule}  ${x.mask}  ${x.source} ${x.tool}\n`);
    if (shown.size > 40) break;
  }
}

if (showExamples) {
  process.stdout.write('\n## Examples (mask only)\n');
  for (const [fp, e] of [...byFp.entries()].slice(0, 80)) {
    process.stdout.write(`${fp}  ${e.first.rule}/${e.first.messageId}  ${e.first.mask}  origin=${e.first.source} ${e.first.tool}  seen=${e.n}x in ${e.sessions.size} sessions/${e.projects.size} projects  sources=${[...e.sources].join(',')}${e.first.placeholderLike ? '  PLACEHOLDER?' : ''}\n`);
  }
}
