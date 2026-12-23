/**
 * Backpressure-aware writing of a streamed HTTP response (impl-plan DD-2 of
 * 2026-11-23-session-logs-streaming).
 *
 * A session-log response is written chunk by chunk (one block of a log at a time), so a worker
 * holds at most one block plus the socket's buffer instead of the whole JSON document.
 */
import type { Writable } from 'stream';

/** A client that takes no data for this long is disconnected. */
export const CLIENT_STALL_TIMEOUT_MS = 120_000;

/**
 * Bytes given to the socket at once. Small, so that a slow client that keeps reading empties the
 * buffer well within {@link CLIENT_STALL_TIMEOUT_MS}.
 */
const WRITE_SLICE_BYTES = 64 * 1024;

/** The client went away (or the socket was destroyed) while the response was being written. */
export class StreamAbortedError extends Error {
  constructor(message = 'Response stream aborted') {
    super(message);
    this.name = 'StreamAbortedError';
  }
}

/** The client is connected but stopped reading. */
export class ClientStalledError extends StreamAbortedError {
  constructor() {
    super(
      `The client read nothing for ${CLIENT_STALL_TIMEOUT_MS / 1000} s, the answer was aborted`,
    );
    this.name = 'ClientStalledError';
  }
}

/**
 * Resolves on the first of `drain`, `close` or `error` of `res`; rejects with
 * `ClientStalledError` when none comes in time.
 */
function waitForDrainOrClose(res: Writable): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      res.off('drain', done);
      res.off('close', done);
      res.off('error', done);
    };
    const done = (): void => {
      stop();
      resolve();
    };
    const timer = setTimeout(() => {
      stop();
      reject(new ClientStalledError());
    }, CLIENT_STALL_TIMEOUT_MS);
    res.on('drain', done);
    res.on('close', done);
    res.on('error', done);
  });
}

/**
 * Writes `chunk` to `res`. When the write buffer is full it waits for `drain` (or `close`), so a
 * slow client throttles the reader instead of growing the worker's memory. Throws
 * `StreamAbortedError` once `res` is destroyed, before or after the write, and
 * `ClientStalledError` when the client stops reading, so whatever the caller holds (a database
 * transaction, a stream permit) is released.
 */
export async function writeChunk(
  res: Writable,
  chunk: string | Buffer,
): Promise<void> {
  if (res.destroyed) {
    throw new StreamAbortedError();
  }
  const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
  for (let at = 0; at < bytes.length; at += WRITE_SLICE_BYTES) {
    const flushed = res.write(bytes.subarray(at, at + WRITE_SLICE_BYTES));
    if (!flushed) {
      await waitForDrainOrClose(res);
    }
    if (res.destroyed) {
      throw new StreamAbortedError();
    }
  }
}

/**
 * Ends a response that failed after its first byte: the status line and part of the body are
 * already sent, so the only honest signal left is a broken connection.
 */
export function abortStream(res: Writable): void {
  if (!res.destroyed) {
    res.destroy();
  }
}
