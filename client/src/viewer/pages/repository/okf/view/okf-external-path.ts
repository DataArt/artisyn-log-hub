/**
 * External KB bundles in the OKF view (2026-12-11 okf-external-kb-bundles). The server names an
 * external bundle by its normalised absolute root (`D:/work/kb`, `/home/u/kb`) and keys its files
 * as `ext:<absolute root>/<path in bundle>`, so they can never collide with a repo-relative path.
 * These helpers split such a key into the bundle root and the path inside it, for the
 * "external · <root>" chip + relative path shown everywhere.
 */

/** Prefix of an external access key. */
export const OKF_EXTERNAL_PATH_PREFIX = 'ext:';

/** `true` for an `ext:`-prefixed access key (a file or folder of an external KB). */
export function isOkfExternalPath(path: string): boolean {
  return path.startsWith(OKF_EXTERNAL_PATH_PREFIX);
}

/** `D:/work/kb` → `ext:D:/work/kb/` (the prefix every key inside that bundle starts with). */
export function okfExternalPrefix(root: string): string {
  const r = root.endsWith('/') ? root : `${root}/`;
  return `${OKF_EXTERNAL_PATH_PREFIX}${r}`;
}

export interface OkfExternalPathParts {
  /** Absolute bundle root (no `ext:`). */
  root: string;
  /** Path inside the bundle; `''` for the root itself. */
  rel: string;
}

/**
 * Splits an `ext:` key by the deepest of `roots` it lies under. A key under none of them (or a
 * repo-relative path) → `null`.
 */
export function splitOkfExternalPath(
  path: string,
  roots: readonly string[],
): OkfExternalPathParts | null {
  if (!isOkfExternalPath(path)) return null;
  let best: string | null = null;
  for (const root of roots) {
    const prefix = okfExternalPrefix(root);
    const isRoot = `${path}/` === prefix || path === prefix;
    if (!isRoot && !path.startsWith(prefix)) continue;
    if (best === null || root.length > best.length) best = root;
  }
  if (best === null) return null;
  const prefix = okfExternalPrefix(best);
  return {
    root: best,
    rel: path.length > prefix.length ? path.slice(prefix.length) : '',
  };
}

/**
 * The external bundle (`externalBundles` item) an absolute bundle root belongs to: the one with
 * that key, or the deepest key above it (a nested bundle). `null` when none.
 */
export function okfExternalOwner<T extends { key: string }>(
  root: string,
  bundles: readonly T[],
): T | null {
  let best: T | null = null;
  for (const b of bundles) {
    const under =
      root === b.key ||
      root.startsWith(b.key.endsWith('/') ? b.key : `${b.key}/`);
    if (under && (best === null || b.key.length > best.key.length)) best = b;
  }
  return best;
}

/** Plain-text form of a KB path: `external · <root>/<rel>` for an external one, else the path. */
export function okfPathText(path: string, roots: readonly string[]): string {
  const parts = splitOkfExternalPath(path, roots);
  if (parts === null) return path;
  return `external · ${okfExternalPrefix(parts.root).slice(OKF_EXTERNAL_PATH_PREFIX.length)}${parts.rel}`;
}
