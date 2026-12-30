import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { RebuildGovernor } from '../common/load-governor/rebuild-governor';
import { afterCommit } from '../database/ambient-transaction';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { LogBodyReader } from '../logs/body-blocks/log-body-reader';
import { secretFindings } from '../database/schema';
import {
  computeScanConfigKey,
  createScanPatterns,
  loadTranscriptScanConfig,
  type ScanPatterns,
} from './secret-scan-config';
import {
  scanTranscriptLines,
  type ScanTranscriptResult,
} from './secret-scan-findings';
import {
  SECRET_FINDINGS_INSERT_CHUNK,
  SECRET_SCAN_BACKFILL_FACTOR,
  SECRET_SCAN_LEASE_SECONDS,
  resolveSecretScanBatch,
  resolveSecretScanIntervalMs,
  secretScanRetryDelaySeconds,
} from './secret-scan.constants';
import {
  bumpTeamSecretPatternVersion,
  invalidateRepoSecretFilesScan,
  invalidateTeamMemberSecretScan,
  invalidateTeamRepoSecretScan,
  invalidateTeamSecretScan,
} from './secret-scan-state.sql';
import { resolveSecretFpKey, type SecretFpKey } from './secret-fp-key';
import { SECRET_RULE_SET_VERSION } from './secret-types';
import { TEAM_PATTERN_TIME_LIMIT_REASON } from './team-patterns';
import type { OpenToolUse, OpenToolUseMap } from './transcript-fields';

const TICK_INTERVAL_NAME = 'secret-scan-tick';

/** One claimed `secret_scan_state` row. */
interface ClaimedRow {
  logId: number;
  sessionRowId: number;
  /** `lease_until` as Postgres printed it: the claim token the result write checks. */
  lease: string;
  configKey: string | null;
  linesScanned: number;
  openToolUses: OpenToolUseMap;
  hasGitStatus: boolean;
  attempts: number;
}

type ScanOutcome = 'scanned' | 'lost-lease' | 'gone';

/** What a scan of one or more blocks adds to the stored findings and state. */
interface ScannedPart {
  result: ScanTranscriptResult;
  /** The part starts a full scan: the stored findings and state are replaced. */
  isFirstOfFull: boolean;
  /** Lines of the body scanned so far. */
  linesScanned: number;
  /** The body has no more lines: the transcript is done. */
  isLast: boolean;
  bodyRev: string | null;
  configKey: string;
  fpKeyId: string;
  /** Patterns that hit the time limit in this part. */
  timedOutTeamPatterns: ReadonlySet<number>;
  timedOutRepoPatterns: ReadonlySet<number>;
}

/** `restarted`: a pattern was disabled, so the transcript is scanned again without it. */
type WriteOutcome = 'written' | 'restarted' | 'lost-lease';

/** The error class only: a message may echo query parameters or text near a value. */
export function errorClassOf(err: unknown): string {
  if (err instanceof Error) {
    const name = err.constructor?.name || err.name;
    return (name || 'Error').slice(0, 80);
  }
  return typeof err;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The stored `open_tool_uses` jsonb as a map, dropping anything malformed. */
export function asOpenToolUseMap(value: unknown): OpenToolUseMap {
  const out: OpenToolUseMap = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return out;
  }
  for (const [id, raw] of Object.entries(value)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const rec = raw as Record<string, unknown>;
    const name = str(rec['name']);
    if (name === undefined) continue;
    const entry: OpenToolUse = { name };
    const mcpServer = str(rec['mcpServer']);
    const filePath = str(rec['filePath']);
    const command = str(rec['command']);
    if (mcpServer !== undefined) entry.mcpServer = mcpServer;
    if (filePath !== undefined) entry.filePath = filePath;
    if (command !== undefined) entry.command = command;
    out[id] = entry;
  }
  return out;
}

/**
 * Background secret scan of `claude` / `claude-subagent` transcripts (KB `secret-audit.md`).
 * Ingest and import only mark a transcript's `secret_scan_state` row pending in their own
 * transaction; this service does the scanning. Two triggers, one drain, as
 * `ToolUsageRebuildService`: an interval every `SECRET_SCAN_INTERVAL_MS` (default 30 000) and
 * {@link notify}, the post-commit nudge.
 *
 * A drain:
 * 1. the backfill, only in the first passes after start: walks the transcript `logs` rows in id
 *    batches and inserts the missing state rows, and marks pending the rows scanned with another
 *    rule-set version / fingerprint key or whose `logs.body_rev` differs from `scanned_body_rev`
 *    (a body written by a path other than ingest; those restart from line 0);
 * 2. scan passes: `admit()`, then claim up to `SECRET_SCAN_BATCH` pending rows with
 *    `FOR UPDATE SKIP LOCKED` and a lease, then scan them one body at a time and each body block
 *    by block. A transcript whose `config_key` changed or whose `lines_scanned` is 0 is scanned
 *    in full (its findings are deleted and inserted again); otherwise only the lines from
 *    `lines_scanned` on are scanned. The findings and the state after each block are written in one
 *    transaction, and only while the claimed lease is still in place: an ingest or an
 *    invalidation during the scan clears it, the block's result is dropped and the transcript is
 *    claimed again. Every written block renews the lease; the row stays `pending` until its last
 *    block, so a scan that was cut off goes on after the last written block. Passes repeat while a
 *    pass claims a full batch; an empty claim reports idle to the governor.
 *
 * A failing transcript keeps `pending`, gets `attempts + 1`, its error class in `last_error` and a
 * lease that doubles as the retry backoff; it is retried forever, never dropped. No network
 * request is made and no value is ever logged.
 */
@Injectable()
export class SecretScanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SecretScanService.name);
  private inFlight: Promise<void> | null = null;
  private rerunRequested = false;
  private stopped = false;
  private backfillDone = false;
  private backfillCursor = 0;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly governor: RebuildGovernor,
    private readonly bodyReader: LogBodyReader,
  ) {}

  onModuleInit(): void {
    const interval = setInterval(() => {
      if (this.inFlight !== null) return;
      this.start();
    }, resolveSecretScanIntervalMs());
    this.schedulerRegistry.addInterval(TICK_INTERVAL_NAME, interval);
    // The backfill starts right away, not at the first tick (never blocking start-up).
    this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.schedulerRegistry.doesExist('interval', TICK_INTERVAL_NAME)) {
      this.schedulerRegistry.deleteInterval(TICK_INTERVAL_NAME);
    }
    if (this.inFlight !== null) {
      await this.inFlight.catch(() => undefined);
    }
  }

  /**
   * Post-commit nudge: drains now, or right after the running drain; inside an ambient
   * transaction, once it is committed. Never throws and never blocks the caller.
   */
  notify(): void {
    void afterCommit(() => this.nudge());
  }

  private nudge(): void {
    if (this.stopped) return;
    if (this.inFlight !== null) {
      this.rerunRequested = true;
      return;
    }
    this.start();
  }

  // --- invalidation events (each marks the affected transcripts pending, then nudges) ---

  /** Team patterns changed (or the team is about to be deleted). */
  async invalidateTeam(teamId: number): Promise<void> {
    if ((await invalidateTeamSecretScan(this.db, teamId)) > 0) this.notify();
  }

  /** `userId` joined or left `teamId`. */
  async invalidateTeamMember(teamId: number, userId: number): Promise<void> {
    if ((await invalidateTeamMemberSecretScan(this.db, teamId, userId)) > 0) {
      this.notify();
    }
  }

  /** `repoUrl` was added to or removed from `teamId`. */
  async invalidateTeamRepo(teamId: number, repoUrl: string): Promise<void> {
    if ((await invalidateTeamRepoSecretScan(this.db, teamId, repoUrl)) > 0) {
      this.notify();
    }
  }

  /** The secret-file setting of `(userId, repoUrl)` was saved or reset. */
  async invalidateRepoSecretFiles(
    userId: number,
    repoUrl: string,
  ): Promise<void> {
    if ((await invalidateRepoSecretFilesScan(this.db, userId, repoUrl)) > 0) {
      this.notify();
    }
  }

  private start(): void {
    if (this.stopped) return;
    const run = this.runPasses()
      .catch((err: unknown) =>
        this.logger.error(`Secret scan drain failed (${errorClassOf(err)})`),
      )
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
  }

  private async runPasses(): Promise<void> {
    do {
      this.rerunRequested = false;
      await this.drain();
    } while (this.rerunRequested && !this.stopped);
  }

  /** Backfill passes (first drains only), then scan passes until a pass claims less than a batch. */
  async drain(): Promise<void> {
    const fpKey = await resolveSecretFpKey(this.db);
    while (!this.backfillDone && !this.stopped) {
      await this.governor.admit();
      if (this.stopped) return;
      await this.backfillPass(fpKey);
    }
    const batch = resolveSecretScanBatch();
    let scanned = 0;
    for (;;) {
      await this.governor.admit();
      if (this.stopped) break;
      const rows = await this.claim(batch);
      if (rows.length === 0) {
        this.governor.reportIdle();
        break;
      }
      const patterns = createScanPatterns(this.db);
      for (const row of rows) {
        if (this.stopped) break;
        try {
          if ((await this.scanOne(row, fpKey, patterns)) === 'scanned')
            scanned++;
        } catch (err: unknown) {
          await this.recordFailure(row, err);
        }
      }
      if (rows.length < batch) break;
    }
    if (scanned > 0) {
      this.logger.log(`Scanned ${scanned} transcript(s) for secrets`);
    }
  }

  /**
   * One backfill step over the next id batch of transcript `logs` rows: missing state rows,
   * stale rule-set / key rows, and rows whose body changed outside ingest.
   */
  private async backfillPass(fpKey: SecretFpKey): Promise<void> {
    const size = resolveSecretScanBatch() * SECRET_SCAN_BACKFILL_FACTOR;
    const idRows = (
      await this.db.execute(sql`
        SELECT id FROM logs
         WHERE log_type IN ('claude', 'claude-subagent') AND id > ${this.backfillCursor}
         ORDER BY id
         LIMIT ${size}
      `)
    ).rows as { id: number | string }[];
    if (idRows.length === 0) {
      this.backfillDone = true;
      return;
    }
    const ids = idRows.map((r) => Number(r.id));
    const idArr = sql`${`{${ids.join(',')}}`}::int[]`;
    let marked = 0;
    await this.db.transaction(async (tx) => {
      const inserted = await tx.execute(sql`
        INSERT INTO secret_scan_state (log_id, session_id)
        SELECT l.id, l.session_id
          FROM logs l JOIN sessions s ON s.id = l.session_id AND NOT s.deleted
         WHERE l.id = ANY(${idArr})
        ON CONFLICT (log_id) DO NOTHING
      `);
      const stale = await tx.execute(sql`
        UPDATE secret_scan_state
           SET pending = true, lease_until = NULL
         WHERE log_id = ANY(${idArr}) AND NOT pending
           AND (rule_set_version IS DISTINCT FROM ${SECRET_RULE_SET_VERSION}
                OR fp_key_id IS DISTINCT FROM ${fpKey.keyId})
      `);
      const rewritten = await tx.execute(sql`
        UPDATE secret_scan_state st
           SET pending = true, lease_until = NULL, lines_scanned = 0
          FROM logs l
         WHERE l.id = st.log_id AND st.log_id = ANY(${idArr}) AND NOT st.pending
           AND l.body_rev IS DISTINCT FROM st.scanned_body_rev
      `);
      marked =
        (inserted.rowCount ?? 0) +
        (stale.rowCount ?? 0) +
        (rewritten.rowCount ?? 0);
    });
    this.backfillCursor = ids[ids.length - 1];
    if (marked > 0) {
      this.logger.log(`Secret scan backfill queued ${marked} transcript(s)`);
    }
    if (idRows.length < size) this.backfillDone = true;
  }

  /**
   * Claims up to `batch` pending rows whose lease is free or expired; returns them. Order: free
   * rows before expired retries, then already-scanned transcripts with new lines (live sessions)
   * before never-scanned ones, then newest log first — so a fresh upload is not stuck behind the
   * whole start-up backfill.
   */
  private async claim(batch: number): Promise<ClaimedRow[]> {
    const rows = (
      await this.db.execute(sql`
        UPDATE secret_scan_state st
           SET lease_until = now() + make_interval(secs => ${SECRET_SCAN_LEASE_SECONDS})
         WHERE st.log_id IN (
           SELECT c.log_id FROM secret_scan_state c
            WHERE c.pending AND (c.lease_until IS NULL OR c.lease_until < now())
            ORDER BY c.lease_until NULLS FIRST, (c.config_key IS NULL), c.log_id DESC
            LIMIT ${batch}
            FOR UPDATE SKIP LOCKED
         )
        RETURNING st.log_id, st.session_id, st.lease_until::text AS lease, st.config_key,
                  st.lines_scanned, st.open_tool_uses, st.has_git_status, st.attempts
      `)
    ).rows as {
      log_id: number | string;
      session_id: number | string;
      lease: string;
      config_key: string | null;
      lines_scanned: number | string;
      open_tool_uses: unknown;
      has_git_status: boolean;
      attempts: number | string;
    }[];
    return rows.map((r) => ({
      logId: Number(r.log_id),
      sessionRowId: Number(r.session_id),
      lease: r.lease,
      configKey: r.config_key,
      linesScanned: Number(r.lines_scanned),
      openToolUses: asOpenToolUseMap(r.open_tool_uses),
      hasGitStatus: r.has_git_status === true,
      attempts: Number(r.attempts),
    }));
  }

  /** Scans one claimed transcript block by block and writes findings and state after each. */
  private async scanOne(
    row: ClaimedRow,
    fpKey: SecretFpKey,
    patterns: ScanPatterns,
  ): Promise<ScanOutcome> {
    const ctxRow = (
      await this.db.execute(sql`
        SELECT l.user_id, l.log_type, s.session_id AS sid, s.deleted
          FROM logs l JOIN sessions s ON s.id = l.session_id
         WHERE l.id = ${row.logId}
      `)
    ).rows[0] as
      | {
          user_id: number | string;
          log_type: string;
          sid: string;
          deleted: boolean;
        }
      | undefined;
    if (!ctxRow || ctxRow.deleted) {
      // Deleted meanwhile: the purge or the cascade removes the row; release the claim.
      await this.db.execute(sql`
        UPDATE secret_scan_state SET pending = false, lease_until = NULL
         WHERE log_id = ${row.logId} AND lease_until = ${row.lease}::timestamptz
      `);
      return 'gone';
    }
    const userId = Number(ctxRow.user_id);

    const config = await loadTranscriptScanConfig(
      this.db,
      row.sessionRowId,
      userId,
      patterns,
    );
    const configKey = computeScanConfigKey({
      ruleSetVersion: SECRET_RULE_SET_VERSION,
      fpKeyId: fpKey.keyId,
      teamVersions: config.teamVersions,
      secretFileGlobs: config.secretFileGlobs,
      repoPatterns: config.repoPatterns,
    });

    const meta = {
      logId: row.logId,
      sessionRowId: row.sessionRowId,
      userId,
      subAgentId: ctxRow.log_type === 'claude-subagent' ? ctxRow.sid : null,
    };
    const scanPart = async (
      lines: readonly unknown[],
      startIndex: number,
      openToolUses: OpenToolUseMap,
      part: Pick<ScannedPart, 'isFirstOfFull' | 'isLast' | 'bodyRev'>,
    ): Promise<{ part: ScannedPart; outcome: WriteOutcome }> => {
      const timedOutTeamPatterns = new Set<number>();
      const timedOutRepoPatterns = new Set<number>();
      const result = await scanTranscriptLines(
        lines,
        startIndex,
        openToolUses,
        {
          fpKey: fpKey.key,
          teamPatterns: [...config.teamPatterns, ...config.repoPatterns],
          secretFileGlobs: config.secretFileGlobs,
          onTeamPatternTimeout: (id) => timedOutTeamPatterns.add(id),
          onRepoPatternTimeout: (id) => timedOutRepoPatterns.add(id),
        },
        meta,
      );
      // The write below disables the pattern: the next transcript must load without it.
      if (timedOutTeamPatterns.size > 0 || timedOutRepoPatterns.size > 0) {
        patterns.clear();
      }
      const scanned: ScannedPart = {
        ...part,
        result,
        linesScanned: startIndex + lines.length,
        configKey,
        fpKeyId: fpKey.keyId,
        timedOutTeamPatterns,
        timedOutRepoPatterns,
      };
      return { part: scanned, outcome: await this.writePart(row, scanned) };
    };

    // One snapshot for all reads, so the blocks and `body_rev` are of one version.
    return this.db.transaction(
      async (snapshot) => {
        const [log] = (
          await snapshot.execute(sql`
            SELECT body_rev::text AS body_rev FROM logs WHERE id = ${row.logId}
          `)
        ).rows as { body_rev: string | null }[];
        const bodyRev = log?.body_rev ?? null;
        const lineCount =
          (await this.bodyReader.lineCount(snapshot, row.logId)) ?? 0;

        // Another config, a first scan, or a body that shrank: start over.
        let isFirstOfFull =
          row.configKey !== configKey ||
          row.linesScanned <= 0 ||
          lineCount < row.linesScanned;
        let next = isFirstOfFull ? 0 : row.linesScanned;
        let openToolUses = isFirstOfFull ? {} : row.openToolUses;
        if (next === lineCount) {
          const { outcome } = await scanPart([], next, openToolUses, {
            isFirstOfFull,
            isLast: true,
            bodyRev,
          });
          return outcome === 'lost-lease' ? 'lost-lease' : 'scanned';
        }

        for await (const block of this.bodyReader.blocks(snapshot, row.logId, {
          fromLine: next,
        })) {
          const lines = (JSON.parse(block.text) as unknown[]).slice(
            next - block.firstLine,
          );
          const { part, outcome } = await scanPart(lines, next, openToolUses, {
            isFirstOfFull,
            isLast: next + lines.length === lineCount,
            bodyRev,
          });
          if (outcome === 'lost-lease') return 'lost-lease';
          if (outcome === 'restarted') return 'scanned';
          isFirstOfFull = false;
          next = part.linesScanned;
          openToolUses = part.result.openToolUses;
          if (this.stopped && !part.isLast) {
            // The next start goes on from here; do not make it wait for the lease.
            await this.releaseClaim(row);
            return 'scanned';
          }
        }
        return 'scanned';
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /** Gives a claimed row back; it stays pending. */
  private async releaseClaim(row: ClaimedRow): Promise<void> {
    await this.db.execute(sql`
      UPDATE secret_scan_state SET lease_until = NULL
       WHERE log_id = ${row.logId} AND lease_until = ${row.lease}::timestamptz
    `);
  }

  /**
   * Writes the findings and the state after one part of a transcript, if the lease is still ours.
   * Renews the lease (and `row.lease`) unless it was the last part.
   */
  private async writePart(
    row: ClaimedRow,
    part: ScannedPart,
  ): Promise<WriteOutcome> {
    const { findings, openToolUses, hasGitStatus } = part.result;
    const disabledTeams: number[] = [];
    let disabledRepos = 0;
    const lease = await this.db.transaction(async (tx) => {
      const locked = await tx.execute(sql`
        SELECT log_id FROM secret_scan_state
         WHERE log_id = ${row.logId} AND lease_until = ${row.lease}::timestamptz
         FOR UPDATE
      `);
      if (locked.rows.length === 0) return undefined;
      if (part.isFirstOfFull) {
        await tx.execute(
          sql`DELETE FROM secret_findings WHERE log_id = ${row.logId}`,
        );
      }
      for (let i = 0; i < findings.length; i += SECRET_FINDINGS_INSERT_CHUNK) {
        await tx
          .insert(secretFindings)
          .values(findings.slice(i, i + SECRET_FINDINGS_INSERT_CHUNK))
          .onConflictDoNothing();
      }
      const [state] = (
        await tx.execute(sql`
          UPDATE secret_scan_state SET
            pending = ${!part.isLast},
            config_key = ${part.configKey},
            scanned_body_rev = ${part.bodyRev}::bigint,
            rule_set_version = ${SECRET_RULE_SET_VERSION},
            fp_key_id = ${part.fpKeyId},
            lines_scanned = ${part.linesScanned},
            open_tool_uses = ${JSON.stringify(openToolUses)}::jsonb,
            has_git_status = ${
              part.isFirstOfFull
                ? sql`${hasGitStatus}`
                : sql`has_git_status OR ${hasGitStatus}`
            },
            lease_until = ${
              part.isLast
                ? sql`NULL`
                : sql`now() + make_interval(secs => ${SECRET_SCAN_LEASE_SECONDS})`
            },
            attempts = 0,
            last_error = NULL,
            scanned_at = now()
          WHERE log_id = ${row.logId}
          RETURNING lease_until::text AS lease
        `)
      ).rows as { lease: string | null }[];

      // A team pattern that hit the time limit is disabled; its team's version moves on and
      // the team's transcripts (this one included) are re-scanned without it.
      if (part.timedOutTeamPatterns.size > 0) {
        const teams = (
          await tx.execute(sql`
            UPDATE team_secret_patterns
               SET disabled_reason = ${TEAM_PATTERN_TIME_LIMIT_REASON}, updated_at = now()
             WHERE id = ANY(${`{${[...part.timedOutTeamPatterns].join(',')}}`}::int[])
               AND disabled_reason IS NULL
            RETURNING team_id
          `)
        ).rows as { team_id: number | string }[];
        for (const teamId of new Set(teams.map((t) => Number(t.team_id)))) {
          await bumpTeamSecretPatternVersion(tx, teamId);
          await invalidateTeamSecretScan(tx, teamId);
          disabledTeams.push(teamId);
        }
      }
      // The same for a repository pattern: disabled, and its repository's transcripts re-scanned.
      if (part.timedOutRepoPatterns.size > 0) {
        const repos = (
          await tx.execute(sql`
            UPDATE repo_secret_patterns
               SET disabled_reason = ${TEAM_PATTERN_TIME_LIMIT_REASON}, updated_at = now()
             WHERE id = ANY(${`{${[...part.timedOutRepoPatterns].join(',')}}`}::int[])
               AND disabled_reason IS NULL
            RETURNING user_id, repo_url
          `)
        ).rows as { user_id: number | string; repo_url: string }[];
        for (const r of repos) {
          await invalidateRepoSecretFilesScan(
            tx,
            Number(r.user_id),
            r.repo_url,
          );
        }
        disabledRepos = repos.length;
      }
      return state?.lease ?? null;
    });
    if (lease === undefined) return 'lost-lease';
    row.attempts = 0;
    if (lease !== null) row.lease = lease;
    if (disabledRepos === 0 && disabledTeams.length === 0) return 'written';

    if (disabledRepos > 0) {
      this.logger.warn(
        `${disabledRepos} repository secret pattern(s) hit the time limit and were disabled`,
      );
    }
    for (const teamId of disabledTeams) {
      this.logger.warn(
        `Team ${teamId}: a secret pattern hit the time limit and was disabled`,
      );
    }
    this.rerunRequested = true;
    return 'restarted';
  }

  /** Keeps the row pending with one more attempt and a backoff lease; never drops it. */
  private async recordFailure(row: ClaimedRow, err: unknown): Promise<void> {
    const attempts = row.attempts + 1;
    const errorClass = errorClassOf(err);
    this.logger.warn(
      `Secret scan of transcript log ${row.logId} failed (${errorClass}), attempt ${attempts}; will retry`,
    );
    try {
      await this.db.execute(sql`
        UPDATE secret_scan_state SET
          attempts = attempts + 1,
          last_error = ${errorClass},
          lease_until = now() + make_interval(secs => ${secretScanRetryDelaySeconds(attempts)})
        WHERE log_id = ${row.logId} AND lease_until = ${row.lease}::timestamptz
      `);
    } catch (writeErr: unknown) {
      // The lease expires on its own and the row is claimed again.
      this.logger.warn(
        `Recording the secret scan failure of log ${row.logId} failed (${errorClassOf(writeErr)})`,
      );
    }
  }
}
