// Harness snapshot (DD-1 in docs/tasks/todo/2026-10-16-sysctx-skill-source/impl-plan.md): the
// hook's self-reported skill/agent/MCP/system-context inventory, uploaded as one `harness-snapshot`
// NDJSON line (full body) plus a `harness-snapshot-ref` line on every artisyn upload of the current
// session. The server never recomputes the hook's `snapshotId` (DD-2) — it only format-validates
// it and stores/loads the body verbatim, keyed by (owning user_id, snapshot_id).
import { Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '../database/database.module';
import {
  harnessSnapshots,
  sessions,
  uploadQueue,
} from '../database/schema/index';
import type { LineSource } from './body-blocks/line-source';

const logger = new Logger('HarnessSnapshot');

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    return v as AnyRecord;
  }
  return null;
}

/** DD-2: the hook's id is trusted as-is; only the format is checked. */
export const SNAPSHOT_ID_RE = /^[0-9a-f]{64}$/;

/** DD-16/DD-20: a `harness-snapshot` line whose serialized body exceeds this is rejected. */
export const HARNESS_SNAPSHOT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * DD-8/DD-16: `upload_queue.status` values that count as "a full snapshot upload for this id
 * is still in flight" — an id in one of these states is treated as known even before the
 * ingest transaction that will store its `harness_snapshots` row has run.
 */
export const PENDING_QUEUE_STATUSES = [
  'pending',
  'processing',
  'partially_uploaded',
] as const;

/**
 * `'org-synced'` (hook 2.28.0+): a skill synced from the organisation's skill store into
 * `~/.claude/skills/<org>/`; its `name` is the bare skill name.
 */
export type HarnessSnapshotSkillSource =
  | 'project'
  | 'user'
  | 'plugin'
  | 'org-synced';
/** Hook 2.28.0+ (DD-17): a harness file's git status relative to the repository root. */
export type HarnessGitStatus =
  | 'tracked'
  | 'untracked'
  | 'ignored'
  | 'outside-repo';
export type HarnessSnapshotSkillKind = 'skill' | 'workflow' | 'command';

// DD-1: present only on a `plugin`-source skill.
/** The Claude Code plugin that a skill comes from. */
export interface HarnessSnapshotPlugin {
  /** Id of the plugin, as `<name>@<marketplace>`. */
  id: string;
  /** Name of the plugin. */
  name: string;
  /** Name of the marketplace it was installed from. */
  marketplace: string;
  /** Installed version. */
  version: string;
  /** Git commit of the installed version. Absent when it is unknown. */
  gitCommitSha?: string;
}

/** One skill, workflow or slash command that the session could use. */
export interface HarnessSnapshotSkillEntry {
  /** Name of the skill. For one from a plugin: `<plugin>:<name>`. */
  name: string;
  /** What it is: a skill, a workflow script or a slash command. */
  kind: HarnessSnapshotSkillKind;
  /**
   * Where it comes from: the repository (`project`), the home folder of the user (`user`), a
   * plugin, or the organization of the user (`org-synced`).
   */
  source: HarnessSnapshotSkillSource;
  /** Description from the file, which tells the model when to use it. */
  description: string;
  /** Hint about the arguments, from the file. Absent when there is none. */
  argumentHint?: string;
  /**
   * Text of the file without its header; for a workflow, the whole script. Empty in the sessions of
   * other users when it is their own or comes from a plugin or their organization, or when git
   * reported the file as not part of the repository.
   */
  body: string;
  /**
   * Path of the file: from the root of the repository for `project`, starting with `~/.claude/` for
   * `user`, and with `<plugin>@<version>/` for a plugin.
   */
  path: string;
  /** Size of the file in bytes. */
  bytes: number;
  /** SHA-256 of the file. */
  contentHash: string;
  /** The plugin it comes from. Absent for other sources. */
  plugin?: HarnessSnapshotPlugin;
  /**
   * Status of the file in git: `tracked`, `untracked`, `ignored` or `outside-repo`. Absent when the
   * hook could not tell or is an old version.
   */
  gitStatus?: HarnessGitStatus;
}

/** One agent defined in the repository. */
export interface HarnessSnapshotAgentEntry {
  /** Name of the agent. */
  name: string;
  /** Description from the file, which tells the model when to use it. */
  description: string;
  /**
   * Text of the file without its header. Empty in the sessions of other users when it is their own
   * or comes from a plugin or their organization, or when git reported the file as not part of the
   * repository.
   */
  body: string;
  /** Path of the file from the root of the repository. */
  path: string;
  /** Size of the file in bytes. */
  bytes: number;
  /** SHA-256 of the file. */
  contentHash: string;
  /** Always `project`: only agents of the repository are reported. */
  source: 'project';
  /**
   * Status of the file in git: `tracked`, `untracked`, `ignored` or `outside-repo`. Absent when the
   * hook could not tell or is an old version.
   */
  gitStatus?: HarnessGitStatus;
}

/** One tool of an MCP server. */
export interface HarnessSnapshotMcpToolEntry {
  /** Name of the tool. */
  name: string;
  /** Estimated size of its definition in tokens, which it takes from the context of the model. */
  schemaSizeTokens: number;
}

/** One MCP server that the session could use. */
export interface HarnessSnapshotMcpServerEntry {
  /** Name of the server. */
  name: string;
  /**
   * Command that starts the server. Empty for a server reached by URL, and in the sessions of other
   * users for a server from their own settings.
   */
  command: string;
  /**
   * Arguments of the command. Some versions of the hook send them as one text instead of a list.
   */
  args: string[];
  /**
   * URL of the server, without credentials. Absent for a server started by a command, and in the
   * sessions of other users for a server from their own settings.
   */
  url?: string;
  /**
   * Where the server is set up: `project` in the `.mcp.json` of the repository, `user` in the
   * settings of the user.
   */
  configSource: 'project' | 'user';
  /** Whether the hook could connect to the server. Absent when it did not try. */
  connected?: boolean;
  /** Tools of the server. Absent when the hook could not read them. */
  tools?: HarnessSnapshotMcpToolEntry[];
}

/** One instruction file that Claude Code loads into the context. */
export interface HarnessSnapshotContextFile {
  /** Path of the file, such as `CLAUDE.md` or a file in `.claude/rules`. */
  path: string;
  /** Size of the file in bytes. */
  bytes: number;
  /** SHA-256 of the file. */
  contentHash: string;
  /**
   * Text of the file. Reported only for the files in `.claude/rules`, absent for others. In the
   * sessions of other users also absent when git does not track the file.
   */
  content?: string;
  /**
   * Status of the file in git: `tracked`, `untracked`, `ignored` or `outside-repo`. Absent when the
   * hook could not tell or is an old version.
   */
  gitStatus?: HarnessGitStatus;
}

/** The instruction files that Claude Code loads into the context. */
export interface HarnessSnapshotSystemContext {
  /** Size of all files in bytes. */
  totalBytes: number;
  /** The files. */
  files: HarnessSnapshotContextFile[];
}

// DD-1's `harness-snapshot` event body, minus its `type` discriminant — what
// {@link extractHarnessSnapshot} returns and what `harness_snapshots.body` stores verbatim.
// Mirrors the hook's JSDoc `@typedef HarnessSnapshot` (`harness-snapshot.js`, DD-18) and the
// client's `HarnessSnapshot` (`client/src/viewer/api.ts`). Kept in sync by convention — the
// three packages are isolated (see `client.md`), so nothing imports across them.
/** The skills, agents, MCP servers and instruction files that a session had. */
export interface HarnessSnapshotBody {
  /** Hash of the content, 64 hexadecimal digits. Sessions with the same setup have the same id. */
  snapshotId: string;
  /** Version of this format, currently 1. */
  schemaVersion: number;
  /** Whether the hook can report the tools of the MCP servers one by one. */
  perToolDetailSupported: boolean;
  /** The skills, workflows and slash commands. */
  skills: HarnessSnapshotSkillEntry[];
  /** The agents defined in the repository. */
  agents: HarnessSnapshotAgentEntry[];
  /** The MCP servers. */
  mcpServers: HarnessSnapshotMcpServerEntry[];
  /** The instruction files. Null when they were not reported. */
  systemContext: HarnessSnapshotSystemContext | null;
}

/**
 * Extracts and validates the first `harness-snapshot` line of an artisyn upload (DD-20). An
 * upload can carry more than one candidate line only if a prior chunk resent it; the first
 * one that validates wins, and every rejected line is logged rather than silently dropped —
 * the upload is still processed otherwise unchanged (DD-20's last rule).
 *
 * Entries are not validated field by field, so both shapes are accepted (FR-23 of
 * 2026-12-04-public-deploy-hardening): the full-body shape of older hooks and the metadata-only
 * shape newer hooks send for personal entries (empty or missing `body` / `content`, emptied MCP
 * `command` / `args`). Every consumer reads those fields defensively. Bodies that are stored are
 * stripped for non-owner viewers on read (`harness-viewer-projection.ts`).
 */
export function extractHarnessSnapshot(
  lines: LineSource,
): HarnessSnapshotBody | null {
  for (const line of lines.only(['harness-snapshot'])) {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'harness-snapshot') continue;

    const snapshotId = rec['snapshotId'];
    if (typeof snapshotId !== 'string' || !SNAPSHOT_ID_RE.test(snapshotId)) {
      logger.warn(
        `harness-snapshot line rejected: snapshotId is not a 64-char hex string`,
      );
      continue;
    }

    if (rec['schemaVersion'] !== 1) {
      logger.warn(
        `harness-snapshot line rejected (snapshotId ${snapshotId.slice(0, 12)}): unsupported schemaVersion ${JSON.stringify(rec['schemaVersion'])}`,
      );
      continue;
    }

    if (
      !Array.isArray(rec['skills']) ||
      !Array.isArray(rec['agents']) ||
      !Array.isArray(rec['mcpServers'])
    ) {
      logger.warn(
        `harness-snapshot line rejected (snapshotId ${snapshotId.slice(0, 12)}): skills/agents/mcpServers must be arrays`,
      );
      continue;
    }

    const rawSystemContext = rec['systemContext'];
    if (rawSystemContext !== null && asRecord(rawSystemContext) === null) {
      logger.warn(
        `harness-snapshot line rejected (snapshotId ${snapshotId.slice(0, 12)}): systemContext must be an object or null`,
      );
      continue;
    }

    const body: AnyRecord = { ...rec };
    delete body['type'];
    const serializedBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
    if (serializedBytes > HARNESS_SNAPSHOT_MAX_BYTES) {
      logger.warn(
        `harness-snapshot line rejected (snapshotId ${snapshotId.slice(0, 12)}): body is ${serializedBytes} bytes, over the ${HARNESS_SNAPSHOT_MAX_BYTES} limit`,
      );
      continue;
    }

    return body as unknown as HarnessSnapshotBody;
  }
  return null;
}

/** Extracts the first valid `harness-snapshot-ref` id of an artisyn upload (DD-1). */
export function extractHarnessSnapshotRef(lines: LineSource): string | null {
  for (const line of lines.only(['harness-snapshot-ref'])) {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'harness-snapshot-ref') continue;
    const snapshotId = rec['snapshotId'];
    if (typeof snapshotId === 'string' && SNAPSHOT_ID_RE.test(snapshotId)) {
      return snapshotId;
    }
  }
  return null;
}

/**
 * Stores one hook-reported snapshot verbatim, scoped to its uploading owner (DD-9 step 1).
 * `ON CONFLICT (user_id, snapshot_id) DO NOTHING` — the id is content-derived and immutable, so
 * the same owner uploading it again is a no-op, never a body overwrite. Returns whether a row
 * was actually inserted (caller uses this only for logging; binding doesn't depend on it).
 */
export async function storeHarnessSnapshot(
  tx: DrizzleDb,
  userId: number,
  body: HarnessSnapshotBody,
): Promise<boolean> {
  const inserted = await tx
    .insert(harnessSnapshots)
    .values({ userId, snapshotId: body.snapshotId, body })
    .onConflictDoNothing({
      target: [harnessSnapshots.userId, harnessSnapshots.snapshotId],
    })
    .returning({ id: harnessSnapshots.id });
  return inserted.length > 0;
}

/**
 * Binds a session to a snapshot id the first time one is known for it (DD-9 step 2). The
 * `harness_snapshot_id IS NULL` guard is a COALESCE: once a session is bound, it stays bound to
 * that id even if a later upload of the same session carries a different ref (DD-9, DD-21).
 */
export async function bindSessionSnapshot(
  tx: DrizzleDb,
  sessionRowId: number,
  snapshotId: string,
): Promise<boolean> {
  const bound = await tx
    .update(sessions)
    .set({ harnessSnapshotId: snapshotId })
    .where(
      and(
        eq(sessions.id, sessionRowId),
        sql`${sessions.harnessSnapshotId} IS NULL`,
      ),
    )
    .returning({ id: sessions.id });
  return bound.length > 0;
}

/** Loads a stored snapshot's body for (owning user, snapshot id), or `null` if not found. */
export async function loadHarnessSnapshot(
  db: DrizzleDb,
  userId: number,
  snapshotId: string,
): Promise<HarnessSnapshotBody | null> {
  const [row] = await db
    .select({ body: harnessSnapshots.body })
    .from(harnessSnapshots)
    .where(
      and(
        eq(harnessSnapshots.userId, userId),
        eq(harnessSnapshots.snapshotId, snapshotId),
      ),
    )
    .limit(1);
  return (row?.body as HarnessSnapshotBody | undefined) ?? null;
}

/**
 * DD-8's "known" check: true when either a `harness_snapshots` row already exists for this
 * owner, or an in-flight `upload_queue` row (status in {@link PENDING_QUEUE_STATUSES}) already
 * carries this id as its `snapshotFull=1` upload — the latter covers the id being "on its way"
 * even before the ingest transaction that will store the row has run. The accepted race left by
 * this check (a purge deleting the row in between) is DD-21.
 */
export async function isHarnessSnapshotKnown(
  db: DrizzleDb,
  userId: number,
  snapshotId: string,
): Promise<boolean> {
  const [storedRow] = await db
    .select({ id: harnessSnapshots.id })
    .from(harnessSnapshots)
    .where(
      and(
        eq(harnessSnapshots.userId, userId),
        eq(harnessSnapshots.snapshotId, snapshotId),
      ),
    )
    .limit(1);
  if (storedRow) return true;

  const [queuedRow] = await db
    .select({ id: uploadQueue.id })
    .from(uploadQueue)
    .where(
      and(
        eq(uploadQueue.userId, userId),
        eq(uploadQueue.harnessSnapshotId, snapshotId),
        inArray(uploadQueue.status, [...PENDING_QUEUE_STATUSES]),
      ),
    )
    .limit(1);
  return queuedRow !== undefined;
}

/**
 * DD-11 step h: deletes every `harness_snapshots` row no session references any more, across
 * all owners. The orphan test matches by snapshot id alone, with no owner join — conservative,
 * since a row still referenced by any session (even one belonging to another owner, which
 * cannot actually happen given how ids are bound) survives.
 */
export async function deleteOrphanHarnessSnapshots(
  tx: DrizzleDb,
): Promise<void> {
  await tx.execute(
    sql`DELETE FROM harness_snapshots hs
        WHERE NOT EXISTS (
          SELECT 1 FROM sessions s WHERE s.harness_snapshot_id = hs.snapshot_id
        )`,
  );
}
