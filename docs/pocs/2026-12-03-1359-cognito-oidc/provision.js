'use strict';
// Creates ONE throwaway Cognito user pool (+ domain, confidential client, test user) for the PoC.
// Every created id is written to state.json right after its create call, so teardown.js can
// delete exactly these resources and nothing else.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { aws, readState, writeState, NAME_PREFIX, TAG_KEY, TAG_VALUE, REGION } = require('./aws-cli');

const PORT = Number(process.env.POC_PORT || 5199);
const CALLBACK = `http://localhost:${PORT}/callback`;
const LOGOUT = `http://localhost:${PORT}/logged-out`;

try {
  const state = readState();
  if (state.poolId) {
    throw new Error(`state.json already holds pool ${state.poolId}; run teardown.js first`);
  }
  const suffix = crypto.randomBytes(4).toString('hex');
  const poolName = `${NAME_PREFIX}${suffix}`;

  const pool = aws([
    'cognito-idp', 'create-user-pool',
    '--pool-name', poolName,
    '--user-pool-tags', `${TAG_KEY}=${TAG_VALUE}`,
    '--admin-create-user-config', 'AllowAdminCreateUserOnly=true',
    '--username-attributes', 'email',
  ]).UserPool;
  Object.assign(state, { poolId: pool.Id, poolName, region: REGION, createdAt: new Date().toISOString() });
  writeState(state);
  process.stderr.write(`created pool ${pool.Id} (${poolName})\n`);

  // CreateUserPool rejects dots in custom attribute names; the Portal pools have them
  // (custom:user.mail), so check whether AddCustomAttributes accepts them. Fall back to '_'.
  const attrs = ['user.mail', 'user.givenname', 'user.surname'];
  const attrArgs = (names) => ['cognito-idp', 'add-custom-attributes', '--user-pool-id', pool.Id, '--custom-attributes',
    ...names.map((n) => `Name=${n},AttributeDataType=String,Mutable=true`)];
  let sep = '.';
  try {
    aws(attrArgs(attrs));
  } catch (e) {
    process.stderr.write(`add-custom-attributes with dots refused: ${String(e.stderr || e.message).split('\n').find(Boolean)}\n`);
    sep = '_';
    aws(attrArgs(attrs.map((n) => n.replace('.', '_'))));
  }
  state.attrSeparator = sep;
  writeState(state);
  process.stderr.write(`custom attributes use separator '${sep}'\n`);

  const domain = poolName;
  aws(['cognito-idp', 'create-user-pool-domain', '--domain', domain, '--user-pool-id', pool.Id]);
  state.domain = domain;
  writeState(state);
  process.stderr.write(`created domain ${domain}\n`);

  const client = aws([
    'cognito-idp', 'create-user-pool-client',
    '--user-pool-id', pool.Id,
    '--client-name', `${poolName}-client`,
    '--generate-secret',
    '--allowed-o-auth-flows-user-pool-client',
    '--allowed-o-auth-flows', 'code',
    '--allowed-o-auth-scopes', 'openid', 'email', 'profile',
    '--supported-identity-providers', 'COGNITO',
    '--callback-urls', CALLBACK,
    '--logout-urls', LOGOUT,
  ]).UserPoolClient;
  state.clientId = client.ClientId;
  writeState(state);
  process.stderr.write(`created client ${client.ClientId}\n`);

  const email = `poc.user.${suffix}@example.com`;
  const password = `Poc-${crypto.randomBytes(12).toString('base64url')}-9a`;
  aws([
    'cognito-idp', 'admin-create-user',
    '--user-pool-id', pool.Id,
    '--username', email,
    '--message-action', 'SUPPRESS',
    '--user-attributes',
    `Name=email,Value=${email}`,
    'Name=email_verified,Value=true',
    `Name=custom:user${sep}mail,Value=POC.User.${suffix}@Example.com`,
    `Name=custom:user${sep}givenname,Value=Poc`,
    `Name=custom:user${sep}surname,Value=User`,
  ]);
  aws(['cognito-idp', 'admin-set-user-password', '--user-pool-id', pool.Id, '--username', email, '--password', password, '--permanent']);
  state.testUser = email;
  writeState(state);

  const env = [
    `COGNITO_ISSUER=https://cognito-idp.${REGION}.amazonaws.com/${pool.Id}`,
    `COGNITO_DOMAIN=https://${domain}.auth.${REGION}.amazoncognito.com`,
    `COGNITO_CLIENT_ID=${client.ClientId}`,
    `COGNITO_CLIENT_SECRET=${client.ClientSecret}`,
    `COGNITO_REDIRECT_URI=${CALLBACK}`,
    `COGNITO_LOGOUT_URI=${LOGOUT}`,
    `POC_PORT=${PORT}`,
    `POC_USER=${email}`,
    `POC_PASSWORD=${password}`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(__dirname, '.env'), env, 'utf8');
  process.stderr.write('wrote .env; next: node login.js\n');
  process.exit(0);
} catch (err) {
  process.stderr.write(`provision error: ${err.message}\n${err.stderr || ''}\n`);
  process.exit(1);
}
