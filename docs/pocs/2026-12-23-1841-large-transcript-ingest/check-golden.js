#!/usr/bin/env node
'use strict';

/**
 * Compares the unchanged extractors over an array with the patched ones over light lines, both in
 * memory and on disk, for every golden session of the repository. Exit code 1 on a difference.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { SpoolWriter, DiskLines } = require('./lines');
const { lightRecord } = require('./slim');

const asis = require('./dist/asis.js');
const slim = require('./dist/slim.js');
const GOLDEN = path.resolve(__dirname, '../../../tests/golden');

const text = (v) => JSON.stringify(v, (_k, x) => (x instanceof Map ? [...x.entries()] : x));

async function main() {
  const parsers = await asis.getServerShellParsers();
  let failed = 0;
  for (const dir of fs.readdirSync(GOLDEN)) {
    const file = path.join(GOLDEN, dir, 'session.jsonl');
    if (!fs.existsSync(file)) continue;
    const { lines } = asis.parseNdjsonLinesTolerant(fs.readFileSync(file, 'utf8'));
    const root = lines.find((l) => typeof l.cwd === 'string')?.cwd ?? '/work/proj';
    const run = (lib, view, sub) =>
      text([
        lib.extractClaudeStats(view, '', sub, new Map()),
        lib.extractFileStatsByCategory(view, [root], lib.DEFAULT_FILE_CATEGORIES),
        lib.extractOkfDetail(view, [root], parsers, { isSubagentLog: sub }),
        lib.walkTurns(view, sub),
      ]);
    const light = lines.map(lightRecord);
    const spool = new SpoolWriter(path.join(os.tmpdir(), `golden-${process.pid}`));
    for (const l of light) spool.push(JSON.stringify(l), l);
    const disk = new DiskLines(spool.file, spool.close(), spool.kinds);
    const ok = [false, true].every((sub) => {
      const expected = run(asis, lines, sub);
      return run(slim, light, sub) === expected && run(slim, disk, sub) === expected;
    });
    disk.close();
    fs.unlinkSync(spool.file);
    if (!ok) failed += 1;
    process.stdout.write(`${ok ? 'equal    ' : 'DIFFERENT'} ${dir} (${lines.length} lines)\n`);
  }
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
