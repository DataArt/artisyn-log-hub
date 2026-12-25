import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { loadFilteredLinkIds } from '../logs/session-rules/session-rules.sql';
import { isoOrNull } from './secret-audit-rows';
import {
  TRANSCRIPT_LOG_TYPES_SQL,
  findingOkSql,
  teamTreeCte,
  textArraySql,
} from './secret-audit.sql';
import type {
  TeamPatternTestResponse,
  TeamSecretAggregatesResponse,
  TeamSecretPatternRow,
  TeamSecretPatternSet,
  TeamSecretPatternsResponse,
} from './secret-audit.types';
import { bumpTeamSecretPatternVersion } from './secret-scan-state.sql';
import { SecretScanService } from './secret-scan.service';
import type { SecretSeverity } from './secret-types';
import {
  TEAM_PATTERN_MAX_LENGTH,
  validateTeamPattern,
  type TeamPatternError,
  type TeamPatternExampleResult,
  type TeamPatternInput,
} from './team-patterns';

/** Longest pattern name (`team_secret_patterns.name`). */
export const TEAM_PATTERN_NAME_MAX = 120;
/** Most examples per list, and the longest example (breakage guards far above honest use). */
export const TEAM_PATTERN_MAX_EXAMPLES = 50;
export const TEAM_PATTERN_EXAMPLE_MAX_LENGTH = 2000;

const SEVERITIES: readonly SecretSeverity[] = [
  'critical',
  'high',
  'medium',
  'low',
  'info',
];

export interface TeamPatternBody extends TeamPatternInput {
  name: string;
  severity: SecretSeverity;
  examplesMatch: string[];
  examplesNoMatch: string[];
}

function stringList(
  value: unknown,
  field: string,
  required: boolean,
): string[] {
  if (value === undefined || value === null) {
    if (required)
      throw new BadRequestException(`${field} must be an array of strings`);
    return [];
  }
  if (
    !Array.isArray(value) ||
    value.length > TEAM_PATTERN_MAX_EXAMPLES ||
    value.some(
      (v) =>
        typeof v !== 'string' || v.length > TEAM_PATTERN_EXAMPLE_MAX_LENGTH,
    )
  ) {
    throw new BadRequestException(
      `${field} must be an array of at most ${TEAM_PATTERN_MAX_EXAMPLES} strings of at most ${TEAM_PATTERN_EXAMPLE_MAX_LENGTH} characters`,
    );
  }
  return value as string[];
}

/** Parses a pattern body (shape only; the regex itself is checked by `validateTeamPattern`). */
export function parseTeamPatternBody(body: unknown): TeamPatternBody {
  const rec =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const name = typeof rec['name'] === 'string' ? rec['name'].trim() : '';
  if (name.length === 0 || name.length > TEAM_PATTERN_NAME_MAX) {
    throw new BadRequestException(
      `name must be a non-empty string of at most ${TEAM_PATTERN_NAME_MAX} characters`,
    );
  }
  const regex = rec['regex'];
  if (typeof regex !== 'string') {
    throw new BadRequestException('regex must be a string');
  }
  const severity = rec['severity'];
  if (
    typeof severity !== 'string' ||
    !(SEVERITIES as readonly string[]).includes(severity)
  ) {
    throw new BadRequestException(
      `severity must be one of ${SEVERITIES.join(', ')}`,
    );
  }
  return {
    name,
    regex,
    severity: severity as SecretSeverity,
    examplesMatch: stringList(rec['examplesMatch'], 'examplesMatch', true),
    examplesNoMatch: stringList(
      rec['examplesNoMatch'],
      'examplesNoMatch',
      false,
    ),
  };
}

/**
 * 400 of a pattern that fails the save check: `{ message, error, results }` (the global
 * exception filter passes `results` through; they carry masks, never values).
 */
export function patternRejected(
  error: TeamPatternError | 'duplicate-name',
  results: TeamPatternExampleResult[],
): BadRequestException {
  return new BadRequestException({
    message: `Secret pattern rejected: ${error}`,
    error,
    results,
  });
}

export function patternNotFound(): NotFoundException {
  return new NotFoundException('Pattern not found');
}

/** Whether saving `input` would leave the pattern as it is; a save re-enables a disabled one. */
export function isSamePattern(
  pattern: TeamSecretPatternRow,
  input: TeamPatternBody,
): boolean {
  const sameList = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((text, i) => text === b[i]);
  return (
    pattern.disabledReason === null &&
    pattern.name === input.name &&
    pattern.regex === input.regex &&
    pattern.severity === input.severity &&
    sameList(pattern.examplesMatch, input.examplesMatch) &&
    sameList(pattern.examplesNoMatch, input.examplesNoMatch)
  );
}

/** The save check of a team or repository pattern; 400 `{ error, results }` when it fails. */
export function checkSecretPatternOrThrow(input: TeamPatternBody): void {
  if (input.regex.length > TEAM_PATTERN_MAX_LENGTH) {
    throw patternRejected('too-long', []);
  }
  const result = validateTeamPattern(input);
  if (!result.ok) {
    throw patternRejected(result.error ?? 'example-failed', result.results);
  }
}

/** Dry run of the save check: safety check plus every example; saves nothing. */
export function testSecretPattern(body: unknown): TeamPatternTestResponse {
  const input = parseTeamPatternBody(body);
  const result = validateTeamPattern(input);
  return result.error === undefined
    ? { ok: result.ok, results: result.results }
    : { ok: result.ok, error: result.error, results: result.results };
}

/**
 * Team routes of the secret audit (KB `secret-audit.md` › API): aggregates (members of a
 * `transparent` team; the owner and managers in both modes, also per person) and the team's
 * secret patterns.
 * Membership / ownership is checked by `TeamAccessGuard` / `SecretPatternOwnerGuard`.
 */
@Injectable()
export class SecretTeamService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly secretScan: SecretScanService,
  ) {}

  /**
   * Aggregates over the current members' findings in the team's repositories, without the sessions
   * that the links' session rules hide: per rule and source, and per person. `canSeeTeam` is the
   * owner or a manager (the co-owners, 2026-12-09): they get both, in either access mode. Any
   * other member gets the aggregates of a `transparent` team only, and 404 in a `restricted` one.
   */
  async aggregates(
    teamId: number,
    accessMode: string,
    canSeeTeam: boolean,
  ): Promise<TeamSecretAggregatesResponse> {
    if (accessMode !== 'transparent' && !canSeeTeam) {
      throw new NotFoundException('Team not found');
    }
    const filteredLinkIds = await loadFilteredLinkIds(this.db, teamId);
    const findingsCte = sql`WITH RECURSIVE ${teamTreeCte(teamId, filteredLinkIds)},
    tf AS (
      SELECT f.user_id, f.rule_id, f.source, f.fingerprint,
             ${findingOkSql(sql`m.repo_url = ANY(t.urls)`)} AS ok
        FROM secret_findings f
        JOIN team_tree t ON t.id = f.session_id AND t.user_id = f.user_id
    )`;
    const rows = (
      await this.db.execute(sql`
        ${findingsCte}
        SELECT rule_id, source, count(*) AS findings,
               count(DISTINCT fingerprint) AS distinct_secrets,
               count(*) FILTER (WHERE ok) AS marked_ok,
               count(DISTINCT user_id) AS people
          FROM tf
         GROUP BY rule_id, source
         ORDER BY count(*) DESC, rule_id, source
      `)
    ).rows as {
      rule_id: string;
      source: string;
      findings: string | number;
      distinct_secrets: string | number;
      marked_ok: string | number;
      people: string | number;
    }[];
    const out: TeamSecretAggregatesResponse = {
      rows: rows.map((r) => ({
        ruleId: r.rule_id,
        source: r.source,
        findings: Number(r.findings),
        distinctSecrets: Number(r.distinct_secrets),
        markedOk: Number(r.marked_ok),
        people: Number(r.people),
      })),
    };
    if (!canSeeTeam) return out;
    const people = (
      await this.db.execute(sql`
        ${findingsCte}
        SELECT tm.user_id, COALESCE(u.display_name, u.email) AS display_name,
               count(tf.rule_id) AS findings,
               count(DISTINCT tf.fingerprint) AS distinct_secrets,
               count(tf.rule_id) FILTER (WHERE tf.ok) AS marked_ok
          FROM team_members tm
          JOIN users u ON u.id = tm.user_id
          LEFT JOIN tf ON tf.user_id = tm.user_id
         WHERE tm.team_id = ${teamId}
         GROUP BY tm.user_id, u.display_name, u.email
         ORDER BY tm.user_id
      `)
    ).rows as {
      user_id: number | string;
      display_name: string;
      findings: string | number;
      distinct_secrets: string | number;
      marked_ok: string | number;
    }[];
    out.perPerson = people.map((p) => ({
      userId: Number(p.user_id),
      displayName: p.display_name,
      findings: Number(p.findings),
      distinctSecrets: Number(p.distinct_secrets),
      markedOk: Number(p.marked_ok),
    }));
    return out;
  }

  async listPatterns(teamId: number): Promise<TeamSecretPatternsResponse> {
    const filteredLinkIds = await loadFilteredLinkIds(this.db, teamId);
    const rescan = (
      await this.db.execute(sql`
        WITH RECURSIVE ${teamTreeCte(teamId, filteredLinkIds)}
        SELECT count(*) AS total, count(*) FILTER (WHERE NOT st.pending) AS done
          FROM team_tree t
          JOIN logs l ON l.session_id = t.id AND l.log_type IN ${TRANSCRIPT_LOG_TYPES_SQL}
          JOIN secret_scan_state st ON st.log_id = l.id
      `)
    ).rows[0] as { total: string | number; done: string | number } | undefined;
    return {
      ...(await this.loadPatternSet(teamId)),
      rescan: {
        done: Number(rescan?.done ?? 0),
        total: Number(rescan?.total ?? 0),
      },
    };
  }

  /** The team's patterns without the scan progress, which is read from the members' sessions. */
  async loadPatternSet(teamId: number): Promise<TeamSecretPatternSet> {
    const version = (
      await this.db.execute(sql`
        SELECT version FROM team_secret_pattern_versions WHERE team_id = ${teamId}
      `)
    ).rows[0] as { version: number | string } | undefined;
    const patterns = (
      await this.db.execute(sql`
        SELECT id, name, regex, severity, examples_match, examples_no_match,
               disabled_reason, updated_at
          FROM team_secret_patterns
         WHERE team_id = ${teamId}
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
    return {
      version: Number(version?.version ?? 0),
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
    };
  }

  /** Dry run of the save check: safety check plus every example; saves nothing. */
  testPattern(body: unknown): TeamPatternTestResponse {
    return testSecretPattern(body);
  }

  /** The save check; 400 `{ error, results }` when it fails. */
  private checkOrThrow(input: TeamPatternBody): void {
    checkSecretPatternOrThrow(input);
  }

  private async assertNameFree(
    tx: DrizzleDb,
    teamId: number,
    name: string,
    exceptId: number | null,
  ): Promise<void> {
    const clash = await tx.execute(sql`
      SELECT 1 FROM team_secret_patterns
       WHERE team_id = ${teamId} AND name = ${name}
         ${exceptId === null ? sql`` : sql`AND id <> ${exceptId}`}
       LIMIT 1
    `);
    if (clash.rows.length > 0) {
      throw patternRejected('duplicate-name', []);
    }
  }

  /** `userId` is null for a pattern without a human author. */
  async createPattern(
    teamId: number,
    userId: number | null,
    body: unknown,
  ): Promise<{ id: number; version: number }> {
    const input = parseTeamPatternBody(body);
    this.checkOrThrow(input);
    const result = await this.db.transaction(async (tx) => {
      await this.assertNameFree(tx, teamId, input.name, null);
      const row = (
        await tx.execute(sql`
          INSERT INTO team_secret_patterns
            (team_id, name, regex, severity, examples_match, examples_no_match, created_by)
          VALUES (${teamId}, ${input.name}, ${input.regex}, ${input.severity},
                  ${textArraySql(input.examplesMatch)}, ${textArraySql(input.examplesNoMatch)},
                  ${userId})
          RETURNING id
        `)
      ).rows[0] as { id: number | string };
      const version = await bumpTeamSecretPatternVersion(tx, teamId);
      return { id: Number(row.id), version };
    });
    await this.secretScan.invalidateTeam(teamId);
    return result;
  }

  async updatePattern(
    teamId: number,
    patternId: number,
    body: unknown,
  ): Promise<{ id: number; version: number }> {
    const input = parseTeamPatternBody(body);
    const exists = await this.db.execute(sql`
      SELECT 1 FROM team_secret_patterns WHERE id = ${patternId} AND team_id = ${teamId}
    `);
    if (exists.rows.length === 0) throw patternNotFound();
    this.checkOrThrow(input);
    const result = await this.db.transaction(async (tx) => {
      await this.assertNameFree(tx, teamId, input.name, patternId);
      const updated = await tx.execute(sql`
        UPDATE team_secret_patterns
           SET name = ${input.name}, regex = ${input.regex}, severity = ${input.severity},
               examples_match = ${textArraySql(input.examplesMatch)},
               examples_no_match = ${textArraySql(input.examplesNoMatch)},
               disabled_reason = NULL, updated_at = now()
         WHERE id = ${patternId} AND team_id = ${teamId}
      `);
      if ((updated.rowCount ?? 0) === 0) throw patternNotFound();
      const version = await bumpTeamSecretPatternVersion(tx, teamId);
      return { id: patternId, version };
    });
    await this.secretScan.invalidateTeam(teamId);
    return result;
  }

  async deletePattern(teamId: number, patternId: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const deleted = await tx.execute(sql`
        DELETE FROM team_secret_patterns WHERE id = ${patternId} AND team_id = ${teamId}
      `);
      if ((deleted.rowCount ?? 0) === 0) throw patternNotFound();
      await bumpTeamSecretPatternVersion(tx, teamId);
    });
    await this.secretScan.invalidateTeam(teamId);
  }
}
