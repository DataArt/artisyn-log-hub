'use strict';
// Shared helpers: run the AWS CLI with the PoC profile and keep state.json.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const STATE_FILE = path.join(__dirname, 'state.json');
const PROFILE = process.env.AWS_POC_PROFILE || 'loghub-poc';
const REGION = process.env.AWS_POC_REGION || 'us-east-1';
const NAME_PREFIX = 'loghub-poc-';
const TAG_KEY = 'created-by';
const TAG_VALUE = 'loghub-cognito-oidc-poc';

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

module.exports = { aws, readState, writeState, STATE_FILE, NAME_PREFIX, TAG_KEY, TAG_VALUE, REGION };
