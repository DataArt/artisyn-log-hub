import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import * as schema from '../database/schema';
import {
  sessionNotFound,
  type AuthUser,
  type RepositoriesService,
  type RepositoryRow,
} from './repositories.service';
import { teamSessionRulesCondition } from './team-member-repos.sql';

/** What a caller admitted to a session's raw logs may read them by. */
export interface SessionLogsAccess {
  /** The repository row `assertRepoAccess` resolved. */
  repo: RepositoryRow;
  /** Internal `sessions.id` of the requested (root) session. */
  sessionRowId: number;
  harnessSnapshotId: string | null;
  /** The artisyn log owner — the session owner, not the caller. */
  ownerUserId: number | undefined;
}

/**
 * The access chain of the session raw-log routes (`/logs` and `/logs/delta`), so both answer
 * with the same errors by construction:
 *
 * - 400 when `teamId` is not a positive integer;
 * - whatever `assertRepoAccess` throws;
 * - 404 when the session is not linked (through its artisyn log) to this repo — or, in a team
 *   view, to one of the team's rows for the same `repoUrl` owned by a current member — or
 *   has been soft-deleted, or — in a team view, its owner included — is hidden by the session
 *   rules of the team's link;
 * - 404 when the session's owner is not visible to the caller (FR-6: "not yours" answers
 *   like "no such session");
 * - 403 when the owner is visible but the caller's team role does not reach raw logs.
 *   Since 2026-12-09 every role that sees the team (owner, `manager`, `adlc trainer`)
 *   reaches them, so this is a guard rather than a reachable answer for a restricted team.
 */
export async function resolveSessionLogsAccess(
  db: DrizzleDb,
  repositoriesService: RepositoriesService,
  user: AuthUser,
  repoId: number,
  sessionId: string,
  teamId: number | undefined,
): Promise<SessionLogsAccess> {
  if (teamId !== undefined && teamId <= 0) {
    throw new BadRequestException('teamId must be a positive integer');
  }

  const repo = await repositoriesService.assertRepoAccess(user, repoId, teamId);
  const repoIds = await repositoriesService.resolveRepoIds(
    repoId,
    repo.repoUrl,
    teamId,
  );
  const repoCondition =
    repoIds.length === 1
      ? eq(schema.logRepositories.repoId, repoIds[0])
      : inArray(schema.logRepositories.repoId, repoIds);

  const scope = await repositoriesService.resolveTeamScope(user, teamId);

  // Step 1: verify session belongs to this repo (or any team-member repo with the
  // same repoUrl) via the artisyn log's repo link.
  // (Only artisyn logs are linked in log_repositories; claude logs share the session row.)
  // Also reject if the session has been soft-deleted, or is hidden by the team link's session
  // rules: checked here, before the owner shortcut of step 1b.
  const [sessionCheck] = await db
    .select({
      sessionRowId: schema.sessions.id,
      harnessSnapshotId: schema.sessions.harnessSnapshotId,
    })
    .from(schema.sessions)
    .innerJoin(schema.logs, eq(schema.logs.sessionId, schema.sessions.id))
    .innerJoin(
      schema.logRepositories,
      eq(schema.logRepositories.logId, schema.logs.id),
    )
    .where(
      and(
        eq(schema.sessions.sessionId, sessionId),
        repoCondition,
        eq(schema.logs.logType, 'artisyn'),
        eq(schema.sessions.deleted, false),
        teamSessionRulesCondition(scope, {
          rootId: sql`${schema.sessions.id}`,
          repoId: sql`${schema.logRepositories.repoId}`,
        }),
      ),
    );

  if (!sessionCheck) throw new NotFoundException('Session logs not found');

  // Step 1b: owner-only guard — non-owner callers receive 403 Forbidden unless a
  // team rule below admits them. The app admin role grants no bypass.
  const [sessionOwnerRow] = await db
    .select({ userId: schema.logs.userId })
    .from(schema.logs)
    .where(
      and(
        eq(schema.logs.sessionId, sessionCheck.sessionRowId),
        eq(schema.logs.logType, 'artisyn'),
      ),
    );
  if (sessionOwnerRow?.userId !== user.id) {
    // Co-owner exception: the owner or a `manager` of the team this repo/session is
    // shared with may fetch any member's session logs.
    const isTeamOwnerCaller =
      teamId !== undefined &&
      (await repositoriesService.isTeamOwnerOrManager(teamId, user.id));

    // This route returns the raw conversation, so the team access
    // mode reaches it through two extra conditions, both only in a `restricted` team:
    //
    // - the co-owner exception above additionally requires the target member to have
    //   acknowledged the disclosure — an unacknowledged member is invisible to
    //   the team's owner and managers everywhere, this route included;
    // - a second clause admits an `adlc trainer` (`team-with-prompts` without being an
    //   owner or manager), under the same acknowledgement condition.
    //
    // In a `transparent` team every member sees everything, raw logs included — the old
    // "raw logs stay owner-only" rule no longer applies there. FR-2: only while the session
    // owner is a current member, which the member-row set above already guarantees (it
    // keeps current members' rows only), re-checked here against the owner itself.
    const ownerId = sessionOwnerRow?.userId;
    if (teamId === undefined || ownerId === undefined) {
      throw sessionNotFound();
    }

    if (scope.accessMode === 'transparent') {
      if (!(await isCurrentMember(db, teamId, ownerId))) {
        throw sessionNotFound();
      }
    } else {
      // Restricted: an owner the caller may not see at all is "not yours" (404); a visible
      // owner whose raw logs the caller's role does not reach is a role refusal (403).
      const ownerVisible =
        scope.visibleUserIds !== null && scope.visibleUserIds.includes(ownerId);
      if (!ownerVisible) {
        throw sessionNotFound();
      }
      if (!(isTeamOwnerCaller || scope.visibility === 'team-with-prompts')) {
        throw new ForbiddenException();
      }
    }
  }

  return {
    repo,
    sessionRowId: sessionCheck.sessionRowId,
    harnessSnapshotId: sessionCheck.harnessSnapshotId,
    ownerUserId: sessionOwnerRow?.userId,
  };
}

/** Is `userId` a current member of `teamId`? */
async function isCurrentMember(
  db: DrizzleDb,
  teamId: number,
  userId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ userId: schema.teamMembers.userId })
    .from(schema.teamMembers)
    .where(
      and(
        eq(schema.teamMembers.teamId, teamId),
        eq(schema.teamMembers.userId, userId),
      ),
    );
  return row !== undefined;
}
