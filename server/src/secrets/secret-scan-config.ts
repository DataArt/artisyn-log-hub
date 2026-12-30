/**
 * The per-transcript scan configuration of the secret audit (KB `secret-audit.md`): the inputs
 * a scan depends on besides the body, and the `config_key` hashed from them. A transcript whose
 * stored key differs from the current one is re-scanned in full.
 */
import { createHash } from 'crypto';
import { sql } from 'drizzle-orm';
import { lazyByKey, type LazyByKey } from '../common/lazy-by-key';
import type { DrizzleDb } from '../database/database.module';
import { topAncestorIdsSql } from '../logs/session-tree.sql';
import { resolveRepoSecretFiles } from './secret-file-settings';
import type { SecretSeverity, TeamPatternSpec } from './secret-types';

export interface ScanConfigInputs {
  ruleSetVersion: number;
  fpKeyId: string;
  /** `[teamId, version]` of every applicable team with a pattern version above 0. */
  teamVersions: readonly (readonly [number, number])[];
  /** Union of the secret-file lists of the transcript's linked repos. */
  secretFileGlobs: readonly string[];
  /**
   * Enabled repository patterns of the transcript's linked repos (2026-12-08
   * secret-settings-layout). Absent or empty leaves the key exactly as before they existed, so
   * an upgrade re-scans nothing.
   */
  repoPatterns?: readonly TeamPatternSpec[];
}

/**
 * sha256 hex (64 chars, `secret_scan_state.config_key`) over the inputs in a canonical order:
 * teams sorted by id, globs de-duplicated and sorted.
 */
export function computeScanConfigKey(inputs: ScanConfigInputs): string {
  const teams = [...inputs.teamVersions]
    .map(([t, v]) => [t, v] as const)
    .sort((a, b) => a[0] - b[0]);
  const globs = [...new Set(inputs.secretFileGlobs)].sort();
  const repo = [...(inputs.repoPatterns ?? [])]
    .sort((a, b) => a.id - b.id)
    .map((p) => [p.id, p.regex, p.severity] as const);
  return createHash('sha256')
    .update(
      JSON.stringify({
        v: inputs.ruleSetVersion,
        k: inputs.fpKeyId,
        t: teams,
        g: globs,
        ...(repo.length > 0 ? { r: repo } : {}),
      }),
    )
    .digest('hex');
}

/** The enabled patterns of the applicable teams, read together with the versions of the teams. */
interface TeamPatternSet {
  teamVersions: [number, number][];
  teamPatterns: TeamPatternSpec[];
}

/**
 * The patterns shared by the transcripts of one claimed batch. Create it after the claim and never
 * keep it longer: a pattern, membership or team repository change releases the claimed rows, and
 * that is what makes a transcript scanned with the older patterns be scanned again. The secret-file
 * lists are not here: a new harness snapshot changes them without releasing the rows.
 */
export interface ScanPatterns {
  /** By repository owner and URL. */
  repo: LazyByKey<[userId: number, repoUrl: string], TeamPatternSpec[]>;
  /** By transcript owner and the URLs of the transcript's repos, distinct and sorted. */
  team: LazyByKey<[ownerId: number, urls: string[]], TeamPatternSet>;
  /** After a pattern hit the time limit: it is disabled now. */
  clear(): void;
}

export function createScanPatterns(db: DrizzleDb): ScanPatterns {
  const repo = lazyByKey((userId: number, repoUrl: string) =>
    loadRepoPatterns(db, userId, repoUrl),
  );
  const team = lazyByKey((ownerId: number, urls: string[]) =>
    loadTeamPatterns(db, ownerId, urls),
  );
  return {
    repo,
    team,
    clear: () => {
      repo.clear();
      team.clear();
    },
  };
}

export interface TranscriptScanConfig extends TeamPatternSet {
  secretFileGlobs: string[];
  /** Enabled repository patterns of the linked repos (`scope: 'repo'`). */
  repoPatterns: TeamPatternSpec[];
}

const SEVERITIES: readonly string[] = [
  'critical',
  'high',
  'medium',
  'low',
  'info',
];

function isSeverity(value: string): value is SecretSeverity {
  return SEVERITIES.includes(value);
}

/**
 * Loads the scan configuration of the transcript of `sessionRowId` owned by `ownerId`:
 *
 * - its repos: the `log_repositories` links of the artisyn log of the session itself or of its
 *   tree's top session;
 * - its secret-file globs: the union of those repos' lists;
 * - its repository patterns: the enabled patterns of those repos (owner and URL);
 * - its team patterns: the enabled patterns of every team that has one of those repo URLs and
 *   whose current members include the owner.
 *
 * Both kinds of patterns come from `patterns`, shared by the claimed batch.
 */
export async function loadTranscriptScanConfig(
  db: DrizzleDb,
  sessionRowId: number,
  ownerId: number,
  patterns: ScanPatterns,
): Promise<TranscriptScanConfig> {
  const idArr = sql`${`{${sessionRowId}}`}::bigint[]`;
  const repoRows = (
    await db.execute(sql`
      WITH RECURSIVE ${topAncestorIdsSql(idArr)}
      SELECT DISTINCT r.user_id, r.repo_url
        FROM top_ancestors ta
        JOIN logs al ON al.session_id IN (ta.id, ta.top_id) AND al.log_type = 'artisyn'
        JOIN log_repositories lr ON lr.log_id = al.id
        JOIN repositories r ON r.id = lr.repo_id
       ORDER BY r.repo_url, r.user_id
    `)
  ).rows as { user_id: number | string; repo_url: string }[];

  const globs: string[] = [];
  for (const repo of repoRows) {
    const files = await resolveRepoSecretFiles(
      db,
      Number(repo.user_id),
      repo.repo_url,
    );
    for (const p of files.patterns) if (!globs.includes(p)) globs.push(p);
  }

  const repoPatterns: TeamPatternSpec[] = [];
  for (const repo of repoRows) {
    repoPatterns.push(
      ...(await patterns.repo.get(Number(repo.user_id), repo.repo_url)),
    );
  }
  repoPatterns.sort((a, b) => a.id - b.id);

  const urls = [...new Set(repoRows.map((r) => r.repo_url))].sort();
  const { teamVersions, teamPatterns } =
    urls.length === 0
      ? { teamVersions: [], teamPatterns: [] }
      : await patterns.team.get(ownerId, urls);
  return { teamVersions, teamPatterns, secretFileGlobs: globs, repoPatterns };
}

/** Enabled patterns of the teams that have one of `urls` and `ownerId` as a current member. */
async function loadTeamPatterns(
  db: DrizzleDb,
  ownerId: number,
  urls: string[],
): Promise<TeamPatternSet> {
  const teamRows = (
    await db.execute(sql`
      SELECT DISTINCT v.team_id, v.version
        FROM team_repositories tr
        JOIN team_members tm ON tm.team_id = tr.team_id AND tm.user_id = ${ownerId}
        JOIN team_secret_pattern_versions v ON v.team_id = tr.team_id AND v.version > 0
       WHERE tr.repo_url IN ${urls}
       ORDER BY v.team_id
    `)
  ).rows as { team_id: number | string; version: number | string }[];
  const teamVersions = teamRows.map(
    (r) => [Number(r.team_id), Number(r.version)] as [number, number],
  );
  if (teamVersions.length === 0) return { teamVersions, teamPatterns: [] };
  const teamIds = teamVersions.map(([t]) => t);
  const patternRows = (
    await db.execute(sql`
      SELECT id, name, regex, severity
        FROM team_secret_patterns
       WHERE team_id = ANY(${`{${teamIds.join(',')}}`}::int[])
         AND disabled_reason IS NULL
       ORDER BY id
    `)
  ).rows as {
    id: number | string;
    name: string;
    regex: string;
    severity: string;
  }[];
  const teamPatterns: TeamPatternSpec[] = patternRows.map((p) => ({
    id: Number(p.id),
    name: p.name,
    regex: p.regex,
    severity: isSeverity(p.severity) ? p.severity : 'high',
  }));
  return { teamVersions, teamPatterns };
}

/** Enabled `repo_secret_patterns` of one repository, by id. */
async function loadRepoPatterns(
  db: DrizzleDb,
  userId: number,
  repoUrl: string,
): Promise<TeamPatternSpec[]> {
  const rows = (
    await db.execute(sql`
      SELECT id, name, regex, severity
        FROM repo_secret_patterns
       WHERE user_id = ${userId} AND repo_url = ${repoUrl}
         AND disabled_reason IS NULL
       ORDER BY id
    `)
  ).rows as {
    id: number | string;
    name: string;
    regex: string;
    severity: string;
  }[];
  return rows.map((p) => ({
    id: Number(p.id),
    name: p.name,
    regex: p.regex,
    severity: isSeverity(p.severity) ? p.severity : 'high',
    scope: 'repo' as const,
  }));
}
