'use strict';
/**
 * Claude Code Hook helper — finds the OKF knowledge-base bundles of a repository and builds the
 * `okf-snapshot` NDJSON line plus its content-derived id (not a hook entry point itself).
 *
 * Plan `2026-10-27-okf-usage-tab`, DD-13 to DD-18 and DD-43:
 *   - A bundle is rooted by every `index.md` whose front matter (first
 *     `OKF_FRONT_MATTER_READ_BYTES` bytes, between `---` lines) carries an `okf_version:` key. Every
 *     `.md` file under a bundle root belongs to the deepest bundle root containing it. Links inside
 *     an index are never followed.
 *   - OKF v0.3 (hook 3.1.0, plan `2026-11-19-okf-v03-support` DD-H1..H6): the root `index.md`'s
 *     `okf_version` / `title` / `description` become bundle fields and every bundle file carries its
 *     front-matter `meta`; all optional, so the server accepts snapshots with and without them.
 *   - The walk starts at the project (git) root and skips `.git`, `node_modules`, symlinked
 *     directories, the built-in `OKF_DEFAULT_EXCLUDE` and every `config.okf.exclude` glob.
 *   - Each file's `ignored` flag comes from ONE `git check-ignore --stdin -z` call; exit 1 means
 *     "nothing ignored", any other failure marks every file ignored (fail closed — an ignored file
 *     is private and must never leak into a team view).
 *   - The id is sha256 over a sorted projection without mtime, so it is stable while the content
 *     is unchanged and changes as soon as any file's content, path or ignored flag changes.
 *
 * Never throws: any failure is logged and yields `null` (no OKF lines on this upload).
 *
 * @typedef {Object} OkfSnapshotFile
 * @property {string} path - repo-relative, `/`-separated
 * @property {boolean} ignored
 * @property {number} size - bytes on disk
 * @property {string} hash - sha256 hex of the file content
 * @property {OkfFileMeta} [meta] - OKF v0.3 DD-H3 (hook 3.1.0+); absent from older hooks and when
 *   the DD-H5 size guard dropped it
 *
 * @typedef {Object} OkfFileMeta - front matter of the file's first `OKF_FRONT_MATTER_READ_BYTES`
 * @property {boolean} frontMatter - a closed `---` block opens the file
 * @property {boolean} hasGenerated - a top-level `generated:` key (OKF v0.3)
 * @property {boolean} hasTimestamp - a top-level `timestamp:` key (OKF v0.1)
 * @property {string} [type]
 * @property {string} [status]
 * @property {string} [superseded_by]
 * @property {string} [stale_after]
 *
 * @typedef {Object} OkfSnapshotBundle
 * @property {string} root - repo-relative folder of the bundle's `index.md` (`''` for the repo root)
 * @property {string} index - repo-relative path of the bundle's `index.md`
 * @property {boolean} ignored - the `index.md`'s own flag
 * @property {OkfSnapshotFile[]} files
 * @property {string} [okfVersion] - OKF v0.3 DD-H1: the root `index.md`'s `okf_version` value
 * @property {string} [title] - OKF v0.3 DD-H1: the root `index.md`'s `title`
 * @property {string} [description] - OKF v0.3 DD-H1: the root `index.md`'s `description`
 *
 * @typedef {Object} DetectedOkfBundle
 * @property {string} root
 * @property {string} index
 * @property {string[]} files
 * @property {string} [okfVersion]
 * @property {string} [title]
 * @property {string} [description]
 *
 * @typedef {Object} OkfSnapshot
 * @property {'okf-snapshot'} type
 * @property {string} okfSnapshotId - 64 lowercase hex
 * @property {number} schemaVersion
 * @property {OkfSnapshotBundle[]} bundles
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gitWithInput } = require('./git-context');
const { readOkfHashCache, writeOkfHashCache } = require('./okf-state');

/** DD-13: bumped only on an incompatible change to the body shape. */
const OKF_SNAPSHOT_SCHEMA_VERSION = 1;

/** DD-18: more bundle files than this → no snapshot is sent (logged). */
const OKF_SNAPSHOT_MAX_FILES = 20000;

/**
 * DD-18 / OKF v0.3 DD-H1: how much of a file's head is read for its front matter — the
 * `okf_version:` detection key of an `index.md` and the metadata of every bundle file.
 */
const OKF_FRONT_MATTER_READ_BYTES = 8192;

/** OKF v0.3 DD-H2: a front-matter scalar longer than this is cut to this many characters. */
const OKF_META_VALUE_MAX_CHARS = 200;

/**
 * OKF v0.3 DD-H5: a snapshot body with metadata larger than this is sent without the metadata
 * (bundle `okfVersion` / `title` / `description` and file `meta`), below the server's cap.
 */
const OKF_SNAPSHOT_META_BUDGET_BYTES = 8 * 1024 * 1024;

/** OKF v0.3 DD-H2: the front-matter keys whose scalar value is kept. */
const OKF_META_SCALAR_KEYS = new Set([
  'okf_version',
  'title',
  'description',
  'type',
  'status',
  'superseded_by',
  'stale_after',
]);

/** OKF v0.3 DD-H3: the scalar keys a file's `meta` carries, in the snapshot-id order (DD-H4). */
const OKF_FILE_META_SCALAR_KEYS = ['type', 'status', 'superseded_by', 'stale_after'];

/** OKF v0.3 DD-H1: the bundle-root `index.md` keys that become bundle fields, in id order (DD-H4). */
const OKF_BUNDLE_META_FIELDS = [
  ['okf_version', 'okfVersion'],
  ['title', 'title'],
  ['description', 'description'],
];

/** DD-18: budget of the single `git check-ignore` call. */
const OKF_CHECK_IGNORE_TIMEOUT_MS = 5000;

/** DD-18: detection taking longer than this is logged (measurement threshold, not a cut-off). */
const OKF_DETECTION_BUDGET_MS = 300;

/** DD-43: always excluded on top of `config.okf.exclude`, so a user list never removes it. */
const OKF_DEFAULT_EXCLUDE = ['tmp/**'];

/**
 * A file modified this recently is hashed but not cached: two writes inside one mtime tick with
 * the same size would otherwise leave a stale hash behind (the "racy file" case git also guards).
 */
const OKF_HASH_CACHE_MIN_AGE_MS = 2000;

/** Directory names never descended into, wherever they appear. */
const OKF_SKIP_DIR_NAMES = new Set(['.git', 'node_modules']);

/** @param {string|Buffer} data @returns {string} */
function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** @param {string} a @param {string} b @returns {number} plain code-unit order (locale-free) */
function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Glob matching
// ---------------------------------------------------------------------------

/**
 * Compile a repo-relative glob to a RegExp matched against `/`-separated repo-relative paths
 * (no leading `./` or `/`). Supported syntax only:
 *   - `**` — any number of path segments: `a/**` matches `a` itself and everything under it,
 *     `**\/b` matches `b` at any depth, `a/**\/b` matches `a/b`, `a/x/b`, …
 *   - `*` — any run of characters inside one segment
 *   - `?` — one character inside one segment
 * Everything else matches literally. A pattern without wildcards matches exactly that path, so
 * `docs/private` excludes that folder (and, since folders are pruned, everything under it).
 *
 * @param {string} glob
 * @returns {RegExp}
 */
function globToRegExp(glob) {
  let g = String(glob).trim().replace(/\\/g, '/');
  while (g.startsWith('./')) g = g.slice(2);
  g = g.replace(/^\/+/, '').replace(/\/+$/, '');

  let re = '';
  let i = 0;
  while (i < g.length) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        const atStart = i === 0 || g[i - 1] === '/';
        const next = g[i + 2];
        if (atStart && next === '/') {
          re += '(?:.*/)?';
          i += 3;
          continue;
        }
        if (atStart && next === undefined) {
          // trailing `/**` (or a bare `**`): drop the `/` already emitted and make it optional, so
          // `a/**` also matches the folder `a` itself.
          if (re.endsWith('/')) {
            re = re.slice(0, -1) + '(?:/.*)?';
          } else {
            re += '.*';
          }
          i += 2;
          continue;
        }
        re += '.*';
        i += 2;
        continue;
      }
      re += '[^/]*';
      i += 1;
      continue;
    }
    if (c === '?') {
      re += '[^/]';
      i += 1;
      continue;
    }
    re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }
  return new RegExp(`^${re}$`);
}

/**
 * @param {string[]} globs
 * @returns {(relPath: string) => boolean}
 */
function compileExclude(globs) {
  const regexes = [];
  for (const g of globs) {
    if (typeof g !== 'string' || g.trim() === '') continue;
    regexes.push(globToRegExp(g));
  }
  return (relPath) => regexes.some((re) => re.test(relPath));
}

// ---------------------------------------------------------------------------
// Bundle detection
// ---------------------------------------------------------------------------

/**
 * Whether an `index.md`'s head declares an OKF bundle: the text starts with a `---` line and a
 * line `okf_version:` follows before the closing `---` (or before the read window ends).
 *
 * @param {string} head - the first `OKF_FRONT_MATTER_READ_BYTES` bytes, decoded as UTF-8
 * @returns {boolean}
 */
function hasOkfFrontMatter(head) {
  const text = head.charCodeAt(0) === 0xfeff ? head.slice(1) : head; // drop a UTF-8 BOM
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines.length === 0 || lines[0].trim() !== '---') return false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') return false;
    if (/^okf_version\s*:/.test(line)) return true;
  }
  return false;
}

/** Unquoted scalar values that mean "no value" (null / empty / a block scalar marker). */
const OKF_EMPTY_SCALARS = new Set(['', 'null', '~', '|', '|-', '>', '>-']);

/**
 * OKF v0.3 DD-H2: normalise the raw text after `key:` to a single scalar, or `undefined`.
 * @param {string} raw
 * @returns {string|undefined}
 */
function normaliseOkfScalar(raw) {
  const trimmed = raw.trim();
  let value;
  const q = trimmed[0];
  const close = q === '"' || q === "'" ? trimmed.indexOf(q, 1) : -1;
  if (close > 0) {
    value = trimmed.slice(1, close).trim();
    if (value === '') return undefined;
  } else {
    // A quote that never closes, or a flow sequence / mapping, is not a scalar: absent, not garbage.
    if (q === '"' || q === "'" || q === '[' || q === '{') return undefined;
    const hash = raw.search(/\s#/);
    value = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (OKF_EMPTY_SCALARS.has(value)) return undefined;
  }
  return value.length > OKF_META_VALUE_MAX_CHARS ? value.slice(0, OKF_META_VALUE_MAX_CHARS) : value;
}

/**
 * OKF v0.3 DD-H2: parse the YAML front matter at the start of a file head with a line scanner (no
 * YAML library). Only top-level keys count (no leading whitespace); the first occurrence of a key
 * wins. An unclosed block (no closing `---` inside the head) yields nothing — metadata ignored.
 *
 * @param {string} head - the file head, decoded as UTF-8
 * @returns {{ frontMatter: boolean, hasGenerated: boolean, hasTimestamp: boolean, fields: Record<string, string> }}
 */
function parseOkfFrontMatter(head) {
  const none = { frontMatter: false, hasGenerated: false, hasTimestamp: false, fields: {} };
  if (typeof head !== 'string' || head === '') return none;
  const text = head.charCodeAt(0) === 0xfeff ? head.slice(1) : head;
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines[0].trim() !== '---') return none;
  let hasGenerated = false;
  let hasTimestamp = false;
  /** @type {Record<string, string>} */
  const fields = {};
  const seen = new Set();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') return { frontMatter: true, hasGenerated, hasTimestamp, fields };
    const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1];
    if (seen.has(key)) continue;
    seen.add(key);
    if (key === 'generated') hasGenerated = true;
    else if (key === 'timestamp') hasTimestamp = true;
    if (!OKF_META_SCALAR_KEYS.has(key)) continue;
    const value = normaliseOkfScalar(m[2]);
    if (value !== undefined) fields[key] = value;
  }
  return none;
}

/**
 * OKF v0.3 DD-H3: a bundle file's `meta` from its head — the three booleans always, each scalar
 * key only when present.
 * @param {string} head
 * @returns {OkfFileMeta}
 */
function fileMetaOf(head) {
  const parsed = parseOkfFrontMatter(head);
  /** @type {OkfFileMeta} */
  const meta = {
    frontMatter: parsed.frontMatter,
    hasGenerated: parsed.hasGenerated,
    hasTimestamp: parsed.hasTimestamp,
  };
  for (const key of OKF_FILE_META_SCALAR_KEYS) {
    if (typeof parsed.fields[key] === 'string') meta[key] = parsed.fields[key];
  }
  return meta;
}

/** OKF v0.3 DD-H3: the boolean keys of a file's `meta`, in the snapshot-id order (DD-H4). */
const OKF_FILE_META_BOOLEAN_KEYS = ['frontMatter', 'hasGenerated', 'hasTimestamp'];

/** @param {*} v @returns {boolean} a plain (non-array, non-null) object */
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * OKF v0.3 DD-H4: `meta` projected to its known keys in the fixed order
 * `frontMatter, hasGenerated, hasTimestamp, type, status, superseded_by, stale_after`, absent (or
 * wrongly typed) keys omitted; `undefined` when it is not an object.
 * @param {*} meta
 * @returns {Record<string, boolean|string>|undefined}
 */
function projectFileMeta(meta) {
  if (!isPlainObject(meta)) return undefined;
  /** @type {Record<string, boolean|string>} */
  const out = {};
  for (const key of OKF_FILE_META_BOOLEAN_KEYS) {
    if (typeof meta[key] === 'boolean') out[key] = meta[key];
  }
  for (const key of OKF_FILE_META_SCALAR_KEYS) {
    if (typeof meta[key] === 'string') out[key] = meta[key];
  }
  return out;
}

/**
 * OKF v0.3 DD-H6: whether a cached `meta` (4th cache-entry element) is usable as is — an object
 * with the three booleans; anything else is a cache miss (re-read once).
 * @param {*} meta
 * @returns {boolean}
 */
function isCachedFileMeta(meta) {
  return isPlainObject(meta) && OKF_FILE_META_BOOLEAN_KEYS.every((k) => typeof meta[k] === 'boolean');
}

/** @param {string} absFile @returns {string} the file head, or '' when unreadable */
function readHead(absFile) {
  let fd;
  try {
    fd = fs.openSync(absFile, 'r');
    const buf = Buffer.alloc(OKF_FRONT_MATTER_READ_BYTES);
    const n = fs.readSync(fd, buf, 0, OKF_FRONT_MATTER_READ_BYTES, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/**
 * A folder path in the form external-KB code compares folders in: `/` separators, no trailing
 * `/`, lower-cased on Windows (case-insensitive file system).
 * @param {string} p
 * @returns {string}
 */
function dirCompareForm(p) {
  const s = String(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/** @param {string} name @returns {boolean} */
function isMarkdownName(name) {
  return name.toLowerCase().endsWith('.md');
}

/**
 * Walk the tree under `projectRoot` and return every bundle root with its `.md` files (paths
 * only — no content is read except the `index.md` heads). Files outside every bundle are dropped.
 *
 * @param {string} projectRoot - the walk root (the project root, or an external KB root)
 * @param {string[]} [exclude] - globs applied in addition to nothing else (the caller adds
 *   `OKF_DEFAULT_EXCLUDE`; see {@link buildOkfSnapshot})
 * @param {{ excludePrefix?: string, skipDirs?: string[] }} [options] - external KB walks only:
 *   `excludePrefix` is the walk root's path relative to the folder the globs are relative to (the
 *   KB's git root), with a trailing `/` (`''` = the walk root itself); `skipDirs` are folders
 *   never entered (the session's project roots), in {@link dirCompareForm}. The in-repo walk passes
 *   neither, so it behaves exactly as before.
 * @returns {DetectedOkfBundle[]} sorted by `root`, files sorted; `okfVersion` / `title` /
 *   `description` (OKF v0.3 DD-H1) only when the root `index.md` front matter carries them
 */
function detectOkfBundles(projectRoot, exclude = [], options = {}) {
  const matchesExclude = compileExclude(Array.isArray(exclude) ? exclude : []);
  const excludePrefix = options && typeof options.excludePrefix === 'string' ? options.excludePrefix : '';
  const isExcluded = excludePrefix ? (rel) => matchesExclude(excludePrefix + rel) : matchesExclude;
  const skipDirs = options && Array.isArray(options.skipDirs) && options.skipDirs.length > 0
    ? new Set(options.skipDirs)
    : null;
  /** @type {string[]} */
  const mdFiles = [];
  /** @type {Map<string, { index: string, fields: Record<string, string> }>} bundle root folder ('' = repo root) → its index.md path + front-matter fields */
  const roots = new Map();

  /** @param {string} absDir @param {string} relDir */
  function walk(absDir, relDir) {
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        // Symlinked directories are never followed; a symlinked file is read like a file.
        try {
          const st = fs.statSync(path.join(absDir, e.name));
          isDir = false;
          isFile = st.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        if (OKF_SKIP_DIR_NAMES.has(e.name)) continue;
        if (isExcluded(rel)) continue;
        if (skipDirs !== null && skipDirs.has(dirCompareForm(path.join(absDir, e.name)))) continue;
        walk(path.join(absDir, e.name), rel);
        continue;
      }
      if (!isFile || !isMarkdownName(e.name)) continue;
      if (isExcluded(rel)) continue;
      mdFiles.push(rel);
      if (e.name.toLowerCase() === 'index.md') {
        const head = readHead(path.join(absDir, e.name));
        if (hasOkfFrontMatter(head)) roots.set(relDir, { index: rel, fields: parseOkfFrontMatter(head).fields });
      }
    }
  }
  walk(projectRoot, '');

  if (roots.size === 0) return [];

  // Deepest root first, so the first match below is the deepest root containing the file.
  const byDepth = [...roots.keys()].sort((a, b) => b.length - a.length);
  /** @type {Map<string, DetectedOkfBundle>} */
  const bundles = new Map();
  for (const [root, { index, fields }] of roots) {
    /** @type {DetectedOkfBundle} */
    const bundle = { root, index, files: [] };
    for (const [key, field] of OKF_BUNDLE_META_FIELDS) {
      if (typeof fields[key] === 'string') bundle[field] = fields[key];
    }
    bundles.set(root, bundle);
  }
  for (const file of mdFiles) {
    const owner = byDepth.find((root) => root === '' || file.startsWith(`${root}/`));
    if (owner === undefined) continue;
    bundles.get(owner).files.push(file);
  }

  return [...bundles.values()]
    .sort((a, b) => cmpStr(a.root, b.root))
    .map((b) => ({ ...b, files: b.files.sort(cmpStr) }));
}

// ---------------------------------------------------------------------------
// Ignored flags
// ---------------------------------------------------------------------------

/**
 * One `git check-ignore --stdin -z` over `relPaths` (DD-16).
 *
 * @param {string} projectRoot
 * @param {string[]} relPaths
 * @param {(line: string) => void} [log]
 * @returns {Set<string>|null} the ignored paths, or `null` when git failed (caller fails closed)
 */
function checkIgnored(projectRoot, relPaths, log, label = 'okf-snapshot') {
  if (relPaths.length === 0) return new Set();
  const input = relPaths.join('\0') + '\0';
  const { status, stdout } = gitWithInput(
    ['check-ignore', '--stdin', '-z'],
    projectRoot,
    input,
    OKF_CHECK_IGNORE_TIMEOUT_MS,
  );
  if (status === 1) return new Set();
  if (status !== 0) {
    if (log) log(`${label}: git check-ignore failed (status ${status}) — marking every KB file ignored`);
    return null;
  }
  return new Set(stdout.split('\0').filter(Boolean).map((p) => p.replace(/\\/g, '/')));
}

// ---------------------------------------------------------------------------
// Snapshot id
// ---------------------------------------------------------------------------

/**
 * DD-14: sha256 over `JSON.stringify` of the bundles sorted by `root`, each bundle's files sorted
 * by `path`, projected to `{root, index, ignored, files:[{path, ignored, size, hash}]}`. Input
 * order and any extra field (e.g. an mtime) never change the id.
 *
 * OKF v0.3 DD-H4: a bundle's `okfVersion`, `title`, `description` are appended (in that order)
 * only when they are strings, and a file's `meta` only when it is an object, its keys projected in
 * a fixed order — so a snapshot without them (an older hook, or the DD-H5 size guard) keeps
 * exactly the id it had before 3.1.0.
 *
 * @param {OkfSnapshotBundle[]} bundles
 * @returns {string} 64-char lowercase hex
 */
function computeOkfSnapshotId(bundles) {
  return sha256Hex(JSON.stringify(canonicalOkfBundles(bundles)));
}

/**
 * The DD-14 / DD-H4 projection {@link computeOkfSnapshotId} hashes: bundles sorted by `root`, files
 * by `path`, known keys only, in a fixed order.
 * @param {OkfSnapshotBundle[]} bundles
 * @returns {Array<Record<string, *>>}
 */
function canonicalOkfBundles(bundles) {
  const list = Array.isArray(bundles) ? bundles : [];
  return [...list]
    .sort((a, b) => cmpStr(a.root, b.root))
    .map((b) => {
      /** @type {Record<string, *>} */
      const cb = {
        root: b.root,
        index: b.index,
        ignored: b.ignored === true,
        files: [...(Array.isArray(b.files) ? b.files : [])]
          .sort((x, y) => cmpStr(x.path, y.path))
          .map((f) => {
            /** @type {Record<string, *>} */
            const cf = { path: f.path, ignored: f.ignored === true, size: f.size, hash: f.hash };
            const meta = projectFileMeta(f.meta);
            if (meta) cf.meta = meta;
            return cf;
          }),
      };
      for (const [, field] of OKF_BUNDLE_META_FIELDS) {
        if (typeof b[field] === 'string') cb[field] = b[field];
      }
      return cb;
    });
}

// ---------------------------------------------------------------------------
// Content hashes (with the optional mtime cache)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} OkfHashCacheStore - where one walk root's content-hash cache lives: the
 *   `hashCache` key of `okf-state.json` for the in-repo snapshot, one file per external KB root
 *   (`okf-state.js`) for the external ones
 * @property {() => (import('./okf-state').OkfHashCache|null)} read
 * @property {(cache: import('./okf-state').OkfHashCache) => *} write
 */

/**
 * The in-repo cache store: `okf-state.json`'s `hashCache` in `workDir`.
 * @param {string} workDir
 * @returns {OkfHashCacheStore}
 */
function workDirHashCacheStore(workDir) {
  return {
    read: () => readOkfHashCache(workDir),
    write: (cache) => writeOkfHashCache(workDir, cache),
  };
}

/**
 * Size and sha256 of every file in `relPaths`. With a cache store, hashes are reused from the
 * cache for files whose `(mtimeMs, size)` did not change: the cache key is the
 * sorted `(path, mtimeMs, size)` list, so an untouched KB costs one `stat` per file instead of a
 * read + hash (Chunk 7: ~1.3 s → ~0.15 s for 5 000 files on Windows). The cache never holds
 * ignored flags — `git check-ignore` runs on every build, since `.gitignore` can change without
 * any KB file changing.
 *
 * OKF v0.3 DD-H3/DD-H6: each file's front-matter `meta` comes from the first
 * `OKF_FRONT_MATTER_READ_BYTES` of the same read, and is cached as the 4th element of the entry
 * (`[mtimeMs, size, sha256, meta]`). A hit needs the 4th element; a legacy 3-element entry is a
 * miss (the file is re-read once) and forces a cache rewrite. Hooks before 3.1.0 read only the
 * first three elements, so a 4-element entry is still a hit for them.
 *
 * @param {string} projectRoot
 * @param {string[]} relPaths
 * @param {OkfHashCacheStore|undefined} store
 * @returns {Map<string, { size: number, hash: string, meta: OkfFileMeta }>} files that vanished or are unreadable are absent
 */
function hashFiles(projectRoot, relPaths, store) {
  /** @type {Map<string, { size: number, hash: string, meta: OkfFileMeta }>} */
  const out = new Map();
  const abs = (rel) => path.join(projectRoot, ...rel.split('/'));
  const readAndHash = (rel) => {
    try {
      const content = fs.readFileSync(abs(rel));
      const head = content.subarray(0, OKF_FRONT_MATTER_READ_BYTES).toString('utf8');
      return { size: content.length, hash: sha256Hex(content), meta: fileMetaOf(head) };
    } catch {
      return null; // vanished or unreadable between the walk and now
    }
  };

  if (!store) {
    for (const rel of relPaths) {
      const r = readAndHash(rel);
      if (r) out.set(rel, r);
    }
    return out;
  }

  /** @type {Array<[string, number, number]>} */
  const stats = [];
  for (const rel of [...relPaths].sort(cmpStr)) {
    try {
      const st = fs.statSync(abs(rel));
      stats.push([rel, st.mtimeMs, st.size]);
    } catch {
      // vanished between the walk and now
    }
  }
  const treeKey = sha256Hex(JSON.stringify(stats));
  const cache = store.read();
  const cached = cache ? cache.files : {};
  const now = Date.now();
  /** @type {Record<string, [number, number, string, OkfFileMeta]>} */
  const nextFiles = {};
  let upgraded = false;
  for (const [rel, mtimeMs, size] of stats) {
    const hit = cached[rel];
    const sameFile = Array.isArray(hit) && hit[0] === mtimeMs && hit[1] === size && typeof hit[2] === 'string';
    if (sameFile && isCachedFileMeta(hit[3])) {
      const meta = /** @type {OkfFileMeta} */ (projectFileMeta(hit[3]));
      out.set(rel, { size, hash: hit[2], meta });
      nextFiles[rel] = [mtimeMs, size, hit[2], meta];
      continue;
    }
    const r = readAndHash(rel);
    if (!r) continue;
    out.set(rel, r);
    if (r.size === size && now - mtimeMs >= OKF_HASH_CACHE_MIN_AGE_MS) {
      nextFiles[rel] = [mtimeMs, size, r.hash, r.meta];
      if (sameFile) upgraded = true; // a legacy (pre-3.1.0) entry refilled with its meta
    }
  }
  if (
    upgraded ||
    !cache ||
    cache.treeKey !== treeKey ||
    Object.keys(cache.files).length !== Object.keys(nextFiles).length
  ) {
    store.write({ treeKey, files: nextFiles });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Full snapshot
// ---------------------------------------------------------------------------

/**
 * Detect the bundles under `projectRoot`, read and hash their files, flag the ignored ones and
 * return the full `okf-snapshot` line (DD-13). A repository without any bundle still gets a
 * snapshot with `bundles: []`, so the server can tell "no KB" from "hook too old to say".
 *
 * @param {{
 *   projectRoot: string,
 *   config?: Record<string, *>,
 *   log?: (line: string) => void,
 *   workDir?: string,
 * }} options - `workDir` (the hook's `.artisyn/ai_work_dir`) enables the content-hash cache in
 *   its `okf-state.json`; without it every file is read and hashed
 * @returns {OkfSnapshot|null} `null` on any failure or when the bundles exceed
 *   `OKF_SNAPSHOT_MAX_FILES` (logged)
 */
function buildOkfSnapshot({ projectRoot, config, log, workDir } = {}) {
  const say = typeof log === 'function' ? log : () => {};
  try {
    if (typeof projectRoot !== 'string' || !projectRoot) return null;
    const started = Date.now();

    const okf = config && config.okf && typeof config.okf === 'object' ? config.okf : {};
    const userExclude = Array.isArray(okf.exclude) ? okf.exclude.filter((g) => typeof g === 'string') : [];
    const detected = detectOkfBundles(projectRoot, [...OKF_DEFAULT_EXCLUDE, ...userExclude]);

    const fileCount = detected.reduce((n, b) => n + b.files.length, 0);
    if (fileCount > OKF_SNAPSHOT_MAX_FILES) {
      say(`okf-snapshot: ${fileCount} KB files exceed the ${OKF_SNAPSHOT_MAX_FILES} cap — no snapshot sent`);
      return null;
    }

    const allFiles = detected.flatMap((b) => b.files);
    const ignoredSet = checkIgnored(projectRoot, allFiles, say);
    const isIgnored = (p) => ignoredSet === null || ignoredSet.has(p);
    const hashes = hashFiles(
      projectRoot,
      allFiles,
      typeof workDir === 'string' && workDir ? workDirHashCacheStore(workDir) : undefined,
    );

    /** @type {OkfSnapshotBundle[]} */
    const bundles = [];
    for (const b of detected) {
      /** @type {OkfSnapshotFile[]} */
      const files = [];
      for (const rel of b.files) {
        const h = hashes.get(rel);
        if (!h) continue;
        files.push({ path: rel, ignored: isIgnored(rel), size: h.size, hash: h.hash, meta: h.meta });
      }
      /** @type {OkfSnapshotBundle} */
      const bundle = { root: b.root, index: b.index, ignored: isIgnored(b.index), files };
      for (const [, field] of OKF_BUNDLE_META_FIELDS) {
        if (typeof b[field] === 'string') bundle[field] = b[field];
      }
      bundles.push(bundle);
    }

    /** @type {OkfSnapshot} */
    let snapshot = {
      type: 'okf-snapshot',
      okfSnapshotId: computeOkfSnapshotId(bundles),
      schemaVersion: OKF_SNAPSHOT_SCHEMA_VERSION,
      bundles,
    };
    const bodyBytes = Buffer.byteLength(JSON.stringify(snapshot));
    if (bodyBytes > OKF_SNAPSHOT_META_BUDGET_BYTES) {
      // OKF v0.3 DD-H5: send the snapshot as a pre-3.1.0 hook would, rather than one the server's
      // body cap would reject on every upload.
      const plain = bundles.map((b) => ({
        root: b.root,
        index: b.index,
        ignored: b.ignored,
        files: b.files.map((f) => ({ path: f.path, ignored: f.ignored, size: f.size, hash: f.hash })),
      }));
      snapshot = { ...snapshot, okfSnapshotId: computeOkfSnapshotId(plain), bundles: plain };
      say(
        `okf-snapshot: body with metadata is ${bodyBytes} bytes, over the ${OKF_SNAPSHOT_META_BUDGET_BYTES} budget — metadata dropped`,
      );
    }
    const elapsed = Date.now() - started;
    if (elapsed > OKF_DETECTION_BUDGET_MS) {
      say(`okf-snapshot: detection took ${elapsed} ms (budget ${OKF_DETECTION_BUDGET_MS} ms, ${fileCount} files)`);
    }
    return snapshot;
  } catch (err) {
    say(`okf-snapshot: failed (${err && err.message ? err.message : String(err)}) — no snapshot sent`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// External KB snapshot (plan `2026-12-11-okf-external-kb-bundles`, hook 5.0.0)
// ---------------------------------------------------------------------------

/** Schema version of the `okf-external-snapshot` line. */
const OKF_EXTERNAL_SNAPSHOT_SCHEMA_VERSION = 1;

/** The server's cap on one snapshot line body (`OKF_SNAPSHOT_MAX_BYTES` in the server). */
const OKF_SNAPSHOT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * @typedef {Object} OkfExternalSnapshot - the `okf-external-snapshot` artisyn line
 * @property {'okf-external-snapshot'} type
 * @property {number} schemaVersion
 * @property {string} okfExternalSnapshotId - 64 lowercase hex, {@link computeOkfExternalSnapshotId}
 * @property {string} key - the normalised absolute external root (`D:/work/kb`, `/home/u/kb`)
 * @property {string} takenAt - ISO time the hook built the line (not part of the id)
 * @property {'max-files'|'max-bundles'} [omitted] - a stub: no bundles, left out for this cap
 * @property {number} [droppedRoots] - last stub line only: roots past `OKF_EXTERNAL_STUBS_MAX`
 * @property {OkfSnapshotBundle[]} bundles - same shape as `okf-snapshot` bundles, except that
 *   `root` is the bundle's absolute root (the key for the outermost bundle) and `index` /
 *   `files[].path` are relative to that bundle's own root
 */

/**
 * Content id of an external snapshot line: sha256 over `[key, omitted, droppedRoots, bundles]`
 * with the bundles in the DD-14 / DD-H4 projection of {@link computeOkfSnapshotId}. `takenAt` is
 * left out, so the id changes only when the KB (or the stub's reason / count) changes.
 *
 * @param {{ key: string, omitted?: string, droppedRoots?: number, bundles?: OkfSnapshotBundle[] }} line
 * @returns {string} 64-char lowercase hex
 */
function computeOkfExternalSnapshotId(line) {
  const omitted = line && typeof line.omitted === 'string' ? line.omitted : null;
  const dropped = line && typeof line.droppedRoots === 'number' ? line.droppedRoots : 0;
  return sha256Hex(JSON.stringify([line.key, omitted, dropped, canonicalOkfBundles(line.bundles)]));
}

/**
 * Assemble an `okf-external-snapshot` line (field order fixed) and its id.
 * @param {{ key: string, takenAt: string, omitted?: 'max-files'|'max-bundles', droppedRoots?: number,
 *   bundles: OkfSnapshotBundle[] }} parts
 * @returns {OkfExternalSnapshot}
 */
function makeOkfExternalLine({ key, takenAt, omitted, droppedRoots, bundles }) {
  /** @type {Record<string, *>} */
  const line = {
    type: 'okf-external-snapshot',
    schemaVersion: OKF_EXTERNAL_SNAPSHOT_SCHEMA_VERSION,
    okfExternalSnapshotId: computeOkfExternalSnapshotId({ key, omitted, droppedRoots, bundles }),
    key,
    takenAt,
  };
  if (omitted) line.omitted = omitted;
  if (typeof droppedRoots === 'number' && droppedRoots > 0) line.droppedRoots = droppedRoots;
  line.bundles = bundles;
  return /** @type {OkfExternalSnapshot} */ (line);
}

/**
 * A stub line: the root is known but its files are left out (`max-files` / `max-bundles`).
 * @param {string} key
 * @param {'max-files'|'max-bundles'} omitted
 * @param {number} [droppedRoots]
 * @param {Date} [now]
 * @returns {OkfExternalSnapshot}
 */
function buildOkfExternalStub(key, omitted, droppedRoots, now = new Date()) {
  return makeOkfExternalLine({ key, takenAt: now.toISOString(), omitted, droppedRoots, bundles: [] });
}

/**
 * Whether `dir` holds an OKF `index.md` (any case) — the test of FR-2 / rule 3.
 * @param {string} dir
 * @returns {boolean|null} `null` when the folder cannot be listed
 */
function folderHasOkfIndex(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (e.name.toLowerCase() !== 'index.md') continue;
    if (!e.isFile() && !e.isSymbolicLink()) continue;
    if (hasOkfFrontMatter(readHead(path.join(dir, e.name)))) return true;
  }
  return false;
}

/** @param {string} rel @param {string} root @returns {string} `rel` (walk-root-relative) inside bundle `root` */
function relativeToBundle(rel, root) {
  return root === '' ? rel : rel.slice(root.length + 1);
}

/**
 * Build the `okf-external-snapshot` line of one external KB root with the in-repo rules
 * (`detectOkfBundles` / `checkIgnored` / `hashFiles` / DD-H5), parameterised by walk root, git
 * root, exclude base and cache store:
 *   - the walk covers `key`'s subtree only and never enters `skipDirs` (the session's project
 *     roots); `tmp/**` and `okf.exclude` globs are relative to the KB's git root (or the KB root
 *     when it is not in git);
 *   - `git check-ignore` runs once, with cwd = `gitRoot` and paths relative to it; no git root, or
 *     any git failure, marks every file ignored (fail closed);
 *   - over `OKF_SNAPSHOT_MAX_FILES` files the root is a `max-files` stub.
 *
 * Never throws.
 *
 * @param {{
 *   key: string,
 *   gitRoot?: string|null,
 *   config?: Record<string, *>,
 *   log?: (line: string) => void,
 *   cache?: OkfHashCacheStore,
 *   skipDirs?: string[],
 *   now?: Date,
 * }} options - `key` is the normalised absolute root, used as the file-system path too;
 *   `gitRoot` the normalised folder that holds the KB's `.git` (found by the walk-up), if any
 * @returns {{ line: OkfExternalSnapshot, fileCount: number }
 *   | { unwalkable: string }} `unwalkable` names why nothing can be sent for this root
 */
function buildOkfExternalSnapshot({ key, gitRoot, config, log, cache, skipDirs, now } = {}) {
  const say = typeof log === 'function' ? log : () => {};
  const takenAt = (now instanceof Date ? now : new Date()).toISOString();
  try {
    if (typeof key !== 'string' || !key) return { unwalkable: 'no key' };
    const okfIndex = folderHasOkfIndex(key);
    if (okfIndex === null) return { unwalkable: 'folder not readable' };
    if (!okfIndex) return { unwalkable: 'index.md is no OKF index any more' };

    let repo = typeof gitRoot === 'string' && gitRoot ? gitRoot : null;
    if (repo !== null && !fs.existsSync(path.join(repo, '.git'))) repo = null;
    let prefix = '';
    if (repo !== null) {
      const lowerRepo = dirCompareForm(repo);
      const lowerKey = dirCompareForm(key);
      if (lowerKey === lowerRepo) prefix = '';
      else if (lowerKey.startsWith(`${lowerRepo}/`)) prefix = `${key.slice(repo.replace(/\/+$/, '').length + 1)}/`;
      else repo = null; // the git root must contain the KB root
    }

    const okf = config && config.okf && typeof config.okf === 'object' ? config.okf : {};
    const userExclude = Array.isArray(okf.exclude) ? okf.exclude.filter((g) => typeof g === 'string') : [];
    const detected = detectOkfBundles(key, [...OKF_DEFAULT_EXCLUDE, ...userExclude], {
      excludePrefix: prefix,
      skipDirs: Array.isArray(skipDirs) ? skipDirs.map(dirCompareForm) : [],
    });
    if (detected.length === 0) return { unwalkable: 'no OKF bundle found' };

    const fileCount = detected.reduce((n, b) => n + b.files.length, 0);
    if (fileCount > OKF_SNAPSHOT_MAX_FILES) {
      say(`okf-external: ${key}: ${fileCount} KB files exceed the ${OKF_SNAPSHOT_MAX_FILES} cap — sent as a max-files stub`);
      return { line: buildOkfExternalStub(key, 'max-files', undefined, new Date(takenAt)), fileCount };
    }

    const allFiles = detected.flatMap((b) => b.files);
    /** @type {Set<string>|null} walk-root-relative ignored paths; null = fail closed */
    let ignoredSet = null;
    if (repo !== null) {
      const fromRepo = checkIgnored(repo, allFiles.map((f) => prefix + f), say, `okf-external: ${key}`);
      if (fromRepo !== null) {
        ignoredSet = new Set();
        for (const p of fromRepo) {
          if (p.startsWith(prefix)) ignoredSet.add(p.slice(prefix.length));
        }
      }
    }
    const isIgnored = (p) => ignoredSet === null || ignoredSet.has(p);
    const hashes = hashFiles(key, allFiles, cache);

    /** @type {OkfSnapshotBundle[]} */
    let bundles = [];
    for (const b of detected) {
      /** @type {OkfSnapshotFile[]} */
      const files = [];
      for (const rel of b.files) {
        const h = hashes.get(rel);
        if (!h) continue;
        files.push({ path: relativeToBundle(rel, b.root), ignored: isIgnored(rel), size: h.size, hash: h.hash, meta: h.meta });
      }
      /** @type {OkfSnapshotBundle} */
      const bundle = {
        root: b.root === '' ? key : `${key.replace(/\/+$/, '')}/${b.root}`,
        index: relativeToBundle(b.index, b.root),
        ignored: isIgnored(b.index),
        files,
      };
      for (const [, field] of OKF_BUNDLE_META_FIELDS) {
        if (typeof b[field] === 'string') bundle[field] = b[field];
      }
      bundles.push(bundle);
    }

    let line = makeOkfExternalLine({ key, takenAt, bundles });
    const bodyBytes = Buffer.byteLength(JSON.stringify(line));
    if (bodyBytes > OKF_SNAPSHOT_META_BUDGET_BYTES) {
      // DD-H5, as for the in-repo snapshot.
      bundles = bundles.map((b) => ({
        root: b.root,
        index: b.index,
        ignored: b.ignored,
        files: b.files.map((f) => ({ path: f.path, ignored: f.ignored, size: f.size, hash: f.hash })),
      }));
      line = makeOkfExternalLine({ key, takenAt, bundles });
      say(`okf-external: ${key}: body with metadata is ${bodyBytes} bytes, over the ${OKF_SNAPSHOT_META_BUDGET_BYTES} budget — metadata dropped`);
    }
    const finalBytes = Buffer.byteLength(JSON.stringify(line));
    if (finalBytes > OKF_SNAPSHOT_MAX_BYTES) {
      return { unwalkable: `body is ${finalBytes} bytes, over the ${OKF_SNAPSHOT_MAX_BYTES} line cap` };
    }
    return { line, fileCount };
  } catch (err) {
    return { unwalkable: `failed (${err && err.message ? err.message : String(err)})` };
  }
}

/**
 * The cheap reference line sent on every root `artisyn` upload (DD-13).
 * @param {string} okfSnapshotId
 * @returns {{ type: 'okf-snapshot-ref', okfSnapshotId: string }}
 */
function buildOkfSnapshotRef(okfSnapshotId) {
  return { type: 'okf-snapshot-ref', okfSnapshotId };
}

module.exports = {
  OKF_SNAPSHOT_SCHEMA_VERSION,
  OKF_SNAPSHOT_MAX_FILES,
  OKF_FRONT_MATTER_READ_BYTES,
  OKF_META_VALUE_MAX_CHARS,
  OKF_SNAPSHOT_META_BUDGET_BYTES,
  OKF_CHECK_IGNORE_TIMEOUT_MS,
  OKF_DETECTION_BUDGET_MS,
  OKF_DEFAULT_EXCLUDE,
  globToRegExp,
  hasOkfFrontMatter,
  parseOkfFrontMatter,
  detectOkfBundles,
  computeOkfSnapshotId,
  buildOkfSnapshot,
  buildOkfSnapshotRef,
  OKF_EXTERNAL_SNAPSHOT_SCHEMA_VERSION,
  OKF_SNAPSHOT_MAX_BYTES,
  dirCompareForm,
  readOkfHead: readHead,
  computeOkfExternalSnapshotId,
  buildOkfExternalStub,
  buildOkfExternalSnapshot,
};
