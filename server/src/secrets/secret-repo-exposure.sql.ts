/**
 * Read / write of a repository's visibility for the secret audit (KB `secret-audit.md` ›
 * Repository visibility): the owner's manual setting (`repo_visibility_settings`) and the cached
 * background probe (`repo_visibility_probes`), combined by `repoExposureOf`.
 */
import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import {
  type ProbeReason,
  type RepoExposure,
  type RepoVisibility,
  repoExposureOf,
} from './repo-visibility';

/** The exposure of `repoUrl` as its owner `ownerUserId` set it and the probe saw it. */
export async function loadRepoExposure(
  db: DrizzleDb,
  ownerUserId: number,
  repoUrl: string,
): Promise<RepoExposure> {
  const [exposure] = await loadRepoExposures(db, [
    { userId: ownerUserId, repoUrl },
  ]);
  return exposure;
}

/**
 * {@link loadRepoExposure} for several repositories in one query, in the order of `repos`. Two
 * users may have set the same URL differently, so each entry names the user whose setting counts.
 */
export async function loadRepoExposures(
  db: DrizzleDb,
  repos: readonly { userId: number; repoUrl: string }[],
): Promise<RepoExposure[]> {
  if (repos.length === 0) return [];
  const keys = sql.join(
    repos.map((r) => sql`(${r.userId}::int, ${r.repoUrl}::text)`),
    sql`, `,
  );
  const result = await db.execute<{
    user_id: number;
    repo_url: string;
    manual: boolean | null;
    visibility: string | null;
    reason: string | null;
    checked_at: Date | string | null;
  }>(sql`
    SELECT k.user_id, k.repo_url, s.is_public AS manual, p.visibility, p.reason, p.checked_at
      FROM (VALUES ${keys}) k(user_id, repo_url)
      LEFT JOIN repo_visibility_settings s ON s.user_id = k.user_id AND s.repo_url = k.repo_url
      LEFT JOIN repo_visibility_probes p ON p.repo_url = k.repo_url
  `);
  const byKey = new Map(
    result.rows.map((row) => [`${row.user_id} ${row.repo_url}`, row]),
  );
  return repos.map(({ userId, repoUrl }) => {
    const row = byKey.get(`${userId} ${repoUrl}`);
    const probe =
      row?.visibility != null
        ? {
            visibility: row.visibility as RepoVisibility,
            reason: (row.reason ?? 'unexpected') as ProbeReason,
            checkedAt:
              row.checked_at === null
                ? null
                : new Date(row.checked_at).toISOString(),
          }
        : null;
    return repoExposureOf(repoUrl, row?.manual ?? null, probe);
  });
}

/** Parses `{ isPublic: true | false | null }`; 400 otherwise. */
export function parseVisibilityInput(body: unknown): boolean | null {
  const rec =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  if (rec === null || !('isPublic' in rec)) {
    throw new BadRequestException('isPublic must be true, false or null');
  }
  const v = rec['isPublic'];
  if (v === true || v === false || v === null) return v;
  throw new BadRequestException('isPublic must be true, false or null');
}

/**
 * Stores (true / false) or clears (null) the owner's manual visibility of a repository URL. Returns
 * false, and writes nothing, when it already was so.
 */
export async function saveRepoVisibility(
  db: DrizzleDb,
  ownerUserId: number,
  repoUrl: string,
  isPublic: boolean | null,
): Promise<boolean> {
  if (isPublic === null) {
    const deleted = await db.execute(sql`
      DELETE FROM repo_visibility_settings
       WHERE user_id = ${ownerUserId} AND repo_url = ${repoUrl}`);
    return (deleted.rowCount ?? 0) > 0;
  }
  const saved = await db.execute(sql`
    INSERT INTO repo_visibility_settings (user_id, repo_url, is_public, updated_at)
    VALUES (${ownerUserId}, ${repoUrl}, ${isPublic}, now())
    ON CONFLICT (user_id, repo_url) DO UPDATE
      SET is_public = excluded.is_public, updated_at = now()
      WHERE repo_visibility_settings.is_public IS DISTINCT FROM excluded.is_public`);
  return (saved.rowCount ?? 0) > 0;
}
