import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import * as zlib from 'zlib';
import {
  GZIP_RATIO_ENFORCED_AFTER_BYTES,
  getLogsBodyLimitBytes,
  getLogsMaxGzipRatio,
} from '../common/logs-body-limit';

// The ingest-route body inflater (FR-8 of the public-deploy hardening).
//
// The hook gzips large log bodies and sends `Content-Encoding: gzip`; some proxies strip that
// header while forwarding the compressed bytes. This middleware owns the inflation of both on
// the two log-ingest POST routes, as a stream with a running byte count:
//
// - inflated output over `LOGS_MAX_BODY_MB` → 413;
// - once past 16 MiB inflated, an inflated/compressed ratio over `LOGS_MAX_GZIP_RATIO` → 413
//   (a gzip bomb is cut off long before the size cap);
// - a declared `Content-Encoding` other than `gzip` / `identity` (`br`, `zstd`, `deflate`, …)
//   → 415, which body-parser would otherwise inflate unbounded by a ratio.
//
// A body that is neither declared nor sniffed gzip is put back with `unshift()` and read by
// `express.text()` exactly as before, at the same byte limit.
//
// Runs after `ApiKeyPrecheckMiddleware` (FR-7), so no anonymous body is ever inflated.

const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;
const GZIP_SIGNATURE_BYTES = 2;

/** Content types the ingest controllers accept as the raw NDJSON body. */
const TEXT_BODY_TYPES = ['application/x-ndjson', 'text/plain'];

const TOO_LARGE_MESSAGE = 'Request body exceeds the allowed size';

/**
 * Does this request carry a body at all? Same test body-parser uses (`type-is`'s `hasBody`),
 * inlined so this middleware does not depend on a transitive package.
 */
function hasRequestBody(req: Request): boolean {
  if (req.headers['transfer-encoding'] !== undefined) return true;
  const length = req.headers['content-length'];
  return length !== undefined && !Number.isNaN(Number(length));
}

/**
 * The declared `Content-Encoding`: `'identity'` when absent or `identity`, `'gzip'` for gzip,
 * `null` for anything else.
 */
function declaredEncoding(req: Request): 'identity' | 'gzip' | null {
  const raw = req.headers['content-encoding'];
  const value = (typeof raw === 'string' ? raw : '').trim().toLowerCase();
  if (value === '' || value === 'identity') return 'identity';
  if (value === 'gzip') return 'gzip';
  return null;
}

function unsupportedEncoding(req: Request): UnsupportedMediaTypeException {
  const raw = req.headers['content-encoding'];
  const shown = String(raw ?? '')
    .slice(0, 40)
    .replace(/[^\x20-\x7e]/g, '?');
  return new UnsupportedMediaTypeException(
    `Unsupported Content-Encoding "${shown}": send gzip or identity`,
  );
}

/**
 * FR-8 on the hook-API routes: a declared `Content-Encoding` other than gzip / identity is
 * answered 415 before body-parser would inflate it. Those routes keep body-parser's own gzip
 * inflation, bounded by their 1 MiB inflated limit.
 */
export const rejectUnsupportedContentEncoding: RequestHandler = (
  req,
  _res,
  next,
) => {
  next(declaredEncoding(req) === null ? unsupportedEncoding(req) : undefined);
};

/** `true` when the request's media type is one the ingest controllers read as text. */
function isTextBody(req: Request): boolean {
  const raw = req.headers['content-type'];
  const type = (typeof raw === 'string' ? raw : '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return TEXT_BODY_TYPES.includes(type);
}

/**
 * Stream the rest of the request through `createGunzip`, enforcing the inflated size and ratio
 * caps, and hand the result to the controllers as a plain string body. `body-parser`'s `read()`
 * short-circuits on `onFinished.isFinished(req)`, so a fully consumed request skips parsing and
 * keeps the `req.body` set here.
 *
 * `head` is the bytes already peeked by the sniffer (empty for a declared gzip body).
 * `asText` is false for a declared gzip body of a non-text media type: it is inflated (and
 * bounded) the same way, but left without a body, as body-parser's text parser would.
 */
function inflateAndContinue(
  req: Request,
  res: Response,
  head: Buffer,
  asText: boolean,
  next: NextFunction,
): void {
  const limitBytes = getLogsBodyLimitBytes();
  const maxRatio = getLogsMaxGzipRatio();
  const gunzip = zlib.createGunzip();
  const out: Buffer[] = [];
  let compressedBytes = 0;
  let inflatedBytes = 0;
  let settled = false;

  function detach(): void {
    req.removeListener('data', onData);
    req.removeListener('end', onEnd);
    req.removeListener('error', onError);
    gunzip.removeListener('data', onInflated);
    gunzip.removeListener('end', onInflateEnd);
    gunzip.removeListener('error', onInflateError);
    gunzip.removeListener('drain', onDrain);
  }

  function fail(err: Error): void {
    if (settled) return;
    settled = true;
    detach();
    // Swallow any late zlib error from the destroyed stream.
    gunzip.on('error', () => {});
    gunzip.destroy();
    if (!res.headersSent) res.setHeader('Connection', 'close');
    // Drain whatever is still in flight so the socket is not left half-read (same as
    // body-parser's `dump()` on an aborted read); `Connection: close` ends it after the answer.
    req.resume();
    next(err);
  }

  function feed(chunk: Buffer): void {
    compressedBytes += chunk.length;
    // A compressed stream larger than the inflated limit can never fit it.
    if (compressedBytes > limitBytes) {
      fail(new PayloadTooLargeException(TOO_LARGE_MESSAGE));
      return;
    }
    if (!gunzip.write(chunk)) req.pause();
  }

  function onData(chunk: Buffer): void {
    if (!settled) feed(chunk);
  }

  function onDrain(): void {
    if (!settled) req.resume();
  }

  function onEnd(): void {
    if (!settled) gunzip.end();
  }

  function onError(err: Error): void {
    fail(err);
  }

  function onInflated(chunk: Buffer): void {
    if (settled) return;
    inflatedBytes += chunk.length;
    if (inflatedBytes > limitBytes) {
      fail(new PayloadTooLargeException(TOO_LARGE_MESSAGE));
      return;
    }
    if (
      inflatedBytes > GZIP_RATIO_ENFORCED_AFTER_BYTES &&
      inflatedBytes > maxRatio * compressedBytes
    ) {
      fail(
        new PayloadTooLargeException(
          'Request body exceeds the allowed compression ratio',
        ),
      );
      return;
    }
    if (asText) out.push(chunk);
  }

  function onInflateEnd(): void {
    if (settled) return;
    settled = true;
    detach();
    req.body = asText
      ? Buffer.concat(out, inflatedBytes).toString('utf8')
      : undefined;
    // Keep the headers truthful for anything downstream: the body is no longer encoded and
    // Content-Length described the compressed length.
    delete req.headers['content-encoding'];
    req.headers['content-length'] = String(inflatedBytes);
    next();
  }

  function onInflateError(): void {
    // Not a 413 above, so the stream itself is malformed. Its error must never be reported for
    // an over-limit body: the hook reads a 400 over a gzip request as "this server does not
    // accept gzip" and would stop compressing for the rest of the process.
    fail(new BadRequestException('Malformed gzip request body'));
  }

  gunzip.on('data', onInflated);
  gunzip.on('end', onInflateEnd);
  gunzip.on('error', onInflateError);
  gunzip.on('drain', onDrain);
  req.on('data', onData);
  req.on('end', onEnd);
  req.on('error', onError);
  if (head.length > 0) feed(head);
  // The sniffer paused the stream by reading it in paused mode; switch to flowing.
  if (!settled) req.resume();
}

/**
 * The ingest-route body middleware (FR-8). Answers 415 for an unsupported `Content-Encoding`,
 * inflates a declared gzip body itself, and sniffs a body without `Content-Encoding` for the
 * gzip signature (a proxy stripped the header): a non-gzip body is `unshift()`ed back untouched,
 * a gzip body is consumed and inflated here.
 */
export const inflateSniffedGzip: RequestHandler = (req, res, next) => {
  const encoding = declaredEncoding(req);
  if (encoding === null) {
    next(unsupportedEncoding(req));
    return;
  }
  if (!hasRequestBody(req)) {
    next();
    return;
  }
  if (encoding === 'gzip') {
    inflateAndContinue(req, res, Buffer.alloc(0), isTextBody(req), next);
    return;
  }
  if (req.headers['content-encoding']) {
    // An explicit `identity`: body-parser reads it as is.
    next();
    return;
  }

  const parts: Buffer[] = [];
  let peeked = 0;
  let settled = false;

  function detach(): void {
    req.removeListener('readable', onReadable);
    req.removeListener('end', onEnd);
    req.removeListener('error', onError);
  }

  function onReadable(): void {
    if (settled) return;
    let chunk = req.read() as Buffer | null;
    while (chunk !== null) {
      parts.push(chunk);
      peeked += chunk.length;
      if (peeked >= GZIP_SIGNATURE_BYTES) break;
      chunk = req.read() as Buffer | null;
    }
    if (peeked >= GZIP_SIGNATURE_BYTES) decide();
  }

  function onEnd(): void {
    if (settled) return;
    settled = true;
    detach();
    // The whole body arrived and is shorter than the gzip signature, so it cannot be
    // compressed. `unshift()` after the 'end' event is illegal, and the stream is fully
    // consumed anyway, so hand the bytes over as the parsed body directly.
    req.body = Buffer.concat(parts, peeked).toString('utf8');
    next();
  }

  function onError(err: Error): void {
    if (settled) return;
    settled = true;
    detach();
    next(err);
  }

  function decide(): void {
    if (settled) return;
    settled = true;
    detach();
    const head = Buffer.concat(parts, peeked);
    if (head[0] !== GZIP_MAGIC_0 || head[1] !== GZIP_MAGIC_1) {
      // Put the peek back so the normal path stays byte-identical.
      req.unshift(head);
      next();
      return;
    }
    // A headerless gzip body is always handed over as text, as before.
    inflateAndContinue(req, res, head, true, next);
  }

  req.on('readable', onReadable);
  req.on('end', onEnd);
  req.on('error', onError);
  // Data may already be buffered by the time this middleware runs.
  onReadable();
};
