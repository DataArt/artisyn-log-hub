/**
 * Path helpers of the OKF access extraction, shared by the server and the hook.
 *
 * Pure string work: no filesystem, no Node APIs. A transcript records whatever spelling the tool
 * call used (`D:\a\repo\x.md`, `/d/a/repo/x.md`, `/home/u/repo/x.md`), so every rule here is
 * lexical: `\` → `/`, `.` / `..` resolved without touching the disk, roots matched
 * case-insensitively on a `/` boundary.
 *
 * Rules pinned by `docs/knowledgebase/algorithms/okf-access-extraction.md` (repo-root resolution)
 * and `docs/knowledgebase/algorithms/okf-snapshot.md` (external KB key).
 */

/** Backslashes to forward slashes; nothing else is rewritten. */
export function toPosix(value: string): string {
  return value.replace(/\\/g, '/');
}

/** Slash-normalise a candidate root and drop its trailing slash. */
function normaliseRoot(root: string): string {
  const posix = toPosix(root).trim();
  // A bare `/` (or `C:/`) has nothing to strip beyond the separator itself.
  return posix.length > 1 && posix.endsWith('/')
    ? posix.slice(0, -1)
    : posix === '/'
      ? ''
      : posix;
}

/**
 * Strip the **longest** candidate root that matches on a `/` boundary.
 *
 * Longest-match is what makes linked worktrees work: `getGitRoot()` resolves via
 * `--git-common-dir` and therefore returns the *primary* checkout's root, so a session
 * run inside a worktree uploads both roots and the deeper one has to win. The `/`
 * boundary is what keeps root `…/repo` from swallowing `…/repoX/file.ts`.
 */
export function stripLongestRoot(
  posixPath: string,
  roots: readonly string[],
): string | null {
  const lowerPath = posixPath.toLowerCase();
  let bestRootLength = -1;
  let best: string | null = null;
  for (const root of roots) {
    const prefix = `${root.toLowerCase()}/`;
    if (!lowerPath.startsWith(prefix)) continue;
    const rest = posixPath.slice(prefix.length);
    if (rest.length === 0) continue; // the root directory itself, not a file
    if (root.length > bestRootLength) {
      bestRootLength = root.length;
      best = rest;
    }
  }
  return best;
}

/** Drop `./` segments and empty segments left by `//` or a leading slash. */
export function cleanSegments(relPath: string): string[] {
  return relPath.split('/').filter((seg) => seg.length > 0 && seg !== '.');
}

/**
 * The candidate roots that can actually be stripped: slash-normalised, trailing slash
 * dropped, and empty / bare-`/` / non-string entries removed. An empty result means the
 * repo root is unknown.
 */
export function usableRepoRoots(
  candidateRoots: readonly (string | null | undefined)[] | null | undefined,
): string[] {
  return (candidateRoots ?? [])
    .map((root) => (typeof root === 'string' ? normaliseRoot(root) : ''))
    .filter((root) => root.length > 0);
}

/**
 * Strip the longest matching candidate root from a raw path and return the repo-relative
 * remainder in its **original case**, or `null` when nothing matched.
 *
 * Backslashes become `/`, roots are slash-normalised with empties dropped, matching is
 * case-insensitive on a `/` boundary, the longest root wins, and empty / `.` segments are
 * dropped. `null` covers: no usable root, a path outside every root, and the root directory
 * itself (no segments left).
 */
export function stripRepoRootPreservingCase(
  rawPath: string,
  candidateRoots: readonly (string | null | undefined)[],
): string | null {
  const roots = usableRepoRoots(candidateRoots);
  if (roots.length === 0) return null;

  const stripped = stripLongestRoot(toPosix(rawPath ?? ''), roots);
  if (stripped === null) return null;

  const segments = cleanSegments(stripped);
  return segments.length === 0 ? null : segments.join('/');
}

/** `/d/x/…` (Git Bash / MSYS spelling of a Windows drive path) → `D:/x/…`; anything else → null. */
export function msysToWindows(posixPath: string): string | null {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(posixPath);
  return m ? `${m[1].toUpperCase()}:${m[2] ?? '/'}` : null;
}

/** Resolve `.` / `..` segments of a slash-normalised absolute path (no filesystem access). */
export function collapseDots(posixPath: string): string {
  const leadingSlash = posixPath.startsWith('/');
  const out: string[] = [];
  for (const seg of posixPath.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      // Never climb above a drive letter (`D:`) or the filesystem root.
      if (out.length > 0 && !/^[a-zA-Z]:$/.test(out[out.length - 1])) out.pop();
      continue;
    }
    out.push(seg);
  }
  return (leadingSlash ? '/' : '') + out.join('/');
}

/**
 * Collapse a **repo-relative** path (OKF v0.3 pointer resolution, DD-P1): split on `/`, drop
 * empty and `.` segments, `..` pops the previous segment. Returns `null` when a `..` would climb
 * above the repo root, `''` for the repo root itself, and the joined path otherwise (no leading or
 * trailing slash, original case).
 */
export function collapseRepoRelative(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

/**
 * Repo-relative path of an **absolute** path, in its original case, or `null` (OKF usage, FR-2).
 *
 * Backslashes become `/`, `.` / `..` segments are resolved, then the longest matching candidate
 * root is stripped with the {@link stripRepoRootPreservingCase} rules (case-insensitive, `/`
 * boundary). A Git Bash spelling `/d/repo/…` is retried as `D:/repo/…` when it matches no root.
 *
 * Returns `''` for the repo root itself (so a caller can key the root folder), the relative path
 * without leading or trailing slash otherwise, and `null` when the session has no usable root or
 * the path is outside every root — nothing is stored then.
 */
export function resolveRepoPath(
  absPath: string,
  candidateRoots: readonly (string | null | undefined)[] | null | undefined,
): string | null {
  const roots = usableRepoRoots(candidateRoots);
  if (roots.length === 0 || typeof absPath !== 'string') return null;

  const tryOne = (posixPath: string): string | null => {
    const trimmed =
      posixPath.length > 1 && posixPath.endsWith('/')
        ? posixPath.slice(0, -1)
        : posixPath;
    const lower = trimmed.toLowerCase();
    if (roots.some((root) => root.toLowerCase() === lower)) return '';
    return stripRepoRootPreservingCase(trimmed, roots);
  };

  const collapsed = collapseDots(toPosix(absPath.trim()));
  const direct = tryOne(collapsed);
  if (direct !== null) return direct;
  const windows = msysToWindows(collapsed);
  return windows === null ? null : tryOne(windows);
}

function isAbsolutePosix(p: string): boolean {
  return p.startsWith('/') || /^[a-zA-Z]:(\/|$)/.test(p);
}

/**
 * Absolute spelling of `p` against the base directories (DD-5): an absolute `p` is kept, a
 * relative one is joined onto the first base, which itself may be relative to the next. `~` paths
 * and relative paths without an absolute base cannot be resolved (`null`).
 */
export function toAbsolute(
  p: string,
  ...bases: (string | null | undefined)[]
): string | null {
  let current = toPosix(p.trim());
  if (current.startsWith('~')) return null;
  for (const base of bases) {
    if (isAbsolutePosix(current)) return current;
    if (base === null || base === undefined || base === '') continue;
    const b = toPosix(base.trim());
    if (b.startsWith('~')) return null;
    current = current === '' ? b : `${b.replace(/\/+$/, '')}/${current}`;
  }
  return isAbsolutePosix(current) ? current : null;
}

function lastSegment(p: string): string {
  const parts = p.split('/').filter((s) => s.length > 0);
  return parts.length === 0 ? '' : parts[parts.length - 1];
}

/** A name with an extension (`a.md`, `x.test.ts`); a dot-folder such as `.claude` has none. */
export function hasExtension(p: string): boolean {
  return /^.+\.[^.]+$/.test(lastSegment(p));
}

/** Static leading segments of a glob pattern (before the first segment with a glob char). */
export function globStaticPrefix(pattern: string): string {
  const segs = toPosix(pattern).split('/');
  const out: string[] = [];
  for (const seg of segs) {
    if (/[*?[\]{}]/.test(seg)) {
      return out.length === 1 && out[0] === '' ? '/' : out.join('/');
    }
    out.push(seg);
  }
  // No glob char at all: the pattern names one file — its folder is listed.
  out.pop();
  return out.length === 1 && out[0] === '' ? '/' : out.join('/');
}

export interface NormaliseExternalKeyOptions {
  /**
   * Read a `/d/…` path as the Git Bash / MSYS spelling of `D:/…`. Default `true`; the hook passes
   * `false` on a non-Windows machine (where `/d/…` is a real POSIX folder), and a check of an
   * already normalised key passes `false` to judge the shape only.
   */
  msys?: boolean;
}

/**
 * Key of an external KB root (FR-5): its absolute path, normalised lexically (no `realpath`, so
 * it matches the spelling the agent used).
 *
 * `\` → `/`; a `\\?\` prefix is dropped; `/d/…` → `D:/…` (unless `msys: false`); the drive letter
 * is upper-cased; `.` / `..` and empty segments are resolved; no trailing slash (a drive root stays
 * `D:/`, the POSIX root `/`). `~` paths, relative paths, drive-relative paths (`D:x`, `D:`), UNC
 * paths and empty input give `null`.
 */
export function normaliseExternalKey(
  path: string,
  options: NormaliseExternalKeyOptions = {},
): string | null {
  if (typeof path !== 'string') return null;
  let p = toPosix(path.trim());
  if (p.startsWith('//?/')) p = p.slice(4);
  if (p === '' || p.startsWith('~') || p.startsWith('//')) return null;
  if (options.msys !== false) {
    const windows = msysToWindows(p);
    if (windows !== null) p = windows;
  }
  const drive = /^([a-zA-Z]):(.*)$/.exec(p);
  if (drive !== null) {
    if (!drive[2].startsWith('/')) return null;
    return `${drive[1].toUpperCase()}:${collapseDots(drive[2])}`;
  }
  if (!p.startsWith('/')) return null;
  return collapseDots(p);
}
