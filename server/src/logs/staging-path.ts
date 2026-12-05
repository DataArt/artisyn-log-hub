import * as path from 'path';

/**
 * Staged upload paths (public-deploy hardening, FR-9).
 *
 * New staged files live in a per-user subdirectory of the staging dir (`u<userId>/<name>`).
 * Files staged by an older server version sit flat in the staging dir and are still read,
 * listed and unlinked there until they drain (`userId = null`, the legacy branch). Nothing is
 * ever moved or rewritten.
 *
 * Every staging read, write, list and unlink resolves its path here. A name with a path
 * separator, a `..` segment, a control character or anything else outside the staged-name
 * alphabet, and any result that resolves outside the staging dir, throws.
 */

/** Staged file names the server generates: `<millis>-<uuid>.raw`, `<uuid>.raw`, `<uuid>.chunkN`. */
const STAGED_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;

/** Thrown when a staged path would leave the staging dir. */
export class StagingPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StagingPathError';
  }
}

/** The per-user staging subdirectory name, `u<userId>`. */
export function userStagingDirName(userId: number): string {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new StagingPathError(`Invalid staging user id: ${String(userId)}`);
  }
  return `u${userId}`;
}

/** `child` is `root` itself or strictly inside it. */
function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The containment-checked path of a staged file, or of the user's staging dir when `name` is
 * omitted. `userId = null` resolves the legacy flat location.
 */
export function resolveStagingPath(
  stagingDir: string,
  userId: number | null,
  name?: string,
): string {
  const root = path.resolve(stagingDir);
  const dir =
    userId === null ? root : path.resolve(root, userStagingDirName(userId));
  if (name === undefined) {
    if (!isInside(root, dir)) {
      throw new StagingPathError('Staging dir escapes the staging root');
    }
    return dir;
  }
  if (!STAGED_NAME_RE.test(name) || name.includes('..')) {
    throw new StagingPathError(
      `Invalid staged file name: ${JSON.stringify(name.slice(0, 100))}`,
    );
  }
  const full = path.resolve(dir, name);
  if (!isInside(dir, full) || full === dir || !isInside(root, full)) {
    throw new StagingPathError(
      `Staged file path escapes the staging dir: ${JSON.stringify(name.slice(0, 100))}`,
    );
  }
  return full;
}
