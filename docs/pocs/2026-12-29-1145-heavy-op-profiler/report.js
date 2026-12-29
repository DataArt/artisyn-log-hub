'use strict';
/** Groups the lines of probe.js by unit name. Usage: node report.js <probe.jsonl> */
const fs = require('fs');

function p(values, q) {
  const s = values.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b);
  return s.length === 0 ? null : s[Math.min(s.length - 1, Math.floor(s.length * q))];
}

try {
  const groups = new Map();
  for (const line of fs.readFileSync(process.argv[2], 'utf8').split('\n')) {
    if (!line) continue;
    const u = JSON.parse(line);
    const key = `${u.kind} ${u.name}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(u);
  }
  const rows = [...groups].map(([name, us]) => ({
    name: name.slice(0, 78),
    n: us.length,
    wall95: p(us.map((u) => u.wallMs), 0.95),
    q50: p(us.map((u) => u.queries), 0.5),
    qMax: p(us.map((u) => u.queries), 1),
    db95: p(us.map((u) => u.dbWallMs), 0.95),
    pool95: p(us.map((u) => u.poolWaitMs), 0.95),
    cpu95: p(us.map((u) => u.cpuMs), 0.95),
    alone: us.filter((u) => u.cpuMs !== null).length,
    sync95: p(us.map((u) => u.syncMs), 0.95),
    slice: p(us.map((u) => u.maxSliceMs), 1),
    passes: p(us.flatMap((u) => u.files.map((f) => f.passes ?? f.opens)), 1),
    flags: [...new Set(us.flatMap((u) => u.flags))].join(','),
  }));
  rows.sort((a, b) => b.wall95 - a.wall95);
  console.table(rows.slice(0, 40));
  for (const [name, us] of groups) {
    const worst = us.filter((u) => u.flags.length > 0).sort((a, b) => b.queries - a.queries)[0];
    if (!worst) continue;
    console.log(`\n${worst.flags.join(',')}: ${name}`);
    for (const s of worst.topSql.filter((x) => x.n > 3)) console.log(`   x${s.n} ${s.ms} ms  ${s.sql.slice(0, 170)}`);
    for (const f of worst.files) console.log(`   file ${f.file.slice(0, 40)}: ${f.opens} opens, ${f.mb} MB read, ${f.passes ?? '?'} passes`);
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`report error: ${err.stack}\n`);
  process.exit(1);
}
