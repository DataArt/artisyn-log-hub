'use strict';
/**
 * Shared upload primitives used by both the Stop-triggered
 * `send-logs-hook.js` and the prompt-triggered `prompt-upload-hook.js`.
 *
 * Exports:
 *   CHUNK_SIZE_BYTES     — 900KB chunk-splitting threshold, and the on-the-wire budget per request.
 *   formatServerOrigin() — `serverUrl` reduced to its origin, for logging the upload destination.
 *   isLoopbackServerUrl() — true when `serverUrl` addresses this machine, so compressing would only
 *                          burn CPU for no transfer win.
 *   alignSliceBoundary() — newline-/UTF-8-safe end offset for a slice of an NDJSON body.
 *   readGzipRatio() / writeGzipRatio() — remembered compression ratio (`<telemetryDir>/gzip-stat.json`)
 *                          used to predict slice sizes on the next run.
 *   resetGzipSupport() / isGzipUnsupported() — reset and getter for the process-level "this
 *                          server does not accept gzip" flag.
 *   isLogHubError() / encodingRetry() — the "who answered" rule and the ladder-step decision
 *                          (twins in `otel-receiver.js`); encodingLadder() / nextLadderEncoding() /
 *                          sendOnLadder() — the zstd → gzip → plain ladder; `server-encodings.json`
 *                          remembers each server's `X-LogHub-Accept-Encoding` and refused zstd.
 *   planCompressedSlices() — adaptive slice plan for a chunked upload: predicts an uncompressed
 *                          slice length from a ratio, compresses, shrinks on overshoot.
 *   planIdentitySlices() — fixed-size newline-aligned plan used by the uncompressed fallback.
 *   uploadFile()         — single-request upload (chunk-aware via an optional chunkMeta param,
 *                          encoding-aware via an optional bodyEncoding param). Never compresses.
 *   uploadFileMaybeCompressed() — single-request upload down the body's encoding ladder.
 *   uploadFileChunked()  — splits a body >CHUNK_SIZE_BYTES into sequential chunk uploads sized so
 *                          each *request* stays under CHUNK_SIZE_BYTES on the wire, with
 *                          resumability across process restarts via a `.claude-logs.pending` file.
 *   readPendingUploads() / writePendingUploads() — helpers for that pending-upload record file,
 *                          which is a whole-file JSON document (`{version: 2, entries: {…}}`)
 *                          carrying each in-progress upload's slice plan.
 *   acquireUploadLock() / releaseUploadLock()    — mutual-exclusion lock shared by both callers
 *                          so the Stop-triggered and prompt-triggered upload paths never run at
 *                          the same time for the same project.
 *
 * All functions take `telemetryDir`/`manifestKey` as explicit params — no module-level state —
 * so both callers can use this module concurrently for different projects/sessions.
 *
 * The one deliberate exception is the module-level `gzipUnsupported` flag: it records a *transport
 * capability of the process's peer* ("this server rejected a gzipped body"), not per-project or
 * per-session state, so sharing it across every project handled by one process is exactly right —
 * it stops the hook from re-paying a rejected round-trip for each subsequent file. It is set only
 * by an encoding refusal of gzip (`applyEncodingRefusal()`) or a plain pass after an intermediary
 * refused gzip (`ladderSuccessMemory()`), and cleared only by `resetGzipSupport()` (used by
 * tests). It never stops a refused plain body from being resent gzipped.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');

const { hookLog } = require('./hook-log');
const { canResumePending } = require('./upload-skip');
const { proxyAgentFor, proxyLabel, requestHostname } = require('./proxy-agent');

const HOOK_FILE = 'upload-logs.js';

// 900KB, not 10MB: many deployments sit behind a reverse proxy (e.g. nginx) whose
// client_max_body_size defaults to 1MB and 413s any larger request before it ever reaches the
// app — a limit this hook cannot detect or negotiate. 900KB leaves ~124KB of headroom under that
// 1,048,576-byte default. See docs/knowledgebase/hook-api-versioning.md for the full writeup.
const CHUNK_SIZE_BYTES = 900 * 1024;

/**
 * How many bytes of a 201 response body `uploadFile()` keeps for parsing. The old 2000-byte cap
 * could cut a response carrying `failedUploads` (DD-25, up to 20 `{sessionId, type}` entries) or a
 * long `warnings` list mid-JSON, which the fail-open parse then silently dropped.
 */
const UPLOAD_RESPONSE_READ_CAP = 65536;

/**
 * sha256 hex of an upload body as the server hashes it (DD-24 `contentSha256`): the server reads
 * the staged body as a UTF-8 string and hashes its UTF-8 encoding, so the body is round-tripped
 * through a string here too. For valid UTF-8 that is the bytes themselves; a stray invalid byte
 * becomes U+FFFD on both sides instead of making every upload of the file a hash mismatch.
 * @param {Buffer|string} body - the uncompressed body
 * @returns {string}
 */
function bodyContentSha256(body) {
  const text = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Pull the DD-25 upload feedback out of a parsed 201 body, fail-open: a missing or malformed field
 * is simply absent, a malformed `failedUploads` entry is dropped on its own.
 * @param {unknown} parsed
 * @returns {{ failedUploads?: Array<{sessionId: string, type: string}>, sessionDeleted?: true }}
 */
function parseUploadFeedback(parsed) {
  const out = {};
  if (!parsed || typeof parsed !== 'object') return out;
  if (Array.isArray(parsed.failedUploads)) {
    const list = parsed.failedUploads
      .filter((f) => f && typeof f === 'object' && typeof f.sessionId === 'string' && f.sessionId
        && typeof f.type === 'string' && f.type)
      .map((f) => ({ sessionId: f.sessionId, type: f.type }));
    if (list.length > 0) out.failedUploads = list;
  }
  if (parsed.sessionDeleted === true) out.sessionDeleted = true;
  return out;
}

// --- gzip transport tuning -------------------------------------------------
// A compressed request carries far more than 900KB of NDJSON, but how much more is only knowable
// after compressing. The planner therefore *predicts* an uncompressed slice length from a ratio,
// compresses, and shrinks on overshoot; these constants pin that loop's behaviour so it is not
// re-tuned per call site.

/** Ratio assumed when no usable ratio has been remembered yet. */
const GZIP_DEFAULT_RATIO = 8.0;
/** Multiplier applied to the predicted slice length, so a mispredicted ratio still fits. */
const GZIP_SAFETY_MARGIN = 0.8;
/** Factor the predicted slice length is multiplied by after each overshoot. */
const GZIP_SHRINK_FACTOR = 0.5;
/** Max shrink retries for one slice before falling back to an uncompressed slice. */
const GZIP_MAX_RECOMPRESS = 4;
/** Hard cap on a single uncompressed slice (16MB), bounding peak memory per compression. */
const GZIP_MAX_SLICE_BYTES = 16 * 1024 * 1024;
/** A compressed slice below this fraction of the budget means the ratio was under-predicted. */
const GZIP_REGROW_FRACTION = 0.5;
/** Validity clamp for a remembered/observed ratio. */
const GZIP_RATIO_MIN = 1.0;
const GZIP_RATIO_MAX = 100;
/** Ratio-memory filename, always resolved under the caller-supplied `telemetryDir`. */
const GZIP_STAT_FILE = 'gzip-stat.json';
/** Floor for the 413-driven halving of the on-the-wire budget. */
const GZIP_MIN_WIRE_BUDGET = 128 * 1024;
/** Max 413-driven re-plans per `uploadFileChunked()` call. */
const GZIP_MAX_BUDGET_RETRIES = 2;
/** Max ladder restarts (to a less compact encoding) per `uploadFileChunked()` call. */
const ENCODING_MAX_RESTARTS = 2;

/**
 * DD-13 (plan `2026-11-18-receiver-upload-queue`): how long one request may take to *connect*
 * (DNS + TCP, plus the TLS handshake for https) before it is destroyed with `ECONNTIMEOUT`. A
 * response timeout after connecting stays the per-request `sendLogsTimeoutMs`.
 */
const UPLOAD_CONNECT_TIMEOUT_MS = 3000;

/** Network error codes that mean "the server cannot be reached at all" (DD-13). */
const UNREACHABLE_ERROR_CODES = Object.freeze([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNTIMEOUT',
]);

/**
 * `true` when a request error code means the server is unreachable, so a caller should stop
 * processing more files in this run instead of paying one timeout per file.
 * @param {string|null|undefined} code
 * @returns {boolean}
 */
function isUnreachableError(code) {
  return typeof code === 'string' && UNREACHABLE_ERROR_CODES.includes(code);
}

/**
 * Reduce a configured `serverUrl` to its origin (`protocol//host:port`) for logging.
 *
 * Every upload destination is config-driven (`.artisyn/config/log-hub.json` → `serverUrl`); nothing
 * in the hook hardcodes a host. A stale or mistyped value is therefore invisible until someone
 * notices sessions landing in the wrong instance, so every per-run log line names the origin it
 * used. Only the origin: never the path, the query string (which carries sessionId) or the API key.
 *
 * @param {string} serverUrl
 * @returns {string} the origin, or the raw value (truncated) when it cannot be parsed — an
 *   unparsable `serverUrl` is exactly the case worth showing verbatim.
 */
function formatServerOrigin(serverUrl) {
  const raw = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  if (!raw) return '(unset)';
  try {
    return new URL(raw).origin;
  } catch {
    return raw.slice(0, 100);
  }
}

// ---------------------------------------------------------------------------
// gzip transport helpers
// ---------------------------------------------------------------------------

/**
 * True when `serverUrl` addresses this same machine.
 *
 * Compressing for a loopback destination is pure loss: there is no network to save, so the gzip CPU
 * cost is spent for nothing (and a local dev server is exactly where the hook runs most often).
 * Decided from the URL alone — no probing, no config flag — using the same `new URL()` parse as
 * `formatServerOrigin()`.
 *
 * @param {string} serverUrl
 * @returns {boolean} false for anything unparsable — such an upload fails on its own merits.
 */
function isLoopbackServerUrl(serverUrl) {
  const raw = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  if (!raw) return false;
  let hostname;
  try {
    hostname = new URL(raw).hostname.toLowerCase();
  } catch {
    return false;
  }
  // `URL.hostname` keeps the brackets around an IPv6 literal (`http://[::1]/` → `[::1]`).
  const host = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * Pick a safe end offset for the slice `[start, targetEnd)` of an NDJSON body.
 *
 * Two problems it solves at once: a slice that ends mid-line is fine for the server (it concatenates
 * chunks before parsing) but makes every slice individually un-decodable, and — the latent bug in
 * the previous fixed-offset slicing — a slice that ends mid-UTF-8-character produces mojibake the
 * moment anything decodes a chunk on its own. So: prefer to cut just after a newline; failing that,
 * back off to a UTF-8 character boundary.
 *
 * @param {Buffer} body
 * @param {number} start inclusive start offset of the slice
 * @param {number} targetEnd desired exclusive end offset
 * @returns {number} an end offset strictly greater than `start`, so a planner looping on this can
 *   never stall.
 */
function alignSliceBoundary(body, start, targetEnd) {
  if (targetEnd >= body.length) return body.length;
  for (let i = targetEnd - 1; i >= start; i--) {
    if (body[i] === 0x0A) return i + 1;
  }
  // No newline in range (one giant line): walk back off any UTF-8 continuation byte (10xxxxxx),
  // floored at start + 1 so the slice is never empty.
  let end = targetEnd;
  while (end > start + 1 && (body[end] & 0xC0) === 0x80) end--;
  return end;
}

/**
 * Read the remembered compression ratio of one encoding from `<telemetryDir>/gzip-stat.json`:
 * gzip's in the top-level `ratio` (the only key older hooks read), zstd's in `zstd.ratio`.
 *
 * Degrades silently in the same way as `acquireUploadLock()`'s lock read: a missing, unreadable,
 * malformed or out-of-clamp value is simply "no memory yet", never an upload failure.
 *
 * @param {string} telemetryDir caller-supplied — never a hardcoded path.
 * @param {'gzip'|'zstd'} [encoding] default gzip
 * @returns {number} the remembered ratio, or `GZIP_DEFAULT_RATIO`.
 */
function readGzipRatio(telemetryDir, encoding) {
  try {
    const raw = fs.readFileSync(path.join(telemetryDir, GZIP_STAT_FILE), 'utf8');
    const parsed = JSON.parse(raw);
    const holder = encoding === 'zstd' ? parsed && parsed.zstd : parsed;
    const ratio = holder && typeof holder.ratio === 'number' ? holder.ratio : NaN;
    if (Number.isFinite(ratio) && ratio >= GZIP_RATIO_MIN && ratio <= GZIP_RATIO_MAX) {
      return ratio;
    }
  } catch {
    // missing, unreadable or corrupt stat file — fall back to the default prediction
  }
  return GZIP_DEFAULT_RATIO;
}

/**
 * Best-effort write of the observed compression ratio of one encoding to
 * `<telemetryDir>/gzip-stat.json`, keeping the other encoding's entry.
 *
 * Purely an optimisation for the *next* run's first slice prediction, so a failure to persist it is
 * logged and shrugged off — never propagated to the upload.
 *
 * @param {string} telemetryDir caller-supplied — never a hardcoded path.
 * @param {number} ratio ignored unless finite and within [GZIP_RATIO_MIN, GZIP_RATIO_MAX].
 * @param {string|null} [sessionId]
 * @param {string|null} [cwd]
 * @param {'gzip'|'zstd'} [encoding] default gzip
 */
function writeGzipRatio(telemetryDir, ratio, sessionId, cwd, encoding) {
  if (!Number.isFinite(ratio) || ratio < GZIP_RATIO_MIN || ratio > GZIP_RATIO_MAX) return;
  const prev = readJsonStateFile(telemetryDir, GZIP_STAT_FILE) || {};
  const updatedAt = new Date().toISOString();
  const next = {};
  if (typeof prev.ratio === 'number') {
    next.ratio = prev.ratio;
    next.updatedAt = prev.updatedAt;
  }
  if (prev.zstd && typeof prev.zstd === 'object' && typeof prev.zstd.ratio === 'number') {
    next.zstd = { ratio: prev.zstd.ratio, updatedAt: prev.zstd.updatedAt };
  }
  if (encoding === 'zstd') {
    next.zstd = { ratio, updatedAt };
  } else {
    next.ratio = ratio;
    next.updatedAt = updatedAt;
  }
  if (!writeJsonStateFileAtomic(telemetryDir, GZIP_STAT_FILE, next)) {
    hookLog(HOOK_FILE, sessionId || null, 'warn', `failed to write ${GZIP_STAT_FILE}`, cwd || null);
  }
}

// Process-level "the peer rejected a gzipped body" flag. See the module header for why this one
// piece of module-level state is intentional.
let gzipUnsupported = false;

// The v2 log-ingest controller's own validation messages (server/src/logs/logs-v2.controller.ts).
// A 400 carrying any of these is a complaint about the *request parameters*, not about the body
// encoding — treating it as an encoding rejection would disable compression for the whole process
// over an unrelated bug.
const V2_VALIDATION_MESSAGES = [
  'Missing sessionId query parameter',
  'Missing type query parameter',
  'Request body must not be empty',
  'Incomplete chunked-upload parameters',
  'chunkIndex and totalChunks must be non-negative integers',
  'chunkIndex/totalChunks out of range',
  'Missing totalSize on first chunk',
  'Unknown uploadId',
  'totalChunks mismatch for uploadId',
  // `POST /api/v2/logs/append` (2026-11-24-traffic-optimization).
  'Append is supported only for claude and claude-subagent logs',
  'Missing startLine query parameter',
  'startLine must be a non-negative integer',
  // `server/src/logs/upload-metadata.ts` (each message continues with what was expected).
  'Invalid type query parameter',
  'Invalid sessionId query parameter',
  'Invalid uploadId query parameter',
];

/**
 * Read the process-level "the peer rejected a gzipped body" flag (`append-upload.js` decides the
 * delta's encoding with it; the flag itself stays a module `let`).
 * @returns {boolean}
 */
function isGzipUnsupported() {
  return gzipUnsupported;
}

/**
 * Clear the process-level gzip-unsupported flag. Exists for tests, which share one process across
 * cases and would otherwise leak a latched rejection from one case into the next.
 */
function resetGzipSupport() {
  gzipUnsupported = false;
}

// ---------------------------------------------------------------------------
// "Who answered" rule and the encoding ladder (plan 2026-12-10-otel-loss-waf-heal, FR-1..FR-3,
// FR-10; algorithm doc docs/knowledgebase/algorithms/hook-upload-skip.md rules 11-17).
// `isLogHubError` / `encodingRetry` have a built-ins-only twin in `otel-receiver.js`; the same
// rows run against both copies.
// ---------------------------------------------------------------------------

/** How many bytes of a non-2xx answer are kept for the "who answered" rule (the raw body). */
const RAW_ERROR_BODY_CAP = 65536;

/** The statuses an intermediary (WAF, proxy) answers an upload with that the ladder steps over. */
const UPLOAD_STATUS_SET = Object.freeze([400, 401, 403, 415]);

/** The encodings, most compact first; `identity` is a plain body. */
const ENCODING_COMPACTNESS = Object.freeze({ zstd: 2, gzip: 1, identity: 0 });

/** The zstd level the hook compresses with (PoC 2026-12-10-1654-zstd-vs-brotli). */
const ZSTD_LEVEL = 3;

/** How long an advertisement (`X-LogHub-Accept-Encoding`) is believed after it was seen. */
const SERVER_ENCODINGS_TTL_MS = 24 * 3_600_000;

/** How long a refused zstd stays off for a server. */
const ZSTD_REFUSE_MS = 24 * 3_600_000;

/** An unchanged advertisement is re-stamped (and the file rewritten) at most this often. */
const SERVER_ENCODINGS_REFRESH_MS = 3_600_000;

/** `<telemetryDir>/server-encodings.json`: what each server advertised, and refused zstd. */
const SERVER_ENCODINGS_FILE = 'server-encodings.json';

/** The response header a Log Hub server advertises its ingest encodings with. */
const ACCEPT_ENCODING_HEADER = 'x-loghub-accept-encoding';

/**
 * Whether an answer came from Log Hub itself (rule 11): a non-2xx status whose body parses as JSON
 * with a numeric `statusCode`. Anything else (a WAF's HTML page, a proxy's text error) is an
 * intermediary. A body cut off by `RAW_ERROR_BODY_CAP` does not parse; it still counts as Log Hub
 * when it starts with `{` and carries a numeric `"statusCode"` field — a cut-off body is never an
 * intermediary on parse failure alone.
 * @param {number} status
 * @param {string} bodyText the raw answer body (capped)
 * @returns {boolean}
 */
function isLogHubError(status, bodyText) {
  if (typeof status !== 'number' || (status >= 200 && status < 300)) return false;
  const text = typeof bodyText === 'string' ? bodyText.trim() : '';
  if (!text.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(text);
    return !!parsed && typeof parsed === 'object' && typeof parsed.statusCode === 'number';
  } catch {
    return /"statusCode"\s*:\s*-?\d/.test(text);
  }
}

/**
 * The `message` of a Log Hub error body, or '' when it has none (or is an array of messages).
 * @param {string} bodyText
 * @returns {string}
 */
function logHubMessage(bodyText) {
  try {
    const parsed = JSON.parse(typeof bodyText === 'string' ? bodyText : '');
    return parsed && typeof parsed.message === 'string' ? parsed.message : '';
  } catch {
    return '';
  }
}

/**
 * Classify one refused answer to a body sent in `sentEncoding` (rule 12).
 * @param {'zstd'|'gzip'|'identity'|null} sentEncoding
 * @param {number|null} status
 * @param {string} bodyText the raw answer body (capped)
 * @param {ReadonlyArray<number>} statusSet the calling side's intermediary status set
 * @returns {{ retry: 'next'|null, logHub: boolean, intermediary: boolean, encodingRefusal: boolean }}
 *   `encodingRefusal`: a 415 to a compressed body, or Log Hub's `Malformed <enc> request body`.
 */
function classifyEncodingAnswer(sentEncoding, status, bodyText, statusSet) {
  const enc = sentEncoding === 'gzip' || sentEncoding === 'zstd' ? sentEncoding : 'identity';
  const logHub = isLogHubError(status, bodyText);
  const out = { retry: null, logHub, intermediary: false, encodingRefusal: false };
  if (typeof status !== 'number' || (status >= 200 && status < 300)) return out;
  const set = Array.isArray(statusSet) ? statusSet : [];
  if (status === 415 && enc !== 'identity') {
    out.retry = 'next';
    out.encodingRefusal = true;
    out.intermediary = !logHub && set.includes(415);
    return out;
  }
  if (logHub) {
    if (status === 400 && enc !== 'identity' && logHubMessage(bodyText) === `Malformed ${enc} request body`) {
      out.retry = 'next';
      out.encodingRefusal = true;
    }
    return out;
  }
  if (set.includes(status)) {
    out.retry = 'next';
    out.intermediary = true;
  }
  return out;
}

/**
 * Whether a refused body is resent in the next untried encoding of its ladder (rule 12).
 * @param {'zstd'|'gzip'|'identity'|null} sentEncoding
 * @param {number|null} status
 * @param {string} bodyText the raw answer body (capped)
 * @param {ReadonlyArray<number>} statusSet the calling side's intermediary status set
 * @returns {'next'|null}
 */
function encodingRetry(sentEncoding, status, bodyText, statusSet) {
  return classifyEncodingAnswer(sentEncoding, status, bodyText, statusSet).retry;
}

/**
 * The encoding ladder of one body (rule 13). Loopback is plain only. Otherwise zstd first when the
 * server advertised it, it is not refused and this Node has it; then gzip, then plain — unless gzip
 * is latched off for the run, when plain comes before gzip (gzip stays the plain body's fallback).
 * @param {{ loopback: boolean, gzipUnsupported: boolean, zstdAdvertised?: boolean,
 *   zstdAvailable?: boolean, zstdRefused?: boolean }} input
 * @returns {Array<'zstd'|'gzip'|'identity'>}
 */
function encodingLadder(input) {
  if (input.loopback) return ['identity'];
  const ladder = input.zstdAdvertised && input.zstdAvailable && !input.zstdRefused ? ['zstd'] : [];
  if (input.gzipUnsupported) ladder.push('identity', 'gzip');
  else ladder.push('gzip', 'identity');
  return ladder;
}

/**
 * The encoding to resend a refused body in (rule 14): the first ladder entry after `current` not yet
 * tried for this body; a refused plain body falls back to gzip when the ladder has it and gzip was
 * not tried. Null when nothing is left — the ladder is exhausted.
 * @param {ReadonlyArray<string>} ladder
 * @param {string} current
 * @param {Iterable<string>} tried the encodings already sent for this body (incl. `current`)
 * @returns {'zstd'|'gzip'|'identity'|null}
 */
function nextLadderEncoding(ladder, current, tried) {
  const done = new Set(tried);
  done.add(current);
  const at = ladder.indexOf(current);
  for (let i = at + 1; i < ladder.length && at >= 0; i++) {
    if (!done.has(ladder[i])) return ladder[i];
  }
  if (current === 'identity' && ladder.includes('gzip') && !done.has('gzip')) return 'gzip';
  return null;
}

/**
 * How a chunked upload takes a ladder step (rule 15): to a less compact encoding it restarts the
 * whole file (slices sized for the more compact one can exceed the budget); to a more compact one
 * (plain → gzip) it resends the same slice.
 * @param {string} from
 * @param {string} to
 * @returns {'restart'|'slice'}
 */
function chunkedEncodingStep(from, to) {
  return (ENCODING_COMPACTNESS[to] || 0) < (ENCODING_COMPACTNESS[from] || 0) ? 'restart' : 'slice';
}

/**
 * Whether an exhausted ladder means "blocked by an intermediary" (rule 16): every step was refused
 * by an intermediary status or by an encoding refusal, and at least one by an intermediary.
 * @param {Array<{ intermediary: boolean, encodingRefusal: boolean }>} steps
 * @returns {boolean}
 */
function isBlockedLadder(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return false;
  return steps.every((s) => s.intermediary || s.encodingRefusal) && steps.some((s) => s.intermediary);
}

/**
 * What a success after an intermediary refusal teaches (rule 16): zstd refused by an intermediary
 * then gzip passing → zstd off for this server for 24 h; gzip refused by an intermediary then plain
 * passing → gzip latched off for the run.
 * @param {Iterable<string>} intermediaryRefused encodings an intermediary refused for this body
 * @param {string} successEncoding
 * @returns {{ refuseZstd: boolean, latchGzip: boolean }}
 */
function ladderSuccessMemory(intermediaryRefused, successEncoding) {
  const refused = new Set(intermediaryRefused);
  return {
    refuseZstd: successEncoding === 'gzip' && refused.has('zstd'),
    latchGzip: successEncoding === 'identity' && refused.has('gzip'),
  };
}

/**
 * `X-LogHub-Accept-Encoding` parsed into a list of lowercase encodings; null when absent.
 * @param {unknown} value
 * @returns {string[]|null}
 */
function parseAcceptEncodingHeader(value) {
  const raw = Array.isArray(value) ? value.join(',') : value;
  if (typeof raw !== 'string') return null;
  const list = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length > 0 ? list : null;
}

/**
 * The next `server-encodings.json` entry of one server after an answer (rule 17). Only a Log Hub
 * answer (2xx, or `isLogHubError`) updates it: a missing header there means an older server, gzip
 * only. An intermediary answer returns `prev` unchanged. A live `zstdRefusedUntil` is kept.
 * @param {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null} prev
 * @param {{ ok: boolean, logHub: boolean, acceptEncoding: string|string[]|null|undefined }} answer
 * @param {number} now epoch ms
 * @returns {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null}
 */
function nextServerEncodingsEntry(prev, answer, now) {
  if (!answer || !(answer.ok || answer.logHub)) return prev;
  const encodings = parseAcceptEncodingHeader(answer.acceptEncoding) || ['gzip'];
  const next = { encodings, seenAt: now };
  if (prev && typeof prev.zstdRefusedUntil === 'number' && prev.zstdRefusedUntil > now) {
    next.zstdRefusedUntil = prev.zstdRefusedUntil;
  }
  if (prev && sameServerEncodings(prev, next) && now - prev.seenAt < SERVER_ENCODINGS_REFRESH_MS) return prev;
  return next;
}

/**
 * @param {{ encodings: string[], zstdRefusedUntil?: number }} a
 * @param {{ encodings: string[], zstdRefusedUntil?: number }} b
 * @returns {boolean} same advertisement and same refusal
 */
function sameServerEncodings(a, b) {
  return JSON.stringify(a.encodings) === JSON.stringify(b.encodings)
    && (a.zstdRefusedUntil || 0) === (b.zstdRefusedUntil || 0);
}

/**
 * The entry with zstd refused until `now + ZSTD_REFUSE_MS` (rule 17).
 * @param {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null} prev
 * @param {number} now
 * @returns {{ encodings: string[], seenAt: number, zstdRefusedUntil: number }}
 */
function withZstdRefused(prev, now) {
  const base = prev || { encodings: ['gzip'], seenAt: 0 };
  return { encodings: base.encodings, seenAt: base.seenAt, zstdRefusedUntil: now + ZSTD_REFUSE_MS };
}

/**
 * What an entry says now (rule 17): advertised only within `SERVER_ENCODINGS_TTL_MS` of being seen;
 * while refused, the advertisement is ignored.
 * @param {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null} entry
 * @param {number} now
 * @returns {{ zstdAdvertised: boolean, zstdRefused: boolean }}
 */
function serverEncodingsView(entry, now) {
  if (!entry) return { zstdAdvertised: false, zstdRefused: false };
  const fresh = typeof entry.seenAt === 'number' && now - entry.seenAt < SERVER_ENCODINGS_TTL_MS && now >= entry.seenAt;
  const zstdRefused = typeof entry.zstdRefusedUntil === 'number' && entry.zstdRefusedUntil > now;
  return { zstdAdvertised: fresh && Array.isArray(entry.encodings) && entry.encodings.includes('zstd'), zstdRefused };
}

/**
 * Whether a zstd frame declares its content size (`Frame_Content_Size`), which the server needs for
 * its synchronous 413. True when the frame header descriptor has the FCS flag, or Single_Segment
 * (then a 1-byte size is present).
 * @param {Buffer} buf
 * @returns {boolean}
 */
function hasZstdFrameContentSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 5) return false;
  if (buf[0] !== 0x28 || buf[1] !== 0xb5 || buf[2] !== 0x2f || buf[3] !== 0xfd) return false;
  return (buf[4] >> 6) !== 0 || (buf[4] & 0x20) !== 0;
}

/**
 * zstd-compress one-shot with the pledged source size. Null when this Node has no zstd or the frame
 * does not declare its size — that body is then sent gzip.
 * @param {Buffer} buf
 * @returns {Buffer|null}
 */
function zstdCompressWithSize(buf) {
  if (typeof zlib.zstdCompressSync !== 'function') return null;
  try {
    const c = zlib.constants;
    const params = {};
    if (typeof c.ZSTD_c_compressionLevel === 'number') params[c.ZSTD_c_compressionLevel] = ZSTD_LEVEL;
    if (typeof c.ZSTD_c_contentSizeFlag === 'number') params[c.ZSTD_c_contentSizeFlag] = 1;
    const out = zlib.zstdCompressSync(buf, { params, pledgedSrcSize: buf.length });
    return hasZstdFrameContentSize(out) ? out : null;
  } catch {
    return null;
  }
}

let zstdAvailableCache = null;

/**
 * Whether this Node can send zstd the server can size (probed once per process).
 * @returns {boolean}
 */
function isZstdAvailable() {
  if (zstdAvailableCache === null) {
    zstdAvailableCache = zstdCompressWithSize(Buffer.from('{"probe":true}\n', 'utf8')) !== null;
  }
  return zstdAvailableCache;
}

/**
 * `buf` in `encoding`. A zstd body the server could not size comes back gzip.
 * @param {'zstd'|'gzip'|'identity'} encoding
 * @param {Buffer} buf
 * @returns {{ body: Buffer, encoding: 'zstd'|'gzip'|'identity' }}
 */
function encodeBody(encoding, buf) {
  if (encoding === 'zstd') {
    const z = zstdCompressWithSize(buf);
    if (z) return { body: z, encoding: 'zstd' };
    return { body: zlib.gzipSync(buf), encoding: 'gzip' };
  }
  if (encoding === 'gzip') return { body: zlib.gzipSync(buf), encoding: 'gzip' };
  return { body: buf, encoding: 'identity' };
}

/** @param {string} enc @returns {string} the encoding as log lines name it (`identity` → `plain`) */
function encodingName(enc) {
  return enc === 'identity' ? 'plain' : enc;
}

/** @param {string} serverUrl @returns {string} the per-server key of the state files */
function serverStateKey(serverUrl) {
  return String(serverUrl || '').trim().replace(/\/+$/, '');
}

/**
 * Read a JSON state file under `telemetryDir`; null when missing, unreadable or not a JSON object.
 * Shared by `append-off.json`, `server-encodings.json` and `gzip-stat.json`.
 * @param {string} telemetryDir
 * @param {string} fileName
 * @returns {Record<string, any>|null}
 */
function readJsonStateFile(telemetryDir, fileName) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(telemetryDir, fileName), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // missing or malformed — the caller's default applies
  }
  return null;
}

/**
 * Write a JSON state file under `telemetryDir` with temp file + rename. Never throws.
 * @param {string} telemetryDir
 * @param {string} fileName
 * @param {unknown} value
 * @returns {boolean} true when the file was written
 */
function writeJsonStateFileAtomic(telemetryDir, fileName, value) {
  const filePath = path.join(telemetryDir, fileName);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(telemetryDir, { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(value), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // never existed, or already gone
    }
    return false;
  }
}

/** In-process copy of the entries, for callers that pass no `telemetryDir`. */
const serverEncodingsMemory = new Map();

/**
 * @param {unknown} e
 * @returns {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null}
 */
function normalizeServerEncodingsEntry(e) {
  if (!e || typeof e !== 'object' || !Array.isArray(e.encodings) || typeof e.seenAt !== 'number') return null;
  const out = { encodings: e.encodings.filter((x) => typeof x === 'string'), seenAt: e.seenAt };
  if (typeof e.zstdRefusedUntil === 'number' && Number.isFinite(e.zstdRefusedUntil)) out.zstdRefusedUntil = e.zstdRefusedUntil;
  return out;
}

/**
 * The stored entry of one server (file when `telemetryDir` is given, else process memory).
 * @param {string|null|undefined} telemetryDir
 * @param {string} serverUrl
 * @returns {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null}
 */
function loadServerEncodings(telemetryDir, serverUrl) {
  const key = serverStateKey(serverUrl);
  const mem = serverEncodingsMemory.get(key) || null;
  if (!telemetryDir) return mem;
  const file = readJsonStateFile(telemetryDir, SERVER_ENCODINGS_FILE);
  const fromFile = file && file.v === 1 && file.servers && typeof file.servers === 'object'
    ? normalizeServerEncodingsEntry(file.servers[key])
    : null;
  if (mem && (!fromFile || mem.seenAt > fromFile.seenAt || (mem.zstdRefusedUntil || 0) > (fromFile.zstdRefusedUntil || 0))) return mem;
  return fromFile;
}

/**
 * Store one server's entry when it changed; the file is rewritten atomically, expired entries of
 * other servers dropped.
 * @param {string|null|undefined} telemetryDir
 * @param {string} serverUrl
 * @param {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null} prev
 * @param {{ encodings: string[], seenAt: number, zstdRefusedUntil?: number }|null} next
 * @param {number} now
 */
function storeServerEncodings(telemetryDir, serverUrl, prev, next, now) {
  if (!next || next === prev) return;
  const key = serverStateKey(serverUrl);
  serverEncodingsMemory.set(key, next);
  if (!telemetryDir) return;
  const file = readJsonStateFile(telemetryDir, SERVER_ENCODINGS_FILE);
  const servers = {};
  if (file && file.v === 1 && file.servers && typeof file.servers === 'object') {
    for (const [k, v] of Object.entries(file.servers)) {
      const e = normalizeServerEncodingsEntry(v);
      if (!e) continue;
      const live = now - e.seenAt < SERVER_ENCODINGS_TTL_MS || (e.zstdRefusedUntil || 0) > now;
      if (live) servers[k] = e;
    }
  }
  servers[key] = next;
  writeJsonStateFileAtomic(telemetryDir, SERVER_ENCODINGS_FILE, { v: 1, servers });
}

/**
 * Update the server's entry from one `uploadFile()` result (rule 17); intermediary answers and
 * network errors leave it as it is.
 * @param {string} serverUrl
 * @param {string|null|undefined} telemetryDir
 * @param {{ success?: boolean, logHubError?: boolean, acceptEncoding?: string|null }} result
 * @param {number} now
 */
function observeUploadAnswer(serverUrl, telemetryDir, result, now) {
  if (!result) return;
  const prev = loadServerEncodings(telemetryDir, serverUrl);
  const next = nextServerEncodingsEntry(prev, {
    ok: result.success === true,
    logHub: result.logHubError === true,
    acceptEncoding: result.acceptEncoding,
  }, now);
  storeServerEncodings(telemetryDir, serverUrl, prev, next, now);
}

/**
 * Remember that `serverUrl` refused zstd, for `ZSTD_REFUSE_MS`.
 * @param {string} serverUrl
 * @param {string|null|undefined} telemetryDir
 * @param {number} now
 */
function refuseZstdFor(serverUrl, telemetryDir, now) {
  const prev = loadServerEncodings(telemetryDir, serverUrl);
  storeServerEncodings(telemetryDir, serverUrl, prev, withZstdRefused(prev, now), now);
}

/**
 * The encoding ladder of a body sent to `serverUrl` now.
 * @param {string} serverUrl
 * @param {string|null|undefined} telemetryDir
 * @param {number} [now]
 * @returns {Array<'zstd'|'gzip'|'identity'>}
 */
function uploadEncodingLadder(serverUrl, telemetryDir, now) {
  const view = serverEncodingsView(loadServerEncodings(telemetryDir, serverUrl), now === undefined ? Date.now() : now);
  return encodingLadder({
    loopback: isLoopbackServerUrl(serverUrl),
    gzipUnsupported,
    zstdAdvertised: view.zstdAdvertised,
    zstdAvailable: isZstdAvailable(),
    zstdRefused: view.zstdRefused,
  });
}

/**
 * The side effects of one refused answer: an encoding refusal of gzip latches gzip off for the run
 * (the 3.7.1 plain resend), of zstd turns zstd off for the server for 24 h.
 * @param {string} serverUrl
 * @param {string|null|undefined} telemetryDir
 * @param {string} sentEncoding
 * @param {{ encodingRefusal: boolean }} cls
 * @param {number} now
 */
function applyEncodingRefusal(serverUrl, telemetryDir, sentEncoding, cls, now) {
  const effects = refusalEffects(sentEncoding, cls);
  if (effects.latchGzip) gzipUnsupported = true;
  if (effects.refuseZstd) refuseZstdFor(serverUrl, telemetryDir, now);
}

/**
 * What one refused answer teaches at once (rule 16): an encoding refusal (415, `Malformed <enc>`)
 * of gzip latches gzip off for the run; of zstd, refuses zstd for the server for 24 h. An
 * intermediary answer alone teaches nothing here (see `ladderSuccessMemory`).
 * @param {string|null} sentEncoding
 * @param {{ encodingRefusal: boolean }} cls
 * @returns {{ latchGzip: boolean, refuseZstd: boolean }}
 */
function refusalEffects(sentEncoding, cls) {
  const refusal = !!(cls && cls.encodingRefusal);
  return { latchGzip: refusal && sentEncoding === 'gzip', refuseZstd: refusal && sentEncoding === 'zstd' };
}

/**
 * Whether a stored chunked plan may be resumed under this body's ladder: every slice encoding must
 * still be in it (a zstd plan after zstd was refused restarts under a new uploadId).
 * @param {Array<{ enc: string }>} slices
 * @param {ReadonlyArray<string>} ladder
 * @returns {boolean}
 */
function slicesFitLadder(slices, ladder) {
  return Array.isArray(slices) && slices.every((sl) => ladder.includes(sl.enc));
}

/**
 * The side effects of a success after intermediary refusals (`ladderSuccessMemory`).
 * @param {string} serverUrl
 * @param {string|null|undefined} telemetryDir
 * @param {Set<string>} intermediaryRefused
 * @param {string} successEncoding
 * @param {number} now
 */
function applyLadderSuccess(serverUrl, telemetryDir, intermediaryRefused, successEncoding, now) {
  if (intermediaryRefused.size === 0) return;
  const memory = ladderSuccessMemory(intermediaryRefused, successEncoding);
  if (memory.refuseZstd) refuseZstdFor(serverUrl, telemetryDir, now);
  if (memory.latchGzip) gzipUnsupported = true;
}

/**
 * Send one body (a single upload or an append delta) down its encoding ladder (Architecture
 * decisions "Upload paths"): the first encoding, then — after an answer `encodingRetry` says
 * `'next'` to — the same body once in each next untried encoding.
 * @param {{ serverUrl: string, telemetryDir?: string|null, body: Buffer, label: string,
 *   hookSessionId: string|null, cwd: string|null,
 *   send: (wire: Buffer, encoding: 'zstd'|'gzip'|'identity') => Promise<object> }} ctx
 * @returns {Promise<{ result: any, encoding: 'zstd'|'gzip'|'identity', requests: number,
 *   wireBytes: number, steps: number, blockedByIntermediary: boolean }>}
 */
async function sendOnLadder(ctx) {
  const ladder = uploadEncodingLadder(ctx.serverUrl, ctx.telemetryDir);
  const tried = new Set();
  const steps = [];
  const intermediaryRefused = new Set();
  let current = ladder[0];
  let requests = 0;
  let wireBytes = 0;
  for (;;) {
    const encoded = encodeBody(current, ctx.body);
    current = encoded.encoding;
    tried.add(current);
    const result = await ctx.send(encoded.body, current);
    requests++;
    wireBytes += encoded.body.length;
    const now = Date.now();
    observeUploadAnswer(ctx.serverUrl, ctx.telemetryDir, result, now);
    if (result.success) {
      applyLadderSuccess(ctx.serverUrl, ctx.telemetryDir, intermediaryRefused, current, now);
      return { result, encoding: current, requests, wireBytes, steps: steps.length, blockedByIntermediary: false };
    }
    const cls = classifyEncodingAnswer(current, result.statusCode, result.errorBody || '', UPLOAD_STATUS_SET);
    applyEncodingRefusal(ctx.serverUrl, ctx.telemetryDir, current, cls, now);
    if (cls.retry !== 'next') {
      return { result, encoding: current, requests, wireBytes, steps: steps.length, blockedByIntermediary: false };
    }
    steps.push(cls);
    if (cls.intermediary) intermediaryRefused.add(current);
    const next = nextLadderEncoding(ladder, current, tried);
    if (!next) {
      const blocked = isBlockedLadder(steps);
      hookLog(
        HOOK_FILE, ctx.hookSessionId, 'warn',
        `${ctx.label}: refused in every encoding (${[...tried].map(encodingName).join(', ')})${blocked ? ' — blocked by an intermediary' : ''}`,
        ctx.cwd,
      );
      return { result, encoding: current, requests, wireBytes, steps: steps.length, blockedByIntermediary: blocked };
    }
    hookLog(
      HOOK_FILE, ctx.hookSessionId, 'warn',
      `${ctx.label}: HTTP ${result.statusCode} to a ${encodingName(current)} body from ${cls.intermediary ? 'an intermediary' : 'Log Hub'}`
      + ` — resending ${encodingName(next)}`,
      ctx.cwd,
    );
    current = next;
  }
}

// ---------------------------------------------------------------------------
// Slice planning
// ---------------------------------------------------------------------------

/**
 * Keep a compression ratio inside the range the planner is willing to believe.
 * @param {number} ratio
 * @returns {number}
 */
function clampGzipRatio(ratio) {
  if (!Number.isFinite(ratio)) return GZIP_DEFAULT_RATIO;
  return Math.min(GZIP_RATIO_MAX, Math.max(GZIP_RATIO_MIN, ratio));
}

/**
 * Plan how `body` is cut into chunks for a chunked upload, deciding each slice's on-the-wire
 * encoding as it goes.
 *
 * The whole plan is computed *before* chunk 0 is sent because the server pins `totalChunks` at
 * chunk 0 — a plan discovered incrementally could not name a stable chunk count. Since the
 * compressed size of a slice is only knowable by compressing it, each slice is *predicted* from a
 * ratio (remembered from a previous run, or `GZIP_DEFAULT_RATIO`), compressed, and shrunk by
 * `GZIP_SHRINK_FACTOR` on overshoot; after `GZIP_MAX_RECOMPRESS` shrinks that one slice falls back
 * to an uncompressed slice rather than spending unbounded CPU on an incompressible run of bytes.
 *
 * Only offsets and per-slice encodings are kept — each slice is re-gzipped at send time — so peak
 * memory is one compressed slice, never the whole compressed body.
 *
 * @param {Buffer} body the full uncompressed body.
 * @param {number} startRatio ratio to predict the first slice with; out-of-clamp/non-finite values
 *   fall back to `GZIP_DEFAULT_RATIO`.
 * @param {number} wireBudget max bytes any single request may put on the wire (normally
 *   `CHUNK_SIZE_BYTES`; lowered by the caller after a 413).
 * @param {'gzip'|'zstd'} [encoding] the encoding the plan is made for (default gzip). A zstd slice
 *   whose frame could not declare its size is planned gzip.
 * @returns {{slices: Array<{s: number, e: number, enc: 'gzip'|'zstd'|'identity'}>, ratio: number}} the
 *   plan, plus the last accepted compressed slice's *observed* ratio (clamped) for the caller to
 *   remember. Slices tile `body` exactly: `slices[0].s === 0`, `slices[i].e === slices[i+1].s`,
 *   and the last `e === body.length`.
 */
function planCompressedSlices(body, startRatio, wireBudget, encoding) {
  const planEncoding = encoding === 'zstd' ? 'zstd' : 'gzip';
  const budget = Number.isFinite(wireBudget) && wireBudget >= 1
    ? Math.floor(wireBudget)
    : CHUNK_SIZE_BYTES;
  // The prediction ratio, revised downstream only when a slice comes back far under budget.
  let ratio = Number.isFinite(startRatio) && startRatio >= GZIP_RATIO_MIN && startRatio <= GZIP_RATIO_MAX
    ? startRatio
    : GZIP_DEFAULT_RATIO;
  // The ratio actually observed on the last accepted gzip slice — what gets remembered.
  let observedRatio = null;

  const slices = [];
  const total = body.length;
  let s = 0;

  while (s < total) {
    const remaining = total - s;
    let target = Math.min(
      Math.round(budget * ratio * GZIP_SAFETY_MARGIN),
      GZIP_MAX_SLICE_BYTES,
      remaining,
    );
    if (target < 1) target = 1;

    let placed = false;
    // One initial attempt plus at most GZIP_MAX_RECOMPRESS shrink retries.
    for (let attempt = 0; attempt <= GZIP_MAX_RECOMPRESS; attempt++) {
      const e = alignSliceBoundary(body, s, s + target);
      const encoded = encodeBody(planEncoding, body.subarray(s, e));
      const compressedLength = encoded.body.length;
      if (compressedLength <= budget) {
        slices.push({ s, e, enc: encoded.encoding });
        observedRatio = (e - s) / compressedLength;
        // Far under budget means the ratio was under-predicted: grow the next prediction.
        if (compressedLength < budget * GZIP_REGROW_FRACTION) {
          ratio = clampGzipRatio(observedRatio);
        }
        s = e;
        placed = true;
        break;
      }
      target = Math.max(1, Math.floor(target * GZIP_SHRINK_FACTOR));
    }

    if (!placed) {
      // Terminal fallback for this slice only — the rest of the body keeps trying gzip. Sized
      // against `budget` rather than CHUNK_SIZE_BYTES so a budget lowered after a 413 cannot be
      // breached by the very fallback meant to stay under it.
      const e = alignSliceBoundary(body, s, s + Math.min(CHUNK_SIZE_BYTES, budget));
      slices.push({ s, e, enc: 'identity' });
      s = e;
    }
  }

  return { slices, ratio: clampGzipRatio(observedRatio === null ? ratio : observedRatio) };
}

/**
 * Plan `body` as fixed-size, newline-aligned uncompressed slices.
 *
 * Used when compression is off the table — a loopback destination, or a server that has already
 * rejected a gzipped body — so no prediction or re-compression loop is involved. Alignment still
 * matters: it keeps every chunk independently decodable and never splits a UTF-8 character.
 *
 * @param {Buffer} body
 * @param {number} sliceSize max bytes per slice; non-finite/non-positive values fall back to
 *   `CHUNK_SIZE_BYTES`.
 * @returns {Array<{s: number, e: number, enc: 'identity'}>} slices tiling `body` exactly.
 */
function planIdentitySlices(body, sliceSize) {
  const size = Number.isFinite(sliceSize) && sliceSize >= 1 ? Math.floor(sliceSize) : CHUNK_SIZE_BYTES;
  const slices = [];
  const total = body.length;
  let s = 0;
  while (s < total) {
    const e = alignSliceBoundary(body, s, s + size);
    slices.push({ s, e, enc: 'identity' });
    s = e;
  }
  return slices;
}

// ---------------------------------------------------------------------------
// HTTP upload
// ---------------------------------------------------------------------------

/**
 * Upload a JSONL file (or one chunk of one) to the server.
 * @param {string} serverUrl
 * @param {string} apiKey
 * @param {string} namespace
 * @param {string} sessionId
 * @param {Buffer} body
 * @param {number} timeoutMs
 * @param {string|null} hookSessionId
 * @param {string|null} cwd
 * @param {string|null} [parentSessionId]
 * @param {string|null} [workflowRunId]
 * @param {{uploadId: string, chunkIndex: number, totalChunks: number, totalSize?: number}|null} [chunkMeta] -
 *   when present, the request is a chunked-upload chunk: appends `uploadId`/`chunkIndex`/`totalChunks`
 *   query params (and `totalSize` when present on the meta object — only chunk 0 sets it).
 * @param {'gzip'|'zstd'|null} [bodyEncoding] - when `'gzip'` / `'zstd'`, `body` is *already* a
 *   compressed buffer and the request declares that `Content-Encoding`. This function never compresses anything itself;
 *   `Content-Length` is always `Buffer.byteLength(body)` of the buffer it was handed, so an
 *   already-compressed body is described correctly with no other change.
 * @param {{snapshotId?: string, snapshotFull?: boolean, okfSnapshotId?: string, okfSnapshotFull?: boolean}|null} [snapshotQuery] - DD-7/DD-8 of the
 *   `2026-10-16-sysctx-skill-source` plan: appends `&snapshotId=…`, and `&snapshotFull=1` when
 *   `snapshotFull` is true. Omitted (or `snapshotId` falsy) sends neither param, exactly like an
 *   old hook. OKF (plan `2026-10-27-okf-usage-tab`, DD-20): the optional `okfSnapshotId` /
 *   `okfSnapshotFull` fields append `&okfSnapshotId=…` (+ `&okfSnapshotFull=1`) independently of
 *   the harness pair; an old server ignores both params.
 * @param {{agentDescription?: string|null, workflowPhase?: string|null}|null} [agentMeta] - sub-agent
 *   labels read from the agent's `.meta.json` (plan `2026-10-21-workflow-agent-meta-labels`, DD-5):
 *   appends `&agentDescription=…` / `&workflowPhase=…`, each only when truthy. Omitted sends neither,
 *   exactly like an old hook; an old server ignores both params.
 * @param {string|null} [contentSha256] - DD-24 of plan `2026-11-23-session-logs-streaming`: sha256
 *   hex of the WHOLE uncompressed body (`bodyContentSha256()`), sent as `&contentSha256=…`. Callers
 *   pass it on a single upload and on chunk 0, `null` on later chunks. Left `undefined` on a plain
 *   (not gzipped) single upload, it is computed here from `body`. An old server ignores the param.
 *   Every request also sends `&uploadFeedback=1` (DD-25), which an old server ignores too.
 * @param {number|null} [appendStartLine] - 2026-11-24-traffic-optimization: when a number, the
 *   request goes to `POST /api/v2/logs/append` with `&startLine=<n>` and `body` is the delta of a
 *   `claude` / `claude-subagent` log starting at that 0-based record. Omitted or null: the normal
 *   `/api/v2/logs` route. A pre-append server answers the append route with 404.
 * @returns {Promise<{ success: boolean, reason: string|null, warnings?: string[], complete?: boolean,
 *   unknownSnapshotId?: string, unknownOkfSnapshotId?: string, statusCode?: number|null, snippet?: string,
 *   sentEncoding?: 'gzip'|'zstd'|null, unreachable?: boolean, errorCode?: string,
 *   errorBody?: string, logHubError?: boolean, acceptEncoding?: string|null,
 *   failedUploads?: Array<{sessionId: string, type: string}>, sessionDeleted?: true }>}
 *   `errorBody` is the raw non-2xx body (capped at `RAW_ERROR_BODY_CAP`), `logHubError` is
 *   `isLogHubError()` of it, and `acceptEncoding` the `X-LogHub-Accept-Encoding` header of any
 *   answer (null when absent).
 *   `failedUploads` / `sessionDeleted` (DD-25) come from a 201 body, parsed fail-open.
 *   `unreachable: true` (with `statusCode: null` and the `errorCode`) marks a DD-13 "server cannot
 *   be reached" error — see `isUnreachableError()`; it also covers the `UPLOAD_CONNECT_TIMEOUT_MS`
 *   connect timer (`ECONNTIMEOUT`).
 *   on failure, `statusCode` / `snippet` / `sentEncoding` describe the rejection precisely enough
 *   for `isEncodingRejection()` to classify it; `reason` keeps its historical text verbatim.
 *   `unknownSnapshotId`, when the server's 201 JSON carries one, is DD-8's answer to the
 *   `snapshotQuery` this request sent; `unknownOkfSnapshotId` is the same answer for its OKF id.
 */
function uploadFile(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, chunkMeta, bodyEncoding, snapshotQuery, agentMeta, contentSha256, appendStartLine) {
  const sentEncoding = bodyEncoding === 'gzip' || bodyEncoding === 'zstd' ? bodyEncoding : null;
  const declaredSha256 = contentSha256 === undefined && !chunkMeta && sentEncoding === null
    ? bodyContentSha256(body)
    : contentSha256;
  const isAppend = typeof appendStartLine === 'number';
  return new Promise((resolve) => {
    const routePath = isAppend ? '/api/v2/logs/append' : '/api/v2/logs';
    let urlStr = `${serverUrl}${routePath}?type=${encodeURIComponent(namespace)}&sessionId=${encodeURIComponent(sessionId)}`;
    if (isAppend) {
      urlStr += `&startLine=${encodeURIComponent(appendStartLine)}`;
    }
    if (parentSessionId) {
      urlStr += `&parentSessionId=${encodeURIComponent(parentSessionId)}`;
    }
    if (workflowRunId) {
      urlStr += `&workflowRunId=${encodeURIComponent(workflowRunId)}`;
    }
    if (chunkMeta) {
      if (chunkMeta.uploadId !== undefined && chunkMeta.uploadId !== null) {
        urlStr += `&uploadId=${encodeURIComponent(chunkMeta.uploadId)}`;
      }
      if (chunkMeta.chunkIndex !== undefined && chunkMeta.chunkIndex !== null) {
        urlStr += `&chunkIndex=${encodeURIComponent(chunkMeta.chunkIndex)}`;
      }
      if (chunkMeta.totalChunks !== undefined && chunkMeta.totalChunks !== null) {
        urlStr += `&totalChunks=${encodeURIComponent(chunkMeta.totalChunks)}`;
      }
      if (chunkMeta.totalSize !== undefined && chunkMeta.totalSize !== null) {
        urlStr += `&totalSize=${encodeURIComponent(chunkMeta.totalSize)}`;
      }
    }
    if (snapshotQuery && snapshotQuery.snapshotId) {
      urlStr += `&snapshotId=${encodeURIComponent(snapshotQuery.snapshotId)}`;
      if (snapshotQuery.snapshotFull) {
        urlStr += '&snapshotFull=1';
      }
    }
    if (snapshotQuery && snapshotQuery.okfSnapshotId) {
      urlStr += `&okfSnapshotId=${encodeURIComponent(snapshotQuery.okfSnapshotId)}`;
      if (snapshotQuery.okfSnapshotFull) {
        urlStr += '&okfSnapshotFull=1';
      }
    }
    if (agentMeta && agentMeta.agentDescription) {
      urlStr += `&agentDescription=${encodeURIComponent(agentMeta.agentDescription)}`;
    }
    if (agentMeta && agentMeta.workflowPhase) {
      urlStr += `&workflowPhase=${encodeURIComponent(agentMeta.workflowPhase)}`;
    }
    if (typeof declaredSha256 === 'string' && declaredSha256) {
      urlStr += `&contentSha256=${encodeURIComponent(declaredSha256)}`;
    }
    urlStr += '&uploadFeedback=1';
    let urlObj;
    try {
      urlObj = new URL(urlStr);
    } catch (err) {
      const msg = `invalid SERVER_URL (target=${formatServerOrigin(serverUrl)}): ${err.message}`;
      process.stderr.write(`upload-logs: ${msg}\n`);
      hookLog(HOOK_FILE, hookSessionId, 'error', msg, cwd);
      resolve({ success: false, reason: msg });
      return;
    }

    const bodyBytes = Buffer.byteLength(body);
    const bodyMb = (bodyBytes / 1024 / 1024).toFixed(1);
    // `target` names the destination origin on every failure path below — a wrong or stale
    // `serverUrl` otherwise shows up as a bare ENOTFOUND/HTTP status with no hint of where the
    // upload was actually addressed. Origin only: the path/query carry the sessionId, and the
    // API key travels in a header that is never logged.
    // `via=` names the proxy (host:port only, never its credentials) when HTTP(S)_PROXY applies.
    const viaProxy = proxyLabel(urlObj);
    const reqCtx = `size=${bodyMb}MB timeout=${timeoutMs}ms target=${urlObj.origin}${viaProxy ? ` via=${viaProxy}` : ''}`;

    const transport = urlObj.protocol === 'https:' ? https : http;
    const options = {
      // Without IPv6 brackets: glibc / macOS getaddrinfo reject `[::1]` (hook 5.2.1).
      hostname: requestHostname(urlObj),
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-ndjson',
        'X-API-Key': apiKey,
        'Content-Length': bodyBytes,
      },
      // HTTP(S)_PROXY / NO_PROXY (hook 5.1.0+); undefined = Node's default agent, as before.
      agent: proxyAgentFor(urlObj),
    };
    if (sentEncoding) {
      options.headers['Content-Encoding'] = sentEncoding;
    }

    // DD-13 connect timer: started with the request, cleared once the socket is connected (`connect`
    // for http, `secureConnect` for https), at once for an already-connected (keep-alive) socket,
    // and on any response or error.
    let connectTimer = null;
    const clearConnectTimer = () => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
    };

    const req = transport.request(options, (res) => {
      clearConnectTimer();
      // FR-10: the server's advertised ingest encodings, on every answer (null from an older
      // server or an intermediary that answered itself).
      const acceptHeader = res.headers ? res.headers[ACCEPT_ENCODING_HEADER] : undefined;
      const acceptEncoding = typeof acceptHeader === 'string' ? acceptHeader : null;
      if (res.statusCode === 201) {
        // Buffer the response body (up to UPLOAD_RESPONSE_READ_CAP) so we can pick up any
        // `{ warnings, complete, failedUploads, sessionDeleted, … }` the server returned.
        const okChunks = [];
        let okReceived = 0;
        res.on('data', (chunk) => {
          if (okReceived < UPLOAD_RESPONSE_READ_CAP) {
            okChunks.push(chunk);
            okReceived += chunk.length;
          }
        });
        res.on('end', () => {
          let warnings = [];
          let complete;
          let unknownSnapshotId;
          let unknownOkfSnapshotId;
          let feedback = {};
          try {
            const parsed = JSON.parse(Buffer.concat(okChunks).toString('utf8'));
            feedback = parseUploadFeedback(parsed);
            warnings = parsed && Array.isArray(parsed.warnings) ? parsed.warnings : [];
            if (parsed && typeof parsed.complete === 'boolean') {
              complete = parsed.complete;
            }
            if (parsed && typeof parsed.unknownSnapshotId === 'string') {
              unknownSnapshotId = parsed.unknownSnapshotId;
            }
            if (parsed && typeof parsed.unknownOkfSnapshotId === 'string') {
              unknownOkfSnapshotId = parsed.unknownOkfSnapshotId;
            }
          } catch {
            // fail-open: no/invalid JSON body — treat as no warnings
            warnings = [];
          }
          const result = { success: true, reason: null, warnings, sentEncoding, acceptEncoding };
          if (complete !== undefined) result.complete = complete;
          if (unknownSnapshotId !== undefined) result.unknownSnapshotId = unknownSnapshotId;
          if (unknownOkfSnapshotId !== undefined) result.unknownOkfSnapshotId = unknownOkfSnapshotId;
          if (feedback.failedUploads) result.failedUploads = feedback.failedUploads;
          if (feedback.sessionDeleted) result.sessionDeleted = true;
          resolve(result);
        });
        return;
      }

      // Capture a snippet of the response body so the actual server-side
      // rejection reason (e.g. a body-parser "entity too large" message,
      // or a validation error) shows up in the hook log instead of just a
      // bare status code.
      // The raw body (capped at RAW_ERROR_BODY_CAP) feeds the "who answered" rule; the 500-char
      // whitespace-collapsed snippet is for logging only.
      const chunks = [];
      let received = 0;
      res.on('data', (chunk) => {
        if (received < RAW_ERROR_BODY_CAP) {
          chunks.push(chunk);
          received += chunk.length;
        }
      });
      res.on('end', () => {
        const errorBody = Buffer.concat(chunks).subarray(0, RAW_ERROR_BODY_CAP).toString('utf8');
        const snippet = errorBody.replace(/\s+/g, ' ').trim().slice(0, 500);
        let hint = '';
        if (res.statusCode === 413) {
          hint = ' — payload exceeds the server\'s request body limit; this session file is too large to upload in one request';
        } else if (res.statusCode === 400 && bodyBytes > CHUNK_SIZE_BYTES / 2) {
          // No request this module sends is ever larger than CHUNK_SIZE_BYTES (uploadFileChunked
          // slices before calling uploadFile), so a "large" rejected body here means a proxy in
          // front of the server has an even stricter cap than our own chunk size — not that this
          // one request happens to be unusually big by absolute standards.
          hint = ' — large payload rejected; check server body-size limit and reverse-proxy/client_max_body_size settings';
        }
        const msg = `upload failed for ${namespace}/${sessionId}: HTTP ${res.statusCode} (${reqCtx})${snippet ? ` response=${snippet}` : ''}${hint}`;
        process.stderr.write(`upload-logs: ${msg}\n`);
        hookLog(HOOK_FILE, hookSessionId, 'error', msg, cwd);
        resolve({
          success: false,
          reason: `HTTP ${res.statusCode}${hint}`,
          statusCode: res.statusCode,
          snippet,
          errorBody,
          logHubError: isLogHubError(res.statusCode, errorBody),
          acceptEncoding,
          sentEncoding,
        });
      });
    });

    req.setTimeout(timeoutMs, () => {
      clearConnectTimer();
      const msg = `upload timeout for ${namespace}/${sessionId} (${reqCtx})`
        + ' — the file did not finish uploading before sendLogsTimeoutMs elapsed;'
        + ' for large sessions raise sendLogsTimeoutMs in .artisyn/config/log-hub.local.json';
      process.stderr.write(`upload-logs: ${msg}\n`);
      hookLog(HOOK_FILE, hookSessionId, 'error', msg, cwd);
      req.destroy();
      resolve({
        success: false,
        reason: `timeout after ${timeoutMs}ms (size=${bodyMb}MB)`,
        statusCode: null,
        snippet: '',
        sentEncoding,
      });
    });

    connectTimer = setTimeout(() => {
      connectTimer = null;
      const err = new Error(`connect timeout after ${UPLOAD_CONNECT_TIMEOUT_MS}ms`);
      err.code = 'ECONNTIMEOUT';
      req.destroy(err);
    }, UPLOAD_CONNECT_TIMEOUT_MS);
    req.on('socket', (socket) => {
      // Through a proxy the request gets an already-connected (tunnelled) socket, so the connect
      // timer is cleared here and only the overall request timeout applies.
      if (!socket.connecting) {
        clearConnectTimer();
        return;
      }
      socket.once(urlObj.protocol === 'https:' ? 'secureConnect' : 'connect', clearConnectTimer);
    });

    req.on('error', (err) => {
      clearConnectTimer();
      const unreachable = isUnreachableError(err && err.code);
      const largePayloadHint = !unreachable && bodyBytes > CHUNK_SIZE_BYTES / 2
        ? ' — connection was interrupted mid-upload of a large payload; may indicate a server/proxy body-size or timeout limit'
        : '';
      const msg = `network error for ${namespace}/${sessionId}: ${err.message} (code=${err.code || 'unknown'}, ${reqCtx})${largePayloadHint}`;
      process.stderr.write(`upload-logs: ${msg}\n`);
      hookLog(HOOK_FILE, hookSessionId, 'error', msg, cwd);
      const result = {
        success: false,
        reason: `network error: ${err.message}${largePayloadHint}`,
        statusCode: null,
        snippet: '',
        sentEncoding,
      };
      if (unreachable) {
        result.unreachable = true;
        result.errorCode = err.code;
      }
      resolve(result);
    });

    req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Pending-upload record file (.claude-logs.pending) — chunked-upload resumability
// ---------------------------------------------------------------------------

/** @returns {boolean} true for a non-null, non-array object. */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @returns {boolean} true for a number that is a non-negative integer. */
function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

/**
 * Read `.claude-logs.pending` — a whole-file JSON document, format v2:
 *
 * ```json
 * { "version": 2,
 *   "entries": {
 *     "<manifestKey>": { "uploadId": "…", "totalSize": 6291456, "totalChunks": 7,
 *                        "nextChunkIndex": 3, "sha256": "<hex>",
 *                        "slices": [{ "s": 0, "e": 912345, "enc": "gzip" }] } } }
 * ```
 *
 * The record now carries the whole slice plan, because slice lengths are no longer derivable from
 * an index (they depend on where the newlines fell and on how well each slice compressed), and
 * `nextChunkIndex` is the next chunk **to send** — the pre-v2 positional format stored the last
 * *acked* index instead, so the meaning of the stored number deliberately changed with the format.
 *
 * A pre-v2 positional file fails `JSON.parse` and is ignored outright rather than mis-read: the
 * cost is one restarted upload, against a wrong-offset upload that would corrupt a session's logs.
 * Every entry is validated the same way and dropped individually — a plan whose slices do not tile
 * `[0, totalSize)` exactly cannot be resumed safely.
 *
 * `sha256` (DD-26 of plan `2026-11-23-session-logs-streaming`) is `bodyContentSha256()` of the body
 * the plan was made for; `canResumePending()` resumes only when it matches the current body, so a
 * same-size rewrite never continues an upload with the old bytes. An entry written by an older hook
 * has none and is never resumed (one restarted upload); older hooks ignore the extra field.
 *
 * A slice may be `enc: 'zstd'`. A record with any zstd slice stores its hash as `sha256z` instead
 * of `sha256` (read back into `sha256` here), so an older hook — which knows no zstd and never
 * resumes a record without `sha256` — restarts it instead of resending zstd slices as plain.
 *
 * @param {string} pendingPath
 * @returns {Map<string, {uploadId: string, totalSize: number, totalChunks: number,
 *   nextChunkIndex: number, slices: Array<{s: number, e: number, enc: 'gzip'|'identity'}>}>}
 *   empty when the file is missing, unreadable, not JSON, not v2, or has no valid entry.
 */
function readPendingUploads(pendingPath) {
  const map = new Map();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(pendingPath, 'utf8'));
  } catch {
    // file missing, unreadable, or not JSON (e.g. a pre-v2 positional file) — start fresh
    return map;
  }
  if (!isPlainObject(parsed) || parsed.version !== 2 || !isPlainObject(parsed.entries)) return map;

  for (const [key, entry] of Object.entries(parsed.entries)) {
    if (!key || !isPlainObject(entry)) continue;
    const { uploadId, totalSize, totalChunks, nextChunkIndex, slices, sha256 } = entry;
    if (typeof uploadId !== 'string' || !uploadId) continue;
    if (!isNonNegativeInt(totalSize) || !isNonNegativeInt(totalChunks) || !isNonNegativeInt(nextChunkIndex)) continue;
    if (!Array.isArray(slices) || slices.length === 0 || slices.length !== totalChunks) continue;
    if (!slices.every((sl) => isPlainObject(sl) && isNonNegativeInt(sl.s) && isNonNegativeInt(sl.e))) continue;
    if (slices[0].s !== 0 || slices[slices.length - 1].e !== totalSize) continue;
    let contiguous = true;
    for (let i = 0; i < slices.length - 1; i++) {
      if (slices[i].e !== slices[i + 1].s) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) continue;

    const normalized = slices.map((sl) => ({ s: sl.s, e: sl.e, enc: normalizeSliceEncoding(sl.enc) }));
    // A record with a zstd slice stores its hash as `sha256z`, so an older hook (which knows no
    // zstd and resumes only a record with `sha256`) restarts it instead of resending zstd as plain.
    const hash = normalized.some((sl) => sl.enc === 'zstd') ? entry.sha256z : sha256;
    map.set(key, {
      uploadId,
      totalSize,
      totalChunks,
      nextChunkIndex,
      slices: normalized,
      ...(typeof hash === 'string' && hash ? { sha256: hash } : {}),
    });
  }
  return map;
}

/**
 * @param {unknown} enc
 * @returns {'gzip'|'zstd'|'identity'}
 */
function normalizeSliceEncoding(enc) {
  return enc === 'gzip' || enc === 'zstd' ? enc : 'identity';
}

/**
 * Rewrite `.claude-logs.pending` from the current map, in the v2 JSON shape documented on
 * `readPendingUploads()`.
 * @param {string} telemetryDir
 * @param {string} pendingPath
 * @param {Map<string, {uploadId: string, totalSize: number, totalChunks: number,
 *   nextChunkIndex: number, slices: Array<{s: number, e: number, enc: 'gzip'|'identity'}>}>} map
 * @param {string|null} [sessionId]
 * @param {string|null} [cwd]
 */
function writePendingUploads(telemetryDir, pendingPath, map, sessionId, cwd) {
  try {
    fs.mkdirSync(telemetryDir, { recursive: true });
    const entries = {};
    for (const [key, rec] of map) {
      const slices = (Array.isArray(rec.slices) ? rec.slices : []).map((sl) => ({
        s: sl.s,
        e: sl.e,
        enc: normalizeSliceEncoding(sl.enc),
      }));
      const hashKey = slices.some((sl) => sl.enc === 'zstd') ? 'sha256z' : 'sha256';
      entries[key] = {
        uploadId: rec.uploadId,
        totalSize: rec.totalSize,
        totalChunks: rec.totalChunks,
        nextChunkIndex: rec.nextChunkIndex,
        ...(typeof rec.sha256 === 'string' && rec.sha256 ? { [hashKey]: rec.sha256 } : {}),
        slices,
      };
    }
    fs.writeFileSync(pendingPath, `${JSON.stringify({ version: 2, entries }, null, 2)}\n`, 'utf8');
  } catch (err) {
    const msg = `failed to write pending-uploads file: ${err.message}`;
    process.stderr.write(`upload-logs: ${msg}\n`);
    hookLog(HOOK_FILE, sessionId || null, 'error', msg, cwd || null);
  }
}

// ---------------------------------------------------------------------------
// Chunked upload
// ---------------------------------------------------------------------------

/**
 * Upload a body larger than CHUNK_SIZE_BYTES as a sequence of chunk requests, resumable
 * across process restarts via `.claude-logs.pending`.
 *
 * The body is no longer cut at fixed `CHUNK_SIZE_BYTES` offsets. `CHUNK_SIZE_BYTES` is now the
 * *on-the-wire* budget per request, and the cut points come from a slice plan computed before
 * chunk 0 is sent (`planCompressedSlices()`, or `planIdentitySlices()` when compression is off the
 * table): a compressible slice can therefore carry many times the budget in NDJSON. The plan is
 * fixed up front because the server pins `totalChunks` at chunk 0.
 *
 * `chunkMeta.totalSize` on chunk 0 stays the **uncompressed** total, so the server's reassembly
 * size check and `upload_queue.size_bytes` keep meaning what they always did.
 *
 * Return shape matches the non-chunked `uploadFile()` caller contract: only the final
 * chunk's `warnings` are surfaced, and any chunk failure (other than the three in-call restarts
 * below) marks the whole upload failed. On a failed chunk the branches are tried in this order:
 * (1) the legacy stale-`uploadId` restart, (2) a `413` budget re-plan (halve the wire budget and
 * restart, up to `GZIP_MAX_BUDGET_RETRIES` times), (3) a ladder step after an encoding refusal or
 * an intermediary block (`encodingRetry` → `'next'`): to a less compact encoding the whole file is
 * re-planned for it and restarted under a new uploadId (up to `ENCODING_MAX_RESTARTS` times); a
 * refused plain slice is resent gzipped under the same chunkIndex. When the ladder is exhausted
 * the result carries `blockedByIntermediary` per `isBlockedLadder`.
 *
 * @param {string} serverUrl
 * @param {string} apiKey
 * @param {string} namespace
 * @param {string} sessionId
 * @param {Buffer} body
 * @param {number} timeoutMs
 * @param {string|null} hookSessionId
 * @param {string|null} cwd
 * @param {string|null} parentSessionId
 * @param {string|null} workflowRunId
 * @param {string} telemetryDir
 * @param {string} manifestKey
 * @param {{snapshotId?: string, snapshotFull?: boolean, okfSnapshotId?: string, okfSnapshotFull?: boolean}|null} [snapshotQuery] - DD-7: every chunk of
 *   this upload carries the same query params, forwarded to each `uploadFile()` call below.
 * @param {{agentDescription?: string|null, workflowPhase?: string|null}|null} [agentMeta] - DD-5 of
 *   plan `2026-10-21-workflow-agent-meta-labels`: sub-agent labels, sent on every chunk (like
 *   `workflowRunId`) by forwarding to each `uploadFile()` call below.
 * @returns {Promise<{ success: boolean, reason: string|null, warnings?: string[], wireBytes: number,
 *   plainBytes: number, requests: number, fallback: boolean, unknownSnapshotId?: string,
 *   unknownOkfSnapshotId?: string, failedUploads?: Array<{sessionId: string, type: string}>,
 *   sessionDeleted?: true }>}
 *   `wireBytes` sums every request body actually put on the wire (so a restart's re-sent chunks
 *   are counted, which is the honest transfer cost); `plainBytes` is the file's uncompressed size;
 *   `requests` counts the requests this call made; `fallback` is true when the peer rejected a
 *   gzipped body and the run had to fall back to sending it uncompressed. `unknownSnapshotId`
 *   (DD-8) is set only on a completing result, taken from the final chunk's response.
 *   `failedUploads` (DD-25) collects the entries of every chunk response this call got — the server
 *   flags them delivered as it answers, so none may be dropped — on success and failure alike;
 *   `sessionDeleted` is taken from the completing response (the server answers a deleted session's
 *   chunk 0 with `complete: true`).
 *
 * Chunk 0 carries `contentSha256` of the whole uncompressed body (DD-24); the same hash goes into
 * the pending record, and a stored record is resumed only via `canResumePending()`.
 */
async function uploadFileChunked(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, telemetryDir, manifestKey, snapshotQuery, agentMeta) {
  const totalSize = Buffer.byteLength(body);
  const bodySha256 = bodyContentSha256(body);
  /** DD-25 feedback from every chunk response of this call. */
  const failedUploads = [];
  /** @param {object} out - a result about to be returned; gets the collected feedback */
  const withFeedback = (out) => {
    if (failedUploads.length > 0) out.failedUploads = failedUploads;
    return out;
  };
  const pendingPath = path.join(telemetryDir, '.claude-logs.pending');
  const pending = readPendingUploads(pendingPath);
  const loopback = isLoopbackServerUrl(serverUrl);
  // The body's encoding ladder (rule 13); the plan is made for `planEncoding`, its first entry,
  // and a step to a less compact encoding re-plans for that one.
  const ladder = uploadEncodingLadder(serverUrl, telemetryDir);
  let planEncoding = ladder[0];

  // The per-request on-the-wire budget for this call. Only ever lowered, by a 413.
  let wireBudget = CHUNK_SIZE_BYTES;
  let budgetRetries = 0;
  let encodingRestarts = 0;
  /** Encodings this call restarted away from: a less compact step never goes back to them. */
  const abandoned = new Set();
  /** Every refusal that led to a ladder step, for `isBlockedLadder`. */
  const steps = [];
  /** Encodings an intermediary refused, for `ladderSuccessMemory`. */
  const intermediaryRefused = new Set();
  /** Per slice byte range `s:e`, the encodings already sent for it. */
  const sliceTried = new Map();
  /** A per-slice resend in a more compact encoding: `{index, enc}`, cleared once the slice passes. */
  let sliceOverride = null;

  let wireBytes = 0;
  let requests = 0;
  // True only when a compressed body was rejected (now, or earlier in this process): sending plain
  // to a loopback URL, or an `identity` slice inside an otherwise compressed plan, is a planned
  // outcome rather than a fallback.
  let fallback = gzipUnsupported && !loopback;

  /** @returns {Array<{s: number, e: number, enc: 'gzip'|'zstd'|'identity'}>} a fresh plan at the current budget. */
  const makePlan = () => {
    if (planEncoding === 'identity') return planIdentitySlices(body, wireBudget);
    const { slices: planned, ratio } = planCompressedSlices(body, readGzipRatio(telemetryDir, planEncoding), wireBudget, planEncoding);
    // Only a plan that actually compressed something in its encoding has a ratio worth remembering.
    if (planned.some((sl) => sl.enc === planEncoding)) {
      writeGzipRatio(telemetryDir, ratio, hookSessionId, cwd, planEncoding);
    }
    return planned;
  };

  // A pending record only applies to the same bytes (sha256 and size), only if it still has a
  // chunk left to send (`canResumePending`) and only when every slice encoding is still in this
  // body's ladder (a zstd plan after zstd was refused, say, restarts). A resumed run replays its
  // stored plan verbatim, so it can never announce a different `totalChunks` for an uploadId the
  // server already knows. Anything else restarts from chunk 0 under a new uploadId.
  const existing = pending.get(manifestKey);
  const resumable = canResumePending(existing, totalSize, bodySha256);
  const inLadder = !!existing && slicesFitLadder(existing.slices, ladder);
  const resumed = resumable && inLadder;

  if (resumed) {
    // The stored plan's own encoding, for a later ladder step.
    const compressed = existing.slices.find((sl) => sl.enc !== 'identity');
    planEncoding = compressed ? compressed.enc : 'identity';
  }
  let slices = resumed ? existing.slices : makePlan();
  let totalChunks = resumed ? existing.totalChunks : slices.length;
  let uploadId = resumed ? existing.uploadId : crypto.randomUUID();
  let chunkIndex = resumed ? existing.nextChunkIndex : 0;
  const startChunkIndex = chunkIndex;
  let allowRestart = resumed;

  // Every line names the uploadId, so a row in the admin Upload Queue tab can be matched to this
  // log. A pending record that cannot be resumed leaves its server row `partially_uploaded` until
  // the server's TTL sweep — say so, with why.
  if (existing && !resumed && typeof existing.uploadId === 'string') {
    const why = existing.totalSize !== totalSize
      ? `file changed (${existing.totalSize} → ${totalSize} B)`
      : existing.sha256 !== bodySha256 ? 'file content changed'
        : resumable && !inLadder ? `slice encodings not in the current ladder (${ladder.join(' → ')})`
          : 'pending record not resumable';
    hookLog(
      HOOK_FILE, hookSessionId, 'warn',
      `${manifestKey}: chunked upload ${existing.uploadId} abandoned at chunk ${existing.nextChunkIndex}/${existing.totalChunks}: ${why}`
      + ' — its server row stays partially_uploaded until the TTL sweep',
      cwd,
    );
  }
  hookLog(
    HOOK_FILE, hookSessionId, 'result',
    resumed
      ? `${manifestKey}: chunked upload ${uploadId} resumed at chunk ${chunkIndex}/${totalChunks} (${totalSize} B)`
      : `${manifestKey}: chunked upload ${uploadId} started: ${totalChunks} chunks, ${totalSize} B`,
    cwd,
  );

  /** Drop the pending record and start a fresh upload of the same body from chunk 0. */
  const restartFresh = (why) => {
    hookLog(HOOK_FILE, hookSessionId, 'warn', `${manifestKey}: chunked upload ${uploadId} restarted under a new uploadId: ${why}`, cwd);
    pending.delete(manifestKey);
    writePendingUploads(telemetryDir, pendingPath, pending, hookSessionId, cwd);
    uploadId = crypto.randomUUID();
    chunkIndex = 0;
    allowRestart = false;
    sliceOverride = null;
  };

  while (chunkIndex < totalChunks) {
    const slice = slices[chunkIndex];
    const plainSlice = body.subarray(slice.s, slice.e);
    const wantedEnc = sliceOverride && sliceOverride.index === chunkIndex ? sliceOverride.enc : slice.enc;
    const encoded = encodeBody(wantedEnc, plainSlice);
    const sentEnc = encoded.encoding;
    const chunkBody = encoded.body;
    const rangeKey = `${slice.s}:${slice.e}`;
    if (!sliceTried.has(rangeKey)) sliceTried.set(rangeKey, new Set());
    sliceTried.get(rangeKey).add(sentEnc);
    const chunkMeta = { uploadId, chunkIndex, totalChunks };
    if (chunkIndex === 0) chunkMeta.totalSize = totalSize;

    const result = await uploadFile(
      serverUrl, apiKey, namespace, sessionId, chunkBody, timeoutMs, hookSessionId, cwd,
      parentSessionId, workflowRunId, chunkMeta, sentEnc === 'identity' ? null : sentEnc, snapshotQuery, agentMeta,
      chunkIndex === 0 ? bodySha256 : null,
    );
    requests++;
    wireBytes += chunkBody.length;
    if (Array.isArray(result.failedUploads)) failedUploads.push(...result.failedUploads);
    const answeredAt = Date.now();
    observeUploadAnswer(serverUrl, telemetryDir, result, answeredAt);

    if (!result.success) {
      const cls = classifyEncodingAnswer(sentEnc, result.statusCode, result.errorBody || '', UPLOAD_STATUS_SET);
      applyEncodingRefusal(serverUrl, telemetryDir, sentEnc, cls, answeredAt);

      // (1) A resumed chunk request (reusing a stored uploadId) that comes back with a Log Hub 400
      // that is not an encoding refusal — e.g. `Unknown uploadId`, the server-side row was cleaned
      // up — is treated like a fresh upload attempt: discard the record, mint a new uploadId,
      // restart from chunk 0, once, within this same call. The stored plan stays valid.
      if (allowRestart && chunkIndex === startChunkIndex && result.statusCode === 400 && cls.retry === null) {
        restartFresh(`resumed chunk ${chunkIndex} answered HTTP 400`);
        continue;
      }

      // (2) A 413 says the *budget* is too high, not that gzip is unsupported — compression is
      // what makes a big body fit in the first place. Halve the budget, re-plan the whole file and
      // restart, at most GZIP_MAX_BUDGET_RETRIES times. Never re-sends a larger body than before.
      if (result.statusCode === 413 && budgetRetries < GZIP_MAX_BUDGET_RETRIES && wireBudget > GZIP_MIN_WIRE_BUDGET) {
        budgetRetries++;
        wireBudget = Math.max(GZIP_MIN_WIRE_BUDGET, Math.floor(wireBudget / 2));
        restartFresh(`chunk ${chunkIndex} answered HTTP 413, wire budget halved to ${wireBudget} B`);
        slices = makePlan();
        totalChunks = slices.length;
        continue;
      }

      // (3) An encoding refusal or an intermediary block (rule 12): step down the ladder. To a less
      // compact encoding the whole file restarts, re-planned for it (at most ENCODING_MAX_RESTARTS
      // times); a refused plain slice is resent gzipped under the same chunkIndex (rule 15).
      let exhausted = false;
      if (cls.retry === 'next') {
        steps.push(cls);
        if (cls.intermediary) intermediaryRefused.add(sentEnc);
        const tried = new Set(sliceTried.get(rangeKey));
        if (sentEnc !== 'identity') for (const e of abandoned) tried.add(e);
        const next = nextLadderEncoding(ladder, sentEnc, tried);
        const step = next ? chunkedEncodingStep(sentEnc, next) : null;
        const who = cls.intermediary ? 'an intermediary' : 'Log Hub';
        if (step === 'restart' && encodingRestarts < ENCODING_MAX_RESTARTS) {
          encodingRestarts++;
          fallback = true;
          abandoned.add(sentEnc);
          planEncoding = next;
          restartFresh(`chunk ${chunkIndex}: HTTP ${result.statusCode} to a ${encodingName(sentEnc)} slice from ${who}, re-sending ${encodingName(next)}`);
          slices = makePlan();
          totalChunks = slices.length;
          continue;
        }
        if (step === 'slice') {
          fallback = true;
          hookLog(
            HOOK_FILE, hookSessionId, 'warn',
            `${manifestKey}: chunk ${chunkIndex}/${totalChunks} of ${uploadId}: HTTP ${result.statusCode} to a ${encodingName(sentEnc)} slice from ${who} — resending it ${encodingName(next)}`,
            cwd,
          );
          sliceOverride = { index: chunkIndex, enc: next };
          continue;
        }
        exhausted = true;
      }

      const failed = {
        success: false,
        reason: result.reason,
        wireBytes,
        plainBytes: totalSize,
        requests,
        fallback,
      };
      // FR-3: every step refused by an intermediary or an encoding refusal, at least one by an
      // intermediary (rule 16). Chunk 6 records OTEL chunks with this result as blocked.
      if (exhausted && isBlockedLadder(steps)) failed.blockedByIntermediary = true;
      // The last answer's logging snippet, for the blocked record and the hook.log summary.
      if (typeof result.snippet === 'string' && result.snippet) failed.snippet = result.snippet;
      // DD-12 classifies a failed file by its status code (null = network error / timeout).
      if (result.statusCode !== undefined) failed.statusCode = result.statusCode;
      // DD-13: an unreachable server stops the caller's whole run, not just this file.
      if (result.unreachable === true) {
        failed.unreachable = true;
        failed.errorCode = result.errorCode;
      }
      const status = typeof result.statusCode === 'number' ? `HTTP ${result.statusCode}` : 'no response';
      hookLog(
        HOOK_FILE, hookSessionId, 'fail',
        `${manifestKey}: chunked upload ${uploadId} stopped at chunk ${chunkIndex}/${totalChunks} (${status}): ${result.reason}`
        + (failed.blockedByIntermediary ? ' — blocked by an intermediary in every encoding' : '')
        + (chunkIndex > 0 ? ' — the next run resumes it only if the file is unchanged' : ''),
        cwd,
      );
      return withFeedback(failed);
    }

    // The slice passed: a per-slice resend's encoding becomes the slice's own (the pending record
    // must name what the server holds), and a pass after an intermediary refusal is remembered.
    if (slice.enc !== sentEnc) slices[chunkIndex] = { s: slice.s, e: slice.e, enc: sentEnc };
    sliceOverride = null;
    if (intermediaryRefused.size > 0) {
      const memory = ladderSuccessMemory(intermediaryRefused, sentEnc);
      applyLadderSuccess(serverUrl, telemetryDir, intermediaryRefused, sentEnc, answeredAt);
      // Learned once per call: drop what was just applied.
      if (memory.refuseZstd) intermediaryRefused.delete('zstd');
      if (memory.latchGzip) intermediaryRefused.delete('gzip');
    }

    if (result.complete) {
      pending.delete(manifestKey);
      writePendingUploads(telemetryDir, pendingPath, pending, hookSessionId, cwd);
      hookLog(HOOK_FILE, hookSessionId, 'result', `${manifestKey}: chunked upload ${uploadId} complete at chunk ${chunkIndex + 1}/${totalChunks}`, cwd);
      const final = {
        success: true,
        reason: null,
        warnings: result.warnings || [],
        wireBytes,
        plainBytes: totalSize,
        requests,
        fallback,
      };
      if (result.unknownSnapshotId !== undefined) final.unknownSnapshotId = result.unknownSnapshotId;
      if (result.unknownOkfSnapshotId !== undefined) final.unknownOkfSnapshotId = result.unknownOkfSnapshotId;
      if (result.sessionDeleted === true) final.sessionDeleted = true;
      return withFeedback(final);
    }

    // Record the plan and the next chunk to send, so a later run can resume from here.
    pending.set(manifestKey, {
      uploadId, totalSize, totalChunks, nextChunkIndex: chunkIndex + 1, slices, sha256: bodySha256,
    });
    writePendingUploads(telemetryDir, pendingPath, pending, hookSessionId, cwd);

    chunkIndex++;
  }

  // Defensive fallback: the loop only exits normally via the `complete: true` branch
  // above. Reaching here means the server never reported completion on the final
  // chunk — treat it as a failure rather than silently reporting success.
  return withFeedback({
    success: false,
    reason: 'chunked upload did not receive a final completion response',
    wireBytes,
    plainBytes: totalSize,
    requests,
    fallback,
  });
}

/**
 * Single-request upload down the body's encoding ladder (plan 2026-12-10-otel-loss-waf-heal,
 * "Upload paths"): the first encoding of the ladder regardless of size (zstd when the server
 * advertised it, else gzip; plain for a loopback server or while gzip is latched off), then the
 * same body once in each next untried encoding after an encoding refusal or an intermediary block
 * (`encodingRetry`), so at most two resends.
 *
 * It decides the encoding itself, so callers never mention one. The chunked/non-chunked routing
 * decision upstream stays the *uncompressed* `bodyBytes > CHUNK_SIZE_BYTES` test, so this
 * function's body is always small enough to send in one request either way.
 *
 * @param {string} serverUrl
 * @param {string} apiKey
 * @param {string} namespace
 * @param {string} sessionId
 * @param {Buffer|string} body
 * @param {number} timeoutMs
 * @param {string|null} hookSessionId
 * @param {string|null} cwd
 * @param {string|null} [parentSessionId]
 * @param {string|null} [workflowRunId]
 * @param {{snapshotId?: string, snapshotFull?: boolean, okfSnapshotId?: string, okfSnapshotFull?: boolean}|null} [snapshotQuery] - DD-7: forwarded to
 *   every `uploadFile()` call this function makes — the one attempt, or the plain retry.
 * @param {{agentDescription?: string|null, workflowPhase?: string|null}|null} [agentMeta] - DD-5 of
 *   plan `2026-10-21-workflow-agent-meta-labels`: sub-agent labels, forwarded to every
 *   `uploadFile()` call this function makes.
 * @param {string|null} [telemetryDir] - where `server-encodings.json` lives; without it the
 *   advertisement is remembered for this process only.
 * @returns {Promise<{ success: boolean, reason: string|null, warnings?: string[], wireBytes: number,
 *   plainBytes: number, requests: number, fallback: boolean, unknownSnapshotId?: string,
 *   unknownOkfSnapshotId?: string, wireEncoding: 'zstd'|'gzip'|'identity',
 *   blockedByIntermediary?: true }>} the last `uploadFile()` result plus the same reporting fields
 *   as `uploadFileChunked()`; `requests` counts every encoding sent; `blockedByIntermediary` when
 *   every step was refused by an intermediary or an encoding refusal, at least one by an
 *   intermediary.
 */
async function uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId, workflowRunId, snapshotQuery, agentMeta, telemetryDir) {
  const plain = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  const plainBytes = plain.length;
  const loopback = isLoopbackServerUrl(serverUrl);
  // DD-24: the hash of the uncompressed body, the same on every encoding of the ladder.
  const contentSha256 = bodyContentSha256(plain);

  const sent = await sendOnLadder({
    serverUrl,
    telemetryDir,
    body: plain,
    label: `${namespace}/${sessionId}`,
    hookSessionId,
    cwd,
    // Same body, same URL, same query params — only the encoding changes between steps.
    send: (wire, enc) => uploadFile(
      serverUrl, apiKey, namespace, sessionId, wire, timeoutMs, hookSessionId, cwd,
      parentSessionId, workflowRunId, null, enc === 'identity' ? null : enc, snapshotQuery, agentMeta, contentSha256,
    ),
  });
  const fallback = sent.steps > 0 || (gzipUnsupported && !loopback);
  const out = {
    ...sent.result, wireBytes: sent.wireBytes, plainBytes, requests: sent.requests, fallback, wireEncoding: sent.encoding,
  };
  if (sent.blockedByIntermediary) out.blockedByIntermediary = true;
  return out;
}

// ---------------------------------------------------------------------------
// Upload lock (mutual exclusion between Stop-triggered and prompt-triggered uploads)
// ---------------------------------------------------------------------------

const LOCK_FILE_NAME = '.upload.lock';

// A lock file whose `{startedAt}` record cannot be read is normally a leftover (treated as stale),
// but it is also what a racing acquirer sees in the instant between the holder's exclusive create
// and its write of the record. Within this grace, measured from the file's mtime, it counts as held.
const UPLOAD_LOCK_UNREADABLE_GRACE_MS = 2000;

/**
 * Whether process `pid` is still alive on this machine. `process.kill(pid, 0)` sends no signal; it
 * throws ESRCH for a dead pid and EPERM for a live process we may not signal.
 * @param {number} pid
 * @returns {boolean}
 */
function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !(err && err.code === 'ESRCH');
  }
}

/**
 * Read the lock file's record. Hooks before 2.32.3 write only `{startedAt}`; `pid` and `host` are
 * null for them.
 * @param {string} lockPath
 * @returns {{startedAt: string|null, pid: number|null, host: string|null}|null} null when unreadable
 */
function readUploadLockRecord(lockPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
      pid: Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null,
      host: typeof parsed.host === 'string' ? parsed.host : null,
    };
  } catch {
    return null;
  }
}

/**
 * Exclusive-create the lock file and write a fresh `{startedAt, pid, host}` record into it.
 * @param {string} lockPath
 * @returns {'acquired'|'exists'|'error'} `exists` when another process holds the file (EEXIST,
 *   or EPERM/EBUSY, which Windows reports while a previous holder's unlink is still pending)
 */
function tryCreateUploadLock(lockPath) {
  let fd;
  try {
    fd = fs.openSync(lockPath, 'wx');
  } catch (err) {
    const code = err && err.code;
    return code === 'EEXIST' || code === 'EPERM' || code === 'EBUSY' ? 'exists' : 'error';
  }
  try {
    fs.writeSync(fd, JSON.stringify({ startedAt: new Date().toISOString(), pid: process.pid, host: os.hostname() }));
  } catch {
    // the file itself is the lock; an unwritten record only makes it look unreadable for a moment
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
  return 'acquired';
}

/**
 * Whether an existing lock file is abandoned: its holder (`pid` on this `host`) is no longer
 * running, its `startedAt` is at least `staleWindowMs` old, or the record is unreadable and the
 * file is older than `UPLOAD_LOCK_UNREADABLE_GRACE_MS`.
 *
 * The dead-holder check matters because Claude Code kills a `SessionEnd` hook when the session
 * exits (always so for short `claude -p` runs such as the post-turn-analysis calls): its `finally`
 * never releases the lock, and without this check every upload of the project was skipped for the
 * whole `staleWindowMs`. A holder on another host (a container sharing the folder) has its own
 * pid namespace, so only the time window applies to it.
 * @param {string} lockPath
 * @param {number} staleWindowMs
 * @returns {boolean}
 */
function isUploadLockStale(lockPath, staleWindowMs) {
  const record = readUploadLockRecord(lockPath);
  if (record) {
    if (record.pid && record.host === os.hostname() && !isPidAlive(record.pid)) return true;
    const age = record.startedAt ? Date.now() - Date.parse(record.startedAt) : NaN;
    if (!isNaN(age)) return age >= staleWindowMs;
  }
  try {
    return Date.now() - fs.statSync(lockPath).mtimeMs >= UPLOAD_LOCK_UNREADABLE_GRACE_MS;
  } catch {
    return true; // gone in the meantime — free
  }
}

/**
 * Acquire `<telemetryDir>/.upload.lock` with an exclusive create (`'wx'`), so two processes can
 * never both see the lock as free and both take it. Fails (returns `{acquired: false}`) only when
 * a non-stale lock already exists; a stale or corrupt lock is removed and the create retried once.
 * When the lock cannot be created at all (e.g. an unwritable directory) it fails open and proceeds.
 * @param {string} telemetryDir
 * @param {number} staleWindowMs
 * @returns {{acquired: boolean}}
 */
function acquireUploadLock(telemetryDir, staleWindowMs) {
  const lockPath = path.join(telemetryDir, LOCK_FILE_NAME);
  try {
    fs.mkdirSync(telemetryDir, { recursive: true });
  } catch {
    // reported by the create below
  }

  let outcome = tryCreateUploadLock(lockPath);
  if (outcome === 'exists' && isUploadLockStale(lockPath, staleWindowMs)) {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // already removed by another process breaking the same stale lock
    }
    outcome = tryCreateUploadLock(lockPath);
  }

  if (outcome === 'exists') return { acquired: false };
  // 'error': best-effort, as before — if the lock cannot be persisted, fail open and proceed.
  return { acquired: true };
}

/**
 * `acquireUploadLock` with a bounded wait: retry every `pollIntervalMs` until the lock is free
 * or `maxWaitMs` has elapsed. Always attempts at least once, so `maxWaitMs <= 0` behaves exactly
 * like the plain `acquireUploadLock`.
 *
 * Why this exists: the lock is held for the whole of a `Stop` run, which on a catch-up run can be
 * tens of seconds. With a plain try-once acquire, a *second* session whose own upload lands in
 * that window silently gave up (`process.exit(0)`) and — because `Stop` is the only trigger that
 * ships a session's own artisyn/claude files — its final delta was stranded on disk until some
 * unrelated session happened to run a full scan later. A session whose artisyn log never gains a
 * `prompt_start` event has a NULL `first_prompt` server-side and is filtered out of the repository
 * session list entirely, so the session simply does not appear in the UI.
 *
 * Callers choose the budget by how much a wait costs them: a `Stop` run blocks the interactive
 * turn and so waits briefly, while the `SessionEnd` flush blocks nothing and waits long enough to
 * outlast a typical contending run.
 *
 * @param {string} telemetryDir
 * @param {number} staleWindowMs
 * @param {number} maxWaitMs
 * @param {number} pollIntervalMs
 * @returns {Promise<{acquired: boolean, waitedMs: number}>}
 */
async function acquireUploadLockWithWait(telemetryDir, staleWindowMs, maxWaitMs, pollIntervalMs) {
  const startedAt = Date.now();
  const poll = pollIntervalMs > 0 ? pollIntervalMs : 250;

  for (;;) {
    if (acquireUploadLock(telemetryDir, staleWindowMs).acquired) {
      return { acquired: true, waitedMs: Date.now() - startedAt };
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed + poll > maxWaitMs) {
      return { acquired: false, waitedMs: elapsed };
    }
    await new Promise((resolve) => setTimeout(resolve, poll));
  }
}

/**
 * Who holds `<telemetryDir>/.upload.lock`, for the `skipped: upload lock held` log line — so a
 * blocked upload names its blocker instead of leaving it to be guessed from timestamps.
 * @param {string} telemetryDir
 * @returns {string} e.g. `holder pid=1234 age=37s`, `holder unknown (record unreadable)`,
 *   or '' when the lock is already gone
 */
function describeUploadLockHolder(telemetryDir) {
  const lockPath = path.join(telemetryDir, LOCK_FILE_NAME);
  if (!fs.existsSync(lockPath)) return '';
  const record = readUploadLockRecord(lockPath);
  if (!record) return 'holder unknown (record unreadable)';
  const parts = [`pid=${record.pid || '?'}`];
  if (record.host && record.host !== os.hostname()) parts.push(`host=${record.host}`);
  const age = record.startedAt ? Date.now() - Date.parse(record.startedAt) : NaN;
  parts.push(isNaN(age) ? 'age=?' : `age=${Math.round(age / 1000)}s`);
  return `holder ${parts.join(' ')}`;
}

/**
 * Best-effort release of `<telemetryDir>/.upload.lock`.
 * @param {string} telemetryDir
 */
function releaseUploadLock(telemetryDir) {
  try {
    fs.unlinkSync(path.join(telemetryDir, LOCK_FILE_NAME));
  } catch {
    // best-effort — nothing to do if it's already gone or unremovable
  }
}

module.exports = {
  CHUNK_SIZE_BYTES,
  UPLOAD_RESPONSE_READ_CAP,
  bodyContentSha256,
  parseUploadFeedback,
  GZIP_DEFAULT_RATIO,
  GZIP_SAFETY_MARGIN,
  GZIP_SHRINK_FACTOR,
  GZIP_MAX_RECOMPRESS,
  GZIP_MAX_SLICE_BYTES,
  GZIP_REGROW_FRACTION,
  GZIP_RATIO_MIN,
  GZIP_RATIO_MAX,
  GZIP_STAT_FILE,
  GZIP_MIN_WIRE_BUDGET,
  GZIP_MAX_BUDGET_RETRIES,
  UPLOAD_CONNECT_TIMEOUT_MS,
  UNREACHABLE_ERROR_CODES,
  isUnreachableError,
  formatServerOrigin,
  isLoopbackServerUrl,
  alignSliceBoundary,
  readGzipRatio,
  writeGzipRatio,
  isGzipUnsupported,
  resetGzipSupport,
  V2_VALIDATION_MESSAGES,
  RAW_ERROR_BODY_CAP,
  UPLOAD_STATUS_SET,
  ENCODING_MAX_RESTARTS,
  SERVER_ENCODINGS_FILE,
  SERVER_ENCODINGS_TTL_MS,
  ZSTD_REFUSE_MS,
  isLogHubError,
  classifyEncodingAnswer,
  encodingRetry,
  encodingLadder,
  nextLadderEncoding,
  chunkedEncodingStep,
  isBlockedLadder,
  ladderSuccessMemory,
  parseAcceptEncodingHeader,
  nextServerEncodingsEntry,
  withZstdRefused,
  serverEncodingsView,
  hasZstdFrameContentSize,
  zstdCompressWithSize,
  isZstdAvailable,
  encodeBody,
  serverStateKey,
  readJsonStateFile,
  writeJsonStateFileAtomic,
  loadServerEncodings,
  observeUploadAnswer,
  uploadEncodingLadder,
  applyEncodingRefusal,
  refusalEffects,
  slicesFitLadder,
  sendOnLadder,
  planCompressedSlices,
  planIdentitySlices,
  uploadFile,
  uploadFileMaybeCompressed,
  uploadFileChunked,
  readPendingUploads,
  writePendingUploads,
  acquireUploadLock,
  acquireUploadLockWithWait,
  describeUploadLockHolder,
  releaseUploadLock,
};
