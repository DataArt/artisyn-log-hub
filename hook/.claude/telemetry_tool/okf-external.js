'use strict';
/**
 * Claude Code Hook helper — OKF knowledge bases outside the session's repository (hook 5.0.0, plan
 * `2026-12-11-okf-external-kb-bundles`; not a hook entry point itself). Only `send-logs-hook.js`
 * requires it, so nothing here runs on the hot path.
 *
 * One upload run:
 *   1. `scan()` — before any upload, every `claude` / `claude-subagent` transcript of the run is
 *      read from where the last scan of it stopped (complete lines only). The `tool_use` blocks go
 *      through the server's own OKF access extraction (`@loghub/okf-access`, shell commands with
 *      the tree-sitter parsers of `shell-parsers.js`, loaded only when a shell call needs them). An
 *      access to an `.md` file or a folder outside both the main-checkout root (`getGitRoot`) and
 *      the worktree root (`--show-toplevel`) starts the FR-2 walk-up, whose outermost OKF index is
 *      the external root, kept per ROOT session in `okf-state.json` (`external.sessions`).
 *   2. `linesFor(sessionId)` — when that session's `artisyn` body is uploaded, every tracked root
 *      is walked with the in-repo snapshot rules (`buildOkfExternalSnapshot`); a root's full
 *      `okf-external-snapshot` line rides along only when its id differs from the last one an
 *      upload delivered (first sight in the session, or the KB changed). Roots past
 *      `OKF_EXTERNAL_BUNDLES_MAX` and roots over `OKF_SNAPSHOT_MAX_FILES` go as stub lines, at most
 *      `OKF_EXTERNAL_STUBS_MAX`; roots past that are only counted (`droppedRoots`).
 *   3. `commit(sessionId)` — after that upload succeeded, the ids it carried are recorded.
 *
 * Walk-up (FR-2): one directory listing per folder (finds `index.md` in any case and a `.git`
 * entry, folder or file); stops before testing the home folder or a drive / file-system root, at a
 * folder containing a project root, after the folder holding `.git` (the KB's git root, never found
 * by running git) or after `OKF_EXTERNAL_WALK_MAX_LEVELS` parent steps. Folder results are cached
 * per session (`OKF_EXTERNAL_FOLDER_CACHE_MAX`); a recorded write of an external `index.md` drops
 * that folder and its ancestors from the cache.
 *
 * Opt-out: `okf.external: false` in `log-hub.json` / `log-hub.local.json` turns all of it off.
 * Fail-open throughout: any failure is logged and yields no external lines, never a failed upload.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { extractOkfAccessPaths, normaliseExternalKey, resolveRepoPath } = require('@loghub/okf-access');
const { getGitRoot, git } = require('./git-context');
const {
  OKF_DETECTION_BUDGET_MS,
  hasOkfFrontMatter,
  readOkfHead,
  buildOkfExternalSnapshot,
  buildOkfExternalStub,
} = require('./okf-snapshot');
const {
  readExternalSession,
  writeExternalSessions,
  readExternalHashCache,
  writeExternalHashCache,
  pruneExternalHashCaches,
} = require('./okf-state');

/** FR-6: external roots per session that get a full snapshot line (first-detection order). */
const OKF_EXTERNAL_BUNDLES_MAX = 10;

/** Stub lines (`max-bundles` / `max-files`) per session; roots past them are only counted. */
const OKF_EXTERNAL_STUBS_MAX = 50;

/** FR-6: parent steps of the walk-up. */
const OKF_EXTERNAL_WALK_MAX_LEVELS = 8;

/** FR-3: walk-up folder results cached per session. */
const OKF_EXTERNAL_FOLDER_CACHE_MAX = 2000;

/** Roots a session tracks by key (slots + stubs); later ones go to `droppedKeys`. */
const OKF_EXTERNAL_TRACKED_MAX = OKF_EXTERNAL_BUNDLES_MAX + OKF_EXTERNAL_STUBS_MAX;

/** Distinct dropped keys remembered (for counting without double counts); the rest are summed. */
const OKF_EXTERNAL_DROPPED_KEYS_MAX = 1000;

/** Bytes of a transcript read per block while scanning. */
const SCAN_BLOCK_BYTES = 4 * 1024 * 1024;

const IS_WINDOWS = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/**
 * FR-5 key of an absolute path as the hook sees it (msys `/d/…` → `D:/…` only on Windows).
 * @param {string} p
 * @returns {string|null}
 */
function keyOf(p) {
  return normaliseExternalKey(p, { msys: IS_WINDOWS });
}

/** @param {string} key @returns {string} comparison form (case-folded on Windows) */
function cmpKey(key) {
  return IS_WINDOWS ? key.toLowerCase() : key;
}

/** @param {string} key @returns {boolean} a drive root (`D:/`) or the POSIX root (`/`) */
function isFsRootKey(key) {
  return key === '/' || /^[A-Za-z]:\/$/.test(key);
}

/**
 * @param {string} outer
 * @param {string} inner
 * @returns {boolean} `inner` is `outer` or below it
 */
function containsKey(outer, inner) {
  const o = cmpKey(outer);
  const i = cmpKey(inner);
  if (i === o) return true;
  return i.startsWith(o.endsWith('/') ? o : `${o}/`);
}

/** @param {string} key @returns {string|null} the parent folder's key, null above a root */
function parentKey(key) {
  if (isFsRootKey(key)) return null;
  const cut = key.lastIndexOf('/');
  if (cut < 0) return null;
  const parent = key.slice(0, cut);
  if (parent === '') return '/';
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}/`;
  return parent;
}

// ---------------------------------------------------------------------------
// Walk-up (FR-2)
// ---------------------------------------------------------------------------

/**
 * One folder of the walk-up: does it hold an OKF `index.md` (any case), is it a git root (a `.git`
 * folder or file). One `readdir`, one 8 KB head read only when an `index.md` is there.
 * @param {string} folderKey
 * @returns {[number, number]} `[okf, git]` as 0 / 1; an unreadable folder is `[0, 0]`
 */
function inspectFolder(folderKey) {
  let entries;
  try {
    entries = fs.readdirSync(folderKey, { withFileTypes: true });
  } catch {
    return [0, 0];
  }
  let okf = 0;
  let gitRoot = 0;
  for (const e of entries) {
    if (e.name === '.git') gitRoot = 1;
    if (okf === 0 && e.name.toLowerCase() === 'index.md' && (e.isFile() || e.isSymbolicLink())) {
      if (hasOkfFrontMatter(readOkfHead(path.join(folderKey, e.name)))) okf = 1;
    }
  }
  return [okf, gitRoot];
}

/**
 * The FR-2 walk-up from `startKey` (the accessed file's folder, or the accessed folder).
 *
 * @param {string} startKey
 * @param {{
 *   projectRoots: string[],
 *   home: string|null,
 *   folders?: Record<string, [number, number]>,
 *   maxLevels?: number,
 *   inspect?: (folderKey: string) => [number, number],
 *   onCache?: (cmp: string, value: [number, number]) => void,
 * }} ctx - `projectRoots` / `home` as keys; `folders` the per-session cache (compare form →
 *   result), read and filled here
 * @returns {{ root: string|null, gitRoot: string|null, stop: string, visited: number, inspected: number }}
 *   `root` = the outermost OKF folder seen (null: none); `gitRoot` = the folder holding `.git` the
 *   walk reached (null: none, the KB is then "not in git")
 */
function walkUpForOkfRoot(startKey, ctx) {
  const maxLevels = typeof ctx.maxLevels === 'number' ? ctx.maxLevels : OKF_EXTERNAL_WALK_MAX_LEVELS;
  const inspect = typeof ctx.inspect === 'function' ? ctx.inspect : inspectFolder;
  const folders = ctx.folders || {};
  const homeCmp = ctx.home ? cmpKey(ctx.home) : null;
  let root = null;
  let gitRoot = null;
  let stop = 'none';
  let visited = 0;
  let inspected = 0;
  let dir = startKey;
  for (let level = 0; dir !== null; level++) {
    if (homeCmp !== null && cmpKey(dir) === homeCmp) {
      stop = 'home';
      break;
    }
    if (isFsRootKey(dir)) {
      stop = 'fs-root';
      break;
    }
    if (ctx.projectRoots.some((p) => containsKey(dir, p))) {
      stop = 'contains-project-root';
      break;
    }
    visited++;
    const cmp = cmpKey(dir);
    let info = folders[cmp];
    if (!info) {
      info = inspect(dir);
      inspected++;
      folders[cmp] = info;
      if (typeof ctx.onCache === 'function') ctx.onCache(cmp, info);
    }
    if (info[0]) root = dir;
    if (info[1]) {
      gitRoot = dir;
      stop = 'git-root';
      break;
    }
    if (level >= maxLevels) {
      stop = 'max-levels';
      break;
    }
    dir = parentKey(dir);
  }
  // The walk ends at the first `.git`, so a git root it reached always contains the root it chose.
  return { root, gitRoot: root !== null ? gitRoot : null, stop, visited, inspected };
}

// ---------------------------------------------------------------------------
// Transcript scan
// ---------------------------------------------------------------------------

/**
 * The `tool_use` blocks of NDJSON transcript text, with the line's `cwd`.
 * @param {string} text - complete lines
 * @returns {{ name: string, input: Record<string, *>, cwd: string|null }[]}
 */
function toolCallsOfTranscript(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"')) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const content = rec && rec.message && Array.isArray(rec.message.content) ? rec.message.content : null;
    if (!content) continue;
    const cwd = typeof rec.cwd === 'string' && rec.cwd ? rec.cwd : null;
    for (const block of content) {
      if (!block || block.type !== 'tool_use' || typeof block.name !== 'string') continue;
      const input = block.input && typeof block.input === 'object' && !Array.isArray(block.input) ? block.input : {};
      out.push({ name: block.name, input, cwd });
    }
  }
  return out;
}

/** @param {{ name: string, input: Record<string, *> }} call @returns {boolean} */
function isShellCall(call) {
  return call.name === 'Bash' || call.name === 'PowerShell';
}

/**
 * A shell command that can name a path outside the project at all: a separator, an `.md` name or
 * a `..`. Everything else (`npm test`, `git status`) skips the tree-sitter parse.
 * @param {{ input: Record<string, *> }} call
 * @returns {boolean}
 */
function isPathyShellCall(call) {
  const command = call.input && typeof call.input.command === 'string' ? call.input.command : '';
  return /[\\/]|\.md\b|\.\./i.test(command);
}

/**
 * Read `[from, to)` of a file in blocks and hand every block's complete lines to `onText`.
 * @param {string} file
 * @param {number} from
 * @param {number} to
 * @param {(text: string) => Promise<void>} onText
 * @returns {Promise<number>} the offset after the last complete line read
 */
async function readCompleteLines(file, from, to, onText) {
  let fd;
  let consumedTo = from;
  try {
    fd = fs.openSync(file, 'r');
    let pos = from;
    /** @type {Buffer} */
    let carry = Buffer.alloc(0);
    while (pos < to) {
      const want = Math.min(SCAN_BLOCK_BYTES, to - pos);
      const buf = Buffer.alloc(want);
      const n = fs.readSync(fd, buf, 0, want, pos);
      if (n <= 0) break;
      pos += n;
      const block = carry.length > 0 ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      const lastNl = block.lastIndexOf(0x0a);
      if (lastNl < 0) {
        carry = block;
        continue;
      }
      await onText(block.subarray(0, lastNl + 1).toString('utf8'));
      consumedTo = pos - (block.length - (lastNl + 1));
      carry = block.subarray(lastNl + 1);
    }
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
  return consumedTo;
}

// ---------------------------------------------------------------------------
// Session state helpers
// ---------------------------------------------------------------------------

/**
 * Track `root` in the session (containment rules of the plan): a root inside a tracked one adds
 * nothing; a root containing tracked ones replaces the first of them in place (keeping its slot)
 * and removes the others; otherwise it takes the next slot, or is counted as dropped.
 * @param {import('./okf-state').OkfExternalSession} session
 * @param {string} root
 * @param {string|null} gitRoot
 * @param {Date} now
 * @returns {'tracked'|'replaced'|'known'|'dropped'}
 */
function registerRoot(session, root, gitRoot, now) {
  if (session.roots.some((r) => containsKey(r.key, root))) return 'known';
  const inner = [];
  session.roots.forEach((r, i) => {
    if (containsKey(root, r.key)) inner.push(i);
  });
  if (inner.length > 0) {
    const first = session.roots[inner[0]];
    session.roots[inner[0]] = { key: root, gitRoot, firstSeenAt: first.firstSeenAt };
    session.roots = session.roots.filter((_, i) => i === inner[0] || !inner.includes(i));
    return 'replaced';
  }
  if (session.roots.length < OKF_EXTERNAL_TRACKED_MAX) {
    session.roots.push({ key: root, gitRoot, firstSeenAt: now.toISOString() });
    return 'tracked';
  }
  const rootCmp = cmpKey(root);
  if (session.droppedKeys.some((k) => cmpKey(k) === rootCmp)) return 'known';
  if (session.droppedKeys.length < OKF_EXTERNAL_DROPPED_KEYS_MAX) session.droppedKeys.push(root);
  else session.droppedOverflow++;
  return 'dropped';
}

/**
 * Drop a folder and its ancestors from the session's walk-up cache (a recorded write of an
 * `index.md` there may have created or changed an OKF index).
 * @param {import('./okf-state').OkfExternalSession} session
 * @param {string} folderKey
 */
function invalidateFolder(session, folderKey) {
  for (let k = folderKey; k !== null; k = parentKey(k)) delete session.folders[cmpKey(k)];
}

/**
 * Keep the session's folder cache at `OKF_EXTERNAL_FOLDER_CACHE_MAX`, oldest first.
 * @param {import('./okf-state').OkfExternalSession} session
 */
function capFolderCache(session) {
  const keys = Object.keys(session.folders);
  for (let i = 0; i < keys.length - OKF_EXTERNAL_FOLDER_CACHE_MAX; i++) delete session.folders[keys[i]];
}

// ---------------------------------------------------------------------------
// One upload run
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} OkfExternalRun
 * @property {boolean} enabled
 * @property {(entries: object[], manifestV2: Map<string, *>) => Promise<void>} scan
 * @property {(sessionId: string) => Buffer} linesFor
 * @property {(sessionId: string) => void} commit
 * @property {() => void} finish
 */

/**
 * @param {{
 *   cwd: string|null,
 *   config: Record<string, *>|null,
 *   workDir: string,
 *   hookSessionId: string|null,
 *   log: (line: string) => void,
 *   loadParsers?: () => Promise<{ bash: *, powershell: * }>,
 *   home?: string,
 * }} options
 * @returns {OkfExternalRun}
 */
function createOkfExternalRun({ cwd, config, workDir, hookSessionId, log, loadParsers, home }) {
  const say = typeof log === 'function' ? log : () => {};
  const okf = config && config.okf && typeof config.okf === 'object' ? config.okf : {};
  const enabled = okf.external !== false && typeof workDir === 'string' && workDir !== '';
  /** @type {Map<string, import('./okf-state').OkfExternalSession>} */
  const sessions = new Map();
  /** @type {Set<string>} */
  const dirty = new Set();
  /** @type {Map<string, { buf: Buffer, pending: { key: string, id: string }[] }>} */
  const memo = new Map();
  let spentMs = 0;
  let parsers = null;
  let parsersTried = false;

  const baseDir = cwd || process.cwd();
  /** @type {string|null} */
  let mainRootNative = null;
  /** @type {string|null} */
  let worktreeRootNative;
  /** @type {string[]|null} */
  let projectRootKeys = null;
  const homeKey = keyOf(typeof home === 'string' ? home : os.homedir());

  function mainRoot() {
    if (mainRootNative === null) mainRootNative = getGitRoot(baseDir);
    return mainRootNative;
  }
  function worktreeRoot() {
    if (worktreeRootNative === undefined) {
      const top = git(['rev-parse', '--show-toplevel'], baseDir);
      worktreeRootNative = top ? path.normalize(top) : null;
    }
    return worktreeRootNative;
  }
  /** Both candidate roots as keys (the worktree root costs one git call, made lazily). */
  function projectRoots() {
    if (projectRootKeys === null) {
      projectRootKeys = [mainRoot(), worktreeRoot()]
        .filter((r) => typeof r === 'string' && r)
        .map((r) => keyOf(r))
        .filter((k) => k !== null);
    }
    return projectRootKeys;
  }
  /** @param {string} key @returns {boolean} inside the main checkout or the worktree */
  function isInRepo(key) {
    if (resolveRepoPath(key, [mainRoot()]) !== null) return true;
    const wt = worktreeRoot();
    return wt !== null && resolveRepoPath(key, [wt]) !== null;
  }

  /** @param {string} sessionId @returns {import('./okf-state').OkfExternalSession} */
  function sessionOf(sessionId) {
    let s = sessions.get(sessionId);
    if (!s) {
      s = readExternalSession(workDir, sessionId);
      sessions.set(sessionId, s);
    }
    return s;
  }

  function persist() {
    if (dirty.size === 0) return;
    const updates = new Map();
    for (const id of dirty) updates.set(id, sessions.get(id));
    if (!writeExternalSessions(workDir, updates)) say('okf-external: state not saved');
    dirty.clear();
  }

  async function shellParsers() {
    if (parsersTried) return parsers;
    parsersTried = true;
    try {
      const load = typeof loadParsers === 'function' ? loadParsers : () => require('./shell-parsers').loadShellParsers();
      parsers = await load();
    } catch (err) {
      say(`okf-external: shell parsers not loaded (${err && err.message ? err.message : String(err)}) — shell reads not detected`);
      parsers = null;
    }
    return parsers;
  }

  /**
   * Run the extraction over one transcript block's calls and track the roots they reach.
   * @param {string} sessionId
   * @param {{ name: string, input: Record<string, *>, cwd: string|null }[]} calls
   */
  async function observe(sessionId, calls) {
    const session = sessionOf(sessionId);
    const now = new Date();
    for (const call of calls) {
      let callParsers = { bash: null, powershell: null };
      if (isShellCall(call)) {
        if (!isPathyShellCall(call)) continue;
        const loaded = await shellParsers();
        if (!loaded) continue;
        callParsers = loaded;
      }
      let accesses;
      try {
        accesses = extractOkfAccessPaths({ name: call.name, input: call.input }, call.cwd, callParsers);
      } catch {
        continue;
      }
      for (const access of accesses) {
        const key = keyOf(access.absPath);
        if (key === null) continue;
        const isMd = /\.md$/i.test(key);
        if (!access.folder && !isMd) continue;
        if (isInRepo(key)) continue;
        const startKey = access.folder ? key : parentKey(key);
        if (startKey === null) continue;
        if (access.op === 'write' && !access.folder && /(^|\/)index\.md$/i.test(key)) {
          invalidateFolder(session, startKey);
          dirty.add(sessionId);
        }
        if (session.roots.some((r) => containsKey(r.key, startKey))) continue;
        const walk = walkUpForOkfRoot(startKey, {
          projectRoots: projectRoots(),
          home: homeKey,
          folders: session.folders,
        });
        if (walk.inspected > 0) dirty.add(sessionId);
        if (walk.root === null) continue;
        const outcome = registerRoot(session, walk.root, walk.gitRoot, now);
        if (outcome !== 'known') {
          dirty.add(sessionId);
          say(`okf-external: ${outcome === 'dropped' ? 'over the limit, counted only' : outcome} root ${walk.root}`
            + ` (session ${sessionId.slice(0, 8)}, ${walk.gitRoot ? 'git' : 'not in git'})`);
        }
      }
    }
    capFolderCache(session);
  }

  /**
   * Scan the new complete lines of every transcript in `entries` (FR-1). A transcript first seen
   * starts at 0 for the current session and at the size the upload manifest last recorded
   * otherwise (lines uploaded before this hook version are not re-read).
   * @param {object[]} entries - the run's `filesToProcess`
   * @param {Map<string, *>} manifestV2
   */
  async function scan(entries, manifestV2) {
    if (!enabled) return;
    const started = Date.now();
    try {
      for (const entry of entries) {
        if (entry.namespace !== 'claude' && entry.namespace !== 'claude-subagent') continue;
        const sessionId = typeof entry.rootSessionId === 'string' && entry.rootSessionId ? entry.rootSessionId : null;
        if (sessionId === null) continue;
        const fileKey = entry.manifestKey ?? `${entry.namespace}/${path.basename(entry.filePath)}`;
        let size;
        try {
          size = fs.statSync(entry.filePath).size;
        } catch {
          continue;
        }
        const session = sessionOf(sessionId);
        let from = session.scanned[fileKey];
        if (typeof from !== 'number') {
          const v2 = entry.isCurrentSession ? null : manifestV2 && manifestV2.get(fileKey);
          from = v2 && typeof v2.size === 'number' && v2.size <= size ? v2.size : 0;
        }
        if (from > size) from = 0; // rewritten / truncated
        if (from === size) {
          if (session.scanned[fileKey] !== size) {
            session.scanned[fileKey] = size;
            dirty.add(sessionId);
          }
          continue;
        }
        const next = await readCompleteLines(entry.filePath, from, size, async (text) => {
          const calls = toolCallsOfTranscript(text);
          if (calls.length > 0) await observe(sessionId, calls);
        });
        if (session.scanned[fileKey] !== next) {
          session.scanned[fileKey] = next;
          dirty.add(sessionId);
        }
      }
    } catch (err) {
      say(`okf-external: scan failed (${err && err.message ? err.message : String(err)})`);
    } finally {
      persist();
      spentMs += Date.now() - started;
    }
  }

  /**
   * The external lines to append to `sessionId`'s artisyn body: every tracked root whose current
   * line id differs from the last delivered one. Memoised per session for the run.
   * @param {string} sessionId
   * @returns {Buffer}
   */
  function linesFor(sessionId) {
    const empty = Buffer.alloc(0);
    if (!enabled || hookSessionId === null || typeof sessionId !== 'string') return empty;
    const hit = memo.get(sessionId);
    if (hit) return hit.buf;
    const started = Date.now();
    let result = { buf: empty, pending: [] };
    try {
      const session = sessionOf(sessionId);
      if (session.roots.length === 0 && session.droppedKeys.length === 0 && session.droppedOverflow === 0) {
        memo.set(sessionId, result);
        return empty;
      }
      const now = new Date();
      const skipDirs = [mainRoot(), worktreeRoot()].filter((r) => typeof r === 'string' && r);
      /** @type {{ key: string, line: object }[]} */
      const out = [];
      let stubs = 0;
      let excess = 0;
      session.roots.forEach((root, i) => {
        if (i < OKF_EXTERNAL_BUNDLES_MAX) {
          const built = buildOkfExternalSnapshot({
            key: root.key,
            gitRoot: root.gitRoot,
            config,
            log: say,
            cache: {
              read: () => readExternalHashCache(workDir, root.key),
              write: (cache) => writeExternalHashCache(workDir, root.key, cache),
            },
            skipDirs,
            now,
          });
          if ('unwalkable' in built) {
            say(`okf-external: ${root.key}: not sent — ${built.unwalkable}`);
            return;
          }
          if (built.line.omitted) {
            if (stubs >= OKF_EXTERNAL_STUBS_MAX) {
              excess++;
              return;
            }
            stubs++;
          }
          out.push({ key: root.key, line: built.line });
          return;
        }
        if (stubs >= OKF_EXTERNAL_STUBS_MAX) {
          excess++;
          return;
        }
        stubs++;
        out.push({ key: root.key, line: buildOkfExternalStub(root.key, 'max-bundles', undefined, now) });
      });
      const dropped = session.droppedKeys.length + session.droppedOverflow + excess;
      if (dropped > 0) {
        let last = -1;
        out.forEach((e, i) => {
          if (e.line.omitted) last = i;
        });
        if (last >= 0) {
          const e = out[last];
          out[last] = { key: e.key, line: buildOkfExternalStub(e.key, e.line.omitted, dropped, now) };
        }
        say(`okf-external: ${dropped} root(s) past the ${OKF_EXTERNAL_STUBS_MAX}-stub cap, counted only`);
      }
      const lastSent = new Map(session.roots.map((r) => [cmpKey(r.key), r.lastSentId]));
      const changed = out.filter((e) => e.line.okfExternalSnapshotId !== lastSent.get(cmpKey(e.key)));
      if (changed.length > 0) {
        result = {
          buf: Buffer.from(changed.map((e) => JSON.stringify(e.line) + '\n').join(''), 'utf8'),
          pending: changed.map((e) => ({ key: e.key, id: e.line.okfExternalSnapshotId })),
        };
      }
      say(`okf-external: session ${sessionId.slice(0, 8)}: ${session.roots.length} root(s), `
        + `${changed.length} line(s) to send, ${out.length - changed.length} unchanged`);
    } catch (err) {
      say(`okf-external: lines skipped (${err && err.message ? err.message : String(err)})`);
      result = { buf: empty, pending: [] };
    } finally {
      spentMs += Date.now() - started;
    }
    memo.set(sessionId, result);
    return result.buf;
  }

  /**
   * Record the ids `linesFor(sessionId)` produced, after the upload carrying them succeeded.
   * @param {string} sessionId
   */
  function commit(sessionId) {
    const hit = memo.get(sessionId);
    if (!hit || hit.pending.length === 0) return;
    try {
      const session = sessionOf(sessionId);
      const ids = new Map(hit.pending.map((p) => [cmpKey(p.key), p.id]));
      for (const root of session.roots) {
        const id = ids.get(cmpKey(root.key));
        if (id) root.lastSentId = id;
      }
      dirty.add(sessionId);
      persist();
      say(`okf-external: session ${sessionId.slice(0, 8)}: ${hit.pending.length} line(s) sent`);
    } catch (err) {
      say(`okf-external: state not updated (${err && err.message ? err.message : String(err)})`);
    }
    memo.set(sessionId, { buf: Buffer.alloc(0), pending: [] });
  }

  /** End of the run: save, prune unused hash cache files, log the cost over the budget. */
  function finish() {
    if (!enabled) return;
    persist();
    const pruned = pruneExternalHashCaches(workDir);
    if (pruned > 0) say(`okf-external: ${pruned} unused hash cache file(s) removed`);
    if (spentMs > OKF_DETECTION_BUDGET_MS) {
      say(`okf-external: detection took ${spentMs} ms (budget ${OKF_DETECTION_BUDGET_MS} ms)`);
    }
  }

  return { enabled, scan, linesFor, commit, finish };
}

module.exports = {
  OKF_EXTERNAL_BUNDLES_MAX,
  OKF_EXTERNAL_STUBS_MAX,
  OKF_EXTERNAL_WALK_MAX_LEVELS,
  OKF_EXTERNAL_FOLDER_CACHE_MAX,
  keyOf,
  parentKey,
  containsKey,
  walkUpForOkfRoot,
  toolCallsOfTranscript,
  registerRoot,
  createOkfExternalRun,
};
