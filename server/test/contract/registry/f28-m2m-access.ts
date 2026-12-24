// F28, the rules that belong to no single M2M route: the order in which calls are refused, which
// credentials open which routes, and a change without its log record. The first refusal, 404
// `m2m_not_configured`, needs a server without a token and is checked by scenario @S-M2M-01.
import {
  CONTRACT_KEY_FAIL_LIMIT,
  CONTRACT_M2M_TOKEN,
  CONTRACT_M2M_TOKEN_ID,
} from '../fixtures/m2m-token';
import type { ArrangeSpec, CallCase, RouteKey, SqlArg } from '../types';
import {
  M2M_HEADERS,
  WRONG_M2M_TOKEN,
  failedCall,
  refusedCall,
} from './f28-m2m-calls';

const JSON_TYPE = { 'Content-Type': 'application/json' };

/** Not JSON: a server that parses it answers 400. */
const BROKEN_BODY = '{"email": ';

const M2M_OFF: ArrangeSpec = {
  sql: `INSERT INTO server_settings (key, value) VALUES ('m2m', '{"enabled": false}')`,
};

/** The log accepts records of failed calls only, so no change can be recorded. */
const LOG_REFUSES_CHANGES: ArrangeSpec = {
  sql: `ALTER TABLE m2m_log ADD CONSTRAINT contract_refuses_changes
          CHECK (kind <> 'call' OR error_code IS NOT NULL) NOT VALID`,
  undo: 'ALTER TABLE m2m_log DROP CONSTRAINT contract_refuses_changes',
};

/** The M2M token in every place another route reads a credential from. */
const M2M_TOKEN_EVERYWHERE = {
  ...M2M_HEADERS,
  'X-API-Key': CONTRACT_M2M_TOKEN,
  Authorization: `Bearer ${CONTRACT_M2M_TOKEN}`,
};

/** The M2M token opens nothing outside the M2M API. Nothing is written, `m2m_log` included. */
function refusedElsewhere(
  id: string,
  route: RouteKey,
  params: Record<string, SqlArg> = {},
): CallCase {
  return {
    id,
    route,
    actor: 'anon',
    headers: M2M_TOKEN_EVERYWHERE,
    params,
    expect: { status: 401 },
  };
}

const INVALID_TOKEN = {
  status: 401,
  bodyMatches: { error: 'm2m_token_invalid' },
};

export const M2M_ACCESS_CASES: CallCase[] = [
  {
    // The token is checked before the body is parsed.
    id: 'F28-order-token-before-body',
    route: 'POST /api/m2m/v1/users',
    actor: 'anon',
    headers: { 'X-LogHub-M2M-Token': WRONG_M2M_TOKEN, ...JSON_TYPE },
    body: BROKEN_BODY,
    expect: INVALID_TOKEN,
    ...refusedCall('wrong_token'),
  },
  {
    // A caller without a valid token does not learn that the switch is off.
    id: 'F28-order-token-before-switch',
    route: 'GET /api/m2m/v1/status',
    actor: 'anon',
    headers: { 'X-LogHub-M2M-Token': WRONG_M2M_TOKEN },
    arrange: M2M_OFF,
    expect: INVALID_TOKEN,
    ...refusedCall('wrong_token'),
  },
  {
    id: 'F28-order-switch-before-body',
    route: 'POST /api/m2m/v1/users',
    actor: 'anon',
    headers: { ...M2M_HEADERS, ...JSON_TYPE },
    body: BROKEN_BODY,
    arrange: M2M_OFF,
    expect: { status: 403, bodyMatches: { error: 'm2m_disabled' } },
    ...refusedCall('m2m_disabled', CONTRACT_M2M_TOKEN_ID),
  },
  {
    // With a valid token and the switch on, the same body is read and refused.
    id: 'F28-order-body-last',
    route: 'POST /api/m2m/v1/users',
    actor: 'anon',
    headers: { ...M2M_HEADERS, ...JSON_TYPE },
    body: BROKEN_BODY,
    ...failedCall(null, 'POST /api/m2m/v1/users', 400, 'validation_failed'),
  },

  refusedElsewhere('F28-token-on-account', 'GET /api/v1/auth/me'),
  refusedElsewhere(
    'F28-token-on-sessions',
    'GET /api/v1/repositories/:repoId/sessions',
    { repoId: '@R1.id' },
  ),
  refusedElsewhere(
    'F28-token-on-analytics',
    'GET /api/v1/repositories/:repoId/analytics/tokens',
    { repoId: '@R1.id' },
  ),
  refusedElsewhere('F28-token-on-admin', 'GET /api/v1/admin/users'),
  {
    ...refusedElsewhere('F28-token-on-ingest', 'POST /api/v2/logs'),
    query: { sessionId: 'm2m-upload', type: 'claude' },
    headers: {
      ...M2M_TOKEN_EVERYWHERE,
      'Content-Type': 'application/x-ndjson',
    },
    body: '{"type":"user"}\n',
  },

  {
    id: 'F28-other-admin-session',
    route: 'POST /api/m2m/v1/users',
    actor: 'admin',
    body: { email: 'new.dev@arrakis.test' },
    expect: INVALID_TOKEN,
    ...refusedCall('missing_token'),
  },
  {
    id: 'F28-other-api-key',
    route: 'GET /api/m2m/v1/users',
    actor: 'ownerKey',
    expect: INVALID_TOKEN,
    ...refusedCall('missing_token'),
  },
  {
    id: 'F28-other-api-key-as-token',
    route: 'GET /api/m2m/v1/users',
    actor: 'anon',
    headers: { 'X-LogHub-M2M-Token': 'ownr01-world01' },
    expect: INVALID_TOKEN,
    ...refusedCall('wrong_token'),
  },
  {
    // The member's VS Code sign-in token.
    id: 'F28-other-vscode-bearer',
    route: 'GET /api/m2m/v1/users',
    actor: 'anon',
    headers: { Authorization: 'Bearer mmbr02-world02' },
    expect: INVALID_TOKEN,
    ...refusedCall('missing_token'),
  },
  {
    // The right token in the wrong header.
    id: 'F28-other-token-as-bearer',
    route: 'GET /api/m2m/v1/users',
    actor: 'anon',
    headers: { Authorization: `Bearer ${CONTRACT_M2M_TOKEN}` },
    expect: INVALID_TOKEN,
    ...refusedCall('missing_token'),
  },

  {
    // A rotation deletes the key and inserts its successor. Both are taken back, the new value is
    // not returned, and the failure itself is recorded.
    id: 'F28-rollback-without-record',
    route: 'POST /api/m2m/v1/users/:userId/api-keys/:keyId/rotate',
    actor: 'anon',
    headers: M2M_HEADERS,
    params: { userId: '@owner.id', keyId: '@ownerCiKey.id' },
    arrange: LOG_REFUSES_CHANGES,
    ...failedCall(
      'api-key.rotate',
      'owner@arrakis.test → owner-ci-key',
      500,
      'internal_server_error',
      { key: undefined },
    ),
  },

  {
    // Must stay the last M2M row: the server counts wrong tokens in memory, so after it every wrong
    // token gets 429. Earlier rows have used up part of the limit, hence no exact counts per reason.
    id: 'F28-order-throttled',
    route: 'GET /api/m2m/v1/status',
    actor: 'anon',
    headers: { 'X-LogHub-M2M-Token': WRONG_M2M_TOKEN },
    arrange: M2M_OFF,
    repeatBefore: CONTRACT_KEY_FAIL_LIMIT,
    expect: {
      status: 429,
      bodyMatches: { error: 'm2m_throttled' },
      // Present, whatever its value.
      headers: { 'Retry-After': '' },
    },
    write: {
      watch: ['m2m_log'],
      delta: {
        inserted: ['wrong_token', 'throttled'].map((reason) => ({
          table: 'm2m_log',
          where: `kind = 'refused' AND reason = '${reason}' AND id > 1000`,
          check: ['count >= 1', 'token_id IS NULL'],
        })),
      },
    },
    settle: {
      until: `(SELECT sum(count) FROM m2m_log WHERE kind = 'refused' AND id > 1000) = ${CONTRACT_KEY_FAIL_LIMIT + 1}`,
    },
  },
];
