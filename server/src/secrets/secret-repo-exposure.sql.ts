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
  const row = (
    await db.execute(sql`
      SELECT (SELECT s.is_public FROM repo_visibility_settings s
               WHERE s.user_id = ${ownerUserId} AND s.repo_url = ${repoUrl}) AS manual,
             p.visibility, p.reason, p.checked_at
        FROM (SELECT 1) one
        LEFT JOIN repo_visibility_probes p ON p.repo_url = ${repoUrl}
    `)
  ).rows[0] as
    | {
        manual: boolean | null;
        visibility: string | null;
        reason: string | null;
        checked_at: Date | string | null;
      }
    | undefined;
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
