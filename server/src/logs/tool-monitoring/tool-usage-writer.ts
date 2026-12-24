/**
 * Tools/MCP monitoring — the `session_tool_usage` writer and the stale marking (impl-plan DD-7,
 * DD-8). The only code that writes `session_tool_usage` rows; `sessions.service.ts` purges them.
 *
 * - {@link markTreeStale} / {@link markTreesStale}: ingest, import and the stats recompute set
 *   `sessions.tool_usage_version = NULL` on the touched node and its top ancestor. The background
 *   drain (`ToolUsageRebuildService`) picks them up.
 * - {@link rewriteTreeToolUsage}: rebuilds one tree — parses the tree's `tool-calls` log(s), reads
 *   the repository rows linked to the root's `artisyn` log, scans one node's transcript after
 *   another (`scanToolUsageNode`, in the extraction thread), builds the rows
 *   (`buildTreeToolUsage`), replaces the rows of every tree node (delete-then-insert) and
 *   merges the wrapper status into the linked repository rows (`writeToolWrapStatus`).
 */
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '../../database/database.module';
import {
  sessionToolUsage,
  type ToolCallAgentKind,
} from '../../database/schema/index';
import type { LogBodyReader } from '../body-blocks/log-body-reader';
import type { ExtractionThread } from '../extraction/extraction-thread.service';
import { descendantSessionsCte, topAncestorIdsSql } from '../session-tree.sql';
import { TranscriptExtraction } from '../transcript-extraction';
import type { ResolvedMonitoredTools } from './tool-monitoring.types';
import {
  buildTreeToolUsage,
  recognizedToolNames,
  type ToolUsageRow,
  type ToolUsageTreeNode,
} from './tool-usage-builder';
import { writeToolWrapStatus } from './tool-wrap-status';

/** Rows per INSERT statement (10 parameters each, far below the Postgres parameter cap). */
const INSERT_CHUNK = 200;

/** Resolves an owner's merged monitored set (`ToolMonitorConfigService.resolveMonitoredTools`). */
export type MonitoredToolsResolver = (
  userId: number,
  repoUrl: string,
) => Promise<ResolvedMonitoredTools>;

/** `{…}::int[]` literal of database ids (integers from the DB, so no quoting is needed). */
function idsLiteral(ids: readonly number[]): string {
  return `{${ids.map((id) => Math.trunc(id)).join(',')}}`;
}

/**
 * Marks the given nodes and their top ancestors stale (`tool_usage_version = NULL`) so the drain
 * rebuilds their trees (DD-7).
 */
export async function markTreesStale(
  tx: DrizzleDb,
  sessionRowIds: readonly number[],
): Promise<void> {
  const ids = [...new Set(sessionRowIds)].filter((id) => Number.isInteger(id));
  if (ids.length === 0) return;
  const arr = sql`${idsLiteral(ids)}::bigint[]`;
  await tx.execute(sql`
    WITH RECURSIVE ${topAncestorIdsSql(arr)}
    UPDATE sessions SET tool_usage_version = NULL
    WHERE tool_usage_version IS NOT NULL
      AND id IN (SELECT id FROM top_ancestors UNION SELECT top_id FROM top_ancestors)
  `);
}

/** Marks one node and its top ancestor stale (DD-7). */
export function markTreeStale(
  tx: DrizzleDb,
  sessionRowId: number,
): Promise<void> {
  return markTreesStale(tx, [sessionRowId]);
}

interface TreeNodeRow {
  id: number | string;
  session_id: string;
  depth: number | string;
  workflow_run_id: string | null;
  deleted: boolean;
}

interface LinkedRepoRow {
  id: number | string;
  user_id: number | string;
  repo_url: string;
}

function agentKindOf(node: TreeNodeRow, isRoot: boolean): ToolCallAgentKind {
  if (isRoot) return 'root';
  return node.workflow_run_id !== null && node.workflow_run_id !== ''
    ? 'workflow'
    : 'subagent';
}

async function insertRows(
  tx: DrizzleDb,
  rows: readonly ToolUsageRow[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    await tx.insert(sessionToolUsage).values(
      rows.slice(i, i + INSERT_CHUNK).map((r) => ({
        sessionId: r.sessionId,
        channel: r.channel,
        tool: r.tool,
        callCount: r.callCount,
        firstCallAt: r.firstCallAt,
        lastCallAt: r.lastCallAt,
        hasWrapperData: r.hasWrapperData,
        aggregates: r.aggregates,
        calls: r.calls,
        outputs: r.outputs,
      })),
    );
  }
}

/** Where {@link rewriteTreeToolUsage} reads the stored logs. */
export interface ToolUsageSources {
  /**
   * The plain database handle, not the rebuild's transaction: that one holds no lock that keeps
   * the bodies from changing, so each log is read in a snapshot of its own.
   */
  db: DrizzleDb;
  bodyReader: LogBodyReader;
  extractionThread: ExtractionThread;
}

/**
 * Rebuilds the `session_tool_usage` rows of the tree rooted at `rootId` (DD-8). Returns the
 * number of rows written. Run inside a transaction; the caller serialises rebuilds of the same
 * tree.
 */
export async function rewriteTreeToolUsage(
  tx: DrizzleDb,
  sources: ToolUsageSources,
  rootId: number,
  resolveMonitored: MonitoredToolsResolver,
): Promise<number> {
  const rootArr = sql`${idsLiteral([rootId])}::bigint[]`;
  const nodeResult = await tx.execute(sql`
    WITH RECURSIVE ${descendantSessionsCte(rootArr)}
    SELECT DISTINCT ON (d.id) d.id, d.session_id, d.depth, s.workflow_run_id, s.deleted
    FROM descendant_sessions d
    JOIN sessions s ON s.id = d.id
    ORDER BY d.id, d.depth
  `);
  const nodeRows = nodeResult.rows as unknown as TreeNodeRow[];
  const allIds = nodeRows.map((n) => Number(n.id));
  if (allIds.length === 0) return 0;
  const liveNodes = nodeRows.filter((n) => !n.deleted);
  const liveIds = liveNodes.map((n) => Number(n.id));

  const { db, bodyReader } = sources;
  const extraction = new TranscriptExtraction(
    bodyReader,
    sources.extractionThread,
  );
  // Every `tool-calls` log of the tree as one parsed log (a repeated `callId` keeps one line).
  const toolCallLogs = await bodyReader.logsOf(db, liveIds, ['tool-calls']);
  const toolCallsLog =
    toolCallLogs.length === 0
      ? null
      : await extraction.withLog(
          db,
          toolCallLogs.map((log) => log.logId),
          (file) => extraction.run('tool-calls-log', file, null),
        );

  const repoRows = (
    await tx.execute(sql`
      SELECT DISTINCT r.id, r.user_id, r.repo_url
      FROM logs l
      JOIN log_repositories lr ON lr.log_id = l.id
      JOIN repositories r ON r.id = lr.repo_id
      WHERE l.session_id = ${rootId} AND l.log_type = 'artisyn'
      ORDER BY r.id
    `)
  ).rows as unknown as LinkedRepoRow[];

  const monitored = new Set<string>();
  for (const repo of repoRows) {
    const resolved = await resolveMonitored(
      Number(repo.user_id),
      repo.repo_url,
    );
    for (const tool of resolved.tools) monitored.add(tool.name);
  }

  const toolNames = recognizedToolNames(monitored, toolCallsLog);
  const transcripts = new Map(
    (await extraction.transcriptsOf(db, liveIds)).map((t) => [
      t.sessionRowId,
      t,
    ]),
  );
  const nodes: ToolUsageTreeNode[] = [];
  for (const row of liveNodes) {
    const id = Number(row.id);
    const isRoot = id === rootId;
    const agentId = isRoot ? null : row.session_id;
    const agentKind = agentKindOf(row, isRoot);
    const transcript = transcripts.get(id);
    const scan =
      transcript === undefined
        ? null
        : await extraction.withTranscript(db, transcript.logIds, (file) =>
            extraction.run('tool-usage', file, {
              node: {
                agentId,
                agentKind,
                isSubagentLog: transcript.isSubagentLog,
              },
              toolNames,
            }),
          );
    nodes.push({ sessionRowId: id, isRoot, agentId, agentKind, scan });
  }

  const rows = buildTreeToolUsage(nodes, toolCallsLog, toolNames);

  await tx.execute(
    sql`DELETE FROM session_tool_usage WHERE session_id = ANY(${idsLiteral(allIds)}::int[])`,
  );
  await insertRows(tx, rows);

  if (toolCallsLog !== null) {
    for (const repo of repoRows) {
      await writeToolWrapStatus(
        tx,
        Number(repo.id),
        toolCallsLog.status,
        toolCallsLog.calls,
      );
    }
  }
  return rows.length;
}
