/**
 * teams.ts — team set-up through the public API (create, invite, accept, roles) and a second
 * browser for another user, for the S-TEAM / S-ACC scenarios.
 */
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { ScenarioUser } from '../fixtures';

export type TeamAccessMode = 'restricted' | 'transparent';

export interface TeamInvitation {
  id: number;
  teamId: number;
  teamName: string | null;
  accessMode: TeamAccessMode | null;
  inviterId: number;
  inviteeId: number;
  inviteeEmail: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
}

export interface MemberRoles {
  canInvite?: boolean;
  isManager?: boolean;
  isAdlcTrainer?: boolean;
}

/** `POST /api/v1/teams` as `owner`; returns the new team id. */
export async function createTeam(owner: ScenarioUser, name: string): Promise<number> {
  const res = await owner.api.post('/api/v1/teams', { data: { name } });
  expect(res.status(), `create team ${name}`).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

/** `POST /api/v1/teams/:id/invitations` as `inviter`; returns the pending invitation. */
export async function invite(inviter: ScenarioUser, teamId: number, email: string): Promise<TeamInvitation> {
  const res = await inviter.api.post(`/api/v1/teams/${teamId}/invitations`, { data: { email } });
  expect(res.status(), `invite ${email} into team ${teamId}`).toBe(201);
  return (await res.json()) as TeamInvitation;
}

/** Invites `member` and accepts as them with the team's current access mode (the disclosure). */
export async function inviteAndAccept(
  owner: ScenarioUser,
  member: ScenarioUser,
  teamId: number,
  accessMode: TeamAccessMode = 'restricted',
): Promise<TeamInvitation> {
  const inv = await invite(owner, teamId, member.email);
  const res = await member.api.patch(`/api/v1/invitations/${inv.id}`, {
    data: { action: 'accept', acknowledgedAccessMode: accessMode },
  });
  expect(res.status(), `${member.email} accepts team ${teamId}`).toBe(200);
  return inv;
}

/**
 * `PATCH /api/v1/teams/:teamId/members/:userId` as the owner or a manager (a manager is a
 * co-owner since 2026-12-09; only the owner's own row stays the owner's).
 */
export async function setMemberRoles(actor: ScenarioUser, teamId: number, userId: number, roles: MemberRoles) {
  const res = await actor.api.patch(`/api/v1/teams/${teamId}/members/${userId}`, { data: roles });
  expect(res.status(), `roles of ${userId} in team ${teamId}`).toBe(200);
}

/**
 * `GET /api/v1/teams/:teamId/invitations` — the team's pending invitations, whoever sent them;
 * the owner and the managers only (anyone else gets 404).
 */
export async function listTeamInvitations(actor: ScenarioUser, teamId: number): Promise<TeamInvitation[]> {
  const res = await actor.api.get(`/api/v1/teams/${teamId}/invitations`);
  expect(res.status(), `team ${teamId} invitations as ${actor.email}`).toBe(200);
  return (await res.json()) as TeamInvitation[];
}

/**
 * `POST /api/v1/teams/:teamId/repositories` as the owner or a manager; returns the link (`team_repositories`)
 * id once the team's background recompute of that URL is done — the list reports
 * `recomputePending: false` for the link (team_repo_recompute_queue drained).
 */
export async function addTeamRepo(owner: ScenarioUser, teamId: number, repoUrl: string): Promise<number> {
  const res = await owner.api.post(`/api/v1/teams/${teamId}/repositories`, { data: { repoUrl } });
  expect(res.status(), `add ${repoUrl} to team ${teamId}`).toBe(201);
  const linkId = ((await res.json()) as { id: number }).id;
  await expect
    .poll(
      async () => {
        const list = await owner.api.get(`/api/v1/teams/${teamId}/repositories`);
        const rows = (await list.json()) as Array<{ id: number; recomputePending: boolean }>;
        return rows.find((r) => r.id === linkId)?.recomputePending;
      },
      { message: `team ${teamId}: background recompute of ${repoUrl}`, timeout: 60_000 },
    )
    .toBe(false);
  return linkId;
}

export interface SessionRules {
  defaultPolicy: 'allow' | 'deny';
  rules: Array<{ id: number; expression: string }>;
  status: 'applied' | 'applying' | 'failed';
}

/** One link of `GET /api/v1/teams/:teamId/repositories`. */
export async function teamRepoLink(
  viewer: ScenarioUser,
  teamId: number,
  linkId: number,
): Promise<{ id: number; repoUrl: string; sessionCount: number; sessionRules: SessionRules }> {
  const res = await viewer.api.get(`/api/v1/teams/${teamId}/repositories`);
  expect(res.status(), `repositories of team ${teamId}`).toBe(200);
  const links: Array<{ id: number; repoUrl: string; sessionCount: number; sessionRules: SessionRules }> = await res.json();
  const link = links.find((l) => l.id === linkId);
  if (!link) throw new Error(`team ${teamId} has no repository link ${linkId}`);
  return link;
}

/** Waits until the existing sessions of the link are checked against its saved session rules. */
export async function waitForSessionRules(viewer: ScenarioUser, teamId: number, linkId: number): Promise<void> {
  await expect
    .poll(async () => (await teamRepoLink(viewer, teamId, linkId)).sessionRules.status, {
      message: `session rules of link ${linkId} are applied`,
      timeout: 30_000,
    })
    .toBe('applied');
}

/** Replaces the session rules of a link as the owner or a manager and waits until they are applied. */
export async function saveSessionRules(
  actor: ScenarioUser,
  teamId: number,
  linkId: number,
  defaultPolicy: SessionRules['defaultPolicy'],
  expressions: string[] = [],
): Promise<void> {
  const res = await actor.api.put(`/api/v1/teams/${teamId}/repositories/${linkId}/session-rules`, {
    data: { defaultPolicy, rules: expressions.map((expression) => ({ expression })) },
  });
  expect(res.status(), `session rules of link ${linkId}: ${await res.text()}`).toBe(200);
  await waitForSessionRules(actor, teamId, linkId);
}

/** `DELETE /api/v1/teams/:teamId/repositories/:linkId/link` — drops the link only, sessions stay. */
export async function unlinkTeamRepo(owner: ScenarioUser, teamId: number, linkId: number) {
  const res = await owner.api.delete(`/api/v1/teams/${teamId}/repositories/${linkId}/link`);
  expect(res.status(), `unlink ${linkId} from team ${teamId}`).toBe(204);
}

/**
 * `DELETE /api/v1/teams/:teamId/repositories/:linkId` — removes the repository from the team.
 * Unlink-only since 2026-12-04 public-deploy-hardening FR-4: no member's data is deleted.
 */
export async function removeTeamRepo(owner: ScenarioUser, teamId: number, linkId: number) {
  const res = await owner.api.delete(`/api/v1/teams/${teamId}/repositories/${linkId}`);
  expect(res.status(), `remove ${linkId} from team ${teamId}`).toBe(204);
}

/** `DELETE /api/v1/teams/:teamId` as the owner. */
export async function deleteTeam(owner: ScenarioUser, teamId: number) {
  const res = await owner.api.delete(`/api/v1/teams/${teamId}`);
  expect(res.status(), `delete team ${teamId}`).toBe(204);
}

/** Session storage key of `useNewUserNudge`: set, a new user is not bounced from /#/main to /#/api-keys. */
const NUDGE_DONE_KEY = 'artisyn:newUserNudgeDone';

/** Marks the new-user nudge as done for every document `target` (a page or a whole context) loads. */
export async function skipNewUserNudge(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript((key) => {
    try {
      sessionStorage.setItem(key, '1');
    } catch {
      // storage disabled — the nudge treats that as "already done" too
    }
  }, NUDGE_DONE_KEY);
}

/** A separate browser (own cookies) signed in as `user`, on `path`. Close the context when done. */
export async function browserAs(
  browser: Browser,
  baseURL: string,
  user: ScenarioUser,
  path = '/#/teams',
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL });
  await skipNewUserNudge(context);
  const page = await context.newPage();
  await user.signIn(page);
  await page.goto(path);
  return { context, page };
}
