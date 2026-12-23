#!/usr/bin/env node
'use strict';

/**
 * PostgreSQL side of the block storage (DATABASE_URL; tables are recreated).
 *   node pg.js checksum <file.jsonl>          canonical checksum and length survive jsonb; its cost
 *   node pg.js load <file.jsonl>              stores the file as one jsonb value (id 1)
 *   node pg.js read-text | read-cursor        reads that value whole / through a cursor
 *   node pg.js disk <file.jsonl> <asc|desc> <bodies> <vacuum every n, 0 = never>
 *       old bodies with gzip copies move to blocks; prints the peak size of the database
 */

const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');
const { Client } = require('pg');
const { canonical } = require('./canon');

const MB = 1024 * 1024;
const BLOCK = 4 * MB;
const [mode, a1, a2, a3, a4] = process.argv.slice(2);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const readLines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);

const DDL = `DROP TABLE IF EXISTS blocks; DROP TABLE IF EXISTS bodies;
  CREATE TABLE bodies(id serial primary key, body jsonb, gz bytea, rev bigserial);
  ALTER TABLE bodies ALTER COLUMN gz SET STORAGE EXTERNAL;
  CREATE TABLE blocks(body_id int, no int, checksum text, lines int, body jsonb not null, gz bytea, primary key(body_id, no));
  ALTER TABLE blocks ALTER COLUMN gz SET STORAGE EXTERNAL;`;

/** Moves one old value to blocks in the open transaction, through a cursor. */
async function move(db, id, withGz) {
  await db.query(`DECLARE c NO SCROLL CURSOR FOR SELECT e::text AS t FROM bodies, jsonb_array_elements(body) e WHERE id = ${Number(id)}`);
  let batch = [];
  let size = 0;
  let no = 0;
  const flush = async () => {
    const json = `[${batch.join(',')}]`;
    const gz = withGz ? zlib.gzipSync(json, { level: 6 }) : null;
    await db.query('INSERT INTO blocks VALUES ($1, $2, $3, $4, $5::jsonb, $6)', [id, no++, sha(json), batch.length, json, gz]);
    batch = [];
    size = 0;
  };
  for (;;) {
    const { rows } = await db.query('FETCH 50 FROM c');
    if (rows.length === 0) break;
    for (const { t } of rows) {
      const json = canonical(JSON.parse(t));
      if (size > 0 && size + json.length > BLOCK) await flush();
      batch.push(json);
      size += json.length;
    }
  }
  if (batch.length > 0) await flush();
  await db.query('CLOSE c');
  await db.query('UPDATE bodies SET body = NULL, gz = NULL WHERE id = $1', [id]);
  return no;
}

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const out = { mode };
  if (mode === 'checksum') {
    const recs = readLines(a1).map((l) => JSON.parse(l));
    let t = now();
    const plain = recs.map((r) => JSON.stringify(r));
    out.stringifyMs = Math.round(now() - t);
    t = now();
    const canon = recs.map(canonical);
    out.canonicalMs = Math.round(now() - t);
    out.sameLength = plain.every((p, i) => p.length === canon[i].length);
    let same = 0;
    let plainSame = 0;
    for (let i = 0; i < recs.length; i += 500) {
      const { rows } = await db.query('SELECT e::text AS t FROM jsonb_array_elements($1::jsonb) e', [`[${plain.slice(i, i + 500).join(',')}]`]);
      rows.forEach((r, k) => {
        const back = JSON.parse(r.t);
        if (canonical(back) === canon[i + k]) same += 1;
        if (JSON.stringify(back) === plain[i + k]) plainSame += 1;
      });
    }
    Object.assign(out, { lines: recs.length, canonicalSurvives: same, plainSurvives: plainSame });
  } else if (mode === 'load') {
    await db.query(DDL);
    await db.query('INSERT INTO bodies(body) VALUES ($1::jsonb)', [`[${readLines(a1).join(',')}]`]);
    await db.query('CHECKPOINT');
  } else if (mode === 'read-text') {
    const { rows } = await db.query('SELECT body::text AS t FROM bodies WHERE id = 1');
    out.chars = rows[0].t.length;
  } else if (mode === 'read-cursor') {
    const t = now();
    await db.query('BEGIN');
    out.blocks = await move(db, 1, false);
    await db.query('ROLLBACK');
    out.ms = Math.round(now() - t);
  } else if (mode === 'disk') {
    const n = Number(a3);
    const every = Number(a4);
    await db.query(DDL);
    const lines = readLines(a1);
    const body = (i) => `[${Array.from({ length: 400 }, (_v, k) => lines[(i * 37 + k) % lines.length]).join(',')}]`;
    const put = async (i, id) => {
      const json = body(i);
      const gz = zlib.gzipSync(json, { level: 6 });
      if (id) await db.query("UPDATE bodies SET body = $1::jsonb, gz = $2, rev = nextval('bodies_rev_seq') WHERE id = $3", [json, gz, id]);
      else await db.query('INSERT INTO bodies(body, gz) VALUES ($1::jsonb, $2)', [json, gz]);
    };
    for (let i = 0; i < n; i++) await put(i);
    // A real table has been rewritten in places: a third of the rows, after a vacuum.
    for (let i = 0; i < n / 3; i++) await put(i + n, 1 + ((i * 7) % n));
    await db.query('VACUUM bodies');
    const sizes = async () => {
      const { rows } = await db.query("SELECT pg_total_relation_size('bodies')::float8 AS old, pg_total_relation_size('blocks')::float8 AS new");
      return { old: Math.round(rows[0].old / MB), new: Math.round(rows[0].new / MB) };
    };
    out.start = await sizes();
    out.peakMB = 0;
    const { rows } = await db.query(`SELECT id FROM bodies ORDER BY rev ${a2 === 'desc' ? 'DESC' : 'ASC'}`);
    const t = now();
    let vac = 0;
    for (let i = 0; i < rows.length; i++) {
      await db.query('BEGIN');
      await move(db, rows[i].id, true);
      await db.query('COMMIT');
      const s = await sizes();
      out.peakMB = Math.max(out.peakMB, s.old + s.new);
      if (i === Math.floor(rows.length / 2)) out.half = s;
      if (every > 0 && (i + 1) % every === 0) {
        const v = now();
        await db.query('VACUUM bodies');
        vac += now() - v;
      }
    }
    await db.query('VACUUM bodies');
    out.end = await sizes();
    out.ms = Math.round(now() - t);
    out.vacuumMs = Math.round(vac);
  }
  out.nodePeakMB = Math.round(process.resourceUsage().maxRSS / 1024);
  process.stdout.write(`${JSON.stringify(out)}\n`);
  await db.end();
}

main().catch((err) => {
  process.stdout.write(`${JSON.stringify({ mode, error: err.message })}\n`);
  process.exit(1);
});
