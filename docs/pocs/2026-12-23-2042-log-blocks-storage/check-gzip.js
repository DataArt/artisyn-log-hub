#!/usr/bin/env node
'use strict';

/**
 * Is a gzip answer joined from per-block deflate segments one valid stream with the right bytes?
 *   node check-gzip.js <file.jsonl> [out.gz]
 */

const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');
const { segment, joinGzip } = require('./join');

const BLOCK = 4 * 1024 * 1024;
const lines = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ms = (t) => Math.round(Number(process.hrtime.bigint() - t) / 1e6);

const blocks = [];
let batch = [];
let size = 0;
for (const l of lines) {
  if (size > 0 && size + l.length > BLOCK) {
    blocks.push(batch.join(', '));
    batch = [];
    size = 0;
  }
  batch.push(l);
  size += l.length;
}
blocks.push(batch.join(', '));
const whole = Buffer.from(`[${lines.join(', ')}]`);

let t = process.hrtime.bigint();
const plain = zlib.gzipSync(whole, { level: 6 });
const wholeMs = ms(t);
t = process.hrtime.bigint();
const segments = blocks.map(segment);
const segmentsMs = ms(t);
t = process.hrtime.bigint();
const joined = Buffer.concat([...joinGzip(segments)]);
const joinMs = ms(t);
// gunzip checks the crc and the length of the trailer; the member count is checked by re-reading.
const back = zlib.gunzipSync(joined);
const members = joined.indexOf(Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]), 1) === -1 ? 1 : 'more';
if (process.argv[3]) fs.writeFileSync(process.argv[3], joined);
process.stdout.write(
  `${JSON.stringify({ blocks: blocks.length, equal: sha(back) === sha(whole), members, wholeGz: plain.length, joinedGz: joined.length, wholeMs, segmentsMs, joinMs, sha: sha(whole) })}\n`,
);
