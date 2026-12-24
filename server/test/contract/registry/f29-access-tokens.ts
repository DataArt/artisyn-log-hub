// F29 — personal access tokens (PAT): the user's and the admin's routes, and what a request signed
// in with a token may do. Requests with a token are `anon`: the caller is the token in the header.
// The throttle, the concurrency limit and the written usage need time or another server setting:
// @S-KEY-01 and @S-ADM-01.
import { WORLD_V1 } from '../fixtures/world-v1.sql';
import type {
  Actor,
  ArrangeSpec,
  CallCase,
  ContractFamily,
  FieldMap,
  RouteKey,
  SqlArg,
  WriteSpec,
} from '../types';

const OWN = '/api/v1/personal-access-tokens';
const ADMIN = '/api/v1/admin/pat';

const P = WORLD_V1.pats;

/** The same token with another last character. */
const OWNER_PAT_WRONG_SECRET = `${P.ownerPat.token.slice(0, -1)}1`;

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Replaces the admin's settings before the row. */
function settings(value: {
  enabled: boolean;
  maxLifetimeDays: number | null;
}): ArrangeSpec {
  return {
    sql: `UPDATE server_settings SET value = '${JSON.stringify(value)}' WHERE key = 'pat'`,
  };
}

const TOKENS_OFF = settings({ enabled: false, maxLifetimeDays: null });
const MAX_30_DAYS = settings({ enabled: true, maxLifetimeDays: 30 });

/** `expires` = the SQL of the expiry in force, for a server with a maximum lifetime. */
const tokenColumns = (expires = 't.expires_at') =>
  `t.id, t.name, t.slug, t.created_at, ${expires} AS expires_at, t.last_used_at, t.revoked_at,
   CASE WHEN t.revoked_at IS NOT NULL THEN 'revoked'
        WHEN ${expires} < now() THEN 'expired'
        ELSE 'active' END AS status`;

const TOKEN_FIELDS: Record<string, FieldMap> = {
  id: 'id',
  name: 'name',
  slug: 'slug',
  createdAt: { col: 'created_at', as: 'iso' },
  expiresAt: { col: 'expires_at', as: 'iso?' },
  lastUsedAt: { col: 'last_used_at', as: 'iso?' },
  revokedAt: { col: 'revoked_at', as: 'iso?' },
  status: 'status',
};

const ADMIN_TOKEN_FIELDS: Record<string, FieldMap> = {
  ...TOKEN_FIELDS,
  userId: 'user_id',
  userEmail: 'email',
  userAllowed: 'pat_allowed',
};

/** The whole list of a user; `strict` proves that no hash is in it. */
function ownList(
  id: string,
  actor: Actor,
  availability: { state: string; maxLifetimeDays: number | null },
  extra: { arrange?: ArrangeSpec; expires?: string } = {},
): CallCase {
  return {
    id: `F29-${id}`,
    route: `GET ${OWN}`,
    actor,
    arrange: extra.arrange,
    expect: { status: 200, minRows: 1, bodyMatches: { availability } },
    read: {
      sql: `SELECT ${tokenColumns(extra.expires)} FROM personal_access_tokens t
             WHERE t.user_id = $1 ORDER BY t.id DESC`,
      args: [`@${actor}.id`],
      shape: 'array',
      path: 'tokens',
      fields: TOKEN_FIELDS,
      strict: true,
    },
  };
}

/** A page of the admin's list, whose rows are those `where` finds. */
function adminList(
  id: string,
  query: Record<string, SqlArg>,
  where: string,
  nextCursor: string | null = null,
): CallCase {
  return {
    id: `F29-${id}`,
    route: `GET ${ADMIN}/tokens`,
    actor: 'admin',
    query,
    expect: { status: 200, minRows: 1, bodyMatches: { nextCursor } },
    read: {
      sql: `SELECT ${tokenColumns()}, t.user_id, u.email, u.pat_allowed
              FROM personal_access_tokens t JOIN users u ON u.id = t.user_id
             WHERE ${where} ORDER BY t.id DESC`,
      shape: 'array',
      path: 'tokens',
      fields: ADMIN_TOKEN_FIELDS,
      strict: true,
    },
  };
}

function usage(
  id: string,
  query: Record<string, SqlArg>,
  where: string,
  totals: { requests: number; refused: number },
): CallCase {
  return {
    id: `F29-${id}`,
    route: `GET ${ADMIN}/usage`,
    actor: 'admin',
    query: {
      // Moved to the start of its hour.
      from: '2026-01-10T10:20:00Z',
      to: '2026-01-10T12:00:00Z',
      ...query,
    },
    expect: {
      status: 200,
      minRows: 1,
      bodyMatches: {
        from: '2026-01-10T10:00:00.000Z',
        to: '2026-01-10T12:00:00.000Z',
        totals,
      },
    },
    read: {
      sql: `SELECT hour, sum(request_count) AS requests, sum(refused_count) AS refused
              FROM pat_usage_hourly WHERE ${where} GROUP BY hour ORDER BY hour`,
      shape: 'array',
      path: 'buckets',
      fields: {
        hour: { col: 'hour', as: 'iso' },
        requests: { col: 'requests', as: 'number' },
        refused: { col: 'refused', as: 'number' },
      },
      strict: true,
    },
  };
}

function revokes(token: keyof typeof P): WriteSpec {
  return {
    watch: ['personal_access_tokens'],
    delta: {
      updated: [
        {
          table: 'personal_access_tokens',
          where: `id = @${token}.id`,
          changed: {},
          anyChange: ['revoked_at'],
        },
      ],
    },
    after: [
      `(SELECT revoked_at > now() - interval '1 minute' FROM personal_access_tokens WHERE id = @${token}.id)`,
    ],
  };
}

/** A request the rules for tokens refuse; the schema stays unchanged. */
function refused(
  id: string,
  route: RouteKey,
  token: string,
  status: number,
  error: string,
  extra: Partial<CallCase> = {},
): CallCase {
  return {
    id: `F29-${id}`,
    route,
    actor: 'anon',
    headers: bearer(token),
    expect: { status, bodyMatches: { error } },
    ...extra,
  };
}

const createBody = (
  expiresAt: string | null,
  name: string = 'weekly report',
) => ({ name, expiresAt });

/** The state of the settings as the admin routes return it. */
const settingsBody = (enabled: boolean, maxLifetimeDays: number | null) => ({
  enabled,
  forcedOffByEnv: false,
  maxLifetimeDays,
  envMaxLifetimeDays: null,
});

export const f29AccessTokens: ContractFamily = {
  id: 'F29',
  name: 'access-tokens',
  cases: [
    // --- the user's own tokens ---------------------------------------------------------------
    ownList('list', 'owner', { state: 'available', maxLifetimeDays: null }),
    ownList('list-expired', 'member', {
      state: 'available',
      maxLifetimeDays: null,
    }),
    ownList('list-not-allowed', 'author', {
      state: 'user_not_allowed',
      maxLifetimeDays: null,
    }),
    ownList(
      'list-disabled',
      'owner',
      { state: 'disabled', maxLifetimeDays: null },
      { arrange: TOKENS_OFF },
    ),
    ownList(
      // The maximum shortens the token without an expiry, and the one with a later one.
      'list-max-lifetime',
      'owner',
      { state: 'available', maxLifetimeDays: 30 },
      {
        arrange: MAX_30_DAYS,
        expires: `least(t.expires_at, t.created_at + interval '720 hours')`,
      },
    ),
    {
      id: 'F29-list-anon',
      route: `GET ${OWN}`,
      actor: 'anon',
      expect: { status: 401 },
    },
    {
      id: 'F29-create',
      route: `POST ${OWN}`,
      actor: 'owner',
      body: createBody('2098-05-01T00:00:00+02:00', ' weekly report '),
      expect: {
        status: 201,
        bodyMatches: {
          name: 'weekly report',
          expiresAt: '2098-04-30T22:00:00.000Z',
          lastUsedAt: null,
          revokedAt: null,
          status: 'active',
        },
      },
      write: {
        watch: ['personal_access_tokens'],
        delta: {
          inserted: [
            {
              table: 'personal_access_tokens',
              where: 'id = $id',
              check: [
                'user_id = @owner.id',
                `name = 'weekly report'`,
                `expires_at = '2098-04-30T22:00:00Z'`,
                `$token ~ '^lhp_[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}'`,
                `slug = split_part(substr($token, 5), '-', 1)`,
                // The value itself is stored nowhere.
                `strpos(part_a_hash || part_b_hash || part_b_salt, split_part($token, '-', 2)) = 0`,
                `strpos(part_a_hash || part_b_hash || part_b_salt, split_part($token, '-', 3)) = 0`,
              ],
            },
          ],
        },
      },
    },
    {
      // The name of a revoked token is free again; without a maximum a token may never expire.
      id: 'F29-create-name-of-revoked',
      route: `POST ${OWN}`,
      actor: 'owner',
      body: createBody(null, P.ownerRevokedPat.name),
      expect: { status: 201, bodyMatches: { expiresAt: null } },
      write: {
        watch: ['personal_access_tokens'],
        delta: {
          inserted: [
            {
              table: 'personal_access_tokens',
              where: 'id = $id',
              check: ['user_id = @owner.id', 'expires_at IS NULL'],
            },
          ],
        },
      },
    },
    {
      id: 'F29-create-name-taken',
      route: `POST ${OWN}`,
      actor: 'owner',
      body: createBody(null, P.ownerPat.name),
      expect: { status: 409, bodyMatches: { error: 'pat_name_taken' } },
    },
    {
      id: 'F29-create-too-long',
      route: `POST ${OWN}`,
      actor: 'owner',
      arrange: MAX_30_DAYS,
      body: createBody('2098-05-01T00:00:00Z'),
      expect: { status: 400, bodyMatches: { error: 'pat_lifetime_exceeded' } },
    },
    {
      id: 'F29-create-no-expiry-with-max',
      route: `POST ${OWN}`,
      actor: 'owner',
      arrange: MAX_30_DAYS,
      body: createBody(null),
      expect: { status: 400, bodyMatches: { error: 'pat_lifetime_exceeded' } },
    },
    {
      id: 'F29-create-in-past',
      route: `POST ${OWN}`,
      actor: 'owner',
      body: createBody('2026-01-01T00:00:00Z'),
      expect: { status: 400, bodyMatches: { error: 'expiry_in_past' } },
    },
    {
      id: 'F29-create-without-zone',
      route: `POST ${OWN}`,
      actor: 'owner',
      body: createBody('2098-05-01T00:00:00'),
      expect: { status: 400 },
    },
    {
      id: 'F29-create-disabled',
      route: `POST ${OWN}`,
      actor: 'owner',
      arrange: TOKENS_OFF,
      body: createBody(null),
      expect: { status: 403, bodyMatches: { error: 'pat_disabled' } },
    },
    {
      id: 'F29-create-not-allowed',
      route: `POST ${OWN}`,
      actor: 'author',
      body: createBody(null),
      expect: { status: 403, bodyMatches: { error: 'pat_user_not_allowed' } },
    },
    {
      id: 'F29-revoke',
      route: `DELETE ${OWN}/:id`,
      actor: 'owner',
      params: { id: '@ownerPat.id' },
      expect: { status: 204 },
      write: revokes('ownerPat'),
    },
    {
      // The date of the first revocation stays.
      id: 'F29-revoke-again',
      route: `DELETE ${OWN}/:id`,
      actor: 'owner',
      params: { id: '@ownerRevokedPat.id' },
      expect: { status: 204 },
      noDb: true,
    },
    {
      id: 'F29-revoke-foreign',
      route: `DELETE ${OWN}/:id`,
      actor: 'member',
      params: { id: '@ownerPat.id' },
      expect: { status: 404 },
    },

    // --- the admin's routes ------------------------------------------------------------------
    {
      id: 'F29-settings',
      route: `GET ${ADMIN}/settings`,
      actor: 'admin',
      expect: { status: 200, bodyMatches: settingsBody(true, null) },
      noDb: true,
    },
    {
      // No admin has ever saved the settings: a fresh install, or one just upgraded.
      id: 'F29-settings-default',
      route: `GET ${ADMIN}/settings`,
      actor: 'admin',
      arrange: { sql: `DELETE FROM server_settings WHERE key = 'pat'` },
      expect: { status: 200, bodyMatches: settingsBody(false, 365) },
      noDb: true,
    },
    {
      id: 'F29-settings-member',
      route: `GET ${ADMIN}/settings`,
      actor: 'member',
      expect: { status: 403 },
    },
    {
      id: 'F29-settings-update',
      route: `PUT ${ADMIN}/settings`,
      actor: 'admin',
      body: { enabled: false, maxLifetimeDays: 90 },
      expect: { status: 200, bodyMatches: settingsBody(false, 90) },
      write: {
        watch: ['server_settings'],
        delta: {
          updated: [
            {
              table: 'server_settings',
              where: `key = 'pat'`,
              changed: { value: { enabled: false, maxLifetimeDays: 90 } },
              anyChange: ['updated_at'],
            },
          ],
        },
      },
    },
    {
      id: 'F29-settings-update-invalid',
      route: `PUT ${ADMIN}/settings`,
      actor: 'admin',
      body: { enabled: true, maxLifetimeDays: 0 },
      expect: { status: 400 },
    },
    {
      id: 'F29-settings-update-member',
      route: `PUT ${ADMIN}/settings`,
      actor: 'member',
      body: { enabled: false, maxLifetimeDays: 90 },
      expect: { status: 403 },
    },
    adminList('admin-list', {}, 'true'),
    adminList('admin-list-user', { userId: '@owner.id' }, 't.user_id = 2'),
    adminList(
      'admin-list-active',
      { status: 'active' },
      't.revoked_at IS NULL AND t.expires_at IS NULL',
    ),
    adminList('admin-list-expired', { status: 'expired' }, 't.id = 3'),
    adminList(
      'admin-list-revoked',
      { status: 'revoked' },
      't.revoked_at IS NOT NULL',
    ),
    adminList('admin-list-first-page', { limit: 2 }, 't.id IN (5, 4)', '4'),
    adminList('admin-list-last-page', { limit: 3, cursor: '4' }, 't.id < 4'),
    {
      id: 'F29-admin-list-bad-status',
      route: `GET ${ADMIN}/tokens`,
      actor: 'admin',
      query: { status: 'lost' },
      expect: { status: 400 },
    },
    {
      id: 'F29-admin-list-member',
      route: `GET ${ADMIN}/tokens`,
      actor: 'member',
      expect: { status: 403 },
    },
    {
      id: 'F29-admin-revoke',
      route: `DELETE ${ADMIN}/tokens/:id`,
      actor: 'admin',
      params: { id: '@ownerPat.id' },
      expect: { status: 204 },
      write: revokes('ownerPat'),
    },
    {
      id: 'F29-admin-revoke-again',
      route: `DELETE ${ADMIN}/tokens/:id`,
      actor: 'admin',
      params: { id: '@ownerRevokedPat.id' },
      expect: { status: 204 },
      noDb: true,
    },
    {
      id: 'F29-admin-revoke-unknown',
      route: `DELETE ${ADMIN}/tokens/:id`,
      actor: 'admin',
      params: { id: 999 },
      expect: { status: 404 },
    },
    {
      id: 'F29-admin-revoke-member',
      route: `DELETE ${ADMIN}/tokens/:id`,
      actor: 'member',
      params: { id: '@ownerPat.id' },
      expect: { status: 403 },
    },
    {
      id: 'F29-allow',
      route: 'PUT /api/v1/admin/users/:id/pat-allowed',
      actor: 'admin',
      params: { id: '@author.id' },
      body: { allowed: true },
      expect: { status: 200, bodyMatches: { userId: 5, allowed: true } },
      write: {
        watch: ['users'],
        delta: {
          updated: [
            {
              table: 'users',
              where: 'id = @author.id',
              changed: { pat_allowed: true },
            },
          ],
        },
      },
    },
    {
      id: 'F29-allow-unknown-user',
      route: 'PUT /api/v1/admin/users/:id/pat-allowed',
      actor: 'admin',
      params: { id: 999 },
      body: { allowed: true },
      expect: { status: 404 },
    },
    {
      id: 'F29-allow-member',
      route: 'PUT /api/v1/admin/users/:id/pat-allowed',
      actor: 'member',
      params: { id: '@author.id' },
      body: { allowed: true },
      expect: { status: 403 },
    },
    usage('usage', {}, 'true', { requests: 15, refused: 4 }),
    usage('usage-user', { userId: '@owner.id' }, 'user_id = 2', {
      requests: 12,
      refused: 1,
    }),
    usage('usage-token', { tokenId: '@memberExpiredPat.id' }, 'token_id = 3', {
      requests: 3,
      refused: 3,
    }),
    usage(
      'usage-one-hour',
      { to: '2026-01-10T12:00:00Z', from: '2026-01-10T10:00:00Z', tokenId: 1 },
      'token_id = 1',
      { requests: 12, refused: 1 },
    ),
    {
      id: 'F29-usage-empty-period',
      route: `GET ${ADMIN}/usage`,
      actor: 'admin',
      query: { from: '2026-01-10T12:00:00Z', to: '2026-01-10T12:00:00Z' },
      expect: { status: 400 },
    },
    {
      id: 'F29-usage-member',
      route: `GET ${ADMIN}/usage`,
      actor: 'member',
      query: { from: '2026-01-10T10:00:00Z', to: '2026-01-10T12:00:00Z' },
      expect: { status: 403 },
    },

    // --- requests with a token ---------------------------------------------------------------
    {
      id: 'F29-token-reads',
      route: 'GET /api/v1/repositories/:repoId/sessions/ids',
      actor: 'anon',
      headers: bearer(P.ownerPat.token),
      params: { repoId: '@R1.id' },
      expect: { status: 200 },
      sameExpectedAs: 'F17-ids',
    },
    {
      // The owner of the token, not of the cookie.
      id: 'F29-token-wins-over-cookie',
      route: 'GET /api/v1/auth/me',
      actor: 'member',
      headers: bearer(P.ownerPat.token),
      expect: { status: 200, bodyMatches: { id: 2 } },
      noDb: true,
    },
    {
      id: 'F29-token-foreign-repo',
      route: 'GET /api/v1/repositories/:repoId',
      actor: 'anon',
      headers: bearer(P.ownerPat.token),
      params: { repoId: '@R3.id' },
      expect: { status: 404 },
    },
    refused(
      'token-write',
      'PUT /api/v1/repositories/:repoId/settings/user',
      P.ownerPat.token,
      403,
      'pat_read_only',
      { params: { repoId: '@R1.id' }, body: { config: {} } },
    ),
    refused(
      // The cookie of the same user would allow it.
      'token-write-with-cookie',
      'DELETE /api/v1/sessions/:sessionId',
      P.ownerPat.token,
      403,
      'pat_read_only',
      { actor: 'owner', params: { sessionId: '@s01.sessionId' } },
    ),
    refused(
      'token-creates-token',
      `POST ${OWN}`,
      P.ownerPat.token,
      403,
      'pat_read_only',
      { body: createBody(null) },
    ),
    refused(
      'token-creates-api-key',
      'POST /api/v1/api-keys',
      P.ownerPat.token,
      403,
      'pat_read_only',
      { body: { name: 'from a token' } },
    ),
    refused(
      'token-changes-password',
      'POST /api/v1/auth/change-password',
      P.ownerPat.token,
      403,
      'pat_read_only',
      { body: {} },
    ),
    refused(
      'token-lists-tokens',
      `GET ${OWN}`,
      P.ownerPat.token,
      403,
      'pat_route_not_allowed',
    ),
    refused(
      'token-lists-api-keys',
      'GET /api/v1/api-keys',
      P.ownerPat.token,
      403,
      'pat_route_not_allowed',
    ),
    refused(
      // Unmarked inside an open prefix: the raw logs are read through `logs/parts`.
      'token-legacy-logs',
      'GET /api/v1/repositories/:repoId/sessions/:sessionId/logs',
      P.ownerPat.token,
      403,
      'pat_route_not_allowed',
      { params: { repoId: '@R1.id', sessionId: '@s01.sessionId' } },
    ),
    ...(
      [
        ['users', 'GET /api/v1/admin/users'],
        ['settings', `GET ${ADMIN}/settings`],
        ['tokens', `GET ${ADMIN}/tokens`],
        ['retention', 'GET /api/v1/admin/retention'],
      ] satisfies Array<[string, RouteKey]>
    ).map(([name, route]) =>
      refused(
        `admin-token-${name}`,
        route,
        P.adminPat.token,
        403,
        'pat_route_not_allowed',
      ),
    ),
    refused(
      'token-wrong-secret',
      'GET /api/v1/teams',
      OWNER_PAT_WRONG_SECRET,
      401,
      'pat_invalid',
    ),
    refused(
      // Not on the cookie either.
      'token-malformed-with-cookie',
      'GET /api/v1/teams',
      'lhp_not-a-token',
      401,
      'pat_invalid',
      { actor: 'owner' },
    ),
    refused(
      'token-revoked',
      'GET /api/v1/teams',
      P.ownerRevokedPat.token,
      401,
      'pat_revoked',
    ),
    refused(
      'token-expired',
      'GET /api/v1/teams',
      P.memberExpiredPat.token,
      401,
      'pat_expired',
    ),
    refused(
      'token-expired-by-max-lifetime',
      'GET /api/v1/teams',
      P.ownerPat.token,
      401,
      'pat_expired',
      { arrange: MAX_30_DAYS },
    ),
    refused(
      'token-disabled',
      'GET /api/v1/teams',
      P.ownerPat.token,
      401,
      'pat_disabled',
      { arrange: TOKENS_OFF },
    ),
    refused(
      'token-user-not-allowed',
      'GET /api/v1/teams',
      P.authorPat.token,
      401,
      'pat_user_not_allowed',
    ),
    refused(
      // The caller does not learn that the token exists.
      'token-disabled-account',
      'GET /api/v1/teams',
      P.ownerPat.token,
      401,
      'pat_invalid',
      {
        arrange: {
          sql: `UPDATE users SET disabled_at = now() WHERE id = ${P.ownerPat.userId}`,
        },
      },
    ),
    {
      // Hook routes read only `X-API-Key`, where a token is an invalid key.
      id: 'F29-token-as-api-key',
      route: 'POST /api/v2/logs',
      actor: 'anon',
      headers: { 'X-API-Key': P.ownerPat.token },
      query: { sessionId: 'w1-pat', type: 'artisyn' },
      expect: { status: 401 },
    },
    {
      id: 'F29-api-key-as-token',
      route: 'GET /api/v1/teams',
      actor: 'anon',
      headers: bearer(WORLD_V1.apiKeys.ownerKey.key),
      expect: { status: 401 },
    },
  ],
};
