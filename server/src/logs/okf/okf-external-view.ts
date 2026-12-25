/**
 * OKF usage — external KB bundles on the read side (FR-10 – FR-12 of
 * `docs/tasks/done/2026-12-11-okf-external-kb-bundles`). Pure: no DB, no I/O.
 *
 * A stored `okf-external-snapshot` body lists bundles with ABSOLUTE roots and files relative to
 * each bundle's own root. The counting module (`okf-usage-counting.ts`) works on access keys, so
 * the body is rewritten into the access-key form of the extraction (`okf-external-match.ts`):
 * bundle root `ext:<absolute root>`, index and files `ext:<absolute root>/<path in bundle>`.
 * With that form every in-repo counting rule (deepest bundle, dot-paths, folders up to the root,
 * format checks) applies unchanged, and an external key can never collide with a repo-relative
 * one. The response strips the `ext:` prefix from bundle roots again (`bundle` / `root` = the
 * absolute root), while file and folder paths keep it.
 */
import {
  externalAccessCompareForm,
  OKF_EXTERNAL_KEY_PREFIX,
} from './okf-external-match';
import { normaliseSnapshot, type OkfSnapshotBundle } from './okf-snapshot';
import type { OkfExternalOmittedReason } from './okf-usage.types';

/** One external KB root as the counting module takes it. */
export interface OkfCountingExternal {
  /** Normalised absolute root (the external key). */
  key: string;
  /** The reference snapshot's `takenAt`. */
  takenAt: string;
  /** Stub line: the hook left the files out. */
  omitted?: OkfExternalOmittedReason;
  /** The line's `droppedRoots` (roots past the hook's stub cap); 0 when absent. */
  droppedRoots: number;
  /**
   * The snapshot's bundles in access-key form (root `ext:<abs>`, paths `ext:<abs>/<rel>`). A
   * stub, or a line without bundles, has one empty bundle at its key, so reads under it still
   * count (as files not in the snapshot) and the root gets a Versions row.
   */
  bundles: OkfSnapshotBundle[];
}

const OMITTED: readonly OkfExternalOmittedReason[] = [
  'max-files',
  'max-bundles',
];

type AnyRecord = Record<string, unknown>;

/** `D:/work/kb` → `ext:D:/work/kb` (trailing `/` dropped). */
export function externalRootKey(root: string): string {
  const r = root.length > 1 ? root.replace(/\/+$/, '') : root;
  return `${OKF_EXTERNAL_KEY_PREFIX}${r}`;
}

/** `ext:D:/work/kb` → `D:/work/kb`; any other string unchanged. */
export function stripExternalPrefix(root: string): string {
  return root.startsWith(OKF_EXTERNAL_KEY_PREFIX)
    ? root.slice(OKF_EXTERNAL_KEY_PREFIX.length)
    : root;
}

/** `true` for a bundle root in access-key form (an external bundle). */
export function isExternalRoot(root: string): boolean {
  return root.startsWith(OKF_EXTERNAL_KEY_PREFIX);
}

/** Two external keys / `ext:` roots name the same folder (drive letters case-insensitive). */
export function sameExternalRoot(a: string, b: string): boolean {
  return (
    externalAccessCompareForm(externalRootKey(stripExternalPrefix(a))) ===
    externalAccessCompareForm(externalRootKey(stripExternalPrefix(b)))
  );
}

function emptyBundle(key: string): OkfSnapshotBundle {
  const root = externalRootKey(key);
  return { root, index: `${root}/index.md`, ignored: false, files: [] };
}

/**
 * A stored `okf_external_snapshots.body` → the counting form, or `null` when it has no key or
 * `takenAt` (bodies are validated at ingest; this only guards the jsonb read).
 */
export function toCountingExternal(body: unknown): OkfCountingExternal | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  const rec = body as AnyRecord;
  const key = rec['key'];
  const takenAt = rec['takenAt'];
  if (typeof key !== 'string' || key === '' || typeof takenAt !== 'string') {
    return null;
  }
  const omittedRaw = rec['omitted'];
  const omitted = OMITTED.find((o) => o === omittedRaw);
  const droppedRaw = rec['droppedRoots'];
  const droppedRoots =
    typeof droppedRaw === 'number' &&
    Number.isInteger(droppedRaw) &&
    droppedRaw > 0
      ? droppedRaw
      : 0;

  const rawBundles =
    omitted === undefined && Array.isArray(rec['bundles'])
      ? (rec['bundles'] as unknown[])
      : [];
  const rewritten = rawBundles.flatMap((b): AnyRecord[] => {
    if (b === null || typeof b !== 'object' || Array.isArray(b)) return [];
    const bundle = b as AnyRecord;
    if (
      typeof bundle['root'] !== 'string' ||
      typeof bundle['index'] !== 'string'
    ) {
      return [];
    }
    const root = externalRootKey(bundle['root']);
    const files = Array.isArray(bundle['files'])
      ? (bundle['files'] as unknown[]).flatMap((f): AnyRecord[] => {
          if (f === null || typeof f !== 'object') return [];
          const file = f as AnyRecord;
          if (typeof file['path'] !== 'string') return [];
          return [{ ...file, path: `${root}/${file['path']}` }];
        })
      : [];
    return [{ ...bundle, root, index: `${root}/${bundle['index']}`, files }];
  });
  const id = rec['okfExternalSnapshotId'];
  const normalised = normaliseSnapshot({
    okfSnapshotId: typeof id === 'string' ? id : '',
    schemaVersion: 1,
    bundles: rewritten,
  });
  const bundles = normalised?.bundles ?? [];
  return {
    key,
    takenAt,
    ...(omitted !== undefined ? { omitted } : {}),
    droppedRoots,
    bundles: bundles.length > 0 ? bundles : [emptyBundle(key)],
  };
}

/**
 * The external entry's `ignored` flag: the bundle at its key is ignored (gitignored `index.md`,
 * or a non-git folder where the hook flags everything); without such a bundle, every bundle is
 * ignored. A stub is never flagged (its tracked status is unknown).
 */
export function isExternalEntryIgnored(entry: OkfCountingExternal): boolean {
  if (entry.omitted !== undefined) return false;
  const own = entry.bundles.find((b) => sameExternalRoot(b.root, entry.key));
  if (own !== undefined) return own.ignored;
  return entry.bundles.length > 0 && entry.bundles.every((b) => b.ignored);
}

/**
 * The external bundles of the whole view, each root once: a nested bundle listed by several
 * entries (bound on its own and inside an outer root) comes from the entry with the newest
 * `takenAt`; on a tie the earlier entry wins.
 */
export function flattenExternalBundles(
  entries: readonly OkfCountingExternal[],
): OkfSnapshotBundle[] {
  const order = entries
    .map((e, i) => ({ e, i, ms: Date.parse(e.takenAt) }))
    .sort(
      (a, b) =>
        (Number.isNaN(b.ms) ? -Infinity : b.ms) -
          (Number.isNaN(a.ms) ? -Infinity : a.ms) || a.i - b.i,
    );
  const seen = new Set<string>();
  const out: OkfSnapshotBundle[] = [];
  for (const { e } of order) {
    for (const b of e.bundles) {
      const cmp = externalAccessCompareForm(b.root);
      if (seen.has(cmp)) continue;
      seen.add(cmp);
      out.push(b);
    }
  }
  return out;
}
