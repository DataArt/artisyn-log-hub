import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { and, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { NO_LOG_MARKER } from '../common/sql-logger';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { uploadQueue, uploadQueueMeasurements } from '../database/schema/index';
import { findSessionOwnerId } from './logs.service';
import { OTEL_LOG_TYPE } from './otel-failed-chunks';
import {
  formatFailedUploadWarning,
  LEGACY_QUARANTINE_PREFIX,
} from './upload-error';
import { resolveStagingPath } from './staging-path';
import type { Readable } from 'stream';
import {
  GZIP_RATIO_ENFORCED_AFTER_BYTES,
  getLogsBodyLimitBytes,
  getLogsMaxGzipRatio,
} from '../common/logs-body-limit';
import {
  encodingOfStagedName,
  stagedSuffixFor,
  type BodyEncoding,
  type InflateLimits,
} from './body-encoding';
import {
  inflateStagedFiles,
  isSliceSetRow,
  sliceNamePattern,
  StagedBodyCorruptError,
  uploadFilePattern,
  type StagedBodyRow,
  type StagedFile,
} from './staged-body';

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
 * Processing attempts per row before an error that is worth a retry, or a lost lease, is final.
 * Overridable via `UPLOAD_QUEUE_MAX_ATTEMPTS`; at least 1 (1 = no retry).
 */
const DEFAULT_MAX_ATTEMPTS = 5;

export function uploadMaxAttempts(): number {
  const raw = Number(process.env.UPLOAD_QUEUE_MAX_ATTEMPTS);
  return Number.isInteger(raw) && raw >= 1 ? raw : DEFAULT_MAX_ATTEMPTS;
}

/**
 * The `upload_queue` row `alias` is refused: its file is good and kept for a retry by an admin.
 * Includes the rows quarantined by earlier versions. NULL counts as "no": use `IS [NOT] TRUE`.
 */
function refusedRowSql(alias: 'q' | 'other'): SQL {
  const row = sql.raw(alias);
  return sql`(${row}.status = 'failed' AND (${row}.error_kind = 'refused'
    OR (${row}.error_kind = 'file' AND ${row}.error_message LIKE ${LEGACY_QUARANTINE_PREFIX + '%'})))`;
}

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
  /** Set for an append upload, see `upload_queue.start_line`. */
  startLine: number | null;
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

/**
 * An upload body as the request path accepted it (FR-11): the bytes as received and the
 * encoding they are in. Staged unchanged, the encoding in the file name.
 */
export interface StagedUploadBody {
  bytes: Buffer;
  encoding: BodyEncoding;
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

/** The worker's per-staged-file inflate limits: the ingest routes' own. */
function stagedInflateLimits(): InflateLimits {
  return {
    maxBytes: getLogsBodyLimitBytes(),
    maxRatio: getLogsMaxGzipRatio(),
    ratioAfterBytes: GZIP_RATIO_ENFORCED_AFTER_BYTES,
  };
}

/** A staged body opened by {@link UploadQueueService.openStagedBody}. */
export interface OpenedStagedBody {
  /** The plain body, inflated per staged file under the ingest limits. */
  stream: Readable;
  /** At least one of its staged files is gzip / zstd. */
  compressed: boolean;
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
  private async locateStagedFile(
    userId: number,
    name: string,
  ): Promise<string> {
    const current = this.stagingPath(userId, name);
    if (await isFile(current)) return current;
    const legacy = this.stagingPath(null, name);
    if (await isFile(legacy)) return legacy;
    return current;
  }

  /**
   * The row's staged files in read order (FR-11 of 2026-12-10-otel-loss-waf-heal):
   *
   * - a slice set (`file_name` = `<uploadId>.chunk<N>[.gz|.zst]`, see `isSliceSetRow`): slices
   *   `0..total_chunks-1`, each in whatever encoding it was staged in. An index staged in two
   *   encodings fails as {@link StagedBodyCorruptError} rather than guess.
   * - anything else (a single upload `<epochMs>-<uuid>.raw[.gz|.zst]`, a legacy reassembled
   *   `<uploadId>.raw`, a legacy flat file): that one file.
   *
   * Stale-pointer recovery: a slice-set row whose slices are gone while `<uploadId>.raw` exists
   * (an older server died between unlinking the slices and repointing the row at the reassembled
   * file) reads `<uploadId>.raw`. `presentSlicesOnly` (the admin download of a
   * `partially_uploaded` row) returns the slices that exist instead of failing.
   *
   * A missing file rejects with the real file-system `ENOENT` error (a `server` failure).
   */
  private async resolveStagedFiles(
    row: StagedBodyRow,
    presentSlicesOnly: boolean,
  ): Promise<StagedFile[]> {
    if (!isSliceSetRow(row)) {
      const filePath = await this.locateStagedFile(row.userId, row.fileName);
      // Throws the genuine ENOENT when the file is in neither location.
      await fs.promises.stat(filePath);
      return [
        {
          name: row.fileName,
          filePath,
          encoding: encodingOfStagedName(row.fileName),
        },
      ];
    }

    const uploadId = row.uploadId as string;
    const totalChunks = row.totalChunks as number;
    const pattern = sliceNamePattern(uploadId);
    const byIndex = new Map<number, StagedFile[]>();
    for (const entry of await this.listStagedEntries(row.userId)) {
      const match = pattern.exec(entry.name);
      if (!match) continue;
      const index = Number(match[1]);
      if (index < 0 || index >= totalChunks) continue;
      const list = byIndex.get(index) ?? [];
      list.push({
        name: entry.name,
        filePath: entry.filePath,
        encoding: encodingOfStagedName(entry.name),
      });
      byIndex.set(index, list);
    }

    const files: StagedFile[] = [];
    let missingIndex: number | null = null;
    for (let index = 0; index < totalChunks; index++) {
      const list = byIndex.get(index) ?? [];
      if (list.length > 1) {
        throw new StagedBodyCorruptError(
          `slice ${index} of upload ${uploadId} is staged in more than one encoding`,
        );
      }
      if (list.length === 0) {
        if (missingIndex === null) missingIndex = index;
        continue;
      }
      files.push(list[0]);
    }
    if (missingIndex === null) return files;

    const rawName = `${uploadId}.raw`;
    const rawPath = await this.locateStagedFile(row.userId, rawName);
    if (await isFile(rawPath)) {
      this.logger.warn(
        `Recovered stale pointer for uploadId=${uploadId}: ${row.fileName} was already gone, found and used ${rawName} instead`,
      );
      return [{ name: rawName, filePath: rawPath, encoding: 'identity' }];
    }
    if (presentSlicesOnly && files.length > 0) return files;
    // Throws the genuine ENOENT for the first missing slice.
    await fs.promises.stat(
      this.stagingPath(row.userId, `${uploadId}.chunk${missingIndex}`),
    );
    return files;
  }

  /**
   * The one reader of staged files (FR-11): the plain body of a queue row, inflated per staged
   * file under the ingest limits (`LOGS_MAX_BODY_MB`, `LOGS_MAX_GZIP_RATIO` past 16 MiB, the
   * zstd window cap). Serves the worker parse and content-hash check and the admin file
   * download. Resolves only once every file is found (else rejects with `ENOENT`); the stream
   * then fails with `StagedBodyTooLargeError` / `StagedBodyCorruptError` (no `code`, so they are
   * `file` failures) for a body that breaks a limit or does not inflate.
   */
  async openStagedBody(
    row: StagedBodyRow,
    options: { presentSlicesOnly?: boolean } = {},
  ): Promise<OpenedStagedBody> {
    const files = await this.resolveStagedFiles(
      row,
      options.presentSlicesOnly === true,
    );
    return {
      stream: inflateStagedFiles(files, stagedInflateLimits()),
      compressed: files.some((file) => file.encoding !== 'identity'),
    };
  }

  /**
   * For each row: its complete staged file set is still on disk, so it can be processed again.
   * Lists each user's staging directory once. A directory that cannot be read counts as "no".
   */
  async stagedFilesKept(rows: readonly StagedBodyRow[]): Promise<boolean[]> {
    const namesByUser = new Map<number, Set<string>>();
    for (const { userId } of rows) {
      if (namesByUser.has(userId)) continue;
      let names: string[] = [];
      try {
        names = (await this.listStagedEntries(userId)).map((e) => e.name);
      } catch (err) {
        this.logger.warn(
          `Failed to list the staged files of userId=${userId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      namesByUser.set(userId, new Set(names));
    }
    return rows.map((row) => {
      const names = namesByUser.get(row.userId) ?? new Set<string>();
      if (!isSliceSetRow(row)) return names.has(row.fileName);
      if (names.has(`${row.uploadId}.raw`)) return true;
      for (let index = 0; index < Number(row.totalChunks); index++) {
        const slice = `${row.uploadId}.chunk${index}`;
        if (!['', '.gz', '.zst'].some((suffix) => names.has(slice + suffix))) {
          return false;
        }
      }
      return true;
    });
  }

  /**
   * The one deleter of staged files (FR-11): best-effort removes the row's whole file set at
   * both its per-user and its legacy location — the named file, and for a chunked upload every
   * `<uploadId>.chunk<N>` slice in any encoding plus the legacy reassembled `<uploadId>.raw`. A
   * missing file, a missing directory or an invalid name is not an error.
   */
  async unlinkStagedBody(row: StagedBodyRow): Promise<void> {
    for (const owner of [row.userId, null]) {
      let target: string;
      try {
        target = this.stagingPath(owner, row.fileName);
      } catch {
        break;
      }
      await fs.promises.unlink(target).catch(() => {});
    }
    if (!row.uploadId) return;

    let entries: Array<{ name: string; filePath: string }>;
    try {
      entries = await this.listStagedEntries(row.userId);
    } catch (err) {
      this.logger.warn(
        `Failed to read staging dir while cleaning up files of uploadId=${row.uploadId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    const pattern = uploadFilePattern(row.uploadId);
    await Promise.all(
      entries
        .filter((entry) => pattern.test(entry.name))
        .map((entry) => fs.promises.unlink(entry.filePath).catch(() => {})),
    );
  }

  /**
   * Best-effort context for an `ENOENT` on a row's staged body: the staged names in the row's
   * per-user and legacy dirs that start with its `uploadId` (chunked uploads) or `sessionId`.
   * Stored in the failed row's `errorMessage` so the admin Upload Queue tab shows enough to
   * diagnose a missing file without shell access.
   */
  async diagnoseMissingStagedBody(row: {
    userId: number;
    uploadId: string | null;
    sessionId: string;
  }): Promise<string> {
    try {
      const entries = await this.listStagedEntries(row.userId);
      const prefix = row.uploadId ?? row.sessionId;
      const matches = entries
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(prefix));
      return matches.length > 0
        ? `related files found in staging dir: ${matches.join(', ')}`
        : `no related files found in staging dir for prefix=${prefix}`;
    } catch (err) {
      return `could not list staging dir for diagnosis: ${
        err instanceof Error ? err.message : String(err)
      }`;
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
   * Writes the upload body to a staging file exactly as received and inserts a `pending`
   * `upload_queue` row referencing it. On a write failure, logs via
   * `Logger.error` (surfaces in the admin Error Logs tab)
   * before rethrowing so the caller (`LogsV2Controller`) can 500 without
   * ever inserting a queue row for a file that doesn't exist.
   *
   * FR-11 (2026-12-10-otel-loss-waf-heal): nothing is inflated here. The file name carries the
   * body's encoding (`<epochMs>-<uuid>.raw`, `.raw.gz`, `.raw.zst`) and the worker inflates it
   * through `openStagedBody`. `size_bytes` is the staged (as-received) size, an indicator.
   *
   * `contentSha256` (DD-24) is the sha256 hex the hook declared for the body; a malformed value
   * is ignored. The queue worker fails the row with `content-hash-mismatch` when the staged body
   * does not match it.
   *
   * `startLine` is set only for an append upload (`POST /api/v2/logs/append`): the body is the
   * delta starting at that 0-based line of the stored log. `null` marks a full upload.
   */
  async saveRawUpload(
    body: StagedUploadBody,
    meta: SaveRawUploadMeta,
    contentSha256: string | null = null,
    startLine: number | null = null,
  ): Promise<void> {
    // Leading epoch-millis timestamp keeps filenames
    // sorted in received order; trailing UUID keeps uniqueness under
    // concurrent uploads landing in the same millisecond.
    const fileName = `${Date.now()}-${randomUUID()}.raw${stagedSuffixFor(body.encoding)}`;
    let filePath: string;

    try {
      await this.ensureUserStagingDir(meta.userId);
      filePath = this.stagingPath(meta.userId, fileName);
      await fs.promises.writeFile(filePath, body.bytes);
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
        sizeBytes: body.bytes.length,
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
   * Stages one slice of a chunked upload as received (FR-11 of 2026-12-10-otel-loss-waf-heal):
   * `<uploadId>.chunk<N>[.gz|.zst]`, the suffix naming the slice's own encoding, so one upload
   * may mix slice encodings. Nothing is concatenated or inflated; the worker reads slices
   * `0..total_chunks-1` in order through `openStagedBody`.
   *
   * Serialised per `uploadId` by a transaction-scoped advisory lock (a row lock cannot cover
   * slice 0, which creates the row). Under it:
   *
   * - a row that exists and is no longer `partially_uploaded` (the set is complete, the worker
   *   owns it) → `{ complete: true }`, nothing written: a late or duplicate slice is idempotent;
   * - otherwise the slice is written to a temp name and renamed into place, and the same index's
   *   file in any other encoding is removed (a slice resent in another encoding replaces it);
   * - progress is the set of distinct slice indexes on disk (temp names never count);
   * - slice 0 creates the `partially_uploaded` row (pointing at `<uploadId>.chunk0`, which marks
   *   it as a slice set), later slices refresh its counters;
   * - the slice that completes the set flips the row with
   *   `UPDATE … SET status = 'pending' WHERE status = 'partially_uploaded'`, so exactly one
   *   request wins; it answers `{ complete: true }`.
   *
   * `contentSha256` (DD-24) is the sha256 hex of the WHOLE plain body, taken from chunk 0
   * only (ignored on later chunks and when malformed).
   */
  async saveChunk(
    body: StagedUploadBody,
    meta: SaveChunkMeta,
    contentSha256?: string | null,
  ): Promise<{ complete: boolean }> {
    const declaredSha256 =
      meta.chunkIndex === 0 ? normalizeContentSha256(contentSha256) : null;
    const sliceBase = `${meta.uploadId}.chunk${meta.chunkIndex}`;
    const suffix = stagedSuffixFor(body.encoding);

    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${'upload-chunks:' + meta.uploadId}, 0))`,
      );
      const [existing] = await tx
        .select({ id: uploadQueue.id, status: uploadQueue.status })
        .from(uploadQueue)
        .where(
          and(
            eq(uploadQueue.uploadId, meta.uploadId),
            eq(uploadQueue.userId, meta.userId),
          ),
        )
        .limit(1);

      if (existing && existing.status !== 'partially_uploaded') {
        this.logger.log(
          `Late slice ignored: uploadId=${meta.uploadId} chunkIndex=${meta.chunkIndex} row status=${existing.status}`,
        );
        return { complete: true };
      }
      if (!existing && meta.chunkIndex > 0) {
        // The controller validates this before ever calling saveChunk() with chunkIndex > 0 —
        // reaching here means the row disappeared between validation and staging (e.g. the
        // partial-upload sweep); surface it as a hard failure rather than fabricating a row.
        throw new Error(
          `No upload_queue row found for uploadId=${meta.uploadId} (chunkIndex=${meta.chunkIndex})`,
        );
      }

      const slicePath = await this.writeSlice(meta, sliceBase, suffix, body);
      const { chunksReceived, bytesReceived } = await this.deriveChunkProgress(
        meta.userId,
        meta.uploadId,
        meta.totalChunks,
      );

      let rowId: number;
      if (existing) {
        rowId = existing.id;
        await tx
          .update(uploadQueue)
          .set({
            chunksReceived,
            ...(meta.chunkIndex === 0 ? { totalChunks: meta.totalChunks } : {}),
            ...(declaredSha256 !== null
              ? { contentSha256: declaredSha256 }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(uploadQueue.id, existing.id));
      } else {
        try {
          const [inserted] = await tx
            .insert(uploadQueue)
            .values({
              fileName: `${meta.uploadId}.chunk0`,
              sizeBytes: meta.totalSize ?? bytesReceived,
              sessionId: meta.sessionId,
              logType: meta.logType,
              userId: meta.userId,
              parentSessionId: meta.parentSessionId,
              workflowRunId: meta.workflowRunId,
              // Always `partially_uploaded`, even for a single slice: only the completing slice
              // flips the row to `pending`, so the worker never claims an incomplete set.
              status: 'partially_uploaded',
              uploadId: meta.uploadId,
              chunksReceived,
              totalChunks: meta.totalChunks,
              harnessSnapshotId: meta.harnessSnapshotId,
              okfSnapshotId: meta.okfSnapshotId,
              agentDescription: meta.agentDescription ?? null,
              workflowPhase: meta.workflowPhase ?? null,
              contentSha256: declaredSha256,
            })
            .returning({ id: uploadQueue.id });
          rowId = inserted.id;
        } catch (err) {
          // FR-10: without the row nothing would ever expire or drain the staged slice.
          await fs.promises.unlink(slicePath).catch(() => {});
          throw err;
        }
      }

      if (chunksReceived < meta.totalChunks) {
        return { complete: false };
      }

      const flipped = await tx
        .update(uploadQueue)
        .set({
          status: 'pending',
          chunksReceived: meta.totalChunks,
          // A completed slice set is a new body: a fresh attempt budget, no stale error.
          attempts: 0,
          errorMessage: null,
          errorKind: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(uploadQueue.id, rowId),
            eq(uploadQueue.status, 'partially_uploaded'),
          ),
        )
        .returning({ id: uploadQueue.id });
      if (flipped.length > 0) {
        this.logger.log(
          `Upload uploadId=${meta.uploadId} complete: ${meta.totalChunks} slice(s) staged, queued as pending`,
        );
      }
      return { complete: true };
    });
  }

  /**
   * Writes one slice under a temp name and renames it to `<sliceBase><suffix>`, then removes the
   * same index's file in every other encoding (both staging locations), so an index never keeps
   * two encodings. Resolves the slice's path. Runs under `saveChunk`'s per-upload lock.
   */
  private async writeSlice(
    meta: SaveChunkMeta,
    sliceBase: string,
    suffix: '' | '.gz' | '.zst',
    body: StagedUploadBody,
  ): Promise<string> {
    const sliceName = `${sliceBase}${suffix}`;
    let slicePath: string;
    try {
      await this.ensureUserStagingDir(meta.userId);
      slicePath = this.stagingPath(meta.userId, sliceName);
      // The temp name never matches `sliceNamePattern`, so progress never counts it; the
      // deleter's `uploadFilePattern` still removes a leftover one with the upload.
      const tempPath = this.stagingPath(
        meta.userId,
        `${sliceName}.tmp-${randomUUID()}`,
      );
      try {
        await fs.promises.writeFile(tempPath, body.bytes);
        await fs.promises.rename(tempPath, slicePath);
      } catch (err) {
        await fs.promises.unlink(tempPath).catch(() => {});
        throw err;
      }
    } catch (err) {
      this.logger.error(
        `Failed to stage chunk uploadId=${meta.uploadId} chunkIndex=${meta.chunkIndex}/${meta.totalChunks}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        err instanceof Error ? err.stack : undefined,
      );
      throw err;
    }

    const otherNames = (['', '.gz', '.zst'] as const)
      .filter((other) => other !== suffix)
      .map((other) => `${sliceBase}${other}`);
    await Promise.all(
      otherNames.flatMap((name) =>
        [meta.userId, null].map((owner) =>
          fs.promises.unlink(this.stagingPath(owner, name)).catch(() => {}),
        ),
      ),
    );
    // A same-named slice left in the legacy flat dir would shadow nothing (the per-user one is
    // listed first), but is removed too so the set stays unambiguous.
    await fs.promises.unlink(this.stagingPath(null, sliceName)).catch(() => {});
    return slicePath;
  }

  /**
   * Scans the staging dirs for the upload's slices (`<uploadId>.chunk<N>` in any encoding,
   * indexes `0..totalChunks-1`) and counts the DISTINCT indexes, summing their sizes —
   * deliberately derived from disk on every call rather than incremented, so duplicate,
   * retried or re-encoded slice requests are naturally idempotent. Temp names never match.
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

    const pattern = sliceNamePattern(uploadId);
    const seen = new Set<number>();
    let bytesReceived = 0;

    for (const entry of entries) {
      const match = pattern.exec(entry.name);
      if (!match) {
        continue;
      }
      const idx = Number(match[1]);
      if (idx < 0 || idx >= totalChunks || seen.has(idx)) {
        continue;
      }
      const stat = await fs.promises.stat(entry.filePath).catch(() => null);
      if (!stat) continue;
      seen.add(idx);
      bytesReceived += stat.size;
    }

    return { chunksReceived: seen.size, bytesReceived };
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
        userId: uploadQueue.userId,
        sessionId: uploadQueue.sessionId,
        fileName: uploadQueue.fileName,
        sizeBytes: uploadQueue.sizeBytes,
        uploadId: uploadQueue.uploadId,
        totalChunks: uploadQueue.totalChunks,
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

    const kept = await this.stagedFilesKept(rows);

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
      ...rows.map((row, i) => formatFailedUploadWarning(row, kept[i])),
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
   * hook's full re-send replaces them, so they have nothing left to report. Such a row is held
   * back while a refused upload of the same file exists or its retry is still in the queue: the
   * whole file would only be refused again. (An append is processed only when no older upload of
   * its file is queued, so an older queued one is always a retry.)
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
        SELECT q.id FROM upload_queue q
        WHERE q.user_id = ${userId}
          AND q.status = 'failed'
          AND q.error_kind = 'server'
          AND q.failure_delivered = false
          AND (q.error_message IS DISTINCT FROM ${UPLOAD_FULL_REASON} OR NOT EXISTS (
            SELECT 1 FROM upload_queue other
            WHERE other.user_id = q.user_id
              AND other.session_id = q.session_id
              AND other.log_type = q.log_type
              AND (${refusedRowSql('other')}
                OR (other.status IN ('pending', 'processing')
                  AND (other.received_at, other.id) < (q.received_at, q.id)))))
        ORDER BY q.id
        LIMIT ${FAILED_UPLOADS_MAX}
        FOR UPDATE OF q SKIP LOCKED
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
   * Deletes the older `upload-full` rows of the same file: one request for the whole file is
   * enough. Without this a request that is held back would add a row with every append.
   */
  async deleteRepeatedUploadFullRows(row: SupersedingRow): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM upload_queue
      WHERE id IN (
        SELECT id FROM upload_queue
        WHERE user_id = ${row.userId}
          AND session_id = ${row.sessionId}
          AND log_type = ${row.logType}
          AND status = 'failed'
          AND error_message = ${UPLOAD_FULL_REASON}
          AND (received_at, id) < (${row.receivedAt}, ${row.id})
        FOR UPDATE SKIP LOCKED
      )
    `);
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
      upload_id: string | null;
      total_chunks: number | null;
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
      RETURNING file_name, upload_id, total_chunks, size_bytes, received_at
    `);
    if (deleted.rows.length === 0) return 0;

    await Promise.all(
      deleted.rows.map((r) =>
        this.unlinkStagedBody({
          userId: row.userId,
          fileName: r.file_name,
          uploadId: r.upload_id,
          totalChunks: r.total_chunks,
        }),
      ),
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
   * A refused row holds good content, so it goes only when the completed upload has that content
   * too: a whole file. An append and an OTEL chunk have only their own lines. The same goes for a
   * request for the whole file (`upload-full`), which may be held back for long.
   *
   * Best-effort for the caller: it must never fail the completed upload.
   *
   * @returns the number of rows deleted
   */
  async deleteHealedFailedRows(row: SupersedingRow): Promise<number> {
    const isWholeFile = row.startLine === null && row.logType !== OTEL_LOG_TYPE;
    const deleted = await this.db.execute<{
      file_name: string;
      upload_id: string | null;
      total_chunks: number | null;
    }>(sql`
      DELETE FROM upload_queue
      WHERE id IN (
        SELECT q.id FROM upload_queue q
        WHERE q.user_id = ${row.userId}
          AND q.session_id = ${row.sessionId}
          AND q.log_type = ${row.logType}
          AND q.status = 'failed'
          AND q.id <> ${row.id}
          AND q.received_at < ${row.receivedAt}
          ${
            isWholeFile
              ? sql``
              : sql`AND ${refusedRowSql('q')} IS NOT TRUE
                  AND q.error_message IS DISTINCT FROM ${UPLOAD_FULL_REASON}`
          }
        FOR UPDATE SKIP LOCKED
      )
      RETURNING file_name, upload_id, total_chunks
    `);
    await Promise.all(
      deleted.rows.map((r) =>
        this.unlinkStagedBody({
          userId: row.userId,
          fileName: r.file_name,
          uploadId: r.upload_id,
          totalChunks: r.total_chunks,
        }),
      ),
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
   * Best-effort unlinks each row's staged file set before the row is deleted, through the one
   * deleter `unlinkStagedBody` — for any status: a single file, or every slice of a chunked
   * upload (`partially_uploaded` or a completed slice set) plus the legacy `<uploadId>.raw`.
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
        uploadId: uploadQueue.uploadId,
        totalChunks: uploadQueue.totalChunks,
        userId: uploadQueue.userId,
      })
      .from(uploadQueue)
      .where(inArray(uploadQueue.sessionId, sessionIdStrs));

    if (rows.length === 0) {
      return;
    }

    for (const row of rows) {
      await this.unlinkStagedBody(row);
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
        fileName: uploadQueue.fileName,
        uploadId: uploadQueue.uploadId,
        totalChunks: uploadQueue.totalChunks,
        userId: uploadQueue.userId,
      });

    for (const row of expired) {
      await this.unlinkStagedBody(row);
    }
    return expired.length;
  }
}
