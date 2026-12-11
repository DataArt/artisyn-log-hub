import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, ne, or } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  logRepositories,
  logs,
  repositories,
  teamRepositories,
} from '../database/schema/index';
import { SessionsService } from '../sessions/sessions.service';
import { clearSessionTombstones } from '../sessions/session-tombstone.service';
import { deletePersonalRepo, deleteTeamRepo } from './budgets/budgets-cleanup';
import { PartCacheService } from './part-cache/part-cache.service';
import { repositoryNotFound } from './repositories.service';
import { getDescendantSessionIds } from './session-tree.sql';

/** What a user's "Delete repository" removed. */
export interface UserRepoRemovalResult {
  /**
   * `repository` — nobody else had the URL, so the whole repository went (as the admin's
   * Remove does); `own-data` — other users still have it, so only the caller's repository
   * row and every session / log of theirs in it went.
   */
  removed: 'repository' | 'own-data';
}

/**
 * Hard removal of a repository: by URL for everyone (admin Repos tab) or one user's share
 * of it (the owner's Settings › Maintenance › Delete repository). No soft delete, no
 * recovery — the same deliberate product decision as account deletion.
 */
@Injectable()
export class RepositoryRemovalService {
  private readonly logger = new Logger(RepositoryRemovalService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly sessionsService: SessionsService,
    private readonly partCache: PartCacheService,
  ) {}

  /**
   * Removes `repoUrl` for every user: all `repositories` rows of the URL, every session
   * family linked to them, tombstones, personal and team budgets and the team links.
   */
  async removeByUrlInTx(tx: DrizzleDb, repoUrl: string): Promise<void> {
    const allRepoRows = await tx
      .select({ id: repositories.id })
      .from(repositories)
      .where(eq(repositories.repoUrl, repoUrl));

    if (allRepoRows.length > 0) {
      const repoIds = allRepoRows.map((r) => r.id);
      const logRepoRows = await tx
        .select({ logId: logRepositories.logId })
        .from(logRepositories)
        .where(inArray(logRepositories.repoId, repoIds));
      await this.deleteLogsAndSessionFamilies(
        tx,
        logRepoRows.map((r) => r.logId),
      );
      await tx.delete(repositories).where(eq(repositories.repoUrl, repoUrl));
    }

    // Fresh start (DD-29 of 2026-11-23-session-logs-streaming): the repository's deleted
    // sessions and their tombstones go too.
    await clearSessionTombstones(tx, { repositoryUrl: repoUrl });

    // Budgets are stored by URL with no FK (DD-13): every owner's personal budgets go too.
    await deletePersonalRepo(tx, repoUrl);

    const removedLinks = await tx
      .delete(teamRepositories) // team_repo_config rows go by FK cascade
      .where(eq(teamRepositories.repoUrl, repoUrl))
      .returning({ teamId: teamRepositories.teamId });
    for (const link of removedLinks) {
      await deleteTeamRepo(tx, link.teamId, repoUrl);
    }
  }

  /**
   * The owner of `repoId` removes the repository from their own list. When another user
   * still has a `repositories` row for the same URL, only the caller's share goes: their
   * row(s) of the URL (config, hook state, harness rows cascade), every log linked to those
   * rows, every log of theirs linked to any row of the URL, the whole session family of
   * each, their tombstones and personal budgets of the URL. Team links and the other users'
   * data stay. When nobody else has the URL, the whole repository goes
   * ({@link removeByUrlInTx}). 404 unless the caller owns `repoId`.
   */
  async removeForUser(
    repoId: number,
    userId: number,
  ): Promise<UserRepoRemovalResult> {
    const result = await this.db.transaction(async (tx) => {
      const [repo] = await tx
        .select({ repoUrl: repositories.repoUrl, userId: repositories.userId })
        .from(repositories)
        .where(eq(repositories.id, repoId))
        .for('update');
      if (!repo || repo.userId !== userId) throw repositoryNotFound();
      const { repoUrl } = repo;

      const [otherOwner] = await tx
        .select({ id: repositories.id })
        .from(repositories)
        .where(
          and(
            eq(repositories.repoUrl, repoUrl),
            ne(repositories.userId, userId),
          ),
        )
        .limit(1);

      if (!otherOwner) {
        await this.removeByUrlInTx(tx, repoUrl);
        return { removed: 'repository' as const };
      }

      const urlRepoRows = await tx
        .select({ id: repositories.id, userId: repositories.userId })
        .from(repositories)
        .where(eq(repositories.repoUrl, repoUrl));
      const ownRepoIds = urlRepoRows
        .filter((r) => r.userId === userId)
        .map((r) => r.id);
      const urlRepoIds = urlRepoRows.map((r) => r.id);

      const logRows = await tx
        .selectDistinct({ logId: logRepositories.logId })
        .from(logRepositories)
        .innerJoin(logs, eq(logs.id, logRepositories.logId))
        .where(
          or(
            inArray(logRepositories.repoId, ownRepoIds),
            and(
              inArray(logRepositories.repoId, urlRepoIds),
              eq(logs.userId, userId),
            ),
          ),
        );
      await this.deleteLogsAndSessionFamilies(
        tx,
        logRows.map((r) => r.logId),
      );

      await tx
        .delete(repositories)
        .where(
          and(
            eq(repositories.repoUrl, repoUrl),
            eq(repositories.userId, userId),
          ),
        );
      await clearSessionTombstones(tx, {
        ownerUserId: userId,
        repositoryUrl: repoUrl,
      });
      await deletePersonalRepo(tx, repoUrl, userId);
      return { removed: 'own-data' as const };
    });

    this.logger.log(
      `Repository removed by owner: repoId=${repoId} userId=${userId} removed=${result.removed}`,
    );
    return result;
  }

  /**
   * Deletes the given artisyn logs and the whole family of every session they belong to.
   * Only artisyn logs are linked through `log_repositories`, and a session has at most one
   * (logs is unique on session_id + log_type). With it gone the session belongs to no
   * repository, so its claude / claude-otel logs, stats and sub-agent sessions go too —
   * they would otherwise stay behind as unreachable rows.
   */
  private async deleteLogsAndSessionFamilies(
    tx: DrizzleDb,
    logIdList: number[],
  ): Promise<void> {
    const logIds = [...new Set(logIdList)];
    if (logIds.length === 0) return;

    const logRows = await tx
      .select({ sessionId: logs.sessionId })
      .from(logs)
      .where(inArray(logs.id, logIds));
    const sessionIds = [
      ...new Set(
        logRows
          .map((r) => r.sessionId)
          .filter((id): id is number => id !== null),
      ),
    ];

    await tx.delete(logs).where(inArray(logs.id, logIds));
    this.partCache.removeLogFolders(logIds);

    if (sessionIds.length > 0) {
      // includeDeleted: a soft-deleted sub-agent of the family is hard-deleted too.
      const descendants = await getDescendantSessionIds(tx, sessionIds, {
        includeDeleted: true,
      });
      const familyIds = [
        ...new Set([...sessionIds, ...[...descendants.values()].flat()]),
      ];
      await this.sessionsService.hardDeleteSessionsInTx(tx, familyIds);
    }
  }
}
