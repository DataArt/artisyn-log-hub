/**
 * Admin view of the background secret scan (KB `secret-audit.md` › Admin status):
 * `GET /api/v1/admin/secret-scan`, the Secret scan card on Admin › System.
 *
 * Counts only. The admin role grants no session-data access, so nothing here names a user, a
 * session, a repository, a rule hit or a mask: transcript totals, the queue, failing
 * transcripts by error class, finding totals and the last scan time.
 */
import { Controller, Get, Inject, Injectable, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  resolveSecretScanBatch,
  resolveSecretScanIntervalMs,
} from './secret-scan.constants';
import { SECRET_RULE_SET_VERSION } from './secret-types';

export interface SecretScanAdminStatus {
  ruleSetVersion: number;
  intervalMs: number;
  batch: number;
  transcripts: {
    /** `claude` / `claude-subagent` logs of sessions that are not deleted. */
    total: number;
    /** Scanned and up to date (not pending). */
    scanned: number;
    /** Queued for a scan (first scan, appended lines or a config change). */
    pending: number;
    /** No scan state yet: the start-up backfill has not reached them. */
    notQueued: number;
    /** Pending with at least one failed attempt (retried with backoff, never dropped). */
    failing: number;
  };
  findings: { total: number; sessions: number };
  lastScannedAt: string | null;
  errors: { errorClass: string; transcripts: number }[];
}

function num(value: unknown): number {
  return Number(value ?? 0);
}

@Injectable()
export class SecretScanAdminService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async getStatus(): Promise<SecretScanAdminStatus> {
    const [counts, findings, errors] = await Promise.all([
      this.db.execute(sql`
        SELECT count(*) AS total,
               count(st.log_id) FILTER (WHERE NOT st.pending) AS scanned,
               count(st.log_id) FILTER (WHERE st.pending) AS pending,
               count(*) FILTER (WHERE st.log_id IS NULL) AS not_queued,
               count(st.log_id) FILTER (WHERE st.pending AND st.attempts > 0) AS failing,
               max(st.scanned_at)::text AS last_scanned_at
          FROM logs l
          JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
          LEFT JOIN secret_scan_state st ON st.log_id = l.id
         WHERE l.log_type IN ('claude', 'claude-subagent')
      `),
      this.db.execute(sql`
        SELECT count(*) AS total, count(DISTINCT session_id) AS sessions
          FROM secret_findings
      `),
      this.db.execute(sql`
        SELECT last_error AS error_class, count(*) AS transcripts
          FROM secret_scan_state
         WHERE pending AND attempts > 0 AND last_error IS NOT NULL
         GROUP BY last_error
         ORDER BY count(*) DESC, last_error
      `),
    ]);
    const c = counts.rows[0];
    const f = findings.rows[0];
    return {
      ruleSetVersion: SECRET_RULE_SET_VERSION,
      intervalMs: resolveSecretScanIntervalMs(),
      batch: resolveSecretScanBatch(),
      transcripts: {
        total: num(c.total),
        scanned: num(c.scanned),
        pending: num(c.pending),
        notQueued: num(c.not_queued),
        failing: num(c.failing),
      },
      findings: { total: num(f.total), sessions: num(f.sessions) },
      lastScannedAt:
        typeof c.last_scanned_at === 'string'
          ? new Date(c.last_scanned_at).toISOString()
          : null,
      errors: (
        errors.rows as { error_class: string; transcripts: unknown }[]
      ).map((r) => ({
        errorClass: r.error_class,
        transcripts: num(r.transcripts),
      })),
    };
  }
}

/** Admin-only, like the rest of `/api/v1/admin` (403 for a non-admin). */
@Controller('api/v1/admin')
@UseGuards(SessionAuthGuard, AdminGuard)
export class SecretScanAdminController {
  constructor(private readonly status: SecretScanAdminService) {}

  @Get('secret-scan')
  getSecretScanStatus(): Promise<SecretScanAdminStatus> {
    return this.status.getStatus();
  }
}
