// External OKF snapshots (plan of docs/tasks/done/2026-12-11-okf-external-kb-bundles, FR-8 /
// FR-8a): the hook's inventory of an OKF knowledge base that lives OUTSIDE the session
// repository, uploaded as one `okf-external-snapshot` artisyn line per external root (on the
// session's first upload that sees the root and whenever its content id changes). Like the
// in-repo `okf-snapshot` (`okf-snapshot.ts`) the server never recomputes the hook's id; it
// validates the line's shape, stores the body verbatim per (owning user, id) in
// `okf_external_snapshots` and binds the tree's ROOT session per bundle key in
// `session_okf_external_bundles`. The binding is grow-only and the latest upload wins per key;
// a replaced snapshot row is deleted in the same transaction when no binding points to it.
import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { normaliseExternalKey } from '@loghub/okf-access';
import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';
import {
  okfExternalSnapshots,
  sessionOkfExternalBundles,
} from '../../database/schema/index';
import type { LineSource } from '../body-blocks/line-source';
import { OKF_PATH_MAX_CHARS } from './okf-constants';
import {
  OKF_SNAPSHOT_ID_RE,
  OKF_SNAPSHOT_MAX_BYTES,
  type OkfSnapshotBundle,
} from './okf-snapshot';

const logger = new Logger('OkfExternalSnapshot');

type AnyRecord = Record<string, unknown>;

/** The artisyn line type of an external OKF snapshot. */
export const OKF_EXTERNAL_SNAPSHOT_LINE_TYPE = 'okf-external-snapshot';

/**
 * Breakage guard (FR-8a): external keys bound per root session. Far above the hook's own
 * `OKF_EXTERNAL_BUNDLES_MAX` (10) + `OKF_EXTERNAL_STUBS_MAX` (50). Hitting it is logged and
 * SHOWN ("show, don't limit"): the first key past the guard is bound as one server-made stub
 * (`omitted: 'max-bundles'`, no files) whose `droppedRoots` counts every further key, so the
 * tabs show it as a left-out KB plus "+N external KBs not tracked" like the hook's own caps.
 */
export const OKF_EXTERNAL_KEYS_PER_SESSION_MAX = 200;

/**
 * Body field that marks the server-made guard stub of {@link OKF_EXTERNAL_KEYS_PER_SESSION_MAX}:
 * the further keys (compare form) it has counted, so a key sent again is not counted twice. At
 * most {@link OKF_EXTERNAL_GUARD_KEYS_LIST_MAX} are listed; past that every key not listed counts.
 */
export const OKF_EXTERNAL_GUARD_KEYS_FIELD = 'serverGuardDroppedKeys';
export const OKF_EXTERNAL_GUARD_KEYS_LIST_MAX = 1000;

/** Allowed stub reasons of a line whose files were left out. */
export const OKF_EXTERNAL_OMITTED_VALUES = [
  'max-files',
  'max-bundles',
] as const;
export type OkfExternalOmitted = (typeof OKF_EXTERNAL_OMITTED_VALUES)[number];

/**
 * The `okf-external-snapshot` line minus its `type` — what `okf_external_snapshots.body`
 * stores verbatim. `bundles[].root` is absolute (the key for the outermost bundle);
 * `index` / `files[].path` are relative to that bundle's own root.
 */
export interface OkfExternalSnapshotBody {
  okfExternalSnapshotId: string;
  schemaVersion: number;
  key: string;
  takenAt: string;
  omitted?: OkfExternalOmitted;
  droppedRoots?: number;
  bundles: OkfSnapshotBundle[];
}

/**
 * The form two external keys / absolute paths are compared in: a drive-letter path (Windows)
 * is compared case-insensitively (FR-5), a POSIX path as is.
 */
export function externalKeyCompareForm(key: string): string {
  return /^[A-Za-z]:\//.test(key) ? key.toLowerCase() : key;
}

/**
 * FR-8a: `key` is already a normalised absolute path (FR-5) — `/` separators, upper-case drive
 * letter, no trailing slash, no `.` / `..` segments — of at most `OKF_PATH_MAX_CHARS`.
 */
export function isNormalisedExternalKey(key: unknown): key is string {
  if (typeof key !== 'string' || key === '') return false;
  if (key.length > OKF_PATH_MAX_CHARS) return false;
  return normaliseExternalKey(key, { msys: false }) === key;
}

/** A path relative to a bundle root that stays inside it (no absolute form, no `..`). */
function isContainedRelativePath(p: unknown): p is string {
  if (typeof p !== 'string' || p === '') return false;
  if (p.length > OKF_PATH_MAX_CHARS) return false;
  if (p.startsWith('/') || p.includes('\\') || /^[A-Za-z]:/.test(p)) {
    return false;
  }
  return p.split('/').every((seg) => seg !== '..' && seg !== '.');
}

/** `root` is `key` itself or a folder under it (compare form). */
function isRootUnderKey(root: unknown, key: string): boolean {
  if (!isNormalisedExternalKey(root)) return false;
  const r = externalKeyCompareForm(root);
  const k = externalKeyCompareForm(key);
  if (r === k) return true;
  return r.startsWith(k.endsWith('/') ? k : `${k}/`);
}

/** Why a bundle of an external line is invalid, or `null` when it is fine. */
function bundleProblem(b: unknown, key: string): string | null {
  if (b === null || typeof b !== 'object' || Array.isArray(b)) {
    return 'a bundle is not an object';
  }
  const rec = b as AnyRecord;
  if (!isRootUnderKey(rec['root'], key)) {
    return 'a bundle root is not a normalised path at or under the key';
  }
  if (!isContainedRelativePath(rec['index'])) {
    return 'a bundle index is not a path inside its root';
  }
  if (!Array.isArray(rec['files'])) return 'a bundle has no files array';
  for (const f of rec['files'] as unknown[]) {
    if (f === null || typeof f !== 'object') return 'a file is not an object';
    if (!isContainedRelativePath((f as AnyRecord)['path'])) {
      return 'a file path is not relative or escapes its bundle root';
    }
  }
  return null;
}

/**
 * Validates one `okf-external-snapshot` line (FR-8a). Returns the body to store, or the reason
 * it is rejected.
 */
function validateExternalLine(
  rec: AnyRecord,
): { body: OkfExternalSnapshotBody } | { reason: string } {
  const id = rec['okfExternalSnapshotId'];
  if (typeof id !== 'string' || !OKF_SNAPSHOT_ID_RE.test(id)) {
    return { reason: 'okfExternalSnapshotId is not a 64-char hex string' };
  }
  if (rec['schemaVersion'] !== 1) {
    return {
      reason: `unsupported schemaVersion ${JSON.stringify(rec['schemaVersion'])}`,
    };
  }
  const key = rec['key'];
  if (!isNormalisedExternalKey(key)) {
    return { reason: 'key is not a normalised absolute path' };
  }
  const takenAt = rec['takenAt'];
  if (typeof takenAt !== 'string' || isNaN(Date.parse(takenAt))) {
    return { reason: 'takenAt is not a timestamp' };
  }
  const omitted = rec['omitted'];
  if (
    omitted !== undefined &&
    !(OKF_EXTERNAL_OMITTED_VALUES as readonly unknown[]).includes(omitted)
  ) {
    return { reason: `omitted ${JSON.stringify(omitted)} is not allowed` };
  }
  const dropped = rec['droppedRoots'];
  if (
    dropped !== undefined &&
    !(typeof dropped === 'number' && Number.isInteger(dropped) && dropped >= 0)
  ) {
    return { reason: 'droppedRoots is not a non-negative integer' };
  }
  const bundles = rec['bundles'];
  if (!Array.isArray(bundles)) return { reason: 'bundles must be an array' };
  for (const b of bundles as unknown[]) {
    const problem = bundleProblem(b, key);
    if (problem !== null) return { reason: problem };
  }

  const body: AnyRecord = { ...rec };
  delete body['type'];
  const serializedBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
  if (serializedBytes > OKF_SNAPSHOT_MAX_BYTES) {
    return {
      reason: `body is ${serializedBytes} bytes, over the ${OKF_SNAPSHOT_MAX_BYTES} limit`,
    };
  }
  return { body: body as unknown as OkfExternalSnapshotBody };
}

/**
 * Extracts and validates the `okf-external-snapshot` lines of an artisyn upload (FR-8a). An
 * invalid line is skipped and logged; the rest of the upload is unaffected. Several valid lines
 * for one key (compare form) collapse to the LAST one — the latest snapshot of that key.
 * Result order: first appearance of each key.
 */
export function extractOkfExternalSnapshots(
  lines: LineSource,
): OkfExternalSnapshotBody[] {
  const byKey = new Map<string, OkfExternalSnapshotBody>();
  for (const line of lines.only([OKF_EXTERNAL_SNAPSHOT_LINE_TYPE])) {
    const rec = line as AnyRecord;
    if (rec === null || rec['type'] !== OKF_EXTERNAL_SNAPSHOT_LINE_TYPE) {
      continue;
    }
    const result = validateExternalLine(rec);
    if ('reason' in result) {
      const id = rec['okfExternalSnapshotId'];
      const idHint = typeof id === 'string' ? ` ${id.slice(0, 12)}` : '';
      logger.warn(
        `okf-external-snapshot line${idHint} rejected: ${result.reason}`,
      );
      continue;
    }
    byKey.set(externalKeyCompareForm(result.body.key), result.body);
  }
  return [...byKey.values()];
}

/** Number of files over all bundles of an external body. */
function countFiles(body: OkfExternalSnapshotBody): number {
  return body.bundles.reduce(
    (n, b) => n + (Array.isArray(b.files) ? b.files.length : 0),
    0,
  );
}

/** Stores one external snapshot body verbatim (`ON CONFLICT (user_id, id) DO NOTHING`). */
async function storeOkfExternalSnapshot(
  tx: DrizzleDb,
  userId: number,
  body: OkfExternalSnapshotBody,
): Promise<void> {
  await tx
    .insert(okfExternalSnapshots)
    .values({
      userId,
      id: body.okfExternalSnapshotId,
      bundleKey: body.key,
      takenAt: new Date(body.takenAt),
      fileCount: countFiles(body),
      omitted: body.omitted ?? null,
      body,
    })
    .onConflictDoNothing({
      target: [okfExternalSnapshots.userId, okfExternalSnapshots.id],
    });
}

/**
 * Deletes the external snapshot row (`userId`, `snapshotId`) when no binding points to it any
 * more — the replace step of FR-8, scoped to the owner and the old id.
 */
async function deleteExternalSnapshotIfUnreferenced(
  tx: DrizzleDb,
  userId: number,
  snapshotId: string,
): Promise<void> {
  await tx.execute(
    sql`DELETE FROM okf_external_snapshots oes
        WHERE oes.user_id = ${userId}
          AND oes.id = ${snapshotId}
          AND NOT EXISTS (
            SELECT 1 FROM session_okf_external_bundles b
            WHERE b.user_id = oes.user_id AND b.snapshot_id = oes.id
          )`,
  );
}

/** The guard stub's state: its binding and the further keys it has counted. */
interface GuardStub {
  bundleKey: string;
  userId: number;
  snapshotId: string;
  /** Further keys (compare form) already counted, at most `OKF_EXTERNAL_GUARD_KEYS_LIST_MAX`. */
  keys: string[];
  droppedRoots: number;
}

/** The guard list of a stored body, or `null` when the body is not a server-made guard stub. */
function guardKeysOf(body: unknown): string[] | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  const keys = (body as AnyRecord)[OKF_EXTERNAL_GUARD_KEYS_FIELD];
  if (!Array.isArray(keys)) return null;
  return keys.filter((k): k is string => typeof k === 'string');
}

function droppedRootsOf(body: unknown): number {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return 0;
  }
  const n = (body as AnyRecord)['droppedRoots'];
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The server-made guard stub body: a `max-bundles` stub of `key` (no files) whose `droppedRoots`
 * counts the further keys past the guard. Its id is the sha256 of the body without the id, so the
 * same state gives the same row.
 */
function buildGuardStubBody(
  key: string,
  keys: readonly string[],
  droppedRoots: number,
): OkfExternalSnapshotBody {
  const rest = {
    schemaVersion: 1,
    key,
    takenAt: new Date().toISOString(),
    omitted: 'max-bundles' as const,
    droppedRoots,
    bundles: [] as OkfSnapshotBundle[],
    [OKF_EXTERNAL_GUARD_KEYS_FIELD]: [...keys],
  };
  const okfExternalSnapshotId = createHash('sha256')
    .update(JSON.stringify(rest))
    .digest('hex');
  return { okfExternalSnapshotId, ...rest };
}

/**
 * The ingest/import external-OKF step (FR-8): stores every valid `okf-external-snapshot` line of
 * this artisyn upload for `userId` and binds the tree's ROOT session per bundle key — grow-only,
 * the latest upload wins per key. A binding that moves to a newer snapshot deletes the replaced
 * row in the same transaction when no other binding points to it. Past
 * {@link OKF_EXTERNAL_KEYS_PER_SESSION_MAX} keys per root session the first further key is bound
 * as a server-made guard stub (`max-bundles`) and every further key is counted in its
 * `droppedRoots` — logged and shown, never hidden. A no-op when the upload carries no such line
 * (old hooks, old zips).
 *
 * `loadRootId` gives the root of the session's tree; it is called at most once.
 *
 * Returns `true` when this call bound a NEW key (the guard stub included) — only then the caller
 * rebuilds the tree's OKF access rows; a content-only change of a known key does not.
 */
export async function storeAndBindOkfExternalSnapshots(
  tx: DrizzleDb,
  userId: number,
  loadRootId: () => Promise<number>,
  lines: LineSource,
): Promise<boolean> {
  const bodies = extractOkfExternalSnapshots(lines);
  if (bodies.length === 0) return false;

  const rootId = await loadRootId();
  const existing = await tx
    .select({
      bundleKey: sessionOkfExternalBundles.bundleKey,
      userId: sessionOkfExternalBundles.userId,
      snapshotId: sessionOkfExternalBundles.snapshotId,
      body: okfExternalSnapshots.body,
    })
    .from(sessionOkfExternalBundles)
    .leftJoin(
      okfExternalSnapshots,
      and(
        eq(okfExternalSnapshots.userId, sessionOkfExternalBundles.userId),
        eq(okfExternalSnapshots.id, sessionOkfExternalBundles.snapshotId),
      ),
    )
    .where(eq(sessionOkfExternalBundles.sessionId, rootId));

  let guard: GuardStub | null = null;
  const boundByKey = new Map<
    string,
    { bundleKey: string; userId: number; snapshotId: string }
  >();
  for (const row of existing) {
    const keys = guardKeysOf(row.body);
    if (keys !== null && guard === null) {
      guard = {
        bundleKey: row.bundleKey,
        userId: row.userId,
        snapshotId: row.snapshotId,
        keys,
        droppedRoots: droppedRootsOf(row.body),
      };
      continue;
    }
    boundByKey.set(externalKeyCompareForm(row.bundleKey), {
      bundleKey: row.bundleKey,
      userId: row.userId,
      snapshotId: row.snapshotId,
    });
  }
  const guardBefore = guard;
  let guardChanged = false;

  let newKeyBound = false;
  let overGuard = 0;
  for (const body of bodies) {
    const cmp = externalKeyCompareForm(body.key);
    // The guard stub's own key stays a stub; it is already shown.
    if (guard !== null && externalKeyCompareForm(guard.bundleKey) === cmp) {
      continue;
    }
    const bound = boundByKey.get(cmp);
    if (bound === undefined) {
      if (boundByKey.size >= OKF_EXTERNAL_KEYS_PER_SESSION_MAX) {
        overGuard += 1;
        if (guard === null) {
          // An imported guard stub keeps its count; any other key becomes the stub.
          const imported = guardKeysOf(body);
          guard = {
            bundleKey: body.key,
            userId,
            snapshotId: '',
            keys: imported ?? [],
            droppedRoots: imported === null ? 0 : droppedRootsOf(body),
          };
          guardChanged = true;
        } else if (!guard.keys.includes(cmp)) {
          if (guard.keys.length < OKF_EXTERNAL_GUARD_KEYS_LIST_MAX) {
            guard.keys.push(cmp);
          }
          guard.droppedRoots += 1;
          guardChanged = true;
        }
        continue;
      }
      await storeOkfExternalSnapshot(tx, userId, body);
      await tx.insert(sessionOkfExternalBundles).values({
        sessionId: rootId,
        bundleKey: body.key,
        userId,
        snapshotId: body.okfExternalSnapshotId,
      });
      boundByKey.set(cmp, {
        bundleKey: body.key,
        userId,
        snapshotId: body.okfExternalSnapshotId,
      });
      newKeyBound = true;
      continue;
    }
    if (
      bound.userId === userId &&
      bound.snapshotId === body.okfExternalSnapshotId
    ) {
      continue;
    }
    await storeOkfExternalSnapshot(tx, userId, body);
    await tx
      .update(sessionOkfExternalBundles)
      .set({
        userId,
        snapshotId: body.okfExternalSnapshotId,
        boundAt: new Date(),
      })
      .where(
        and(
          eq(sessionOkfExternalBundles.sessionId, rootId),
          eq(sessionOkfExternalBundles.bundleKey, bound.bundleKey),
        ),
      );
    await deleteExternalSnapshotIfUnreferenced(
      tx,
      bound.userId,
      bound.snapshotId,
    );
    boundByKey.set(cmp, {
      bundleKey: bound.bundleKey,
      userId,
      snapshotId: body.okfExternalSnapshotId,
    });
  }

  if (guard !== null && guardChanged) {
    const stub = buildGuardStubBody(
      guard.bundleKey,
      guard.keys,
      guard.droppedRoots,
    );
    await storeOkfExternalSnapshot(tx, userId, stub);
    if (guardBefore === null) {
      await tx.insert(sessionOkfExternalBundles).values({
        sessionId: rootId,
        bundleKey: guard.bundleKey,
        userId,
        snapshotId: stub.okfExternalSnapshotId,
      });
      newKeyBound = true;
    } else {
      await tx
        .update(sessionOkfExternalBundles)
        .set({
          userId,
          snapshotId: stub.okfExternalSnapshotId,
          boundAt: new Date(),
        })
        .where(
          and(
            eq(sessionOkfExternalBundles.sessionId, rootId),
            eq(sessionOkfExternalBundles.bundleKey, guard.bundleKey),
          ),
        );
      await deleteExternalSnapshotIfUnreferenced(
        tx,
        guardBefore.userId,
        guardBefore.snapshotId,
      );
    }
  }

  if (overGuard > 0) {
    logger.warn(
      `okf-external-snapshot: root session ${rootId} has ${OKF_EXTERNAL_KEYS_PER_SESSION_MAX} external KB keys bound (breakage guard); ${overGuard} further key(s) of this upload are shown as a left-out stub / dropped count, not bound`,
    );
  }
  return newKeyBound;
}

/**
 * Deletes every `okf_external_snapshots` row no binding points to any more, across all owners
 * (the external counterpart of `deleteOrphanOkfSnapshots`).
 */
export async function deleteOrphanOkfExternalSnapshots(
  tx: DrizzleDb,
): Promise<void> {
  await tx.execute(
    sql`DELETE FROM okf_external_snapshots oes
        WHERE NOT EXISTS (
          SELECT 1 FROM session_okf_external_bundles b
          WHERE b.user_id = oes.user_id AND b.snapshot_id = oes.id
        )`,
  );
}

/**
 * The bodies of every external snapshot bound to a root session, in bind-key order. A binding
 * whose row is gone (accepted race with the orphan sweep) is left out.
 */
export async function loadBoundOkfExternalSnapshots(
  db: DrizzleDb,
  rootSessionRowId: number,
): Promise<OkfExternalSnapshotBody[]> {
  const rows = await db
    .select({ body: okfExternalSnapshots.body })
    .from(sessionOkfExternalBundles)
    .innerJoin(
      okfExternalSnapshots,
      and(
        eq(okfExternalSnapshots.userId, sessionOkfExternalBundles.userId),
        eq(okfExternalSnapshots.id, sessionOkfExternalBundles.snapshotId),
      ),
    )
    .where(eq(sessionOkfExternalBundles.sessionId, rootSessionRowId))
    .orderBy(sessionOkfExternalBundles.bundleKey);
  return rows.map((r) => r.body as OkfExternalSnapshotBody);
}
