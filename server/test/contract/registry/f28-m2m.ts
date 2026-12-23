// F28 — the M2M API (`/api/m2m/v1`) and its admin routes (`/api/v1/admin/m2m`). M2M rows are
// `anon`: the caller is the M2M token in the header, there is no user behind it. The rules that belong
// to no single route are in f28-m2m-access.ts.
import { CONTRACT_M2M_TOKEN_ID } from '../fixtures/m2m-token';
import type { ContractFamily, FieldMap, ReadSpec, WriteSpec } from '../types';
import { M2M_ACCESS_CASES } from './f28-m2m-access';
import {
  M2M_HEADERS,
  WRONG_M2M_TOKEN,
  callRecord,
  failedCall,
  refusedCall,
} from './f28-m2m-calls';
import { M2M_SETTINGS_CASES } from './f28-m2m-settings';

const USERS_SQL = `SELECT id, email, role::text AS role, display_name, created_at, disabled_at,
                          coalesce(password_hash, '') NOT IN ('', '!placeholder-import-user') AS password_set,
                          coalesce(password_hash, '') = '!placeholder-import-user' AS imported
                     FROM users`;

const USER_FIELDS: Record<string, FieldMap> = {
  id: 'id',
  email: 'email',
  role: 'role',
  displayName: 'display_name',
  createdAt: { col: 'created_at', as: 'iso' },
  disabledAt: { col: 'disabled_at', as: 'iso?' },
  passwordSet: 'password_set',
  imported: 'imported',
};

const KEY_LIST: Omit<ReadSpec, 'args'> = {
  sql: `SELECT id, name, slug, created_at, expires_at
          FROM api_keys WHERE user_id = $1 AND kind = 'hook' ORDER BY id`,
  shape: 'array',
  path: 'items',
  fields: {
    id: 'id',
    name: 'name',
    slug: 'slug',
    createdAt: { col: 'created_at', as: 'iso' },
    expiresAt: { col: 'expires_at', as: 'iso?' },
  },
  // No value, no hash.
  strict: true,
};

const TEAMS_SQL = `SELECT t.id, t.name, t.owner_id, t.access_mode::text AS access_mode, t.created_at,
                          (SELECT u.email FROM users u WHERE u.id = t.owner_id) AS owner_email
                     FROM teams t`;

const TEAM_FIELDS: Record<string, FieldMap> = {
  id: 'id',
  name: 'name',
  ownerId: 'owner_id',
  ownerEmail: 'owner_email',
  accessMode: 'access_mode',
  createdAt: { col: 'created_at', as: 'iso' },
};

const MEMBERS_SQL = `SELECT tm.user_id, tm.can_invite, tm.is_manager, tm.is_adlc_trainer,
                            tm.disclosure_acknowledged_at, tm.joined_at,
                            (SELECT u.email FROM users u WHERE u.id = tm.user_id) AS email,
                            EXISTS (SELECT 1 FROM teams t
                                     WHERE t.id = tm.team_id AND t.owner_id = tm.user_id) AS is_owner
                       FROM team_members tm`;

const MEMBER_FIELDS: Record<string, FieldMap> = {
  userId: 'user_id',
  email: 'email',
  isOwner: 'is_owner',
  canInvite: 'can_invite',
  isManager: 'is_manager',
  isAdlcTrainer: 'is_adlc_trainer',
  disclosureAcknowledgedAt: {
    col: 'disclosure_acknowledged_at',
    as: 'iso?',
  },
  joinedAt: { col: 'joined_at', as: 'iso' },
};

/** What `existing` says about T2. */
const EXISTING_T2 = {
  id: 2,
  name: 'T2 Atreides',
  ownerId: 2,
  ownerEmail: 'owner@arrakis.test',
  accessMode: 'restricted',
  createdAt: '2026-01-02T10:30:00.000Z',
};

/** T2's plain member who has not acknowledged the disclosure. */
const T2_MEMBER = {
  userId: 3,
  email: 'member@arrakis.test',
  isOwner: false,
  canInvite: false,
  isManager: false,
  isAdlcTrainer: false,
  disclosureAcknowledgedAt: null,
  joinedAt: '2026-01-03T09:30:00.000Z',
};

/** What `existing` says about a world user. */
const EXISTING_MEMBER = {
  id: 3,
  email: 'member@arrakis.test',
  role: 'user',
  displayName: null,
  createdAt: '2026-01-01T09:20:00.000Z',
  disabledAt: null,
  passwordSet: true,
  imported: false,
};

const NEW_KEY_CHECKS = [
  'id = $id',
  'slug = $slug',
  'slug = left($key, 6)',
  `kind = 'hook'`,
  'format_version = 2',
  "$key ~ '^[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}$'",
  "strpos(key_hash || part_b_hash, split_part($key, '-', 2)) = 0",
  "strpos(key_hash || part_b_hash, split_part($key, '-', 3)) = 0",
];

const SWITCH_OFF: WriteSpec = {
  watch: ['server_settings', 'm2m_log'],
  delta: {
    inserted: [
      {
        table: 'server_settings',
        where: `key = 'm2m'`,
        check: [
          `value = '{"enabled": false}'::jsonb`,
          'updated_by_user_id = @admin.id',
        ],
      },
      {
        table: 'm2m_log',
        where: `kind = 'switch' AND id > 1000`,
        check: [
          `target = 'off'`,
          `ip = '127.0.0.1'`,
          'actor_user_id = @admin.id',
          'actor_email = @admin.email',
          'token_id IS NULL AND action IS NULL AND status IS NULL',
        ],
      },
    ],
  },
};

const LOG_COLUMNS = `id, kind, created_at, last_at, ip, token_id, action, target, status,
                     error_code, reason, count, actor_email`;

const LOG_FIELDS: Record<string, FieldMap> = {
  id: { col: 'id', as: 'number' },
  kind: 'kind',
  at: { col: 'created_at', as: 'iso' },
  lastAt: { col: 'last_at', as: 'iso' },
  ip: 'ip',
  tokenId: 'token_id',
  action: 'action',
  target: 'target',
  status: 'status',
  errorCode: 'error_code',
  reason: 'reason',
  count: 'count',
  actorEmail: 'actor_email',
};

export const f28M2m: ContractFamily = {
  id: 'F28',
  name: 'm2m',
  cases: [
    {
      id: 'F28-status',
      route: 'GET /api/m2m/v1/status',
      actor: 'anon',
      headers: M2M_HEADERS,
      expect: {
        status: 200,
        // `dev`: the contract app runs unbundled, without build-info.json.
        bodyMatches: {
          version: 'dev',
          authMode: 'password-confirm',
          apiVersion: 1,
          tokenId: CONTRACT_M2M_TOKEN_ID,
        },
      },
      noDb: true,
    },
    {
      id: 'F28-status-no-token',
      route: 'GET /api/m2m/v1/status',
      actor: 'anon',
      expect: { status: 401, bodyMatches: { error: 'm2m_token_invalid' } },
      ...refusedCall('missing_token'),
    },
    {
      id: 'F28-status-wrong-token',
      route: 'GET /api/m2m/v1/status',
      actor: 'anon',
      headers: { 'X-LogHub-M2M-Token': WRONG_M2M_TOKEN },
      expect: { status: 401, bodyMatches: { error: 'm2m_token_invalid' } },
      ...refusedCall('wrong_token'),
    },
    {
      id: 'F28-users-list',
      route: 'GET /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      expect: { status: 200, minRows: 10, bodyMatches: { nextCursor: null } },
      read: {
        sql: `${USERS_SQL} ORDER BY id`,
        shape: 'array',
        path: 'items',
        fields: USER_FIELDS,
        strict: true,
      },
    },
    {
      // The cursors are the ids 3 and 5 in base64url.
      id: 'F28-users-list-page',
      route: 'GET /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { cursor: 'Mw', limit: 2 },
      expect: { status: 200, minRows: 2, bodyMatches: { nextCursor: 'NQ' } },
      read: {
        sql: `${USERS_SQL} WHERE id IN (4, 5) ORDER BY id`,
        shape: 'array',
        path: 'items',
        fields: USER_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-users-list-email',
      route: 'GET /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { email: 'Member@Arrakis.test' },
      expect: { status: 200, minRows: 1, bodyMatches: { nextCursor: null } },
      read: {
        sql: `${USERS_SQL} WHERE id = 3`,
        shape: 'array',
        path: 'items',
        fields: USER_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-users-list-bad-limit',
      route: 'GET /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { limit: 201 },
      ...failedCall(
        'user.list',
        'GET /api/m2m/v1/users',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-users-list-bad-cursor',
      route: 'GET /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { cursor: '3' },
      ...failedCall(
        'user.list',
        'GET /api/m2m/v1/users',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-user-read',
      route: 'GET /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@admin.id' },
      expect: { status: 200 },
      read: {
        sql: `${USERS_SQL} WHERE id = $1`,
        args: ['@admin.id'],
        shape: 'object',
        fields: USER_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-user-read-unknown',
      route: 'GET /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: 999 },
      ...failedCall(
        'user.read',
        'GET /api/m2m/v1/users/999',
        404,
        'user_not_found',
      ),
    },
    {
      id: 'F28-user-create',
      route: 'POST /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: { email: 'New.Dev@Arrakis.test' },
      expect: {
        status: 201,
        bodyMatches: {
          email: 'new.dev@arrakis.test',
          role: 'user',
          displayName: null,
          disabledAt: null,
          passwordSet: false,
          imported: false,
          emailDelivery: null,
        },
      },
      write: {
        watch: ['users', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'users',
              where: `email = 'new.dev@arrakis.test'`,
              check: [
                'id = $id',
                `role = 'user'`,
                'password_hash IS NULL AND email_confirmed_at IS NULL',
              ],
            },
            callRecord('user.create', 'new.dev@arrakis.test (user)', 201),
          ],
        },
      },
    },
    {
      // Whether the email went out depends on a running Mailpit; the link is stored either way.
      id: 'F28-user-create-admin-emailed',
      route: 'POST /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: {
        email: 'new.admin@arrakis.test',
        role: 'admin',
        sendSetPasswordEmail: true,
      },
      expect: { status: 201, bodyMatches: { role: 'admin' } },
      write: {
        watch: ['users', 'password_reset_tokens', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'users',
              where: `email = 'new.admin@arrakis.test'`,
              check: [`role = 'admin'`, `$emailDelivery IN ('sent', 'failed')`],
            },
            {
              table: 'password_reset_tokens',
              where: 'id > 1000',
              check: [
                'user_id = $id',
                `emailed AND purpose = 'set' AND used_at IS NULL`,
                `expires_at BETWEEN now() + interval '23 hours' AND now() + interval '24 hours'`,
              ],
            },
            callRecord('user.create', 'new.admin@arrakis.test (admin)', 201),
          ],
        },
      },
    },
    {
      // The attributes differ; nothing changes.
      id: 'F28-user-create-exists',
      route: 'POST /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: {
        email: 'MEMBER@arrakis.test',
        role: 'admin',
        sendSetPasswordEmail: true,
      },
      ...failedCall(
        'user.create',
        'member@arrakis.test (admin)',
        409,
        'user_exists',
        { existing: EXISTING_MEMBER },
      ),
    },
    {
      id: 'F28-user-create-invalid',
      route: 'POST /api/m2m/v1/users',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: { email: 'not-an-email' },
      ...failedCall(
        'user.create',
        'POST /api/m2m/v1/users',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-user-update',
      route: 'PATCH /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@author.id' },
      body: { role: 'admin', email: 'Author.Renamed@Arrakis.test' },
      expect: {
        status: 200,
        bodyMatches: {
          id: 5,
          role: 'admin',
          email: 'author.renamed@arrakis.test',
        },
      },
      write: {
        watch: ['users', 'password_reset_tokens', 'm2m_log'],
        delta: {
          inserted: [
            callRecord(
              'user.update',
              'author@arrakis.test → admin, author.renamed@arrakis.test',
              200,
            ),
          ],
          updated: [
            {
              table: 'users',
              where: 'id = @author.id',
              changed: { role: 'admin', email: 'author.renamed@arrakis.test' },
            },
            {
              table: 'password_reset_tokens',
              where: 'token = @authorResetTokenHash',
              changed: {},
              anyChange: ['used_at'],
            },
          ],
        },
      },
    },
    {
      // Equal values: nothing is stored and nothing is recorded.
      id: 'F28-user-update-same',
      route: 'PATCH /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id' },
      body: { role: 'user', email: 'Member@arrakis.test' },
      expect: { status: 200, bodyMatches: EXISTING_MEMBER },
      noDb: true,
    },
    {
      // The role alone could be changed; the refused email rolls it back.
      id: 'F28-user-update-email-in-use',
      route: 'PATCH /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@author.id' },
      body: { role: 'admin', email: '@member.email' },
      ...failedCall(
        'user.update',
        'author@arrakis.test → admin, member@arrakis.test',
        409,
        'email_in_use',
      ),
    },
    {
      id: 'F28-user-update-last-admin',
      route: 'PATCH /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@admin.id' },
      body: { role: 'user' },
      ...failedCall(
        'user.update',
        'admin@arrakis.test → user',
        409,
        'last_active_admin',
      ),
    },
    {
      id: 'F28-user-update-empty',
      route: 'PATCH /api/m2m/v1/users/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id' },
      body: {},
      ...failedCall(
        'user.update',
        'PATCH /api/m2m/v1/users/3',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-user-disable',
      route: 'POST /api/m2m/v1/users/:userId/disable',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@outsider.id' },
      expect: { status: 204 },
      write: {
        watch: ['users', 'm2m_log'],
        delta: {
          inserted: [callRecord('user.disable', 'outsider@arrakis.test', 204)],
          updated: [
            {
              table: 'users',
              where: 'id = @outsider.id',
              changed: {},
              anyChange: ['disabled_at'],
            },
          ],
        },
        after: [
          '(SELECT disabled_at IS NOT NULL AND disabled_by IS NULL FROM users WHERE id = @outsider.id)',
        ],
      },
    },
    {
      id: 'F28-user-disable-last-admin',
      route: 'POST /api/m2m/v1/users/:userId/disable',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@admin.id' },
      ...failedCall(
        'user.disable',
        'admin@arrakis.test',
        409,
        'last_active_admin',
      ),
    },
    {
      // The world has no disabled user, so enabling changes and records nothing.
      id: 'F28-user-enable-same',
      route: 'POST /api/m2m/v1/users/:userId/enable',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@outsider.id' },
      expect: { status: 204 },
      noDb: true,
    },
    {
      id: 'F28-user-enable-unknown',
      route: 'POST /api/m2m/v1/users/:userId/enable',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: 999 },
      ...failedCall(
        'user.enable',
        'POST /api/m2m/v1/users/999/enable',
        404,
        'user_not_found',
      ),
    },
    {
      // The member also has a `vscode` key, which is not listed.
      id: 'F28-keys-list',
      route: 'GET /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id' },
      expect: { status: 200, minRows: 1, bodyMatches: { nextCursor: null } },
      read: { ...KEY_LIST, args: ['@member.id'] },
    },
    {
      id: 'F28-keys-list-owner',
      route: 'GET /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id' },
      expect: { status: 200, minRows: 2 },
      read: { ...KEY_LIST, args: ['@owner.id'] },
    },
    {
      id: 'F28-keys-list-unknown-user',
      route: 'GET /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: 999 },
      ...failedCall(
        'api-key.list',
        'GET /api/m2m/v1/users/999/api-keys',
        404,
        'user_not_found',
      ),
    },
    {
      id: 'F28-key-issue',
      route: 'POST /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@outsider.id' },
      body: { name: 'laptop', expiresAt: '2099-06-01T02:00:00+02:00' },
      expect: {
        status: 201,
        bodyMatches: { name: 'laptop', expiresAt: '2099-06-01T00:00:00.000Z' },
      },
      write: {
        watch: ['api_keys', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'api_keys',
              where: `user_id = @outsider.id AND name = 'laptop'`,
              check: [
                ...NEW_KEY_CHECKS,
                `expires_at = '2099-06-01T00:00:00Z'::timestamptz`,
              ],
            },
            callRecord('api-key.issue', 'outsider@arrakis.test → laptop', 201),
          ],
        },
      },
    },
    {
      id: 'F28-key-issue-exists',
      route: 'POST /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id' },
      body: { name: '@ownerCiKey.name' },
      ...failedCall(
        'api-key.issue',
        'owner@arrakis.test → owner-ci-key',
        409,
        'api_key_exists',
        {
          existing: {
            id: 2,
            name: 'owner-ci-key',
            slug: 'ownr02',
            createdAt: '2026-01-02T08:30:00.000Z',
            expiresAt: '2099-01-01T00:00:00.000Z',
          },
        },
      ),
    },
    {
      id: 'F28-key-issue-vscode-name',
      route: 'POST /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id' },
      body: { name: '@memberVscodeKey.name' },
      ...failedCall(
        'api-key.issue',
        'member@arrakis.test → VS Code on arrakis',
        409,
        'api_key_name_reserved',
      ),
    },
    {
      id: 'F28-key-issue-vscode-kind',
      route: 'POST /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id' },
      body: { name: 'sign-in', kind: 'vscode' },
      ...failedCall(
        'api-key.issue',
        'POST /api/m2m/v1/users/3/api-keys',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-key-issue-expired',
      route: 'POST /api/m2m/v1/users/:userId/api-keys',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id' },
      body: { name: 'late', expiresAt: '2020-01-01T00:00:00Z' },
      ...failedCall(
        'api-key.issue',
        'member@arrakis.test → late',
        400,
        'expiry_in_past',
      ),
    },
    {
      // The row is replaced: a new id and value, the old name and expiry.
      id: 'F28-key-rotate',
      route: 'POST /api/m2m/v1/users/:userId/api-keys/:keyId/rotate',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id', keyId: '@ownerCiKey.id' },
      expect: {
        status: 200,
        bodyMatches: {
          name: 'owner-ci-key',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      },
      write: {
        watch: ['api_keys', 'm2m_log'],
        delta: {
          deleted: [{ table: 'api_keys', where: 'id = @ownerCiKey.id' }],
          inserted: [
            {
              table: 'api_keys',
              where: `user_id = @owner.id AND name = 'owner-ci-key'`,
              check: [
                ...NEW_KEY_CHECKS,
                'id > 1000',
                `expires_at = '2099-01-01T00:00:00Z'::timestamptz`,
              ],
            },
            callRecord(
              'api-key.rotate',
              'owner@arrakis.test → owner-ci-key',
              200,
            ),
          ],
        },
      },
    },
    {
      id: 'F28-key-rotate-vscode',
      route: 'POST /api/m2m/v1/users/:userId/api-keys/:keyId/rotate',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id', keyId: '@memberVscodeKey.id' },
      ...failedCall(
        'api-key.rotate',
        'member@arrakis.test',
        404,
        'api_key_not_found',
      ),
    },
    {
      id: 'F28-key-revoke',
      route: 'DELETE /api/m2m/v1/users/:userId/api-keys/:keyId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id', keyId: '@ownerCiKey.id' },
      expect: { status: 204 },
      write: {
        watch: ['api_keys', 'm2m_log'],
        delta: {
          deleted: [{ table: 'api_keys', where: 'id = @ownerCiKey.id' }],
          inserted: [
            callRecord(
              'api-key.revoke',
              'owner@arrakis.test → owner-ci-key',
              204,
            ),
          ],
        },
      },
    },
    {
      id: 'F28-key-revoke-vscode',
      route: 'DELETE /api/m2m/v1/users/:userId/api-keys/:keyId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id', keyId: '@memberVscodeKey.id' },
      ...failedCall(
        'api-key.revoke',
        'member@arrakis.test',
        404,
        'api_key_not_found',
      ),
    },
    {
      // The key belongs to another user than the one in the path.
      id: 'F28-key-revoke-foreign',
      route: 'DELETE /api/m2m/v1/users/:userId/api-keys/:keyId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@member.id', keyId: '@ownerCiKey.id' },
      ...failedCall(
        'api-key.revoke',
        'member@arrakis.test',
        404,
        'api_key_not_found',
      ),
    },
    {
      id: 'F28-teams-list',
      route: 'GET /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      expect: { status: 200, minRows: 2, bodyMatches: { nextCursor: null } },
      read: {
        sql: `${TEAMS_SQL} ORDER BY t.id`,
        shape: 'array',
        path: 'items',
        fields: TEAM_FIELDS,
        strict: true,
      },
    },
    {
      // The cursor is the id 1 in base64url.
      id: 'F28-teams-list-page',
      route: 'GET /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { limit: 1 },
      expect: { status: 200, minRows: 1, bodyMatches: { nextCursor: 'MQ' } },
      read: {
        sql: `${TEAMS_SQL} WHERE t.id = 1`,
        shape: 'array',
        path: 'items',
        fields: TEAM_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-teams-list-name',
      route: 'GET /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { name: '@T2.name' },
      expect: {
        status: 200,
        minRows: 1,
        bodyMatches: { items: [EXISTING_T2], nextCursor: null },
      },
      noDb: true,
    },
    {
      id: 'F28-teams-list-name-case',
      route: 'GET /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      query: { name: 't2 atreides' },
      expect: { status: 200, bodyMatches: { items: [], nextCursor: null } },
      noDb: true,
    },
    {
      id: 'F28-team-read',
      route: 'GET /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      expect: { status: 200 },
      read: {
        sql: `${TEAMS_SQL} WHERE t.id = $1`,
        args: ['@T2.id'],
        shape: 'object',
        fields: TEAM_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-team-read-unknown',
      route: 'GET /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: 999 },
      ...failedCall(
        'team.read',
        'GET /api/m2m/v1/teams/999',
        404,
        'team_not_found',
      ),
    },
    {
      id: 'F28-team-create',
      route: 'POST /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: {
        name: 'T3 Corrino',
        ownerEmail: 'Outsider@Arrakis.test',
        accessMode: 'transparent',
      },
      expect: {
        status: 201,
        bodyMatches: {
          name: 'T3 Corrino',
          ownerId: 4,
          ownerEmail: 'outsider@arrakis.test',
          accessMode: 'transparent',
        },
      },
      write: {
        watch: ['teams', 'team_members', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'teams',
              where: 'id > 1000',
              check: [
                'id = $id',
                `name = 'T3 Corrino'`,
                'owner_id = @outsider.id',
                `access_mode = 'transparent'`,
              ],
            },
            {
              table: 'team_members',
              where: 'team_id > 1000',
              check: [
                'team_id = $id',
                'user_id = @outsider.id',
                'disclosure_acknowledged_at IS NOT NULL',
              ],
            },
            callRecord(
              'team.create',
              'T3 Corrino (outsider@arrakis.test, transparent)',
              201,
            ),
          ],
        },
      },
    },
    {
      // Another owner and access mode; nothing changes.
      id: 'F28-team-create-exists',
      route: 'POST /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: {
        name: '@T2.name',
        ownerEmail: '@member.email',
        accessMode: 'transparent',
      },
      ...failedCall(
        'team.create',
        'T2 Atreides (member@arrakis.test, transparent)',
        409,
        'team_exists',
        { existing: EXISTING_T2 },
      ),
    },
    {
      id: 'F28-team-create-unknown-owner',
      route: 'POST /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: { name: 'T3 Corrino', ownerEmail: 'nobody@arrakis.test' },
      ...failedCall(
        'team.create',
        'T3 Corrino (nobody@arrakis.test, restricted)',
        404,
        'user_not_found',
      ),
    },
    {
      id: 'F28-team-create-no-owner',
      route: 'POST /api/m2m/v1/teams',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: { name: 'T3 Corrino' },
      ...failedCall(
        'team.create',
        'POST /api/m2m/v1/teams',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-team-update',
      route: 'PATCH /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T1.id' },
      body: { name: 'T1 Sietch', accessMode: 'restricted' },
      expect: {
        status: 200,
        bodyMatches: {
          id: 1,
          name: 'T1 Sietch',
          accessMode: 'restricted',
          ownerId: 2,
        },
      },
      write: {
        watch: ['teams', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'teams',
              where: 'id = @T1.id',
              changed: { name: 'T1 Sietch', access_mode: 'restricted' },
            },
          ],
          inserted: [
            callRecord('team.update', 'T1 Fremen → T1 Sietch, restricted', 200),
          ],
        },
      },
    },
    {
      // T1 has members, yet staying transparent is no change.
      id: 'F28-team-update-same',
      route: 'PATCH /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T1.id' },
      body: { name: '@T1.name', accessMode: 'transparent' },
      expect: {
        status: 200,
        bodyMatches: { id: 1, name: 'T1 Fremen', accessMode: 'transparent' },
      },
      noDb: true,
    },
    {
      // The new name is not stored either.
      id: 'F28-team-update-has-members',
      route: 'PATCH /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { name: 'T2 Renamed', accessMode: 'transparent' },
      ...failedCall(
        'team.update',
        'T2 Atreides → T2 Renamed, transparent',
        409,
        'team_has_members',
      ),
    },
    {
      id: 'F28-team-update-name-taken',
      route: 'PATCH /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T1.id' },
      body: { name: '@T2.name' },
      ...failedCall(
        'team.update',
        'T1 Fremen → T2 Atreides',
        409,
        'team_exists',
        { existing: EXISTING_T2 },
      ),
    },
    {
      id: 'F28-team-update-empty',
      route: 'PATCH /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: {},
      ...failedCall(
        'team.update',
        'PATCH /api/m2m/v1/teams/2',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-team-transfer',
      route: 'POST /api/m2m/v1/teams/:teamId/transfer-ownership',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { ownerEmail: '@manager.email' },
      expect: {
        status: 200,
        bodyMatches: { id: 2, ownerId: 7, ownerEmail: 'manager@arrakis.test' },
      },
      write: {
        watch: ['teams', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'teams',
              where: 'id = @T2.id',
              changed: { owner_id: '@manager.id' },
            },
          ],
          inserted: [
            callRecord(
              'team.transfer-ownership',
              'T2 Atreides → manager@arrakis.test',
              200,
            ),
          ],
        },
      },
    },
    {
      id: 'F28-team-transfer-same',
      route: 'POST /api/m2m/v1/teams/:teamId/transfer-ownership',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { ownerEmail: '@owner.email' },
      expect: { status: 200, bodyMatches: EXISTING_T2 },
      noDb: true,
    },
    {
      id: 'F28-team-transfer-not-member',
      route: 'POST /api/m2m/v1/teams/:teamId/transfer-ownership',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { ownerEmail: '@outsider.email' },
      ...failedCall(
        'team.transfer-ownership',
        'T2 Atreides → outsider@arrakis.test',
        409,
        'new_owner_not_member',
      ),
    },
    {
      // Everything of the team goes; repositories, logs and sessions stay.
      id: 'F28-team-delete',
      route: 'DELETE /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      expect: { status: 204 },
      write: {
        watch: [
          'teams',
          'team_members',
          'team_repositories',
          'invitations',
          'budgets',
          'budget_events',
          'budget_notices',
          'm2m_log',
        ],
        delta: {
          deleted: [
            { table: 'teams', where: 'id = @T2.id' },
            { table: 'team_members', where: 'team_id = @T2.id', count: 6 },
            { table: 'team_repositories', where: 'team_id = @T2.id', count: 3 },
            { table: 'invitations', where: 'team_id = @T2.id', count: 2 },
            { table: 'budgets', where: 'team_id = @T2.id', count: 2 },
            { table: 'budget_events', where: 'team_id = @T2.id', count: 2 },
          ],
          inserted: [callRecord('team.delete', 'T2 Atreides', 204)],
        },
      },
    },
    {
      id: 'F28-team-delete-unknown',
      route: 'DELETE /api/m2m/v1/teams/:teamId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: 999 },
      ...failedCall(
        'team.delete',
        'DELETE /api/m2m/v1/teams/999',
        404,
        'team_not_found',
      ),
    },
    {
      id: 'F28-members-list',
      route: 'GET /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      expect: { status: 200, minRows: 6, bodyMatches: { nextCursor: null } },
      read: {
        sql: `${MEMBERS_SQL} WHERE tm.team_id = $1 ORDER BY tm.user_id`,
        args: ['@T2.id'],
        shape: 'array',
        path: 'items',
        fields: MEMBER_FIELDS,
        strict: true,
      },
    },
    {
      // The cursors are the user ids 2 and 3 in base64url.
      id: 'F28-members-list-page',
      route: 'GET /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      query: { cursor: 'Mg', limit: 1 },
      expect: {
        status: 200,
        minRows: 1,
        bodyMatches: { items: [T2_MEMBER], nextCursor: 'Mw' },
      },
      noDb: true,
    },
    {
      id: 'F28-members-list-unknown-team',
      route: 'GET /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: 999 },
      ...failedCall(
        'member.list',
        'GET /api/m2m/v1/teams/999/members',
        404,
        'team_not_found',
      ),
    },
    {
      // The outsider has a pending invitation to T1 and one to T2; only that of T2 is accepted.
      id: 'F28-member-add',
      route: 'POST /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: {
        email: 'Outsider@Arrakis.test',
        canInvite: true,
        isManager: true,
        isAdlcTrainer: true,
        acknowledgedAccessMode: 'restricted',
      },
      expect: {
        status: 201,
        bodyMatches: {
          userId: 4,
          email: 'outsider@arrakis.test',
          isOwner: false,
          canInvite: true,
          isManager: true,
          isAdlcTrainer: true,
        },
      },
      write: {
        watch: ['team_members', 'invitations', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'invitations',
              where: 'id = 3',
              changed: { status: 'accepted' },
            },
          ],
          inserted: [
            {
              table: 'team_members',
              where: 'team_id = @T2.id AND user_id = @outsider.id',
              check: [
                'can_invite AND is_manager AND is_adlc_trainer',
                `date_trunc('milliseconds', disclosure_acknowledged_at) = $disclosureAcknowledgedAt::timestamptz`,
              ],
            },
            callRecord(
              'member.add',
              'outsider@arrakis.test (canInvite on, isManager on, isAdlcTrainer on, restricted mode acknowledged) → T2 Atreides',
              201,
            ),
          ],
        },
      },
    },
    {
      // The declined invitation of the author stays declined.
      id: 'F28-member-add-unacknowledged',
      route: 'POST /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { email: '@author.email' },
      expect: {
        status: 201,
        bodyMatches: {
          userId: 5,
          canInvite: false,
          isManager: false,
          isAdlcTrainer: false,
          disclosureAcknowledgedAt: null,
        },
      },
      write: {
        watch: ['team_members', 'invitations', 'm2m_log'],
        derived: ['secret_scan_state'],
        delta: {
          inserted: [
            {
              table: 'team_members',
              where: 'team_id = @T2.id AND user_id = @author.id',
              check: ['disclosure_acknowledged_at IS NULL'],
            },
            callRecord('member.add', 'author@arrakis.test → T2 Atreides', 201),
          ],
        },
      },
    },
    {
      id: 'F28-member-add-wrong-mode',
      route: 'POST /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { email: '@outsider.email', acknowledgedAccessMode: 'transparent' },
      ...failedCall(
        'member.add',
        'outsider@arrakis.test (transparent mode acknowledged) → T2 Atreides',
        409,
        'access_mode_mismatch',
      ),
    },
    {
      id: 'F28-member-add-exists',
      route: 'POST /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { email: '@member.email', isManager: true },
      ...failedCall(
        'member.add',
        'member@arrakis.test (isManager on) → T2 Atreides',
        409,
        'member_exists',
        { existing: T2_MEMBER },
      ),
    },
    {
      id: 'F28-member-add-unknown-user',
      route: 'POST /api/m2m/v1/teams/:teamId/members',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { email: 'nobody@arrakis.test' },
      ...failedCall(
        'member.add',
        'nobody@arrakis.test → T2 Atreides',
        404,
        'user_not_found',
      ),
    },
    {
      id: 'F28-member-update',
      route: 'PATCH /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@member.id' },
      body: {
        canInvite: true,
        isManager: false,
        acknowledgedAccessMode: 'restricted',
      },
      expect: {
        status: 200,
        bodyMatches: { userId: 3, canInvite: true, isManager: false },
      },
      write: {
        watch: ['team_members', 'm2m_log'],
        delta: {
          updated: [
            {
              table: 'team_members',
              where: 'team_id = @T2.id AND user_id = @member.id',
              changed: { can_invite: true },
              anyChange: ['disclosure_acknowledged_at'],
            },
          ],
          inserted: [
            callRecord(
              'member.update',
              'member@arrakis.test (canInvite on, isManager off, restricted mode acknowledged) → T2 Atreides',
              200,
            ),
          ],
        },
        after: ['$disclosureAcknowledgedAt::timestamptz IS NOT NULL'],
      },
    },
    {
      // The earlier acknowledgement keeps its time.
      id: 'F28-member-update-same',
      route: 'PATCH /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@manager.id' },
      body: { isManager: true, acknowledgedAccessMode: 'restricted' },
      expect: {
        status: 200,
        bodyMatches: {
          isManager: true,
          disclosureAcknowledgedAt: '2026-01-04T10:00:00.000Z',
        },
      },
      noDb: true,
    },
    {
      id: 'F28-member-update-wrong-mode',
      route: 'PATCH /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@member.id' },
      body: { isManager: true, acknowledgedAccessMode: 'transparent' },
      ...failedCall(
        'member.update',
        'member@arrakis.test (isManager on, transparent mode acknowledged) → T2 Atreides',
        409,
        'access_mode_mismatch',
      ),
    },
    {
      id: 'F28-member-update-not-member',
      route: 'PATCH /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@outsider.id' },
      body: { isManager: true },
      ...failedCall('member.update', 'T2 Atreides', 404, 'member_not_found'),
    },
    {
      id: 'F28-member-update-empty',
      route: 'PATCH /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@member.id' },
      body: {},
      ...failedCall(
        'member.update',
        'PATCH /api/m2m/v1/teams/2/members/3',
        400,
        'validation_failed',
      ),
    },
    {
      id: 'F28-member-remove',
      route: 'DELETE /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@disposable.id' },
      expect: { status: 204 },
      write: {
        watch: ['team_members', 'm2m_log'],
        delta: {
          deleted: [
            {
              table: 'team_members',
              where: 'team_id = @T2.id AND user_id = @disposable.id',
            },
          ],
          inserted: [
            callRecord(
              'member.remove',
              'disposable@arrakis.test → T2 Atreides',
              204,
            ),
          ],
        },
      },
    },
    {
      id: 'F28-member-remove-owner',
      route: 'DELETE /api/m2m/v1/teams/:teamId/members/:userId',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', userId: '@owner.id' },
      ...failedCall(
        'member.remove',
        'owner@arrakis.test → T2 Atreides',
        409,
        'owner_cannot_be_removed',
      ),
    },
    {
      // The world queues no recompute. No session count.
      id: 'F28-team-repos-list',
      route: 'GET /api/m2m/v1/teams/:teamId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T1.id' },
      expect: { status: 200, minRows: 3, bodyMatches: { nextCursor: null } },
      read: {
        sql: `SELECT id, team_id, repo_url, added_at, false AS pending FROM team_repositories WHERE team_id = $1 ORDER BY id`,
        args: ['@T1.id'],
        shape: 'array',
        path: 'items',
        fields: {
          id: 'id',
          teamId: 'team_id',
          repoUrl: 'repo_url',
          addedAt: { col: 'added_at', as: 'iso' },
          recomputePending: 'pending',
        },
        strict: true,
      },
    },
    {
      // The cursors are the link ids 1 and 3 in base64url.
      id: 'F28-team-repos-list-page',
      route: 'GET /api/m2m/v1/teams/:teamId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T1.id' },
      query: { cursor: 'MQ', limit: 1 },
      expect: { status: 200, minRows: 1, bodyMatches: { nextCursor: 'Mw' } },
      read: {
        sql: `SELECT id, team_id, repo_url, added_at, false AS pending FROM team_repositories WHERE id = 3 ORDER BY id`,
        shape: 'array',
        path: 'items',
        fields: {
          id: 'id',
          teamId: 'team_id',
          repoUrl: 'repo_url',
          addedAt: { col: 'added_at', as: 'iso' },
          recomputePending: 'pending',
        },
        strict: true,
      },
    },
    {
      // Nobody has uploaded this address; no user gets a repository row.
      id: 'F28-team-repo-link',
      route: 'POST /api/m2m/v1/teams/:teamId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'git@GitHub.com:arrakis/new-sietch.git' },
      expect: {
        status: 201,
        bodyMatches: {
          teamId: 2,
          repoUrl: 'https://github.com/arrakis/new-sietch',
        },
      },
      write: {
        watch: [
          'team_repositories',
          'team_repo_config',
          'repositories',
          'm2m_log',
        ],
        delta: {
          inserted: [
            {
              table: 'team_repositories',
              where: 'id > 1000',
              check: [
                'id = $id',
                'team_id = @T2.id',
                `repo_url = 'https://github.com/arrakis/new-sietch'`,
              ],
            },
            { table: 'team_repo_config', where: 'team_repository_id > 1000' },
            callRecord(
              'repository.link',
              'T2 Atreides → https://github.com/arrakis/new-sietch',
              201,
            ),
          ],
        },
      },
    },
    {
      id: 'F28-team-repo-link-same',
      route: 'POST /api/m2m/v1/teams/:teamId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'ssh://git@github.com/arrakis/deep-desert.git' },
      expect: {
        status: 200,
        bodyMatches: {
          id: 5,
          teamId: 2,
          repoUrl: 'https://github.com/arrakis/deep-desert',
          addedAt: '2026-01-02T12:30:00.000Z',
          recomputePending: false,
        },
      },
      noDb: true,
    },
    {
      id: 'F28-team-repo-link-local',
      route: 'POST /api/m2m/v1/teams/:teamId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id' },
      body: { repoUrl: 'C:/work/project' },
      ...failedCall(
        'repository.link',
        'POST /api/m2m/v1/teams/2/repositories',
        400,
        'repo_url_not_remote',
      ),
    },
    {
      id: 'F28-team-repo-link-unknown-team',
      route: 'POST /api/m2m/v1/teams/:teamId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: 999 },
      body: { repoUrl: '@R1.url' },
      ...failedCall(
        'repository.link',
        'https://github.com/arrakis/spice-harvester',
        404,
        'team_not_found',
      ),
    },
    {
      // Only the link goes; the repository rows and their data stay.
      id: 'F28-team-repo-unlink',
      route: 'DELETE /api/m2m/v1/teams/:teamId/repositories/:id',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', id: 5 },
      expect: { status: 204 },
      write: {
        watch: ['team_repositories', 'repositories', 'logs', 'm2m_log'],
        delta: {
          deleted: [{ table: 'team_repositories', where: 'id = 5' }],
          inserted: [
            callRecord(
              'repository.unlink',
              'T2 Atreides → https://github.com/arrakis/deep-desert',
              204,
            ),
          ],
        },
      },
    },
    {
      // The link belongs to T1.
      id: 'F28-team-repo-unlink-foreign',
      route: 'DELETE /api/m2m/v1/teams/:teamId/repositories/:id',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { teamId: '@T2.id', id: 3 },
      ...failedCall(
        'repository.unlink',
        'T2 Atreides',
        404,
        'repository_not_found',
      ),
    },
    {
      id: 'F28-user-repos-list',
      route: 'GET /api/m2m/v1/users/:userId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id' },
      expect: { status: 200, minRows: 4, bodyMatches: { nextCursor: null } },
      read: {
        sql: `SELECT id, repo_url FROM repositories WHERE user_id = $1 ORDER BY id`,
        args: ['@owner.id'],
        shape: 'array',
        path: 'items',
        fields: { id: 'id', repoUrl: 'repo_url' },
        strict: true,
      },
    },
    {
      id: 'F28-user-repos-list-page',
      route: 'GET /api/m2m/v1/users/:userId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id' },
      query: { cursor: 'MQ', limit: 1 },
      expect: {
        status: 200,
        bodyMatches: {
          items: [
            { id: 2, repoUrl: 'https://github.com/arrakis/empty-sietch' },
          ],
          nextCursor: 'Mg',
        },
      },
      noDb: true,
    },
    {
      id: 'F28-user-repos-list-unknown',
      route: 'GET /api/m2m/v1/users/:userId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: 999 },
      ...failedCall(
        'repository.list',
        'GET /api/m2m/v1/users/999/repositories',
        404,
        'user_not_found',
      ),
    },
    {
      id: 'F28-user-repo-add',
      route: 'POST /api/m2m/v1/users/:userId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@outsider.id' },
      body: {
        repoUrl: 'https://user:secret@GitHub.com/arrakis/new-sietch.git/',
      },
      expect: {
        status: 201,
        bodyMatches: { repoUrl: 'https://github.com/arrakis/new-sietch' },
      },
      write: {
        watch: ['repositories', 'm2m_log'],
        delta: {
          inserted: [
            {
              table: 'repositories',
              where: 'id > 1000',
              check: [
                'id = $id',
                'user_id = @outsider.id',
                'repo_url = $repoUrl',
              ],
            },
            callRecord(
              'repository.add',
              'outsider@arrakis.test → https://github.com/arrakis/new-sietch',
              201,
            ),
          ],
        },
      },
    },
    {
      id: 'F28-user-repo-add-same',
      route: 'POST /api/m2m/v1/users/:userId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id' },
      body: { repoUrl: 'http://github.com/arrakis/empty-sietch.git' },
      expect: {
        status: 200,
        bodyMatches: {
          id: 2,
          repoUrl: 'https://github.com/arrakis/empty-sietch',
        },
      },
      noDb: true,
    },
    {
      id: 'F28-user-repo-add-local-identity',
      route: 'POST /api/m2m/v1/users/:userId/repositories',
      actor: 'anon',
      headers: M2M_HEADERS,
      params: { userId: '@owner.id' },
      body: { repoUrl: 'owner@arrakis.test/C:/work/project' },
      ...failedCall(
        'repository.add',
        'POST /api/m2m/v1/users/2/repositories',
        400,
        'repo_url_not_remote',
      ),
    },
    ...M2M_SETTINGS_CASES,
    {
      id: 'F28-admin-state',
      route: 'GET /api/v1/admin/m2m',
      actor: 'admin',
      expect: {
        status: 200,
        bodyMatches: {
          configured: true,
          enabled: true,
          tokenIds: [CONTRACT_M2M_TOKEN_ID],
        },
      },
      noDb: true,
    },
    {
      id: 'F28-admin-state-member',
      route: 'GET /api/v1/admin/m2m',
      actor: 'member',
      expect: { status: 403 },
    },
    {
      id: 'F28-admin-switch-off',
      route: 'PUT /api/v1/admin/m2m/enabled',
      actor: 'admin',
      body: { enabled: false },
      expect: {
        status: 200,
        bodyMatches: {
          configured: true,
          enabled: false,
          tokenIds: [CONTRACT_M2M_TOKEN_ID],
        },
      },
      write: SWITCH_OFF,
    },
    {
      // Already on: nothing is stored and nothing is recorded.
      id: 'F28-admin-switch-same',
      route: 'PUT /api/v1/admin/m2m/enabled',
      actor: 'admin',
      body: { enabled: true },
      expect: { status: 200, bodyMatches: { enabled: true } },
      noDb: true,
    },
    {
      id: 'F28-admin-switch-invalid',
      route: 'PUT /api/v1/admin/m2m/enabled',
      actor: 'admin',
      body: { enabled: 'false' },
      expect: { status: 400 },
    },
    {
      id: 'F28-admin-switch-member',
      route: 'PUT /api/v1/admin/m2m/enabled',
      actor: 'member',
      body: { enabled: false },
      expect: { status: 403 },
    },
    {
      id: 'F28-admin-switch-m2m-token',
      route: 'PUT /api/v1/admin/m2m/enabled',
      actor: 'anon',
      headers: M2M_HEADERS,
      body: { enabled: false },
      expect: { status: 401 },
    },
    {
      id: 'F28-admin-log',
      route: 'GET /api/v1/admin/m2m/log',
      actor: 'admin',
      expect: { status: 200, minRows: 3, bodyMatches: { nextBefore: null } },
      read: {
        sql: `SELECT ${LOG_COLUMNS} FROM m2m_log ORDER BY id DESC`,
        shape: 'array',
        path: 'items',
        fields: LOG_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-admin-log-page',
      route: 'GET /api/v1/admin/m2m/log',
      actor: 'admin',
      query: { before: 3, limit: 1 },
      expect: { status: 200, minRows: 1, bodyMatches: { nextBefore: 2 } },
      read: {
        sql: `SELECT ${LOG_COLUMNS} FROM m2m_log WHERE id = 2`,
        shape: 'array',
        path: 'items',
        fields: LOG_FIELDS,
        strict: true,
      },
    },
    {
      id: 'F28-admin-log-member',
      route: 'GET /api/v1/admin/m2m/log',
      actor: 'member',
      expect: { status: 403 },
    },
    ...M2M_ACCESS_CASES,
  ],
};
