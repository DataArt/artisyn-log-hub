/**
 * OKF usage — the facts route (`GET /api/v2/okf-usage/facts`, FR-20; impl-plan DD-33, DD-34).
 *
 * The local KB-completeness skill asks for the facts of one of the caller's own sessions: the
 * user's prompts, per agent the KB articles it read (in first-access order), its other top reads
 * and its changes, plus the tree-wide union of changes, reads and run labels. Everything is
 * rebuilt from the stored `claude` / `claude-subagent` bodies of the tree, one at a time in the
 * extraction thread (`extractOkfNodeFacts`) — never from `session_okf_access` — and no tool result
 * text ever leaves the server, only paths, byte counts and labels.
 *
 * 2026-11-03 value signals: each agent also carries `accessSeq`, its KB and code accesses in call
 * order (`extractOkfDetail(...).seq`, with the root's snapshot files as the writer passes them).
 *
 * Ownership (DD-33): the session is found by its `sessions.session_id` string and must have a
 * `logs` row of the API key's user; a missing session and a foreign one both get the same 404.
 */
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '../../database/database.constants';
import type { DrizzleDb } from '../../database/database.module';
import { sessionIdsArray } from '../analytics/scoped-sessions.sql';
import { LogBodyReader } from '../body-blocks/log-body-reader';
import { loadArtisynRootsBySessionIds } from '../change-surface/changed-paths.sql';
import { ExtractionThread } from '../extraction/extraction-thread.service';
import { getDescendantSessionIds } from '../session-tree.sql';
import { TranscriptExtraction } from '../transcript-extraction';
import type { OkfSnapshotFileInfo } from './okf-access-extractor';
import type { OkfNodeFacts, OkfNodeFactsInputs } from './okf-node-facts';
import {
  loadOkfSnapshot,
  resolveRootOkfSnapshotId,
  type OkfSnapshotBody,
} from './okf-snapshot';
import {
  buildOkfExternalIndex,
  externalFileInfo,
  isExternalAccessKey,
} from './okf-external-match';
import {
  loadBoundOkfExternalSnapshots,
  type OkfExternalSnapshotBody,
} from './okf-external-snapshot';
import { isTaskContextKbPath } from './okf-task-context';
import type { OkfFactsResponse, OkfFactsSeqItem } from './okf-usage.types';

/** DD-18: top non-KB reads per agent. */
export const OKF_FACTS_OTHER_READS_TOP = 20;

/** The facts of a node that has no transcript yet. */
const NO_FACTS: OkfNodeFacts = {
  prompts: [],
  access: [],
  seq: [],
  files: { reads: new Map(), changes: new Set(), runs: [] },
};

interface TreeNode {
  id: number;
  sessionId: string;
  parentSessionId: string | null;
  startTime: number | null;
  isSubagent: boolean;
}

@Injectable()
export class OkfFactsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly bodyReader: LogBodyReader,
    private readonly extractionThread: ExtractionThread,
  ) {}

  /**
   * The facts of the caller's own session tree (DD-34). Throws `NotFoundException` for a
   * missing session and for a session the caller does not own alike (DD-33).
   */
  async getFacts(
    sessionIdString: string,
    userId: number,
  ): Promise<OkfFactsResponse> {
    const ownedResult = await this.db.execute(sql`
      SELECT s.id
      FROM sessions s
      WHERE s.session_id = ${sessionIdString}
        AND s.deleted = false
        AND EXISTS (
          SELECT 1 FROM logs l WHERE l.session_id = s.id AND l.user_id = ${userId}
        )
      ORDER BY s.id
      LIMIT 1
    `);
    const owned = ownedResult.rows[0] as { id: string | number } | undefined;
    if (owned === undefined) throw new NotFoundException();
    const rootId = Number(owned.id);

    const descendants =
      (await getDescendantSessionIds(this.db, [rootId])).get(rootId) ?? [];
    const nodeIds = [rootId, ...descendants];

    const [nodes, rootsBySessionId, snapshot, externalSnapshots, startedAt] =
      await Promise.all([
        this.loadNodes(nodeIds),
        loadArtisynRootsBySessionIds(this.db, nodeIds),
        this.loadSnapshot(rootId, userId),
        this.loadExternalSnapshots(rootId),
        this.loadStartedAt(rootId),
      ]);
    // External KB files (FR-9 of the external-KB task) are KB files like in-repo ones, keyed
    // `ext:<root>/<path>` exactly as the writer stores them.
    const external = buildOkfExternalIndex(externalSnapshots);
    const repoRootsOf = (id: number): string[] =>
      rootsBySessionId.get(id) ?? rootsBySessionId.get(rootId) ?? [];
    const bundles = snapshot?.bundles ?? null;
    const sizeOf = new Map<string, number>();
    // Same `snapshotFiles` the writer passes (DD-5, DD-7, DD-10), so `accessSeq` tells KB
    // articles from code files exactly like the stored rows.
    const snapshotFiles: Map<string, OkfSnapshotFileInfo> | undefined =
      bundles === null ? undefined : new Map();
    for (const b of bundles ?? []) {
      for (const f of b.files) {
        sizeOf.set(f.path, f.size);
        if (snapshotFiles !== undefined && !snapshotFiles.has(f.path)) {
          snapshotFiles.set(f.path, {
            size: Number.isFinite(f.size) && f.size >= 0 ? f.size : null,
            hash: typeof f.hash === 'string' && f.hash !== '' ? f.hash : null,
          });
        }
      }
    }
    const isKbPath = (path: string): boolean =>
      isTaskContextKbPath(path, bundles, external);
    const sizeOfPath = (path: string): number | null =>
      isExternalAccessKey(path)
        ? (externalFileInfo(external, path)?.size ?? null)
        : (sizeOf.get(path) ?? null);

    const factsByNode = await this.extractNodeFacts(nodes, repoRootsOf, {
      snapshotFiles,
      bundleRoots: bundles?.map((b) => b.root),
      externalSnapshots,
    });
    const factsOf = (id: number): OkfNodeFacts =>
      factsByNode.get(id) ?? NO_FACTS;
    const { prompts } = factsOf(rootId);

    const treeChanges = new Set<string>();
    const treeReads = new Set<string>();
    const treeRuns: string[] = [];
    const runsSeen = new Set<string>();

    const agents: OkfFactsResponse['agents'] = nodes.map((node) => {
      const facts = factsOf(node.id);
      const fileFacts = facts.files;

      const kb = new Map<
        string,
        { bytes: number; calls: number; ownEditBytes: number; seq: number }
      >();
      for (const r of facts.access) {
        if (r.op !== 'read' && r.op !== 'grep') continue;
        if (r.pathKey.endsWith('/') || !isKbPath(r.pathKey)) continue;
        const e = kb.get(r.pathKey) ?? {
          bytes: 0,
          calls: 0,
          ownEditBytes: 0,
          seq: r.seq,
        };
        e.bytes += r.bytes;
        e.calls += r.calls;
        if (r.afterOwnEdit) e.ownEditBytes += r.bytes;
        e.seq = Math.min(e.seq, r.seq);
        kb.set(r.pathKey, e);
      }
      const kbReads = [...kb.entries()]
        .sort((a, b) => b[1].bytes - a[1].bytes || a[0].localeCompare(b[0]))
        .map(([path, e]) => ({
          path,
          bytes: e.bytes,
          calls: e.calls,
          ownEditBytes: e.ownEditBytes,
          size: sizeOfPath(path),
        }));
      const kbSeq = [...kb.entries()]
        .sort((a, b) => a[1].seq - b[1].seq || a[0].localeCompare(b[0]))
        .map(([path]) => path);

      const otherReadsTop = [...fileFacts.reads.entries()]
        .filter(([path]) => !isKbPath(path))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, OKF_FACTS_OTHER_READS_TOP)
        .map(([path, bytes]) => ({ path, bytes }));
      const accessSeq: OkfFactsSeqItem[] = facts.seq.map((item) => ({
        ...item,
        ...(item.newPointers !== undefined
          ? { newPointers: [...item.newPointers] }
          : {}),
      }));

      const changes = [...fileFacts.changes].sort();
      for (const c of changes) treeChanges.add(c);
      for (const p of fileFacts.reads.keys()) treeReads.add(p);
      for (const p of kb.keys()) treeReads.add(p);
      for (const label of fileFacts.runs) {
        if (!runsSeen.has(label)) {
          runsSeen.add(label);
          treeRuns.push(label);
        }
      }

      const prompt =
        node.id === rootId
          ? prompts.join('\n\n')
          : // A sub-agent's first user message is its task.
            (facts.prompts[0] ?? '');

      return {
        id: node.sessionId,
        parentId: node.parentSessionId,
        prompt,
        kbReads,
        kbSeq,
        otherReadsTop,
        changes,
        accessSeq,
      };
    });

    return {
      sessionId: sessionIdString,
      startedAt,
      prompts,
      agents,
      tree: {
        changes: [...treeChanges].sort(),
        reads: [...treeReads].sort(),
        runs: treeRuns,
      },
    };
  }

  /** The nodes of the tree: `nodeIds[0]` first, then by start time. */
  private async loadNodes(nodeIds: number[]): Promise<TreeNode[]> {
    const result = await this.db.execute(sql`
      SELECT s.id, s.session_id, s.parent_session_id, l.log_type, l.start_time
      FROM sessions s
      LEFT JOIN logs l
        ON l.session_id = s.id
       AND l.log_type IN ('claude', 'claude-subagent')
      WHERE s.id = ANY(${sessionIdsArray(nodeIds)})
      ORDER BY s.id, l.id
    `);
    const byId = new Map<number, TreeNode>();
    for (const r of result.rows as unknown as {
      id: string | number;
      session_id: string;
      parent_session_id: string | null;
      log_type: string | null;
      start_time: string | Date | null;
    }[]) {
      const id = Number(r.id);
      const node = byId.get(id) ?? {
        id,
        sessionId: r.session_id,
        parentSessionId: r.parent_session_id,
        startTime: null,
        isSubagent: false,
      };
      if (r.log_type === 'claude-subagent') node.isSubagent = true;
      if (r.start_time !== null) {
        const ms = new Date(r.start_time).getTime();
        if (
          !Number.isNaN(ms) &&
          (node.startTime === null || ms < node.startTime)
        ) {
          node.startTime = ms;
        }
      }
      byId.set(id, node);
    }
    const rootId = nodeIds[0];
    return [...byId.values()].sort(
      (a, b) =>
        Number(b.id === rootId) - Number(a.id === rootId) ||
        (a.startTime ?? Infinity) - (b.startTime ?? Infinity) ||
        a.id - b.id,
    );
  }

  /** The facts of every node that has a transcript, one transcript at a time. */
  private async extractNodeFacts(
    nodes: readonly TreeNode[],
    repoRootsOf: (nodeId: number) => string[],
    okf: OkfNodeFactsInputs['okf'],
  ): Promise<Map<number, OkfNodeFacts>> {
    const extraction = new TranscriptExtraction(
      this.bodyReader,
      this.extractionThread,
    );
    const isSubagent = new Map(nodes.map((n) => [n.id, n.isSubagent]));
    const facts = new Map<number, OkfNodeFacts>();
    for (const transcript of await extraction.transcriptsOf(this.db, [
      ...isSubagent.keys(),
    ])) {
      const { sessionRowId, logIds } = transcript;
      const inputs: OkfNodeFactsInputs = {
        isSubagentLog: isSubagent.get(sessionRowId) ?? false,
        repoRoots: repoRootsOf(sessionRowId),
        okf,
      };
      facts.set(
        sessionRowId,
        await extraction.withTranscript(this.db, logIds, (file) =>
          extraction.run('okf-facts', file, inputs),
        ),
      );
    }
    return facts;
  }

  private async loadSnapshot(
    rootId: number,
    userId: number,
  ): Promise<OkfSnapshotBody | null> {
    const snapshotId = await resolveRootOkfSnapshotId(this.db, rootId);
    if (snapshotId === null) return null;
    const body = await loadOkfSnapshot(this.db, userId, snapshotId);
    return body !== null && Array.isArray(body.bundles) ? body : null;
  }

  /** Bodies of the external OKF snapshots bound to the root session (empty when none). */
  private async loadExternalSnapshots(
    rootId: number,
  ): Promise<OkfExternalSnapshotBody[]> {
    return loadBoundOkfExternalSnapshots(this.db, rootId);
  }

  /** Root `logs.start_time` (ISO), the earliest of its logs; `null` when unknown. */
  private async loadStartedAt(rootId: number): Promise<string | null> {
    const result = await this.db.execute(sql`
      SELECT MIN(l.start_time) AS start_time FROM logs l WHERE l.session_id = ${rootId}
    `);
    const row = result.rows[0] as
      | { start_time: string | Date | null }
      | undefined;
    if (row?.start_time === null || row?.start_time === undefined) return null;
    const d =
      row.start_time instanceof Date
        ? row.start_time
        : new Date(row.start_time);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
}
