import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { secretOkMarks } from '../database/schema';
import {
  sessionNotFound,
  type RepositoryRow,
} from '../logs/repositories.service';
import { linkHidesRootSql } from '../logs/session-rules/session-rules.sql';
import {
  descendantSessionsCte,
  topAncestorIdsSql,
} from '../logs/session-tree.sql';
import {
  compareFindings,
  groupKeyFiles,
  groupReportSecrets,
  isoOrNull,
  reportTiles,
  secretIdOfFingerprint,
  sessionTitleOf,
  toOccurrence,
  type FindingRow,
} from './secret-audit-rows';
import {
  FILE_MARK_CATEGORIES_SQL,
  TRANSCRIPT_LOG_TYPES_SQL,
  findingOkSql,
  fingerprintArraySql,
  ownRepoTreeCte,
  textArraySql,
} from './secret-audit.sql';
import type {
  KeyFilesResponse,
  OkMarkRow,
  SecretFilesResponse,
  SecretReportResponse,
  SessionSecretsResponse,
} from './secret-audit.types';
import { resolveRepoSecretFiles } from './secret-file-settings';
import { keyFileLevel, matchOtherRepo, worstExposure } from './repo-visibility';
import {
  loadRepoExposure,
  loadRepoExposures,
  parseVisibilityInput,
  saveRepoVisibility,
} from './secret-repo-exposure.sql';
import { SecretScanService } from './secret-scan.service';
import { SECRET_RULE_SET_VERSION } from './secret-types';
import { KEY_FILE_PATTERNS } from './key-files';

function notFound(message: string): NotFoundException {
  return new NotFoundException(message);
}

/** Most entries of a custom secret-file list, and the longest entry. */
export const SECRET_FILES_MAX_ENTRIES = 200;
export const SECRET_FILES_MAX_LENGTH = 500;

type OkScope = 'finding' | 'secret' | 'file';

/** A parsed `POST …/secrets/ok-marks` body. */
type OkMarkInput =
  | { scope: 'finding'; findingKey: string }
  | { scope: 'secret'; secretId: string }
  | { scope: 'file'; filePath: string };

/** The columns every finding read selects (alias `f`, tree alias `t` with `root_id`, `root_sid`). */
const FINDING_COLUMNS =
  sql.raw(`f.id, f.log_id, f.occurrence_key, f.rule_id, f.category,
  f.severity, f.source, f.tool_name, f.mcp_server, f.tool_use_id, f.message_id, f.line,
  f.occurred_at, f.location, f.file_path, f.mask, f.fingerprint::text AS fingerprint, f.context,
  t.root_id, t.root_sid,
  (SELECT al.first_prompt FROM logs al WHERE al.session_id = t.root_id AND al.log_type = 'artisyn'
    ORDER BY al.id LIMIT 1) AS session_title,
  (SELECT al.git_branch FROM logs al WHERE al.session_id = t.root_id AND al.log_type = 'artisyn'
    ORDER BY al.id LIMIT 1) AS session_branch,
  (SELECT al.start_time FROM logs al WHERE al.session_id = t.root_id AND al.log_type = 'artisyn'
    ORDER BY al.id LIMIT 1) AS session_start,
  (f.session_id <> t.root_id) AS sub_agent,
  (SELECT s2.session_id FROM sessions s2 WHERE s2.id = f.session_id) AS agent_session_id,
  (SELECT s2.agent_description FROM sessions s2 WHERE s2.id = f.session_id) AS agent_description,
  (SELECT s2.workflow_phase FROM sessions s2 WHERE s2.id = f.session_id) AS agent_phase,
  (SELECT l2.start_time FROM logs l2 WHERE l2.id = f.log_id) AS agent_start`);

/**
 * The finding's value was in an earlier finding of the same user in another session tree
 * (`tree` = the CTE of the read with `id`, `root_id`; the row alias `t` is the finding's).
 */
function seenAgainSql(tree: string): SQL {
  return sql.raw(`EXISTS (
    SELECT 1 FROM secret_findings g
     WHERE f.fingerprint IS NOT NULL AND g.fingerprint = f.fingerprint
       AND g.user_id = f.user_id AND g.occurred_at < f.occurred_at
       AND NOT EXISTS (SELECT 1 FROM ${tree} t2 WHERE t2.id = g.session_id AND t2.root_id = t.root_id))`);
}

/**
 * Where the finding's value was first seen outside the finding's session tree (same user, same
 * fingerprint, earlier): time, root session id and the owner's repository row of that session,
 * as one jsonb; null when it was not (the pair of {@link seenAgainSql}).
 */
function firstSeenElsewhereSql(tree: string): SQL {
  return sql.raw(`(
    SELECT jsonb_build_object(
             'at', to_char(g.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'sessionId', rs.session_id, 'repoId', rr.id, 'repoUrl', rr.repo_url)
      FROM secret_findings g
      JOIN sessions gs ON gs.id = g.session_id
      LEFT JOIN sessions rs ON rs.session_id = COALESCE(gs.parent_session_id, gs.session_id)
      LEFT JOIN LATERAL (
        SELECT r.id, r.repo_url FROM logs al
          JOIN log_repositories lr ON lr.log_id = al.id
          JOIN repositories r ON r.id = lr.repo_id AND r.user_id = g.user_id
         WHERE al.session_id = rs.id AND al.log_type = 'artisyn'
         ORDER BY r.id LIMIT 1) rr ON true
     WHERE f.fingerprint IS NOT NULL AND g.fingerprint = f.fingerprint
       AND g.user_id = f.user_id AND g.occurred_at < f.occurred_at
       AND NOT EXISTS (SELECT 1 FROM ${tree} t2 WHERE t2.id = g.session_id AND t2.root_id = t.root_id)
     ORDER BY g.occurred_at, g.id LIMIT 1)`);
}

function nonEmptyString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

/** Parses the ok-mark body: exactly one target, matching the scope; 400 otherwise. */
export function parseOkMarkInput(body: unknown): OkMarkInput {
  const rec =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const scope = rec['scope'];
  const targets = ['findingKey', 'secretId', 'filePath'].filter(
    (k) => rec[k] !== undefined && rec[k] !== null,
  );
  const fail = (): never => {
    throw new BadRequestException(
      'Body must be { scope, findingKey | secretId | filePath } with exactly one target matching the scope',
    );
  };
  if (targets.length !== 1) return fail();
  if (scope === 'finding' && targets[0] === 'findingKey') {
    const findingKey = nonEmptyString(rec['findingKey'], 64);
    return findingKey ? { scope, findingKey } : fail();
  }
  if (scope === 'secret' && targets[0] === 'secretId') {
    const secretId = nonEmptyString(rec['secretId'], 16);
    return secretId && /^[0-9a-f]{16}$/.test(secretId)
      ? { scope, secretId }
      : fail();
  }
  if (scope === 'file' && targets[0] === 'filePath') {
    const filePath = nonEmptyString(rec['filePath'], 4096);
    return filePath ? { scope, filePath } : fail();
  }
  return fail();
}

/** Parses a secret-files PUT body: up to 200 non-empty globs of up to 500 chars, de-duplicated. */
export function parseSecretFilesInput(body: unknown): string[] {
  const patterns =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)['patterns']
      : undefined;
  if (!Array.isArray(patterns)) {
    throw new BadRequestException('patterns must be an array of strings');
  }
  if (patterns.length > SECRET_FILES_MAX_ENTRIES) {
    throw new BadRequestException(
      `At most ${SECRET_FILES_MAX_ENTRIES} patterns are allowed`,
    );
  }
  const out: string[] = [];
  for (const p of patterns) {
    const value = nonEmptyString(p, SECRET_FILES_MAX_LENGTH);
    if (value === null) {
      throw new BadRequestException(
        `Each pattern must be a non-empty string of at most ${SECRET_FILES_MAX_LENGTH} characters`,
      );
    }
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

/**
 * The repository and session read / OK-mark / secret-file routes of the secret audit (KB
 * `secret-audit.md` › API). Details come only from the caller's own sessions; other people's
 * findings appear only as counts (`others`).
 */
@Injectable()
export class SecretAuditService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly secretScan: SecretScanService,
  ) {}

  /** The caller's own findings in the repository URL, with their OK flag. */
  private async ownRepoFindings(
    userId: number,
    repoUrl: string,
    filter: SQL = sql``,
  ): Promise<FindingRow[]> {
    const rows = await this.db.execute(sql`
      WITH RECURSIVE ${ownRepoTreeCte(userId, repoUrl)}
      SELECT ${FINDING_COLUMNS},
             ${findingOkSql(sql`m.repo_url = ${repoUrl}`)} AS ok,
             ${seenAgainSql('own_tree')} AS seen_again,
             ${firstSeenElsewhereSql('own_tree')} AS first_seen_elsewhere
        FROM secret_findings f
        JOIN own_tree t ON t.id = f.session_id
       WHERE f.user_id = ${userId} ${filter}
    `);
    return (rows.rows as unknown as FindingRow[]).sort(compareFindings);
  }

  /** Root-session counts of the caller's own trees in the repository URL. */
  private async ownRepoSessionCounts(
    userId: number,
    repoUrl: string,
  ): Promise<{ total: number; pending: number; withGitStatus: number }> {
    const row = (
      await this.db.execute(sql`
        WITH RECURSIVE ${ownRepoTreeCte(userId, repoUrl)}
        SELECT
          (SELECT count(*) FROM own_roots) AS total,
          (SELECT count(*) FROM own_roots o
            WHERE EXISTS (
              SELECT 1 FROM own_tree t
                JOIN logs l ON l.session_id = t.id AND l.log_type IN ${TRANSCRIPT_LOG_TYPES_SQL}
                LEFT JOIN secret_scan_state st ON st.log_id = l.id
               WHERE t.root_id = o.id AND (st.log_id IS NULL OR st.pending))) AS pending,
          (SELECT count(*) FROM own_roots o
            WHERE EXISTS (
              SELECT 1 FROM own_tree t
                JOIN secret_scan_state st ON st.session_id = t.id
               WHERE t.root_id = o.id AND st.has_git_status)) AS with_git
      `)
    ).rows[0] as
      | {
          total: string | number;
          pending: string | number;
          with_git: string | number;
        }
      | undefined;
    return {
      total: Number(row?.total ?? 0),
      pending: Number(row?.pending ?? 0),
      withGitStatus: Number(row?.with_git ?? 0),
    };
  }

  /**
   * Per fingerprint: how many other people / root sessions hold it in this repository URL — only
   * people who are current members of a team (any access mode) that has the URL and that the
   * caller is a current member of too, and only sessions that such a team's link does not hide.
   */
  private async othersByFingerprint(
    userId: number,
    repoUrl: string,
    fingerprints: readonly string[],
  ): Promise<Map<string, { people: number; sessions: number }>> {
    const out = new Map<string, { people: number; sessions: number }>();
    if (fingerprints.length === 0) return out;
    const rows = (
      await this.db.execute(sql`
        WITH RECURSIVE shared_links AS (
          SELECT tr.id AS link_id, tm2.user_id
            FROM team_repositories tr
            JOIN team_members tm1 ON tm1.team_id = tr.team_id AND tm1.user_id = ${userId}
            JOIN team_members tm2 ON tm2.team_id = tr.team_id AND tm2.user_id <> ${userId}
           WHERE tr.repo_url = ${repoUrl}
        ),
        other_roots AS (
          SELECT DISTINCT s.id, s.session_id, l.user_id
            FROM repositories r
            JOIN log_repositories lr ON lr.repo_id = r.id
            JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn' AND l.user_id = r.user_id
            JOIN shared_links sl ON sl.user_id = l.user_id
            JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
           WHERE r.repo_url = ${repoUrl}
             AND NOT ${linkHidesRootSql(sql`sl.link_id`, sql`s.id`)}
        ),
        other_tree AS (
          SELECT o.id, o.session_id, o.id AS root_id, o.user_id, 0 AS depth FROM other_roots o
          UNION ALL
          SELECT c.id, c.session_id, t.root_id, t.user_id, t.depth + 1
            FROM sessions c JOIN other_tree t ON c.parent_session_id = t.session_id
           WHERE t.depth < 50 AND NOT c.deleted
        )
        SELECT f.fingerprint::text AS fingerprint,
               count(DISTINCT f.user_id) AS people,
               count(DISTINCT t.root_id) AS sessions
          FROM secret_findings f
          JOIN other_tree t ON t.id = f.session_id AND t.user_id = f.user_id
         WHERE f.fingerprint = ANY(${fingerprintArraySql(fingerprints)})
         GROUP BY f.fingerprint
      `)
    ).rows as {
      fingerprint: string;
      people: string | number;
      sessions: string | number;
    }[];
    for (const r of rows) {
      out.set(r.fingerprint.trim(), {
        people: Number(r.people),
        sessions: Number(r.sessions),
      });
    }
    return out;
  }

  async report(
    userId: number,
    repo: RepositoryRow,
  ): Promise<SecretReportResponse> {
    const all = await this.ownRepoFindings(userId, repo.repoUrl);
    const rows = all.filter((r) => r.category !== 'key-file');
    const counts = await this.ownRepoSessionCounts(userId, repo.repoUrl);
    const secrets = groupReportSecrets(rows);
    const fingerprints = [
      ...new Set(
        rows.map((r) => r.fingerprint?.trim() ?? '').filter((fp) => fp !== ''),
      ),
    ];
    const others = await this.othersByFingerprint(
      userId,
      repo.repoUrl,
      fingerprints,
    );
    const bySecretId = new Map<string, { people: number; sessions: number }>();
    for (const [fp, v] of others) {
      const id = secretIdOfFingerprint(fp);
      if (id !== null) bySecretId.set(id, v);
    }
    for (const s of secrets) {
      if (s.secretId !== null) {
        s.others = bySecretId.get(s.secretId) ?? { people: 0, sessions: 0 };
      }
    }
    return {
      scan: {
        ruleSetVersion: SECRET_RULE_SET_VERSION,
        scannedSessions: counts.total - counts.pending,
        totalSessions: counts.total,
        pendingSessions: counts.pending,
      },
      tiles: reportTiles(rows),
      secrets,
      okCount: rows.filter((r) => r.ok === true).length,
    };
  }

  async keyFiles(
    userId: number,
    repo: RepositoryRow,
  ): Promise<KeyFilesResponse> {
    const rows = await this.ownRepoFindings(
      userId,
      repo.repoUrl,
      sql`AND f.category = 'key-file'`,
    );
    const counts = await this.ownRepoSessionCounts(userId, repo.repoUrl);
    const otherUrls = await this.resolveOtherRepos(userId, rows);
    // This repository as its owner set it, the other ones as the caller did.
    const [exposure, ...others] = await loadRepoExposures(this.db, [
      { userId: repo.userId, repoUrl: repo.repoUrl },
      ...[...otherUrls.values()].map((repoUrl) => ({ userId, repoUrl })),
    ]);
    const otherRepos = new Map(
      [...otherUrls.keys()].map((dir, i) => [dir, others[i]]),
    );
    return {
      sessionsWithGitStatus: counts.withGitStatus,
      totalSessions: counts.total,
      patterns: [...KEY_FILE_PATTERNS],
      files: groupKeyFiles(rows, exposure, otherRepos),
      repo: exposure,
    };
  }

  /**
   * For key files seen in another repository's git status (`context.repoDir`): the URL of the
   * caller's repository that folder name maps to (`matchOtherRepo`), when exactly one does.
   */
  private async resolveOtherRepos(
    userId: number,
    rows: readonly FindingRow[],
  ): Promise<Map<string, string>> {
    const matched = new Map<string, string>();
    const dirs = [
      ...new Set(
        rows
          .filter((r) => r.category === 'key-file' && r.context?.repoDir)
          .map((r) => r.context?.repoDir ?? ''),
      ),
    ];
    if (dirs.length === 0) return matched;
    const urls = (
      (
        await this.db.execute(
          sql`SELECT DISTINCT repo_url FROM repositories WHERE user_id = ${userId}`,
        )
      ).rows as { repo_url: string }[]
    ).map((r) => r.repo_url);
    for (const dir of dirs) {
      const url = matchOtherRepo(dir, urls);
      if (url !== null) matched.set(dir, url);
    }
    // A `file` OK mark is per repository: a key file of another repository that is already
    // marked OK there is OK here too (mutates `ok` / `ok_elsewhere` of those rows).
    if (matched.size > 0) {
      const marks = (
        await this.db.execute(sql`
          SELECT repo_url, file_path FROM secret_ok_marks
           WHERE user_id = ${userId} AND scope = 'file'
             AND repo_url IN ${[...new Set(matched.values())]}`)
      ).rows as { repo_url: string; file_path: string | null }[];
      for (const r of rows) {
        const dir = r.category === 'key-file' ? r.context?.repoDir : undefined;
        const url = dir ? matched.get(dir) : undefined;
        if (!dir || !url) continue;
        if (
          marks.some((m) => m.repo_url === url && m.file_path === r.file_path)
        ) {
          r.ok = true;
          r.ok_elsewhere = dir;
        }
      }
    }
    return matched;
  }

  /**
   * The caller's OK marks shown on this repository's Marked OK page: marks that cover a finding
   * of the caller's in this repository, `file` marks of this repository, and marks that match no
   * finding of the caller's anywhere any more (never hidden).
   */
  async listOkMarks(userId: number, repo: RepositoryRow): Promise<OkMarkRow[]> {
    const url = repo.repoUrl;
    const loose = sql`(
      (m.scope = 'finding' AND f.occurrence_key = m.occurrence_key)
      OR (m.scope = 'secret' AND f.fingerprint = m.fingerprint)
      OR (m.scope = 'file' AND f.category IN ${FILE_MARK_CATEGORIES_SQL}
          AND f.file_path = m.file_path AND m.repo_url = ${url}))`;
    const anywhere = sql`(
      (m.scope = 'finding' AND f.occurrence_key = m.occurrence_key)
      OR (m.scope = 'secret' AND f.fingerprint = m.fingerprint))`;
    const rows = (
      await this.db.execute(sql`
        WITH RECURSIVE ${ownRepoTreeCte(userId, url)},
        fx AS (
          SELECT f.*, t.root_id
            FROM secret_findings f JOIN own_tree t ON t.id = f.session_id
           WHERE f.user_id = ${userId}
        )
        SELECT m.id, m.scope, m.file_path, m.repo_url, m.created_at,
               rm.rule_id, rm.mask, rm.file_path AS finding_file_path,
               COALESCE(cov.sessions, 0) AS sessions,
               (rm.rule_id IS NOT NULL) AS in_repo,
               COALESCE(anyw.hit, false) AS anywhere
          FROM secret_ok_marks m
          LEFT JOIN LATERAL (
            SELECT f.rule_id, f.mask, f.file_path FROM fx f WHERE ${loose} ORDER BY f.id DESC LIMIT 1
          ) rm ON true
          LEFT JOIN LATERAL (
            SELECT count(DISTINCT f.root_id) AS sessions FROM fx f
             WHERE ${loose}
               AND (m.scope <> 'secret' OR f.source = ANY(m.sources))
          ) cov ON true
          LEFT JOIN LATERAL (
            SELECT true AS hit FROM secret_findings f
             WHERE f.user_id = ${userId} AND ${anywhere} LIMIT 1
          ) anyw ON true
         WHERE m.user_id = ${userId}
         ORDER BY m.created_at DESC, m.id DESC
      `)
    ).rows as {
      id: number | string;
      scope: OkScope;
      file_path: string | null;
      repo_url: string | null;
      created_at: Date | string;
      rule_id: string | null;
      mask: string | null;
      finding_file_path: string | null;
      sessions: number | string;
      in_repo: boolean;
      anywhere: boolean;
    }[];
    return rows
      .filter((r) =>
        r.scope === 'file'
          ? r.repo_url === url
          : r.in_repo === true || r.anywhere !== true,
      )
      .map((r) => ({
        id: Number(r.id),
        scope: r.scope,
        ruleId: r.rule_id,
        mask: r.mask,
        filePath: r.file_path,
        findingFilePath: r.finding_file_path,
        sessions: Number(r.sessions),
        createdAt: isoOrNull(r.created_at) ?? '',
      }));
  }

  /** Adds an OK mark for a finding / secret / path of the caller's own sessions in the repo. */
  async addOkMark(
    userId: number,
    repo: RepositoryRow,
    body: unknown,
  ): Promise<{ id: number }> {
    const input = parseOkMarkInput(body);
    const url = repo.repoUrl;
    const scoped = async (cond: SQL): Promise<Record<string, unknown>[]> =>
      (
        await this.db.execute(sql`
          WITH RECURSIVE ${ownRepoTreeCte(userId, url)}
          SELECT f.occurrence_key, f.fingerprint::text AS fingerprint
            FROM secret_findings f JOIN own_tree t ON t.id = f.session_id
           WHERE f.user_id = ${userId} AND ${cond}
           ORDER BY f.id
           LIMIT 1
        `)
      ).rows;

    if (input.scope === 'finding') {
      const hit = await scoped(sql`f.occurrence_key = ${input.findingKey}`);
      if (hit.length === 0) throw notFound('Finding not found');
      const existing = await this.db.execute(sql`
        SELECT id FROM secret_ok_marks
         WHERE user_id = ${userId} AND scope = 'finding'
           AND occurrence_key = ${input.findingKey}
         LIMIT 1
      `);
      const prior = existing.rows[0] as { id: number | string } | undefined;
      if (prior) return { id: Number(prior.id) };
      const [row] = await this.db
        .insert(secretOkMarks)
        .values({ userId, scope: 'finding', occurrenceKey: input.findingKey })
        .returning({ id: secretOkMarks.id });
      return { id: row.id };
    }

    if (input.scope === 'secret') {
      const hit = await scoped(
        sql`f.fingerprint IS NOT NULL AND left(f.fingerprint, 16) = ${input.secretId}`,
      );
      const fingerprint =
        typeof hit[0]?.['fingerprint'] === 'string'
          ? hit[0]['fingerprint'].trim()
          : '';
      if (fingerprint === '') throw notFound('Secret not found');
      // The sources the secret has in the caller's sessions now: a later new source re-opens it.
      const src = (
        await this.db.execute(sql`
          SELECT DISTINCT source FROM secret_findings
           WHERE user_id = ${userId} AND fingerprint = ${fingerprint}
           ORDER BY source
        `)
      ).rows as { source: string }[];
      const sources = src.map((r) => r.source);
      const existing = await this.db.execute(sql`
        SELECT id, sources FROM secret_ok_marks
         WHERE user_id = ${userId} AND scope = 'secret' AND fingerprint = ${fingerprint}
         ORDER BY id
         LIMIT 1
      `);
      const prior = existing.rows[0] as
        | { id: number | string; sources: string[] | null }
        | undefined;
      if (prior) {
        const merged = [
          ...new Set([...(prior.sources ?? []), ...sources]),
        ].sort();
        await this.db.execute(sql`
          UPDATE secret_ok_marks
             SET sources = ${textArraySql(merged)}
           WHERE id = ${Number(prior.id)}
        `);
        return { id: Number(prior.id) };
      }
      const [row] = await this.db
        .insert(secretOkMarks)
        .values({ userId, scope: 'secret', fingerprint, sources })
        .returning({ id: secretOkMarks.id });
      return { id: row.id };
    }

    const hit = await scoped(
      sql`f.category IN ${FILE_MARK_CATEGORIES_SQL} AND f.file_path = ${input.filePath}`,
    );
    if (hit.length === 0) throw notFound('File not found');
    const existing = await this.db.execute(sql`
      SELECT id FROM secret_ok_marks
       WHERE user_id = ${userId} AND scope = 'file'
         AND repo_url = ${url} AND file_path = ${input.filePath}
       LIMIT 1
    `);
    const prior = existing.rows[0] as { id: number | string } | undefined;
    if (prior) return { id: Number(prior.id) };
    const [row] = await this.db
      .insert(secretOkMarks)
      .values({ userId, scope: 'file', repoUrl: url, filePath: input.filePath })
      .returning({ id: secretOkMarks.id });
    return { id: row.id };
  }

  /** Undo: removes one of the caller's marks; 404 for anyone else's or an unknown id. */
  async deleteOkMark(userId: number, markId: number): Promise<void> {
    const result = await this.db.execute(sql`
      DELETE FROM secret_ok_marks WHERE id = ${markId} AND user_id = ${userId}
    `);
    if ((result.rowCount ?? 0) === 0) throw notFound('Mark not found');
  }

  /**
   * The repository's secret-file list: the custom list, else the default from the repository
   * owner's newest `denyReadRules` (only the `project` entries for a viewer who is not the
   * owner), else none.
   */
  async getSecretFiles(
    userId: number,
    repo: RepositoryRow,
  ): Promise<SecretFilesResponse> {
    const files = await resolveRepoSecretFiles(
      this.db,
      repo.userId,
      repo.repoUrl,
      {
        projectOnly: repo.userId !== userId,
      },
    );
    const out: SecretFilesResponse = {
      patterns: files.patterns,
      source: files.source,
      visibility: await loadRepoExposure(this.db, repo.userId, repo.repoUrl),
      canEdit: repo.userId === userId,
    };
    if (files.fromSessionId !== undefined) {
      out.fromSessionId = files.fromSessionId;
      const label = (
        await this.db.execute(sql`
          SELECT l.first_prompt, l.git_branch, l.start_time
            FROM sessions s JOIN logs l ON l.session_id = s.id AND l.log_type = 'artisyn'
           WHERE s.session_id = ${files.fromSessionId}
           ORDER BY l.id LIMIT 1`)
      ).rows[0] as
        | {
            first_prompt: string | null;
            git_branch: string | null;
            start_time: Date | string | null;
          }
        | undefined;
      if (label) {
        out.fromSession = {
          title: sessionTitleOf(label.first_prompt),
          branch: label.git_branch,
          startedAt: isoOrNull(label.start_time),
          subAgent: false,
          agent: null,
        };
      }
    }
    if (repo.hookVersion) out.hookVersion = repo.hookVersion;
    return out;
  }

  async putSecretFiles(
    userId: number,
    repo: RepositoryRow,
    body: unknown,
  ): Promise<SecretFilesResponse> {
    await this.storeSecretFiles(repo, userId, parseSecretFilesInput(body));
    return this.getSecretFiles(userId, repo);
  }

  /** `updatedBy` is null for a change without a user behind it. */
  async storeSecretFiles(
    repo: RepositoryRow,
    updatedBy: number | null,
    patterns: string[],
  ): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO repo_secret_files (user_id, repo_url, patterns, updated_by, updated_at)
      VALUES (${repo.userId}, ${repo.repoUrl}, ${textArraySql(patterns)}, ${updatedBy}, now())
      ON CONFLICT (user_id, repo_url) DO UPDATE
        SET patterns = excluded.patterns, updated_by = excluded.updated_by, updated_at = now()
    `);
    await this.secretScan.invalidateRepoSecretFiles(repo.userId, repo.repoUrl);
  }

  /** The owner's manual visibility (true / false), or null to fall back to the probe. */
  async putVisibility(
    userId: number,
    repo: RepositoryRow,
    body: unknown,
  ): Promise<SecretFilesResponse> {
    await this.storeVisibility(repo, parseVisibilityInput(body));
    return this.getSecretFiles(userId, repo);
  }

  /** Returns false when the setting already was so. */
  storeVisibility(
    repo: RepositoryRow,
    isPublic: boolean | null,
  ): Promise<boolean> {
    return saveRepoVisibility(this.db, repo.userId, repo.repoUrl, isPublic);
  }

  /** Back to the default list. Returns false when there was no custom one. */
  async deleteSecretFiles(repo: RepositoryRow): Promise<boolean> {
    const result = await this.db.execute(sql`
      DELETE FROM repo_secret_files
       WHERE user_id = ${repo.userId} AND repo_url = ${repo.repoUrl}
    `);
    if ((result.rowCount ?? 0) === 0) return false;
    await this.secretScan.invalidateRepoSecretFiles(repo.userId, repo.repoUrl);
    return true;
  }

  /** The findings of one session tree, for its owner only (404 for anyone else). */
  async sessionSecrets(
    userId: number,
    sessionIdStr: string,
  ): Promise<SessionSecretsResponse> {
    const session = (
      await this.db.execute(sql`
        SELECT s.id FROM sessions s
         WHERE s.session_id = ${sessionIdStr} AND NOT s.deleted
         ORDER BY s.id
         LIMIT 1
      `)
    ).rows[0] as { id: number | string } | undefined;
    if (!session) throw sessionNotFound();
    const sessionRowId = Number(session.id);
    // The owner as `SessionsService.deleteSession` resolves it: the artisyn log's uploader, else
    // any log's (a bare sub-agent session has no artisyn log).
    const owner = (
      await this.db.execute(sql`
        SELECT user_id FROM logs WHERE session_id = ${sessionRowId}
         ORDER BY CASE WHEN log_type = 'artisyn' THEN 0 ELSE 1 END, id
         LIMIT 1
      `)
    ).rows[0] as { user_id: number | string } | undefined;
    if (!owner || Number(owner.user_id) !== userId) throw sessionNotFound();

    const idArr = sql`${`{${sessionRowId}}`}::bigint[]`;
    const urls = (
      (
        await this.db.execute(sql`
          WITH RECURSIVE ${topAncestorIdsSql(idArr)}
          SELECT DISTINCT r.repo_url
            FROM top_ancestors ta
            JOIN logs al ON al.session_id IN (ta.id, ta.top_id) AND al.log_type = 'artisyn'
            JOIN log_repositories lr ON lr.log_id = al.id
            JOIN repositories r ON r.id = lr.repo_id
           ORDER BY r.repo_url
        `)
      ).rows as { repo_url: string }[]
    ).map((r) => r.repo_url);
    const fileRepoCond =
      urls.length > 0 ? sql`m.repo_url IN ${urls}` : sql`false`;
    const repo = worstExposure(
      await loadRepoExposures(
        this.db,
        urls.map((repoUrl) => ({ userId, repoUrl })),
      ),
    );

    const state = (
      await this.db.execute(sql`
        WITH RECURSIVE ${descendantSessionsCte(idArr)}
        SELECT count(*) FILTER (WHERE st.log_id IS NULL OR st.config_key IS NULL) AS unscanned,
               max(st.rule_set_version) AS rule_set_version
          FROM descendant_sessions d
          JOIN logs l ON l.session_id = d.id AND l.log_type IN ${TRANSCRIPT_LOG_TYPES_SQL}
          LEFT JOIN secret_scan_state st ON st.log_id = l.id
      `)
    ).rows[0] as
      | { unscanned: string | number; rule_set_version: string | number | null }
      | undefined;

    const rows = (
      await this.db.execute(sql`
        WITH RECURSIVE ${descendantSessionsCte(idArr)},
        t AS (SELECT d.id, d.root_id, ${sessionIdStr}::text AS root_sid FROM descendant_sessions d)
        SELECT ${FINDING_COLUMNS}, ${findingOkSql(fileRepoCond)} AS ok,
               ${seenAgainSql('t')} AS seen_again,
               ${firstSeenElsewhereSql('t')} AS first_seen_elsewhere
          FROM secret_findings f
          JOIN t ON t.id = f.session_id
         WHERE f.user_id = ${userId}
      `)
    ).rows as unknown as FindingRow[];
    rows.sort(compareFindings);
    const otherUrls = await this.resolveOtherRepos(userId, rows);
    const others = await loadRepoExposures(
      this.db,
      [...otherUrls.values()].map((repoUrl) => ({ userId, repoUrl })),
    );
    const otherRepos = new Map(
      [...otherUrls.keys()].map((dir, i) => [dir, others[i]]),
    );

    const okCount = rows.filter((r) => r.ok === true).length;
    return {
      status: Number(state?.unscanned ?? 0) > 0 ? 'pending' : 'scanned',
      ruleSetVersion:
        state?.rule_set_version !== null &&
        state?.rule_set_version !== undefined
          ? Number(state.rule_set_version)
          : SECRET_RULE_SET_VERSION,
      openCount: rows.length - okCount,
      okCount,
      findings: rows.map((r) => {
        const kf =
          r.category === 'key-file' && repo !== null
            ? keyFileLevel(
                r.context,
                repo,
                r.context?.repoDir
                  ? (otherRepos.get(r.context.repoDir) ?? null)
                  : null,
              )
            : null;
        return {
          ...toOccurrence(r),
          ...(kf !== null ? { severity: kf.severity } : {}),
          secretId: secretIdOfFingerprint(r.fingerprint),
          ruleId: r.rule_id,
          category: r.category,
          mask: r.mask,
          keyFileLevel: kf?.level ?? null,
        };
      }),
      repo,
    };
  }
}
