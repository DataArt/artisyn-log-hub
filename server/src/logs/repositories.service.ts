import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { afterCommit } from '../database/ambient-transaction';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import type {
  RepoConfigJson,
  SessionAttributionAttributeDef,
} from '../database/schema/index';
import {
  logRepositories,
  logs,
  repoConfig,
  repositories,
  sessions,
  teams,
  teamMembers,
  teamRepositories,
  userFavoriteSessions,
  users,
} from '../database/schema/index';
import {
  CACHE_CREATION_THRESHOLD_MAX,
  CACHE_CREATION_THRESHOLD_MIN,
  DEFAULT_HIGH_CACHE_CREATION_THRESHOLD,
} from './cache-ratio.sql';
import {
  EMPTY_HOOK_EDIT_RECORDS,
  selectEditResultRecordsForSession,
  type HookEditRecordIndex,
} from './artisyn-extractor';
import {
  forgetOutdatedLastAnswer,
  refreshSessionSpan,
} from './session-span-writer';
import { LogBodyReader } from './body-blocks/log-body-reader';
import { loadArtisynRootsBySessionIds } from './change-surface/changed-paths.sql';
import { upsertSessionChangedPaths } from './change-surface/session-changed-paths-writer';
import { DEFAULT_FILE_CATEGORIES, type FileCategory } from './claude-extractor';
import { ExtractionThread } from './extraction/extraction-thread.service';
import {
  upsertSessionCauseStatsRow,
  type CauseStatsScope,
} from './session-cause-stats-writer';
import { replaceSessionFileStats } from './session-file-stats-writer';
import {
  FILTERED_LINK_CONDITION,
  loadFilteredLinkIds,
} from './session-rules/session-rules.sql';
import {
  getDescendantSessionIds,
  lockSessionTreeForIngest,
  topAncestorIdsSql,
} from './session-tree.sql';
import {
  teamSessionCondition,
  teamSessionFilterSql,
  teamSessionRulesCondition,
  UNFILTERED_ROWS,
  type TeamRowScope,
  teamMemberRepoRowsSelect,
} from './team-member-repos.sql';
import { enqueueOtelReclass } from './otel/otel-facts-writer';
import {
  replaceSessionCallTokens,
  replaceSessionRequestIds,
  upsertSessionStatsRow,
} from './session-stats-writer';
import { upsertSessionToolStatsRows } from './session-tool-stats-writer';
import { recomputeSessionCosts } from './session-cost/session-cost-writer';
import { upsertSessionHarnessUsageRows } from './session-harness-usage-writer';
import { rebuildNodeOkfAccess } from './okf/okf-access-writer';
import {
  decideTeamScope,
  type TeamAccessMode,
  type TeamScope,
} from './team-scope';
import {
  DEFAULT_TEAM_VIEW_CONFIG,
  deleteTeamRepoConfig,
  findPersonalRepoConfig,
  findTeamRepoConfig,
  readConfigThreshold,
  resolveUserTeamForUrl,
  upsertTeamRepoConfig,
} from './team-repo-config';
import { TranscriptExtraction } from './transcript-extraction';
import { markTreesStale } from './tool-monitoring/tool-usage-writer';

export interface RepoSettingsResponse {
  /**
   * The settings in force. In a team: the team's, else the defaults. For a user's own repository:
   * the user's, else those of the user's team with the lowest id that links it, else the defaults;
   * `sessionAttribution` always comes from that team.
   */
  effectiveConfig: RepoConfigJson;
  /** The settings stored for the team in `teamId`; null when it has none or there is no team. */
  teamConfig: RepoConfigJson | null;
  /** The user's own stored settings of this repository; null when there are none. */
  userConfig: RepoConfigJson | null;
  /**
   * The team the answer is about: the requested one, or for a user's own repository the user's team
   * with the lowest id that links it. Null when no team of the user links it.
   */
  teamId: number | null;
  /** Whether the user may change `teamConfig`, as the owner or a manager of the team. */
  canEditTeamConfig: boolean;
}

/**
 * Deep equality of two config rows ignoring their `okf` section: JSON values only, so object
 * key order does not matter. `null` (no row) equals only `null`.
 */
function sameConfigIgnoringOkf(
  a: RepoConfigJson | null,
  b: RepoConfigJson | null,
): boolean {
  if (a === null || b === null) return a === b;
  return jsonDeepEqual({ ...a, okf: undefined }, { ...b, okf: undefined });
}

/**
 * The `okf` section is no longer a setting: it is neither validated nor read, and a save never
 * changes it. Puts the stored row's `okf` into the incoming `config` (removes the key when the
 * stored row has none), so whatever a client sends there is ignored and the stored section
 * survives until the follow-up task drops it.
 */
function keepStoredOkf(
  config: RepoConfigJson,
  stored: RepoConfigJson | null,
): void {
  if (stored?.okf !== undefined) {
    config.okf = stored.okf;
  } else {
    delete config.okf;
  }
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => jsonDeepEqual(v, b[i]))
    );
  }
  if (!isJsonRecord(a) || !isJsonRecord(b)) return false;
  const aKeys = Object.keys(a).filter((k) => a[k] !== undefined);
  const bKeys = Object.keys(b).filter((k) => b[k] !== undefined);
  return (
    aKeys.length === bKeys.length &&
    aKeys.every((k) => jsonDeepEqual(a[k], b[k]))
  );
}

/** A session that can be exported. */
export interface ExportSessionRow {
  /** Id that Claude Code gave the session. */
  sessionId: string;
  /** Text of the first prompt. Sessions without one are left out, so it is never null here. */
  firstPrompt: string | null;
  /** When the session started, ISO 8601. */
  startTime: string;
  /**
   * Time of the last recorded activity, ISO 8601. If that is unknown: when the session was last
   * updated in Log Hub.
   */
  endTime: string;
  /** Id of the user who recorded the session. */
  userId: number;
  /** Email address of that user. */
  userEmail: string;
}

export type AuthUser = { id: number; role: 'admin' | 'user' };

/**
 * FR-6: the one answer for an unknown repository and for one the caller may not reach, so the
 * status and body never tell whether the row exists.
 */
export function repositoryNotFound(): NotFoundException {
  return new NotFoundException('Repository not found');
}

/** FR-6: the one answer for an unknown session and for one the caller may not see. */
export function sessionNotFound(): NotFoundException {
  return new NotFoundException('Session not found');
}

export type RepositoryRow = typeof repositories.$inferSelect;

/** Where an effective high-cache-creation threshold came from. */
export type CacheThresholdSource = 'user' | 'team' | 'default';

export interface EffectiveCacheThreshold {
  threshold: number;
  source: CacheThresholdSource;
}

// `sessionAttribution.attributes` validation caps,
// mirroring `fileCategories`' own validation block's shape.
const SESSION_ATTRIBUTION_KEY_REGEX = /^[a-z][a-z0-9_]{0,31}$/;
const SESSION_ATTRIBUTION_MAX_ATTRIBUTES = 12;
const SESSION_ATTRIBUTION_MAX_LABEL_LENGTH = 60;
const SESSION_ATTRIBUTION_MAX_PROMPT_LENGTH = 1000;
const SESSION_ATTRIBUTION_TYPES = [
  'string',
  'string[]',
  'boolean',
  'number',
] as const;

@Injectable()
export class RepositoriesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly bodyReader: LogBodyReader,
    private readonly extractionThread: ExtractionThread,
  ) {}

  /** Reads one stored log at a time and extracts from it in the extraction thread. */
  private extraction(): TranscriptExtraction {
    return new TranscriptExtraction(this.bodyReader, this.extractionThread);
  }

  /** True when `userId` is the owner of `teamId`. */
  async isTeamOwner(userId: number, teamId: number): Promise<boolean> {
    const [team] = await this.db
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.id, teamId), eq(teams.ownerId, userId)));
    return !!team;
  }

  /**
   * True when `userId` is the owner of `teamId` or a `manager` member of it — the team's
   * co-owners (2026-12-09). Every management / data check that used to be owner-only uses
   * this; `isTeamOwner()` stays only for owner-exclusive actions (transfer, delete).
   */
  async isTeamOwnerOrManager(teamId: number, userId: number): Promise<boolean> {
    const [row] = await this.db
      .select({ ownerId: teams.ownerId, isManager: teamMembers.isManager })
      .from(teams)
      .leftJoin(
        teamMembers,
        and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)),
      )
      .where(eq(teams.id, teamId));
    if (!row) return false;
    return row.ownerId === userId || row.isManager === true;
  }

  /**
   * Loads `repoId`, throwing if it doesn't exist or the caller has no access to it.
   * The rule is per route and ignores the caller's app role (the admin role grants
   * no data access). Without `teamId` (personal route), only the `repositories` row
   * owner passes — even when a team links the same repo URL. With `teamId` (team
   * route), the caller must be a member of that team, the team must link the row's
   * `repoUrl`, and the row must be owned by a **current** member of the team (FR-1): a
   * caller-chosen id of a non-member's row is never a handle into a team view.
   *
   * Every refusal answers the same 404 as an unknown id (FR-6), so the answer never tells
   * whether the row exists. What the team view then reads is the member-owned set of
   * {@link resolveRepoIds}, not this row.
   */
  async assertRepoAccess(
    user: AuthUser,
    repoId: number,
    teamId?: number,
  ): Promise<RepositoryRow> {
    const [repo] = await this.db
      .select()
      .from(repositories)
      .where(eq(repositories.id, repoId));

    if (!repo) {
      throw repositoryNotFound();
    }

    if (teamId === undefined) {
      if (repo.userId !== user.id) {
        throw repositoryNotFound();
      }
      return repo;
    }

    // One round trip: the caller is a member, the team links the URL, and the row's owner
    // is a current member.
    const result = await this.db.execute(sql`
      SELECT
        EXISTS (SELECT 1 FROM team_members
                 WHERE team_id = ${teamId} AND user_id = ${user.id}) AS caller_member,
        EXISTS (SELECT 1 FROM team_repositories
                 WHERE team_id = ${teamId} AND repo_url = ${repo.repoUrl}) AS linked,
        EXISTS (SELECT 1 FROM team_members
                 WHERE team_id = ${teamId} AND user_id = ${repo.userId}) AS owner_member
    `);
    const row = result.rows[0] as
      | { caller_member: boolean; linked: boolean; owner_member: boolean }
      | undefined;
    if (!row || !row.caller_member || !row.linked || !row.owner_member) {
      throw repositoryNotFound();
    }

    return repo;
  }

  /**
   * Like {@link assertRepoAccess}, but when `teamId` is provided the caller must be
   * that team's owner or a manager of it (the co-owners, 2026-12-09) — not merely a
   * member. Without `teamId` the caller must own the repo. Used by endpoints whose
   * requirements are stricter than plain team visibility (export/import); a manager
   * gets the owner's export set ({@link resolveExportVisibleUserIds}).
   */
  async assertRepoOwnerOrTeamOwner(
    user: AuthUser,
    repoId: number,
    teamId?: number,
  ): Promise<RepositoryRow> {
    const repo = await this.assertRepoAccess(user, repoId, teamId);

    if (
      teamId !== undefined &&
      !(await this.isTeamOwnerOrManager(teamId, user.id))
    ) {
      throw new ForbiddenException();
    }

    return repo;
  }

  /**
   * The `repositories.id` values a read of `repoUrl` covers. Without `teamId` (personal
   * view) that is just `[repoId]`, the caller's own row. With `teamId` it is the team's
   * member rows for the URL (`team-member-repos.sql.ts`): owned by current members. There
   * is no fallback to the caller-chosen `repoId` (FR-1): a URL no current member owns
   * resolves to `[]`, which every caller treats as "no data".
   */
  async resolveRepoIds(
    repoId: number,
    repoUrl: string,
    teamId?: number,
  ): Promise<number[]> {
    if (teamId === undefined) {
      return [repoId];
    }
    const result = await this.db.execute(sql`
      SELECT DISTINCT s.repo_id
        FROM (${teamMemberRepoRowsSelect(
          sql`tr.team_id = ${teamId} AND tr.repo_url = ${repoUrl}`,
        )}) s
       ORDER BY s.repo_id
    `);
    return (result.rows as { repo_id: number | string }[]).map((r) =>
      Number(r.repo_id),
    );
  }

  /**
   * Resolves the caller's personal repository row for `repoUrl`, creating it
   * if it doesn't already exist yet (same `onConflictDoNothing` + re-select
   * pattern `LogsService.importSession()`'s repo-link step already uses).
   * Backs the "bootstrap import" endpoints — importing a previously exported
   * zip with no existing target repoId, letting sessions land on an empty
   * server or under a brand-new personal repo named after the export's own
   * `meta.sourceRepoUrl`.
   */
  async resolveOrCreatePersonalRepo(
    userId: number,
    repoUrl: string,
  ): Promise<RepositoryRow> {
    return (await this.addPersonalRepo(userId, repoUrl)).repo;
  }

  /**
   * The user's repository row for a normalized URL, created when it is missing. An upload finds
   * the same row by user and URL.
   */
  async addPersonalRepo(
    userId: number,
    repoUrl: string,
  ): Promise<{ repo: RepositoryRow; created: boolean }> {
    const [inserted] = await this.db
      .insert(repositories)
      .values({ repoUrl, userId })
      .onConflictDoNothing({
        target: [repositories.userId, repositories.repoUrl],
      })
      .returning();
    if (inserted) return { repo: inserted, created: true };

    const [repo] = await this.db
      .select()
      .from(repositories)
      .where(
        and(eq(repositories.userId, userId), eq(repositories.repoUrl, repoUrl)),
      );

    if (!repo) {
      throw new Error(
        `Failed to resolve or create a repository for ${repoUrl}`,
      );
    }
    return { repo, created: false };
  }

  /**
   * The user's own repository row, or null; with `lock`, locked until the transaction ends. The
   * lock lets an upload link logs to the row meanwhile.
   */
  async findPersonalRepo(
    userId: number,
    repoId: number,
    options: { lock: boolean },
  ): Promise<RepositoryRow | null> {
    const query = this.db
      .select()
      .from(repositories)
      .where(and(eq(repositories.id, repoId), eq(repositories.userId, userId)));
    const [repo] = await (options.lock ? query.for('no key update') : query);
    return repo ?? null;
  }

  /** The user's own repository rows in ascending id order, for the M2M API only. */
  async listPersonalRepos(
    userId: number,
    options: { afterId?: number; limit: number },
  ): Promise<{ id: number; repoUrl: string }[]> {
    const { afterId, limit } = options;
    return this.db
      .select({ id: repositories.id, repoUrl: repositories.repoUrl })
      .from(repositories)
      .where(
        and(
          eq(repositories.userId, userId),
          afterId === undefined ? undefined : gt(repositories.id, afterId),
        ),
      )
      .orderBy(asc(repositories.id))
      .limit(limit);
  }

  /**
   * Resolves what `user` may see inside `teamId` — the single entry point every
   * team-scoped read path uses instead of the old `allow_member_session_visibility`
   * boolean.
   *
   * `restricted` teams (the default) resolve by role:
   *
   * | caller                    | `visibility`        | `analyticsAllowed` |
   * |---------------------------|---------------------|--------------------|
   * | team owner                | `team-with-prompts` | `true`             |
   * | `adlc trainer` + `manager`| `team-with-prompts` | `true`             |
   * | `adlc trainer` only       | `team-with-prompts` | `false`            |
   * | `manager` only            | `team-with-prompts` | `true`             |
   * | plain member / non-member | `own-only`          | `false`            |
   *
   * The other two cases are flat:
   *
   * | case                                | `visibility`        | `visibleUserIds` | `analyticsAllowed` |
   * |-------------------------------------|---------------------|------------------|--------------------|
   * | `teamId === undefined` (personal)   | `own-only`          | `[user.id]`      | `true`             |
   * | mode `transparent`, any caller      | `team-with-prompts` | `null`           | `true`             |
   *
   * A `null` `visibleUserIds` means "emit no user predicate at all", preserving the
   * exact SQL a `transparent` team produced before access modes existed.
   *
   * The app-level `admin` is deliberately **not** special-cased here: the admin role
   * grants no data access anywhere, so an admin is scoped by their team role like
   * any other member.
   */
  async resolveTeamScope(
    user: AuthUser,
    teamId: number | undefined,
  ): Promise<TeamScope> {
    // Personal (non-team) view: the caller only ever sees their own rows, and no
    // analytics gate applies. `accessMode` is reported as `restricted` because no team
    // contract is in force — nothing may read it as "this team is transparent".
    if (teamId === undefined) {
      return {
        accessMode: 'restricted',
        visibility: 'own-only',
        visibleUserIds: [user.id],
        filteredLinkIds: [],
        analyticsAllowed: true,
        isTeamOwner: false,
        isManager: false,
        isAdlcTrainer: false,
        teamId: null,
      };
    }

    // One query: the team plus the caller's own membership row (absent for a
    // non-member reaching in).
    const [row] = await this.db
      .select({
        accessMode: teams.accessMode,
        ownerId: teams.ownerId,
        memberUserId: teamMembers.userId,
        isManager: teamMembers.isManager,
        isAdlcTrainer: teamMembers.isAdlcTrainer,
      })
      .from(teams)
      .leftJoin(
        teamMembers,
        and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, user.id)),
      )
      .where(eq(teams.id, teamId));
    const filteredLinkIds = await loadFilteredLinkIds(this.db, teamId);

    const facts = { team: row, filteredLinkIds, acknowledgedUserIds: [] };
    const scope = decideTeamScope(user, teamId, facts);
    // Only a team-wide `restricted` scope depends on who has acknowledged the disclosure.
    if (
      scope.accessMode !== 'restricted' ||
      scope.visibility !== 'team-with-prompts'
    ) {
      return scope;
    }
    return decideTeamScope(user, teamId, {
      ...facts,
      acknowledgedUserIds: await this.loadAcknowledgedUserIds(teamId),
    });
  }

  /**
   * {@link resolveTeamScope} for several teams in one query, whatever their number. Every asked
   * team has an entry; one without a row gets the restrictive default. A single team stays on
   * `resolveTeamScope`, which is faster for one.
   */
  async resolveTeamScopes(
    user: AuthUser,
    teamIds: readonly number[],
  ): Promise<Map<number, TeamScope>> {
    if (teamIds.length === 0) return new Map();
    const result = await this.db.execute<{
      id: number;
      access_mode: TeamAccessMode;
      owner_id: number;
      member_user_id: number | null;
      is_manager: boolean | null;
      is_adlc_trainer: boolean | null;
      acknowledged: number[];
      filtered_link_ids: number[];
    }>(sql`
      SELECT t.id, t.access_mode, t.owner_id,
             me.user_id AS member_user_id, me.is_manager, me.is_adlc_trainer,
             COALESCE((
               SELECT array_agg(tm.user_id) FROM team_members tm
                WHERE tm.team_id = t.id AND tm.disclosure_acknowledged_at IS NOT NULL
             ), '{}'::int[]) AS acknowledged,
             COALESCE((
               SELECT array_agg(tr.id ORDER BY tr.id) FROM team_repositories tr
                WHERE tr.team_id = t.id AND ${FILTERED_LINK_CONDITION}
             ), '{}'::int[]) AS filtered_link_ids
        FROM teams t
        LEFT JOIN team_members me ON me.team_id = t.id AND me.user_id = ${user.id}
       WHERE t.id = ANY(${`{${teamIds.join(',')}}`}::int[])
    `);
    const rows = new Map(result.rows.map((row) => [row.id, row]));
    return new Map(
      teamIds.map((teamId) => {
        const row = rows.get(teamId);
        const scope = decideTeamScope(user, teamId, {
          team: row && {
            accessMode: row.access_mode,
            ownerId: row.owner_id,
            memberUserId: row.member_user_id,
            isManager: row.is_manager,
            isAdlcTrainer: row.is_adlc_trainer,
          },
          acknowledgedUserIds: row?.acknowledged ?? [],
          filteredLinkIds: row?.filtered_link_ids ?? [],
        });
        return [teamId, scope];
      }),
    );
  }

  /** The members of `teamId` who have acknowledged the disclosure. */
  private async loadAcknowledgedUserIds(teamId: number): Promise<number[]> {
    const rows = await this.db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, teamId),
          isNotNull(teamMembers.disclosureAcknowledgedAt),
        ),
      );
    return rows.map((r) => r.userId);
  }

  /**
   * The `logs.user_id` values the two **owner-only export surfaces** may read for
   * `teamId` — `GET :repoId/sessions/export-scope` and the ZIP `POST :repoId/export`.
   *
   * Those two routes deliberately bypass the per-caller visibility
   * narrowing (they are `assertRepoOwnerOrTeamOwner`/team-owner gated and keep returning
   * prompts in full), but the disclosure-acknowledgement gate still reaches them — a member who
   * has not acknowledged the disclosure is invisible to the team owner everywhere,
   * exports included. Unlike {@link resolveTeamScope} this is caller-independent: the
   * route's own gate already restricts the caller to the team owner.
   *
   * Returns `null` for a `transparent` team — "emit no user predicate at all", the exact
   * SQL those queries ran before access modes existed.
   */
  async resolveExportVisibleUserIds(teamId: number): Promise<number[] | null> {
    const [team] = await this.db
      .select({ accessMode: teams.accessMode, ownerId: teams.ownerId })
      .from(teams)
      .where(eq(teams.id, teamId));

    if (team === undefined || team.accessMode === 'transparent') {
      return null;
    }

    const rows = await this.db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, teamId),
          isNotNull(teamMembers.disclosureAcknowledgedAt),
        ),
      );

    // The team owner is always in scope for their own export, acknowledged or not —
    // the owner row is stamped at creation, so this only matters for a team whose
    // owner row predates the feature and was never backfilled.
    return [...new Set([team.ownerId, ...rows.map((r) => r.userId)])];
  }

  /**
   * The row filter of the two export surfaces: {@link resolveExportVisibleUserIds} plus the
   * session rules of the team's links. No predicate at all in the personal view.
   */
  async resolveExportScope(teamId: number | undefined): Promise<TeamRowScope> {
    if (teamId === undefined) return UNFILTERED_ROWS;
    return {
      visibleUserIds: await this.resolveExportVisibleUserIds(teamId),
      filteredLinkIds: await loadFilteredLinkIds(this.db, teamId),
    };
  }

  /**
   * Guards a single-session route: throws `ForbiddenException` unless the caller may
   * read the session whose `sessions.id` is `sessionRowId`.
   *
   * List and aggregate routes row-filter instead — "you see only your own sessions" is
   * a filtered list, not a denied one — but a request that names one session by id has
   * no filtered form, so it must 403.
   *
   * Consulting `visibleUserIds` rather than only `visibility === 'own-only'` is what
   * stops a team owner or an `adlc trainer` reading a session belonging to a member who
   * has not acknowledged the disclosure yet. A `null` `visibleUserIds`
   * (a `transparent` team) skips the owner check entirely, preserving today's behaviour.
   *
   * The session rules of the team's link come first, so a hidden session answers 404 to its own
   * owner too. `repoIds` are the repository rows of the route's view: only their link decides.
   */
  async assertSessionVisible(
    user: AuthUser,
    scope: TeamScope,
    sessionRowId: number,
    repoIds: number[],
  ): Promise<void> {
    // FR-1/FR-2: in a team view the session tree's root must be linked to a current member's
    // repository row of the team — whatever the access mode (a transparent team included).
    if (
      scope.teamId !== null &&
      !(await this.isSessionSharedInTeam(scope, sessionRowId, repoIds))
    ) {
      throw sessionNotFound();
    }

    if (scope.visibleUserIds === null) {
      return;
    }

    // The log type is deliberately NOT pinned to `artisyn`: a `claude-subagent` session
    // has no artisyn log of its own, and the change-surface routes must still answer for
    // one when it is opened directly (`ChangeSurfaceService.resolveSessionRowId` makes
    // the same allowance). Every log of a session carries the uploading user, so the
    // artisyn-first ordering only makes the pick deterministic.
    const [ownerRow] = await this.db
      .select({ userId: logs.userId })
      .from(logs)
      .where(eq(logs.sessionId, sessionRowId))
      .orderBy(sql`CASE WHEN ${logs.logType} = 'artisyn' THEN 0 ELSE 1 END`)
      .limit(1);

    const ownerId = ownerRow?.userId;
    if (ownerId === user.id) {
      return;
    }

    // FR-6: "not yours" answers like "no such session".
    if (ownerId === undefined || !scope.visibleUserIds.includes(ownerId)) {
      throw sessionNotFound();
    }
  }

  /**
   * True when the tree of `sessionRowId` is in `scope.teamId`'s view: its top ancestor's
   * `artisyn` log is linked to one of the team's member repository rows (FR-1/FR-2) whose
   * link's session rules do not hide it. When the root is linked to one of `repoIds` (the view's
   * repository), only that link counts: another link of the team may still allow the session, but
   * not in this view.
   */
  async isSessionSharedInTeam(
    scope: TeamScope,
    sessionRowId: number,
    repoIds: number[],
  ): Promise<boolean> {
    if (scope.teamId === null) return false;
    const rules = teamSessionRulesCondition(scope, {
      rootId: sql`t.top_id`,
      repoId: sql`lr.repo_id`,
    });
    const result = await this.db.execute<{
      in_view: boolean;
      visible: boolean;
    }>(sql`
      WITH RECURSIVE ${topAncestorIdsSql(sql`${`{${sessionRowId}}`}::bigint[]`)}
      SELECT DISTINCT
             lr.repo_id = ANY(${`{${repoIds.join(',')}}`}::int[]) AS in_view,
             ${rules ?? sql`TRUE`} AS visible
        FROM top_ancestors t
        JOIN logs l ON l.session_id = t.top_id AND l.log_type = 'artisyn'
        JOIN log_repositories lr ON lr.log_id = l.id
        JOIN (${teamMemberRepoRowsSelect(sql`tr.team_id = ${scope.teamId}`)}) s
          ON s.repo_id = lr.repo_id
    `);
    const inView = result.rows.filter((row) => row.in_view);
    return (inView.length > 0 ? inView : result.rows).some(
      (row) => row.visible,
    );
  }

  /**
   * The shared `WHERE` fragments every session-list route builds on, plus the caller's
   * resolved {@link TeamScope} so the route's projection can mask prompts without
   * resolving the scope a second time.
   *
   * `ownerCondition` is the team access-mode row filter: `logs.user_id IN
   * (visibleUserIds)` in a `restricted` team — which is `[user.id]` for a plain member,
   * and the acknowledged members for an owner/manager/trainer — and nothing at all in a
   * `transparent` team, preserving the exact SQL that ran before access modes existed. It also
   * leaves out the sessions hidden by the session rules of the team's link.
   * It stays gated on `teamId !== undefined`: the personal route is owner-only
   * (`assertRepoAccess` admits only the `repositories` row owner, whatever their app
   * role), so that gate is the whole personal-view rule and no extra row filter applies.
   */
  async buildSessionListConditions(
    user: AuthUser,
    repoId: number,
    teamId: number | undefined,
    branchParam: string | undefined,
  ) {
    const repo = await this.assertRepoAccess(user, repoId, teamId);
    const scope = await this.resolveTeamScope(user, teamId);
    const repoIds = await this.resolveRepoIds(repoId, repo.repoUrl, teamId);
    const repoCondition =
      repoIds.length === 1
        ? eq(repositories.id, repoIds[0])
        : inArray(repositories.id, repoIds);

    const branchCondition =
      branchParam === undefined
        ? undefined
        : branchParam === ''
          ? or(isNull(logs.gitBranch), eq(logs.gitBranch, ''))
          : eq(logs.gitBranch, branchParam);

    const ownerCondition =
      teamId !== undefined
        ? teamSessionCondition(scope, {
            logsAlias: 'logs',
            rootId: sql`${logs.sessionId}`,
            repoId: sql`${logRepositories.repoId}`,
          })
        : undefined;

    // Callers that also need to resolve attribute
    // definitions (`attr=` filtering, orphan stripping) need the repo's `repoUrl` for
    // `SessionAttributionService.resolveDefinitions()` — returned alongside the
    // existing conditions rather than forcing a second `assertRepoAccess()` call.
    return {
      repoCondition,
      branchCondition,
      ownerCondition,
      repoUrl: repo.repoUrl,
      scope,
    };
  }

  /**
   * The settings tab payload, resolved per the team-vs-personal rules:
   *
   * - `teamId` given (team view): the team is exactly `teamId`; `effectiveConfig` is that
   *   team's config, else the default — the caller's personal config is ignored.
   * - no `teamId` (personal view): the team is the lowest-id team of the caller linking the
   *   URL; `effectiveConfig` falls back personal → that team → default.
   *
   * `userConfig` is always the caller's own personal config for the URL (looked up by URL,
   * not by `repoId`, so a member opening a colleague's repository row sees their own), and
   * `teamConfig` the single config of the resolved team for the URL.
   *
   * `loadedRepo` is the row the access check loaded; without it the row is loaded here.
   */
  async getRepoSettings(
    userId: number,
    repoId: number,
    teamId?: number,
    loadedRepo?: RepositoryRow,
  ): Promise<RepoSettingsResponse> {
    const { repoUrl } = loadedRepo ?? (await this.loadRepo(repoId));

    const resolvedTeamId =
      teamId ?? (await resolveUserTeamForUrl(this.db, userId, repoUrl));
    const canEditTeamConfig =
      resolvedTeamId !== null
        ? await this.isTeamOwnerOrManager(resolvedTeamId, userId)
        : false;

    const userConfig = await findPersonalRepoConfig(this.db, userId, repoUrl);
    const teamConfig =
      resolvedTeamId !== null
        ? ((await findTeamRepoConfig(this.db, resolvedTeamId, repoUrl))
            ?.config ?? null)
        : null;

    // The rule of `resolveEffectiveConfig()` over the configs loaded above.
    const effectiveConfig =
      (teamId === undefined ? userConfig : null) ??
      teamConfig ??
      DEFAULT_TEAM_VIEW_CONFIG;

    return {
      effectiveConfig: {
        ...effectiveConfig,
        // Team-only, the rule of `resolveTeamOnlyConfig()`: the team's block wins even when the
        // personal config is in force.
        sessionAttribution:
          teamConfig?.sessionAttribution ?? effectiveConfig.sessionAttribution,
      },
      teamConfig,
      userConfig,
      teamId: resolvedTeamId,
      canEditTeamConfig,
    };
  }

  private async loadRepo(repoId: number): Promise<RepositoryRow> {
    const [repo] = await this.db
      .select()
      .from(repositories)
      .where(eq(repositories.id, repoId));
    if (!repo) {
      throw repositoryNotFound();
    }
    return repo;
  }

  /**
   * The settings of a team's link, found by team and URL, without anyone's personal config: the
   * link may be configured before a `repositories` row for the URL exists.
   */
  async getTeamRepoSettings(
    teamId: number,
    repoUrl: string,
  ): Promise<RepoSettingsResponse> {
    const teamConfig =
      (await findTeamRepoConfig(this.db, teamId, repoUrl))?.config ?? null;
    return {
      effectiveConfig: teamConfig ?? DEFAULT_TEAM_VIEW_CONFIG,
      teamConfig,
      userConfig: null,
      teamId,
      canEditTeamConfig: true,
    };
  }

  /**
   * The config in force for `userId` on `repoUrl`.
   *
   * - Team view (`teamId` given): team `teamId`'s config → `DEFAULT_TEAM_VIEW_CONFIG`; the
   *   returned `teamId` is always `teamId`.
   * - Personal view: the caller's personal config → the config of their lowest-id team
   *   linking the URL → `DEFAULT_TEAM_VIEW_CONFIG`; the returned `teamId` is set only when the
   *   team config was used.
   */
  async resolveEffectiveConfig(
    userId: number,
    repoUrl: string,
    teamId?: number,
  ): Promise<{ config: RepoConfigJson; teamId: number | null }> {
    if (teamId !== undefined) {
      const team = await findTeamRepoConfig(this.db, teamId, repoUrl);
      return { config: team?.config ?? DEFAULT_TEAM_VIEW_CONFIG, teamId };
    }

    const personal = await findPersonalRepoConfig(this.db, userId, repoUrl);
    if (personal) {
      return { config: personal, teamId: null };
    }

    const fallbackTeamId = await resolveUserTeamForUrl(
      this.db,
      userId,
      repoUrl,
    );
    if (fallbackTeamId !== null) {
      const team = await findTeamRepoConfig(this.db, fallbackTeamId, repoUrl);
      if (team) {
        return { config: team.config, teamId: fallbackTeamId };
      }
    }

    return { config: DEFAULT_TEAM_VIEW_CONFIG, teamId: null };
  }

  /**
   * The team-only config resolution `sessionAttribution` needs. Unlike
   * {@link resolveEffectiveConfig}, this:
   *
   * - Skips the personal config entirely — `sessionAttribution` is a team-only field.
   * - Resolves the team even when it has no config yet (`teamId` given, else the caller's
   *   lowest-id team linking `repoUrl`), so the caller can tell "this repo belongs to no
   *   team" from "it belongs to a team that simply hasn't configured this yet" (the latter
   *   can still be configured by its team owner, the former cannot).
   * - Short-circuits to `{ config: null, teamId: null }` when no team is found.
   *
   * Returns the raw stored `sessionAttribution` block (or `null` if the team hasn't saved
   * one) plus the resolved `teamId`. Interpreting `config: null` is the caller's job
   * (`session-attribution.service.ts`'s `resolveDefinitions()`).
   */
  async resolveTeamOnlyConfig(
    userId: number,
    repoUrl: string,
    teamId?: number,
  ): Promise<{
    config: NonNullable<RepoConfigJson['sessionAttribution']> | null;
    teamId: number | null;
  }> {
    const resolvedTeamId =
      teamId ?? (await resolveUserTeamForUrl(this.db, userId, repoUrl));
    if (resolvedTeamId === null) {
      return { config: null, teamId: null };
    }

    const team = await findTeamRepoConfig(this.db, resolvedTeamId, repoUrl);
    return {
      config: team?.config.sessionAttribution ?? null,
      teamId: resolvedTeamId,
    };
  }

  /**
   * `previousConfig` — the config row this update is replacing, when known — is used only
   * for the `sessionAttribution.attributes[].key` immutable-type check:
   * a `key` that also existed in `previousConfig` must keep its declared `type`. It is
   * optional and defaults to skipping that one check (e.g. for a brand-new config row, or a
   * call site that does not yet track the previous value).
   */
  validateConfig(
    config: RepoConfigJson,
    previousConfig?: RepoConfigJson | null,
  ): void {
    const { fileCategories } = config;

    if (!Array.isArray(fileCategories)) {
      throw new BadRequestException('fileCategories must be an array');
    }

    if (fileCategories.length > 20) {
      throw new BadRequestException('Maximum 20 categories allowed');
    }

    const names = new Set<string>();
    for (const category of fileCategories) {
      if (!isJsonRecord(category)) {
        throw new BadRequestException('Each category must be an object');
      }
      const { name, patterns } = category;

      if (typeof name !== 'string' || name.trim() === '') {
        throw new BadRequestException(
          'Each category name must be a non-empty string',
        );
      }

      if (name.length > 64) {
        throw new BadRequestException(
          `Category name "${name}" exceeds 64 characters`,
        );
      }

      if (names.has(name)) {
        throw new BadRequestException(`Duplicate category name: "${name}"`);
      }
      names.add(name);

      if (!Array.isArray(patterns) || patterns.length === 0) {
        throw new BadRequestException(
          `Category "${name}" must have at least one pattern`,
        );
      }

      for (const p of patterns) {
        if (typeof p !== 'string' || p.trim() === '') {
          throw new BadRequestException(
            `Category "${name}" has an empty pattern`,
          );
        }

        try {
          new RegExp(p);
        } catch {
          throw new BadRequestException(
            `Category "${name}" has an invalid regexp pattern: ${p}`,
          );
        }
      }
    }

    // Optional; absent means DEFAULT_HIGH_CACHE_CREATION_THRESHOLD.
    const threshold = config.highCacheCreationThreshold;
    if (threshold !== undefined && threshold !== null) {
      if (typeof threshold !== 'number' || !Number.isInteger(threshold)) {
        throw new BadRequestException(
          'highCacheCreationThreshold must be an integer',
        );
      }

      if (
        threshold < CACHE_CREATION_THRESHOLD_MIN ||
        threshold > CACHE_CREATION_THRESHOLD_MAX
      ) {
        throw new BadRequestException(
          `highCacheCreationThreshold must be between ${CACHE_CREATION_THRESHOLD_MIN} and ${CACHE_CREATION_THRESHOLD_MAX}`,
        );
      }
    }

    // Optional; absent means the feature is off (dual-scope) — no built-in default
    // `minSessionCostUsd` here (that lives in
    // turn-end-cost-advisor.service.ts's own gate resolution).
    if (config.turnEndCostAdvisor !== undefined) {
      if (!isJsonRecord(config.turnEndCostAdvisor)) {
        throw new BadRequestException('turnEndCostAdvisor must be an object');
      }
      const { enabled, minSessionCostUsd } = config.turnEndCostAdvisor;

      if (typeof enabled !== 'boolean') {
        throw new BadRequestException(
          'turnEndCostAdvisor.enabled must be a boolean',
        );
      }

      if (minSessionCostUsd !== undefined && minSessionCostUsd !== null) {
        if (
          typeof minSessionCostUsd !== 'number' ||
          !Number.isFinite(minSessionCostUsd) ||
          minSessionCostUsd <= 0
        ) {
          throw new BadRequestException(
            'turnEndCostAdvisor.minSessionCostUsd must be a positive number',
          );
        }
      }
    }

    // Optional; team-only scope, never present on a
    // user-scoped config row. Follows fileCategories' own validation shape exactly:
    // array, length cap, per-item required fields, name/key uniqueness.
    if (config.sessionAttribution !== undefined) {
      if (!isJsonRecord(config.sessionAttribution)) {
        throw new BadRequestException('sessionAttribution must be an object');
      }
      const { enabled, attributes } = config.sessionAttribution;

      if (typeof enabled !== 'boolean') {
        throw new BadRequestException(
          'sessionAttribution.enabled must be a boolean',
        );
      }

      if (!Array.isArray(attributes)) {
        throw new BadRequestException(
          'sessionAttribution.attributes must be an array',
        );
      }

      if (attributes.length > SESSION_ATTRIBUTION_MAX_ATTRIBUTES) {
        throw new BadRequestException(
          `Maximum ${SESSION_ATTRIBUTION_MAX_ATTRIBUTES} attributes allowed`,
        );
      }

      const previousAttributesByKey = new Map<
        string,
        SessionAttributionAttributeDef
      >(
        (previousConfig?.sessionAttribution?.attributes ?? []).map((a) => [
          a.key,
          a,
        ]),
      );

      const seenKeys = new Set<string>();
      for (const attribute of attributes) {
        if (!isJsonRecord(attribute)) {
          throw new BadRequestException('Each attribute must be an object');
        }
        const { key, label, type, prompt } = attribute;

        if (
          typeof key !== 'string' ||
          !SESSION_ATTRIBUTION_KEY_REGEX.test(key)
        ) {
          throw new BadRequestException(
            `Attribute key "${String(key)}" is invalid — must match ${SESSION_ATTRIBUTION_KEY_REGEX}`,
          );
        }

        const keyLower = key.toLowerCase();
        if (seenKeys.has(keyLower)) {
          throw new BadRequestException(`Duplicate attribute key: "${key}"`);
        }
        seenKeys.add(keyLower);

        if (typeof label !== 'string' || label.trim() === '') {
          throw new BadRequestException(
            `Attribute "${key}" must have a non-empty label`,
          );
        }

        if (label.length > SESSION_ATTRIBUTION_MAX_LABEL_LENGTH) {
          throw new BadRequestException(
            `Attribute "${key}" label exceeds ${SESSION_ATTRIBUTION_MAX_LABEL_LENGTH} characters`,
          );
        }

        if (!(SESSION_ATTRIBUTION_TYPES as readonly string[]).includes(type)) {
          throw new BadRequestException(
            `Attribute "${key}" has an invalid type: ${String(type)}`,
          );
        }

        if (typeof prompt !== 'string' || prompt.trim() === '') {
          throw new BadRequestException(
            `Attribute "${key}" must have a non-empty prompt`,
          );
        }

        if (prompt.length > SESSION_ATTRIBUTION_MAX_PROMPT_LENGTH) {
          throw new BadRequestException(
            `Attribute "${key}" prompt exceeds ${SESSION_ATTRIBUTION_MAX_PROMPT_LENGTH} characters`,
          );
        }

        // Immutable key: once a key has been saved with a given
        // type, that binding cannot change — even across a later remove/re-add of the
        // same key — because historical session_attribution.values are typed by it.
        const previous = previousAttributesByKey.get(key);
        if (previous && previous.type !== type) {
          throw new BadRequestException(
            `Attribute "${key}" type is immutable and cannot change from "${previous.type}" to "${type}"`,
          );
        }
      }
    }
  }

  /**
   * Resolves the high-cache-creation threshold in force for `userId` on `repoUrl`, and
   * where it came from. An absent (or malformed) value falls through to the next scope,
   * ending at {@link DEFAULT_HIGH_CACHE_CREATION_THRESHOLD}.
   *
   * - Team view (`teamId` given): team `teamId`'s config → default; the personal config is
   *   ignored.
   * - Personal view: personal config → the caller's lowest-id team linking the URL →
   *   default, matching `resolveEffectiveConfig`.
   */
  async getEffectiveCacheThreshold(
    userId: number,
    repoUrl: string,
    teamId?: number,
  ): Promise<EffectiveCacheThreshold> {
    if (teamId === undefined) {
      const personal = readConfigThreshold(
        await findPersonalRepoConfig(this.db, userId, repoUrl),
      );
      if (personal !== null) return { threshold: personal, source: 'user' };
    }

    const resolvedTeamId =
      teamId ?? (await resolveUserTeamForUrl(this.db, userId, repoUrl));
    if (resolvedTeamId !== null) {
      const team = readConfigThreshold(
        (await findTeamRepoConfig(this.db, resolvedTeamId, repoUrl))?.config,
      );
      if (team !== null) return { threshold: team, source: 'team' };
    }

    return {
      threshold: DEFAULT_HIGH_CACHE_CREATION_THRESHOLD,
      source: 'default',
    };
  }

  /**
   * Resolves which `session_cause_stats` rows a reader must read.
   *
   * Ingest and recompute write a team-scoped row set for every team linking the session's
   * URL (its config, else the default threshold) and a personal row set for the uploader
   * (personal threshold, else the default) — see `LogsService.resolveCauseStatsScopes`. So
   * team view always reads `{ teamId }` and personal view always reads `{ userId }`.
   */
  resolveCauseStatsScope(userId: number, teamId?: number): CauseStatsScope {
    return teamId !== undefined ? { teamId } : { userId };
  }

  /**
   * Saves (or, with `null`, deletes) the single team config of a (team, repoUrl) pair, then
   * recomputes that team's derived stats over every same-URL session.
   *
   * - `teamId` given: writes exactly that team's config; the caller must own or manage it and the team
   *   must link the repository's URL.
   * - no `teamId`: writes the config of the caller's lowest-id owned or managed team linking the URL.
   *
   * Anything else is 403 — admins get no write bypass.
   */
  async saveTeamConfig(
    userId: number,
    repoId: number,
    config: RepoConfigJson | null,
    teamId?: number,
    loadedRepo?: RepositoryRow,
  ): Promise<RepoSettingsResponse> {
    const repo = loadedRepo ?? (await this.loadRepo(repoId));

    let targetTeamId: number | null;
    if (teamId !== undefined) {
      const ownsLinkedTeam =
        (await this.isTeamOwnerOrManager(teamId, userId)) &&
        (await this.teamLinksUrl(teamId, repo.repoUrl));
      targetTeamId = ownsLinkedTeam ? teamId : null;
    } else {
      targetTeamId = await resolveUserTeamForUrl(
        this.db,
        userId,
        repo.repoUrl,
        { managerOrOwner: true },
      );
    }

    if (targetTeamId === null) {
      throw new ForbiddenException('Only the team owner can edit team config');
    }

    if (await this.storeTeamConfig(targetTeamId, repo.repoUrl, config)) {
      await afterCommit(() =>
        this.recomputeTeamScope(targetTeamId, repo.repoUrl),
      );
    }
    return this.getRepoSettings(userId, repoId, teamId, repo);
  }

  /**
   * Validates and stores (or, with `null`, deletes) the config of a team's link. Returns false, and
   * writes nothing, when the stored config is already equal. Access and, after a change, the
   * recompute of the team's derived stats are the caller's job.
   */
  async storeTeamConfig(
    teamId: number,
    repoUrl: string,
    config: RepoConfigJson | null,
  ): Promise<boolean> {
    // The stored `okf` section is kept as it is (`keepStoredOkf`), and the comparison ignores it,
    // so a body that differs only there changes nothing.
    const stored =
      (await findTeamRepoConfig(this.db, teamId, repoUrl))?.config ?? null;
    if (config !== null) {
      this.validateConfig(config);
      keepStoredOkf(config, stored);
    }
    if (sameConfigIgnoringOkf(stored, config)) return false;
    if (config === null) {
      await deleteTeamRepoConfig(this.db, teamId, repoUrl);
    } else {
      await upsertTeamRepoConfig(this.db, teamId, repoUrl, config);
    }
    return true;
  }

  /** True when team `teamId` links `repoUrl` in `team_repositories`. */
  private async teamLinksUrl(
    teamId: number,
    repoUrl: string,
  ): Promise<boolean> {
    const [link] = await this.db
      .select({ id: teamRepositories.id })
      .from(teamRepositories)
      .where(
        and(
          eq(teamRepositories.teamId, teamId),
          eq(teamRepositories.repoUrl, repoUrl),
        ),
      );
    return !!link;
  }

  async saveUserConfig(
    userId: number,
    repoId: number,
    config: RepoConfigJson | null,
    loadedRepo?: RepositoryRow,
  ): Promise<RepoSettingsResponse> {
    const repo = loadedRepo ?? (await this.loadRepo(repoId));

    await this.storeUserConfig(userId, repoId, config);
    return this.getRepoSettings(userId, repoId, undefined, repo);
  }

  /**
   * Validates and stores (or, with `null`, deletes) the user's personal config of their repository
   * row, then recomputes the user's derived stats. Returns false, and writes nothing, when the
   * stored config is already equal. Access is the caller's job.
   */
  async storeUserConfig(
    userId: number,
    repoId: number,
    config: RepoConfigJson | null,
  ): Promise<boolean> {
    // `okf` is treated as in `storeTeamConfig`.
    const [storedRow] = await this.db
      .select({ config: repoConfig.config })
      .from(repoConfig)
      .where(and(eq(repoConfig.repoId, repoId), eq(repoConfig.userId, userId)));
    const stored = storedRow?.config ?? null;
    if (config !== null) {
      this.validateConfig(config);
      keepStoredOkf(config, stored);
    }
    if (sameConfigIgnoringOkf(stored, config)) return false;

    if (config === null) {
      await this.db
        .delete(repoConfig)
        .where(
          and(eq(repoConfig.repoId, repoId), eq(repoConfig.userId, userId)),
        );
    } else {
      await this.db.execute(
        sql`INSERT INTO repo_config (repo_id, user_id, config, updated_at)
            VALUES (${repoId}, ${userId}, ${JSON.stringify(config)}::jsonb, now())
            ON CONFLICT (repo_id, user_id) WHERE user_id IS NOT NULL
            DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`,
      );
    }

    await afterCommit(() => this.recomputeForRepo(repoId, { userId }));
    return true;
  }

  /**
   * Recomputes one scope's derived stats (`session_file_stats` / `session_cause_stats`).
   * The team scope is URL-wide and delegates to {@link recomputeTeamScope}; the personal
   * scope rewrites the user's rows with their personal config, else the defaults.
   */
  async recomputeForRepo(
    repoId: number,
    scope: { teamId: number } | { userId: number },
  ): Promise<void> {
    const [repo] = await this.db
      .select({ repoUrl: repositories.repoUrl })
      .from(repositories)
      .where(eq(repositories.id, repoId));
    if (!repo) return;

    if ('teamId' in scope) {
      await this.recomputeTeamScope(scope.teamId, repo.repoUrl);
      return;
    }

    const userId = scope.userId;

    // Fetch config for this user+repo
    const [configRow] = await this.db
      .select({ config: repoConfig.config })
      .from(repoConfig)
      .where(and(eq(repoConfig.repoId, repoId), eq(repoConfig.userId, userId)));

    if (!configRow) {
      // Config was deleted — the user falls back to the default categories, which
      // is exactly what ingest writes for an uploader with no personal config. Rewrite
      // this user's file stats with the defaults instead of deleting them.
      await this.recomputeSessionFileStats(
        repo.repoUrl,
        DEFAULT_FILE_CATEGORIES,
        { userId },
      );
      // The cause decomposition is scoped the same way and is just as stale.
      await this.db.execute(
        sql`DELETE FROM session_cause_stats
            WHERE user_id = ${userId}
              AND session_id IN (
                SELECT DISTINCT s.id
                FROM sessions s
                INNER JOIN logs l ON l.session_id = s.id
                INNER JOIN log_repositories lr ON lr.log_id = l.id
                WHERE lr.repo_id = ${repoId}
              )`,
      );
      return;
    }

    const causeScope: CauseStatsScope = { userId };
    await this.recomputeSessionCauseStats(repoId, configRow.config, causeScope);
    await this.recomputeSessionFileStats(
      repo.repoUrl,
      configRow.config.fileCategories,
      causeScope,
    );
  }

  /**
   * Rewrites team `teamId`'s derived stats for `repoUrl`: cause stats and file stats of every
   * root session linked to any `repositories` row of the URL plus their descendants, using
   * the team's config, else `DEFAULT_TEAM_VIEW_CONFIG` and the default threshold. A URL with
   * no sessions (or no `repositories` row) is a no-op.
   */
  async recomputeTeamScope(teamId: number, repoUrl: string): Promise<void> {
    const config =
      (await findTeamRepoConfig(this.db, teamId, repoUrl))?.config ??
      DEFAULT_TEAM_VIEW_CONFIG;
    const scope: CauseStatsScope = { teamId };
    const tree = await this.gatherUrlSessionTree(repoUrl, scope);
    if (!tree) return;

    await this.recomputeSessionCauseStatsForSessions(
      tree.treeSessionIds,
      config,
      scope,
    );
    await this.writeFileStatsForTree(tree, config.fileCategories, scope);
  }

  /**
   * Lists sessions in scope for the "Session Statistics Export" feature.
   *
   * Callers reach this method only after the controller has already verified the
   * caller is the repo's owner (personal view) or the team owner (team
   * view) — see `getSessionsExportScope` in repositories.controller.ts. Given that,
   * this deliberately does NOT apply the per-caller visibility narrowing that
   * `getRepositorySessions`/`buildSessionListConditions` enforce for ordinary
   * team-member session listing: the privileged caller is meant to see every
   * member's sessions in the date range, not just their own.
   *
   * The session rules of the team's link apply as everywhere, and the one team-access-mode rule
   * that *does* reach here is the disclosure-acknowledgement
   * gate: in a `restricted` team a member who has not acknowledged
   * the disclosure is invisible to the team owner everywhere, exports included. See
   * {@link resolveExportVisibleUserIds}.
   */
  async getSessionsForExport(
    repoId: number,
    teamId: number | undefined,
    filters: { from: Date; to: Date; userId?: number },
    loadedRepo?: RepositoryRow,
  ): Promise<ExportSessionRow[]> {
    const repo = loadedRepo ?? (await this.loadRepo(repoId));

    // Resolve repo id(s): in team view, the team's rows for the URL owned by current
    // members — never a fallback to `repoId` (FR-1).
    const repoIds = await this.resolveRepoIds(repoId, repo.repoUrl, teamId);
    const repoCondition =
      repoIds.length === 1
        ? eq(logRepositories.repoId, repoIds[0])
        : inArray(logRepositories.repoId, repoIds);

    const userCondition =
      filters.userId !== undefined
        ? eq(logs.userId, filters.userId)
        : undefined;

    // Acknowledged members only, in a `restricted` team, and only sessions the team sees.
    const visibilityCondition = teamSessionCondition(
      await this.resolveExportScope(teamId),
      {
        logsAlias: 'logs',
        rootId: sql`${logs.sessionId}`,
        repoId: sql`${logRepositories.repoId}`,
      },
    );

    const rows = await this.db
      .selectDistinct({
        sessionId: sessions.sessionId,
        firstPrompt: logs.firstPrompt,
        startTime: logs.startTime,
        endTime: logs.endTime,
        updatedAt: logs.updatedAt,
        userId: logs.userId,
        userEmail: users.email,
        // Postgres requires every ORDER BY expression to appear in the select
        // list for SELECT DISTINCT — included here only to satisfy that and
        // stripped back out in the .map() below before returning to the caller.
        sortKey: sql<string>`COALESCE(${logs.endTime}, ${logs.updatedAt})`,
      })
      .from(sessions)
      .innerJoin(logs, eq(logs.sessionId, sessions.id))
      .innerJoin(logRepositories, eq(logRepositories.logId, logs.id))
      .innerJoin(users, eq(users.id, logs.userId))
      .where(
        and(
          repoCondition,
          eq(logs.logType, 'artisyn'),
          isNotNull(logs.firstPrompt),
          eq(sessions.deleted, false),
          exists(
            this.db
              .select({ id: logs.id })
              .from(logs)
              .where(
                and(
                  eq(logs.sessionId, sessions.id),
                  eq(logs.logType, 'claude'),
                ),
              ),
          ),
          gte(logs.startTime, filters.from),
          lte(logs.startTime, filters.to),
          userCondition,
          visibilityCondition,
        ),
      )
      .orderBy(desc(sql`COALESCE(${logs.endTime}, ${logs.updatedAt})`));

    return rows.map((r) => ({
      sessionId: r.sessionId,
      firstPrompt: r.firstPrompt,
      startTime: (r.startTime ?? r.updatedAt).toISOString(),
      endTime: (r.endTime ?? r.updatedAt).toISOString(),
      userId: r.userId,
      userEmail: r.userEmail,
    }));
  }

  /**
   * Recomputes `session_stats` for every session linked to `repoId`, regardless of
   * team/user scope — `session_stats` has no scoping column (one row per session), so
   * unlike `recomputeForRepo`/`recomputeSessionStats` (which are per team/user config,
   * for the scoped `session_file_stats` table) this is scope-independent.
   *
   * Callers reach this method only after the controller has already verified the
   * caller is the repo's owner (personal view) or the team owner (team
   * view) — see `recomputeAllSessions` in repositories.controller.ts.
   */
  async recomputeAllSessionStats(
    repoId: number,
  ): Promise<{ recomputed: number }> {
    // Mirrors the session-gathering query in `recomputeSessionStats` (linked via the
    // artisyn log's log_repositories row), but unscoped by team/user config.
    const linkedSessionIds = await this.db
      .selectDistinct({ sessionId: sessions.id })
      .from(sessions)
      .innerJoin(logs, eq(logs.sessionId, sessions.id))
      .innerJoin(logRepositories, eq(logRepositories.logId, logs.id))
      .where(eq(logRepositories.repoId, repoId));

    if (linkedSessionIds.length === 0) return { recomputed: 0 };

    const rootSessionIds = linkedSessionIds.map((r) => r.sessionId);

    // `log_repositories` only ever links the **artisyn** log, so a sub-agent session
    // has no repo row of its own — measured 0 repo links across all 603 workflow-agent
    // sessions. Gathering by repo link alone therefore skipped every descendant, which left
    // their strictly-per-node `session_stats` permanently stale after any extraction fix: this
    // endpoint reported "recomputed: 115" for a repo whose tree has 320 more nodes, and the
    // diff-counter fix could not be backfilled through it at all. Descendants are pulled
    // in via the canonical recursive helper so the recompute covers the same tree every read
    // path already rolls up.
    const descendantsByRoot = await getDescendantSessionIds(
      this.db,
      rootSessionIds,
    );
    const sessionIdValues = [
      ...new Set([
        ...rootSessionIds,
        ...[...descendantsByRoot.values()].flat(),
      ]),
    ];

    const extraction = this.extraction();

    // Backfill: the start and end times are computed at upload time, so a session stored
    // before a change of their rule still carries the old ones. Reprocess each linked
    // session's artisyn body here too, so this one endpoint corrects them alongside the
    // other recomputed stats, before the loop below prices the sessions by their start.
    //
    // Moved this block AHEAD of the per-node extraction below, because the same
    // bodies carry two more things the extraction now depends on: the repo roots (which
    // must be on the `logs` row before a changed path can be normalised against them) and
    // the hook-derived per-call records.
    //
    // Roots only: a descendant has no artisyn log by construction (that is exactly why
    // it has no repo link).
    const artisynLogs = await this.bodyReader.logsOf(this.db, rootSessionIds, [
      'artisyn',
    ]);

    const rootsByRootId = new Map<number, string[]>();
    const hookRecordsByRootId = new Map<number, HookEditRecordIndex>();

    for (const { logId, sessionRowId, sessionId } of artisynLogs) {
      // Under the tree lock, so that no upload lands between the read and the write.
      const { gitRoots, editRecords } = await this.db.transaction(
        async (tx) => {
          await lockSessionTreeForIngest(tx, sessionId, undefined);
          const values = await extraction.withLog(tx, [logId], (file) =>
            extraction.run('artisyn-recompute', file, null),
          );
          // A root is written only when this body carried it, so a body with no git object
          // cannot clear a root learned from an earlier upload of the same session.
          const { root, worktreeRoot } = values.gitRoots;
          if (root !== null || worktreeRoot !== null) {
            await tx
              .update(logs)
              .set({
                ...(root !== null ? { gitRepoRoot: root } : {}),
                ...(worktreeRoot !== null
                  ? { gitWorktreeRoot: worktreeRoot }
                  : {}),
              })
              .where(eq(logs.id, logId));
          }
          await forgetOutdatedLastAnswer(tx, sessionRowId);
          await refreshSessionSpan(
            tx,
            extraction,
            sessionRowId,
            values.timeSpan,
          );
          return values;
        },
      );

      rootsByRootId.set(
        sessionRowId,
        [gitRoots.root, gitRoots.worktreeRoot].filter(
          (root): root is string => root !== null,
        ),
      );
      hookRecordsByRootId.set(sessionRowId, editRecords);
    }

    // Every node of a tree resolves its roots and its hook records from the tree ROOT's
    // artisyn log — a sub-agent session has none of its own.
    const rootByNodeId = new Map<number, number>();
    for (const rootId of rootSessionIds) rootByNodeId.set(rootId, rootId);
    for (const [rootId, descendantIds] of descendantsByRoot) {
      for (const nodeId of descendantIds) rootByNodeId.set(nodeId, rootId);
    }

    // After the loop above: it has refreshed the root columns of `logs`.
    const okfRootsBySessionId = await loadArtisynRootsBySessionIds(
      this.db,
      sessionIdValues,
    );
    const transcripts = await extraction.transcriptsOf(
      this.db,
      sessionIdValues,
    );

    for (const node of transcripts) {
      const { sessionRowId, sessionId, isSubagentLog } = node;
      const rootId = rootByNodeId.get(sessionRowId);
      // Feeding the hook records back INTO extraction is what makes a
      // recompute reproduce the coverage instead of erasing it. A row merged into
      // `session_stats` after the fact would be wiped by this very loop.
      const hookEditRecords = selectEditResultRecordsForSession(
        (rootId === undefined ? undefined : hookRecordsByRootId.get(rootId)) ??
          EMPTY_HOOK_EDIT_RECORDS,
        sessionId,
        isSubagentLog,
      );
      await extraction.withTranscript(this.db, node.logIds, async (file) => {
        const stats = await extraction.run('claude-stats', file, {
          isSubagentLog,
          hookEditRecords,
        });
        // One transaction, so a reader never sees the session's request ids deleted but not
        // yet re-inserted.
        await this.db.transaction(async (tx) => {
          await upsertSessionStatsRow(tx, sessionRowId, stats);
          await replaceSessionRequestIds(
            tx,
            sessionRowId,
            stats.requestIds,
            stats.requestCalls,
          );
          await enqueueOtelReclass(tx, sessionRowId);
          await replaceSessionCallTokens(tx, sessionRowId, stats.callTokens);
          await recomputeSessionCosts(tx, [sessionRowId]);
        });
        // The changed paths and the `cs_*` counters are rebuilt on the same pass, so
        // this endpoint is also the change-surface backfill for every session that predates the feature.
        await upsertSessionChangedPaths(
          this.db,
          sessionRowId,
          stats.changedPaths,
          (rootId === undefined ? undefined : rootsByRootId.get(rootId)) ?? [],
        );
        // The backfill path must populate the new per-tool table too, otherwise
        // POST :repoId/recompute-all-sessions leaves tool analytics empty for old sessions.
        await upsertSessionToolStatsRows(
          this.db,
          sessionRowId,
          stats.toolStats,
        );
        // Same reasoning — without this, a pre-existing session's
        // `session_harness_usage` rows stay stuck on whatever counting logic wrote them at
        // upload time (e.g. the original self-report-based skill/rule counting), even after
        // the extraction logic is fixed, until its `claude` log happens to be re-uploaded.
        await upsertSessionHarnessUsageRows(
          this.db,
          sessionRowId,
          stats.harnessUsage,
        );
        // FR-5: the same endpoint backfills the OKF access rows (scope-independent, so once per
        // node here, not in the per-scope `writeFileStatsForTree`). Roots follow the one root
        // rule: the node's own artisyn roots, else its tree root's.
        await rebuildNodeOkfAccess(
          this.db,
          extraction,
          node,
          file,
          okfRootsBySessionId.get(sessionRowId) ??
            okfRootsBySessionId.get(rootId ?? sessionRowId) ??
            [],
        );
      });
    }

    // Tools/MCP tab (DD-7): the same endpoint re-extracts the tool usage of every gathered tree,
    // through the background drain (which picks the marked trees up on its next tick).
    await markTreesStale(this.db, sessionIdValues);

    return { recomputed: transcripts.length };
  }

  async setSessionFavorite(
    user: AuthUser,
    repo: RepositoryRow,
    sessionId: string,
    favorite: boolean,
    teamId?: number,
  ): Promise<{ isFavorite: boolean }> {
    const userId = user.id;
    const sessionRowId = await this.requireSessionInView(
      user,
      repo,
      sessionId,
      teamId,
    );

    if (favorite) {
      await this.db.execute(
        sql`INSERT INTO user_favorite_sessions (user_id, session_id)
            VALUES (${userId}, ${sessionRowId})
            ON CONFLICT DO NOTHING`,
      );
    } else {
      await this.db
        .delete(userFavoriteSessions)
        .where(
          and(
            eq(userFavoriteSessions.userId, userId),
            eq(userFavoriteSessions.sessionId, sessionRowId),
          ),
        );
    }

    return { isFavorite: favorite };
  }

  /**
   * The `sessions.id` of a session named by its public id. SEC-60: it must be one the view of
   * `repo` shows — its tree root linked to the view's repository rows and visible to the caller —
   * else the same 404 as an unknown id. The caller has checked the access to `repo`
   * ({@link assertRepoAccess}).
   */
  async requireSessionInView(
    user: AuthUser,
    repo: RepositoryRow,
    sessionId: string,
    teamId: number | undefined,
  ): Promise<number> {
    const [row] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.sessionId, sessionId))
      .limit(1);
    if (!row || !(await this.isSessionInView(user, repo, row.id, teamId))) {
      throw sessionNotFound();
    }
    return row.id;
  }

  /**
   * True when the tree of `sessionRowId` belongs to the view of `repo`: its top ancestor's
   * `artisyn` log is linked to one of the view's repository rows ({@link resolveRepoIds}) and,
   * in a team view, passes the caller's team row filter (access mode and session rules).
   */
  private async isSessionInView(
    user: AuthUser,
    repo: RepositoryRow,
    sessionRowId: number,
    teamId: number | undefined,
  ): Promise<boolean> {
    const repoIds = await this.resolveRepoIds(repo.id, repo.repoUrl, teamId);
    if (repoIds.length === 0) return false;
    const scope = await this.resolveTeamScope(user, teamId);
    const rowFilter =
      teamId === undefined
        ? sql``
        : teamSessionFilterSql(scope, {
            logsAlias: 'l',
            rootId: sql`t.top_id`,
            repoId: sql`lr.repo_id`,
          });
    const result = await this.db.execute(sql`
      WITH RECURSIVE ${topAncestorIdsSql(sql`${`{${sessionRowId}}`}::bigint[]`)}
      SELECT 1
        FROM top_ancestors t
        JOIN logs l ON l.session_id = t.top_id AND l.log_type = 'artisyn'
        JOIN log_repositories lr ON lr.log_id = l.id
       WHERE lr.repo_id = ANY(${`{${repoIds.join(',')}}`}::int[])
         ${rowFilter}
       LIMIT 1
    `);
    return result.rows.length > 0;
  }

  async getFavoriteSessionIds(
    userId: number,
    sessionIds: number[],
  ): Promise<Set<number>> {
    if (sessionIds.length === 0) {
      return new Set<number>();
    }

    const rows = await this.db
      .select({ sessionId: userFavoriteSessions.sessionId })
      .from(userFavoriteSessions)
      .where(
        and(
          eq(userFavoriteSessions.userId, userId),
          inArray(userFavoriteSessions.sessionId, sessionIds),
        ),
      );

    return new Set(rows.map((r) => r.sessionId));
  }

  /**
   * Re-derive the cache-creation cause decomposition for ONE personal scope over the
   * sessions linked to `repoId`. The threshold is a scoped config field, so a config save
   * that changes it must rewrite exactly this scope's rows and leave every other scope's
   * alone.
   */
  private async recomputeSessionCauseStats(
    repoId: number,
    config: RepoConfigJson,
    causeScope: CauseStatsScope,
  ): Promise<void> {
    // Repos are linked via artisyn logs (the artisyn log_id appears in log_repositories),
    // not via claude logs. So we first find sessions that have any log linked to the repo,
    // then fetch the claude logs for those sessions separately.
    const linkedSessionIds = await this.db
      .selectDistinct({ sessionId: sessions.id })
      .from(sessions)
      .innerJoin(logs, eq(logs.sessionId, sessions.id))
      .innerJoin(logRepositories, eq(logRepositories.logId, logs.id))
      .where(eq(logRepositories.repoId, repoId));

    await this.recomputeSessionCauseStatsForSessions(
      linkedSessionIds.map((r) => r.sessionId),
      config,
      causeScope,
    );
  }

  /** Rewrites `causeScope`'s `session_cause_stats` rows of `sessionIds`. */
  private async recomputeSessionCauseStatsForSessions(
    sessionIds: number[],
    config: RepoConfigJson,
    causeScope: CauseStatsScope,
  ): Promise<void> {
    if (sessionIds.length === 0) return;

    // Sub-agent transcripts are fetched too: `session_cause_stats` is written for them on
    // upload (`logs.service.ts` step 3c), so a recompute that skipped them would leave
    // their cause rows pinned to an old threshold.
    const threshold =
      readConfigThreshold(config) ?? DEFAULT_HIGH_CACHE_CREATION_THRESHOLD;

    const extraction = this.extraction();
    for (const node of await extraction.transcriptsOf(this.db, sessionIds)) {
      const [totals] = await extraction.withTranscript(
        this.db,
        node.logIds,
        (file) =>
          extraction.run('turn-causes', file, {
            isSubagentLog: node.isSubagentLog,
            causeThresholds: [threshold],
          }),
      );
      await upsertSessionCauseStatsRow(
        this.db,
        node.sessionRowId,
        causeScope,
        threshold,
        totals,
      );
    }
  }

  /**
   * The session trees of `repoUrl`: root sessions gathered by URL across owners (not by
   * `repo_id` — ingest matches configs by URL, so another owner's same-URL sessions carry
   * the same scopes' rows) plus their descendants (sub-agent sessions). `null` when the URL
   * has no linked session.
   *
   * A team scope gathers only rows owned by the team's current members (SEC-64): a team link
   * never makes a recompute walk a non-member's sessions.
   */
  private async gatherUrlSessionTree(
    repoUrl: string,
    scope?: CauseStatsScope,
  ): Promise<{
    treeSessionIds: number[];
    rootByNodeId: Map<number, number>;
  } | null> {
    const teamId = scope?.teamId;
    const memberCondition =
      teamId === undefined
        ? undefined
        : exists(
            this.db
              .select({ userId: teamMembers.userId })
              .from(teamMembers)
              .where(
                and(
                  eq(teamMembers.teamId, teamId),
                  eq(teamMembers.userId, repositories.userId),
                ),
              ),
          );
    const rootRows = await this.db
      .selectDistinct({ sessionId: logs.sessionId })
      .from(logs)
      .innerJoin(logRepositories, eq(logRepositories.logId, logs.id))
      .innerJoin(repositories, eq(repositories.id, logRepositories.repoId))
      .where(and(eq(repositories.repoUrl, repoUrl), memberCondition));

    if (rootRows.length === 0) return null;

    const rootSessionIds = rootRows.map((r) => r.sessionId);
    const descendantsByRoot = await getDescendantSessionIds(
      this.db,
      rootSessionIds,
    );

    const rootByNodeId = new Map<number, number>();
    for (const rootId of rootSessionIds) rootByNodeId.set(rootId, rootId);
    for (const [rootId, descendantIds] of descendantsByRoot) {
      for (const nodeId of descendantIds) rootByNodeId.set(nodeId, rootId);
    }
    return { treeSessionIds: [...rootByNodeId.keys()], rootByNodeId };
  }

  /**
   * Rewrites ONE scope's `session_file_stats` rows for every session tree that belongs to
   * `repoUrl` (see {@link gatherUrlSessionTree}).
   */
  private async recomputeSessionFileStats(
    repoUrl: string,
    categories: FileCategory[],
    scope: CauseStatsScope,
  ): Promise<void> {
    const tree = await this.gatherUrlSessionTree(repoUrl, scope);
    if (!tree) return;
    await this.writeFileStatsForTree(tree, categories, scope);
  }

  /**
   * Classifies both `claude` and `claude-subagent` transcripts of the tree — the same set
   * ingest writes. Each node classifies against its own artisyn roots, else its tree root's
   * (only a tree root ever carries an artisyn log). Only this one scope is touched, through
   * the single writer, so other scopes' rows (including another user's default-category
   * rows) survive.
   */
  private async writeFileStatsForTree(
    tree: { treeSessionIds: number[]; rootByNodeId: Map<number, number> },
    categories: FileCategory[],
    scope: CauseStatsScope,
  ): Promise<void> {
    const { treeSessionIds, rootByNodeId } = tree;
    const extraction = this.extraction();
    const transcripts = await extraction.transcriptsOf(this.db, treeSessionIds);
    if (transcripts.length === 0) return;

    const rootsBySessionId = await loadArtisynRootsBySessionIds(
      this.db,
      treeSessionIds,
    );

    for (const { sessionRowId, logIds } of transcripts) {
      const treeRootId = rootByNodeId.get(sessionRowId);
      const repoRoots =
        rootsBySessionId.get(sessionRowId) ??
        (treeRootId === undefined
          ? undefined
          : rootsBySessionId.get(treeRootId)) ??
        [];
      const [stats] = await extraction.withTranscript(this.db, logIds, (file) =>
        extraction.run('file-stats', file, {
          repoRoots,
          fileCategories: [categories],
        }),
      );
      await replaceSessionFileStats(this.db, sessionRowId, [{ scope, stats }]);
    }
  }
}
