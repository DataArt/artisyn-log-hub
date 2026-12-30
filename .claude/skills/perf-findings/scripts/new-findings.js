#!/usr/bin/env node
// Which profiling findings of an installation are new since the last look, and what was already
// decided about them.
// Usage: node new-findings.js <installation> [--save]
//   Reads  tmp/perf-findings/<installation>.findings.json  output of server/profiling/aggregate-findings.cjs
//          docs/knowledgebase/profiling-findings-register.md  the decisions, one table per unit
//   State  tmp/perf-findings/<installation>.json           the fingerprints already reported
// Without --save it only prints JSON:
//   { lastLook, total, undecided: Finding[], decided: (Finding & { decision, reason })[],
//     fixedSeenAgain: (Finding & { decision, reason })[], seenAgain }
//   undecided and decided are the new findings; fixedSeenAgain were reported before, are marked
//   `fixed` in the register and were seen since the last look.
// With --save it stores the same findings as reported, so nothing that came in between is lost.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');
const DIR = path.join(ROOT, 'tmp', 'perf-findings');
const REGISTER = path.join(ROOT, 'docs', 'knowledgebase', 'profiling-findings-register.md');
const DECISIONS = ['open', 'fixed', 'kept', 'false'];

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

/** The decisions of the register by `<unit>|<detail>`. A row it cannot read is an error. */
function readRegister() {
  const decisions = new Map();
  let unit = null;
  for (const line of fs.readFileSync(REGISTER, 'utf8').split(/\r?\n/)) {
    const heading = /^(#+) (.+)$/.exec(line);
    if (heading) unit = heading[1] === '###' ? heading[2].trim() : null;
    if (unit === null || !line.startsWith('|') || /^\|(-|\s*Decision\s*\|)/.test(line)) continue;
    const [, decision, details, reason] = line.split('|').map(cell => cell.trim());
    const names = [...(details ?? '').matchAll(/`([^`]+)`/g)].map(match => match[1]);
    if (!DECISIONS.includes(decision) || names.length === 0 || !reason) {
      throw new Error(`the register has a row that cannot be read, under "${unit}": ${line}`);
    }
    for (const name of names) {
      const key = `${unit}|${name}`;
      if (decisions.has(key)) throw new Error(`the register decides twice: ${key}`);
      decisions.set(key, { decision, reason });
    }
  }
  if (decisions.size === 0) throw new Error('the register has no decisions');
  return decisions;
}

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
  const isNew = findings.filter(finding => !known(finding));

  if (save) {
    const reported = { ...state.reported };
    for (const { fingerprint, lastSeen } of findings) reported[fingerprint] = lastSeen;
    fs.writeFileSync(stateFile, `${JSON.stringify({ lastLook: new Date().toISOString(), reported }, null, 2)}\n`, 'utf8');
    process.stdout.write(`saved: ${isNew.length} new, ${Object.keys(reported).length} known\n`);
  } else {
    const register = readRegister();
    const decisionOf = finding => register.get(`${finding.unit}|${finding.detail}`);
    const withDecision = finding => ({ ...finding, ...decisionOf(finding) });
    const seenAgain = findings.filter(finding => known(finding) && finding.lastSeen > state.reported[finding.fingerprint]);
    const result = {
      lastLook: state.lastLook,
      total: findings.length,
      undecided: isNew.filter(finding => !decisionOf(finding)),
      decided: isNew.filter(decisionOf).map(withDecision),
      fixedSeenAgain: seenAgain.filter(finding => decisionOf(finding)?.decision === 'fixed').map(withDecision),
      seenAgain: seenAgain.length,
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
  process.exitCode = 0;
} catch (err) {
  process.stderr.write(`new-findings error: ${err.message}\n`);
  process.exitCode = 1;
}
