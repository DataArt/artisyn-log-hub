import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import {
  logRepositories,
  logs,
  repoConfig,
  repositories,
} from '../database/schema/index';
import { selectEditResultRecordsForSession } from './artisyn-extractor';
import type { LineFile } from './body-blocks/line-source';
import { DEFAULT_HIGH_CACHE_CREATION_THRESHOLD } from './cache-ratio.sql';
import {
  loadSessionTreeEditRecords,
  resolveSessionRepoRoots,
} from './change-surface/changed-paths.sql';
import { upsertSessionChangedPaths } from './change-surface/session-changed-paths-writer';
import type {
  ClaudeDerivedInputs,
  ClaudeDerivedValues,
} from './claude-derived-extract';
import type { ExtractionThread } from './extraction/extraction-thread.service';
import { IngestProgress } from './ingest-progress';
import {
  loadOkfExtractOptions,
  writeOkfNodeAccess,
} from './okf/okf-access-writer';
import { enqueueOtelReclass } from './otel/otel-facts-writer';
import {
  type CauseStatsScope,
  upsertSessionCauseStatsRow,
} from './session-cause-stats-writer';
import { recomputeSessionCosts } from './session-cost/session-cost-writer';
import {
  type FileStatsScopeEntry,
  replaceSessionFileStats,
  resolveFileStatsScopes,
  resolveSessionTreeRepoUrls,
} from './session-file-stats-writer';
import { upsertSessionHarnessUsageRows } from './session-harness-usage-writer';
import {
  replaceSessionCallTokens,
  replaceSessionRequestIds,
  upsertSessionStatsRow,
} from './session-stats-writer';
import { upsertSessionToolStatsRows } from './session-tool-stats-writer';
import { listTeamScopesForUrls, readConfigThreshold } from './team-repo-config';

/** Input of {@link writeClaudeDerived}: one stored `claude` / `claude-subagent` transcript. */
export interface ClaudeDerivedInput {
  sessionRowId: number;
  sessionId: string;
  logType: 'claude' | 'claude-subagent';
  /** The transcript's lines; the caller removes the file. */
  file: LineFile;
  userId: number;
  progress?: IngestProgress;
}

interface CauseStatsScopeEntry {
  scope: CauseStatsScope;
  threshold: number;
}

interface LoadedInputs {
  extraction: ClaudeDerivedInputs;
  fileStatsScopes: FileStatsScopeEntry[];
  causeStatsScopes: CauseStatsScopeEntry[];
}

/**
 * Writes every row derived from one `claude` / `claude-subagent` transcript (impl-plan DD-23 of
 * 2026-11-23-session-logs-streaming): `session_stats` (with the stored workflows), request ids,
 * call tokens and costs, changed paths, tool stats, harness usage, file stats, OKF accesses and
 * cause stats. The upload, the zip import and the re-extract drain share it.
 *
 * Three steps: load the inputs, extract in the extraction thread, write the rows. Loading and
 * writing run on the caller's transaction handle. Any change to the values means bumping
 * `INGEST_VERSION`.
 */
export async function writeClaudeDerived(
  tx: DrizzleDb,
  thread: ExtractionThread,
  input: ClaudeDerivedInput,
): Promise<void> {
  const progress = input.progress ?? new IngestProgress();
  const inputs = await loadInputs(tx, input);
  const values = await progress.track((onProgress, signal) =>
    thread.run(
      'claude-derived',
      input.file,
      inputs.extraction,
      onProgress,
      signal,
    ),
  );
  await writeRows(tx, input.sessionRowId, inputs, values, progress);
}

async function loadInputs(
  tx: DrizzleDb,
  { sessionRowId, sessionId, logType, userId }: ClaudeDerivedInput,
): Promise<LoadedInputs> {
  const isSubagentLog = logType === 'claude-subagent';
  // The hook's per-call records are an INPUT to extraction, never a patch
  // applied afterwards: both this path and
  // `recomputeAllSessionStats` rebuild `session_stats` and `session_changed_paths`
  // purely from the transcript, so anything merged into a finished row would be erased
  // by the next recompute. An empty index (no artisyn log yet, or an old hook) leaves
  // every number exactly as it was before this task.
  const hookEditRecords = selectEditResultRecordsForSession(
    await loadSessionTreeEditRecords(tx, sessionRowId),
    sessionId,
    isSubagentLog,
  );
  // One root rule for changed paths, file stats and OKF accesses. The root comes from the
  // tree's artisyn log and is routinely still unknown here (separate uploads, either order).
  const repoRoots = await resolveSessionRepoRoots(tx, sessionRowId);
  // One file-stats row set per config scope of the session tree's repo URLs: every team row,
  // every user's personal row, plus the uploader's.
  const fileStatsScopes = await resolveFileStatsScopes(
    tx,
    await resolveSessionTreeRepoUrls(tx, sessionRowId),
    userId,
  );
  const causeStatsScopes = await resolveCauseStatsScopes(
    tx,
    await getSessionRepoUrls(tx, sessionRowId),
    userId,
  );
  return {
    extraction: {
      isSubagentLog,
      hookEditRecords,
      repoRoots,
      fileCategories: fileStatsScopes.map(({ categories }) => categories),
      okf: await loadOkfExtractOptions(tx, sessionRowId),
      causeThresholds: causeStatsScopes.map(({ threshold }) => threshold),
    },
    fileStatsScopes,
    causeStatsScopes,
  };
}

async function writeRows(
  tx: DrizzleDb,
  sessionRowId: number,
  { extraction, fileStatsScopes, causeStatsScopes }: LoadedInputs,
  { stats, fileStats, okf, causes }: ClaudeDerivedValues,
  progress: IngestProgress,
): Promise<void> {
  await upsertSessionStatsRow(tx, sessionRowId, stats);
  progress.advance();
  await replaceSessionRequestIds(
    tx,
    sessionRowId,
    stats.requestIds,
    stats.requestCalls,
    () => progress.advance(),
  );
  progress.advance();
  await enqueueOtelReclass(tx, sessionRowId);
  await replaceSessionCallTokens(tx, sessionRowId, stats.callTokens);
  progress.advance();
  await recomputeSessionCosts(tx, [sessionRowId]);
  progress.advance();

  // The raw paths are stored also without a repo root; the artisyn branch of `upsert()`
  // renormalises them once the root lands.
  await upsertSessionChangedPaths(
    tx,
    sessionRowId,
    stats.changedPaths,
    extraction.repoRoots,
  );
  await upsertSessionToolStatsRows(tx, sessionRowId, stats.toolStats);
  await upsertSessionHarnessUsageRows(tx, sessionRowId, stats.harnessUsage);
  progress.advance();

  // Without a root the read paths fall back to the KNOWN_TOP_LEVEL_DIRS heuristic and no OKF
  // access is found; the artisyn branch of `upsert()` heals both (`rewriteSessionTreeFileStats`).
  await replaceSessionFileStats(
    tx,
    sessionRowId,
    fileStatsScopes.map(({ scope }, i) => ({ scope, stats: fileStats[i] })),
  );
  await writeOkfNodeAccess(tx, sessionRowId, okf);
  progress.advance();

  for (const [i, { scope, threshold }] of causeStatsScopes.entries()) {
    await upsertSessionCauseStatsRow(
      tx,
      sessionRowId,
      scope,
      threshold,
      causes[i],
    );
  }
}

/**
 * Resolves which `session_cause_stats` scopes to write for a session, with each scope's
 * own threshold.
 *
 * The cause decomposition depends on the high-cache-creation threshold, a *scoped* config
 * field: a team-wide value (`team_repo_config`) and a personal override (`repo_config`) can be
 * in force for the same session simultaneously. So one row is written per applicable scope: one
 * per team linking the session's URL (whether or not it has a config), plus the uploader's
 * personal one. A scope without a threshold uses {@link DEFAULT_HIGH_CACHE_CREATION_THRESHOLD}. The threshold is read straight out of the config jsonb blob, and
 * only when it really is a JSON number — a malformed blob falls back to the default rather
 * than failing the whole upload.
 */
async function resolveCauseStatsScopes(
  tx: DrizzleDb,
  sessionRepoUrls: string[],
  userId: number,
): Promise<CauseStatsScopeEntry[]> {
  if (sessionRepoUrls.length === 0) {
    // Not linked to any repository yet (the claude log can arrive before its artisyn
    // sibling): there is no team config to consult, so the uploader's own scope with the
    // default threshold is the only meaningful one.
    return [
      {
        scope: { userId },
        threshold: DEFAULT_HIGH_CACHE_CREATION_THRESHOLD,
      },
    ];
  }

  // Every team linking the URL gets its row set: its own team config's threshold, else
  // the default — team-view readers always read `team_id = T`.
  const scopes: CauseStatsScopeEntry[] = (
    await listTeamScopesForUrls(tx, sessionRepoUrls)
  ).map(({ teamId, config }) => ({
    scope: { teamId },
    threshold:
      readConfigThreshold(config) ?? DEFAULT_HIGH_CACHE_CREATION_THRESHOLD,
  }));

  const [personalRow] = await tx
    .select({
      threshold: sql<
        number | null
      >`CASE WHEN jsonb_typeof(${repoConfig.config} -> 'highCacheCreationThreshold') = 'number'
           THEN (${repoConfig.config} ->> 'highCacheCreationThreshold')::int
           ELSE NULL END`,
    })
    .from(repoConfig)
    .innerJoin(repositories, eq(repoConfig.repoId, repositories.id))
    .where(
      and(
        inArray(repositories.repoUrl, sessionRepoUrls),
        eq(repoConfig.userId, userId),
      ),
    )
    .orderBy(asc(repoConfig.repoId))
    .limit(1);

  // The uploader's personal scope is always written (personal threshold, else the
  // default): personal-view readers read `user_id = :userId`, also on a team-linked URL.
  scopes.push({
    scope: { userId },
    threshold: personalRow?.threshold ?? DEFAULT_HIGH_CACHE_CREATION_THRESHOLD,
  });
  return scopes;
}

/**
 * Repo URLs this session's logs are linked to — the input to every scoped per-session
 * stats write. Used for the cause stats only — file stats resolve
 * their scopes tree-wide via `resolveSessionTreeRepoUrls`.
 */
async function getSessionRepoUrls(
  tx: DrizzleDb,
  sessionRowId: number,
): Promise<string[]> {
  const repoUrlRows = await tx
    .select({ repoUrl: repositories.repoUrl })
    .from(repositories)
    .innerJoin(logRepositories, eq(logRepositories.repoId, repositories.id))
    .innerJoin(logs, eq(logs.id, logRepositories.logId))
    .where(eq(logs.sessionId, sessionRowId));
  return repoUrlRows.map((r) => r.repoUrl);
}
