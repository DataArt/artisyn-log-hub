'use strict';
// Deletes ONLY what state.json records: the stand schema (if run.mjs crashed before dropping it)
// and the Cognito pool created by provision.js, after checking the pool's id, name prefix, tag and
// domain. Takes no ids from the command line on purpose.
const fs = require('fs');
const { aws, readState, writeState, STATE_FILE, ENV_FILE, NAME_PREFIX, TAG_KEY, TAG_VALUE } = require('./aws-cli');

const SCHEMA_RE = /^scn_e_[0-9a-f]{8}$/;

async function dropLeftoverSchema(state) {
  if (!state.schema) return;
  if (!SCHEMA_RE.test(state.schema)) throw new Error(`state.json schema "${state.schema}" is not a scn_e_* stand schema; refusing`);
  const pg = require('pg');
  const client = new pg.Client({ connectionString: state.databaseUrl });
  await client.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS "${state.schema}" CASCADE`);
  } finally {
    await client.end();
  }
  process.stderr.write(`dropped leftover schema ${state.schema}\n`);
  delete state.schema;
  writeState(state);
}

async function main() {
  const state = readState();
  await dropLeftoverSchema(state);
  if (!state.poolId) {
    process.stderr.write('state.json has no pool: nothing to delete\n');
    return;
  }
  const pool = aws(['cognito-idp', 'describe-user-pool', '--user-pool-id', state.poolId]).UserPool;
  const tagOk = pool.UserPoolTags && pool.UserPoolTags[TAG_KEY] === TAG_VALUE;
  if (pool.Id !== state.poolId || pool.Name !== state.poolName || !pool.Name.startsWith(NAME_PREFIX) || !tagOk) {
    throw new Error(`pool ${state.poolId} does not look like the e2e pool (name ${pool.Name}, tag ok: ${tagOk}); refusing to delete`);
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
  process.stderr.write(`deleted pool ${state.poolId} (${state.poolName}) with its client and users\n`);
  fs.rmSync(STATE_FILE);
  fs.rmSync(ENV_FILE, { force: true });
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`teardown error: ${err.message}\n${err.stderr || ''}\n`);
    process.exit(1);
  },
);
