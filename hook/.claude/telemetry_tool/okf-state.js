'use strict';
/**
 * Claude Code Hook helper — "has this OKF snapshot id already been fully uploaded?" (not a hook
 * entry point itself). Plan `2026-10-27-okf-usage-tab`, DD-19; a clone of `harness-state.js`
 * without its per-session map, because OKF lines ride only on the root session's `artisyn` upload
 * from `send-logs-hook.js`, never on `prompt-upload-hook.js`.
 *
 *   - `knownSnapshotIds` — OKF snapshot ids this workspace has successfully uploaded the FULL body
 *     for, most-recent-first, capped at `OKF_KNOWN_SNAPSHOTS_MAX`. An upload whose id is in this
 *     list sends only the `okf-snapshot-ref` line; otherwise it sends the full `okf-snapshot` line
 *     too and remembers the id on success. A response echoing `unknownOkfSnapshotId` forgets it.
 *   - `hashCache` — `okf-snapshot.js`'s content-hash cache (see {@link readOkfHashCache}); losing
 *     it only costs one re-hash of the KB files.
 *   - `external` (hook 5.0.0) — per root session: the external OKF roots found so far, the id of
 *     the last line each upload delivered, the walk-up folder cache and how far each transcript was
 *     scanned (`okf-external.js`). The external roots' hash caches live in their own files under
 *     `okf-external-cache/`, not here. `OKF_STATE_VERSION` stays 1: older hooks keep unknown keys.
 *
 * Fail-open throughout: a missing, unreadable, malformed or wrong-version file reads as empty
 * state — which costs one redundant full-snapshot resend, never a lost upload — and a write never
 * throws (temp-file + rename, like the hook's other state files).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/** Single JSON file, alongside the hook's other state, inside the gitignored work dir. */
const OKF_STATE_FILE = 'okf-state.json';

/** DD-18: bumped only if the on-disk shape changes incompatibly. */
const OKF_STATE_VERSION = 1;

/** DD-18: cap on `knownSnapshotIds`, most-recent kept. */
const OKF_KNOWN_SNAPSHOTS_MAX = 20;

/** @param {string} workDir @returns {string} */
function okfStatePath(workDir) {
  return path.join(workDir, OKF_STATE_FILE);
}

/** @returns {{ knownSnapshotIds: string[] }} neutral "nothing known yet" state. */
function emptyState() {
  return { knownSnapshotIds: [] };
}

/**
 * Read the state, or {@link emptyState} on any problem (including a wrong `version`).
 * Keys other than `knownSnapshotIds` (e.g. a detection cache added later) are kept as they are,
 * so writing the known list never drops them.
 *
 * @param {string} workDir
 * @returns {{ knownSnapshotIds: string[] } & Record<string, *>}
 */
function readState(workDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(okfStatePath(workDir), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyState();
    if (parsed.version !== OKF_STATE_VERSION) return emptyState();
    const knownSnapshotIds = Array.isArray(parsed.knownSnapshotIds)
      ? parsed.knownSnapshotIds.filter((id) => typeof id === 'string' && id)
      : [];
    return { ...parsed, knownSnapshotIds };
  } catch {
    return emptyState();
  }
}

/**
 * Persist the state with a temp-file + rename. Never throws.
 *
 * @param {string} workDir
 * @param {{ knownSnapshotIds: string[] } & Record<string, *>} state
 * @returns {boolean} true when the state reached disk
 */
function writeState(workDir, state) {
  const target = okfStatePath(workDir);
  const tmp = `${target}.tmp`;
  try {
    fs.mkdirSync(workDir, { recursive: true });
    const doc = {
      ...state,
      version: OKF_STATE_VERSION,
      knownSnapshotIds: state.knownSnapshotIds,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // nothing left to clean up
    }
    return false;
  }
}

/**
 * The OKF snapshot ids this workspace has already uploaded the full body for, most-recent-first.
 * @param {string} workDir
 * @returns {string[]}
 */
function readKnownOkfSnapshots(workDir) {
  return readState(workDir).knownSnapshotIds;
}

/**
 * Record that `okfSnapshotId`'s full body was just uploaded successfully: move it to the front,
 * then cap the list at {@link OKF_KNOWN_SNAPSHOTS_MAX}, dropping the oldest.
 * @param {string} workDir
 * @param {string} okfSnapshotId
 * @returns {boolean} true when the state reached disk
 */
function rememberOkfSnapshot(workDir, okfSnapshotId) {
  const state = readState(workDir);
  const withoutId = state.knownSnapshotIds.filter((id) => id !== okfSnapshotId);
  withoutId.unshift(okfSnapshotId);
  state.knownSnapshotIds = withoutId.slice(0, OKF_KNOWN_SNAPSHOTS_MAX);
  return writeState(workDir, state);
}

/**
 * Remove `okfSnapshotId` from the known list — the server answered `unknownOkfSnapshotId` with
 * it (its stored row is gone), so the next upload must resend the full body.
 * @param {string} workDir
 * @param {string} okfSnapshotId
 * @returns {boolean} true when the state reached disk
 */
function forgetOkfSnapshot(workDir, okfSnapshotId) {
  const state = readState(workDir);
  state.knownSnapshotIds = state.knownSnapshotIds.filter((id) => id !== okfSnapshotId);
  return writeState(workDir, state);
}

/**
 * @typedef {Object} OkfHashCache
 * @property {string} treeKey - sha256 of the sorted `(path, mtimeMs, size)` list it was built from
 * @property {Record<string, [number, number, string, Object]>} files - path →
 *   `[mtimeMs, size, sha256, meta]` (hook 3.1.0+, OKF v0.3 DD-H6; `meta` is the file's front-matter
 *   metadata, see `OkfFileMeta` in `okf-snapshot.js`). Hooks before 3.1.0 wrote 3-element entries
 *   and read only the first three elements, so both shapes share `OKF_STATE_VERSION` 1: a newer
 *   hook treats a 3-element entry as a miss and re-reads that file once.
 */

/**
 * The content-hash cache `okf-snapshot.js` keeps so an unchanged KB is not re-read and re-hashed
 * on every upload (Chunk 7 measurement: hashing 5 000 files took ~1.3 s on Windows). `null` when
 * absent or malformed.
 * @param {string} workDir
 * @returns {OkfHashCache|null}
 */
function readOkfHashCache(workDir) {
  const cache = readState(workDir).hashCache;
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) return null;
  if (typeof cache.treeKey !== 'string' || !cache.files || typeof cache.files !== 'object') return null;
  return cache;
}

/**
 * Replace the content-hash cache, keeping `knownSnapshotIds`. Never throws.
 * @param {string} workDir
 * @param {OkfHashCache} cache
 * @returns {boolean} true when the state reached disk
 */
function writeOkfHashCache(workDir, cache) {
  const state = readState(workDir);
  state.hashCache = cache;
  return writeState(workDir, state);
}

// ---------------------------------------------------------------------------
// External KB state (plan `2026-12-11-okf-external-kb-bundles`, hook 5.0.0)
// ---------------------------------------------------------------------------

/** Sessions kept in the `external` section; the least recently updated go first. */
const OKF_EXTERNAL_SESSIONS_MAX = 200;

/** A session's external state, or a per-root hash cache file, unused this long is dropped. */
const OKF_EXTERNAL_STATE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Folder of the per-root hash cache files, inside the work dir. */
const OKF_EXTERNAL_CACHE_DIR = 'okf-external-cache';

/**
 * @typedef {Object} OkfExternalRoot
 * @property {string} key - normalised absolute root (FR-5)
 * @property {string|null} gitRoot - normalised folder holding the KB's `.git`, null = not in git
 * @property {string} firstSeenAt - ISO time of the first detection (slot order = list order)
 * @property {string} [lastSentId] - id of the last line for this root an upload delivered
 *
 * @typedef {Object} OkfExternalSession - one root session's `external.sessions[<id>]` entry
 * @property {OkfExternalRoot[]} roots - first-detection order, never reordered
 * @property {string[]} droppedKeys - roots past the tracked cap (counted, never sent)
 * @property {number} droppedOverflow - dropped roots not kept in `droppedKeys` (its cap was hit)
 * @property {Record<string, [number, number]>} folders - walk-up cache: compare-form folder →
 *   `[okf 0|1, git 0|1]`, insertion order = age
 * @property {Record<string, number>} scanned - transcript (manifest key) → bytes already scanned
 * @property {string} updatedAt
 */

/** @returns {OkfExternalSession} */
function emptyExternalSession() {
  return { roots: [], droppedKeys: [], droppedOverflow: 0, folders: {}, scanned: {}, updatedAt: new Date(0).toISOString() };
}

/** @param {*} v @returns {boolean} */
function isObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Normalise a stored session entry; anything malformed reads as empty (fail open: one extra
 * re-detection, never a lost upload).
 * @param {*} raw
 * @returns {OkfExternalSession}
 */
function normaliseExternalSession(raw) {
  const out = emptyExternalSession();
  if (!isObj(raw)) return out;
  if (Array.isArray(raw.roots)) {
    for (const r of raw.roots) {
      if (!isObj(r) || typeof r.key !== 'string' || !r.key) continue;
      /** @type {OkfExternalRoot} */
      const root = {
        key: r.key,
        gitRoot: typeof r.gitRoot === 'string' && r.gitRoot ? r.gitRoot : null,
        firstSeenAt: typeof r.firstSeenAt === 'string' ? r.firstSeenAt : new Date(0).toISOString(),
      };
      if (typeof r.lastSentId === 'string' && r.lastSentId) root.lastSentId = r.lastSentId;
      out.roots.push(root);
    }
  }
  if (Array.isArray(raw.droppedKeys)) out.droppedKeys = raw.droppedKeys.filter((k) => typeof k === 'string' && k);
  if (typeof raw.droppedOverflow === 'number' && raw.droppedOverflow > 0) out.droppedOverflow = Math.floor(raw.droppedOverflow);
  if (isObj(raw.folders)) {
    for (const [k, v] of Object.entries(raw.folders)) {
      if (Array.isArray(v) && v.length === 2) out.folders[k] = [v[0] ? 1 : 0, v[1] ? 1 : 0];
    }
  }
  if (isObj(raw.scanned)) {
    for (const [k, v] of Object.entries(raw.scanned)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out.scanned[k] = v;
    }
  }
  if (typeof raw.updatedAt === 'string') out.updatedAt = raw.updatedAt;
  return out;
}

/**
 * One root session's external KB state (`okf-state.json` → `external.sessions[sessionId]`).
 * @param {string} workDir
 * @param {string} sessionId
 * @returns {OkfExternalSession}
 */
function readExternalSession(workDir, sessionId) {
  const state = readState(workDir);
  const sessions = isObj(state.external) && isObj(state.external.sessions) ? state.external.sessions : {};
  return normaliseExternalSession(sessions[sessionId]);
}

/**
 * Store several root sessions' external state in one write, then prune the section: sessions not
 * updated for `OKF_EXTERNAL_STATE_TTL_MS` are dropped, then the oldest beyond
 * `OKF_EXTERNAL_SESSIONS_MAX`. Never throws.
 * @param {string} workDir
 * @param {Map<string, OkfExternalSession>} updates
 * @param {number} [nowMs]
 * @returns {boolean} true when the state reached disk
 */
function writeExternalSessions(workDir, updates, nowMs = Date.now()) {
  const state = readState(workDir);
  const external = isObj(state.external) ? { ...state.external } : {};
  /** @type {Record<string, *>} */
  const sessions = isObj(external.sessions) ? { ...external.sessions } : {};
  const nowIso = new Date(nowMs).toISOString();
  for (const [id, session] of updates) sessions[id] = { ...session, updatedAt: nowIso };
  const kept = Object.entries(sessions)
    .filter(([, s]) => {
      const t = isObj(s) && typeof s.updatedAt === 'string' ? Date.parse(s.updatedAt) : NaN;
      return Number.isFinite(t) && nowMs - t <= OKF_EXTERNAL_STATE_TTL_MS;
    })
    .sort((a, b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt))
    .slice(0, OKF_EXTERNAL_SESSIONS_MAX);
  external.sessions = Object.fromEntries(kept);
  state.external = external;
  return writeState(workDir, state);
}

/** @param {string} workDir @returns {string} */
function externalCacheDir(workDir) {
  return path.join(workDir, OKF_EXTERNAL_CACHE_DIR);
}

/**
 * The hash cache file of one external root: `okf-external-cache/<first 16 hex of sha256(key)>.json`.
 * @param {string} workDir
 * @param {string} key
 * @returns {string}
 */
function externalHashCachePath(workDir, key) {
  const name = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  return path.join(externalCacheDir(workDir), `${name}.json`);
}

/**
 * The content-hash cache of one external root (same shape as {@link readOkfHashCache}), or
 * `null`. A read touches the file's mtime (at most once a day), so a cache that only ever hits is
 * not pruned as unused.
 * @param {string} workDir
 * @param {string} key
 * @returns {OkfHashCache|null}
 */
function readExternalHashCache(workDir, key) {
  const file = externalHashCachePath(workDir, key);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isObj(parsed) || parsed.key !== key) return null;
    if (typeof parsed.treeKey !== 'string' || !isObj(parsed.files)) return null;
    try {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs > 24 * 60 * 60 * 1000) {
        const now = new Date();
        fs.utimesSync(file, now, now);
      }
    } catch {
      // best effort
    }
    return { treeKey: parsed.treeKey, files: parsed.files };
  } catch {
    return null;
  }
}

/**
 * Replace one external root's hash cache file (temp-file + rename). Never throws.
 * @param {string} workDir
 * @param {string} key
 * @param {OkfHashCache} cache
 * @returns {boolean}
 */
function writeExternalHashCache(workDir, key, cache) {
  const target = externalHashCachePath(workDir, key);
  const tmp = `${target}.tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ key, treeKey: cache.treeKey, files: cache.files }), 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // nothing left to clean up
    }
    return false;
  }
}

/**
 * Delete the external hash cache files unused for `OKF_EXTERNAL_STATE_TTL_MS` (only `*.json` /
 * `*.json.tmp` files in the hook's own cache folder). Never throws.
 * @param {string} workDir
 * @param {number} [nowMs]
 * @returns {number} files deleted
 */
function pruneExternalHashCaches(workDir, nowMs = Date.now()) {
  const dir = externalCacheDir(workDir);
  let deleted = 0;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!/^[0-9a-f]{16}\.json(\.tmp)?$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (nowMs - fs.statSync(file).mtimeMs > OKF_EXTERNAL_STATE_TTL_MS) {
        fs.unlinkSync(file);
        deleted++;
      }
    } catch {
      // vanished or locked
    }
  }
  return deleted;
}

module.exports = {
  OKF_STATE_FILE,
  OKF_STATE_VERSION,
  OKF_KNOWN_SNAPSHOTS_MAX,
  okfStatePath,
  readState,
  writeState,
  readKnownOkfSnapshots,
  rememberOkfSnapshot,
  forgetOkfSnapshot,
  readOkfHashCache,
  writeOkfHashCache,
  OKF_EXTERNAL_SESSIONS_MAX,
  OKF_EXTERNAL_STATE_TTL_MS,
  OKF_EXTERNAL_CACHE_DIR,
  emptyExternalSession,
  readExternalSession,
  writeExternalSessions,
  externalHashCachePath,
  readExternalHashCache,
  writeExternalHashCache,
  pruneExternalHashCaches,
};
