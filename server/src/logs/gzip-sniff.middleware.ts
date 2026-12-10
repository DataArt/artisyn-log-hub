import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, RequestHandler, Response } from 'express';
import { HOOK_API_BODY_LIMIT } from '../common/body-limits';
import {
  GZIP_RATIO_ENFORCED_AFTER_BYTES,
  getLogsBodyLimitBytes,
  getLogsMaxGzipRatio,
} from '../common/logs-body-limit';
import {
  BODY_MAGIC_BYTES,
  BodyEncoding,
  GZIP_MAGIC,
  InflateCorruptError,
  InflateLimits,
  InflateTooLargeError,
  ZSTD_MAGIC,
  boundedInflateStream,
  declaredInflatedSize,
  detectBodyEncoding,
  serverHasZstd,
} from './body-encoding';

// The request-path body encoding middlewares of the ingest and hook-API routes (FR-8 of the
// public-deploy hardening; FR-10 of 2026-12-10-otel-loss-waf-heal). The decisions themselves —
// which encoding a body is, and its bounded inflation — live in `body-encoding.ts`.
//
// - `readIngestEncodingHeader` + `checkIngestBody` (the `/api/v2/logs` routes, FR-11): nothing
//   is inflated on the request path. The header-only middleware answers 415 for an encoding
//   other than zstd / gzip / identity, remembers the declared header and removes it, so the
//   route's `express.raw()` reads the bytes unchanged. The controller then calls
//   `checkIngestBody`, which answers the synchronous 400 (declared encoding without its magic,
//   empty body) / 413 (declared inflated size or ratio over the limits) and hands back the
//   bytes and their encoding for staging as received.
// - `rejectUnsupportedContentEncoding` (`turn-end-cost-advisor`, `session-attribution`,
//   `log-echo`): only gzip / identity, else 415; body-parser inflates gzip under its 1 MiB limit.
// - `preparseOtelRealtimeBody` (`/api/v2/otel-realtime`): inflates declared or sniffed gzip /
//   zstd itself (1 MiB inflated, zstd window capped) and parses the JSON, so body-parser never
//   inflates zstd without the window cap.
// - `advertiseLogsEncodings` / `advertiseRealtimeEncodings`: the `X-LogHub-Accept-Encoding`
//   answer header, registered ahead of `ApiKeyPrecheckMiddleware` so its 401 / 429 carry it too.
//
// The inflaters run after `ApiKeyPrecheckMiddleware` (FR-7), so no anonymous body is inflated.

/** Content types the ingest controllers accept as the raw NDJSON body. */
export const INGEST_BODY_TYPES = ['application/x-ndjson', 'text/plain'];

/** The answer header naming the body encodings a route accepts. */
export const ACCEPT_ENCODING_HEADER = 'X-LogHub-Accept-Encoding';

/**
 * Whether the `/api/v2/logs` routes take zstd: whenever the server's zlib has it, since the
 * request path stages compressed bodies as received (FR-11).
 */
function logsRoutesTakeZstd(): boolean {
  return serverHasZstd();
}

/** The `X-LogHub-Accept-Encoding` value for a route that takes zstd when `zstd` is true. */
function acceptEncodingValue(zstd: boolean): string {
  return zstd ? 'zstd, gzip' : 'gzip';
}

/** `X-LogHub-Accept-Encoding` on every answer of `/api/v2/logs` and `/api/v2/logs/append`. */
export const advertiseLogsEncodings: RequestHandler = (_req, res, next) => {
  res.setHeader(
    ACCEPT_ENCODING_HEADER,
    acceptEncodingValue(logsRoutesTakeZstd()),
  );
  next();
};

/** `X-LogHub-Accept-Encoding` on every answer of `/api/v2/otel-realtime`. */
export const advertiseRealtimeEncodings: RequestHandler = (_req, res, next) => {
  res.setHeader(ACCEPT_ENCODING_HEADER, acceptEncodingValue(serverHasZstd()));
  next();
};

/**
 * Does this request carry a body at all? Same test body-parser uses (`type-is`'s `hasBody`),
 * inlined so this middleware does not depend on a transitive package.
 */
function hasRequestBody(req: Request): boolean {
  if (req.headers['transfer-encoding'] !== undefined) return true;
  const length = req.headers['content-length'];
  return length !== undefined && !Number.isNaN(Number(length));
}

function declaredHeader(req: Request): string | undefined {
  const raw = req.headers['content-encoding'];
  return typeof raw === 'string' ? raw : undefined;
}

function hasExplicitHeader(req: Request): boolean {
  return (declaredHeader(req) ?? '').trim() !== '';
}

function unsupportedEncoding(
  req: Request,
  accepted: string,
): UnsupportedMediaTypeException {
  const shown = String(req.headers['content-encoding'] ?? '')
    .slice(0, 40)
    .replace(/[^\x20-\x7e]/g, '?');
  return new UnsupportedMediaTypeException(
    `Unsupported Content-Encoding "${shown}": send ${accepted}`,
  );
}

function malformed(encoding: string): BadRequestException {
  return new BadRequestException(`Malformed ${encoding} request body`);
}

/** The declared encoding as the `Malformed <encoding>` message names it. */
function declaredName(req: Request): string {
  return (declaredHeader(req) ?? '').trim().toLowerCase();
}

/** Map an inflate failure to the HTTP answer: 413 for a limit, 400 for a corrupt body. */
function toHttpError(err: unknown): unknown {
  if (err instanceof InflateTooLargeError) {
    return new PayloadTooLargeException(err.message);
  }
  if (err instanceof InflateCorruptError) return malformed(err.encoding);
  return err;
}

/**
 * FR-8 on the gzip-only hook-API routes (`turn-end-cost-advisor`, `session-attribution`,
 * `log-echo`): a declared `Content-Encoding` other than gzip / identity is answered 415 before
 * body-parser would inflate it. Those routes keep body-parser's own gzip inflation, bounded by
 * their 1 MiB inflated limit. `/api/v2/otel-realtime` uses {@link preparseOtelRealtimeBody}.
 */
export const rejectUnsupportedContentEncoding: RequestHandler = (
  req,
  _res,
  next,
) => {
  const detected = detectBodyEncoding(declaredHeader(req), new Uint8Array(0), {
    zstd: false,
    sniff: false,
  });
  next(
    detected === 'unsupported'
      ? unsupportedEncoding(req, 'gzip or identity')
      : undefined,
  );
};

function mediaType(req: Request): string {
  const raw = req.headers['content-type'];
  return (typeof raw === 'string' ? raw : '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

/**
 * Can `head` still turn into a compressed magic once more bytes arrive? Lets a plain body be
 * decided on its first byte (JSON / NDJSON never starts with `1F` or `28`).
 */
function couldBeMagicPrefix(head: Buffer, zstd: boolean): boolean {
  const prefixOf = (magic: Buffer): boolean =>
    head.length < magic.length && head.equals(magic.subarray(0, head.length));
  return prefixOf(GZIP_MAGIC) || (zstd && prefixOf(ZSTD_MAGIC));
}

/**
 * Read the first bytes of the request in paused mode: up to {@link BODY_MAGIC_BYTES}, or fewer
 * once they can no longer start a compressed magic. `ended` is true when the whole body arrived
 * in `head` (the stream is consumed, and `unshift()` is no longer allowed).
 */
function peekHead(
  req: Request,
  zstd: boolean,
  done: (head: Buffer, ended: boolean) => void,
  failed: (err: Error) => void,
): void {
  const parts: Buffer[] = [];
  let peeked = 0;
  let settled = false;

  function detach(): void {
    req.removeListener('readable', onReadable);
    req.removeListener('end', onEnd);
    req.removeListener('error', onError);
  }

  function enough(): boolean {
    if (peeked >= BODY_MAGIC_BYTES) return true;
    if (peeked === 0) return false;
    return !couldBeMagicPrefix(Buffer.concat(parts, peeked), zstd);
  }

  function onReadable(): void {
    if (settled) return;
    let chunk = req.read() as Buffer | null;
    while (chunk !== null) {
      parts.push(chunk);
      peeked += chunk.length;
      if (enough()) break;
      chunk = req.read() as Buffer | null;
    }
    if (enough()) finish(false);
  }

  function onEnd(): void {
    finish(true);
  }

  function finish(ended: boolean): void {
    if (settled) return;
    settled = true;
    detach();
    done(Buffer.concat(parts, peeked), ended);
  }

  function onError(err: Error): void {
    if (settled) return;
    settled = true;
    detach();
    failed(err);
  }

  req.on('readable', onReadable);
  req.on('end', onEnd);
  req.on('error', onError);
  // Data may already be buffered by the time this middleware runs.
  onReadable();
}

/**
 * Stream the rest of the request (after `head`) through {@link boundedInflateStream} and call
 * `done` with the inflated bytes, or `failed` with an HTTP error (413 / 400). `ended` means the
 * whole body is already in `head`.
 */
function inflateRequest(
  req: Request,
  res: Response,
  head: Buffer,
  ended: boolean,
  encoding: BodyEncoding,
  limits: InflateLimits,
  done: (inflated: Buffer) => void,
  failed: (err: unknown) => void,
): void {
  const inflater = boundedInflateStream(encoding, limits);
  const out: Buffer[] = [];
  let inflatedBytes = 0;
  let settled = false;

  function detach(): void {
    req.removeListener('data', onData);
    req.removeListener('end', onEnd);
    req.removeListener('error', onFail);
    inflater.removeListener('drain', onDrain);
  }

  function onFail(err: unknown): void {
    if (settled) return;
    settled = true;
    detach();
    inflater.destroy();
    if (!res.headersSent) res.setHeader('Connection', 'close');
    // Drain whatever is still in flight so the socket is not left half-read (same as
    // body-parser's `dump()` on an aborted read); `Connection: close` ends it after the answer.
    req.resume();
    failed(toHttpError(err));
  }

  function onData(chunk: Buffer): void {
    if (settled) return;
    if (!inflater.write(chunk)) req.pause();
  }

  function onDrain(): void {
    if (!settled) req.resume();
  }

  function onEnd(): void {
    if (!settled) inflater.end();
  }

  inflater.on('data', (chunk: Buffer) => {
    out.push(chunk);
    inflatedBytes += chunk.length;
  });
  inflater.on('end', () => {
    if (settled) return;
    settled = true;
    detach();
    done(Buffer.concat(out, inflatedBytes));
  });
  inflater.on('error', onFail);
  inflater.on('drain', onDrain);

  if (head.length > 0) inflater.write(head);
  if (ended) {
    inflater.end();
    return;
  }
  req.on('data', onData);
  req.on('end', onEnd);
  req.on('error', onFail);
  // The peek read in paused mode; switch to flowing.
  req.resume();
}

/** Keep the headers truthful for anything downstream: the body is no longer encoded. */
function markInflated(req: Request, inflatedBytes: number): void {
  delete req.headers['content-encoding'];
  req.headers['content-length'] = String(inflatedBytes);
}

/** The ingest routes' limits: `LOGS_MAX_BODY_MB` and `LOGS_MAX_GZIP_RATIO` past 16 MiB. */
function logsLimits(): InflateLimits {
  return {
    maxBytes: getLogsBodyLimitBytes(),
    maxRatio: getLogsMaxGzipRatio(),
    ratioAfterBytes: GZIP_RATIO_ENFORCED_AFTER_BYTES,
  };
}

//** The declared `Content-Encoding` of an ingest request, as {@link readIngestEncodingHeader} saw it. */
const declaredIngestEncodings = new WeakMap<Request, string | undefined>();

/**
 * The header-only encoding middleware of the `/api/v2/logs` routes (FR-11). Answers 415 for a
 * `Content-Encoding` other than zstd (when the server has it) / gzip / identity, remembers the
 * declared header for {@link checkIngestBody} and removes it, so the route's `express.raw()`
 * reads the bytes unchanged and never inflates anything. Reads no body bytes itself.
 */
export const readIngestEncodingHeader: RequestHandler = (req, _res, next) => {
  const zstd = logsRoutesTakeZstd();
  const declared = declaredHeader(req);
  if (
    detectBodyEncoding(declared, new Uint8Array(0), { zstd, sniff: false }) ===
    'unsupported'
  ) {
    next(
      unsupportedEncoding(
        req,
        zstd ? 'zstd, gzip or identity' : 'gzip or identity',
      ),
    );
    return;
  }
  declaredIngestEncodings.set(req, declared);
  delete req.headers['content-encoding'];
  next();
};

/** A body accepted by {@link checkIngestBody}: the bytes as received and their encoding. */
export interface AcceptedIngestBody {
  bytes: Buffer;
  encoding: BodyEncoding;
}

/** ASCII whitespace as `String.prototype.trim` strips it. */
function isAsciiSpace(byte: number): boolean {
  return (
    byte === 0x20 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0b ||
    byte === 0x0c ||
    byte === 0x0d
  );
}

/**
 * `true` when a plain body is blank as the old `!body.trim()` check saw it. Scans bytes and
 * decodes only when a non-ASCII byte could be Unicode whitespace.
 */
function isBlankPlainBody(bytes: Buffer): boolean {
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (isAsciiSpace(byte)) continue;
    if (byte < 0x80) return false;
    return bytes.subarray(i).toString('utf8').trim() === '';
  }
  return true;
}

function emptyBody(): BadRequestException {
  return new BadRequestException('Request body must not be empty');
}

/**
 * The synchronous body answers of `POST /api/v2/logs` and `/append` (FR-11), called by the
 * controller after its metadata checks and before anything is staged. Nothing is inflated:
 *
 * - no body, or a blank plain body, or a declared inflated size of 0 → 400 `Request body must
 *   not be empty`;
 * - a declared gzip / zstd body without that encoding's magic → 400 `Malformed <encoding>
 *   request body`;
 * - a declared inflated size (gzip ISIZE, zstd `Frame_Content_Size`) over `LOGS_MAX_BODY_MB`,
 *   or a declared ratio over `LOGS_MAX_GZIP_RATIO` past 16 MiB → 413.
 *
 * An undeclared body is sniffed for the gzip / zstd magic (a proxy stripped the header). A body
 * that lies about its size, or is corrupt past its magic, is accepted here and fails in the
 * upload-queue worker as a `file` failure.
 */
export function checkIngestBody(
  req: Request,
  rawBody: unknown,
): AcceptedIngestBody {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) throw emptyBody();
  const declared = declaredIngestEncodings.get(req);
  const detected = detectBodyEncoding(
    declared,
    rawBody.subarray(0, BODY_MAGIC_BYTES),
    { zstd: logsRoutesTakeZstd(), sniff: true },
  );
  if (detected === 'mismatch') {
    throw malformed((declared ?? '').trim().toLowerCase());
  }
  if (detected === 'unsupported') {
    throw unsupportedEncoding(req, 'gzip or identity');
  }
  if (detected === 'identity') {
    if (isBlankPlainBody(rawBody)) throw emptyBody();
    return { bytes: rawBody, encoding: detected };
  }
  const inflatedSize = declaredInflatedSize(detected, rawBody);
  if (inflatedSize === 0) throw emptyBody();
  if (inflatedSize !== null) {
    const limits = logsLimits();
    if (inflatedSize > limits.maxBytes) {
      throw new PayloadTooLargeException(
        new InflateTooLargeError('size').message,
      );
    }
    if (
      inflatedSize > limits.ratioAfterBytes &&
      inflatedSize > limits.maxRatio * rawBody.length
    ) {
      throw new PayloadTooLargeException(
        new InflateTooLargeError('ratio').message,
      );
    }
  }
  return { bytes: rawBody, encoding: detected };
}

/** body-parser's strict JSON parse failure, answered 400 `Malformed JSON body`. */
function jsonParseError(message: string): Error {
  return Object.assign(new SyntaxError(message), {
    status: 400,
    statusCode: 400,
    expose: true,
    type: 'entity.parse.failed',
  });
}

/**
 * Parse a JSON body the way `express.json()` (strict) does: a leading BOM is stripped, an empty
 * body is `{}`, and only an object or array is accepted.
 */
function parseStrictJson(bytes: Buffer): unknown {
  let text = bytes.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.length === 0) return {};
  const first = /^[ \t\n\r]*([^ \t\n\r])/.exec(text)?.[1];
  if (first !== '{' && first !== '[') {
    throw jsonParseError('strict violation');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (err) {
    throw jsonParseError(err instanceof Error ? err.message : 'invalid JSON');
  }
}

/**
 * Hand a consumed realtime body to the controller as the hook-API parsers would: JSON for
 * `application/json`, a string for NDJSON, nothing for any other media type.
 */
function setConsumedBody(req: Request, bytes: Buffer): void {
  const type = mediaType(req);
  if (type === 'application/json') {
    req.body = parseStrictJson(bytes);
    return;
  }
  if (type === 'application/x-ndjson') req.body = bytes.toString('utf8');
}

/** The realtime route's limits: 1 MiB inflated ({@link HOOK_API_BODY_LIMIT}). */
function realtimeLimits(): InflateLimits {
  return {
    maxBytes: HOOK_API_BODY_LIMIT,
    maxRatio: getLogsMaxGzipRatio(),
    ratioAfterBytes: GZIP_RATIO_ENFORCED_AFTER_BYTES,
  };
}

/**
 * The `/api/v2/otel-realtime` pre-parser (FR-10). Accepts gzip, zstd (when the server's zlib has
 * it) and identity, else 415. A declared or sniffed compressed body is inflated here under the
 * 1 MiB limit and parsed: corrupt → 400 `Malformed <encoding> request body`, over the limit →
 * 413. A JSON parse failure of a declared body is body-parser's 400; of a sniffed body (a proxy
 * stripped the header) it is `Malformed <encoding> request body` too. A plain body is put back
 * and read by `express.json()` unchanged. `Content-Encoding` is always removed, so body-parser
 * never inflates anything itself.
 */
export const preparseOtelRealtimeBody: RequestHandler = (req, res, next) => {
  const zstd = serverHasZstd();
  const options = { zstd, sniff: true };
  const declared = declaredHeader(req);
  const explicit = hasExplicitHeader(req);
  const declaredAs = detectBodyEncoding(declared, new Uint8Array(0), {
    zstd,
    sniff: false,
  });
  if (declaredAs === 'unsupported') {
    next(
      unsupportedEncoding(
        req,
        zstd ? 'zstd, gzip or identity' : 'gzip or identity',
      ),
    );
    return;
  }
  const name = declaredName(req);
  delete req.headers['content-encoding'];
  if (!hasRequestBody(req) || (explicit && declaredAs === 'identity')) {
    next();
    return;
  }

  peekHead(
    req,
    zstd,
    (head, ended) => {
      const encoding = detectBodyEncoding(declared, head, options);
      if (encoding === 'mismatch') {
        if (!res.headersSent) res.setHeader('Connection', 'close');
        req.resume();
        next(malformed(name));
        return;
      }
      if (encoding === 'unsupported') {
        next(unsupportedEncoding(req, 'gzip or identity'));
        return;
      }
      if (encoding === 'identity') {
        if (!ended) {
          req.unshift(head);
          next();
          return;
        }
        try {
          setConsumedBody(req, head);
        } catch (err) {
          next(err);
          return;
        }
        next();
        return;
      }
      inflateRequest(
        req,
        res,
        head,
        ended,
        encoding,
        realtimeLimits(),
        (inflated) => {
          markInflated(req, inflated.length);
          try {
            setConsumedBody(req, inflated);
          } catch (err) {
            next(explicit ? err : malformed(encoding));
            return;
          }
          next();
        },
        (err) => next(err),
      );
    },
    (err) => next(err),
  );
};
