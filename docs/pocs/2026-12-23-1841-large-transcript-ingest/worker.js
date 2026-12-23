#!/usr/bin/env node
'use strict';

/**
 * One measured run in its own process.
 *   node worker.js <mode> <file.jsonl> [--store parts|lines|none] [--thread] [--out result.json]
 * Modes:
 *   today      what the queue worker does now: whole file → string → array → extractors → one jsonb
 *   stream     spool line by line, extractors (patched) over the spool, body in 4 MB parts / rows
 *   disklines  like stream, but with the unchanged extractors (shows which ones keep the file)
 *   reference  results of the unchanged extractors over an in-memory array (needs a big heap)
 *   append     reads the stored parts back into a spool, adds 20 lines, extracts, writes the delta
 * Prints one JSON line. Peak memory per phase is VmHWM, reset through /proc/self/clear_refs.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { monitorEventLoopDelay } = require('perf_hooks');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { readLines, SpoolWriter, DiskLines } = require('./lines');

const PART_BYTES = 4 * 1024 * 1024;
const MB = 1024 * 1024;

const phases = [];
function status(key) {
  const m = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(fs.readFileSync('/proc/self/status', 'utf8'));
  return Math.round(Number(m[1]) / 1024);
}
async function phase(name, fn) {
  fs.writeFileSync('/proc/self/clear_refs', '5');
  const t = process.hrtime.bigint();
  const result = await fn();
  // Let the event-loop monitor see a synchronous phase.
  await new Promise((resolve) => setTimeout(resolve, 25));
  phases.push({ name, ms: Number((process.hrtime.bigint() - t) / 1000000n), peakMB: status('VmHWM') });
  return result;
}

function canonical(value) {
  return JSON.stringify(value, (_k, v) => {
    if (v instanceof Map) return [...v.entries()];
    if (v instanceof Set) return [...v];
    return v;
  });
}

/** Snapshot of the synthetic knowledge base gen.js links to. */
function okfOptions() {
  const files = new Map();
  for (let i = 0; i < 150; i++) files.set(`docs/kb/a${i}.md`, { size: 1000 + i, hash: `h${i}` });
  return { isSubagentLog: false, snapshotFiles: files, bundleRoots: ['docs/kb'] };
}

/** Every extraction ingest runs on a transcript, in the order of writeClaudeDerived. */
async function extractAll(bundle, lines, record) {
  const lib = require(path.join(__dirname, 'dist', `${bundle}.js`));
  const parsers = await lib.getServerShellParsers();
  if (parsers.bash === null) throw new Error('bash grammar not loaded');
  const roots = [process.env.POC_ROOT || '/work/proj'];
  const steps = {
    stats: () => lib.extractClaudeStats(lines, '', false, new Map()),
    fileStats: () => lib.extractFileStatsByCategory(lines, roots, lib.DEFAULT_FILE_CATEGORIES),
    okf: () => lib.extractOkfDetail(lines, roots, parsers, okfOptions()),
    turns: () => lib.walkTurns(lines, false),
  };
  const hashes = {};
  for (const [name, fn] of Object.entries(steps)) {
    try {
      const json = canonical(await record(name, fn));
      hashes[name] = crypto.createHash('sha256').update(json).digest('hex').slice(0, 16);
    } catch (err) {
      hashes[name] = `ERROR ${err.message}`;
    }
  }
  return hashes;
}

async function connect() {
  const { Client } = require('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
}

/** Yields runs of raw JSON lines of about PART_BYTES. */
function* batches(disk, from = 0) {
  let batch = [];
  let bytes = 0;
  let first = from;
  let i = from;
  for (const json of disk.raw(from)) {
    if (bytes > 0 && bytes + json.length > PART_BYTES) {
      yield { first, count: batch.length, json: `[${batch.join(',')}]` };
      batch = [];
      bytes = 0;
      first = i;
    }
    batch.push(json);
    bytes += json.length;
    i += 1;
  }
  if (batch.length > 0) yield { first, count: batch.length, json: `[${batch.join(',')}]` };
}

async function store(client, kind, logId, disk, from = 0) {
  await client.query('BEGIN');
  if (from === 0) await client.query(`DELETE FROM log_${kind} WHERE log_id = $1`, [logId]);
  for (const b of batches(disk, from)) {
    if (kind === 'parts') {
      await client.query('INSERT INTO log_parts VALUES ($1, $2, $3, $4::jsonb)', [logId, b.first, b.count, b.json]);
    } else {
      await client.query(
        `INSERT INTO log_lines
         SELECT $1, $2::int + (ord - 1)::int, v FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(v, ord)`,
        [logId, b.first, b.json],
      );
    }
  }
  await client.query('COMMIT');
}

async function spool(lib, stream, writer) {
  const hash = crypto.createHash('sha256');
  let dropped = 0;
  let largest = 0;
  for await (const raw of readLines(stream, (c) => hash.update(c))) {
    largest = Math.max(largest, raw.length);
    const text = raw.toString('utf8').trim();
    if (!text) continue;
    try {
      writer.push(JSON.stringify(lib.stripBinaryPayloads(lib.stripNullChars(JSON.parse(text))).record));
    } catch {
      dropped += 1;
    }
  }
  return { sha256: hash.digest('hex').slice(0, 16), dropped, largestLineMB: +(largest / MB).toFixed(1) };
}

function extractInThread(bundle, file, ends) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { bundle, file, ends } });
    w.once('message', resolve);
    w.once('error', reject);
  });
}

async function run() {
  const [mode, file, ...rest] = process.argv.slice(2);
  const opt = (name, dflt) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : dflt);
  const kind = opt('--store', 'none');
  const thread = rest.includes('--thread');
  const lib = require('./dist/slim.js');
  const out = { mode, file: path.basename(file), store: kind, thread };
  const client = kind === 'none' ? null : await connect();
  const logId = Number(path.basename(file).match(/\d+/)?.[0] ?? 0);
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  out.idleMB = status('VmRSS');

  if (mode === 'today') {
    let text = await phase('read', () => fs.readFileSync(file).toString('utf8'));
    await phase('hash', () => crypto.createHash('sha256').update(text, 'utf8').digest('hex'));
    const parsed = await phase('parse', () => lib.parseNdjsonLinesTolerant(text).lines);
    const lines = await phase('strip', () => parsed.map((l) => lib.stripBinaryPayloads(l).record));
    if (client) {
      await phase('store', () =>
        client.query('INSERT INTO log_whole VALUES ($1, $2) ON CONFLICT (log_id) DO UPDATE SET body = excluded.body', [
          logId,
          JSON.stringify(lines),
        ]),
      );
    }
    out.hashes = await extractAll('asis', lines, phase);
    text = null;
  } else if (mode === 'reference') {
    const lines = [];
    for await (const raw of readLines(fs.createReadStream(file, { highWaterMark: MB }))) {
      const s = raw.toString('utf8').trim();
      if (s) lines.push(lib.stripBinaryPayloads(lib.stripNullChars(JSON.parse(s))).record);
    }
    out.hashes = await extractAll('asis', lines, phase);
  } else {
    const spoolFile = path.join(os.tmpdir(), `spool-${process.pid}`);
    const writer = new SpoolWriter(spoolFile);
    let from = 0;
    if (mode === 'append') {
      await phase('read-stored', async () => {
        const { rows } = await client.query('SELECT first_line FROM log_parts WHERE log_id = $1 ORDER BY 1', [logId]);
        for (const { first_line: first } of rows) {
          const part = await client.query('SELECT body::text AS t FROM log_parts WHERE log_id = $1 AND first_line = $2', [
            logId,
            first,
          ]);
          for (const line of JSON.parse(part.rows[0].t)) writer.push(JSON.stringify(line));
        }
      });
      from = writer.ends.length;
      for (let i = 0; i < 20; i++) {
        writer.push(JSON.stringify({ type: 'user', uuid: `add-${i}`, parentUuid: null, message: { content: `more ${i}` } }));
      }
    } else {
      const s = await phase('spool', () => spool(lib, fs.createReadStream(file, { highWaterMark: MB }), writer));
      Object.assign(out, s);
    }
    const ends = writer.close();
    out.lines = ends.length;
    out.spoolMB = Math.round(ends[ends.length - 1] / MB);
    const disk = new DiskLines(spoolFile, ends);
    if (client) await phase('store', () => store(client, kind, logId, disk, from));
    const bundle = mode === 'disklines' ? 'asis' : 'slim';
    if (thread) {
      const t = await phase('extract-thread', () => extractInThread(bundle, spoolFile, ends));
      out.hashes = t.hashes;
    } else {
      out.hashes = await extractAll(bundle, disk, phase);
      out.passes = disk.passes;
    }
    disk.close();
    fs.unlinkSync(spoolFile);
  }
  loop.disable();
  await client?.end();
  out.maxLoopDelayMs = Math.round(loop.max / 1e6);
  out.peakMB = Math.max(...phases.map((p) => p.peakMB));
  out.totalMs = phases.reduce((s, p) => s + p.ms, 0);
  out.phases = Object.fromEntries(phases.map((p) => [p.name, `${p.peakMB} MB / ${p.ms} ms`]));
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (isMainThread) {
  run().catch((err) => {
    process.stdout.write(`${JSON.stringify({ args: process.argv.slice(2), error: err.message, phases })}\n`);
    process.exit(1);
  });
} else {
  const { bundle, file, ends } = workerData;
  const disk = new DiskLines(file, ends);
  extractAll(bundle, disk, (_name, fn) => fn()).then((hashes) => {
    disk.close();
    parentPort.postMessage({ hashes });
  });
}
