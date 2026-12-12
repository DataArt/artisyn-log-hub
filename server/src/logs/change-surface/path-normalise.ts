/**
 * Change surface — path normalisation and row identity.
 *
 * A transcript records whatever spelling the tool call used: `D:\a\repo\src\X.ts` from
 * a Windows session, `/home/u/repo/src/x.ts` from a container, `~/.claude/settings.json`
 * for a file that is not in the repo at all. Every change-surface number is computed
 * over *logical* paths, so all of that has to collapse to one identity first.
 *
 * The root rules here are shared with `session_file_stats`' Read-path categories:
 * `normaliseReadPath()` in `claude-extractor.ts` strips a known root through
 * {@link stripRepoRootPreservingCase}, and keeps a path outside every root absolute.
 * Only when no root was ever learned does it fall back to `normaliseFilePath()` /
 * `KNOWN_TOP_LEVEL_DIRS`, which guesses a repo-relative path from a known-directory
 * list. Change surface itself never guesses — it strips a repo root it was actually
 * told about, and honestly reports everything else as out-of-repo.
 *
 * The root-matching and lexical path helpers live in `@loghub/okf-access` (shared with the hook)
 * and are re-exported here, so they have exactly one definition.
 */
import {
  cleanSegments,
  stripLongestRoot,
  toPosix,
  usableRepoRoots,
} from '@loghub/okf-access';

export {
  collapseDots,
  collapseRepoRelative,
  msysToWindows,
  resolveRepoPath,
  stripRepoRootPreservingCase,
  usableRepoRoots,
} from '@loghub/okf-access';

/**
 * Hard cap on the two `varchar(1024)` columns (`path_key`, `raw_path`).
 *
 * `(session_id, path_key)` carries a btree unique index, and Postgres refuses an index
 * row larger than 2704 bytes — so the key has to be bounded before it reaches the
 * index, not after.
 */
export const CHANGED_PATH_MAX_LENGTH = 1024;

/** Truncate a stored path value to {@link CHANGED_PATH_MAX_LENGTH} characters. */
export function truncateChangedPath(value: string): string {
  return value.length > CHANGED_PATH_MAX_LENGTH
    ? value.slice(0, CHANGED_PATH_MAX_LENGTH)
    : value;
}

/** What {@link normaliseChangedPath} yields for one raw path. */
export interface NormalisedChangedPath {
  /**
   * The row identity — `NOT NULL` by construction. Equals `relPathKey` when the path
   * normalised, and the slash-normalised, case-folded raw path otherwise, so two
   * spellings of one logical file can never become two rows (and never double-count
   * their lines, which would break the `sum(leaf +) === root +` identity).
   */
  pathKey: string;
  /** Repo-relative path in its **original case** — this is what gets displayed. */
  relPath: string | null;
  /** Case-folded `relPath` — identity and `GROUP BY`, never display. */
  relPathKey: string | null;
  /** Display folder; `'.'` for a file sitting directly at the repo root. */
  folder: string | null;
  /** Case-folded `folder`. */
  folderKey: string | null;
  /** Case-folded first segment; `'.'` for a repo-root file. */
  topModuleKey: string | null;
  /** Segment count of `folder` (`0` for `'.'`). */
  depth: number | null;
  /**
   * `true` only when a repo root **was** known and the path sits outside all of them.
   * With no known root nothing can be decided, so this stays `false` and the caller
   * leaves `cs_computed_at` `NULL` — "no data", never a fabricated `0`.
   */
  outsideRepo: boolean;
}

/** The un-normalisable outcome, shared by the two "nothing to strip" branches. */
function unnormalised(
  posixPath: string,
  outsideRepo: boolean,
): NormalisedChangedPath {
  return {
    pathKey: truncateChangedPath(posixPath.toLowerCase()),
    relPath: null,
    relPathKey: null,
    folder: null,
    folderKey: null,
    topModuleKey: null,
    depth: null,
    outsideRepo,
  };
}

/**
 * Normalise one raw changed path against the session's candidate repo roots.
 *
 * `candidateRoots` is an array because a session inside a linked worktree has two
 * legitimate roots (see {@link stripLongestRoot}); passing a single root is just the
 * one-element case. Passing none — the repo root was never learned, because the
 * artisyn log has not arrived or predates the hook that uploads it — returns the
 * unnormalised shape with `outsideRepo: false`, which is the caller's signal to leave
 * the session un-computed rather than to report zeroes.
 *
 * The raw path is matched at full length and only the *outputs* are truncated, so a
 * very long path still resolves against its root correctly.
 */
export function normaliseChangedPath(
  rawPath: string,
  candidateRoots?: readonly (string | null | undefined)[] | null,
): NormalisedChangedPath {
  const posixPath = toPosix(rawPath ?? '');

  const roots = usableRepoRoots(candidateRoots);

  // No root was ever learned: `outsideRepo` would be a guess, so we do not make one.
  if (roots.length === 0) return unnormalised(posixPath, false);

  const stripped = stripLongestRoot(posixPath, roots);
  if (stripped === null) return unnormalised(posixPath, true);

  const segments = cleanSegments(stripped);
  if (segments.length === 0) return unnormalised(posixPath, true);

  const relPath = segments.join('/');
  const folderSegments = segments.slice(0, -1);
  const folder = folderSegments.length === 0 ? '.' : folderSegments.join('/');
  const folderKey = folder.toLowerCase();
  const relPathKey = relPath.toLowerCase();

  return {
    pathKey: truncateChangedPath(relPathKey),
    relPath,
    relPathKey,
    folder,
    folderKey,
    topModuleKey: folderSegments.length === 0 ? '.' : folderKey.split('/')[0],
    depth: folderSegments.length,
    outsideRepo: false,
  };
}
