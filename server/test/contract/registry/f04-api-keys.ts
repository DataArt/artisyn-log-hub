// F04 — API keys (docs/qaa-overview/scenarios/05 §F04). The plain key is only ever returned
// once; the DB keeps the 6-char slug and the hashes. New keys are format 2 (FR-29):
// `<slug>-<partA>-<partB>`, argon2id of partA in key_hash, salted SHA3-256 of partB.
import type { ContractFamily, ReadSpec } from '../types';

const LIST: Omit<ReadSpec, 'args'> = {
  sql: `SELECT id, name, slug, created_at, expires_at, format_version
          FROM api_keys WHERE user_id = $1 ORDER BY id`,
  shape: 'array',
  fields: {
    id: 'id',
    name: 'name',
    slug: 'slug',
    created_at: { col: 'created_at', as: 'iso' },
    expires_at: { col: 'expires_at', as: 'iso?' },
    formatVersion: { col: 'format_version', as: 'number' },
  },
  // No key_hash, no part_b_*, no plain key.
  strict: true,
};

export const f04ApiKeys: ContractFamily = {
  id: 'F04',
  name: 'api-keys',
  cases: [
    {
      id: 'F04-list',
      route: 'GET /api/v1/api-keys',
      actor: 'owner',
      expect: { status: 200, minRows: 2 },
      read: { ...LIST, args: ['@owner.id'] },
    },
    {
      // Another user sees only their own key.
      id: 'F04-list-member',
      route: 'GET /api/v1/api-keys',
      actor: 'member',
      expect: { status: 200, minRows: 1 },
      read: { ...LIST, args: ['@member.id'] },
    },
    {
      id: 'F04-list-anon',
      route: 'GET /api/v1/api-keys',
      actor: 'anon',
      expect: { status: 401 },
    },
    {
      id: 'F04-create',
      route: 'POST /api/v1/api-keys',
      actor: 'owner',
      body: { name: 'upload-key' },
      expect: { status: 201, bodyMatches: { name: 'upload-key' } },
      write: {
        watch: ['api_keys'],
        delta: {
          inserted: [
            {
              table: 'api_keys',
              where: `user_id = @owner.id AND name = 'upload-key'`,
              check: [
                'id = $id',
                'slug = left($key, 6)',
                'slug = $slug',
                'expires_at IS NULL',
                'format_version = 2',
                "$key ~ '^[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}$'",
                // chr(36) = '$', which would read as a response-field token here.
                "key_hash LIKE chr(36) || 'argon2id' || chr(36) || '%'",
                'part_b_hash IS NOT NULL AND part_b_salt IS NOT NULL',
                "strpos(key_hash || part_b_hash, split_part($key, '-', 2)) = 0",
                "strpos(key_hash || part_b_hash, split_part($key, '-', 3)) = 0",
              ],
            },
          ],
        },
      },
    },
    {
      // A body that is not JSON: a fixed message, never the JSON parser's own text.
      id: 'F04-create-malformed-json',
      route: 'POST /api/v1/api-keys',
      actor: 'owner',
      body: '{bad',
      headers: { 'Content-Type': 'application/json' },
      expect: { status: 400, bodyMatches: { message: 'Malformed JSON body' } },
    },
    {
      id: 'F04-rename',
      route: 'PATCH /api/v1/api-keys/:id',
      actor: 'owner',
      params: { id: '@ownerCiKey.id' },
      body: { name: 'owner-ci-key-renamed' },
      expect: { status: 200 },
      write: {
        watch: ['api_keys'],
        delta: {
          updated: [
            {
              table: 'api_keys',
              where: 'id = @ownerCiKey.id',
              changed: { name: 'owner-ci-key-renamed' },
            },
          ],
        },
      },
    },
    {
      id: 'F04-rename-foreign-key',
      route: 'PATCH /api/v1/api-keys/:id',
      actor: 'member',
      params: { id: '@ownerCiKey.id' },
      body: { name: 'stolen' },
      expect: { status: 403 },
    },
    {
      id: 'F04-rename-empty-body',
      route: 'PATCH /api/v1/api-keys/:id',
      actor: 'owner',
      params: { id: '@ownerCiKey.id' },
      body: {},
      expect: { status: 400 },
    },
    {
      id: 'F04-delete',
      route: 'DELETE /api/v1/api-keys/:id',
      actor: 'owner',
      params: { id: '@ownerCiKey.id' },
      expect: { status: 204 },
      write: {
        watch: ['api_keys'],
        delta: {
          deleted: [{ table: 'api_keys', where: 'id = @ownerCiKey.id' }],
        },
      },
    },
    {
      id: 'F04-delete-foreign-key',
      route: 'DELETE /api/v1/api-keys/:id',
      actor: 'outsider',
      params: { id: '@memberKey.id' },
      expect: { status: 403 },
    },
  ],
};
