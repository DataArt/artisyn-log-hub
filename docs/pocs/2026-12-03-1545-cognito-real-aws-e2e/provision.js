'use strict';
// Creates ONE throwaway Cognito user pool for the real-AWS acceptance run of AUTH_MODE=cognito-oauth:
// hosted-UI domain, a confidential client whose callback / sign-out URLs point at a Log Hub stand on
// http://localhost:<port>, and three users (admin, user, outsider). Every created id is written to
// state.json right after its create call, so teardown.js deletes exactly these and nothing else.
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { aws, readState, writeState, ENV_FILE, NAME_PREFIX, TAG_KEY, TAG_VALUE, REGION } = require('./aws-cli');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function password() {
  return `E2e-${crypto.randomBytes(12).toString('base64url')}-9a`;
}

async function main() {
  const state = readState();
  if (state.poolId) {
    throw new Error(`state.json already holds pool ${state.poolId}; run teardown.js first`);
  }
  const port = Number(process.env.E2E_PORT || (await freePort()));
  const base = `http://localhost:${port}`;
  const callback = `${base}/api/v1/auth/cognito/callback`;
  const logout = `${base}/`;
  const suffix = crypto.randomBytes(4).toString('hex');
  const poolName = `${NAME_PREFIX}${suffix}`;

  const pool = aws([
    'cognito-idp', 'create-user-pool',
    '--pool-name', poolName,
    '--user-pool-tags', `${TAG_KEY}=${TAG_VALUE}`,
    '--admin-create-user-config', 'AllowAdminCreateUserOnly=true',
    '--username-attributes', 'email',
    '--schema', 'Name=user_mail,AttributeDataType=String,Mutable=true',
  ]).UserPool;
  Object.assign(state, { poolId: pool.Id, poolName, region: REGION, port, createdAt: new Date().toISOString() });
  writeState(state);
  process.stderr.write(`created pool ${pool.Id} (${poolName})\n`);

  aws(['cognito-idp', 'create-user-pool-domain', '--domain', poolName, '--user-pool-id', pool.Id]);
  state.domain = poolName;
  writeState(state);
  process.stderr.write(`created domain ${poolName}\n`);

  const client = aws([
    'cognito-idp', 'create-user-pool-client',
    '--user-pool-id', pool.Id,
    '--client-name', `${poolName}-client`,
    '--generate-secret',
    '--allowed-o-auth-flows-user-pool-client',
    '--allowed-o-auth-flows', 'code',
    '--allowed-o-auth-scopes', 'openid', 'email', 'profile',
    '--supported-identity-providers', 'COGNITO',
    '--callback-urls', callback,
    '--logout-urls', logout,
  ]).UserPoolClient;
  state.clientId = client.ClientId;
  writeState(state);
  process.stderr.write(`created client ${client.ClientId}\n`);

  // admin: no custom claim (email fallback), no name -> display_name stays null, becomes admin.
  // user: mixed-case custom:user_mail (the configured email claim) + name -> lower-cased email,
  //       display_name from `name` (the pool cannot hold dotted custom:user.givenname attributes).
  // outsider: email domain outside ALLOWED_EMAIL_DOMAINS -> refused with oauthError=domain.
  const users = {
    admin: { email: `admin.${suffix}@example.com`, attrs: [] },
    user: {
      email: `user.${suffix}@example.com`,
      attrs: [`Name=custom:user_mail,Value=Real.User.${suffix}@Example.COM`, 'Name=name,Value=Real E2e User'],
    },
    outsider: { email: `outsider.${suffix}@example.org`, attrs: [] },
  };
  state.users = [];
  const env = [
    `COGNITO_ISSUER=https://cognito-idp.${REGION}.amazonaws.com/${pool.Id}`,
    `COGNITO_DOMAIN=https://${poolName}.auth.${REGION}.amazoncognito.com`,
    `COGNITO_CLIENT_ID=${client.ClientId}`,
    `COGNITO_CLIENT_SECRET=${client.ClientSecret}`,
    `COGNITO_REDIRECT_URI=${callback}`,
    `COGNITO_LOGOUT_URI=${logout}`,
    `E2E_PORT=${port}`,
    `E2E_SUFFIX=${suffix}`,
  ];
  for (const [role, u] of Object.entries(users)) {
    const pw = password();
    aws([
      'cognito-idp', 'admin-create-user',
      '--user-pool-id', pool.Id,
      '--username', u.email,
      '--message-action', 'SUPPRESS',
      '--user-attributes', `Name=email,Value=${u.email}`, 'Name=email_verified,Value=true', ...u.attrs,
    ]);
    aws(['cognito-idp', 'admin-set-user-password', '--user-pool-id', pool.Id, '--username', u.email, '--password', pw, '--permanent']);
    state.users.push(u.email);
    writeState(state);
    env.push(`E2E_${role.toUpperCase()}_EMAIL=${u.email}`, `E2E_${role.toUpperCase()}_PASSWORD=${pw}`);
  }
  fs.writeFileSync(ENV_FILE, `${env.join('\n')}\n`, 'utf8');
  process.stderr.write('wrote .env; next: node run.mjs\n');
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`provision error: ${err.message}\n${err.stderr || ''}\n`);
    process.exit(1);
  },
);
