'use strict';
// Breaks down the noisy generic-assign cross-check hits (secretlint missed) by key word, value
// entropy and shape, to see how many look like real credentials. No values are printed.
const path = require('path');
const r = require(path.resolve(process.argv[2] || path.join(__dirname, 'out', 'report.json')));

const rows = (r.xcFindings || []).filter((x) => x.rule === 'generic-assign' && !x.alsoSecretlint && !x.placeholderLike);
const distinct = new Map();
for (const x of rows) if (!distinct.has(x.fp)) distinct.set(x.fp, { ...x, n: 0, sources: new Set() });
for (const x of rows) { const d = distinct.get(x.fp); d.n++; d.sources.add(x.source); }
const all = [...distinct.values()];

function bucket(e) { return e >= 4.5 ? '>=4.5' : e >= 4.0 ? '4.0-4.5' : e >= 3.5 ? '3.5-4.0' : '<3.5'; }
const byBucket = new Map();
for (const d of all) { const k = `${bucket(d.entropy)}  ${d.shape}  ${d.kind}`; byBucket.set(k, (byBucket.get(k) || 0) + 1); }
process.stdout.write(`distinct generic-assign values missed by secretlint: ${all.length}\n\n## by entropy / shape / char classes\n`);
for (const [k, v] of [...byBucket].sort()) process.stdout.write(`${String(v).padStart(5)}  ${k}\n`);

const strong = all.filter((d) => d.entropy >= 4.0 && d.valueLen >= 20 && d.shape === 'token-like' && d.kind === 'mixed-case+digits');
process.stdout.write(`\n## credential-like (entropy>=4, len>=20, token-like, mixed case+digits): ${strong.length}\n`);
const byKey = new Map();
for (const d of strong) byKey.set(d.key, (byKey.get(d.key) || 0) + 1);
for (const [k, v] of [...byKey].sort((a, b) => b[1] - a[1])) process.stdout.write(`${String(v).padStart(5)}  key=${k}\n`);
process.stdout.write('\n## credential-like: where they sit\n');
for (const d of strong.slice(0, 40)) process.stdout.write(`${d.fp}  key=${d.key}  len=${d.valueLen}  H=${d.entropy}  ${d.mask}  seen=${d.n}  ${[...d.sources].join(',')}\n`);
