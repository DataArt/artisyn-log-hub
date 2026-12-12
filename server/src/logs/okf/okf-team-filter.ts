/**
 * OKF usage — the team fail-closed filter, applied before counting on both routes
 * (`okf-usage-counting.ts`). Pure, no DB, no I/O.
 */
import { isExternalAccessKey } from './okf-external-match';
import type { OkfCountingExternal } from './okf-external-view';
import { isFolderKey, isUnderPrefix, type OkfUsageRow } from './okf-paths';
import type { OkfSnapshotBody, OkfSnapshotBundle } from './okf-snapshot';

/** One root tree as the team filter sees it: its own snapshot and per-node rows. */
export interface OkfTeamFilterTree {
  /** The tree's own bound snapshot; null = none. */
  snapshot: OkfSnapshotBody | null;
  nodes: { rows: OkfUsageRow[] }[];
}

/** Files flagged ignored (by themselves or through their bundle's `index.md`) in any body. */
function ignoredPathsOf(
  bundleLists: readonly (readonly OkfSnapshotBundle[])[],
) {
  const ignored = new Set<string>();
  for (const bundles of bundleLists) {
    for (const b of bundles) {
      if (b.ignored) ignored.add(b.index);
      for (const f of b.files) {
        if (f.ignored || b.ignored) ignored.add(f.path);
      }
    }
  }
  return ignored;
}

/** Files of one snapshot a team viewer may see: listed, not ignored anywhere. */
function teamVisibleFiles(
  snapshot: OkfSnapshotBody,
  ignoredAnywhere: ReadonlySet<string>,
): Set<string> {
  const visible = new Set<string>();
  for (const b of snapshot.bundles) {
    if (b.ignored) continue;
    for (const f of b.files) {
      if (!f.ignored && !ignoredAnywhere.has(f.path)) visible.add(f.path);
    }
  }
  return visible;
}

/** A file / folder row is visible when its path is a visible file / a visible file lies under it. */
function keepByVisible(
  visible: ReadonlySet<string>,
): (pathKey: string) => boolean {
  const visibleList = [...visible];
  return (pathKey: string): boolean => {
    if (!isFolderKey(pathKey)) return visible.has(pathKey);
    const prefix = pathKey === '/' ? '' : pathKey;
    return visibleList.some((p) => isUnderPrefix(p, prefix));
  };
}

/**
 * FR-12: the external roots a team viewer may see — never a stub (its tracked status is unknown);
 * ignored bundles dropped (a non-git folder flags every file and index ignored); ignored files
 * removed; a root with no bundle left is hidden completely. `droppedRoots` is cleared.
 */
function teamExternal(
  external: readonly OkfCountingExternal[],
  ignoredAnywhere: ReadonlySet<string>,
): OkfCountingExternal[] {
  return external
    .filter((e) => e.omitted === undefined)
    .map((e) => ({
      ...e,
      droppedRoots: 0,
      bundles: e.bundles
        .filter((b) => !b.ignored)
        .map((b) => ({
          ...b,
          files: b.files.filter(
            (f) => !f.ignored && !ignoredAnywhere.has(f.path),
          ),
        })),
    }))
    .filter((e) => e.bundles.length > 0);
}

/**
 * Fail closed. In a team view a path is kept only when the accessing root's own snapshot lists it
 * `ignored: false` and no contributing snapshot (any tree's own, or the reference bundles passed
 * in) lists it ignored; a folder row is kept only when its own snapshot lists a visible file under
 * it. A snapshot-less tree contributes no in-repo rows. Bundles flagged ignored are dropped, and
 * every ignored file leaves the remaining bundles' file lists.
 *
 * External KB rows (`ext:` keys) are checked against the external reference snapshots passed in
 * (one per key — a tree can only have `ext:` rows for keys bound to it): kept only when a
 * team-visible external file is that path / lies under that folder. Stub, ignored and non-git
 * external roots leave no trace (FR-12).
 */
export function applyOkfTeamFilter<T extends OkfTeamFilterTree>(
  trees: readonly T[],
  bundles: readonly OkfSnapshotBundle[] | null,
  external: readonly OkfCountingExternal[] = [],
): {
  trees: T[];
  bundles: OkfSnapshotBundle[] | null;
  external: OkfCountingExternal[];
} {
  const bundleLists: OkfSnapshotBundle[][] = trees
    .map((t) => t.snapshot?.bundles ?? null)
    .filter((b): b is OkfSnapshotBundle[] => b !== null);
  if (bundles !== null) bundleLists.push([...bundles]);
  for (const e of external) bundleLists.push(e.bundles);
  const ignoredAnywhere = ignoredPathsOf(bundleLists);

  const filteredExternal = teamExternal(external, ignoredAnywhere);
  const extVisible = new Set<string>();
  for (const e of filteredExternal) {
    for (const b of e.bundles) for (const f of b.files) extVisible.add(f.path);
  }
  const keepExternal = keepByVisible(extVisible);

  const filteredTrees = trees.map((tree) => {
    const keepInRepo =
      tree.snapshot === null
        ? () => false
        : keepByVisible(teamVisibleFiles(tree.snapshot, ignoredAnywhere));
    const keep = (pathKey: string): boolean =>
      isExternalAccessKey(pathKey)
        ? keepExternal(pathKey)
        : keepInRepo(pathKey);
    return {
      ...tree,
      nodes: tree.nodes.map((n) => ({
        ...n,
        rows: n.rows.filter((r) => keep(r.pathKey)),
      })),
    };
  });

  const filteredBundles =
    bundles === null
      ? null
      : bundles
          .filter((b) => !b.ignored)
          .map((b) => ({
            ...b,
            files: b.files.filter(
              (f) => !f.ignored && !ignoredAnywhere.has(f.path),
            ),
          }));

  return {
    trees: filteredTrees,
    bundles: filteredBundles,
    external: filteredExternal,
  };
}
