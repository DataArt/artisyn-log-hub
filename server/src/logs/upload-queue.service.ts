import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { NO_LOG_MARKER } from '../common/sql-logger';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { uploadQueue, uploadQueueMeasurements } from '../database/schema/index';
import { findSessionOwnerId } from './logs.service';
import { formatFailedUploadWarning } from './upload-error';
import { resolveStagingPath } from './staging-path';

/**
 * Most `failedUploads` entries one upload response carries (DD-25 of
 * 2026-11-23-session-logs-streaming); the rest are delivered by later responses.
 */
export const FAILED_UPLOADS_MAX = 20;

/** `error_message` of a row whose staged body does not match its declared `contentSha256`. */
export const CONTENT_HASH_MISMATCH = 'content-hash-mismatch';

/**
 * `error_message` of an append row (`start_line` set) whose delta no longer fits the stored log.
 * Delivered once through `failedUploads` (the hook re-sends the whole file), then deleted; never
 * shown as a warning and never reprocessed by the admin action.
 */
export const UPLOAD_FULL_REASON = 'upload-full';

/**
 * Log types whose queued uploads are coalesced (DD-16): each upload is the whole file, so only
 * the newest queued one of a `(user_id, session_id, log_type)` key needs processing. `artisyn`
 * and `claude-otel` are never coalesced.
 */
export const COALESCED_LOG_TYPES: readonly string[] = [
  'claude',
  'claude-subagent',
  'tool-calls',
];

/** The declared body hash, when it is 64 lowercase hex characters; anything else is ignored. */
function normalizeContentSha256(
  value: string | null | undefined,
): string | null {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
    ? value
    : null;
}

/** The queue row a superseded-row cleanup is keyed on ({@link UploadQueueService.deleteSupersededRows}). */
export interface SupersedingRow {
  id: number;
  userId: number;
  sessionId: string;
  logType: string;
  receivedAt: Date;
}

/** One `failedUploads` entry of the upload response (DD-25). */
export interface FailedUploadFeedback {
  sessionId: string;
  type: string;
}

export interface SaveRawUploadMeta {
  sessionId: string;
  logType: string;
  userId: number;
  parentSessionId?: string;
  workflowRunId?: string;
  /** DD-8: set only when the upload's `snapshotFull=1` and `snapshotId` is valid. */
  harnessSnapshotId?: string;
  /**
   * OKF DD-22: set only when the upload's `okfSnapshotFull=1` and `okfSnapshotId` is valid
   * (mirrors `harnessSnapshotId`).
   */
  okfSnapshotId?: string;
  /** Sub-agent `.meta.json` description, sanitised; `claude-subagent` uploads only. */
  agentDescription?: string | null;
  /** Sub-agent `.meta.json` workflow phase, sanitised; `claude-subagent` uploads only. */
  workflowPhase?: string | null;
}

export interface SaveChunkMeta {
  sessionId: string;
  logType: string;
  userId: number;
  parentSessionId?: string;
  workflowRunId?: string;
  uploadId: string;
  chunkIndex: number;
  totalChunks: number;
  totalSize?: number;
  /** DD-8: set only when the upload's `snapshotFull=1` and `snapshotId` is valid. */
  harnessSnapshotId?: string;
  /**
   * OKF DD-22: set only when the upload's `okfSnapshotFull=1` and `okfSnapshotId` is valid
   * (mirrors `harnessSnapshotId`).
   */
  okfSnapshotId?: string;
  /** Sub-agent `.meta.json` description, sanitised; `claude-subagent` uploads only. */
  agentDescription?: string | null;
  /** Sub-agent `.meta.json` workflow phase, sanitised; `claude-subagent` uploads only. */
  workflowPhase?: string | null;
}

/**
 * Minimal projection of an `upload_queue` row identified by `uploadId`,
 * used both by `saveChunk()`'s own bookkeeping and by
 * `LogsV2Controller`'s chunked-upload validation.
 */
export interface UploadQueueRowByUploadId {
  id: number;
  totalChunks: number | null;
  chunksReceived: number | null;
}

/** `true` when `filePath` exists and is a regular file. */
async function isFile(filePath: string): Promise<boolean> {
  return fs.promises
    .stat(filePath)
    .then((s) => s.isFile())
    .catch(() => false);
}

/** Escapes regex metacharacters so a caller-supplied `uploadId` can be used literally inside a `RegExp`. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Staging + queue-row bookkeeping for the async `POST /api/v2/logs` path.
 * The actual NDJSON parsing + `LogsService`
 * upsert happens later, off the request path, in
 * `UploadQueueSchedulerService`.
 */
@Injectable()
export class UploadQueueService {
  private readonly logger = new Logger(UploadQueueService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /**
   * Resolved relative to CWD, same convention as
   * `SystemInfoService`/`ErrorLogsService`'s `logs/` dir. Created lazily so a
   * fresh checkout doesn't need the directory to exist ahead of time.
   */
  resolveStagingDir(): string {
    const dir = path.resolve(process.env.UPLOAD_QUEUE_DIR || 'upload-queue');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /**
   * FR-9: the containment-checked path of a staged file in `userId`'s staging subdirectory
   * (`resolveStagingPath`); `userId = null` is the legacy flat location. Throws for a name
   * that would leave the staging dir.
   */
  stagingPath(userId: number | null, name: string): string {
    return resolveStagingPath(this.resolveStagingDir(), userId, name);
  }

  /** The user's staging subdirectory, created on first use. */
  private async ensureUserStagingDir(userId: number): Promise<string> {
    const dir = resolveStagingPath(this.resolveStagingDir(), userId);
    await fs.promises.mkdir(dir, { recursive: true });
    return dir;
  }

  /**
   * Where a staged file actually is: the user's subdirectory, else the legacy flat location
   * (files staged before per-user staging drain from there), else the per-user path (so a
   * read reports ENOENT on the current location).
   */
  async locateStagedFile(userId: number, name: string): Promise<string> {
    const current = this.stagingPath(userId, name);
    if (await isFile(current)) return current;
    const legacy = this.stagingPath(null, name);
    if (await isFile(legacy)) return legacy;
    return current;
  }

  /**
   * Best-effort unlink of a staged file at both its per-user and its legacy location. A missing
   * file or an invalid name is not an error.
   */
  async unlinkStagedFile(userId: number, name: string): Promise<void> {
    for (const owner of [userId, null]) {
      let target: string;
      try {
        target = this.stagingPath(owner, name);
      } catch {
        return;
      }
      await fs.promises.unlink(target).catch(() => {});
    }
  }

  /**
   * Entries of the user's staging subdirectory and of the legacy flat dir, each with the full
   * path it resolves to. A missing directory lists as empty.
   */
  private async listStagedEntries(
    userId: number,
  ): Promise<Array<{ name: string; filePath: string }>> {
    const result: Array<{ name: string; filePath: string }> = [];
    const seen = new Set<string>();
    for (const owner of [userId, null]) {
      const dir = resolveStagingPath(this.resolveStagingDir(), owner);
      let entries: string[];
      try {
        entries = await fs.promises.readdir(dir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw err;
      }
      for (const name of entries) {
        if (seen.has(name)) continue;
        let filePath: string;
        try {
          filePath = this.stagingPath(owner, name);
        } catch {
          continue;
        }
        seen.add(name);
        result.push({ name, filePath });
      }
    }
    return result;
  }

  /**
   * Writes the raw upload body to a staging file and inserts a `pending`
   * `upload_queue` row referencing it. On a write failure, logs via
   * `Logger.error` (surfaces in the admin Error Logs tab)
   * before rethrowing so the caller (`LogsV2Controller`) can 500 without
   * ever inserting a queue row for a file that doesn't exist.
   *
   * `contentSha256` (DD-24) is the sha256 hex the hook declared for the body; a malformed value
   * is ignored. The queue worker fails the row with `content-hash-mismatch` when the staged body
   * does not match it.
   *
   * `startLine` is set only for an append upload (`POST /api/v2/logs/append`): the body is the
   * delta starting at that 0-based line of the stored log. `null` marks a full upload.
   */
  async saveRawUpload(
    rawBody: string,
    meta: SaveRawUploadMeta,
    contentSha256: string | null = null,
    startLine: number | null = null,
  ): Promise<void> {
    const bodyBytes = Buffer.byteLength(rawBody, 'utf8');
    // Leading epoch-millis timestamp keeps filenames
    // sorted in received order; trailing UUID keeps uniqueness under
    // concurrent uploads landing in the same millisecond.
    const fileName = `${Date.now()}-${randomUUID()}.raw`;
    let filePath: string;

    try {
      await this.ensureUserStagingDir(meta.userId);
      filePath = this.stagingPath(meta.userId, fileName);
      await fs.promises.writeFile(filePath, Buffer.from(rawBody, 'utf8'));
    } catch (err) {
      this.logger.error(
        `Failed to stage upload for sessionId=${meta.sessionId} logType=${meta.logType}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        err instanceof Error ? err.stack : undefined,
      );
      throw err;
    }

    try {
      await this.db.insert(uploadQueue).values({
        fileName,
        sizeBytes: bodyBytes,
        sessionId: meta.sessionId,
        logType: meta.logType,
        userId: meta.userId,
        parentSessionId: meta.parentSessionId,
        workflowRunId: meta.workflowRunId,
        status: 'pending',
        harnessSnapshotId: meta.harnessSnapshotId,
        okfSnapshotId: meta.okfSnapshotId,
        agentDescription: meta.agentDescription ?? null,
        workflowPhase: meta.workflowPhase ?? null,
        contentSha256: normalizeContentSha256(contentSha256),
        startLine,
      });
    } catch (err) {
      // FR-10: no queue row means nothing would ever drain the staged file.
      await fs.promises.unlink(filePath).catch(() => {});
      throw err;
    }
  }

  /**
   * Stages one chunk of a chunked upload (`${uploadId}.chunk${chunkIndex}`
   * in `resolveStagingDir()`), derives
   * `chunksReceived`/`bytesReceived` from disk,
   * upserts the single `upload_queue` row for `uploadId`, and reassembles
   * into `${uploadId}.raw` once every chunk has arrived.
   * Resolves `{complete: true}` only on the chunk that completes the
   * set.
   *
   * `contentSha256` (DD-24) is the sha256 hex of the WHOLE reassembled body, taken from chunk 0
   * only (ignored on later chunks and when malformed).
   */
  async saveChunk(
    rawBody: string,
    meta: SaveChunkMeta,
    contentSha256?: string | null,
  ): Promise<{ complete: boolean }> {
    const declaredSha256 =
      meta.chunkIndex === 0 ? normalizeContentSha256(contentSha256) : null;
    const chunkFileName = `${meta.uploadId}.chunk${meta.chunkIndex}`;
    let chunkPath: string;

    try {
      await this.ensureUserStagingDir(meta.userId);
      chunkPath = this.stagingPath(meta.userId, chunkFileName);
      await fs.promises.writeFile(chunkPath, Buffer.from(rawBody, 'utf8'));
    } catch (err) {
      this.logger.error(
        `Failed to stage chunk uploadId=${meta.uploadId} chunkIndex=${meta.chunkIndex}/${meta.totalChunks}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        err instanceof Error ? err.stack : undefined,
      );
      throw err;
    }

    const { chunksReceived, bytesReceived } = await this.deriveChunkProgress(
      meta.userId,
      meta.uploadId,
      meta.totalChunks,
    );

    if (meta.chunkIndex === 0) {
      // Always `partially_uploaded`, even for a single chunk: only `reassembleChunks` flips the row
      // to `pending`, once it points at `${uploadId}.raw`. A `pending` row naming `.chunk0` could be
      // claimed by the scheduler while reassembly unlinks that file (EPERM on Windows, ENOENT on
      // Linux) and would surface as a false "could not process upload" warning.
      const initialStatus = 'partially_uploaded';
      const existing = await this.findRowByUploadId(meta.uploadId, meta.userId);

      if (existing) {
        // Idempotent retry of chunk 0 — the row
        // already exists, just refresh the derived counters.
        await this.db
          .update(uploadQueue)
          .set({
            chunksReceived,
            totalChunks: meta.totalChunks,
            ...(declaredSha256 !== null
              ? { contentSha256: declaredSha256 }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(uploadQueue.id, existing.id));
      } else {
        try {
          await this.db.insert(uploadQueue).values({
            fileName: chunkFileName,
            sizeBytes: meta.totalSize ?? bytesReceived,
            sessionId: meta.sessionId,
            logType: meta.logType,
            userId: meta.userId,
            parentSessionId: meta.parentSessionId,
            workflowRunId: meta.workflowRunId,
            status: initialStatus,
            uploadId: meta.uploadId,
            chunksReceived,
            totalChunks: meta.totalChunks,
            harnessSnapshotId: meta.harnessSnapshotId,
            okfSnapshotId: meta.okfSnapshotId,
            agentDescription: meta.agentDescription ?? null,
            workflowPhase: meta.workflowPhase ?? null,
            contentSha256: declaredSha256,
          });
        } catch (err) {
          // FR-10: without the row nothing would ever expire or drain the staged chunk.
          await fs.promises.unlink(chunkPath).catch(() => {});
          throw err;
        }
      }
    } else {
      const existing = await this.findRowByUploadId(meta.uploadId, meta.userId);

      if (!existing) {
        // The controller validates this before ever
        // calling saveChunk() with chunkIndex > 0 — reaching here means the
        // row disappeared between validation and staging (e.g. concurrent
        // cleanup); surface it as a hard failure rather than silently
        // fabricating a row.
        throw new Error(
          `No upload_queue row found for uploadId=${meta.uploadId} (chunkIndex=${meta.chunkIndex})`,
        );
      }

      await this.db
        .update(uploadQueue)
        .set({ chunksReceived, updatedAt: new Date() })
        .where(eq(uploadQueue.id, existing.id));
    }

    if (chunksReceived < meta.totalChunks) {
      return { complete: false };
    }

    await this.reassembleChunks(meta);
    return { complete: true };
  }

  /**
   * Scans `resolveStagingDir()` for `${uploadId}.chunk*` part-files matching
   * indices `0..totalChunks-1` and sums their sizes — deliberately derived
   * from disk on every call rather than incremented, so duplicate/retried
   * chunk requests are naturally idempotent.
   */
  private async deriveChunkProgress(
    userId: number,
    uploadId: string,
    totalChunks: number,
  ): Promise<{ chunksReceived: number; bytesReceived: number }> {
    let entries: Array<{ name: string; filePath: string }>;
    try {
      // FR-9: the user's subdirectory plus the legacy flat dir, so a chunked upload that
      // started before per-user staging still completes.
      entries = await this.listStagedEntries(userId);
    } catch (err) {
      this.logger.error(
        `Failed to read staging dir while deriving chunk progress for uploadId=${uploadId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw err;
    }

    const chunkPattern = new RegExp(
      `^${escapeRegExp(uploadId)}\\.chunk(\\d+)$`,
    );
    let chunksReceived = 0;
    let bytesReceived = 0;

    for (const entry of entries) {
      const match = chunkPattern.exec(entry.name);
      if (!match) {
        continue;
      }
      const idx = Number(match[1]);
      if (idx < 0 || idx >= totalChunks) {
        continue;
      }
      const stat = await fs.promises.stat(entry.filePath);
      chunksReceived += 1;
      bytesReceived += stat.size;
    }

    return { chunksReceived, bytesReceived };
  }

  /**
   * Concatenates chunk part-files `0..totalChunks-1` in order into
   * `${uploadId}.raw`, flips the row to `pending` pointing at that file, and
   * only then deletes the now-superseded part-files. A
   * mismatch against the `totalSize` recorded at `chunkIndex===0` is logged
   * as a warning, not fatal — the on-disk bytes always win.
   *
   * The DB update **must** happen before the part-files are unlinked, not
   * after: this file used to write `finalFileName`, delete the chunk
   * part-files, and only then repoint the row at `finalFileName`. If the
   * process died in that window (e.g. a deploy restart killing it mid-tick),
   * the row was left pointing at a `.chunkN` file that had already been
   * deleted, which surfaced later as `UploadQueueSchedulerService` failing
   * every retry with `ENOENT: ... chunk0` — permanently, since nothing ever
   * repoints a `pending`/`failed` row. Updating the row first means a crash
   * in this method can only ever leave harmless leftover files on disk
   * (either the reassembled file before the row is updated, or stray
   * part-files after it), never a row pointing at a file that doesn't exist.
   */
  private async reassembleChunks(meta: SaveChunkMeta): Promise<void> {
    const chunkPaths = await Promise.all(
      Array.from({ length: meta.totalChunks }, (_, i) =>
        this.locateStagedFile(meta.userId, `${meta.uploadId}.chunk${i}`),
      ),
    );

    const buffers = await Promise.all(
      chunkPaths.map((chunkPath) => fs.promises.readFile(chunkPath)),
    );
    const combined = Buffer.concat(buffers);
    const finalFileName = `${meta.uploadId}.raw`;

    await this.ensureUserStagingDir(meta.userId);
    await fs.promises.writeFile(
      this.stagingPath(meta.userId, finalFileName),
      combined,
    );

    if (meta.totalSize !== undefined && meta.totalSize !== combined.length) {
      this.logger.warn(
        `Reassembled upload uploadId=${meta.uploadId} size mismatch: totalSize=${meta.totalSize} actual=${combined.length}`,
      );
    }

    const row = await this.findRowByUploadId(meta.uploadId, meta.userId);
    if (!row) {
      this.logger.error(
        `Cannot finalize reassembly — no upload_queue row found for uploadId=${meta.uploadId}; leaving chunk part-files in place for manual inspection`,
      );
      return;
    }

    await this.db
      .update(uploadQueue)
      .set({
        fileName: finalFileName,
        sizeBytes: combined.length,
        status: 'pending',
        chunksReceived: meta.totalChunks,
        // A freshly reassembled body is a new file: a fresh attempt budget, no stale error.
        attempts: 0,
        errorMessage: null,
        errorKind: null,
        updatedAt: new Date(),
      })
      .where(eq(uploadQueue.id, row.id));

    const unlinkResults = await Promise.allSettled(
      chunkPaths.map((chunkPath) => fs.promises.unlink(chunkPath)),
    );
    let removedCount = 0;
    unlinkResults.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        removedCount += 1;
      } else {
        this.logger.warn(
          `Failed to remove chunk part-file ${chunkPaths[i]} after reassembly: ${
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason)
          }`,
        );
      }
    });
    this.logger.log(
      `Reassembled uploadId=${meta.uploadId} into ${finalFileName} (${combined.length} bytes); removed ${removedCount}/${meta.totalChunks} chunk part-file(s)`,
    );
  }

  /**
   * Locates the single `upload_queue` row for `uploadId`, scoped to
   * `userId` for ownership. Used both by
   * `saveChunk()` internally and by `LogsV2Controller`'s chunked-upload
   * validation.
   */
  async findRowByUploadId(
    uploadId: string,
    userId: number,
  ): Promise<UploadQueueRowByUploadId | null> {
    const rows = await this.db
      .select({
        id: uploadQueue.id,
        totalChunks: uploadQueue.totalChunks,
        chunksReceived: uploadQueue.chunksReceived,
      })
      .from(uploadQueue)
      .where(
        and(eq(uploadQueue.uploadId, uploadId), eq(uploadQueue.userId, userId)),
      )
      .limit(1);

    return rows[0] ?? null;
  }

  /**
   * `true` when `sessionId` already belongs to a user other than `userId`
   * (open-source readiness). Lock-free pre-check for the v2
   * controller — the authoritative, locked check runs again in `LogsService.upsert()`
   * when the queue worker processes the row.
   */
  async isForeignSession(sessionId: string, userId: number): Promise<boolean> {
    const ownerId = await findSessionOwnerId(this.db, sessionId);
    return ownerId !== null && ownerId !== userId;
  }

  /**
   * Selects `failed` upload_queue rows for `userId`, mapped to hook-readable
   * warning strings — returned in `POST /api/v2/logs`'s
   * response body so `send-logs-hook.js` can surface them as a
   * `broken-upload-file` recommendation.
   *
   * Also delivers `rejected_foreign_session` rows (open-source readiness)
   * — exactly once: the `UPDATE … RETURNING` flips
   * `warning_delivered` atomically, so concurrent requests cannot both return the
   * same row. Their `errorMessage` already holds the full warning text.
   */
  async getPendingWarnings(userId: number): Promise<string[]> {
    const rows = await this.db
      .select({
        fileName: uploadQueue.fileName,
        errorMessage: uploadQueue.errorMessage,
        errorKind: uploadQueue.errorKind,
      })
      .from(uploadQueue)
      .where(
        and(
          eq(uploadQueue.userId, userId),
          eq(uploadQueue.status, 'failed'),
          // `upload-full` rows are a re-send request delivered via `failedUploads`, not a warning.
          sql`${uploadQueue.errorMessage} IS DISTINCT FROM ${UPLOAD_FULL_REASON}`,
        ),
      );

    const rejectedRows = await this.db
      .update(uploadQueue)
      .set({ warningDelivered: true })
      .where(
        and(
          eq(uploadQueue.userId, userId),
          eq(uploadQueue.status, 'rejected_foreign_session'),
          eq(uploadQueue.warningDelivered, false),
        ),
      )
      .returning({ errorMessage: uploadQueue.errorMessage });

    return [
      ...rows.map((row) =>
        formatFailedUploadWarning(
          row.fileName,
          row.errorMessage,
          row.errorKind,
        ),
      ),
      ...rejectedRows
        .map((row) => row.errorMessage)
        .filter((msg): msg is string => !!msg),
    ];
  }

  /**
   * DD-25: up to {@link FAILED_UPLOADS_MAX} of the caller's `failed` rows with
   * `error_kind = 'server'` not reported yet, flagged `failure_delivered` in the same
   * `UPDATE … RETURNING` — so each failure reaches the hook once even under concurrent
   * requests (`SKIP LOCKED`). The hook re-sends those files. Old hooks never ask for it.
   *
   * Delivered `upload-full` rows ({@link UPLOAD_FULL_REASON}) are deleted right after: the
   * hook's full re-send replaces them, so they have nothing left to report.
   */
  async takeFailedUploadsForFeedback(
    userId: number,
  ): Promise<FailedUploadFeedback[]> {
    const result = await this.db.execute<{
      id: number;
      session_id: string;
      log_type: string;
      error_message: string | null;
    }>(sql`
      UPDATE upload_queue SET failure_delivered = true
      WHERE id IN (
        SELECT id FROM upload_queue
        WHERE user_id = ${userId}
          AND status = 'failed'
          AND error_kind = 'server'
          AND failure_delivered = false
        ORDER BY id
        LIMIT ${FAILED_UPLOADS_MAX}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, session_id, log_type, error_message
    `);
    const uploadFullIds = result.rows
      .filter((row) => row.error_message === UPLOAD_FULL_REASON)
      .map((row) => Number(row.id));
    if (uploadFullIds.length > 0) {
      // Their staged files were already unlinked when the row failed.
      await this.db
        .delete(uploadQueue)
        .where(inArray(uploadQueue.id, uploadFullIds));
    }
    const seen = new Set<string>();
    const feedback: FailedUploadFeedback[] = [];
    for (const row of result.rows) {
      const key = `${row.log_type}\u0000${row.session_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      feedback.push({ sessionId: row.session_id, type: row.log_type });
    }
    return feedback;
  }

  /**
   * DD-16: after the newest queued whole-file upload of a coalesced key (`claude`,
   * `claude-subagent`, `tool-calls`) completed, deletes the OLDER `pending` rows of the same
   * `(user_id, session_id, log_type)` — the newest body already replaced them — unlinks their
   * staged files and records one `superseded` measurement per row. Rows another worker holds
   * are left alone (`SKIP LOCKED`); they are processed normally and lose to the ordering guard.
   *
   * Best-effort for the caller: it must never fail the completed upload.
   *
   * @returns the number of rows deleted
   */
  async deleteSupersededRows(row: SupersedingRow): Promise<number> {
    if (!COALESCED_LOG_TYPES.includes(row.logType)) return 0;
    const deleted = await this.db.execute<{
      file_name: string;
      size_bytes: string | number;
      received_at: Date | string;
    }>(sql`${sql.raw(NO_LOG_MARKER)}
      DELETE FROM upload_queue
      WHERE id IN (
        SELECT id FROM upload_queue
        WHERE user_id = ${row.userId}
          AND session_id = ${row.sessionId}
          AND log_type = ${row.logType}
          AND status = 'pending'
          AND id <> ${row.id}
          AND received_at < ${row.receivedAt}
          AND start_line IS NULL
        FOR UPDATE SKIP LOCKED
      )
      RETURNING file_name, size_bytes, received_at
    `);
    if (deleted.rows.length === 0) return 0;

    await Promise.all(
      deleted.rows.map((r) => this.unlinkStagedFile(row.userId, r.file_name)),
    );

    const now = new Date();
    await this.db.insert(uploadQueueMeasurements).values(
      deleted.rows.map((r) => ({
        sessionId: row.sessionId,
        logType: row.logType,
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
        queueLatencyMs: Math.max(
          0,
          now.getTime() - new Date(r.received_at).getTime(),
        ),
        sizeBytes: Number(r.size_bytes),
        outcome: 'superseded' as const,
      })),
    );
    return deleted.rows.length;
  }

  /**
   * After a later upload of the same file `(user, session, log type)` completed, deletes that
   * file's OLDER `failed` rows and unlinks their staged files: the stored log has moved past
   * them, so the failure is healed. Without this a failed row (e.g. `content-hash-mismatch`
   * after a power loss left an empty staged file) stayed forever and every upload answer
   * repeated its warning, so the hook's `broken-upload-file` recommendation never cleared.
   * `rejected_foreign_session` rows are a different status and are not touched.
   *
   * Best-effort for the caller: it must never fail the completed upload.
   *
   * @returns the number of rows deleted
   */
  async deleteHealedFailedRows(row: SupersedingRow): Promise<number> {
    const deleted = await this.db.execute<{ file_name: string }>(sql`
      DELETE FROM upload_queue
      WHERE id IN (
        SELECT id FROM upload_queue
        WHERE user_id = ${row.userId}
          AND session_id = ${row.sessionId}
          AND log_type = ${row.logType}
          AND status = 'failed'
          AND id <> ${row.id}
          AND received_at < ${row.receivedAt}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING file_name
    `);
    await Promise.all(
      deleted.rows.map((r) => this.unlinkStagedFile(row.userId, r.file_name)),
    );
    return deleted.rows.length;
  }

  /**
   * Deletes every `upload_queue` row for the given `sessions.sessionId`
   * strings — any status — as part of a session purge.
   * `upload_queue.session_id` is a plain `varchar`, not a foreign key,
   * so this join has to be done explicitly by the caller
   * (`SessionsService.purgeSessionChildData`) rather than relying on a
   * cascade. Runs inside the caller's transaction (`tx`) so the queue-row
   * deletion and the rest of the purge commit/rollback together.
   *
   * Best-effort unlinks each row's staged file(s) before the row is deleted:
   * a `partially_uploaded` row has no single staged file yet,
   * so every `${uploadId}.chunk*` part-file is removed
   * instead — unless `uploadId` was never set (chunk 0 hasn't landed), in
   * which case there is nothing staged under that name yet and file cleanup
   * is skipped. Any other status unlinks `row.fileName` directly, mirroring
   * `UploadQueueAdminService.clearFailed()`'s pattern.
   */
  async deleteQueueRowsForSessionIds(
    tx: DrizzleDb,
    sessionIdStrs: string[],
  ): Promise<void> {
    if (sessionIdStrs.length === 0) {
      return;
    }

    const rows = await tx
      .select({
        id: uploadQueue.id,
        fileName: uploadQueue.fileName,
        status: uploadQueue.status,
        uploadId: uploadQueue.uploadId,
        userId: uploadQueue.userId,
      })
      .from(uploadQueue)
      .where(inArray(uploadQueue.sessionId, sessionIdStrs));

    if (rows.length === 0) {
      return;
    }

    for (const row of rows) {
      if (row.status === 'partially_uploaded') {
        if (!row.uploadId) {
          // Chunk 0 never landed — nothing staged under this row yet.
          continue;
        }
        await this.unlinkChunkPartFiles(row.userId, row.uploadId);
      } else {
        await this.unlinkStagedFile(row.userId, row.fileName);
      }
    }

    await tx.delete(uploadQueue).where(
      inArray(
        uploadQueue.id,
        rows.map((row) => row.id),
      ),
    );
  }

  /**
   * Deletes every `partially_uploaded` row no chunk has touched since
   * `cutoff` (each chunk bumps `updated_at`), plus its `${uploadId}.chunk*`
   * part-files — a chunked upload the hook abandoned (killed mid-upload,
   * network loss) that would otherwise sit in the queue and the staging dir
   * forever. A late chunk for an expired upload gets the same 400 as any
   * unknown `uploadId`, and the hook re-sends the file on its next run.
   *
   * The row delete comes first and re-checks status/age itself, so a chunk
   * that lands concurrently keeps its row; files are only removed for rows
   * this call actually deleted.
   *
   * @returns the number of rows expired
   */
  async expireStalePartialUploads(cutoff: Date): Promise<number> {
    const expired = await this.db
      .delete(uploadQueue)
      .where(
        and(
          eq(uploadQueue.status, 'partially_uploaded'),
          lt(uploadQueue.updatedAt, cutoff),
        ),
      )
      .returning({
        uploadId: uploadQueue.uploadId,
        userId: uploadQueue.userId,
      });

    for (const row of expired) {
      if (row.uploadId) {
        await this.unlinkChunkPartFiles(row.userId, row.uploadId);
      }
    }
    return expired.length;
  }

  /**
   * Best-effort removes every `${uploadId}.chunk*` part-file from `dir` — a
   * missing/unreadable dir or a missing individual file is not an error
   * (mirrors `clearFailed()`'s tolerance for already-removed files).
   */
  private async unlinkChunkPartFiles(
    userId: number,
    uploadId: string,
  ): Promise<void> {
    let entries: Array<{ name: string; filePath: string }>;
    try {
      entries = await this.listStagedEntries(userId);
    } catch (err) {
      this.logger.warn(
        `Failed to read staging dir while cleaning up chunk files for uploadId=${uploadId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }

    const chunkPattern = new RegExp(`^${escapeRegExp(uploadId)}\\.chunk\\d+$`);
    await Promise.all(
      entries
        .filter((entry) => chunkPattern.test(entry.name))
        .map((entry) => fs.promises.unlink(entry.filePath).catch(() => {})),
    );
  }
}
