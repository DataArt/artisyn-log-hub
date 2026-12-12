/**
 * OKF usage — matching accessed paths against EXTERNAL KB bundles (FR-9 of
 * `docs/tasks/todo/2026-12-11-okf-external-kb-bundles`). Pure: no DB, no I/O.
 *
 * An access whose absolute path `resolveRepoPath` drops (outside every repo root) is tried
 * against the bundle roots of every external snapshot bound to the tree's root session: each
 * snapshot's key and the absolute root of each of its bundles (nested OKF bases included). The
 * match is lexical with the repo-root rules (`\` → `/`, `.` / `..` resolved, case-insensitive on a
 * `/` boundary, Git Bash `/d/…` retried as `D:/…`); the DEEPEST matching root wins across
 * snapshots. The access key is `ext:<root>/<path in root>` — the root in its stored spelling, the
 * rest in the call's spelling; the root folder itself is `ext:<root>/`. Such a key can never
 * collide with a repo-relative key.
 *
 * File metadata (size, hash) of a key comes from the newest snapshot (`takenAt`) that lists it, so
 * a nested bundle bound both on its own and inside an outer root uses the newer listing.
 */
import { resolveRepoPath } from '@loghub/okf-access';

/** Prefix of every access key of an external KB file or folder. */
export const OKF_EXTERNAL_KEY_PREFIX = 'ext:';

/** `true` for an access / path key of an external KB (`ext:<root>/…`). */
export function isExternalAccessKey(key: string): boolean {
  return key.startsWith(OKF_EXTERNAL_KEY_PREFIX);
}

/** What the matcher reads from one bound `okf-external-snapshot` body. */
export interface OkfExternalSnapshotInput {
  key: string;
  takenAt?: string;
  omitted?: string;
  bundles?: readonly OkfExternalBundleInput[];
}

/** One bundle of an external snapshot body: absolute root, files relative to it. */
export interface OkfExternalBundleInput {
  root: string;
  files?: readonly OkfExternalFileInput[];
}

/** One file of an external bundle. */
export interface OkfExternalFileInput {
  path: string;
  size?: unknown;
  hash?: unknown;
}

/** Size and content hash of one external file (same shape as the in-repo snapshot file info). */
export interface OkfExternalFileInfo {
  size: number | null;
  hash: string | null;
}

/** One candidate root of the matcher. */
interface ExternalRoot {
  /** Absolute root, stored spelling (`D:/work/kb`, `/home/u/kb`). */
  root: string;
  /** The snapshot listed no files for it (a stub line): its `.md` files count as KB files. */
  filesUnknown: boolean;
}

/** Bundle roots and file metadata of every external snapshot bound to a tree root. */
export interface OkfExternalIndex {
  /** Candidate roots, deepest first. */
  roots: readonly ExternalRoot[];
  /** `ext:` file key (compare form) → size / hash. */
  files: ReadonlyMap<string, OkfExternalFileInfo>;
}

/** A matched external access. */
export interface OkfExternalMatch {
  /** `ext:<root>/<rel>` for a file, `ext:<root>/<rel>/` for a folder, `ext:<root>/` for the root. */
  key: string;
  /** `ext:<root>` — the matched root as an access-key prefix (no trailing `/`). */
  rootKey: string;
  filesUnknown: boolean;
}

/** Compare form of an `ext:` key: a drive-letter path is case-insensitive (FR-5), POSIX as is. */
export function externalAccessCompareForm(key: string): string {
  const rest = key.slice(OKF_EXTERNAL_KEY_PREFIX.length);
  return /^[A-Za-z]:\//.test(rest) ? key.toLowerCase() : key;
}

function trimRoot(root: string): string {
  return root.length > 1 && root.endsWith('/') ? root.slice(0, -1) : root;
}

function fileInfo(size: unknown, hash: unknown): OkfExternalFileInfo {
  return {
    size:
      typeof size === 'number' && Number.isFinite(size) && size >= 0
        ? size
        : null,
    hash: typeof hash === 'string' && hash !== '' ? hash : null,
  };
}

/** A path relative to its bundle root with a segment starting with `.` is not part of the bundle. */
function hasDotSegment(rel: string): boolean {
  return rel.split('/').some((seg) => seg.startsWith('.'));
}

/**
 * Builds the matcher's index from the bound external snapshot bodies; `undefined` when there are
 * none (the extraction then behaves exactly as without external bundles).
 */
export function buildOkfExternalIndex(
  snapshots: readonly OkfExternalSnapshotInput[] | undefined,
): OkfExternalIndex | undefined {
  if (snapshots === undefined || snapshots.length === 0) return undefined;
  // Newest first, so the first listing of a key / root wins.
  const ordered = [...snapshots].sort((a, b) => {
    const ta = Date.parse(a.takenAt ?? '') || 0;
    const tb = Date.parse(b.takenAt ?? '') || 0;
    return tb - ta;
  });
  const roots = new Map<string, ExternalRoot>();
  const files = new Map<string, OkfExternalFileInfo>();
  const addRoot = (root: unknown, filesUnknown: boolean): string | null => {
    if (typeof root !== 'string' || root === '') return null;
    const r = trimRoot(root);
    const cmp = externalAccessCompareForm(`${OKF_EXTERNAL_KEY_PREFIX}${r}`);
    const known = roots.get(cmp);
    if (known === undefined) roots.set(cmp, { root: r, filesUnknown });
    else if (!filesUnknown) known.filesUnknown = false;
    return r;
  };
  for (const snap of ordered) {
    const bundles: readonly OkfExternalBundleInput[] = snap.bundles ?? [];
    // A stub line (or one with no bundles) lists no files: its key's `.md` files stay KB files.
    addRoot(snap.key, snap.omitted !== undefined || bundles.length === 0);
    for (const b of bundles) {
      const root = addRoot(b.root, false);
      const bundleFiles: readonly OkfExternalFileInput[] = b.files ?? [];
      if (root === null) continue;
      for (const f of bundleFiles) {
        if (typeof f.path !== 'string' || hasDotSegment(f.path)) continue;
        const cmp = externalAccessCompareForm(
          `${OKF_EXTERNAL_KEY_PREFIX}${root}/${f.path}`,
        );
        if (!files.has(cmp)) files.set(cmp, fileInfo(f.size, f.hash));
      }
    }
  }
  if (roots.size === 0) return undefined;
  return {
    roots: [...roots.values()].sort((a, b) => b.root.length - a.root.length),
    files,
  };
}

/**
 * Matches an absolute path (outside every repo root) against the external roots; the deepest
 * matching root wins. `null` when no root contains it.
 */
export function matchExternalPath(
  absPath: string,
  folder: boolean,
  index: OkfExternalIndex,
): OkfExternalMatch | null {
  let best: { root: ExternalRoot; rel: string } | null = null;
  for (const root of index.roots) {
    const rel = resolveRepoPath(absPath, [root.root]);
    if (rel === null) continue;
    best = { root, rel };
    break; // deepest first: the first match is the deepest root
  }
  if (best === null) return null;
  // The root named as a file is not an access (same rule as the repo root).
  if (best.rel === '' && !folder) return null;
  const rootKey = `${OKF_EXTERNAL_KEY_PREFIX}${best.root.root.replace(/\/+$/, '')}`;
  const key =
    best.rel === ''
      ? `${rootKey}/`
      : folder
        ? `${rootKey}/${best.rel}/`
        : `${rootKey}/${best.rel}`;
  return { key, rootKey, filesUnknown: best.root.filesUnknown };
}

/**
 * `true` when an `ext:` file key is a KB file: an `.md` file listed by a bound external snapshot,
 * or any `.md` file under a root whose line listed no files (same rule as the extraction).
 */
export function isExternalKbPath(
  key: string,
  index: OkfExternalIndex | undefined,
): boolean {
  if (index === undefined || !isExternalAccessKey(key)) return false;
  if (key.endsWith('/') || !key.toLowerCase().endsWith('.md')) return false;
  if (externalFileInfo(index, key) !== undefined) return true;
  const match = matchExternalPath(
    key.slice(OKF_EXTERNAL_KEY_PREFIX.length),
    false,
    index,
  );
  return match !== null && match.filesUnknown;
}

/** Size / hash of an external file key, or `undefined` when no bound snapshot lists it. */
export function externalFileInfo(
  index: OkfExternalIndex | undefined,
  key: string,
): OkfExternalFileInfo | undefined {
  return index?.files.get(externalAccessCompareForm(key));
}
