'use strict';
// Deletes ONLY the resources recorded in state.json by provision.js, after checking that the pool
// still carries the PoC name prefix and tag. Takes no ids from the command line on purpose.
const fs = require('fs');
const path = require('path');
const { aws, readState, writeState, STATE_FILE, NAME_PREFIX, TAG_KEY, TAG_VALUE } = require('./aws-cli');

try {
  const state = readState();
  if (!state.poolId) {
    process.stderr.write('state.json has no pool: nothing to delete\n');
    process.exit(0);
  }
  const pool = aws(['cognito-idp', 'describe-user-pool', '--user-pool-id', state.poolId]).UserPool;
  const tagOk = pool.UserPoolTags && pool.UserPoolTags[TAG_KEY] === TAG_VALUE;
  if (pool.Id !== state.poolId || pool.Name !== state.poolName || !pool.Name.startsWith(NAME_PREFIX) || !tagOk) {
    throw new Error(`pool ${state.poolId} does not look like the PoC pool (name ${pool.Name}, tag ok: ${tagOk}); refusing to delete`);
  }
  if (state.domain) {
    if (pool.Domain !== state.domain) {
      throw new Error(`pool domain is ${pool.Domain}, state says ${state.domain}; refusing to delete`);
    }
    aws(['cognito-idp', 'delete-user-pool-domain', '--domain', state.domain, '--user-pool-id', state.poolId]);
    process.stderr.write(`deleted domain ${state.domain}\n`);
    delete state.domain;
    writeState(state);
  }
  aws(['cognito-idp', 'delete-user-pool', '--user-pool-id', state.poolId]);
  process.stderr.write(`deleted pool ${state.poolId} (${state.poolName}) with its client and user\n`);
  fs.rmSync(STATE_FILE);
  fs.rmSync(path.join(__dirname, '.env'), { force: true });
  process.exit(0);
} catch (err) {
  process.stderr.write(`teardown error: ${err.message}\n${err.stderr || ''}\n`);
  process.exit(1);
}
