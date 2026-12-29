'use strict';
/**
 * Merges the finding files of all days and workers into one finding per fingerprint.
 * CLI: `node aggregate-findings.cjs <perf dir>` prints `Finding[]` as JSON.
 *
 * Requires nothing but Node, not even its neighbours: it is also run alone on a copied folder.
 * Rules: docs/knowledgebase/algorithms/profiling-findings.md.
 */
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const CHUNK_BYTES = 1 << 20;
const FINDINGS_FILE = /^findings-.+\.jsonl$/;

/** Null for a line cut by a crash and for one without the fields the merge needs. */
function parseLine(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object') return null;
  const { fingerprint, rule, unit, detail, count, example } = value;
  if (![fingerprint, rule, unit, detail].every((field) => typeof field === 'string' && field !== '')) return null;
  const time = typeof value.time === 'string' ? Date.parse(value.time) : NaN;
  if (Number.isNaN(time) || !Number.isInteger(count) || count < 1) return null;
  const hasExample = example !== null && typeof example === 'object' && !Array.isArray(example);
  return { fingerprint, rule, unit, detail, time, count, example: hasExample ? example : null };
}

/** The merged findings, last seen first. The example is the newest one. */
function mergeFindings(lines) {
  const merged = new Map();
  for (const line of lines) {
    const seen = parseLine(line);
    if (seen === null) continue;
    let finding = merged.get(seen.fingerprint);
    if (finding === undefined) {
      const { fingerprint, rule, unit, detail, time } = seen;
      finding = { fingerprint, rule, unit, detail, first: time, last: time, count: 0, example: null, exampleTime: -Infinity };
      merged.set(fingerprint, finding);
    }
    finding.first = Math.min(finding.first, seen.time);
    finding.last = Math.max(finding.last, seen.time);
    finding.count += seen.count;
    if (seen.example !== null && seen.time > finding.exampleTime) {
      finding.example = seen.example;
      finding.exampleTime = seen.time;
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.last - a.last || (a.fingerprint < b.fingerprint ? -1 : 1))
    .map(({ fingerprint, rule, unit, detail, first, last, count, example }) => ({
      fingerprint,
      rule,
      unit,
      detail,
      firstSeen: new Date(first).toISOString(),
      lastSeen: new Date(last).toISOString(),
      count,
      example,
    }));
}

/** The result of `read`, or `fallback` when the file or folder is not there (any more). */
function ifExists(read, fallback) {
  try {
    return read();
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

/** Line by line: two weeks of files need not fit in memory. */
function* linesOf(file) {
  // The retention may remove the file after the folder was listed.
  const fd = ifExists(() => fs.openSync(file, 'r'), null);
  if (fd === null) return;
  try {
    const decoder = new StringDecoder('utf8');
    const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
    let rest = '';
    for (let got = fs.readSync(fd, chunk); got > 0; got = fs.readSync(fd, chunk)) {
      const lines = (rest + decoder.write(chunk.subarray(0, got))).split('\n');
      rest = lines.pop();
      yield* lines;
    }
    yield rest;
  } finally {
    fs.closeSync(fd);
  }
}

function* linesIn(dir) {
  const names = ifExists(() => fs.readdirSync(dir), []);
  for (const name of names.filter((entry) => FINDINGS_FILE.test(entry)).sort()) {
    yield* linesOf(path.join(dir, name));
  }
}

const readFindings = (dir) => mergeFindings(linesIn(dir));

module.exports = { mergeFindings, readFindings };

if (require.main === module) {
  const dir = process.argv[2];
  if (dir) {
    process.stdout.write(`${JSON.stringify(readFindings(dir), null, 2)}\n`);
  } else {
    process.stderr.write('Usage: node aggregate-findings.cjs <perf dir>\n');
    process.exitCode = 1;
  }
}
