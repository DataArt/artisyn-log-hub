import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ZipArchive, type Archiver, type EntryData } from 'archiver';
import {
  and,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  lte,
  sql,
} from 'drizzle-orm';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import * as yauzl from 'yauzl';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  logRepositories,
  logs,
  repositories,
  sessionFileStats,
  sessionStats,
  sessions,
  teams,
  users,
} from '../database/schema/index';
import {
  EXPORT_FORMAT_VERSION,
  EXPORT_IMPORT_CHUNK_SIZE,
  type ExportMetaJson,
  type SessionJson,
  isSafeZipEntryPath,
  readZipEntry,
  resolveExportImportStagingDir,
  serializeArrayToJsonl,
} from './export-import-zip';
import { sanitizeAgentMeta } from './agent-meta-param';
import {
  IngestTempFiles,
  type TempScope,
} from './body-blocks/ingest-temp-files.service';
import { LineTooLongError } from './body-blocks/line-reader';
import { type DrizzleTx, LogBodyReader } from './body-blocks/log-body-reader';
import { logTextBytesText } from './body-blocks/log-body.sql';
import { ExportImportJobsService } from './export-import-jobs.service';
import { IMPORT_LINE_LIMIT, ImportLimitError } from './import-limits';
import { type SpooledUpload, spoolUpload } from './ingest-body';
import { IngestProgress } from './ingest-progress';
import { NdjsonTolerance } from './ndjson-parser';
import { loadHarnessSnapshot } from './harness-snapshot';
import { teamSessionCondition } from './team-member-repos.sql';
import {
  projectHarnessSnapshotForViewer,
  stripArtisynLine,
  viewerIsSessionOwner,
} from './harness-viewer-projection';
import {
  externalKeyCompareForm,
  loadBoundOkfExternalSnapshots,
  OKF_EXTERNAL_SNAPSHOT_LINE_TYPE,
} from './okf/okf-external-snapshot';
import { loadOkfSnapshot } from './okf/okf-snapshot';
import {
  findForeignAuthorEmails,
  findForeignSessionIds,
  type ImportSessionInput,
  LogsService,
} from './logs.service';
import type { AuthUser, RepositoryRow } from './repositories.service';
import { RepositoriesService } from './repositories.service';
import {
  type ImportConflict,
  type ImportConflictReason,
  importConflictRaceMessage,
} from './upload-warnings';
import { TeamsService } from '../teams/teams.service';

export type ExportImportScope = 'all' | 'dateRange' | 'sessionIds';

export interface ScopeFilters {
  from?: string;
  to?: string;
  sessionIds?: string[];
}

/** Size of an export. */
export interface ScopeSummary {
  /** Number of sessions the export would hold, sub-agents not counted. */
  sessionCount: number;
  /** Size of their logs in bytes before compression, without those of sub-agents. */
  approxUncompressedBytes: number;
}

interface MatchingSessionRow {
  sessionRowId: number;
  sessionId: string;
  parentSessionId: string | null;
  workflowRunId: string | null;
  /** DD-14: non-null when a harness snapshot (DD-9) is bound to this session. */
  harnessSnapshotId: string | null;
  /** Non-null when an OKF snapshot is bound to this (root) session (DD-21). */
  okfSnapshotId: string | null;
  /** Sub-agent `.meta.json` labels (DD-14) — `null` for root sessions. */
  agentDescription: string | null;
  workflowPhase: string | null;
}

/**
 * A staged import archive whose `session.json` entries fail validation (invalid
 * JSON, a bad `sessionId`/`parentSessionId`, a non-object `logs`, a non-string
 * author `userEmail`, or a `sessionId` repeated across two entries). Thrown by
 * `findImportConflicts()` at upload/confirm time, in every auth mode.
 */
export class ImportArchiveInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportArchiveInvalidError';
  }
}

/** What the lines added to an exported `artisyn.jsonl` depend on, from the stored lines. */
interface ArtisynBodyMarks {
  hasHarnessSnapshotRef: boolean;
  /** `okfSnapshotId` of the first line of each type. */
  firstOkfIdByType: Map<unknown, unknown>;
  /** Snapshot id of the last external OKF line of each key (`externalKeyCompareForm`). */
  lastExternalIdByKey: Map<string, unknown>;
}

/** One log as it goes to its `.jsonl` entry. */
interface ExportedLog {
  logId: number;
  /** Lines before and after the stored ones. */
  before?: object[];
  after?: object[];
  /** Applied to each stored line. */
  project?: (line: unknown) => unknown;
}

/** The entries of one session folder that the import has read so far. */
interface ImportedFolder {
  name: string;
  /** Owns the files of `claude` and `artisyn`. */
  scope: TempScope;
  meta: SessionJson | null;
  claude: SpooledUpload | null;
  artisyn: SpooledUpload | null;
}

/** `sessions.session_id` is `varchar(255)`. */
const MAX_SESSION_ID_LENGTH = 255;

/** What the conflict pre-check needs from one `session.json`. */
interface SessionJsonCheckInfo {
  sessionId: string;
  parentSessionId: string | null;
  /** Normalised (`trim().toLowerCase()`), distinct. */
  authorEmails: string[];
}

function isValidSessionIdValue(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SESSION_ID_LENGTH
  );
}

function normaliseAuthorEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Export/import job logic for one repository's sessions. New sibling to `RepositoriesService`/`LogsService`,
 * not more methods on either — this class owns the
 * scope-preview query, the export job runner (zip build), the uploaded-zip
 * meta parser, and the import job runner (zip extraction + `logs` writes).
 */
@Injectable()
export class RepositoryExportImportService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repositoriesService: RepositoriesService,
    private readonly exportImportJobsService: ExportImportJobsService,
    private readonly logsService: LogsService,
    private readonly teamsService: TeamsService,
    private readonly configService: ConfigService,
    private readonly bodyReader: LogBodyReader,
    private readonly tempFiles: IngestTempFiles,
  ) {}

  /** `AUTH_MODE=none` — one effective user, so no ownership checks apply. */
  private isSingleUserMode(): boolean {
    return this.configService.get<string>('AUTH_MODE') === 'none';
  }

  /**
   * Session count + approximate uncompressed size for
   * one export/import scope — the fast synchronous preview request/response
   * round trip that precedes starting a background export job.
   */
  async getScopeSummary(
    user: AuthUser,
    repoId: number,
    teamId: number | undefined,
    scope: ExportImportScope,
    filters: ScopeFilters,
  ): Promise<ScopeSummary> {
    const matching = await this.resolveMatchingSessions(
      user,
      repoId,
      teamId,
      scope,
      filters,
    );

    if (matching.length === 0) {
      return { sessionCount: 0, approxUncompressedBytes: 0 };
    }

    const approxUncompressedBytes = await this.sumLogBytes(
      matching.map((m) => m.sessionRowId),
    );

    return { sessionCount: matching.length, approxUncompressedBytes };
  }

  /**
   * Builds the export zip for `jobId` in batches of `EXPORT_IMPORT_CHUNK_SIZE`
   * sessions, yielding the event loop between batches,
   * and reports progress via `ExportImportJobsService.updateProgress()` after
   * each batch. Never throws — every failure path reports `fail()` on the job
   * row instead, since the controller calls this without awaiting it.
   */
  async runExportJob(
    jobId: string,
    user: AuthUser,
    repo: RepositoryRow,
    repoId: number,
    teamId: number | undefined,
    scope: ExportImportScope,
    filters: ScopeFilters,
    description: string | undefined,
  ): Promise<void> {
    try {
      const matching = await this.resolveMatchingSessions(
        user,
        repoId,
        teamId,
        scope,
        filters,
      );
      const total = matching.length;
      await this.exportImportJobsService.updateProgress(jobId, 0, total);

      let teamName: string | undefined;
      if (teamId !== undefined) {
        const [team] = await this.db
          .select({ name: teams.name })
          .from(teams)
          .where(eq(teams.id, teamId));
        teamName = team?.name;
      }

      const approxUncompressedBytes = await this.sumLogBytes(
        matching.map((m) => m.sessionRowId),
      );

      const meta: ExportMetaJson = {
        formatVersion: EXPORT_FORMAT_VERSION,
        createdAt: new Date().toISOString(),
        sourceHost: os.hostname(),
        sourceRepoUrl: repo.repoUrl,
        sourceRepoContext:
          teamId !== undefined
            ? { type: 'team', teamId, teamName }
            : { type: 'personal' },
        description,
        sessionCount: total,
        approxUncompressedBytes,
      };

      const stagingDir = resolveExportImportStagingDir();
      const fileName = `${jobId}.zip`;
      const filePath = path.join(stagingDir, fileName);

      await this.writeExportZip(
        filePath,
        meta,
        matching,
        jobId,
        total,
        user.id,
      );

      await this.exportImportJobsService.complete(jobId, {
        resultFilePath: filePath,
        resultFileName: fileName,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.exportImportJobsService.fail(jobId, message);
    }
  }

  /**
   * Streams just the `meta.json` entry out of an uploaded (not yet
   * confirmed) zip via `yauzl` — never writes anything to disk, and never
   * buffers the rest of the archive. Validates
   * `formatVersion`; throws a descriptive `Error` on any
   * problem (missing `meta.json`, unparseable JSON, unsupported version) for
   * the caller to surface as a 422.
   */
  async parseUploadedZipMeta(stagedFilePath: string): Promise<ExportMetaJson> {
    const zipfile = await yauzl.openPromise(stagedFilePath, {
      lazyEntries: true,
    });
    try {
      for await (const entry of zipfile.eachEntry()) {
        if (entry.fileName !== 'meta.json') continue;

        const raw = await this.readZipEntryToString(zipfile, entry);
        let parsed: ExportMetaJson;
        try {
          parsed = JSON.parse(raw) as ExportMetaJson;
        } catch {
          throw new Error('meta.json is not valid JSON');
        }
        if (parsed.formatVersion !== EXPORT_FORMAT_VERSION) {
          throw new Error(
            `Unsupported export formatVersion: ${parsed.formatVersion}`,
          );
        }
        return parsed;
      }
    } finally {
      zipfile.close();
    }
    throw new Error('Uploaded zip is missing meta.json');
  }

  /**
   * Conflict pre-check of a staged import zip against `importerId`, run by the
   * upload and confirm handlers before any write.
   *
   * Reads only `sessions/<id>/session.json` entries (lazily, zip-slip-checked,
   * entry-size-limited exactly like `runImportJob`) and validates each one in
   * every auth mode — an invalid one, or a `sessionId` repeated across two
   * entries, throws `ImportArchiveInvalidError`. Under `AUTH_MODE=none` it
   * returns `[]` after validating, without any query. Otherwise it reports
   * every `(sessionId, reason)` pair once:
   * - `foreign-session` — the (non-deleted) session has a log of another user;
   * - `foreign-parent` — the parent session (soft-deleted ones included) has a
   *   log of another user;
   * - `foreign-author` — a `logs.claude`/`logs.artisyn` author email belongs to
   *   another registered (non-placeholder) user.
   *
   * Unsafe entry paths and import-limit errors propagate as thrown errors.
   */
  async findImportConflicts(
    stagedFilePath: string,
    importerId: number,
  ): Promise<ImportConflict[]> {
    const infos: SessionJsonCheckInfo[] = [];
    const seenSessionIds = new Set<string>();

    const zipfile = await yauzl.openPromise(stagedFilePath, {
      lazyEntries: true,
    });
    try {
      for await (const entry of zipfile.eachEntry()) {
        if (!isSafeZipEntryPath(entry.fileName)) {
          throw new Error(`Unsafe zip entry path: ${entry.fileName}`);
        }
        if (!/^sessions\/[^/]+\/session\.json$/.test(entry.fileName)) continue;

        const raw = await this.readZipEntryToString(zipfile, entry);
        const info = this.parseSessionJsonForCheck(raw, entry.fileName);
        if (seenSessionIds.has(info.sessionId)) {
          throw new ImportArchiveInvalidError(
            `Invalid import archive: sessionId ${info.sessionId} appears in more than one session.json`,
          );
        }
        seenSessionIds.add(info.sessionId);
        infos.push(info);
      }
    } finally {
      zipfile.close();
    }

    if (this.isSingleUserMode() || infos.length === 0) return [];

    const foreignSessions = new Set(
      await findForeignSessionIds(
        this.db,
        infos.map((i) => i.sessionId),
        importerId,
        { includeDeleted: false },
      ),
    );
    const parentIds = infos
      .map((i) => i.parentSessionId)
      .filter((id): id is string => id !== null);
    const foreignParents = new Set(
      parentIds.length > 0
        ? await findForeignSessionIds(this.db, parentIds, importerId, {
            includeDeleted: true,
          })
        : [],
    );
    const allEmails = infos.flatMap((i) => i.authorEmails);
    const foreignEmails = new Set(
      allEmails.length > 0
        ? await findForeignAuthorEmails(this.db, allEmails, importerId)
        : [],
    );

    const conflicts: ImportConflict[] = [];
    for (const info of infos) {
      const push = (reason: ImportConflictReason): void => {
        conflicts.push({ sessionId: info.sessionId, reason });
      };
      if (foreignSessions.has(info.sessionId)) push('foreign-session');
      if (info.authorEmails.some((email) => foreignEmails.has(email))) {
        push('foreign-author');
      }
      if (
        info.parentSessionId !== null &&
        foreignParents.has(info.parentSessionId)
      ) {
        push('foreign-parent');
      }
    }
    return conflicts;
  }

  /**
   * Validates one raw `session.json` for `findImportConflicts()` and extracts
   * what the pre-check needs. Throws `ImportArchiveInvalidError` on invalid
   * JSON, a `sessionId` that is not a non-empty string of at most 255
   * characters, a `parentSessionId` that is neither null nor such a string, a
   * non-object `logs`, or a present `logs.claude`/`logs.artisyn` whose
   * `userEmail` is not a string. Author emails come back normalised.
   */
  private parseSessionJsonForCheck(
    raw: string,
    entryName: string,
  ): SessionJsonCheckInfo {
    const invalid = (reason: string): ImportArchiveInvalidError =>
      new ImportArchiveInvalidError(
        `Invalid import archive: ${entryName} ${reason}`,
      );

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw invalid('is not valid JSON');
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw invalid('is not a JSON object');
    }
    const json = parsed as Record<string, unknown>;

    const sessionId = json['sessionId'];
    if (!isValidSessionIdValue(sessionId)) {
      throw invalid(
        `has an invalid sessionId (must be a non-empty string of at most ${MAX_SESSION_ID_LENGTH} characters)`,
      );
    }
    const parentRaw = json['parentSessionId'] ?? null;
    let parentSessionId: string | null = null;
    if (parentRaw !== null) {
      if (!isValidSessionIdValue(parentRaw)) {
        throw invalid(
          `has an invalid parentSessionId (must be null or a non-empty string of at most ${MAX_SESSION_ID_LENGTH} characters)`,
        );
      }
      parentSessionId = parentRaw;
    }
    const logsRaw = json['logs'];
    if (
      typeof logsRaw !== 'object' ||
      logsRaw === null ||
      Array.isArray(logsRaw)
    ) {
      throw invalid('has no logs object');
    }
    const logsObj = logsRaw as Record<string, unknown>;

    const emails = new Set<string>();
    for (const logType of ['claude', 'artisyn'] as const) {
      const entry = logsObj[logType];
      if (entry === undefined || entry === null) continue;
      const email =
        typeof entry === 'object'
          ? (entry as Record<string, unknown>)['userEmail']
          : undefined;
      if (typeof email !== 'string') {
        throw invalid(`has a non-string logs.${logType}.userEmail`);
      }
      emails.add(normaliseAuthorEmail(email));
    }

    return {
      sessionId,
      parentSessionId,
      authorEmails: [...emails],
    };
  }

  /**
   * Extracts and writes every session in an already-confirmed import job's
   * staged zip. Sessions are grouped and written
   * one at a time as their three files (`session.json`, `claude.jsonl`,
   * `artisyn.jsonl`) are encountered — `runExportJob` always appends them
   * together in that order. A transcript goes line by line to temporary files,
   * so one line of it is held in memory at a time. Every entry path is zip-slip-checked
   * before it is ever read; the whole job aborts with an
   * error status on the first unsafe entry or unsupported `formatVersion`.
   * Never throws — every failure path reports `fail()` on the job row
   * instead, since the controller calls this without awaiting it.
   */
  async runImportJob(
    jobId: string,
    stagedFilePath: string,
    targetRepoUrl: string,
    targetUserId: number,
    teamId?: number,
  ): Promise<void> {
    let processed = 0;
    let current: ImportedFolder | null = null;
    const processedAuthorIds = new Set<number>();

    const finishFolder = async (folder: ImportedFolder): Promise<void> => {
      try {
        // session.json was never seen for this folder — nothing to import.
        if (folder.meta === null) return;
        await this.importOneSession(
          folder,
          folder.meta,
          targetRepoUrl,
          targetUserId,
          teamId,
          processedAuthorIds,
        );
      } finally {
        await folder.scope.dispose();
      }

      processed += 1;
      if (processed % EXPORT_IMPORT_CHUNK_SIZE === 0) {
        await this.exportImportJobsService.updateProgress(jobId, processed);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    };

    try {
      const zipfile = await yauzl.openPromise(stagedFilePath, {
        lazyEntries: true,
      });
      try {
        for await (const entry of zipfile.eachEntry()) {
          // Zip-slip guard — checked for every entry
          // before it is ever read.
          if (!isSafeZipEntryPath(entry.fileName)) {
            throw new Error(`Unsafe zip entry path: ${entry.fileName}`);
          }
          if (entry.fileName.endsWith('/')) continue; // directory marker

          if (entry.fileName === 'meta.json') {
            // Re-validated here defensively — parseUploadedZipMeta already
            // checked this at upload time, but a confirm request could in
            // theory race a stale/corrupted staged file.
            const raw = await this.readZipEntryToString(zipfile, entry);
            const meta = JSON.parse(raw) as ExportMetaJson;
            if (meta.formatVersion !== EXPORT_FORMAT_VERSION) {
              throw new Error(
                `Unsupported export formatVersion: ${meta.formatVersion}`,
              );
            }
            continue;
          }

          const match =
            /^sessions\/([^/]+)\/(session\.json|claude\.jsonl|artisyn\.jsonl)$/.exec(
              entry.fileName,
            );
          if (!match) continue; // ignore unknown entries

          const [, name, kind] = match;

          if (current !== null && current.name !== name) {
            await finishFolder(current);
            current = null;
          }
          current ??= {
            name,
            scope: this.tempFiles.scope(),
            meta: null,
            claude: null,
            artisyn: null,
          };

          if (kind === 'session.json') {
            const raw = await this.readZipEntryToString(zipfile, entry);
            current.meta = JSON.parse(raw) as SessionJson;
          } else {
            const logType = kind === 'claude.jsonl' ? 'claude' : 'artisyn';
            current[logType] = await this.spoolZipTranscript(
              zipfile,
              entry,
              logType,
              current.scope,
            );
          }
        }
        if (current !== null) await finishFolder(current);
      } finally {
        zipfile.close();
        await current?.scope.dispose();
      }

      await this.exportImportJobsService.updateProgress(jobId, processed);
      await this.exportImportJobsService.complete(jobId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.exportImportJobsService.fail(jobId, message);
    } finally {
      try {
        await fs.promises.unlink(stagedFilePath);
      } catch {
        // Best-effort: a leftover staged file is at worst disk cruft — the
        // job row (already done/error) is the source of truth for whether
        // the import ran, and the cleanup sweep never revisits an
        // `import`-kind row's file path.
      }
    }
  }

  /**
   * Writes one archived session through `LogsService.importSession()` — one
   * transaction for all its logs (claude, then artisyn; only those present).
   *
   * - `AUTH_MODE=none`: no author resolution, no placeholder users, no team
   *   membership; every log is attributed to the importer and every existing
   *   log of the session is reassigned to them (`reassignToImporter`).
   * - Otherwise: an existing session the importer already owns keeps the
   *   importer as the owner of every log (no author resolution). Any other
   *   session resolves each author by normalised email (creating a placeholder
   *   user when unknown), and resolved authors join the import team only
   *   after the write succeeded.
   *
   * `foreign-session` (the session changed hands after the pre-check) throws
   * the race message, which `runImportJob` turns into a job error — sessions
   * already written stay. `deleted` is a silent skip.
   */
  private async importOneSession(
    { claude, artisyn, scope }: ImportedFolder,
    meta: SessionJson,
    targetRepoUrl: string,
    targetUserId: number,
    teamId?: number,
    processedAuthorIds?: Set<number>,
  ): Promise<void> {
    const present: Array<{
      logType: 'claude' | 'artisyn';
      upload: SpooledUpload;
      userEmail: string;
    }> = [];
    if (claude && meta.logs.claude) {
      present.push({
        logType: 'claude',
        upload: claude,
        userEmail: meta.logs.claude.userEmail,
      });
    }
    if (artisyn && meta.logs.artisyn) {
      present.push({
        logType: 'artisyn',
        upload: artisyn,
        userEmail: meta.logs.artisyn.userEmail,
      });
    }

    const singleUser = this.isSingleUserMode();
    // Authors resolved from the archive — only they are added to the team.
    const resolvedAuthorIds: number[] = [];
    const inputLogs: ImportSessionInput['logs'] = [];
    const ownedByImporter =
      !singleUser &&
      (await this.logsService.getSessionOwnerId(meta.sessionId)) ===
        targetUserId;
    for (const log of present) {
      let resolvedUserId = targetUserId;
      if (!singleUser && !ownedByImporter) {
        resolvedUserId =
          await this.logsService.resolveOrCreatePlaceholderUserByEmail(
            log.userEmail.trim().toLowerCase(),
          );
        resolvedAuthorIds.push(resolvedUserId);
      }
      inputLogs.push({
        logType: log.logType,
        upload: log.upload,
        resolvedUserId,
      });
    }

    // Agent meta labels apply only to sub-agent sessions (DD-3 / DD-14); an archive from before
    // this field existed lacks them and imports with `null`.
    const isSubagentSession = meta.sessionId.startsWith('agent-');
    const result = await this.logsService.importSession({
      sessionId: meta.sessionId,
      parentSessionId: meta.parentSessionId ?? null,
      workflowRunId: meta.workflowRunId ?? null,
      agentDescription: isSubagentSession
        ? sanitizeAgentMeta(meta.agentDescription)
        : null,
      workflowPhase: isSubagentSession
        ? sanitizeAgentMeta(meta.workflowPhase)
        : null,
      firstPrompt: meta.firstPrompt ?? null,
      gitBranch: meta.gitBranch ?? null,
      startTime: meta.startTime ?? null,
      endTime: meta.endTime ?? null,
      logs: inputLogs,
      scope,
      targetRepoUrl,
      targetUserId,
      reassignToImporter: singleUser,
    });

    if (result.status === 'foreign-session') {
      throw new Error(importConflictRaceMessage(meta.sessionId));
    }
    if (result.status !== 'ok') return; // `deleted` — silent skip

    for (const authorId of resolvedAuthorIds) {
      await this.addAuthorAsTeamMemberOnce(
        teamId,
        processedAuthorIds,
        authorId,
      );
    }
  }

  private async addAuthorAsTeamMemberOnce(
    teamId: number | undefined,
    processedAuthorIds: Set<number> | undefined,
    resolvedUserId: number,
  ): Promise<void> {
    if (
      teamId === undefined ||
      processedAuthorIds === undefined ||
      processedAuthorIds.has(resolvedUserId)
    ) {
      return;
    }
    await this.teamsService.addMemberIfRealUser(teamId, resolvedUserId);
    processedAuthorIds.add(resolvedUserId);
  }

  private async readZipEntryToString(
    zipfile: yauzl.ZipFile,
    entry: yauzl.Entry,
  ): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of readZipEntry(zipfile, entry)) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  }

  /**
   * Parses a `.jsonl` entry into files of `scope`, the way the upload queue reads a staged body,
   * except that one malformed line fails the import.
   */
  private async spoolZipTranscript(
    zipfile: yauzl.ZipFile,
    entry: yauzl.Entry,
    logType: 'claude' | 'artisyn',
    scope: TempScope,
  ): Promise<SpooledUpload> {
    try {
      return await spoolUpload(
        readZipEntry(zipfile, entry),
        IMPORT_LINE_LIMIT,
        logType,
        scope,
        new IngestProgress(),
        new NdjsonTolerance(0),
      );
    } catch (err) {
      if (err instanceof LineTooLongError) {
        throw ImportLimitError.line(entry.fileName, err.message);
      }
      throw err;
    }
  }

  private async writeExportZip(
    filePath: string,
    meta: ExportMetaJson,
    matching: MatchingSessionRow[],
    jobId: string,
    total: number,
    exportingUserId: number,
  ): Promise<void> {
    const archive = new ZipArchive({ zlib: { level: 9 } });
    const failure = new AbortController();
    const written = pipeline(archive, fs.createWriteStream(filePath));
    // Ends the entry that is being read when the file cannot be written, e.g. on a full disk.
    written.catch((err: unknown) => failure.abort(err));

    try {
      archive.append(JSON.stringify(meta, null, 2), { name: 'meta.json' });
      for (let i = 0; i < matching.length; i += EXPORT_IMPORT_CHUNK_SIZE) {
        const chunk = matching.slice(i, i + EXPORT_IMPORT_CHUNK_SIZE);
        for (const session of chunk) {
          // One version of the session for its values and all blocks of its logs.
          await this.db.transaction(
            (tx) =>
              this.appendSession(
                tx,
                archive,
                session,
                exportingUserId,
                failure.signal,
              ),
            { isolationLevel: 'repeatable read', accessMode: 'read only' },
          );
        }
        await this.exportImportJobsService.updateProgress(
          jobId,
          i + chunk.length,
          total,
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } catch (err) {
      // An entry ended by `failure` only says that it was aborted.
      const cause: unknown = failure.signal.aborted
        ? failure.signal.reason
        : err;
      archive.destroy(
        cause instanceof Error ? cause : new Error(String(cause)),
      );
      await written.catch(() => undefined);
      throw cause;
    }
    // `written` reports its errors, and ends also when this promise never does.
    archive.finalize().catch(() => undefined);
    await written;
  }

  /**
   * FR-23: `exportingUserId` is the viewer. A session the exporter does not own (a team export
   * covers every member's sessions) gets the owner's personal harness bodies stripped from its
   * `artisyn.jsonl` — both the prepended snapshot line and the body's own snapshot / legacy lines.
   */
  private async appendSession(
    tx: DrizzleTx,
    archive: Archiver,
    session: MatchingSessionRow,
    exportingUserId: number,
    signal: AbortSignal,
  ): Promise<void> {
    const sessionLogs = await tx
      .select({
        logId: logs.id,
        logType: logs.logType,
        userId: logs.userId,
        userEmail: users.email,
        firstPrompt: logs.firstPrompt,
        startTime: logs.startTime,
        endTime: logs.endTime,
        updatedAt: logs.updatedAt,
        gitBranch: logs.gitBranch,
      })
      .from(logs)
      .innerJoin(users, eq(users.id, logs.userId))
      .where(
        and(
          eq(logs.sessionId, session.sessionRowId),
          inArray(logs.logType, ['claude', 'artisyn']),
        ),
      );
    const claudeLog = sessionLogs.find((l) => l.logType === 'claude');
    const artisynLog = sessionLogs.find((l) => l.logType === 'artisyn');

    const [statsRow] = await tx
      .select()
      .from(sessionStats)
      .where(
        and(
          eq(sessionStats.sessionId, session.sessionRowId),
          // Excludes an OTEL-only session_stats row (no transcript ever
          // uploaded for it) from the export — repository export/import is out of
          // scope for telemetry_cost (it stays NULL until OTEL data is re-ingested
          // after import), and such a row has no transcript-derived data worth
          // exporting either.
          exists(
            tx
              .select({ id: logs.id })
              .from(logs)
              .where(
                and(
                  eq(logs.sessionId, sessionStats.sessionId),
                  inArray(logs.logType, ['claude', 'claude-subagent']),
                ),
              ),
          ),
        ),
      );

    const fileStatsRows = await tx
      .select()
      .from(sessionFileStats)
      .where(eq(sessionFileStats.sessionId, session.sessionRowId));

    const stats: Record<string, unknown> | null = statsRow
      ? {
          model: statsRow.model,
          inputTokens: statsRow.inputTokens,
          outputTokens: statsRow.outputTokens,
          cacheReadTokens: statsRow.cacheReadTokens,
          cacheWriteTokens: statsRow.cacheWriteTokens,
          // Cache-write TTL split (subsets of cacheWriteTokens).
          cacheWrite5mTokens: statsRow.cacheWrite5mTokens,
          cacheWrite1hTokens: statsRow.cacheWrite1hTokens,
          // Billable server-tool usage and fast-mode subsets of the
          // input/output totals above.
          webSearchRequests: statsRow.webSearchRequests,
          inputTokensFast: statsRow.inputTokensFast,
          outputTokensFast: statsRow.outputTokensFast,
          workTimeMs: statsRow.workTimeMs,
          filesEditedWritten: statsRow.filesEditedWritten,
          linesChanged: statsRow.linesChanged,
          imageCount: statsRow.imageCount,
          imageTotalBytes: statsRow.imageTotalBytes,
          mcpCallsTotal: statsRow.mcpCallsTotal,
          mcpCallsByServer: statsRow.mcpCallsByServer,
          // productivity/usage counters. Import re-derives every session_stats value
          // through extractClaudeStats() on the imported body, so these are carried for
          // completeness and inspectability rather than being read back on import.
          linesAdded: statsRow.linesAdded,
          linesRemoved: statsRow.linesRemoved,
          commitCount: statsRow.commitCount,
          prCount: statsRow.prCount,
          turnCount: statsRow.turnCount,
          diffLinesCoveredCalls: statsRow.diffLinesCoveredCalls,
          diffLinesTotalCalls: statsRow.diffLinesTotalCalls,
          shellCalls: statsRow.shellCalls,
          shellChangeCalls: statsRow.shellChangeCalls,
          shellLinesAdded: statsRow.shellLinesAdded,
          shellLinesRemoved: statsRow.shellLinesRemoved,
          shellFilesWithoutLines: statsRow.shellFilesWithoutLines,
          tokenByServiceTier: statsRow.tokenByServiceTier,
          fileStats: fileStatsRows.map((f) => ({
            categoryName: f.categoryName,
            fileCount: f.fileCount,
            byteCount: f.byteCount,
          })),
        }
      : null;

    const sessionJson: SessionJson = {
      sessionId: session.sessionId,
      parentSessionId: session.parentSessionId,
      workflowRunId: session.workflowRunId,
      firstPrompt: artisynLog?.firstPrompt ?? null,
      startTime: (
        artisynLog?.startTime ??
        artisynLog?.updatedAt ??
        new Date(0)
      ).toISOString(),
      endTime: (
        artisynLog?.endTime ??
        artisynLog?.updatedAt ??
        new Date(0)
      ).toISOString(),
      gitBranch: artisynLog?.gitBranch ?? null,
      okfSnapshotId: session.okfSnapshotId,
      agentDescription: session.agentDescription,
      workflowPhase: session.workflowPhase,
      stats,
      logs: {
        ...(claudeLog ? { claude: { userEmail: claudeLog.userEmail } } : {}),
        ...(artisynLog ? { artisyn: { userEmail: artisynLog.userEmail } } : {}),
      },
    };

    const baseDir = `sessions/${session.sessionId}`;
    archive.append(JSON.stringify(sessionJson, null, 2), {
      name: `${baseDir}/session.json`,
    });
    if (claudeLog) {
      await this.appendLog(
        tx,
        archive,
        `${baseDir}/claude.jsonl`,
        { logId: claudeLog.logId },
        signal,
      );
    }
    if (artisynLog) {
      const { logId, userId: ownerId } = artisynLog;
      const exporterIsOwner = viewerIsSessionOwner(exportingUserId, ownerId);
      const marks = await this.readArtisynMarks(tx, logId);
      const before = [
        ...(await this.buildExportHarnessSnapshotLines(
          tx,
          session.harnessSnapshotId,
          ownerId,
          marks,
          exporterIsOwner,
        )),
        ...(await this.buildExportOkfSnapshotLines(
          tx,
          session.okfSnapshotId,
          ownerId,
          marks,
        )),
      ];
      const after = await this.buildExportOkfExternalLines(
        tx,
        session.sessionRowId,
        marks,
      );
      await this.appendLog(
        tx,
        archive,
        `${baseDir}/artisyn.jsonl`,
        {
          logId,
          before,
          after,
          project: exporterIsOwner ? undefined : stripArtisynLine,
        },
        signal,
      );
    }
  }

  /**
   * Streams one log into its entry and waits until the archive has taken it, so that the blocks
   * of one body at a time are read. A log without lines gets no entry: the import refuses an
   * empty one.
   */
  private async appendLog(
    tx: DrizzleTx,
    archive: Archiver,
    name: string,
    log: ExportedLog,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (
      !log.before?.length &&
      !log.after?.length &&
      !(await this.bodyReader.lineCount(tx, log.logId))
    ) {
      return;
    }
    const source = Readable.from(this.exportedJsonl(tx, log), {
      objectMode: false,
      signal,
    });
    await new Promise<void>((resolve, reject) => {
      const onEntry = (entry: EntryData): void => {
        if (entry.name !== name) return;
        archive.off('entry', onEntry);
        resolve();
      };
      archive.on('entry', onEntry);
      source.once('error', reject);
      archive.append(source, { name });
    });
  }

  /** The text of a `.jsonl` entry, one block at a time. */
  private async *exportedJsonl(
    tx: DrizzleTx,
    { logId, before = [], after = [], project }: ExportedLog,
  ): AsyncGenerator<string> {
    let separator = '';
    const toText = (lines: unknown[]): string => {
      const text = separator + serializeArrayToJsonl(lines);
      separator = '\n';
      return text;
    };
    if (before.length > 0) yield toText(before);
    for await (const block of this.bodyReader.blocks(tx, logId)) {
      const lines = JSON.parse(block.text) as unknown[];
      yield toText(project === undefined ? lines : lines.map(project));
    }
    if (after.length > 0) yield toText(after);
  }

  /**
   * DD-14: prepends the session's stored harness snapshot to its exported `artisyn.jsonl` —
   * a full `harness-snapshot` line built from the `harness_snapshots` table row, keyed by
   * the artisyn log's owner (not necessarily the exporting user: a team export covers every
   * member's sessions). This makes the archive self-sufficient even though the live body
   * usually carries only the ref-only line, since the full snapshot is sent just once (to
   * whichever upload first saw an unknown id). A `harness-snapshot-ref` line is added only
   * when the body doesn't already carry one — most artisyn uploads do (DD-7) — so
   * re-importing it never doubles the ref up. Returns `[]` when the session has no bound
   * snapshot, or the row no longer exists (DD-21's accepted race).
   */
  private async buildExportHarnessSnapshotLines(
    tx: DrizzleTx,
    harnessSnapshotId: string | null,
    ownerUserId: number,
    marks: ArtisynBodyMarks,
    exporterIsOwner: boolean,
  ): Promise<object[]> {
    if (harnessSnapshotId === null) return [];
    const body = projectHarnessSnapshotForViewer(
      await loadHarnessSnapshot(tx, ownerUserId, harnessSnapshotId),
      exporterIsOwner,
    );
    if (body === null) return [];

    const lines: object[] = [{ type: 'harness-snapshot', ...body }];
    if (!marks.hasHarnessSnapshotRef) {
      lines.push({
        type: 'harness-snapshot-ref',
        snapshotId: harnessSnapshotId,
      });
    }
    return lines;
  }

  /**
   * OKF counterpart of {@link buildExportHarnessSnapshotLines} (DD-21, DD-42 of
   * docs/tasks/todo/2026-10-27-okf-usage-tab/impl-plan.md): prepends the bound OKF snapshot to
   * the exported `artisyn.jsonl` as a full `okf-snapshot` line from the `okf_snapshots` row of
   * the artisyn log's owner, plus an `okf-snapshot-ref` line, so import rebinds the session to
   * the same id. Import binds the FIRST valid ref (or full line) it sees, so each line is
   * skipped only when the body's first line of that type already names the bound id — a
   * re-exported, re-imported body never grows. Returns `[]` when the session has no bound OKF
   * snapshot or the row no longer exists. Older Log Hub versions skip both unknown line types.
   */
  private async buildExportOkfSnapshotLines(
    tx: DrizzleTx,
    okfSnapshotId: string | null,
    ownerUserId: number,
    { firstOkfIdByType }: ArtisynBodyMarks,
  ): Promise<object[]> {
    if (okfSnapshotId === null) return [];
    const body = await loadOkfSnapshot(tx, ownerUserId, okfSnapshotId);
    if (body === null) return [];

    const lines: object[] = [];
    if (firstOkfIdByType.get('okf-snapshot') !== okfSnapshotId) {
      lines.push({ type: 'okf-snapshot', ...body });
    }
    if (firstOkfIdByType.get('okf-snapshot-ref') !== okfSnapshotId) {
      lines.push({ type: 'okf-snapshot-ref', okfSnapshotId });
    }
    return lines;
  }

  /**
   * External OKF counterpart of {@link buildExportOkfSnapshotLines} (2026-12-11
   * okf-external-kb-bundles): one `okf-external-snapshot` line per external bundle key bound to
   * the session, rebuilt from its `okf_external_snapshots` row. The lines go AFTER the body
   * lines: import collapses several lines of one key to the last one, so the bound snapshot wins
   * over any older line the stored body still carries. A key whose last body line already names
   * the bound id gets no extra line, so a re-exported, re-imported body never grows. Returns
   * `[]` for a session without external bindings. Older Log Hub versions skip the unknown line
   * type.
   */
  private async buildExportOkfExternalLines(
    tx: DrizzleTx,
    sessionRowId: number,
    { lastExternalIdByKey }: ArtisynBodyMarks,
  ): Promise<object[]> {
    const bound = await loadBoundOkfExternalSnapshots(tx, sessionRowId);
    return bound
      .filter(
        (body) =>
          lastExternalIdByKey.get(externalKeyCompareForm(body.key)) !==
          body.okfExternalSnapshotId,
      )
      .map((body) => ({ type: OKF_EXTERNAL_SNAPSHOT_LINE_TYPE, ...body }));
  }

  private async readArtisynMarks(
    tx: DrizzleTx,
    logId: number,
  ): Promise<ArtisynBodyMarks> {
    const marks: ArtisynBodyMarks = {
      hasHarnessSnapshotRef: false,
      firstOkfIdByType: new Map(),
      lastExternalIdByKey: new Map(),
    };
    for await (const block of this.bodyReader.blocks(tx, logId)) {
      for (const line of JSON.parse(block.text) as unknown[]) {
        const rec = line as {
          type?: unknown;
          okfSnapshotId?: unknown;
          key?: unknown;
          okfExternalSnapshotId?: unknown;
        } | null;
        switch (rec?.type) {
          case 'harness-snapshot-ref':
            marks.hasHarnessSnapshotRef = true;
            break;
          case 'okf-snapshot':
          case 'okf-snapshot-ref':
            if (!marks.firstOkfIdByType.has(rec.type)) {
              marks.firstOkfIdByType.set(rec.type, rec.okfSnapshotId);
            }
            break;
          case OKF_EXTERNAL_SNAPSHOT_LINE_TYPE:
            if (typeof rec.key === 'string') {
              marks.lastExternalIdByKey.set(
                externalKeyCompareForm(rec.key),
                rec.okfExternalSnapshotId,
              );
            }
            break;
        }
      }
    }
    return marks;
  }

  private async sumLogBytes(sessionRowIds: number[]): Promise<number> {
    if (sessionRowIds.length === 0) return 0;
    const { rows } = await this.db.execute(sql`
      SELECT COALESCE(SUM(${sql.raw(logTextBytesText('l'))}), 0) AS bytes
      FROM logs l
      WHERE l.session_id = ANY(${`{${sessionRowIds.join(',')}}`}::int[])
        AND l.log_type IN ('claude', 'artisyn')
    `);
    return Number((rows[0] as { bytes: string }).bytes);
  }

  private async resolveMatchingSessions(
    user: AuthUser,
    repoId: number,
    teamId: number | undefined,
    scope: ExportImportScope,
    filters: ScopeFilters,
  ): Promise<MatchingSessionRow[]> {
    const { repoCondition } =
      await this.repositoriesService.buildSessionListConditions(
        user,
        repoId,
        teamId,
        undefined,
      );

    // This is one of the two owner-only export surfaces: it is
    // `assertRepoOwnerOrTeamOwner`-gated (see `repository-export-import.controller.ts:266`)
    // and therefore deliberately does NOT take `buildSessionListConditions`' per-caller
    // `ownerCondition`. The one access-mode rule that does reach it is the
    // disclosure-acknowledgement gate — a member who has not acknowledged the disclosure is
    // invisible to the team owner, exports included. The session rules of the team's link
    // apply too: the export holds only sessions the team sees.
    const visibilityCondition = teamSessionCondition(
      await this.repositoriesService.resolveExportScope(teamId),
      {
        logsAlias: 'logs',
        rootId: sql`${logs.sessionId}`,
        repoId: sql`${logRepositories.repoId}`,
      },
    );

    const scopeCondition = this.buildScopeCondition(scope, filters);

    return this.db
      .selectDistinct({
        sessionRowId: sessions.id,
        sessionId: sessions.sessionId,
        parentSessionId: sessions.parentSessionId,
        workflowRunId: sessions.workflowRunId,
        harnessSnapshotId: sessions.harnessSnapshotId,
        okfSnapshotId: sessions.okfSnapshotId,
        agentDescription: sessions.agentDescription,
        workflowPhase: sessions.workflowPhase,
      })
      .from(sessions)
      .innerJoin(logs, eq(logs.sessionId, sessions.id))
      .innerJoin(logRepositories, eq(logRepositories.logId, logs.id))
      .innerJoin(repositories, eq(repositories.id, logRepositories.repoId))
      .where(
        and(
          repoCondition,
          eq(logs.logType, 'artisyn'),
          isNotNull(logs.firstPrompt),
          eq(sessions.deleted, false),
          exists(
            this.db
              .select({ id: logs.id })
              .from(logs)
              .where(
                and(
                  eq(logs.sessionId, sessions.id),
                  eq(logs.logType, 'claude'),
                ),
              ),
          ),
          visibilityCondition,
          scopeCondition,
        ),
      )
      .orderBy(sessions.id);
  }

  private buildScopeCondition(scope: ExportImportScope, filters: ScopeFilters) {
    if (scope === 'dateRange') {
      if (!filters.from || !filters.to) {
        throw new BadRequestException(
          'from and to are required for the dateRange scope',
        );
      }
      // Overlap test: the session's artisyn log window intersects [from, to].
      return and(
        lte(logs.startTime, new Date(filters.to)),
        gte(logs.endTime, new Date(filters.from)),
      );
    }
    if (scope === 'sessionIds') {
      if (!filters.sessionIds || filters.sessionIds.length === 0) {
        throw new BadRequestException(
          'sessionIds is required for the sessionIds scope',
        );
      }
      return inArray(sessions.sessionId, filters.sessionIds);
    }
    return undefined;
  }
}
