'use strict';
// Shared helpers: run the AWS CLI with the e2e profile and keep state.json.
// Name prefix and tag differ from the earlier cognito-oidc PoC on purpose, so the teardown of one
// can never match a pool of the other.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const STATE_FILE = path.join(__dirname, 'state.json');
const ENV_FILE = path.join(__dirname, '.env');
const PROFILE = process.env.AWS_POC_PROFILE || 'loghub-poc';
const REGION = process.env.AWS_POC_REGION || 'us-east-1';
const NAME_PREFIX = 'loghub-e2e-';
const TAG_KEY = 'created-by';
const TAG_VALUE = 'loghub-cognito-real-aws-e2e';

function aws(args) {
  const out = execFileSync('aws', [...args, '--profile', PROFILE, '--region', REGION, '--output', 'json'], {
    encoding: 'utf8',
    timeout: 60000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return out ? JSON.parse(out) : {};
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function readEnvFile() {
  const env = {};
  let text = '';
  try {
    text = fs.readFileSync(ENV_FILE, 'utf8');
  } catch {
    return env;
  }
  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) env[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return env;
}

module.exports = {
  aws, readState, writeState, readEnvFile, STATE_FILE, ENV_FILE, NAME_PREFIX, TAG_KEY, TAG_VALUE, REGION,
};
