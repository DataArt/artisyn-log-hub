'use strict';

/**
 * Blocked OTEL chunks (plan 2026-12-10-otel-loss-waf-heal, FR-3; algorithm doc
 * `docs/knowledgebase/algorithms/hook-otel-blocked-chunks.md`).
 *
 * An OTEL chunk whose upload was refused in every encoding of its ladder by an intermediary (a WAF
 * or proxy page, never Log Hub itself — the upload result's `blockedByIntermediary`) is recorded in
 * `<otelDir>/otel-blocked.json` instead of being retried on every run:
 *
 *   { v: 1, hookVersion, serverUrl, records: { [path]: { path, reason, status, snippet, attempts,
 *     firstBlockedAt, nextAttemptAt, sizeBytes } } }
 *
 * `path` is the chunk path relative to `otelDir` with `/` (`<sessionId>/<epochMs>-<seq>.jsonl`).
 * Records never go into `.claude-logs.sent` / `.sent.v2`: a size entry there means "uploaded" and
 * the chunk would be deleted. The file sits in the otel dir root, so neither the chunk listing nor
 * `pruneOtelDir` (both walk only the session sub-directories) ever treats it as a chunk.
 *
 * The receiver's `hasPendingChunks` reads the same file through its own built-ins-only twin
 * `dueBlockedPaths` (otel-receiver.js); both copies run the same rows.
 *
 * Pure functions first (the algorithm under test), then the file read/write and `openBlockedRun`,
 * the per-run state the upload paths of send-logs-hook.js use. Nothing here throws.
 */

const fs = require('fs');
const path = require('path');

const OTEL_BLOCKED_FILE = 'otel-blocked.json';
const OTEL_BLOCKED_SCHEMA = 1;
/** First backoff after a blocked attempt; doubles per attempt. */
const BLOCKED_BACKOFF_START_MS = 60 * 60 * 1000;
/** Backoff cap: a blocked chunk is tried at most once a day. */
const BLOCKED_BACKOFF_CAP_MS = 24 * 60 * 60 * 1000;
/** At most this many due blocked chunks are attempted per run. */
const BLOCKED_PER_RUN = 20;
/** Re-spread window after a hook version or server URL change: `now + [min, max)`, never "now". */
const BLOCKED_RESPREAD_MIN_MS = 60 * 1000;
const BLOCKED_RESPREAD_MAX_MS = 24 * 60 * 60 * 1000;
/** Disk guard (a breakage guard, far above honest use): per repo total size and age. */
const BLOCKED_GUARD_MAX_BYTES = 1024 * 1024 * 1024;
const BLOCKED_GUARD_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
/** Snippet and reason caps of a record. */
const BLOCKED_SNIPPET_MAX = 200;
const BLOCKED_REASON_MAX = 300;
/** Recommendation id (`hook-recommendations.json`). */
const BLOCKED_RECOMMENDATION = 'otel-chunks-blocked';

// ── pure ─────────────────────────────────────────────────────────────────────

/**
 * Delay before the next attempt after the `attempts`-th blocked attempt:
 * `min(BLOCKED_BACKOFF_START_MS · 2^(k−1), BLOCKED_BACKOFF_CAP_MS)`, `k = max(1, floor(attempts))`.
 * @param {number} attempts
 * @returns {number}
 */
function blockedBackoffMs(attempts) {
  const k = Number.isFinite(attempts) && attempts >= 1 ? Math.floor(attempts) : 1;
  // 2^25 h is far past the cap; clamping the exponent keeps the number finite.
  return Math.min(BLOCKED_BACKOFF_START_MS * 2 ** Math.min(k - 1, 30), BLOCKED_BACKOFF_CAP_MS);
}

/** @param {unknown} v @returns {number|null} */
function finiteOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * One record, cleaned: a non-object gives null; numeric fields that are not finite numbers become
 * null (`nextAttemptAt` null = due now), strings are kept only when they are strings.
 * @param {string} key
 * @param {unknown} r
 */
function normalizeRecord(key, r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  return {
    path: key,
    reason: typeof r.reason === 'string' ? r.reason : '',
    status: finiteOrNull(r.status),
    snippet: typeof r.snippet === 'string' ? r.snippet : '',
    attempts: finiteOrNull(r.attempts) !== null && r.attempts >= 0 ? Math.floor(r.attempts) : 0,
    firstBlockedAt: finiteOrNull(r.firstBlockedAt),
    nextAttemptAt: finiteOrNull(r.nextAttemptAt),
    sizeBytes: finiteOrNull(r.sizeBytes) !== null && r.sizeBytes >= 0 ? r.sizeBytes : 0,
  };
}

/**
 * The parsed file, cleaned. Anything that is not `{ v: 1, records: {…} }` reads as no records
 * (a corrupt file means "no records"); stamps that are not strings become null.
 * @param {unknown} raw
 * @returns {{ v: 1, hookVersion: string|null, serverUrl: string|null, records: Record<string, object> }}
 */
function normalizeBlockedFile(raw) {
  const out = { v: OTEL_BLOCKED_SCHEMA, hookVersion: null, serverUrl: null, records: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== OTEL_BLOCKED_SCHEMA) return out;
  if (typeof raw.hookVersion === 'string') out.hookVersion = raw.hookVersion;
  if (typeof raw.serverUrl === 'string') out.serverUrl = raw.serverUrl;
  const records = raw.records;
  if (!records || typeof records !== 'object' || Array.isArray(records)) return out;
  for (const [key, r] of Object.entries(records)) {
    const rec = normalizeRecord(key, r);
    if (rec) out.records[key] = rec;
  }
  return out;
}

/**
 * Paths of the due records, earliest due first (ties by path), at most `limit`. A record is due when
 * its `nextAttemptAt` is not a finite number (counts as 0) or is `≤ now`. A malformed file gives [].
 * Twin: `dueBlockedPaths` in otel-receiver.js.
 * @param {unknown} file - the parsed `otel-blocked.json`
 * @param {number} now
 * @param {number} [limit]
 * @returns {string[]}
 */
function dueBlockedPaths(file, now, limit = BLOCKED_PER_RUN) {
  if (!file || typeof file !== 'object' || file.v !== OTEL_BLOCKED_SCHEMA) return [];
  const records = file.records;
  if (!records || typeof records !== 'object' || Array.isArray(records)) return [];
  const due = [];
  for (const [key, r] of Object.entries(records)) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const at = typeof r.nextAttemptAt === 'number' && Number.isFinite(r.nextAttemptAt) ? r.nextAttemptAt : 0;
    if (at <= now) due.push({ key, at });
  }
  due.sort((a, b) => (a.at - b.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return due.slice(0, Math.max(0, limit)).map((d) => d.key);
}

/**
 * Re-spread on a backoff reset: when the file's `hookVersion` or `serverUrl` differs from the
 * current ones, every record gets `attempts` 0 and
 * `nextAttemptAt = now + BLOCKED_RESPREAD_MIN_MS + floor(r · (BLOCKED_RESPREAD_MAX_MS − BLOCKED_RESPREAD_MIN_MS))`
 * with `r` from `random()` in [0, 1) — never "now", always within the next 24 h. The returned file
 * carries the current stamps either way. Pure apart from `random`.
 * @param {ReturnType<typeof normalizeBlockedFile>} file
 * @param {{ hookVersion: string|null, serverUrl: string, now: number, random?: () => number }} ctx
 * @returns {{ file: ReturnType<typeof normalizeBlockedFile>, respread: boolean }}
 */
function respreadBlocked(file, ctx) {
  const random = typeof ctx.random === 'function' ? ctx.random : Math.random;
  const changed = file.hookVersion !== (ctx.hookVersion || null) || file.serverUrl !== ctx.serverUrl;
  const out = { v: OTEL_BLOCKED_SCHEMA, hookVersion: ctx.hookVersion || null, serverUrl: ctx.serverUrl, records: {} };
  const keys = Object.keys(file.records).sort();
  for (const key of keys) {
    const rec = { ...file.records[key] };
    if (changed) {
      let r = Number(random());
      if (!Number.isFinite(r) || r < 0) r = 0;
      if (r >= 1) r = 0.999999;
      rec.attempts = 0;
      rec.nextAttemptAt = ctx.now + BLOCKED_RESPREAD_MIN_MS
        + Math.floor(r * (BLOCKED_RESPREAD_MAX_MS - BLOCKED_RESPREAD_MIN_MS));
    }
    out.records[key] = rec;
  }
  return { file: out, respread: changed && keys.length > 0 };
}

/**
 * The record after one more blocked attempt: `attempts + 1`, `firstBlockedAt` kept (or `now` for a
 * new record), `nextAttemptAt = now + blockedBackoffMs(attempts + 1)`, the latest status, reason,
 * snippet (one line, ≤ 200 chars) and size.
 * @param {object|null|undefined} prev
 * @param {{ path: string, reason?: string|null, status?: number|null, snippet?: string|null,
 *   sizeBytes?: number, now: number }} attempt
 */
function recordBlockedAttempt(prev, attempt) {
  const attempts = (prev && Number.isFinite(prev.attempts) && prev.attempts >= 0 ? Math.floor(prev.attempts) : 0) + 1;
  const firstBlockedAt = prev && Number.isFinite(prev.firstBlockedAt) ? prev.firstBlockedAt : attempt.now;
  return {
    path: attempt.path,
    reason: String(attempt.reason || '').slice(0, BLOCKED_REASON_MAX),
    status: typeof attempt.status === 'number' && Number.isFinite(attempt.status) ? attempt.status : null,
    snippet: oneLineSnippet(attempt.snippet),
    attempts,
    firstBlockedAt,
    nextAttemptAt: attempt.now + blockedBackoffMs(attempts),
    sizeBytes: typeof attempt.sizeBytes === 'number' && attempt.sizeBytes >= 0 ? attempt.sizeBytes : 0,
  };
}

/** @param {unknown} s @returns {string} one line, control characters escaped, ≤ 200 chars */
function oneLineSnippet(s) {
  if (typeof s !== 'string' || !s) return '';
  // eslint-disable-next-line no-control-regex
  const escaped = s.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return escaped.trim().slice(0, BLOCKED_SNIPPET_MAX);
}

/**
 * Keys of the records whose chunk is still on disk (`existing`); the rest are dropped.
 * @param {Record<string, object>} records
 * @param {Set<string>|string[]} existing
 * @returns {{ kept: string[], dropped: string[] }}
 */
function splitMissing(records, existing) {
  const set = existing instanceof Set ? existing : new Set(existing);
  const kept = [];
  const dropped = [];
  for (const key of Object.keys(records).sort()) (set.has(key) ? kept : dropped).push(key);
  return { kept, dropped };
}

/**
 * Disk-guard victims, oldest first: every record whose `now − firstBlockedAt` exceeds
 * `BLOCKED_GUARD_MAX_AGE_MS`, then — oldest `firstBlockedAt` first (ties by path; a missing
 * `firstBlockedAt` counts as `now`) — further records while the remaining total `sizeBytes`
 * exceeds `BLOCKED_GUARD_MAX_BYTES`.
 * @param {Record<string, { firstBlockedAt: number|null, sizeBytes: number }>} records
 * @param {number} now
 * @returns {string[]}
 */
function diskGuardVictims(records, now) {
  const list = Object.entries(records).map(([key, r]) => ({
    key,
    at: r && Number.isFinite(r.firstBlockedAt) ? r.firstBlockedAt : now,
    size: r && Number.isFinite(r.sizeBytes) && r.sizeBytes > 0 ? r.sizeBytes : 0,
  }));
  list.sort((a, b) => (a.at - b.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const victims = [];
  let total = list.reduce((s, x) => s + x.size, 0);
  for (const x of list) {
    const tooOld = now - x.at > BLOCKED_GUARD_MAX_AGE_MS;
    if (!tooOld && total <= BLOCKED_GUARD_MAX_BYTES) break;
    victims.push(x.key);
    total -= x.size;
  }
  return victims;
}

/** @param {number} bytes @returns {string} megabytes with one decimal */
function formatMb(bytes) {
  return (bytes / 1024 / 1024).toFixed(1);
}

/**
 * The `hook.log` summary line of a run: `blocked: n chunks, x MB, k attempted` plus the guard
 * deletions and one snippet when there are any.
 * @param {{ count: number, bytes: number, attempted: number, deleted: number, deletedBytes: number,
 *   snippet: string }} s
 * @returns {string}
 */
function formatBlockedSummary(s) {
  let line = `blocked: ${s.count} chunks, ${formatMb(s.bytes)} MB, ${s.attempted} attempted`;
  if (s.deleted > 0) line += `, ${s.deleted} deleted (${formatMb(s.deletedBytes)} MB) — limit reached`;
  if (s.snippet) line += ` — last answer: ${s.snippet}`;
  return line;
}

/**
 * The `otel-chunks-blocked` recommendation text, or null when there is nothing to report (count 0
 * and no deletions) and the recommendation must be removed.
 * @param {{ count: number, bytes: number, deleted: number, deletedBytes: number, target?: string }} s
 * @returns {string|null}
 */
function blockedRecommendationText(s) {
  if (s.count <= 0 && s.deleted <= 0) return null;
  const parts = [];
  if (s.count > 0) {
    parts.push(`${s.count} OTEL telemetry chunk${s.count === 1 ? '' : 's'} (${formatMb(s.bytes)} MB) `
      + `${s.count === 1 ? 'is' : 'are'} blocked by a proxy or WAF between this machine and Log Hub`
      + `${s.target ? ` (${s.target})` : ''}; they are retried with a backoff of up to once a day. `
      + 'Ask your network admin to allow Log Hub uploads, see hook.log for the answer that blocked them');
  }
  if (s.deleted > 0) {
    parts.push(`${s.deleted} blocked chunk${s.deleted === 1 ? '' : 's'} (${formatMb(s.deletedBytes)} MB) deleted — limit reached `
      + '(1 GB / 90 days of blocked chunks per repository)');
  }
  return parts.join('; ');
}

// ── file ─────────────────────────────────────────────────────────────────────

/**
 * Read `<otelDir>/otel-blocked.json`; missing or corrupt reads as no records.
 * @param {string} otelDir
 */
function readOtelBlocked(otelDir) {
  try {
    return normalizeBlockedFile(JSON.parse(fs.readFileSync(path.join(otelDir, OTEL_BLOCKED_FILE), 'utf8')));
  } catch {
    return normalizeBlockedFile(null);
  }
}

/**
 * Write the file atomically (temp file + rename in the otel dir root). Never throws.
 * @param {string} otelDir
 * @param {object} file
 * @returns {boolean}
 */
function writeOtelBlocked(otelDir, file) {
  const target = path.join(otelDir, OTEL_BLOCKED_FILE);
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(file), 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* never existed */ }
    return false;
  }
}

/** Chunk key of an absolute chunk path under `otelDir` (`<sessionId>/<name>`). */
function chunkKey(sessionId, name) {
  return `${sessionId}/${name}`;
}

/**
 * Open one upload run's view of the blocked records:
 * - reads the file, re-spreads it on a hook version / server URL change, drops records whose chunk
 *   is no longer listed (`chunkKeys`), and picks the ≤ 20 due ones;
 * - `skip(key)` — a recorded chunk that is not among this run's due ones is not attempted;
 * - `onResult(key, result, sizeBytes)` — a `blockedByIntermediary` result records/updates the chunk
 *   (returns true: count it in the `blocked` bucket); a success removes its record; any other
 *   failure leaves the record as it is (today's retryable / permanent path applies);
 * - `finish(log)` — the disk guard (deletes the victims' chunk files, logs each deletion), one
 *   atomic write when anything changed, and the run summary.
 *
 * @param {{ otelDir: string, hookVersion: string|null, serverUrl: string,
 *   chunks: { sessionId: string, name: string, filePath: string }[], now?: number,
 *   random?: () => number }} opts
 */
function openBlockedRun(opts) {
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const existedOnDisk = fs.existsSync(path.join(opts.otelDir, OTEL_BLOCKED_FILE));
  const loaded = readOtelBlocked(opts.otelDir);
  const fileByKey = new Map(opts.chunks.map((c) => [chunkKey(c.sessionId, c.name), c.filePath]));
  // Records of vanished chunks go first, so a re-spread only ever names chunks still on disk.
  const { dropped } = splitMissing(loaded.records, new Set(fileByKey.keys()));
  for (const key of dropped) delete loaded.records[key];
  const { file, respread } = respreadBlocked(loaded, {
    hookVersion: opts.hookVersion, serverUrl: opts.serverUrl, now, random: opts.random,
  });
  const due = new Set(dueBlockedPaths(file, now, BLOCKED_PER_RUN));
  let dirty = respread || dropped.length > 0
    || loaded.hookVersion !== file.hookVersion || loaded.serverUrl !== file.serverUrl;
  let attempted = 0;
  let snippet = '';

  return {
    respread,
    droppedMissing: dropped.length,
    /** @param {string} key */
    isRecorded: (key) => Object.prototype.hasOwnProperty.call(file.records, key),
    /** @param {string} key @returns {boolean} true when the chunk must not be attempted this run */
    skip: (key) => Object.prototype.hasOwnProperty.call(file.records, key) && !due.has(key),
    /**
     * @param {string} key
     * @param {{ success: boolean, blockedByIntermediary?: boolean, reason?: string|null,
     *   statusCode?: number|null, snippet?: string }} result
     * @param {number} sizeBytes
     * @returns {boolean} true when the chunk counts in the run's `blocked` bucket
     */
    onResult(key, result, sizeBytes) {
      const had = Object.prototype.hasOwnProperty.call(file.records, key);
      if (had) attempted++;
      if (result && result.success) {
        if (had) { delete file.records[key]; dirty = true; }
        return false;
      }
      if (!result || result.blockedByIntermediary !== true) return false;
      file.records[key] = recordBlockedAttempt(had ? file.records[key] : null, {
        path: key,
        reason: result.reason,
        status: result.statusCode,
        snippet: result.snippet,
        sizeBytes,
        now: Date.now(),
      });
      if (file.records[key].snippet) snippet = file.records[key].snippet;
      dirty = true;
      return true;
    },
    /**
     * @param {(level: string, message: string) => void} log
     * @returns {{ count: number, bytes: number, attempted: number, deleted: number,
     *   deletedBytes: number, snippet: string, keptPaths: Set<string>, active: boolean }}
     */
    finish(log) {
      let deleted = 0;
      let deletedBytes = 0;
      for (const key of diskGuardVictims(file.records, Date.now())) {
        const rec = file.records[key];
        const filePath = fileByKey.get(key);
        try {
          if (filePath) fs.unlinkSync(filePath);
        } catch (err) {
          if (!err || err.code !== 'ENOENT') {
            log('warn', `otel blocked: disk guard cannot delete ${key}: ${err && err.message}`);
            continue;
          }
        }
        deleted++;
        deletedBytes += rec.sizeBytes;
        delete file.records[key];
        dirty = true;
        log('warn', `otel blocked: deleted ${key} (${formatMb(rec.sizeBytes)} MB, blocked since `
          + `${Number.isFinite(rec.firstBlockedAt) ? new Date(rec.firstBlockedAt).toISOString() : 'unknown'})`
          + ' — disk guard limit reached (1 GB / 90 days of blocked chunks)');
      }
      const keys = Object.keys(file.records);
      if (dirty && (existedOnDisk || keys.length > 0)) writeOtelBlocked(opts.otelDir, file);
      const keptPaths = new Set();
      let bytes = 0;
      for (const key of keys) {
        bytes += file.records[key].sizeBytes;
        const p = fileByKey.get(key);
        if (p) keptPaths.add(p);
        if (!snippet && file.records[key].snippet) snippet = file.records[key].snippet;
      }
      return {
        count: keys.length,
        bytes,
        attempted,
        deleted,
        deletedBytes,
        snippet,
        keptPaths,
        active: existedOnDisk || keys.length > 0 || deleted > 0,
      };
    },
  };
}

module.exports = {
  OTEL_BLOCKED_FILE,
  OTEL_BLOCKED_SCHEMA,
  BLOCKED_BACKOFF_START_MS,
  BLOCKED_BACKOFF_CAP_MS,
  BLOCKED_PER_RUN,
  BLOCKED_RESPREAD_MIN_MS,
  BLOCKED_RESPREAD_MAX_MS,
  BLOCKED_GUARD_MAX_BYTES,
  BLOCKED_GUARD_MAX_AGE_MS,
  BLOCKED_RECOMMENDATION,
  blockedBackoffMs,
  normalizeBlockedFile,
  dueBlockedPaths,
  respreadBlocked,
  recordBlockedAttempt,
  oneLineSnippet,
  splitMissing,
  diskGuardVictims,
  formatBlockedSummary,
  blockedRecommendationText,
  readOtelBlocked,
  writeOtelBlocked,
  chunkKey,
  openBlockedRun,
};
