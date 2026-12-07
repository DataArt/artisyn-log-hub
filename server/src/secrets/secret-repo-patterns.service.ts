import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import type { RepositoryRow } from '../logs/repositories.service';
import { isoOrNull } from './secret-audit-rows';
import { textArraySql } from './secret-audit.sql';
import type {
  InheritedTeamPatternRow,
  RepoSecretPatternsResponse,
} from './secret-audit.types';
import { SecretScanService } from './secret-scan.service';
import {
  checkSecretPatternOrThrow,
  parseTeamPatternBody,
  patternNotFound,
  patternRejected,
} from './secret-team.service';

/**
 * A repository's own secret patterns (2026-12-08 secret-settings-layout; KB `secret-audit.md`):
 * regex key formats keyed like the secret-file list by `(repo owner, repo URL)`, with the team
 * patterns' save check, severity and time limit. They apply to the owner's transcripts linked to
 * the repository URL, inside or outside a team. Only a regex is stored, never a secret value.
 * Writes are owner-only (the controller resolves the repository without a team).
 */
@Injectable()
export class SecretRepoPatternsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly secretScan: SecretScanService,
  ) {}

  async list(
    userId: number,
    repo: RepositoryRow,
  ): Promise<RepoSecretPatternsResponse> {
    const patterns = (
      await this.db.execute(sql`
        SELECT id, name, regex, severity, examples_match, examples_no_match,
               disabled_reason, updated_at
          FROM repo_secret_patterns
         WHERE user_id = ${repo.userId} AND repo_url = ${repo.repoUrl}
         ORDER BY id
      `)
    ).rows as {
      id: number | string;
      name: string;
      regex: string;
      severity: string;
      examples_match: string[] | null;
      examples_no_match: string[] | null;
      disabled_reason: string | null;
      updated_at: Date | string;
    }[];
    // The teams whose patterns the scan runs on this repository's transcripts: teams that hold
    // the URL and whose current members include the repository owner (`loadTranscriptScanConfig`).
    const team = (
      await this.db.execute(sql`
        SELECT t.id AS team_id, t.name AS team_name, p.name, p.regex, p.severity,
               p.disabled_reason
          FROM team_repositories tr
          JOIN team_members tm ON tm.team_id = tr.team_id AND tm.user_id = ${repo.userId}
          JOIN teams t ON t.id = tr.team_id
          JOIN team_secret_patterns p ON p.team_id = tr.team_id
         WHERE tr.repo_url = ${repo.repoUrl}
         ORDER BY t.id, p.id
      `)
    ).rows as {
      team_id: number | string;
      team_name: string;
      name: string;
      regex: string;
      severity: string;
      disabled_reason: string | null;
    }[];
    const teamPatterns: InheritedTeamPatternRow[] = team.map((p) => ({
      teamId: Number(p.team_id),
      teamName: p.team_name,
      name: p.name,
      regex: p.regex,
      severity: p.severity,
      disabledReason: p.disabled_reason,
    }));
    return {
      canEdit: repo.userId === userId,
      patterns: patterns.map((p) => ({
        id: Number(p.id),
        name: p.name,
        regex: p.regex,
        severity: p.severity,
        examplesMatch: p.examples_match ?? [],
        examplesNoMatch: p.examples_no_match ?? [],
        disabledReason: p.disabled_reason,
        updatedAt: isoOrNull(p.updated_at) ?? '',
      })),
      teamPatterns,
    };
  }

  private async assertNameFree(
    repo: RepositoryRow,
    name: string,
    exceptId: number | null,
  ): Promise<void> {
    const clash = await this.db.execute(sql`
      SELECT 1 FROM repo_secret_patterns
       WHERE user_id = ${repo.userId} AND repo_url = ${repo.repoUrl} AND name = ${name}
         ${exceptId === null ? sql`` : sql`AND id <> ${exceptId}`}
       LIMIT 1
    `);
    if (clash.rows.length > 0) throw patternRejected('duplicate-name', []);
  }

  async create(repo: RepositoryRow, body: unknown): Promise<{ id: number }> {
    const input = parseTeamPatternBody(body);
    checkSecretPatternOrThrow(input);
    await this.assertNameFree(repo, input.name, null);
    const row = (
      await this.db.execute(sql`
        INSERT INTO repo_secret_patterns
          (user_id, repo_url, name, regex, severity, examples_match, examples_no_match)
        VALUES (${repo.userId}, ${repo.repoUrl}, ${input.name}, ${input.regex},
                ${input.severity}, ${textArraySql(input.examplesMatch)},
                ${textArraySql(input.examplesNoMatch)})
        RETURNING id
      `)
    ).rows[0] as { id: number | string };
    await this.secretScan.invalidateRepoSecretFiles(repo.userId, repo.repoUrl);
    return { id: Number(row.id) };
  }

  async update(
    repo: RepositoryRow,
    patternId: number,
    body: unknown,
  ): Promise<{ id: number }> {
    const input = parseTeamPatternBody(body);
    const exists = await this.db.execute(sql`
      SELECT 1 FROM repo_secret_patterns
       WHERE id = ${patternId} AND user_id = ${repo.userId} AND repo_url = ${repo.repoUrl}
    `);
    if (exists.rows.length === 0) throw patternNotFound();
    checkSecretPatternOrThrow(input);
    await this.assertNameFree(repo, input.name, patternId);
    const updated = await this.db.execute(sql`
      UPDATE repo_secret_patterns
         SET name = ${input.name}, regex = ${input.regex}, severity = ${input.severity},
             examples_match = ${textArraySql(input.examplesMatch)},
             examples_no_match = ${textArraySql(input.examplesNoMatch)},
             disabled_reason = NULL, updated_at = now()
       WHERE id = ${patternId} AND user_id = ${repo.userId} AND repo_url = ${repo.repoUrl}
    `);
    if ((updated.rowCount ?? 0) === 0) throw patternNotFound();
    await this.secretScan.invalidateRepoSecretFiles(repo.userId, repo.repoUrl);
    return { id: patternId };
  }

  async remove(repo: RepositoryRow, patternId: number): Promise<void> {
    const deleted = await this.db.execute(sql`
      DELETE FROM repo_secret_patterns
       WHERE id = ${patternId} AND user_id = ${repo.userId} AND repo_url = ${repo.repoUrl}
    `);
    if ((deleted.rowCount ?? 0) === 0) throw patternNotFound();
    await this.secretScan.invalidateRepoSecretFiles(repo.userId, repo.repoUrl);
  }
}
