/**
 * pat.ts — personal access tokens through the public API: what an admin switches on, what a user
 * creates, and a request a script sends with the token.
 *
 * Tokens are off on a fresh stand and the switch belongs to the whole server, so on a shared stand a
 * scenario only ever turns them on (`allowPats`). One that turns them off runs on a stand of its own.
 */
import { expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { ScenarioUser } from '../fixtures';
import type {
  CreatedPersonalAccessToken,
  PatAdminSettings,
  PersonalAccessTokensResponse,
} from '../../../client/src/models/personal-access-tokens';

export const PAT_RE = /^lhp_[a-z0-9]{6}-[a-z0-9]{26}-[a-z0-9]{26}$/;
export const OWN_PATS = '/api/v1/personal-access-tokens';
const DAY_MS = 86_400_000;

export const daysAhead = (days: number): string => new Date(Date.now() + days * DAY_MS).toISOString();

export const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

export async function savePatSettings(admin: ScenarioUser, enabled: boolean, maxLifetimeDays: number | null): Promise<PatAdminSettings> {
  const res = await admin.api.put('/api/v1/admin/pat/settings', { data: { enabled, maxLifetimeDays } });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

export async function setPatAllowed(admin: ScenarioUser, user: ScenarioUser, allowed: boolean): Promise<void> {
  const res = await admin.api.put(`/api/v1/admin/users/${user.id}/pat-allowed`, { data: { allowed } });
  expect(res.status(), await res.text()).toBe(200);
}

/** Turns tokens on for the server, with the default maximum lifetime, and for `user`. */
export async function allowPats(admin: ScenarioUser, user: ScenarioUser): Promise<void> {
  await savePatSettings(admin, true, 365);
  await setPatAllowed(admin, user, true);
}

export async function createPat(
  user: ScenarioUser,
  name: string,
  expiresAt: string | null = daysAhead(30),
): Promise<CreatedPersonalAccessToken> {
  const res = await user.api.post(OWN_PATS, { data: { name, expiresAt } });
  expect(res.status(), await res.text()).toBe(201);
  const token: CreatedPersonalAccessToken = await res.json();
  expect(token.token).toMatch(PAT_RE);
  return token;
}

export async function ownPats(user: ScenarioUser): Promise<PersonalAccessTokensResponse> {
  const res = await user.api.get(OWN_PATS);
  expect(res.status()).toBe(200);
  return res.json();
}

/** Expects `status` with the stable error code `error`. */
export async function expectRefused(pending: Promise<APIResponse>, status: number, error: string, what?: string): Promise<APIResponse> {
  const res = await pending;
  const text = await res.text();
  expect(res.status(), `${what ?? res.url()}: ${text}`).toBe(status);
  expect(JSON.parse(text), what ?? res.url()).toMatchObject({ error });
  return res;
}

/** A cheap request with the token; `api` must carry no session. */
export const readWith = (api: APIRequestContext, token: string): Promise<APIResponse> =>
  api.get('/api/v1/repositories', { headers: bearer(token) });
