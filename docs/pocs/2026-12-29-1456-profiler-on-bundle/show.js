'use strict';
/** Usage: node show.js <probe.jsonl> — groups the probe's lines. */
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map((l) => JSON.parse(l));
for (const l of lines) if (l.instrumented || l.patched || l.missing || l.probeError) console.log(JSON.stringify(l));
console.log('intervals:', [...new Set(lines.filter((l) => l.interval).map((l) => l.interval))].join(', '));
const units = new Map();
for (const l of lines.filter((x) => x.unit)) {
  const u = units.get(l.unit) ?? { runs: 0, maxQueries: 0, nPlus1: 0, reread: 0, idle: 0, sample: null };
  u.runs++;
  u.maxQueries = Math.max(u.maxQueries, l.queries);
  if (l.repeated.length) u.nPlus1++;
  if (l.files.some((f) => (f.passes ?? f.opens) > 1)) u.reread++;
  if (l.idle.length) u.idle++;
  if (l.repeated.length || l.files.length || l.idle.length) u.sample = { repeated: l.repeated.slice(0, 2), files: l.files, idle: l.idle };
  units.set(l.unit, u);
}
const distinct = new Set(lines.flatMap((l) => (l.repeated ?? []).map((r) => `${l.unit}|${r.sql}`)));
console.log('distinct N+1 findings:', distinct.size);
console.table([...units].map(([unit, { sample, ...u }]) => ({ unit, ...u })));
for (const [unit, u] of units) if (u.sample) console.log(unit, JSON.stringify(u.sample).slice(0, 900));
