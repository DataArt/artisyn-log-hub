import { resolveLimit } from '../../common/secure-config';

const MB = 1024 * 1024;

/** The longest line a reader accepts and the setting its error names. */
export interface LineLimit {
  maxBytes: number;
  /** As the error message shows it, e.g. `LOGS_MAX_LINE_MB=16`. */
  label: string;
}

/** The limit of an uploaded line (`LOGS_MAX_LINE_MB`). */
export function uploadLineLimit(): LineLimit {
  const megabytes = resolveLimit('LOGS_MAX_LINE_MB');
  return {
    maxBytes: megabytes * MB,
    label: `LOGS_MAX_LINE_MB=${megabytes}`,
  };
}

/**
 * A line longer than the limit. `classifyUploadError` shows its message to the uploader.
 */
export class LineTooLongError extends Error {
  constructor(
    /** 1-based number of the line in the file, blank lines included. */
    readonly lineNo: number,
    /** Size of the whole line. */
    readonly bytes: number,
    limit: LineLimit,
  ) {
    // Rounded up, so a line just over the limit never reads as equal to it.
    const megabytes = Math.ceil((bytes / MB) * 10) / 10;
    super(`line ${lineNo} is ${megabytes} MB, over ${limit.label}`);
    this.name = 'LineTooLongError';
  }
}

/** One line of a body, without its `\n`. */
export interface RawLine {
  /** 1-based number of the line in the file, blank lines included. */
  lineNo: number;
  /** Valid until the next line is asked for. */
  bytes: Buffer;
}

/**
 * Reads a stream line by line, holding one line at a time. Gives exactly the pieces of
 * `text.split('\n')`: blank lines and the empty piece after a final `\n` included.
 *
 * Once a line passes the limit nothing more of it is kept: the rest is only counted, so that
 * {@link LineTooLongError} can name the real size, and the read ends there.
 */
export async function* readLines(
  stream: AsyncIterable<unknown>,
  limit: LineLimit,
): AsyncGenerator<RawLine> {
  let lineNo = 1;
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  for await (const data of stream) {
    const chunk = data as Buffer;
    let from = 0;
    while (from < chunk.length) {
      const newline = chunk.indexOf(0x0a, from);
      const end = newline === -1 ? chunk.length : newline;
      pendingBytes += end - from;
      if (pendingBytes > limit.maxBytes) {
        pending = [];
        if (newline !== -1) {
          throw new LineTooLongError(lineNo, pendingBytes, limit);
        }
        break;
      }
      const piece = chunk.subarray(from, end);
      if (newline === -1) {
        // A copy: a short tail must not keep the whole chunk alive.
        pending.push(Buffer.from(piece));
        break;
      }
      yield {
        lineNo,
        bytes:
          pending.length === 0 ? piece : Buffer.concat([...pending, piece]),
      };
      pending = [];
      pendingBytes = 0;
      lineNo += 1;
      from = newline + 1;
    }
  }
  if (pendingBytes > limit.maxBytes) {
    throw new LineTooLongError(lineNo, pendingBytes, limit);
  }
  yield { lineNo, bytes: Buffer.concat(pending) };
}
