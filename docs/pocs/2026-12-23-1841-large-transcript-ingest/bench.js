#!/usr/bin/env node
'use strict';

/**
 * Speed of a whole ingest, today's way against blocks, in one warm process (the queue worker is a
 * long-lived process, so cold-start numbers mislead).
 *   node bench.js <file.jsonl> <rounds> [--only-blocks] [--budget MB = 0]
 * - today:  file → string → hash → array → strip → one jsonb row → unchanged extractors
 * - first:  one pass: hash, parse, strip, blocks with checksums → INSERT; light lines for the
 *           patched extractors go to a spool file (a body up to --budget stays in memory instead)
 * - update: the same file with 20 more lines, over the stored version (what a hook sends after
 *           every turn); only blocks with another checksum are written
 * Prints medians in ms, the phases of a median run and whether the extracted values are equal.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('pg');
const { readLines, SpoolWriter, DiskLines } = require('./lines');
const { lightRecord } = require('./slim');

const MB = 1024 * 1024;
const BLOCK = 4 * MB;
const args = process.argv.slice(2);
const [file, rounds] = [args[0], Number(args[1])];
const onlyBlocks = args.includes('--only-blocks');
const budget = Number(args.includes('--budget') ? args[args.indexOf('--budget') + 1] : 0) * MB;
const libs = { asis: require('./dist/asis.js'), slim: require('./dist/slim.js') };

const roots = ['/work/proj'];
const okf = { isSubagentLog: false, snapshotFiles: new Map(), bundleRoots: ['docs/kb'] };
for (let i = 0; i < 150; i++) okf.snapshotFiles.set(`docs/kb/a${i}.md`, { size: 1000 + i, hash: `h${i}` });

const now = () => Number(process.hrtime.bigint()) / 1e6;
function timer() {
  const phases = {};
  let last = now();
  return {
    phases,
    mark(name) {
      const t = now();
      phases[name] = (phases[name] ?? 0) + t - last;
      last = t;
    },
  };
}

function extract(lib, lines, parsers) {
  return [
    lib.extractClaudeStats(lines, '', false, new Map()),
    lib.extractFileStatsByCategory(lines, roots, lib.DEFAULT_FILE_CATEGORIES),
    lib.extractOkfDetail(lines, roots, parsers, okf),
    lib.walkTurns(lines, false),
  ];
}
const digest = (v) =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify(v, (_k, x) => (x instanceof Map ? [...x.entries()] : x)))
    .digest('hex')
    .slice(0, 12);

async function today(client, parsers, input) {
  const lib = libs.asis;
  const t = timer();
  const text = fs.readFileSync(input).toString('utf8');
  crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  const lines = lib.parseNdjsonLinesTolerant(text).lines.map((l) => lib.stripBinaryPayloads(l).record);
  t.mark('parse');
  await client.query('INSERT INTO w VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET body = excluded.body', [
    JSON.stringify(lines),
  ]);
  t.mark('store');
  const result = extract(lib, lines, parsers);
  t.mark('extract');
  return { phases: t.phases, result };
}

async function blocks(client, parsers, input) {
  const lib = libs.slim;
  const t = timer();
  const hash = crypto.createHash('sha256');
  await client.query('BEGIN');
  const stored = new Map(
    (await client.query('SELECT no, checksum FROM b')).rows.map((r) => [r.no, r.checksum]),
  );
  let no = 0;
  let written = 0;
  let batch = [];
  let size = 0;
  let first = 0;
  let count = 0;
  let total = 0;
  let lines = [];
  let spool = null;
  const closeBlock = async () => {
    const json = `[${batch.join(',')}]`;
    const checksum = crypto.createHash('sha256').update(json).digest('hex');
    t.mark('parse');
    if (stored.get(no) !== checksum) {
      await client.query(
        `INSERT INTO b VALUES ($1, $2, $3, $4, $5::jsonb)
         ON CONFLICT (no) DO UPDATE SET first_line = $2, line_count = $3, checksum = $4, body = excluded.body`,
        [no, first, batch.length, checksum, json],
      );
      written += 1;
    }
    t.mark('store');
    no += 1;
    first = count;
    batch = [];
    size = 0;
  };
  for await (const raw of readLines(fs.createReadStream(input, { highWaterMark: MB }), (c) => hash.update(c))) {
    const text = raw.toString('utf8').trim();
    if (!text) continue;
    const rec = lib.stripBinaryPayloads(lib.stripNullChars(JSON.parse(text))).record;
    const json = JSON.stringify(rec);
    if (size > 0 && size + json.length > BLOCK) await closeBlock();
    batch.push(json);
    size += json.length;
    total += json.length;
    count += 1;
    const light = lightRecord(rec);
    if (spool === null && total > budget) {
      spool = new SpoolWriter(path.join(os.tmpdir(), `bench-${process.pid}`));
      for (const l of lines) spool.push(JSON.stringify(l), l);
      lines = null;
    }
    if (spool === null) lines.push(light);
    else spool.push(JSON.stringify(light), light);
  }
  if (batch.length > 0) await closeBlock();
  await client.query('DELETE FROM b WHERE no >= $1', [no]);
  await client.query('COMMIT');
  let view = lines;
  if (spool !== null) {
    const ends = spool.close();
    view = new DiskLines(spool.file, ends, spool.kinds);
  }
  t.mark('store');
  const result = extract(lib, view, parsers);
  t.mark('extract');
  const spoolMB = spool === null ? 0 : Math.round(spool.size / MB);
  if (spool !== null) {
    view.close();
    fs.unlinkSync(spool.file);
  }
  return { phases: t.phases, result, written, of: no, spoolMB };
}

function summary(runs) {
  const total = (r) => Object.values(r.phases).reduce((a, b) => a + b, 0);
  const sorted = [...runs].sort((a, b) => total(a) - total(b));
  const mid = sorted[Math.floor(sorted.length / 2)];
  const phases = Object.entries(mid.phases).map(([k, v]) => `${k} ${Math.round(v)}`);
  return `${Math.round(total(mid))} ms (${phases.join(', ')})`;
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`CREATE TABLE IF NOT EXISTS w(id int primary key, body jsonb not null);
    CREATE TABLE IF NOT EXISTS b(no int primary key, first_line int, line_count int, checksum text, body jsonb not null)`);
  const parsers = await libs.slim.getServerShellParsers();
  const longer = path.join(os.tmpdir(), 'longer.jsonl');
  fs.copyFileSync(file, longer);
  let extra = '';
  for (let i = 0; i < 20; i++) {
    extra += `${JSON.stringify({ type: 'user', uuid: `add-${i}`, parentUuid: null, message: { content: `more ${i}` } })}\n`;
  }
  fs.appendFileSync(longer, extra);

  const runs = { today: [], 'today-update': [], first: [], update: [] };
  const hashes = {};
  // The first two rounds warm the JIT up and are not counted.
  const warm = rounds > 1 ? 2 : 0;
  for (let i = 0; i < rounds + warm; i++) {
    const steps = [];
    if (!onlyBlocks) {
      steps.push(['today', () => today(client, parsers, file)], ['today-update', () => today(client, parsers, longer)]);
    }
    steps.push(
      ['first', async () => {
        await client.query('TRUNCATE b');
        return blocks(client, parsers, file);
      }],
      ['update', () => blocks(client, parsers, longer)],
    );
    for (const [name, fn] of steps) {
      const r = await fn();
      if (i === 0 || rounds === 1) hashes[name] = digest(r.result);
      r.result = null;
      if (i >= warm) runs[name].push(r);
    }
  }
  const out = { file: path.basename(file), rounds };
  for (const [name, list] of Object.entries(runs)) if (list.length > 0) out[name] = summary(list);
  out.updateBlocks = `${runs.update[0].written} of ${runs.update[0].of}`;
  out.spoolMB = runs.first[0].spoolMB;
  out.hashes = hashes;
  out.equal = onlyBlocks ? 'n/a' : hashes.today === hashes.first && hashes['today-update'] === hashes.update;
  out.peakMB = Math.round(process.resourceUsage().maxRSS / 1024);
  process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
  await client.end();
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
