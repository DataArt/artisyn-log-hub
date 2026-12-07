/**
 * The secret-file list of one repository (`(user_id, repo_url)`), shared by the scan job and the
 * secret-files routes (KB `secret-audit.md`):
 *
 * - a `repo_secret_files` row → its patterns (`custom`);
 * - else the `Read(...)` rules of `denyReadRules` in the newest harness snapshot of the owner's
 *   own sessions of this repo that carries the field (`deny-rules`). The hook uploads only
 *   `project` entries: user and local settings content never leaves the machine (hard privacy
 *   constraint, KB `hook-system-overview.md` → Design rules);
 * - else nothing (`none`: an older hook sends no `denyReadRules`).
 *
 * The repo row and its sessions belong to one user, so personal deny entries never cross users.
 */
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';

export type SecretFilesSource = 'custom' | 'deny-rules' | 'none';

export interface RepoSecretFiles {
  patterns: string[];
  source: SecretFilesSource;
  /** `sessions.session_id` of the session whose snapshot gave the default list. */
  fromSessionId?: string;
}

/**
 * The `Read(...)` rule strings of a snapshot's `denyReadRules` value, de-duplicated, in order.
 * `projectOnly` keeps only the `project` entries (what a viewer other than the owner may see:
 * `user` / `local` entries are personal).
 */
export function readRulesOfDenyField(
  value: unknown,
  projectOnly = false,
): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    if (
      projectOnly &&
      (entry as Record<string, unknown>)['source'] !== 'project'
    ) {
      continue;
    }
    const rule = (entry as Record<string, unknown>)['rule'];
    if (typeof rule !== 'string') continue;
    const trimmed = rule.trim();
    if (!/^Read\(.*\)$/s.test(trimmed)) continue;
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

export async function resolveRepoSecretFiles(
  db: DrizzleDb,
  userId: number,
  repoUrl: string,
  opts: { projectOnly?: boolean } = {},
): Promise<RepoSecretFiles> {
  const custom = (
    await db.execute(sql`
      SELECT patterns FROM repo_secret_files
       WHERE user_id = ${userId} AND repo_url = ${repoUrl}
    `)
  ).rows[0] as { patterns: string[] | null } | undefined;
  if (custom) return { patterns: custom.patterns ?? [], source: 'custom' };

  const deny = (
    await db.execute(sql`
      SELECT hs.body -> 'denyReadRules' AS rules, s.session_id
        FROM repositories r
        JOIN log_repositories lr ON lr.repo_id = r.id
        JOIN logs l ON l.id = lr.log_id AND l.log_type = 'artisyn'
        JOIN sessions s ON s.id = l.session_id
        JOIN harness_snapshots hs
          ON hs.user_id = r.user_id AND hs.snapshot_id = s.harness_snapshot_id
       WHERE r.user_id = ${userId} AND r.repo_url = ${repoUrl}
         AND jsonb_typeof(hs.body -> 'denyReadRules') = 'array'
       ORDER BY hs.created_at DESC, hs.id DESC
       LIMIT 1
    `)
  ).rows[0] as { rules: unknown; session_id: string } | undefined;
  if (deny) {
    return {
      patterns: readRulesOfDenyField(deny.rules, opts.projectOnly === true),
      source: 'deny-rules',
      fromSessionId: deny.session_id,
    };
  }
  return { patterns: [], source: 'none' };
}
