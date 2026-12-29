#!/usr/bin/env node
// Which profiling findings of an installation are new since the last look.
// Usage: node new-findings.js <installation> [--save]
//   Reads  tmp/perf-findings/<installation>.findings.json  output of server/profiling/aggregate-findings.cjs
//   State  tmp/perf-findings/<installation>.json           the fingerprints already reported
// Without --save it only prints JSON: { lastLook, total, new: Finding[], seenAgain }.
// With --save it stores the same findings as reported, so nothing that came in between is lost.
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(__dirname, '../../../../tmp/perf-findings');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

try {
  const args = process.argv.slice(2);
  const save = args.includes('--save');
  const [installation, ...rest] = args.filter(arg => arg !== '--save');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(installation ?? '') || rest.length > 0) {
    throw new Error('usage: node new-findings.js <installation: lower-case letters, digits, "-"> [--save]');
  }

  const findings = readJson(path.join(DIR, `${installation}.findings.json`));
  if (!Array.isArray(findings)) throw new Error('the findings file is not a list');
  const stateFile = path.join(DIR, `${installation}.json`);
  // A broken state file is an error: starting anew would report everything again.
  const state = fs.existsSync(stateFile) ? readJson(stateFile) : { lastLook: null, reported: {} };

  // Fingerprints stay in the state after the 14 days of the files, so an old finding is never new again.
  const known = finding => Object.hasOwn(state.reported, finding.fingerprint);
  const result = {
    lastLook: state.lastLook,
    total: findings.length,
    new: findings.filter(finding => !known(finding)),
    seenAgain: findings.filter(finding => known(finding) && finding.lastSeen > state.reported[finding.fingerprint]).length,
  };

  if (save) {
    const reported = { ...state.reported };
    for (const { fingerprint, lastSeen } of findings) reported[fingerprint] = lastSeen;
    fs.writeFileSync(stateFile, `${JSON.stringify({ lastLook: new Date().toISOString(), reported }, null, 2)}\n`, 'utf8');
    process.stdout.write(`saved: ${result.new.length} new, ${Object.keys(reported).length} known\n`);
  } else {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
  process.exitCode = 0;
} catch (err) {
  process.stderr.write(`new-findings error: ${err.message}\n`);
  process.exitCode = 1;
}
