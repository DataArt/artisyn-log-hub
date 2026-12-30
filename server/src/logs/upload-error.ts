import { LineTooLongError } from './body-blocks/line-reader';
import { ExtractionThreadCrash } from './extraction/extraction-thread.service';

/**
 * Classification of an upload-queue processing error (docs/knowledgebase/algorithms/upload-error-classify.md).
 *
 * The queue used to store `err.message` verbatim. For a database error that is Drizzle's
 * `Failed query: <the whole SQL>\nparams: <every bound value>` — kilobytes of SQL, the user's
 * local file paths, and still not the reason (the Postgres error sits in `err.cause`). This
 * module turns an error into:
 *
 * - `kind`: `server` (Log Hub failed on a good file; the hook is asked to send it again),
 *   `refused` (the file is good, but this server cannot process it now: sending it again does not
 *   help, an admin retries it) or `file` (the uploaded body itself is broken);
 * - `retry`: another attempt may succeed (deadlock, lost connection, full disk, thread crash, …);
 * - `summary`: one short line safe to store and show to the uploader — no SQL, no parameters;
 * - `logDetail`: the Postgres fields (`code`, `detail`, `constraint`, `table`, `column`) for the
 *   server log, which is where the full picture belongs.
 */

/** `upload_queue.error_kind`. */
export type UploadErrorKind = 'server' | 'refused' | 'file';

export interface UploadErrorClass {
  kind: UploadErrorKind;
  /** Worth another attempt; `kind` applies when the attempts are used up. */
  retry: boolean;
  /** SQLSTATE of the underlying Postgres error, or the Node errno code (`ENOENT`, …). */
  code: string | null;
  summary: string;
  logDetail: string;
}

/** Longest stored / shown summary. */
export const SUMMARY_MAX_CHARS = 300;

const DISK_FULL = 'no free disk space';
const PROCESSING_STOPPED = 'processing stopped';

/** Start of the `error_message` of rows quarantined by earlier versions (`error_kind = 'file'`). */
export const LEGACY_QUARANTINE_PREFIX = 'quarantined: lease lost';

/**
 * SQLSTATEs that a plain retry can clear: deadlock, serialization failure, lock not available,
 * the connection classes (08xxx) and an administrator / crash shutdown of the backend (57P0x).
 */
function isTransientCode(code: string): boolean {
  return (
    code === '40P01' ||
    code === '40001' ||
    code === '55P03' ||
    code.startsWith('08') ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03'
  );
}

/** A database error that a plain retry can clear (see {@link isTransientCode}). */
export function isTransientDbError(err: unknown): boolean {
  const pg = findPgError(causeChain(err));
  return pg !== null && isTransientCode(pg.code);
}

interface PgLikeError {
  code: string;
  message: string;
  detail?: unknown;
  constraint?: unknown;
  table?: unknown;
  column?: unknown;
}

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** The error and its causes, at most 5 levels. */
function causeChain(err: unknown): object[] {
  const chain: object[] = [];
  let cur: unknown = err;
  while (chain.length < 5 && cur !== null && typeof cur === 'object') {
    chain.push(cur);
    cur = (cur as { cause?: unknown }).cause;
  }
  return chain;
}

/** The first error in the `cause` chain that carries a SQLSTATE `code` (the `pg` driver's error). */
function findPgError(chain: readonly object[]): PgLikeError | null {
  for (const cur of chain) {
    const candidate = cur as Partial<PgLikeError>;
    if (typeof candidate.code === 'string' && SQLSTATE.test(candidate.code)) {
      return {
        code: candidate.code,
        message: typeof candidate.message === 'string' ? candidate.message : '',
        detail: candidate.detail,
        constraint: candidate.constraint,
        table: candidate.table,
        column: candidate.column,
      };
    }
  }
  return null;
}

/** First line, cut to {@link SUMMARY_MAX_CHARS}. */
function firstLine(text: string): string {
  const line = text.split('\n', 1)[0].trim();
  return line.length > SUMMARY_MAX_CHARS
    ? `${line.slice(0, SUMMARY_MAX_CHARS - 1)}…`
    : line;
}

/**
 * Shortens an already stored `error_message` for display. Rows written before this module
 * hold Drizzle's raw `Failed query: …\nparams: …` text; it becomes `database query failed`.
 */
export function shortenStoredErrorMessage(message: string | null): string {
  if (!message) return 'unknown error';
  if (message.startsWith('Failed query:')) return 'database query failed';
  return firstLine(message);
}

/** `true` for a stored message that is a server-side failure written before `error_kind` existed. */
export function isLegacyServerErrorMessage(message: string | null): boolean {
  return message?.startsWith('Failed query:') === true;
}

/** What the failure texts need of a `failed` queue row. */
export interface FailedUploadRow {
  sessionId: string;
  fileName: string;
  sizeBytes: number;
  errorMessage: string | null;
  errorKind: string | null;
}

/** The stored message as a reason; a quarantine of an earlier version reads like a new one. */
function failureReason(errorMessage: string | null): string {
  if (errorMessage?.startsWith(LEGACY_QUARANTINE_PREFIX)) {
    return `worker stopped${errorMessage.slice(LEGACY_QUARANTINE_PREFIX.length)}`;
  }
  return shortenStoredErrorMessage(errorMessage);
}

/** Megabytes with at most one decimal, never 0. */
function formatMegabytes(bytes: number): string {
  return String(Math.max(0.1, Math.round((bytes / (1024 * 1024)) * 10) / 10));
}

/**
 * The text for a `failed` row whose file is not to blame (`refused` and `server`), shown to the
 * uploader and to the admin. `null` for a broken file. Rows written before `error_kind` existed and
 * rows quarantined by earlier versions are judged by their stored message.
 *
 * `fileKept`: the staged file still exists, so a retry is possible.
 */
export function formatServerSideFailure(
  row: FailedUploadRow,
  fileKept: boolean,
): string | null {
  const { errorKind, errorMessage } = row;
  const serverSide =
    errorKind === 'server' ||
    errorKind === 'refused' ||
    (errorKind === null && isLegacyServerErrorMessage(errorMessage)) ||
    errorMessage?.startsWith(LEGACY_QUARANTINE_PREFIX) === true;
  if (!serverSide) return null;
  const text = `Session \`${row.sessionId}\`: transcript of ${formatMegabytes(row.sizeBytes)} MB could not be processed (${failureReason(errorMessage)}).`;
  return fileKept ? `${text} The file is kept, an admin can retry it.` : text;
}

/**
 * The hook-facing warning for one `failed` queue row (`POST /api/v2/logs` → `warnings`; the
 * hook shows it as its `broken-upload-file` recommendation).
 */
export function formatFailedUploadWarning(
  row: FailedUploadRow,
  fileKept: boolean,
): string {
  return (
    formatServerSideFailure(row, fileKept) ??
    `Hook uploaded broken file: ${row.fileName} — ${shortenStoredErrorMessage(row.errorMessage)}`
  );
}

/** The `error_message` of a row that failed for good after `attempts` attempts. */
export function finalErrorMessage(
  { kind, retry, summary }: UploadErrorClass,
  attempts: number,
): string {
  if (summary === PROCESSING_STOPPED) return `${summary} ${attempts} times`;
  return retry && kind === 'server'
    ? `${summary} (after ${attempts} attempts)`
    : summary;
}

/** A failure of this server's disk or extraction thread, or a line it does not accept. */
function classifyRefusal(chain: readonly object[]): UploadErrorClass | null {
  for (const cur of chain) {
    if (cur instanceof LineTooLongError) {
      return {
        kind: 'refused',
        retry: false,
        code: null,
        summary: firstLine(cur.message),
        logDetail: '',
      };
    }
    if (cur instanceof ExtractionThreadCrash) {
      return {
        kind: 'refused',
        retry: true,
        code: null,
        summary: PROCESSING_STOPPED,
        logDetail: firstLine(cur.message),
      };
    }
    const { code, message } = cur as { code?: unknown; message?: unknown };
    if (code === 'ENOSPC' || code === '53100') {
      return {
        kind: 'refused',
        retry: true,
        code,
        summary: DISK_FULL,
        logDetail: `code=${code} ${firstLine(String(message))}`,
      };
    }
  }
  return null;
}

export function classifyUploadError(err: unknown): UploadErrorClass {
  const chain = causeChain(err);
  const refusal = classifyRefusal(chain);
  if (refusal !== null) return refusal;

  const pg = findPgError(chain);
  if (pg !== null) {
    const fields = (['detail', 'constraint', 'table', 'column'] as const)
      .filter((key) => typeof pg[key] === 'string' && pg[key] !== '')
      .map((key) => `${key}=${String(pg[key])}`);
    const pgMessage = firstLine(pg.message) || 'database error';
    const where =
      typeof pg.constraint === 'string' && pg.constraint
        ? ` (${pg.constraint})`
        : '';
    return {
      // A data exception (class 22) is the body's fault: a value the column cannot hold.
      kind: pg.code.startsWith('22') ? 'file' : 'server',
      retry: isTransientCode(pg.code),
      code: pg.code,
      summary: firstLine(`database error ${pg.code}${where}: ${pgMessage}`),
      logDetail: [`code=${pg.code}`, ...fields].join(' '),
    };
  }

  const message = err instanceof Error ? err.message : String(err);
  const errno =
    err instanceof Error &&
    typeof (err as NodeJS.ErrnoException).code === 'string'
      ? (err as NodeJS.ErrnoException).code!
      : null;
  if (errno !== null) {
    // File-system / network errors of the server (missing staged file, disk, socket).
    return {
      kind: 'server',
      retry: false,
      code: errno,
      summary: firstLine(message),
      logDetail: `code=${errno}`,
    };
  }
  if (message.startsWith('Failed query:')) {
    // A Drizzle wrapper whose cause carried no SQLSTATE: still a server-side failure.
    return {
      kind: 'server',
      retry: false,
      code: null,
      summary: 'database query failed',
      logDetail: '',
    };
  }
  return {
    kind: 'file',
    retry: false,
    code: null,
    summary: firstLine(message),
    logDetail: '',
  };
}
