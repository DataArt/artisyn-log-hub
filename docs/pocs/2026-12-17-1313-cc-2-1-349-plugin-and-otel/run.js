'use strict';
// Orchestrates the PoC containers.
//   node run.js build <cc-version>
//   node run.js plugin <cc-version>
//   node run.js otel <cc-version> <name> <fault-plan> [timeout-seconds]
// Results land in runs/<cc-version>/ (gitignored).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HERE = __dirname;

function docker(args) {
  const res = spawnSync('docker', args, { stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`docker ${args[0]} failed with ${res.status}`);
}

function imageTag(version) {
  return `poc-cc-plugin-otel:${version}`;
}

function runContainer(version, outName, expArgs) {
  const creds = path.join(os.homedir(), '.claude', '.credentials.json');
  if (!fs.existsSync(creds)) throw new Error('no Claude credentials file in the home directory');
  const out = path.join(HERE, 'runs', version, outName);
  fs.mkdirSync(out, { recursive: true });
  docker([
    'run', '--rm',
    '-v', `${creds}:/seed/credentials.json:ro`,
    '-v', `${path.join(HERE, 'sample-repo')}:/seed/sample-repo:ro`,
    '-v', `${out}:/out`,
    imageTag(version), ...expArgs,
  ]);
  return out;
}

try {
  const [cmd, version, ...rest] = process.argv.slice(2);
  if (!cmd || !version) throw new Error('usage: node run.js build|plugin|otel <cc-version> ...');
  if (cmd === 'build') {
    docker(['build', '--build-arg', `CC_VERSION=${version}`, '-t', imageTag(version), path.join(HERE, 'image')]);
  } else if (cmd === 'plugin' || cmd === 'plugin-tty') {
    process.stdout.write(runContainer(version, cmd, [cmd]) + '\n');
  } else if (cmd === 'otel') {
    const [name, plan, timeout] = rest;
    if (!name) throw new Error('otel needs <name> <fault-plan>');
    process.stdout.write(runContainer(version, name, ['otel', name, plan || '', timeout || '180']) + '\n');
  } else {
    throw new Error(`unknown command ${cmd}`);
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`run.js: ${err.message}\n`);
  process.exit(1);
}
