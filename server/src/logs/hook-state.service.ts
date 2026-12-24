import { Inject, Injectable } from '@nestjs/common';
import * as fs from 'fs';
import { join } from 'path';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import type {
  HookNonUploadableLog,
  HookRecommendation,
} from '../database/schema/index';
import { logRepositories, logs, repositories } from '../database/schema/index';
import { compareSemver } from '../common/semver';
import { isBundledRuntime, resolveStaticDir } from '../common/static-dir';

/** State of the Log Hub hook in one repository. */
export interface HookRepositorySummary {
  /**
   * Id of the repository. When another user owns it and it only holds sessions of yours, the other
   * routes answer 404 for this id without `teamId`.
   */
  id: number;
  /**
   * Git remote URL in a normalized form, or the local identity of a repository without a remote.
   */
  repoUrl: string;
  /** Version of the hook installed in the repository. */
  hookVersion: string;
  /**
   * Whether this server offers a newer version of the hook. False when the server does not know
   * which version it offers.
   */
  outdated: boolean;
  /**
   * Number of things that need attention: 1 when the hook is outdated, 1 when the end of its log
   * has an error or a warning, and 1 for each recommendation.
   */
  issueCount: number;
}

/** What the hook of one repository last reported about itself. */
export interface HookStateDetail {
  /**
   * Git remote URL in a normalized form, or the local identity of a repository without a remote.
   */
  repoUrl: string;
  /** Version of the hook installed in the repository. */
  hookVersion: string;
  /** Version of the hook that this server offers. Null when the server does not know it. */
  latestVersion: string | null;
  /** Whether `latestVersion` is newer than `hookVersion`. False when `latestVersion` is null. */
  outdated: boolean;
  /** When the hook last reported its state, ISO 8601. Null when that is unknown. */
  lastActivity: string | null;
  /**
   * The last lines of the log that the hook keeps on the computer of the user, at most 50, the
   * oldest first.
   */
  logTail: string[];
  /** Session logs that the hook could not upload. Empty when there are none. */
  nonUploadableLogs: HookNonUploadableLog[];
  /**
   * What the hook advises to change in the setup of the repository. Empty when there is nothing.
   */
  recommendations: HookRecommendation[];
  /** The lines of `logTail` that are marked as an error, a failure or a warning. */
  errors: string[];
}

// Matches the hook.log severity markers the hook writes for its own error/warning lines.
const ERROR_LINE_PATTERN = /\[error\]|\[fail\]|\[warn\]/i;

// dev: server/src/logs -> server/src/public/static.
// ncc bundle: dist/ -> dist/public/static (a fixed '..' overshoots — see resolveStaticDir).
const STATIC_DIR = resolveStaticDir(__dirname);

// True only for the interactive dev server (`nest start --watch`, unbundled, not a jest run —
// Jest sets NODE_ENV=test by default). Excludes the real ncc/Docker deployment.
const DEV_SERVER =
  process.env.NODE_ENV !== 'test' && !isBundledRuntime(__dirname);

// The hook's own version file in a repo checkout (server/src/logs or server/dist/logs ->
// <repo>/hook/...). Absent in every deployment; read only on the dev server.
const DEV_HOOK_VERSION_PATH = join(
  __dirname,
  '..',
  '..',
  '..',
  'hook',
  '.claude',
  'telemetry_tool',
  'version.json',
);

@Injectable()
export class HookStateService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /**
   * Reads the "latest known hook version" baseline (FR-28): the hook version bundled into the
   * installer tarball, `installer-version.json` in the served static dir (written by
   * `scripts/build-hooks-installer.js` at build time, never by the running server). Every task
   * of a deployment ships the same file, so they all agree, and no request can move it.
   *
   * A `latest-hook-version.json` left behind by an older server (which recorded the anonymous
   * installer `?v=` there) is ignored.
   *
   * On the interactive dev server (`DEV_SERVER`) the checkout's own
   * `hook/.claude/telemetry_tool/version.json` wins when present, so a local hook bump shows
   * up in the Hook State panel without rebuilding the installer. Never throws; returns null
   * if no file yields a usable version.
   */
  readLatestHookVersion(): Promise<string | null> {
    // Sync fs reads (no real await needed), wrapped in a Promise to match the async contract
    // callers (listHookRepositories/getHookState) expect and future implementations may need.
    if (DEV_SERVER) {
      const fromHook = this.readVersionFile(DEV_HOOK_VERSION_PATH);
      if (fromHook !== null) return Promise.resolve(fromHook);
    }
    return Promise.resolve(
      this.readVersionFile(join(STATIC_DIR, 'installer-version.json')),
    );
  }

  private readVersionFile(path: string): string | null {
    try {
      const raw = fs.readFileSync(path, 'utf8');
      const parsed = JSON.parse(raw) as { version?: unknown };
      return typeof parsed.version === 'string' && parsed.version !== ''
        ? parsed.version
        : null;
    } catch {
      return null;
    }
  }

  async listHookRepositories(userId: number): Promise<HookRepositorySummary[]> {
    // Ownership check mirrors RepositoriesController.listMyRepositories: repos linked (via
    // log_repositories) to any artisyn log this user submitted.
    const ownedRepoIds = await this.db
      .selectDistinct({ id: repositories.id })
      .from(repositories)
      .innerJoin(logRepositories, eq(logRepositories.repoId, repositories.id))
      .innerJoin(logs, eq(logs.id, logRepositories.logId))
      .where(and(eq(logs.userId, userId), isNotNull(repositories.hookVersion)));

    if (ownedRepoIds.length === 0) return [];

    const repoRows = await this.db
      .select({
        id: repositories.id,
        repoUrl: repositories.repoUrl,
        hookVersion: repositories.hookVersion,
        hookLogTail: repositories.hookLogTail,
        hookRecommendations: repositories.hookRecommendations,
      })
      .from(repositories)
      .where(
        inArray(
          repositories.id,
          ownedRepoIds.map((r) => r.id),
        ),
      )
      .orderBy(asc(repositories.repoUrl));

    const latestVersion = await this.readLatestHookVersion();

    return repoRows.map((repo) => {
      const hookVersion = repo.hookVersion as string; // filtered isNotNull above
      const outdated =
        latestVersion !== null
          ? compareSemver(hookVersion, latestVersion) < 0
          : false;

      return {
        id: repo.id,
        repoUrl: repo.repoUrl,
        hookVersion,
        outdated,
        issueCount: this.computeIssueCount(
          outdated,
          repo.hookLogTail ?? [],
          repo.hookRecommendations ?? [],
        ),
      };
    });
  }

  async getHookState(repoId: number): Promise<HookStateDetail | null> {
    const [repo] = await this.db
      .select({
        repoUrl: repositories.repoUrl,
        hookVersion: repositories.hookVersion,
        hookLastActivity: repositories.hookLastActivity,
        hookLogTail: repositories.hookLogTail,
        hookNonUploadableLogs: repositories.hookNonUploadableLogs,
        hookRecommendations: repositories.hookRecommendations,
      })
      .from(repositories)
      .where(eq(repositories.id, repoId));

    if (!repo || repo.hookVersion === null) return null;

    const latestVersion = await this.readLatestHookVersion();
    const outdated =
      latestVersion !== null
        ? compareSemver(repo.hookVersion, latestVersion) < 0
        : false;

    // Defensive re-slice — the hook already caps this at 50 lines before upload, but don't
    // trust that blindly server-side.
    const logTail = (repo.hookLogTail ?? []).slice(-50);
    const errors = logTail.filter((line) => ERROR_LINE_PATTERN.test(line));

    return {
      repoUrl: repo.repoUrl,
      hookVersion: repo.hookVersion,
      latestVersion,
      outdated,
      lastActivity: repo.hookLastActivity
        ? repo.hookLastActivity.toISOString()
        : null,
      logTail,
      nonUploadableLogs: repo.hookNonUploadableLogs ?? [],
      recommendations: repo.hookRecommendations ?? [],
      errors,
    };
  }

  /**
   * issueCount formula (plan: "outdated + misconfig-error present + any recommendations"):
   *   +1 if the repo's hook version is outdated vs. the latest known baseline
   *   +1 if hook_log_tail contains at least one [error]/[fail]/[warn] marker line
   *      (counted once regardless of how many matching lines exist)
   *   + recommendations.length (each active recommendation — e.g. timeout-on-upload — is
   *     counted individually, since each represents a distinct actionable issue)
   */
  private computeIssueCount(
    outdated: boolean,
    logTail: string[],
    recommendations: HookRecommendation[],
  ): number {
    const hasErrorLine = logTail.some((line) => ERROR_LINE_PATTERN.test(line));
    return (outdated ? 1 : 0) + (hasErrorLine ? 1 : 0) + recommendations.length;
  }
}
