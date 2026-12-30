import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  gt,
  isNull,
  min,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { ConfigService } from '@nestjs/config';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import * as schema from '../database/schema';
import type { RepoConfigJson } from '../database/schema';
import { isUniqueViolation } from '../database/unique-violation';
import { deleteTeamRepo } from '../logs/budgets/budgets-cleanup';
import { PLACEHOLDER_IMPORT_USER_PASSWORD_HASH } from '../logs/logs.service';
import {
  isRawLocalPath,
  toLocalRepoIdentity,
} from '../logs/local-repo-identity';
import { normalizeRepoUrl } from '../logs/repo-url-normalizer';
import {
  findPersonalRepoConfig,
  resolveUserTeamForUrl,
  seedTeamRepoConfig,
} from '../logs/team-repo-config';
import {
  isFiltered,
  TeamSessionRulesService,
  type SessionRules,
} from '../logs/session-rules/team-session-rules.service';
import { UsersService } from '../users/users.service';
import { SecretScanService } from '../secrets/secret-scan.service';
import { TeamRepoRecomputeService } from './team-repo-recompute.service';

const TEAM_CREATION_DEFAULT_CONFIG: RepoConfigJson = {
  fileCategories: [{ name: 'docs', patterns: ['\\.md$'] }],
};

const MAX_TEAM_NAME_ATTEMPTS = 20;

/** 400 of the owner leaving or removing their own membership row. */
const OWNER_CANNOT_LEAVE_MESSAGE =
  'Owner cannot leave the team. Transfer ownership first.';

/** FR-3: the 409 message for a URL no current member has uploaded data for. */
export const LINK_WITHOUT_MEMBER_DATA_MESSAGE =
  'Cannot link this URL: no current member of the team has uploaded sessions for it.';

export type TeamRow = typeof schema.teams.$inferSelect;
export type TeamLinkRow = typeof schema.teamRepositories.$inferSelect;
export type TeamAccessMode = TeamRow['accessMode'];

export interface TeamMemberFlags {
  canInvite?: boolean;
  isManager?: boolean;
  isAdlcTrainer?: boolean;
}

/** One page of a list in ascending id order: at most `limit` rows with an id above `afterId`. */
interface PageOptions {
  afterId?: number;
  limit: number;
}

/**
 * The background team-scope recompute queued when a repository is linked has not finished
 * (a `failed` row does not count: it is only retried once in a while).
 */
const RECOMPUTE_PENDING = sql<boolean>`EXISTS (
  SELECT 1 FROM team_repo_recompute_queue q
   WHERE q.team_repository_id = team_repositories.id
     AND q.status IN ('pending', 'processing'))`;

/** Of a repository linked while the list was being read. */
const NO_SESSION_RULES: SessionRules = {
  defaultPolicy: 'allow',
  rules: [],
  status: 'applied',
};

function teamNameTaken(cause: unknown): ConflictException {
  return new ConflictException('Team name already taken', {
    description: 'Conflict',
    cause,
  });
}

@Injectable()
export class TeamsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly usersService: UsersService,
    private readonly teamRepoRecompute: TeamRepoRecomputeService,
    private readonly configService: ConfigService,
    private readonly secretScan: SecretScanService,
    private readonly sessionRules: TeamSessionRulesService,
  ) {}

  /** Without `accessMode` the team is `restricted` (the column default). */
  async createTeam(ownerId: number, name: string, accessMode?: TeamAccessMode) {
    try {
      return await this.db.transaction(async (tx) => {
        const rows = await tx
          .insert(schema.teams)
          .values({ name, ownerId, accessMode })
          .returning();
        const team = rows[0];

        // The owner authors the team's access mode, so there is nothing to
        // disclose to them — stamped at creation so they never appear as
        // "awaiting disclosure" and their own sessions stay visible.
        await tx.insert(schema.teamMembers).values({
          teamId: team.id,
          userId: ownerId,
          canInvite: false,
          disclosureAcknowledgedAt: new Date(),
        });

        return team;
      });
    } catch (err: unknown) {
      if (isUniqueViolation(err)) throw teamNameTaken(err);
      throw err;
    }
  }

  /**
   * Any teams of the installation with their owner's email, for the M2M API only: there is no
   * membership check. `name` is an exact match.
   */
  async listAllTeams(
    options: PageOptions & { teamId?: number; name?: string },
  ) {
    const { teamId, name, afterId, limit } = options;
    return this.db
      .select({
        id: schema.teams.id,
        name: schema.teams.name,
        ownerId: schema.teams.ownerId,
        ownerEmail: schema.users.email,
        accessMode: schema.teams.accessMode,
        createdAt: schema.teams.createdAt,
      })
      .from(schema.teams)
      .innerJoin(schema.users, eq(schema.users.id, schema.teams.ownerId))
      .where(
        and(
          teamId === undefined ? undefined : eq(schema.teams.id, teamId),
          name === undefined ? undefined : eq(schema.teams.name, name),
          afterId === undefined ? undefined : gt(schema.teams.id, afterId),
        ),
      )
      .orderBy(asc(schema.teams.id))
      .limit(limit);
  }

  /**
   * Reads the team and locks its row until the surrounding transaction ends. Whoever adds a member
   * on the strength of the team's access mode takes this lock, and so does the switch to
   * `transparent`: a team must not become transparent while somebody joins it as a restricted one.
   */
  async lockTeam(teamId: number, db: DrizzleDb = this.db): Promise<TeamRow> {
    const [team] = await db
      .select()
      .from(schema.teams)
      .where(eq(schema.teams.id, teamId))
      .for('update');
    if (!team) throw new NotFoundException('Team not found');
    return team;
  }

  async hasMembersBesidesOwner(
    team: { id: number; ownerId: number },
    db: DrizzleDb = this.db,
  ): Promise<boolean> {
    const rows = await db
      .select({ value: count() })
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, team.id),
          ne(schema.teamMembers.userId, team.ownerId),
        ),
      );
    return (rows[0]?.value ?? 0) > 0;
  }

  /**
   * The caller's own teams only — for every app role (the admin role grants no
   * team visibility; admins see all teams only in the admin panel). `isMember` is
   * always `true` and kept in the response for older clients.
   */
  async listTeams(userId: number) {
    const rows = await this.db
      .selectDistinct({
        /** Id of the team, for `teamId` of the other routes. */
        id: schema.teams.id,
        /** Name of the team. No two teams have the same. */
        name: schema.teams.name,
        /** Id of the user who owns the team. */
        ownerId: schema.teams.ownerId,
        /** When the team was created, ISO 8601. */
        createdAt: schema.teams.createdAt,
        /**
         * What members see of each other: `transparent` (everybody sees all sessions) or
         * `restricted` (only the owner, the managers and the trainers see the sessions of others).
         */
        accessMode: schema.teams.accessMode,
        /**
         * Whether you have the manager role in the team. It does not tell who owns the team, see
         * `ownerId`.
         */
        myIsManager: schema.teamMembers.isManager,
        /** Whether you are a trainer of the team, who can read the sessions of its members. */
        myIsAdlcTrainer: schema.teamMembers.isAdlcTrainer,
      })
      .from(schema.teams)
      .innerJoin(
        schema.teamMembers,
        eq(schema.teamMembers.teamId, schema.teams.id),
      )
      .where(eq(schema.teamMembers.userId, userId));
    return rows.map((t) => ({
      ...t,
      /** Always true: only your own teams are listed. */
      isMember: true,
    }));
  }

  /**
   * `callerId` is optional so internal callers (which only need the team row)
   * can skip the extra membership lookup; route handlers always pass it so the
   * response carries the caller's own role flags (`myIsManager` /
   * `myIsAdlcTrainer`).
   */
  async getTeam(teamId: number, callerId?: number) {
    const rows = await this.db
      .select()
      .from(schema.teams)
      .where(eq(schema.teams.id, teamId));
    if (!rows[0]) throw new NotFoundException('Team not found');
    const team = rows[0];
    if (callerId === undefined) return team;

    const membership = await this.db
      .select({
        isManager: schema.teamMembers.isManager,
        isAdlcTrainer: schema.teamMembers.isAdlcTrainer,
      })
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, callerId),
        ),
      );

    return {
      ...team,
      /**
       * Whether you have the manager role in the team. It does not tell who owns the team, see
       * `ownerId`.
       */
      myIsManager: membership[0]?.isManager ?? false,
      /** Whether you are a trainer of the team, who can read the sessions of its members. */
      myIsAdlcTrainer: membership[0]?.isAdlcTrainer ?? false,
    };
  }

  async updateTeam(
    teamId: number,
    updates: { name?: string; accessMode?: 'transparent' | 'restricted' },
  ) {
    const set: {
      name?: string;
      accessMode?: 'transparent' | 'restricted';
    } = {};
    if (updates.name !== undefined) set.name = updates.name;
    if (updates.accessMode !== undefined) set.accessMode = updates.accessMode;
    if (Object.keys(set).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    try {
      return await this.db.transaction(async (tx) => {
        if (set.accessMode === 'transparent') {
          // Members joined under the restricted privacy promise, and that
          // promise cannot be revoked — so switching a team that already has
          // members besides the owner to 'transparent' is permanently locked.
          // The reverse direction (transparent -> restricted) only ever reduces
          // exposure and is never blocked.
          const team = await this.lockTeam(teamId, tx);
          if (await this.hasMembersBesidesOwner(team, tx)) {
            throw new ConflictException(
              'Cannot switch to transparent: the team has members besides the owner',
            );
          }
        }

        const rows = await tx
          .update(schema.teams)
          .set(set)
          .where(eq(schema.teams.id, teamId))
          .returning();
        if (!rows[0]) throw new NotFoundException('Team not found');
        return rows[0];
      });
    } catch (err: unknown) {
      if (isUniqueViolation(err)) throw teamNameTaken(err);
      throw err;
    }
  }

  async deleteTeam(teamId: number) {
    // Cancel pending invitations first (cascade handles members and repos)
    await this.db
      .update(schema.invitations)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(schema.invitations.teamId, teamId),
          eq(schema.invitations.status, 'pending'),
        ),
      );

    // Secret audit: the team's patterns stop applying (marked before the cascade removes them).
    await this.secretScan.invalidateTeam(teamId);

    // The team's links (and their team_repo_config rows) go by FK cascade.
    await this.db.delete(schema.teams).where(eq(schema.teams.id, teamId));
  }

  /**
   * True when `userId` is the owner of the team or a `manager` member of it — the team's
   * co-owners (2026-12-09). Takes the already loaded team row to spare a lookup.
   */
  private async isOwnerOrManager(
    team: { id: number; ownerId: number },
    userId: number,
  ): Promise<boolean> {
    if (team.ownerId === userId) return true;
    const [member] = await this.db
      .select({ isManager: schema.teamMembers.isManager })
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, team.id),
          eq(schema.teamMembers.userId, userId),
        ),
      );
    return member?.isManager === true;
  }

  /**
   * The owner-row protection of the member routes: only the owner may act on the owner's
   * own row (a manager gets 403), and the owner cannot remove themselves — that is
   * `leaveTeam`'s rule (400), ownership has to be transferred first.
   */
  private assertMayTouchMember(
    team: { ownerId: number },
    targetUserId: number,
    callerId: number,
    action: 'update' | 'remove',
  ): void {
    if (targetUserId !== team.ownerId) return;
    if (callerId !== team.ownerId) {
      throw new ForbiddenException('Only the team owner can change the owner');
    }
    if (action === 'remove') {
      throw new BadRequestException(OWNER_CANNOT_LEAVE_MESSAGE);
    }
  }

  /**
   * `caller` decides whether `disclosureAcknowledgedAt` is returned verbatim
   * or nulled out: only the team owner and the managers may see who has yet to
   * acknowledge the access-mode disclosure (the app admin role grants nothing here),
   * so a plain member cannot read another member's acknowledgement state. Omitting
   * `caller` takes the safe branch and nulls every timestamp.
   *
   * `loadedTeam` is the row the access guard loaded; without it the row is loaded here.
   */
  async getMembers(
    teamId: number,
    caller?: { id: number },
    loadedTeam?: TeamRow,
  ) {
    const rows = await this.db
      .select({
        /** Id of the member. */
        userId: schema.teamMembers.userId,
        /**
         * Whether the member may invite others. The owner and the managers may do so in any case.
         */
        canInvite: schema.teamMembers.canInvite,
        /** Whether the member is a manager, who runs the team together with the owner. */
        isManager: schema.teamMembers.isManager,
        /** Whether the member is a trainer, who can read the sessions of the members. */
        isAdlcTrainer: schema.teamMembers.isAdlcTrainer,
        disclosureAcknowledgedAt: schema.teamMembers.disclosureAcknowledgedAt,
        /** When the member joined the team, ISO 8601. */
        joinedAt: schema.teamMembers.joinedAt,
        /** Email address of the member. */
        email: schema.users.email,
      })
      .from(schema.teamMembers)
      .innerJoin(schema.users, eq(schema.teamMembers.userId, schema.users.id))
      .where(eq(schema.teamMembers.teamId, teamId));

    const team = loadedTeam ?? (await this.getTeam(teamId));

    const canSeeAcknowledgement =
      caller !== undefined &&
      (caller.id === team.ownerId ||
        rows.some((r) => r.userId === caller.id && r.isManager === true));

    return rows.map((r) => ({
      ...r,
      /**
       * When the member confirmed having read who can see their sessions, ISO 8601. Null when they
       * have not, and always null unless you are the owner or a manager.
       */
      disclosureAcknowledgedAt: canSeeAcknowledgement
        ? r.disclosureAcknowledgedAt
        : null,
      /** Whether the member owns the team. */
      isOwner: r.userId === team.ownerId,
    }));
  }

  /**
   * The team's members with every acknowledgement timestamp, for the M2M API only (compare
   * {@link getMembers}). The page runs over user ids. An unknown team has no members.
   */
  async listMembers(
    teamId: number,
    options: PageOptions & { userId?: number },
  ) {
    const { userId, afterId, limit } = options;
    const member = schema.teamMembers;
    return this.db
      .select({
        userId: member.userId,
        email: schema.users.email,
        isOwner: sql<boolean>`${member.userId} = ${schema.teams.ownerId}`,
        canInvite: member.canInvite,
        isManager: member.isManager,
        isAdlcTrainer: member.isAdlcTrainer,
        disclosureAcknowledgedAt: member.disclosureAcknowledgedAt,
        joinedAt: member.joinedAt,
      })
      .from(member)
      .innerJoin(schema.users, eq(schema.users.id, member.userId))
      .innerJoin(schema.teams, eq(schema.teams.id, member.teamId))
      .where(
        and(
          eq(member.teamId, teamId),
          userId === undefined ? undefined : eq(member.userId, userId),
          afterId === undefined ? undefined : gt(member.userId, afterId),
        ),
      )
      .orderBy(asc(member.userId))
      .limit(limit);
  }

  /**
   * Adds a member without an invitation. Call it in a transaction that holds {@link lockTeam}, and
   * pass `disclosureAcknowledged` only after checking that the person was shown the team's current
   * access mode. A pending invitation of this person is accepted with it: they could not accept it
   * any more. An existing membership is a unique violation.
   */
  async addMember(
    teamId: number,
    userId: number,
    flags: TeamMemberFlags,
    disclosureAcknowledged: boolean,
  ): Promise<void> {
    await this.db.insert(schema.teamMembers).values({
      teamId,
      userId,
      canInvite: flags.canInvite,
      isManager: flags.isManager,
      isAdlcTrainer: flags.isAdlcTrainer,
      disclosureAcknowledgedAt: disclosureAcknowledged ? new Date() : null,
    });
    await this.db
      .update(schema.invitations)
      .set({ status: 'accepted' })
      .where(
        and(
          eq(schema.invitations.teamId, teamId),
          eq(schema.invitations.inviteeId, userId),
          eq(schema.invitations.status, 'pending'),
        ),
      );
    await this.secretScan.invalidateTeamMember(teamId, userId);
  }

  /**
   * `callerId` is the owner or a manager (`TeamManagerGuard`). A manager may grant and revoke
   * `canInvite`, manager and trainer on any non-owner member, other managers included; only
   * the owner may change the owner's own row (403 otherwise).
   */
  async updateMember(
    teamId: number,
    targetUserId: number,
    updates: TeamMemberFlags,
    callerId: number,
  ) {
    const set: TeamMemberFlags = {};
    if (updates.canInvite !== undefined) set.canInvite = updates.canInvite;
    if (updates.isManager !== undefined) set.isManager = updates.isManager;
    if (updates.isAdlcTrainer !== undefined) {
      set.isAdlcTrainer = updates.isAdlcTrainer;
    }
    if (Object.keys(set).length === 0) {
      throw new BadRequestException('No fields to update');
    }

    const team = await this.getTeam(teamId);
    this.assertMayTouchMember(team, targetUserId, callerId, 'update');

    const rows = await this.db
      .update(schema.teamMembers)
      .set(set)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, targetUserId),
        ),
      )
      .returning();
    if (!rows[0]) throw new NotFoundException('Member not found');
    return rows[0];
  }

  /**
   * `callerId` is the owner or a manager (`TeamManagerGuard`). A manager may remove any
   * non-owner member, other managers included; the owner's row answers 403 to a manager and
   * 400 to the owner (the `leaveTeam` rule: transfer ownership first).
   */
  async removeMember(teamId: number, targetUserId: number, callerId: number) {
    const team = await this.getTeam(teamId);
    this.assertMayTouchMember(team, targetUserId, callerId, 'remove');

    // Cancel any pending invitations for this user in this team
    await this.db
      .update(schema.invitations)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(schema.invitations.teamId, teamId),
          eq(schema.invitations.inviteeId, targetUserId),
          eq(schema.invitations.status, 'pending'),
        ),
      );

    const rows = await this.db
      .delete(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, targetUserId),
        ),
      )
      .returning();
    if (!rows[0]) throw new NotFoundException('Member not found');
    await this.secretScan.invalidateTeamMember(teamId, targetUserId);
  }

  async leaveTeam(teamId: number, userId: number) {
    const team = await this.getTeam(teamId);
    if (team.ownerId === userId) {
      throw new BadRequestException(OWNER_CANNOT_LEAVE_MESSAGE);
    }

    const rows = await this.db
      .delete(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, userId),
        ),
      )
      .returning();
    // FR-6: a non-member gets the same answer as an unknown team.
    if (!rows[0]) throw new NotFoundException('Team not found');
    await this.secretScan.invalidateTeamMember(teamId, userId);
  }

  async transferOwnership(
    teamId: number,
    _currentOwnerId: number,
    newOwnerId: number,
  ) {
    // Verify new owner is a member
    const members = await this.db
      .select()
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, newOwnerId),
        ),
      );
    if (!members[0]) {
      throw new BadRequestException('New owner must be a current team member');
    }

    const rows = await this.db
      .update(schema.teams)
      .set({ ownerId: newOwnerId })
      .where(eq(schema.teams.id, teamId))
      .returning();
    return rows[0];
  }

  /**
   * The team's links. `sessionCount` counts the sessions of current members on the URL
   * (FR-1: a non-member's rows of the same URL never count).
   */
  async getTeamRepositories(teamId: number) {
    const links = await this.db
      .select({ id: schema.teamRepositories.id })
      .from(schema.teamRepositories)
      .where(eq(schema.teamRepositories.teamId, teamId));
    const rulesByLink = await this.sessionRules.readMany(
      links.map((link) => link.id),
    );
    const filteredIds = [...rulesByLink]
      .filter(([, rules]) => isFiltered(rules))
      .map(([linkId]) => linkId);
    const visibleCounts =
      await this.sessionRules.visibleSessionCounts(filteredIds);

    const rows = await this.db
      .select({
        /**
         * Id of the link between the team and the repository. It is not a repository id: use
         * `repositoryId` for `repoId` of the other routes.
         */
        id: schema.teamRepositories.id,
        /** Id of the team. */
        teamId: schema.teamRepositories.teamId,
        /** Git remote URL in a normalized form. */
        repoUrl: schema.teamRepositories.repoUrl,
        /** When the repository was added to the team, ISO 8601. */
        addedAt: schema.teamRepositories.addedAt,
        /**
         * Id for `repoId` of the other routes, together with this `teamId`. Null when no member has
         * recorded a session in the repository yet.
         */
        repositoryId: min(schema.repositories.id),
        sessionCount: countDistinct(schema.logRepositories.logId),
        /**
         * Whether Log Hub is still computing the statistics of the repository with the settings of
         * the team, after it was added. Until then some figures can be missing.
         */
        recomputePending: RECOMPUTE_PENDING,
      })
      .from(schema.teamRepositories)
      .leftJoin(
        schema.teamMembers,
        eq(schema.teamMembers.teamId, schema.teamRepositories.teamId),
      )
      .leftJoin(
        schema.repositories,
        and(
          eq(schema.repositories.repoUrl, schema.teamRepositories.repoUrl),
          eq(schema.repositories.userId, schema.teamMembers.userId),
        ),
      )
      .leftJoin(
        schema.logRepositories,
        eq(schema.logRepositories.repoId, schema.repositories.id),
      )
      .where(eq(schema.teamRepositories.teamId, teamId))
      .groupBy(
        schema.teamRepositories.id,
        schema.teamRepositories.teamId,
        schema.teamRepositories.repoUrl,
        schema.teamRepositories.addedAt,
      )
      .orderBy(asc(schema.teamRepositories.repoUrl));

    return rows.map((row) => ({
      ...row,
      /**
       * Number of sessions that the current members recorded in the repository, also those you
       * may not see and those without a prompt or a transcript, which the session list leaves
       * out. Sub-agents and the sessions that `sessionRules` hide from the team are not counted.
       */
      sessionCount: filteredIds.includes(row.id)
        ? (visibleCounts.get(row.id) ?? 0)
        : row.sessionCount,
      /** Which sessions of the repository the team sees: a policy and rules on session tags. */
      sessionRules: rulesByLink.get(row.id) ?? NO_SESSION_RULES,
    }));
  }

  /** 404 unless `linkId` is a repository link of the team. */
  async assertTeamLink(teamId: number, linkId: number): Promise<void> {
    const [link] = await this.listTeamLinks(teamId, { linkId, limit: 1 });
    if (!link) throw new NotFoundException('Repository not found');
  }

  /** The team's links without anything derived from session data. */
  async listTeamLinks(
    teamId: number,
    options: PageOptions & { linkId?: number },
  ) {
    const { linkId, afterId, limit } = options;
    const link = schema.teamRepositories;
    return this.db
      .select({
        id: link.id,
        teamId: link.teamId,
        repoUrl: link.repoUrl,
        addedAt: link.addedAt,
        recomputePending: RECOMPUTE_PENDING,
      })
      .from(link)
      .where(
        and(
          eq(link.teamId, teamId),
          linkId === undefined ? undefined : eq(link.id, linkId),
          afterId === undefined ? undefined : gt(link.id, afterId),
        ),
      )
      .orderBy(asc(link.id))
      .limit(limit);
  }

  /**
   * Canonical team repo URL for a user-supplied value. A raw local path (a repo without a git
   * remote) is scoped by the acting user's email first, so it matches the `repositories.repo_url`
   * identity ingest stores for that user.
   */
  private async toTeamRepoUrl(
    raw: string,
    actingUserId: number | undefined,
  ): Promise<string> {
    if (actingUserId !== undefined && isRawLocalPath(raw)) {
      const actingUser = await this.usersService.findById(actingUserId);
      if (actingUser) {
        return normalizeRepoUrl(toLocalRepoIdentity(actingUser.email, raw));
      }
    }
    return normalizeRepoUrl(raw);
  }

  async addTeamRepository(
    teamId: number,
    repoUrl: string,
    actingUserId?: number,
  ): Promise<TeamLinkRow | undefined> {
    const canonicalUrl = await this.toTeamRepoUrl(repoUrl, actingUserId);
    const { link } = await this.linkRepository(teamId, canonicalUrl, {
      requireMemberData: true,
    });
    return link;
  }

  /**
   * Links a normalized URL to a team, or returns the link that is already there (`created: false`).
   *
   * FR-3: a team member may link only a URL a current member has uploaded data for
   * (`requireMemberData`), so a team owner cannot pull a stranger's repository into their team by
   * typing its URL. The repository import, which has just created the importer's own row, and the
   * M2M API, which sets teams up before any upload, link without that check.
   */
  async linkRepository(
    teamId: number,
    repoUrl: string,
    options: { requireMemberData: boolean },
  ): Promise<{ link: TeamLinkRow | undefined; created: boolean }> {
    const findExisting = async (): Promise<TeamLinkRow | undefined> => {
      const existing = await this.db
        .select()
        .from(schema.teamRepositories)
        .where(
          and(
            eq(schema.teamRepositories.teamId, teamId),
            eq(schema.teamRepositories.repoUrl, repoUrl),
          ),
        );
      return existing[0];
    };

    // Already linked — return the existing row. Its config (or its deliberate absence
    // after a `null` save) is left alone: re-adding neither seeds nor recomputes.
    const alreadyLinked = await findExisting();
    if (alreadyLinked) return { link: alreadyLinked, created: false };

    if (
      options.requireMemberData &&
      !(await this.hasMemberData(teamId, repoUrl))
    ) {
      throw new ConflictException(LINK_WITHOUT_MEMBER_DATA_MESSAGE);
    }

    const rows = await this.db
      .insert(schema.teamRepositories)
      .values({ teamId, repoUrl })
      .onConflictDoNothing()
      .returning();

    if (!rows[0]) {
      // Linked concurrently between the check and the insert.
      return { link: await findExisting(), created: false };
    }

    const teamRepo = rows[0];

    // A new link gets the team's single config for the URL: the owner's personal config
    // when they have one, else the creation default — even when nobody has uploaded the URL
    // yet. The team's derived stats over every same-URL session are queued for the background
    // recompute (it reads every transcript of the URL — tens of seconds for a large repo);
    // the list reports `recomputePending` until it is done.
    const team = await this.getTeam(teamId);
    const initialConfig =
      (await findPersonalRepoConfig(this.db, team.ownerId, repoUrl)) ??
      TEAM_CREATION_DEFAULT_CONFIG;
    await seedTeamRepoConfig(this.db, teamRepo.id, initialConfig);
    await this.teamRepoRecompute.enqueue(teamRepo.id);
    await this.secretScan.invalidateTeamRepo(teamId, repoUrl);

    return { link: teamRepo, created: true };
  }

  /** FR-3: a current member of `teamId` owns a `repositories` row with this (normalized) URL. */
  private async hasMemberData(
    teamId: number,
    repoUrl: string,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: schema.repositories.id })
      .from(schema.repositories)
      .innerJoin(
        schema.teamMembers,
        and(
          eq(schema.teamMembers.userId, schema.repositories.userId),
          eq(schema.teamMembers.teamId, teamId),
        ),
      )
      .where(eq(schema.repositories.repoUrl, repoUrl))
      .limit(1);
    return rows.length > 0;
  }

  async resolveOrCreateImportTeam(
    ownerId: number,
    repoUrl: string,
  ): Promise<number> {
    repoUrl = await this.toTeamRepoUrl(repoUrl, ownerId);

    // A team the importer owns or co-manages (a manager's import lands in the team they
    // co-manage); a new import team otherwise, owned by the importer.
    const existingTeamId = await resolveUserTeamForUrl(
      this.db,
      ownerId,
      repoUrl,
      { managerOrOwner: true },
    );

    let teamId: number;
    if (existingTeamId !== null) {
      teamId = existingTeamId;
    } else {
      const baseName = `Imported: ${repoUrl}`;
      let attempt = 0;
      let team: typeof schema.teams.$inferSelect | undefined;

      while (true) {
        attempt++;
        const name = attempt === 1 ? baseName : `${baseName} (${attempt})`;
        try {
          team = await this.createTeam(ownerId, name);
          break;
        } catch (err: unknown) {
          if (
            err instanceof ConflictException &&
            attempt < MAX_TEAM_NAME_ATTEMPTS
          ) {
            continue;
          }
          throw err;
        }
      }

      // No visibility override here — an auto-created
      // import team takes the 'restricted' default like every other creation
      // path.
      teamId = team.id;
    }

    await this.linkRepository(teamId, repoUrl, { requireMemberData: false });
    return teamId;
  }

  async addMemberIfRealUser(teamId: number, userId: number): Promise<void> {
    const rows = await this.db
      .select({ passwordHash: schema.users.passwordHash })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    const passwordHash = rows[0]?.passwordHash;
    if (
      !passwordHash ||
      passwordHash === PLACEHOLDER_IMPORT_USER_PASSWORD_HASH
    ) {
      return;
    }

    // `disclosureAcknowledgedAt` is deliberately left unset. This path
    // (repository import) adds the member with no "Accept" step, so they have
    // never been shown the access-mode disclosure. Until they acknowledge it at
    // login their sessions stay invisible to the team owner and to trainers.
    // Do NOT stamp a timestamp here.
    const added = await this.db
      .insert(schema.teamMembers)
      .values({ teamId, userId, canInvite: false })
      .onConflictDoNothing()
      .returning({ userId: schema.teamMembers.userId });
    if (added.length > 0) {
      await this.secretScan.invalidateTeamMember(teamId, userId);
    }
  }

  /**
   * FR-4: removing a team's repository link unlinks only. It deletes the `team_repositories`
   * row — its `team_repo_config` row goes with it by FK cascade — and the team's own budgets of the URL (stored by URL with no FK, so through the
   * budgets cleanup, DD-13). No user's repositories, logs, sessions, tags, personal budgets or
   * part-cache folders are touched: purging data is the data owner's own repository delete or
   * the admin repo tools.
   */
  async unlinkTeamRepository(teamId: number, repoId: number): Promise<void> {
    const unlinkedUrl = await this.db.transaction(async (tx) => {
      const rows = await tx
        .delete(schema.teamRepositories)
        .where(
          and(
            eq(schema.teamRepositories.id, repoId),
            eq(schema.teamRepositories.teamId, teamId),
          ),
        )
        .returning();
      if (!rows[0]) throw new NotFoundException('Repository not found');
      await deleteTeamRepo(tx, teamId, rows[0].repoUrl);
      return rows[0].repoUrl;
    });
    await this.secretScan.invalidateTeamRepo(teamId, unlinkedUrl);
  }

  /**
   * `DELETE /teams/:teamId/repositories/:repoId`: kept for older clients, now the same unlink as
   * `…/:repoId/link` (FR-4). It used to purge every user's data of the URL.
   */
  async removeTeamRepository(teamId: number, repoId: number): Promise<void> {
    await this.unlinkTeamRepository(teamId, repoId);
  }

  async sendInvitation(
    teamId: number,
    inviterId: number,
    inviteeEmail: string,
    force = false,
  ) {
    // strict-managed: only admins create accounts, so an unknown email is
    // never auto-provisioned by a force-invite.
    if (this.configService.get<string>('AUTH_MODE') === 'strict-managed') {
      force = false;
    }
    const team = await this.getTeam(teamId);

    // Check invite permission — the team owner, a manager, or a member with
    // `canInvite` (the app admin role grants no override)
    if (team.ownerId !== inviterId) {
      const membership = await this.db
        .select()
        .from(schema.teamMembers)
        .where(
          and(
            eq(schema.teamMembers.teamId, teamId),
            eq(schema.teamMembers.userId, inviterId),
          ),
        );
      if (
        !membership[0] ||
        !(membership[0].canInvite || membership[0].isManager)
      ) {
        throw new ForbiddenException(
          'You do not have permission to invite members',
        );
      }
    }

    // Find invitee
    let invitee = await this.usersService.findByEmail(inviteeEmail);
    let autoProvisioned = false;
    if (!invitee) {
      if (!force) {
        throw new NotFoundException({
          error: 'user_not_registered',
          message: 'User not found',
        });
      }
      invitee =
        await this.usersService.findOrCreateAutoProvisioned(inviteeEmail);
      autoProvisioned = true;
    }

    // Check not already a member
    const existing = await this.db
      .select()
      .from(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, invitee.id),
        ),
      );
    if (existing[0]) throw new ConflictException('User is already a member');

    if (autoProvisioned) {
      const granted = await this.db.transaction(async (tx) => {
        // `disclosureAcknowledgedAt` is deliberately left unset. The
        // force-invite branch grants membership without an "Accept" step, so
        // the auto-provisioned user has never read the access-mode disclosure.
        // Until they acknowledge it at login their sessions stay invisible to
        // the team owner and to trainers. Do NOT stamp a timestamp here.
        await tx.insert(schema.teamMembers).values({
          teamId,
          userId: invitee.id,
          canInvite: false,
        });

        // Stays 'pending' (not 'accepted') even though membership is already
        // granted above: the inviter's Invitations tab should read the same
        // as any other not-yet-accepted invite until the invitee actually
        // logs in for the first time. UsersService.acceptGrantedInvitations()
        // flips it to 'accepted' at that point — see its docstring for why
        // that lives on UsersService rather than here.
        const rows = await tx
          .insert(schema.invitations)
          .values({
            teamId,
            inviterId,
            inviteeId: invitee.id,
            status: 'pending',
          })
          .returning();
        return rows[0];
      });
      await this.secretScan.invalidateTeamMember(teamId, invitee.id);
      return granted;
    }

    // Insert invitation (partial unique index handles duplicate pending)
    try {
      const rows = await this.db
        .insert(schema.invitations)
        .values({
          teamId,
          inviterId,
          inviteeId: invitee.id,
          status: 'pending',
        })
        .returning();
      return rows[0];
    } catch (err: unknown) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('Pending invitation already exists');
      }
      throw err;
    }
  }

  async cancelInvitation(teamId: number, invId: number, callerId: number) {
    const invitation = await this.db
      .select()
      .from(schema.invitations)
      .where(
        and(
          eq(schema.invitations.id, invId),
          eq(schema.invitations.teamId, teamId),
        ),
      );
    if (!invitation[0]) throw new NotFoundException('Invitation not found');

    const team = await this.getTeam(teamId);
    if (!(await this.isOwnerOrManager(team, callerId))) {
      throw new ForbiddenException(
        'Only the team owner or a manager can cancel invitations',
      );
    }

    const rows = await this.db
      .update(schema.invitations)
      .set({ status: 'cancelled' })
      .where(eq(schema.invitations.id, invId))
      .returning();
    return rows[0];
  }

  /**
   * Invitations the caller is involved in, in BOTH directions: ones addressed
   * to them (the notification bell) and ones they sent (a team's Invitations
   * tab). Callers that only want one direction must filter on
   * `inviteeId`/`inviterId` themselves — `teamName` is joined in so an incoming
   * invitation can be shown by name before the invitee is a member of that
   * team (they cannot read it from GET /api/v1/teams yet).
   *
   * `accessMode` and `hasTrainer` travel with the row so the invitee can be
   * shown the access-mode disclosure before they accept, without first being able to
   * read the team itself.
   */
  async listInvitations(userId: number) {
    return this.invitationsSelect().where(
      or(
        eq(schema.invitations.inviteeId, userId),
        eq(schema.invitations.inviterId, userId),
      ),
    );
  }

  /**
   * `GET /teams/:teamId/invitations`: the team's pending invitations, whoever sent them, for
   * the owner and the managers (`TeamManagerOrNotFoundGuard`). Same item shape as
   * {@link listInvitations}.
   */
  async listTeamInvitations(teamId: number) {
    return this.invitationsSelect()
      .where(
        and(
          eq(schema.invitations.teamId, teamId),
          eq(schema.invitations.status, 'pending'),
        ),
      )
      .orderBy(asc(schema.invitations.createdAt), asc(schema.invitations.id));
  }

  /** The invitation item select shared by the two invitation lists (no `where` yet). */
  private invitationsSelect() {
    const inviteeUsers = alias(schema.users, 'invitee');
    return this.db
      .select({
        /** Id of the invitation. */
        id: schema.invitations.id,
        /** Id of the team. */
        teamId: schema.invitations.teamId,
        /** Name of the team. */
        teamName: schema.teams.name,
        /**
         * What members see of each other: `transparent` (everybody sees all sessions) or
         * `restricted` (only the owner, the managers and the trainers see the sessions of others).
         */
        accessMode: schema.teams.accessMode,
        /** Whether the team has a trainer, who can read the sessions of its members. */
        hasTrainer: sql<boolean>`EXISTS (
          SELECT 1 FROM team_members tm
          WHERE tm.team_id = ${schema.invitations.teamId}
            AND tm.is_adlc_trainer
        )`,
        /** Id of the user who sent the invitation. */
        inviterId: schema.invitations.inviterId,
        /** Id of the invited user. */
        inviteeId: schema.invitations.inviteeId,
        /** Email address of the invited user. */
        inviteeEmail: inviteeUsers.email,
        /**
         * State of the invitation: `pending`, `accepted`, `declined` or `cancelled` (withdrawn, or
         * the team was deleted). Only a `pending` one can still be answered.
         */
        status: schema.invitations.status,
        /** When it was sent, ISO 8601. */
        createdAt: schema.invitations.createdAt,
      })
      .from(schema.invitations)
      .innerJoin(
        inviteeUsers,
        eq(inviteeUsers.id, schema.invitations.inviteeId),
      )
      .innerJoin(schema.teams, eq(schema.teams.id, schema.invitations.teamId))
      .$dynamic();
  }

  /**
   * `acknowledgedAccessMode` is the mode the invitee was actually shown in the
   * access-mode disclosure. It is required on `accept` and must still match the
   * team's live mode — otherwise a card rendered before an
   * owner flipped the mode would consent to the wrong contract.
   */
  async respondToInvitation(
    invId: number,
    inviteeId: number,
    action: 'accept' | 'decline',
    acknowledgedAccessMode?: 'transparent' | 'restricted',
  ) {
    const rows = await this.db
      .select()
      .from(schema.invitations)
      .where(eq(schema.invitations.id, invId));
    const invitation = rows[0];
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.inviteeId !== inviteeId) {
      throw new ForbiddenException('Not your invitation');
    }
    if (invitation.status !== 'pending') {
      throw new BadRequestException('Invitation is no longer pending');
    }

    if (action === 'accept') {
      if (acknowledgedAccessMode === undefined) {
        throw new BadRequestException(
          'acknowledgedAccessMode is required when accepting an invitation',
        );
      }

      const acknowledgedAt = new Date();
      await this.db.transaction(async (tx) => {
        const team = await this.lockTeam(invitation.teamId, tx);
        if (acknowledgedAccessMode !== team.accessMode) {
          throw new BadRequestException(
            "This team's access mode changed — reload the invitation and read the disclosure again",
          );
        }

        const accepted = await tx
          .update(schema.invitations)
          .set({ status: 'accepted' })
          .where(
            and(
              eq(schema.invitations.id, invId),
              eq(schema.invitations.status, 'pending'),
            ),
          )
          .returning({ id: schema.invitations.id });
        // Answered while this call waited for the team, e.g. by a direct M2M add.
        if (accepted.length === 0) {
          throw new BadRequestException('Invitation is no longer pending');
        }

        // Accepting the invitation IS the acknowledgement: the invitee has
        // just been shown the access-mode disclosure for exactly this mode, so they
        // never see the login-time gate for this team.
        await tx.insert(schema.teamMembers).values({
          teamId: invitation.teamId,
          userId: inviteeId,
          canInvite: false,
          disclosureAcknowledgedAt: acknowledgedAt,
        });
      });
      await this.secretScan.invalidateTeamMember(invitation.teamId, inviteeId);
    } else {
      await this.db
        .update(schema.invitations)
        .set({ status: 'declined' })
        .where(eq(schema.invitations.id, invId));
    }
  }

  /**
   * Teams the caller belongs to without ever having acknowledged the
   * access-mode disclosure. Populated by the two membership paths that
   * have no "Accept" step — the force-invite branch of `sendInvitation` and
   * `addMemberIfRealUser` — and drained by `acknowledgeDisclosure`. The client
   * shows one modal per returned row at login time.
   */
  async listPendingDisclosures(userId: number) {
    return this.db
      .select({
        /** Id of the team. */
        teamId: schema.teamMembers.teamId,
        /** Name of the team. */
        teamName: schema.teams.name,
        /**
         * What members see of each other: `transparent` (everybody sees all sessions) or
         * `restricted` (only the owner, the managers and the trainers see the sessions of others).
         */
        accessMode: schema.teams.accessMode,
        /** Whether the team has a trainer, who can read the sessions of its members. */
        hasTrainer: sql<boolean>`EXISTS (
          SELECT 1 FROM team_members tm
          WHERE tm.team_id = ${schema.teamMembers.teamId}
            AND tm.is_adlc_trainer
        )`,
      })
      .from(schema.teamMembers)
      .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
      .where(
        and(
          eq(schema.teamMembers.userId, userId),
          isNull(schema.teamMembers.disclosureAcknowledgedAt),
        ),
      )
      .orderBy(asc(schema.teamMembers.teamId));
  }

  /**
   * Stamps `disclosure_acknowledged_at` for the caller's own membership row.
   * `acknowledgedAccessMode` is checked against the team's live mode for the
   * same reason as on invitation accept: the modal the
   * member read must describe the contract they are consenting to.
   */
  async acknowledgeDisclosure(
    teamId: number,
    userId: number,
    acknowledgedAccessMode: 'transparent' | 'restricted',
  ) {
    const team = await this.getTeam(teamId);
    if (acknowledgedAccessMode !== team.accessMode) {
      throw new BadRequestException(
        "This team's access mode changed — reload and read the disclosure again",
      );
    }

    const rows = await this.db
      .update(schema.teamMembers)
      .set({ disclosureAcknowledgedAt: new Date() })
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.userId, userId),
        ),
      )
      .returning();
    // TeamAccessGuard already admits members only; a missing row means the
    // membership vanished between the guard and this update.
    if (!rows[0]) throw new NotFoundException('Member not found');

    return { acknowledged: true as const };
  }
}
