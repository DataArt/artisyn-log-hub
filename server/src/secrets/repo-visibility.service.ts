import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  type ProbeResponse,
  type ProbeResult,
  nextCheckDelayMinutes,
  visibilityFromResponse,
  visibilityProbeTarget,
} from './repo-visibility';

const TICK_NAME = 'repo-visibility-tick';

/** Pause between two drain passes. */
export const REPO_VISIBILITY_INTERVAL_MS = 60_000;
/** Repositories checked per pass, one after another (a handful, never a burst). */
export const REPO_VISIBILITY_BATCH = 3;
/** Timeout of one anonymous request (the same call takes ~2 s on a slow board). */
export const REPO_VISIBILITY_TIMEOUT_MS = 15_000;
/** No check in the first minutes after start-up, when the machine is busiest. */
export const REPO_VISIBILITY_STARTUP_DELAY_MS = 120_000;
/** A claimed repository is not claimed again for this long while its check runs. */
export const REPO_VISIBILITY_CLAIM_MINUTES = 10;

/** `SECRET_REPO_VISIBILITY_CHECK=off` turns the outbound check off (default on). */
export function repoVisibilityCheckEnabled(): boolean {
  const v = (process.env.SECRET_REPO_VISIBILITY_CHECK ?? '')
    .trim()
    .toLowerCase();
  return !['off', 'false', '0', 'no'].includes(v);
}

/** One anonymous GET: no credentials, no cookies, no redirect following, a short timeout. */
async function anonymousGet(endpoint: string): Promise<ProbeResponse> {
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'log-hub-repo-visibility-check',
      },
      signal: AbortSignal.timeout(REPO_VISIBILITY_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      return { status: res.status };
    }
    const body: unknown = await res.json().catch(() => undefined);
    return { status: 200, body };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return {
      error:
        name === 'TimeoutError' || name === 'AbortError'
          ? 'timeout'
          : 'offline',
    };
  }
}

/**
 * The one outbound request the server makes (owner-approved exception to offline-first, KB
 * `secret-audit.md` › Repository visibility): whether a repository on github.com, gitlab.com or
 * bitbucket.org is public, asked anonymously from the host's public API. Background only, never
 * on the request path: from {@link REPO_VISIBILITY_STARTUP_DELAY_MS} after start-up, every
 * {@link REPO_VISIBILITY_INTERVAL_MS} a pass claims up to {@link REPO_VISIBILITY_BATCH} repositories
 * that are due and checks them one by one ({@link REPO_VISIBILITY_TIMEOUT_MS} timeout). A definite
 * answer is re-checked after 24 h; a failure is retried after 10 min, 1 h, 6 h, then 24 h
 * (`nextCheckDelayMinutes`). A failure is an `unknown` answer
 * with its reason, never an error; nothing but the reason class is logged, never a body.
 */
@Injectable()
export class RepoVisibilityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RepoVisibilityService.name);
  private running = false;
  private readonly startedAt = Date.now();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  onModuleInit(): void {
    if (!repoVisibilityCheckEnabled()) return;
    const interval = setInterval(() => {
      void this.pass();
    }, REPO_VISIBILITY_INTERVAL_MS);
    this.schedulerRegistry.addInterval(TICK_NAME, interval);
  }

  onModuleDestroy(): void {
    if (this.schedulerRegistry.doesExist('interval', TICK_NAME)) {
      this.schedulerRegistry.deleteInterval(TICK_NAME);
    }
  }

  /** Claims a few repositories due for a check and checks them; never throws. */
  async pass(): Promise<void> {
    if (this.running) return;
    if (Date.now() - this.startedAt < REPO_VISIBILITY_STARTUP_DELAY_MS) return;
    this.running = true;
    try {
      const due = await this.claimDue();
      for (const { repoUrl, failures } of due) {
        const result = await this.check(repoUrl);
        const nextFailures = result.visibility === 'unknown' ? failures + 1 : 0;
        const delay = nextCheckDelayMinutes(result.visibility, nextFailures);
        await this.db.execute(sql`
          UPDATE repo_visibility_probes
             SET visibility = ${result.visibility}, reason = ${result.reason}, checked_at = now(),
                 failures = ${nextFailures},
                 next_check_at = now() + make_interval(mins => ${delay})
           WHERE repo_url = ${repoUrl}`);
      }
    } catch (err) {
      this.logger.warn(
        `repo visibility pass skipped: ${err instanceof Error ? err.name : typeof err}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async check(repoUrl: string): Promise<ProbeResult> {
    const target = visibilityProbeTarget(repoUrl);
    if (target === null) return { visibility: 'unknown', reason: 'unexpected' };
    const result = visibilityFromResponse(
      target.host,
      await anonymousGet(target.endpoint),
    );
    if (result.visibility === 'unknown') {
      this.logger.debug(
        `repo visibility unknown (${target.host}): ${result.reason}`,
      );
    }
    return result;
  }

  /**
   * Repositories on the three hosts with no answer yet or whose `next_check_at` has passed. A NULL
   * `next_check_at` (rows written before migration 0106) means due now for an `unknown` answer and
   * 24 h after `checked_at` for a definite one, so an upgrade never strands a failed check for a day.
   * Rows are claimed by moving `next_check_at` {@link REPO_VISIBILITY_CLAIM_MINUTES}
   * ahead (a new row starts as `unknown` / `pending`), so two workers never check the same one.
   */
  private async claimDue(): Promise<{ repoUrl: string; failures: number }[]> {
    const rows = await this.db.execute(sql`
      WITH due AS (
        SELECT DISTINCT r.repo_url
          FROM repositories r
          LEFT JOIN repo_visibility_probes p ON p.repo_url = r.repo_url
         WHERE (r.repo_url LIKE 'https://github.com/%'
             OR r.repo_url LIKE 'https://gitlab.com/%'
             OR r.repo_url LIKE 'https://bitbucket.org/%')
           AND (p.repo_url IS NULL
             OR coalesce(p.next_check_at,
                         CASE WHEN p.visibility = 'unknown' THEN p.checked_at
                              ELSE p.checked_at + interval '24 hours' END) <= now())
         ORDER BY r.repo_url
         LIMIT ${REPO_VISIBILITY_BATCH}
      )
      INSERT INTO repo_visibility_probes (repo_url, visibility, reason, checked_at, next_check_at)
      SELECT repo_url, 'unknown', 'pending', now(),
             now() + make_interval(mins => ${REPO_VISIBILITY_CLAIM_MINUTES}) FROM due
      ON CONFLICT (repo_url) DO UPDATE
        SET next_check_at = now() + make_interval(mins => ${REPO_VISIBILITY_CLAIM_MINUTES})
        WHERE coalesce(repo_visibility_probes.next_check_at,
                       CASE WHEN repo_visibility_probes.visibility = 'unknown'
                            THEN repo_visibility_probes.checked_at
                            ELSE repo_visibility_probes.checked_at + interval '24 hours' END) <= now()
      RETURNING repo_url, failures`);
    return (rows.rows as { repo_url: string; failures: number | string }[]).map(
      (r) => ({ repoUrl: r.repo_url, failures: Number(r.failures) }),
    );
  }
}
