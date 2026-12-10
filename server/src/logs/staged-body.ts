import { pipeline, Readable } from 'stream';
import * as fs from 'fs';
import {
  boundedInflateStream,
  InflateCorruptError,
  InflateTooLargeError,
  type BodyEncoding,
  type InflateLimits,
} from './body-encoding';

// Staged upload bodies (FR-11 of 2026-12-10-otel-loss-waf-heal): the pieces of the one reader
// (`UploadQueueService.openStagedBody`) and the one deleter (`UploadQueueService.unlinkStagedBody`)
// that need no database or file-system access. KB: docs/knowledgebase/upload-queue.md.

/** What the staged-file reader and deleter need of an `upload_queue` row. */
export interface StagedBodyRow {
  userId: number;
  fileName: string;
  uploadId: string | null;
  totalChunks: number | null;
}

/** One staged file of a body, in read order, with the encoding its name stores. */
export interface StagedFile {
  name: string;
  filePath: string;
  encoding: BodyEncoding;
}

/**
 * A staged body inflated past the ingest limits (`LOGS_MAX_BODY_MB` / `LOGS_MAX_GZIP_RATIO`,
 * per staged file). Deliberately carries no `code` property: `classifyUploadError` reads it as
 * the body's fault (`error_kind = 'file'`), never as a server error.
 */
export class StagedBodyTooLargeError extends Error {
  constructor() {
    super('body exceeds the allowed size after decompression');
    this.name = 'StagedBodyTooLargeError';
  }
}

/**
 * A staged body that cannot be read as one unambiguous body: a compressed file corrupt past its
 * magic (or needing a zstd window over the cap), or a slice staged in two encodings. No `code`
 * property, see {@link StagedBodyTooLargeError}.
 */
export class StagedBodyCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StagedBodyCorruptError';
  }
}

/**
 * A compressed staged body that inflated to blank. The request path's synchronous empty-body
 * 400 sees only plain blanks, so the worker fails it with the same text. No `code` property.
 */
export class StagedBodyEmptyError extends Error {
  constructor() {
    super('Request body must not be empty');
    this.name = 'StagedBodyEmptyError';
  }
}

/** Escapes regex metacharacters so an `uploadId` can be used literally inside a `RegExp`. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `<uploadId>.chunk<N>` with an optional `.gz` / `.zst` suffix; group 1 is `N`. */
export function sliceNamePattern(uploadId: string): RegExp {
  return new RegExp(
    `^${escapeRegExp(uploadId)}\\.chunk(\\d+)(?:\\.gz|\\.zst)?$`,
  );
}

/**
 * Every staged name that belongs to one chunked upload: its slices in any encoding (and any
 * temp name written next to a slice) and the legacy reassembled `<uploadId>.raw`.
 */
export function uploadFilePattern(uploadId: string): RegExp {
  return new RegExp(`^${escapeRegExp(uploadId)}\\.(?:chunk\\d+.*|raw)$`);
}

/**
 * `true` when the row is a slice set: a chunked upload whose `file_name` still names one of its
 * slices (`<uploadId>.chunk<N>[.gz|.zst]`). A legacy reassembled row names `<uploadId>.raw` and
 * is one file.
 */
export function isSliceSetRow(row: StagedBodyRow): boolean {
  return (
    row.uploadId !== null &&
    row.uploadId !== '' &&
    row.totalChunks !== null &&
    row.totalChunks > 0 &&
    sliceNamePattern(row.uploadId).test(row.fileName)
  );
}

/** The plain-body name an admin download gets: no encoding suffix, `<uploadId>.raw` for slices. */
export function plainBodyName(row: StagedBodyRow): string {
  if (isSliceSetRow(row)) return `${row.uploadId}.raw`;
  return row.fileName.replace(/\.(?:gz|zst)$/, '');
}

/** Turns a bounded-inflate error into the staged-body error the worker records. */
function wrapInflateError(err: unknown, encoding: BodyEncoding): unknown {
  if (err instanceof InflateTooLargeError) return new StagedBodyTooLargeError();
  if (err instanceof InflateCorruptError) {
    return new StagedBodyCorruptError(`malformed ${encoding} body`);
  }
  return err;
}

async function* readFilesInOrder(
  files: readonly StagedFile[],
  limits: InflateLimits,
): AsyncGenerator<Buffer> {
  for (const file of files) {
    const source = fs.createReadStream(file.filePath);
    if (file.encoding === 'identity') {
      // A plain staged file was bounded when it was received (or is a legacy reassembled body,
      // which a chunked upload never capped as a whole): read it as is.
      try {
        for await (const chunk of source) yield chunk as Buffer;
      } finally {
        source.destroy();
      }
      continue;
    }
    // The bound applies per staged file, as on the request path.
    const inflater = boundedInflateStream(file.encoding, limits);
    pipeline(source, inflater, () => {});
    try {
      for await (const chunk of inflater) yield chunk as Buffer;
    } catch (err) {
      throw wrapInflateError(err, file.encoding);
    } finally {
      source.destroy();
      inflater.destroy();
    }
  }
}

/**
 * The plain body of a list of staged files, read in order and inflated per file. The stream
 * fails with {@link StagedBodyTooLargeError} / {@link StagedBodyCorruptError} for a body that
 * breaks a limit or does not inflate, and with the file-system error otherwise.
 */
export function inflateStagedFiles(
  files: readonly StagedFile[],
  limits: InflateLimits,
): Readable {
  return Readable.from(readFilesInOrder(files, limits), { objectMode: false });
}
