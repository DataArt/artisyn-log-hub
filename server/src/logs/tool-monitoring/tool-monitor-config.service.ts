import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  MAX_MONITORED_TOOLS,
  TOOL_DENYLIST,
  normalizeToolName,
  validateToolName,
} from '@loghub/tool-monitor';
import { compareVersions, parseVersion } from '../../common/semver';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import {
  repoToolMonitorConfig,
  repositories,
  teamMembers,
  teamRepoToolMonitorConfig,
  teamRepositories,
  teams,
  type ToolMonitorCapture,
  type ToolMonitorConfigJson,
  type ToolWrapStatusJson,
} from '../../database/schema/index';
import { normalizeRepoUrl } from '../repo-url-normalizer';
import {
  RepositoriesService,
  type AuthUser,
  type RepositoryRow,
} from '../repositories.service';
import type {
  ResolvedMonitoredTools,
  ToolMonitorConfigError,
  ToolMonitorConfigToolView,
  ToolMonitorConfigView,
  ToolMonitorHint,
  ToolMonitorLevel,
  ToolWrapStatusView,
} from './tool-monitoring.types';
import { POWERSHELL_WRAP_FIX_HOOK_VERSION } from './tool-usage.constants';

/** The config of a level that has never been saved. */
export const EMPTY_TOOL_MONITOR_CONFIG: ToolMonitorConfigJson = {
  paused: false,
  tools: [],
};

/** Names that can never be monitored. */
export const TOOL_MONITOR_DENYLIST = TOOL_DENYLIST.map((e) => e.name);

/** Whose tool list it is. A team's list belongs to its link, found by team and URL. */
export type ToolMonitorConfigOwner =
  | { level: 'personal'; userId: number; repoId: number; repoUrl: string }
  | { level: 'team'; teamId: number; repoUrl: string };

/** One level's own list, without anything the hook reported. */
export interface ToolMonitorLevelView {
  config: ToolMonitorConfigJson;
  /** Per tool of `config`, in its order: the levels the name is enabled at for the viewer. */
  levels: ToolMonitorLevel[][];
}

function configOwner(
  repo: RepositoryRow,
  teamId: number | undefined,
): ToolMonitorConfigOwner {
  const { repoUrl } = repo;
  return teamId === undefined
    ? { level: 'personal', userId: repo.userId, repoId: repo.id, repoUrl }
    : { level: 'team', teamId, repoUrl };
}

const CAPTURES: readonly ToolMonitorCapture[] = ['full', 'meta'];

function badRequest(field: string, code: string, message: string): never {
  const body: ToolMonitorConfigError = { message, field, code };
  throw new BadRequestException(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates a config PUT body (API changes): shape, at most `MAX_MONITORED_TOOLS` tools,
 * case-insensitive unique names and `validateToolName`. Throws a 400 with
 * `{ message, field, code }` on the first problem; returns a clean copy otherwise.
 */
export function parseToolMonitorConfigBody(
  body: unknown,
): ToolMonitorConfigJson {
  if (!isRecord(body)) {
    badRequest('body', 'invalid', 'Body must be an object');
  }
  if (typeof body.paused !== 'boolean') {
    badRequest('paused', 'invalid', '`paused` must be a boolean');
  }
  if (!Array.isArray(body.tools)) {
    badRequest('tools', 'invalid', '`tools` must be an array');
  }
  const rawTools: unknown[] = body.tools;
  if (rawTools.length > MAX_MONITORED_TOOLS) {
    badRequest(
      'tools',
      'too_many',
      `At most ${MAX_MONITORED_TOOLS} tools can be monitored`,
    );
  }

  const seen = new Set<string>();
  const tools: ToolMonitorConfigJson['tools'] = [];
  rawTools.forEach((raw, i) => {
    const at = `tools[${i}]`;
    if (!isRecord(raw)) {
      badRequest(at, 'invalid', 'Each tool must be an object');
    }
    if (typeof raw.name !== 'string') {
      badRequest(`${at}.name`, 'invalid', 'Tool name must be a string');
    }
    const name = raw.name;
    const check = validateToolName(name);
    if (!check.ok) {
      badRequest(`${at}.name`, check.code, check.message);
    }
    const key = normalizeToolName(name);
    if (seen.has(key)) {
      badRequest(
        `${at}.name`,
        'duplicate',
        `\`${name}\` is listed more than once`,
      );
    }
    seen.add(key);
    if (typeof raw.enabled !== 'boolean') {
      badRequest(`${at}.enabled`, 'invalid', '`enabled` must be a boolean');
    }
    const capture = raw.capture;
    if (
      typeof capture !== 'string' ||
      !CAPTURES.includes(capture as ToolMonitorCapture)
    ) {
      badRequest(
        `${at}.capture`,
        'invalid',
        '`capture` must be "full" or "meta"',
      );
    }
    tools.push({
      name,
      enabled: raw.enabled,
      capture: capture as ToolMonitorCapture,
    });
  });

  return { paused: body.paused, tools };
}

/**
 * Tolerant read of a stored config: anything malformed is dropped rather than failing the
 * caller (a row written by a future server may carry fields this one does not know).
 */
function readStoredConfig(value: unknown): ToolMonitorConfigJson {
  if (!isRecord(value)) return { ...EMPTY_TOOL_MONITOR_CONFIG, tools: [] };
  const tools = Array.isArray(value.tools)
    ? value.tools.flatMap((t): ToolMonitorConfigJson['tools'] =>
        isRecord(t) && typeof t.name === 'string'
          ? [
              {
                name: t.name,
                enabled: t.enabled !== false,
                capture: t.capture === 'meta' ? 'meta' : 'full',
              },
            ]
          : [],
      )
    : [];
  return { paused: value.paused === true, tools };
}

/**
 * The DD-2 merge: the union of **enabled**, valid, non-denylisted tools by (case-insensitive)
 * name; `capture` is `full` when any enabled level says `full`; `paused` when any level is
 * paused. The first spelling seen wins; levels are listed in input order without repeats.
 */
export function mergeMonitoredTools(
  layers: { level: ToolMonitorLevel; config: ToolMonitorConfigJson }[],
): ResolvedMonitoredTools {
  const byKey = new Map<string, ResolvedMonitoredTools['tools'][number]>();
  let paused = false;
  for (const { level, config } of layers) {
    if (config.paused) paused = true;
    for (const tool of config.tools) {
      if (!tool.enabled || !validateToolName(tool.name).ok) continue;
      const key = normalizeToolName(tool.name);
      const existing = byKey.get(key);
      if (existing === undefined) {
        byKey.set(key, {
          name: tool.name,
          capture: tool.capture,
          levels: [level],
        });
        continue;
      }
      if (tool.capture === 'full') existing.capture = 'full';
      if (!existing.levels.includes(level)) existing.levels.push(level);
    }
  }
  return { paused, tools: [...byKey.values()] };
}

/**
 * Normalized names that are enabled in `next` but were not enabled in `prev` — the tools
 * whose scope sessions must be re-extracted (DD-7).
 */
export function newlyEnabledToolNames(
  prev: ToolMonitorConfigJson,
  next: ToolMonitorConfigJson,
): string[] {
  const before = new Set(
    prev.tools.filter((t) => t.enabled).map((t) => normalizeToolName(t.name)),
  );
  const added = new Set<string>();
  for (const tool of next.tools) {
    const key = normalizeToolName(tool.name);
    if (tool.enabled && !before.has(key)) added.add(key);
  }
  return [...added];
}

/**
 * The panel hint of one configured tool (DD-20). Precedence:
 * `preflight_failed` > `breaker` > `hook_too_old` > `no_data_yet`.
 *
 * `hook_too_old` is returned when the hook never reported a wrapper status, and also (GH-149,
 * impl-plan DD-6) when a Windows status comes from a parseable hook version older than
 * `POWERSHELL_WRAP_FIX_HOOK_VERSION`: such hooks wrap PowerShell calls outside
 * `bypassPermissions`, where Claude Code 2.1.326+ prompts or denies them.
 */
export function resolveToolHint(
  toolName: string,
  status: ToolWrapStatusJson | null,
  lastWrapperAt: string | null,
): ToolMonitorHint | null {
  if (status === null) return 'hook_too_old';
  if (status.preflight?.ok === false) return 'preflight_failed';
  const key = normalizeToolName(toolName);
  const breaker = status.breaker;
  if (
    breaker?.global === true ||
    (Array.isArray(breaker?.tools) &&
      breaker.tools.some((t) => normalizeToolName(t) === key))
  ) {
    return 'breaker';
  }
  if (
    status.os === 'win32' &&
    typeof status.hookVersion === 'string' &&
    parseVersion(status.hookVersion) !== null &&
    compareVersions(status.hookVersion, POWERSHELL_WRAP_FIX_HOOK_VERSION) < 0
  ) {
    return 'hook_too_old';
  }
  return lastWrapperAt === null ? 'no_data_yet' : null;
}

/** The latest `lastWrapperAt` of `toolName` over the given statuses. */
function latestWrapperAt(
  toolName: string,
  statuses: ToolWrapStatusJson[],
): string | null {
  const key = normalizeToolName(toolName);
  let latest: string | null = null;
  for (const status of statuses) {
    if (!isRecord(status.tools)) continue;
    for (const [name, entry] of Object.entries(status.tools)) {
      if (normalizeToolName(name) !== key) continue;
      const at = entry?.lastWrapperAt;
      if (typeof at === 'string' && (latest === null || at > latest)) {
        latest = at;
      }
    }
  }
  return latest;
}

function toWrapStatusView(status: ToolWrapStatusJson): ToolWrapStatusView {
  return {
    hookVersion: status.hookVersion ?? null,
    os: status.os ?? null,
    preflight: {
      ok: status.preflight?.ok === true,
      reason: status.preflight?.reason ?? null,
    },
    breaker: {
      global: status.breaker?.global === true,
      tools: Array.isArray(status.breaker?.tools) ? status.breaker.tools : [],
    },
    reportedAt: status.reportedAt,
  };
}

/**
 * Monitored-tools configuration (DD-1, DD-2, DD-17, DD-20): the personal and team levels'
 * CRUD, the personal ∪ team merge the hook and the rebuild use, and the stale marking a newly
 * monitored tool triggers. Access to `repoId` / `teamId` is checked by the controllers
 * (`assertRepoAccess`) before any of these run; the row it loaded may be passed on as
 * `loadedRepo`, without it the row is loaded here.
 */
@Injectable()
export class ToolMonitorConfigService {
  private readonly logger = new Logger(ToolMonitorConfigService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repositoriesService: RepositoriesService,
  ) {}

  private async loadRepo(repoId: number): Promise<RepositoryRow> {
    const [repo] = await this.db
      .select()
      .from(repositories)
      .where(eq(repositories.id, repoId));
    if (!repo) {
      throw new NotFoundException('Repository not found');
    }
    return repo;
  }

  /** `team_repositories.id` of team `teamId`'s link to `repoUrl`, or null. */
  private async findTeamRepositoryId(
    teamId: number,
    repoUrl: string,
  ): Promise<number | null> {
    const [link] = await this.db
      .select({ id: teamRepositories.id })
      .from(teamRepositories)
      .where(
        and(
          eq(teamRepositories.teamId, teamId),
          eq(teamRepositories.repoUrl, repoUrl),
        ),
      );
    return link?.id ?? null;
  }

  private async readLevel(
    owner: ToolMonitorConfigOwner,
  ): Promise<ToolMonitorConfigJson> {
    if (owner.level === 'personal') {
      const [row] = await this.db
        .select({ config: repoToolMonitorConfig.config })
        .from(repoToolMonitorConfig)
        .where(eq(repoToolMonitorConfig.repoId, owner.repoId));
      return readStoredConfig(row?.config);
    }
    const [row] = await this.db
      .select({ config: teamRepoToolMonitorConfig.config })
      .from(teamRepoToolMonitorConfig)
      .innerJoin(
        teamRepositories,
        eq(teamRepositories.id, teamRepoToolMonitorConfig.teamRepositoryId),
      )
      .where(
        and(
          eq(teamRepositories.teamId, owner.teamId),
          eq(teamRepositories.repoUrl, owner.repoUrl),
        ),
      );
    return readStoredConfig(row?.config);
  }

  /**
   * The stored config of one level: personal (the `repositories` row `repoId`) without
   * `teamId`, else team `teamId`'s link to the repository's URL. An unsaved level reads as
   * `{ paused: false, tools: [] }`.
   */
  async getLevelConfig(
    repoId: number,
    teamId?: number,
    loadedRepo?: RepositoryRow,
  ): Promise<ToolMonitorConfigJson> {
    const repo = loadedRepo ?? (await this.loadRepo(repoId));
    return this.readLevel(configOwner(repo, teamId));
  }

  /**
   * Validates and writes one level's whole list, marks the level's scope sessions stale for
   * newly added or enabled tools (DD-7), and returns the fresh config view. The personal level
   * is writable by the repository row's owner; the team level by the team owner only
   * (`canEditTeamConfig`), else 403.
   */
  async saveLevelConfig(
    user: AuthUser,
    repoId: number,
    teamId: number | undefined,
    body: unknown,
    loadedRepo?: RepositoryRow,
  ): Promise<ToolMonitorConfigView> {
    const config = parseToolMonitorConfigBody(body);
    const repo = loadedRepo ?? (await this.loadRepo(repoId));
    if (teamId === undefined) {
      if (repo.userId !== user.id) {
        throw new ForbiddenException();
      }
    } else if (
      !(await this.repositoriesService.isTeamOwnerOrManager(teamId, user.id))
    ) {
      throw new ForbiddenException('Only the team owner can edit team config');
    }
    await this.storeLevelConfig(configOwner(repo, teamId), config);
    return this.buildConfigView(user, repo.id, teamId, repo);
  }

  /**
   * Stores one level's whole list and marks the level's scope sessions stale for newly added or
   * enabled tools (DD-7). Returns false, and writes nothing, when the stored list is already equal.
   * Validation (`parseToolMonitorConfigBody`) and access are the caller's job.
   */
  async storeLevelConfig(
    owner: ToolMonitorConfigOwner,
    config: ToolMonitorConfigJson,
  ): Promise<boolean> {
    const previous = await this.readLevel(owner);
    const json = JSON.stringify(config);
    // Both sides are normalised copies with the same key order.
    if (JSON.stringify(previous) === json) return false;

    if (owner.level === 'personal') {
      await this.db.execute(
        sql`INSERT INTO repo_tool_monitor_config (repo_id, config, updated_at)
            VALUES (${owner.repoId}, ${json}::jsonb, now())
            ON CONFLICT (repo_id)
            DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`,
      );
    } else {
      const teamRepositoryId = await this.findTeamRepositoryId(
        owner.teamId,
        owner.repoUrl,
      );
      if (teamRepositoryId === null) {
        throw new ForbiddenException(
          'Only the team owner can edit team config',
        );
      }
      await this.db.execute(
        sql`INSERT INTO team_repo_tool_monitor_config (team_repository_id, config, updated_at)
            VALUES (${teamRepositoryId}, ${json}::jsonb, now())
            ON CONFLICT (team_repository_id)
            DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`,
      );
    }

    const added = newlyEnabledToolNames(previous, config);
    if (added.length > 0) {
      await this.markScopeStale(owner, added);
    }
    return true;
  }

  /**
   * DD-2: the owner's personal row for the (normalized) `repoUrl`, merged with every team
   * config whose team links that URL and has `userId` as a member (or owner).
   */
  async resolveMonitoredTools(
    userId: number,
    repoUrl: string,
  ): Promise<ResolvedMonitoredTools> {
    const url = normalizeRepoUrl(repoUrl);

    const personalRows = await this.db
      .select({ config: repoToolMonitorConfig.config })
      .from(repoToolMonitorConfig)
      .innerJoin(
        repositories,
        eq(repositories.id, repoToolMonitorConfig.repoId),
      )
      .where(
        and(eq(repositories.userId, userId), eq(repositories.repoUrl, url)),
      );

    const teamRows = await this.db
      .selectDistinct({
        teamRepositoryId: teamRepoToolMonitorConfig.teamRepositoryId,
        config: teamRepoToolMonitorConfig.config,
      })
      .from(teamRepoToolMonitorConfig)
      .innerJoin(
        teamRepositories,
        eq(teamRepositories.id, teamRepoToolMonitorConfig.teamRepositoryId),
      )
      .innerJoin(teams, eq(teams.id, teamRepositories.teamId))
      .leftJoin(
        teamMembers,
        and(
          eq(teamMembers.teamId, teamRepositories.teamId),
          eq(teamMembers.userId, userId),
        ),
      )
      .where(
        and(
          eq(teamRepositories.repoUrl, url),
          or(eq(teams.ownerId, userId), isNotNull(teamMembers.userId)),
        ),
      )
      .orderBy(teamRepoToolMonitorConfig.teamRepositoryId);

    return mergeMonitoredTools([
      ...personalRows.map((r) => ({
        level: 'personal' as const,
        config: readStoredConfig(r.config),
      })),
      ...teamRows.map((r) => ({
        level: 'team' as const,
        config: readStoredConfig(r.config),
      })),
    ]);
  }

  /**
   * Marks the level's scope sessions of the repository URL stale (`tool_usage_version =
   * NULL`) so the drain re-extracts them with the newly monitored `toolNames` (DD-7, FR-7).
   * Personal: the owner's sessions of their repository row; team: the team members'
   * sessions of every member's repository row for the URL. The root selection is the one
   * `analytics/scoped-sessions.sql.ts` (`loadScopedRootSessions`) uses — the `artisyn` log's
   * session linked through `log_repositories`, uploaded by an in-scope user, not deleted —
   * without its date-range and first-prompt filters, since every session may hold the tool.
   * Marking the roots is enough: the drain rebuilds a claimed session's whole tree.
   */
  private async markScopeStale(
    owner: ToolMonitorConfigOwner,
    toolNames: string[],
  ): Promise<void> {
    let repoIds: number[];
    let userIds: number[];
    if (owner.level === 'personal') {
      repoIds = [owner.repoId];
      userIds = [owner.userId];
    } else {
      const rows = await this.db
        .selectDistinct({ id: repositories.id, userId: repositories.userId })
        .from(repositories)
        .innerJoin(
          teamMembers,
          and(
            eq(teamMembers.userId, repositories.userId),
            eq(teamMembers.teamId, owner.teamId),
          ),
        )
        .where(eq(repositories.repoUrl, owner.repoUrl));
      if (rows.length === 0) return;
      repoIds = rows.map((r) => r.id);
      userIds = [...new Set(rows.map((r) => r.userId))];
    }

    // `{…}::int[]` literals, as scoped-sessions.sql.ts does: the ids are integers from the DB.
    const repoIdsLiteral = `{${repoIds.join(',')}}`;
    const userIdsLiteral = `{${userIds.join(',')}}`;
    const result = await this.db.execute(sql`
      UPDATE sessions SET tool_usage_version = NULL
      WHERE tool_usage_version IS NOT NULL
        AND id IN (
          SELECT s.id
          FROM sessions s
          INNER JOIN logs l ON l.session_id = s.id
          INNER JOIN log_repositories lr ON lr.log_id = l.id
          WHERE lr.repo_id = ANY(${repoIdsLiteral}::int[])
            AND l.log_type = 'artisyn'
            AND l.user_id = ANY(${userIdsLiteral}::int[])
            AND s.deleted = false
        )
    `);
    const marked = result.rowCount ?? 0;
    this.logger.log(
      `Tool monitoring: marked ${marked} session(s) stale for ${toolNames.join(', ')} ` +
        (owner.level === 'personal'
          ? `(repo ${owner.repoId})`
          : `(team ${owner.teamId}, ${owner.repoUrl})`),
    );
  }

  /**
   * The repository rows whose `tool_wrap_status` the caller may see: the row itself in the
   * personal view; in the team view every member's row for the URL, narrowed to the caller's
   * visible users (DD-17, DD-20).
   */
  private async loadVisibleWrapStatuses(
    user: AuthUser,
    repo: RepositoryRow,
    teamId: number | undefined,
  ): Promise<ToolWrapStatusJson[]> {
    let rows: { status: ToolWrapStatusJson | null }[];
    if (teamId === undefined) {
      rows = [{ status: repo.toolWrapStatus }];
    } else {
      const repoIds = await this.repositoriesService.resolveRepoIds(
        repo.id,
        repo.repoUrl,
        teamId,
      );
      const { visibleUserIds } =
        await this.repositoriesService.resolveTeamScope(user, teamId);
      rows = await this.db
        .select({ status: repositories.toolWrapStatus })
        .from(repositories)
        .where(
          and(
            inArray(repositories.id, repoIds),
            visibleUserIds === null
              ? undefined
              : inArray(repositories.userId, visibleUserIds),
          ),
        );
    }
    return rows.flatMap((r) =>
      isRecord(r.status) && typeof r.status.reportedAt === 'string'
        ? [r.status]
        : [],
    );
  }

  /** One level's own list as `viewerId` sees it. */
  async readLevelView(
    viewerId: number,
    owner: ToolMonitorConfigOwner,
  ): Promise<ToolMonitorLevelView> {
    const [config, merged] = await Promise.all([
      this.readLevel(owner),
      this.resolveMonitoredTools(viewerId, owner.repoUrl),
    ]);
    const levelsByKey = new Map(
      merged.tools.map((t) => [normalizeToolName(t.name), t.levels]),
    );
    return {
      config,
      levels: config.tools.map((tool) => {
        const levels = [
          ...(levelsByKey.get(normalizeToolName(tool.name)) ?? []),
        ];
        if (tool.enabled && !levels.includes(owner.level)) {
          levels.push(owner.level);
        }
        return levels;
      }),
    };
  }

  /**
   * The config GET DTO (API changes, DD-20): the level's own tool list with, per tool, the
   * levels it is enabled at for the caller, the latest wrapper record time and the panel hint;
   * the most recent wrapper status among the visible owners; and the denylist.
   */
  async buildConfigView(
    user: AuthUser,
    repoId: number,
    teamId?: number,
    loadedRepo?: RepositoryRow,
  ): Promise<ToolMonitorConfigView> {
    const repo = loadedRepo ?? (await this.loadRepo(repoId));
    const owner = configOwner(repo, teamId);
    const canEdit =
      teamId === undefined
        ? repo.userId === user.id
        : await this.repositoriesService.isTeamOwnerOrManager(teamId, user.id);

    const [{ config, levels }, statuses] = await Promise.all([
      this.readLevelView(user.id, owner),
      this.loadVisibleWrapStatuses(user, repo, teamId),
    ]);

    const latest = statuses.reduce<ToolWrapStatusJson | null>(
      (best, s) => (best === null || s.reportedAt > best.reportedAt ? s : best),
      null,
    );
    const tools: ToolMonitorConfigToolView[] = config.tools.map((tool, i) => {
      const lastWrapperAt = latestWrapperAt(tool.name, statuses);
      return {
        name: tool.name,
        enabled: tool.enabled,
        capture: tool.capture,
        levels: levels[i],
        lastWrapperAt,
        hint: tool.enabled
          ? resolveToolHint(tool.name, latest, lastWrapperAt)
          : null,
      };
    });

    return {
      level: owner.level,
      canEdit,
      paused: config.paused,
      tools,
      wrapStatus: latest === null ? null : toWrapStatusView(latest),
      denylist: TOOL_MONITOR_DENYLIST,
    };
  }
}
