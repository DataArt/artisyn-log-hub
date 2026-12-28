import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, inArray, eq, type SQL, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import * as schema from '../database/schema';
import type {
  SessionLogsDeltaLiveness,
  SessionLogsDeltaReload,
  SubagentStatsRow,
} from './dto/session-logs-delta.dto';
import { logBlocksText, logLineCountText } from './body-blocks/log-body.sql';
import type { DrizzleTx } from './body-blocks/log-body-reader';
import { type LinesProjection, LogBodyText } from './body-blocks/log-body-text';
import { stripArtisynBodyText } from './harness-viewer-projection';
import { subagentOtelCostSql } from './otel-cost.sql';
import { readOtelStateRow } from './otel/otel-facts-read.sql';
import { computeOtelLiveness } from './otel/otel-facts.reader';
import {
  checkGrowth,
  classifyDeltaRows,
  DELTA_LOG_TYPES,
  decodeDeltaCursor,
  encodeDeltaCursor,
  microsToUt,
  type DeltaCurrentRow,
  type DeltaCursorRow,
  type DeltaLogTypeCode,
} from './session-logs-delta';
import { getDescendantSessionIds } from './session-tree.sql';
import { writeChunk } from './streaming/response-stream';
import { TranscriptWorkflows } from './transcript-workflows';
import type { WorkflowRun } from './workflow-extractor';
import {
  resolveWorkflowAgentLinkage,
  type WorkflowLinkageRow,
} from './workflow-linkage';

/**
 * The `session_stats` rows of the given sessions, keyed back by `sessions.session_id`, for the
 * client's cost attribution — shared by `/logs` (every descendant of the root) and the delta
 * (the new and changed sub-agents only), so both return the same fields under the same guard.
 */
export function selectSubagentStats(
  db: DrizzleDb,
  sessionRowIds: number[],
  rootRowId: number,
) {
  // FR-6 (2026-11-03 otel-cost-attribution): the sub-agent's OTEL cost, non-null exactly
  // when `selectSubagentCost` would take it (old Claude Code, OTEL above the transcript cost).
  const otelCost = subagentOtelCostSql({
    claudeVersion: sql`${schema.sessionStats.claudeVersion}`,
    claudeVersionOtel: sql`${schema.sessionStats.claudeVersionOtel}`,
    subSessionId: sql`${schema.sessions.sessionId}`,
    rootRowId: sql`${rootRowId}::bigint`,
  });
  return db
    .select({
      sessionId: schema.sessions.sessionId,
      /** Id of the model. Null when it is unknown. */
      model: schema.sessionStats.model,
      /** Input tokens, without the prompt cache. */
      inputTokens: schema.sessionStats.inputTokens,
      /** Output tokens. */
      outputTokens: schema.sessionStats.outputTokens,
      /** Tokens read from the prompt cache. */
      cacheReadTokens: schema.sessionStats.cacheReadTokens,
      /** Tokens written to the prompt cache, the sum of the two fields below. */
      cacheWriteTokens: schema.sessionStats.cacheWriteTokens,
      // Without these the client's Workflow-agent fallback fold
      // (log-parser.ts) can only fill the new TokenBreakdown fields with 0, which
      // would under-price every web search and every fast-mode token an agent spent.
      /** Number of web searches, which are priced per request. */
      webSearchRequests: schema.sessionStats.webSearchRequests,
      /** The part of `inputTokens` used in fast mode, which has its own price. */
      inputTokensFast: schema.sessionStats.inputTokensFast,
      /** The part of `outputTokens` used in fast mode. */
      outputTokensFast: schema.sessionStats.outputTokensFast,
      // The productivity counters, so the client can compute a tree-scoped
      // code-impact figure from the same `session_stats` rows the server-side
      // rollup (`session-tree-metrics.sql.ts`) sums — the Info/Summary tabs and the
      // analytics pages therefore cannot disagree. Additive: no existing field
      // changes meaning.
      /**
       * Lines written by the Edit, Write and MultiEdit calls: the length of the new text, not a
       * difference. Shell commands are not counted.
       */
      linesChanged: schema.sessionStats.linesChanged,
      /**
       * Number of Edit, Write and MultiEdit calls. A file edited twice counts twice. Shell commands are
       * not counted.
       */
      filesEditedWritten: schema.sessionStats.filesEditedWritten,
      /** Lines added by the file tools and by shell commands, by the known differences. */
      linesAdded: schema.sessionStats.linesAdded,
      /** Lines removed according to the same differences. */
      linesRemoved: schema.sessionStats.linesRemoved,
      /**
       * Number of Edit, Write and MultiEdit calls whose added and removed lines are known, from the
       * recorded difference or from the old and new text of the edit. `linesAdded` and `linesRemoved`
       * count these calls and the shell commands, which are not in this number.
       */
      diffLinesCoveredCalls: schema.sessionStats.diffLinesCoveredCalls,
      /**
       * Number of all Edit, Write and MultiEdit calls, failed and rejected ones included. When
       * `diffLinesCoveredCalls` is lower, added and removed lines may be missing. Files that shell commands
       * changed without known lines are in `shellFilesWithoutLines`.
       */
      diffLinesTotalCalls: schema.sessionStats.diffLinesTotalCalls,
      /** Number of shell commands (Bash and PowerShell calls). */
      shellCalls: schema.sessionStats.shellCalls,
      /**
       * Number of these commands whose recorded file changes are counted. Commands that run git to
       * move the working tree (`checkout`, `pull`, `merge`, `reset`, `stash` and similar) are left
       * out. Claude Code records changes only in some permission modes or when a setting asks for it,
       * so 0 does not prove that no file was changed.
       */
      shellChangeCalls: schema.sessionStats.shellChangeCalls,
      /** The part of `linesAdded` that comes from shell commands. */
      shellLinesAdded: schema.sessionStats.shellLinesAdded,
      /** The part of `linesRemoved` that comes from shell commands. */
      shellLinesRemoved: schema.sessionStats.shellLinesRemoved,
      /**
       * Number of files that shell commands changed without a recorded difference, so their lines are
       * unknown. A file counts once per command.
       */
      shellFilesWithoutLines: schema.sessionStats.shellFilesWithoutLines,
      /**
       * Cost in US dollars that OpenTelemetry reported for the sub-agent, given only when Log Hub
       * uses it instead of the cost of the transcript. Null otherwise.
       */
      otelCostUsd: sql<number | null>`(
        SELECT CASE WHEN o.v > COALESCE((
          SELECT sc_sa.cost::float FROM session_costs sc_sa
          WHERE sc_sa.session_id = ${schema.sessions.id}
        ), 0.0) THEN o.v END
        FROM (SELECT ${otelCost} AS v) o
      )`.mapWith((v: unknown) => (v == null ? null : Number(v))),
      // The TTL split of cacheWriteTokens (2026-11-23 session-logs-streaming), so the client
      // prices a sub-agent's cache writes from these stats alone, without its log part.
      // Additive and last, so every earlier key keeps its position.
      /** The part of `cacheWriteTokens` that is kept for 5 minutes. */
      cacheWrite5mTokens: schema.sessionStats.cacheWrite5mTokens,
      /** The part of `cacheWriteTokens` that is kept for 1 hour, which costs more. */
      cacheWrite1hTokens: schema.sessionStats.cacheWrite1hTokens,
    })
    .from(schema.sessions)
    .innerJoin(
      schema.sessionStats,
      eq(schema.sessionStats.sessionId, schema.sessions.id),
    )
    .where(
      and(
        inArray(schema.sessions.id, sessionRowIds),
        // Guard, same predicate as the server-side tree rollup: a descendant
        // whose `session_stats` row exists only because OTEL cost telemetry arrived
        // (no transcript ever uploaded) contributes nothing. Without it the client
        // would sum a node the server rollup skips, and the two figures would drift.
        sql`EXISTS (
          SELECT 1 FROM logs tl
          WHERE tl.session_id = ${schema.sessions.id}
            AND tl.log_type IN ('claude', 'claude-subagent')
        )`,
      ),
    );
}

/** Step (b): one tree row's metadata — never its body. */
interface TreeMetaRow extends DeltaCurrentRow {
  /** `sessions.session_id`. */
  sessionId: string;
  parentSessionId: string | null;
  workflowRunId: string | null;
  /** `sessions.agent_description` (sub-agent `.meta.json` description). */
  agentDescription: string | null;
  /** `sessions.workflow_phase` (sub-agent `.meta.json` workflow phase). */
  workflowPhase: string | null;
}

/** Step (c), first half (DD-7): what is known of one changed or new row — never its lines. */
interface SliceMeta {
  sid: number;
  t: DeltaLogTypeCode;
  /** False when the row was deleted between (b) and (c) — a rewrite. */
  exists: boolean;
  /** `logs.id` (0 when the row is gone). */
  logId: number;
  /** `updated_at` at read time (base 36 µs) — the next cursor's `ut`. */
  ut: string;
  len: number;
  /** Fingerprint at the client's `prevN` (`''` when `prevN = 0` or past the end). */
  fpPrev: string;
  /** Fingerprint at `len` — the next cursor's `fp`. */
  fpLen: string;
}

/** A row to slice: its key plus what the client already holds (`0` / `''` for a new row). */
interface SliceRequest {
  sid: number;
  t: DeltaLogTypeCode;
  prevN: number;
  prevFp: string;
}

/** Step (c), second half: the lines `(prevN, len]` of one row, read while streaming. */
export interface SliceTextRequest {
  logId: number;
  prevN: number;
  len: number;
  fpLen: string;
}

/**
 * A non-reload delta answer with every field resolved except the log lines, which are read one
 * block at a time while the answer is written (DD-7). `null` slices are empty (`[]`).
 */
export interface DeltaStreamPlan {
  rootArtisyn: SliceTextRequest | null;
  rootClaude: SliceTextRequest | null;
  subagentAppends: {
    sessionId: string;
    slice: SliceTextRequest | null;
    agentDescription: string | null;
    workflowPhase: string | null;
  }[];
  newSubagents: {
    sessionId: string;
    parentSessionId: string | null;
    workflowRunId: string | null;
    agentDescription: string | null;
    workflowPhase: string | null;
    slice: SliceTextRequest | null;
  }[];
  subagentStats: Record<string, SubagentStatsRow>;
  workflows: WorkflowRun[] | null;
  liveness: SessionLogsDeltaLiveness;
  serverTime: string;
  cursor: string;
}

/** `reload` answers stay plain JSON; anything else is streamed from the plan. */
export type DeltaPrepared =
  | { reload: true; response: SessionLogsDeltaReload }
  | { reload: false; plan: DeltaStreamPlan };

const CODE_BY_LOG_TYPE: Readonly<Record<string, DeltaLogTypeCode>> = {
  artisyn: 'a',
  claude: 'c',
  'claude-subagent': 's',
};

function sliceKey(sid: number, t: DeltaLogTypeCode): string {
  return `${sid}:${t}`;
}

function byString(x: { sessionId: string }, y: { sessionId: string }): number {
  return x.sessionId < y.sessionId ? -1 : x.sessionId > y.sessionId ? 1 : 0;
}

type DbScalar = string | number | null;

/** Fingerprint of line `n`, counted from 1, of the `logs` row `l` of the surrounding query. */
function lineFingerprintSql(n: SQL): SQL {
  return sql`(
    SELECT left(md5((b.body -> (${n} - 1 - b.first_line))::text), 12)
      FROM ${sql.raw(logBlocksText('l'))} AS b
     WHERE b.first_line < ${n} AND b.first_line + b.line_count >= ${n}
  )`;
}

/**
 * Incremental session logs for the Session Map (session-map DD-6..8): only what changed since
 * the client's cursor, a `reload` when the stored logs no longer extend what the client holds.
 * Access is checked by the caller (`resolveSessionLogsAccess`) — this service sees only the
 * root's `sessions.id`.
 *
 * Two phases (2026-11-23 session-logs-streaming DD-7): `prepareDelta` decides everything from
 * metadata before the first byte (404, stale/growth checks, stats, workflows, cursor);
 * `writeDelta` then streams the answer, reading the new lines block by block as raw JSON text.
 */
@Injectable()
export class SessionLogsDeltaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly bodies: LogBodyText,
    private readonly transcriptWorkflows: TranscriptWorkflows,
  ) {}

  async prepareDelta(
    sessionRowId: number,
    cursor: string | undefined,
    now: Date,
  ): Promise<DeltaPrepared> {
    const serverTime = now.toISOString();
    const reload: DeltaPrepared = {
      reload: true,
      response: { reload: true, serverTime },
    };

    // (a) the session tree, metadata only.
    const descendantsMap = await getDescendantSessionIds(this.db, [
      sessionRowId,
    ]);
    const descendantIds = descendantsMap.get(sessionRowId) ?? [];
    const treeIds = new Set<number>([sessionRowId, ...descendantIds]);

    // (b) metadata of every tree row: the root's artisyn + claude rows, a descendant's
    // claude-subagent row only (the /logs rule).
    const meta = await this.readTreeMeta(sessionRowId, descendantIds);
    if (!meta.some((r) => r.sid === sessionRowId && r.t === 'c')) {
      throw new NotFoundException('Session logs not found');
    }

    const classified = classifyDeltaRows(
      decodeDeltaCursor(cursor),
      meta,
      treeIds,
    );
    if (classified.stale.length > 0) return reload;

    // (c) length and fingerprints of the changed and new rows only — no lines yet.
    const requests: SliceRequest[] = [
      ...classified.changed.map(({ current, prev }) => ({
        sid: current.sid,
        t: current.t,
        prevN: prev.n,
        prevFp: prev.fp,
      })),
      ...classified.new.map((row) => ({
        sid: row.sid,
        t: row.t,
        prevN: 0,
        prevFp: '',
      })),
    ];
    const sliceMetas = await this.readSliceMeta(requests);
    const sliceMetaByKey = new Map<string, SliceMeta>();
    for (const s of sliceMetas) sliceMetaByKey.set(sliceKey(s.sid, s.t), s);

    const nextCursor: DeltaCursorRow[] = classified.unchanged.map(
      ({ prev }) => prev,
    );
    const textByKey = new Map<string, SliceTextRequest>();
    for (const req of requests) {
      const slice = sliceMetaByKey.get(sliceKey(req.sid, req.t));
      // A row deleted between (b) and (c) is a rewrite too.
      if (
        slice === undefined ||
        !slice.exists ||
        checkGrowth(req.prevN, req.prevFp, slice.len, slice.fpPrev) === 'stale'
      ) {
        return reload;
      }
      textByKey.set(sliceKey(req.sid, req.t), {
        logId: slice.logId,
        prevN: req.prevN,
        len: slice.len,
        fpLen: slice.fpLen,
      });
      nextCursor.push({
        sid: req.sid,
        t: req.t,
        ut: slice.ut,
        n: slice.len,
        fp: slice.fpLen,
      });
    }

    const metaBySid = new Map<number, TreeMetaRow>();
    for (const r of meta) if (r.t === 's') metaBySid.set(r.sid, r);

    const subagentAppends: DeltaStreamPlan['subagentAppends'] = [];
    for (const { current } of classified.changed) {
      if (current.t !== 's') continue;
      const slice = textByKey.get(sliceKey(current.sid, 's')) ?? null;
      const row = metaBySid.get(current.sid);
      if (row === undefined) continue;
      // A meta-only re-upload (no new lines) still reaches the client when it carries
      // labels (DD-15); an old client skips empty-line appends.
      const hasMeta =
        row.agentDescription !== null || row.workflowPhase !== null;
      const lineCount = slice === null ? 0 : slice.len - slice.prevN;
      if (lineCount === 0 && !hasMeta) continue;
      subagentAppends.push({
        sessionId: row.sessionId,
        slice,
        agentDescription: row.agentDescription,
        workflowPhase: row.workflowPhase,
      });
    }

    const newSubagents: DeltaStreamPlan['newSubagents'] = [];
    for (const current of classified.new) {
      if (current.t !== 's') continue;
      const row = metaBySid.get(current.sid);
      if (row === undefined) continue;
      newSubagents.push({
        sessionId: row.sessionId,
        parentSessionId: row.parentSessionId,
        workflowRunId: row.workflowRunId,
        agentDescription: row.agentDescription,
        workflowPhase: row.workflowPhase,
        slice: textByKey.get(sliceKey(current.sid, 's')) ?? null,
      });
    }
    newSubagents.sort(byString);
    subagentAppends.sort(byString);

    // (d) stats of the new and changed sub-agents, (e) the root's OTEL state.
    const movedSubagentIds = requests
      .filter((r) => r.t === 's')
      .map((r) => r.sid);
    const rootClaudeMoved = requests.some(
      (r) => r.sid === sessionRowId && r.t === 'c',
    );
    const newSubagentAppeared = classified.new.some((r) => r.t === 's');
    const [statsRows, otelState, workflows] = await Promise.all([
      movedSubagentIds.length > 0
        ? selectSubagentStats(this.db, movedSubagentIds, sessionRowId)
        : Promise.resolve([]),
      readOtelStateRow(this.db, sessionRowId),
      // (f) workflows only when the root claude log moved or a new agent appeared.
      rootClaudeMoved || newSubagentAppeared
        ? this.readWorkflows(sessionRowId, meta)
        : Promise.resolve(null),
    ]);

    const subagentStats: Record<string, SubagentStatsRow> = {};
    for (const { sessionId, ...stats } of statsRows) {
      subagentStats[sessionId] = stats;
    }

    return {
      reload: false,
      plan: {
        rootArtisyn: textByKey.get(sliceKey(sessionRowId, 'a')) ?? null,
        rootClaude: textByKey.get(sliceKey(sessionRowId, 'c')) ?? null,
        subagentAppends,
        newSubagents,
        subagentStats,
        workflows,
        liveness: computeOtelLiveness(otelState, now),
        serverTime,
        cursor: encodeDeltaCursor(nextCursor),
      },
    };
  }

  /**
   * Writes a non-reload answer in the former key order (`reload,rootArtisynLines,
   * rootClaudeLines,subagentAppends,newSubagents,subagentStats,workflows,liveness,serverTime,
   * cursor`). Every `lines` / `logs` value is the raw slice text from Postgres, never parsed;
   * entry metadata is `JSON.stringify`-ed in the former key order. A row that no longer extends
   * the length the plan was made from throws — after the first byte, so the caller aborts. All
   * lines are read in one snapshot.
   *
   * `stripPersonal` (FR-23, a viewer who is not the session owner): the root artisyn slice goes
   * through `stripArtisynBodyText`. The cursor fingerprints are computed from the stored rows,
   * never from the text sent, so the projection does not disturb them.
   */
  async writeDelta(
    res: Response,
    plan: DeltaStreamPlan,
    stripPersonal = false,
  ): Promise<void> {
    await this.bodies.snapshot(async (tx) => {
      await writeChunk(res, '{"reload":false,"rootArtisynLines":');
      await this.writeSlice(
        res,
        tx,
        plan.rootArtisyn,
        stripPersonal ? stripArtisynBodyText : undefined,
      );
      await writeChunk(res, ',"rootClaudeLines":');
      await this.writeSlice(res, tx, plan.rootClaude);
      await writeChunk(res, ',"subagentAppends":[');
      let first = true;
      for (const a of plan.subagentAppends) {
        await writeChunk(
          res,
          `${first ? '' : ','}{"sessionId":${JSON.stringify(a.sessionId)},"lines":`,
        );
        await this.writeSlice(res, tx, a.slice);
        await writeChunk(
          res,
          `,"agentDescription":${JSON.stringify(a.agentDescription)},"workflowPhase":${JSON.stringify(a.workflowPhase)}}`,
        );
        first = false;
      }
      await writeChunk(res, '],"newSubagents":[');
      first = true;
      for (const s of plan.newSubagents) {
        await writeChunk(
          res,
          `${first ? '' : ','}{"sessionId":${JSON.stringify(s.sessionId)},"parentSessionId":${JSON.stringify(s.parentSessionId)},"workflowRunId":${JSON.stringify(s.workflowRunId)},"agentDescription":${JSON.stringify(s.agentDescription)},"workflowPhase":${JSON.stringify(s.workflowPhase)},"logs":`,
        );
        await this.writeSlice(res, tx, s.slice);
        await writeChunk(res, '}');
        first = false;
      }
    });
    await writeChunk(
      res,
      `],"subagentStats":${JSON.stringify(plan.subagentStats)},"workflows":${JSON.stringify(plan.workflows)},"liveness":${JSON.stringify(plan.liveness)},"serverTime":${JSON.stringify(plan.serverTime)},"cursor":${JSON.stringify(plan.cursor)}}`,
    );
    res.end();
  }

  /**
   * Lines `(prevN, len]` of one row as a JSON array. Bounded by `len`, so lines appended after the
   * metadata read wait for the next poll and the issued cursor stays exact.
   */
  private async writeSlice(
    res: Response,
    tx: DrizzleTx,
    slice: SliceTextRequest | null,
    project?: LinesProjection,
  ): Promise<void> {
    if (slice === null || slice.len <= slice.prevN) {
      await writeChunk(res, '[]');
      return;
    }
    if (!(await this.stillExtends(tx, slice))) {
      throw new Error('Session log row changed while the delta was streamed');
    }
    const { logId, prevN, len } = slice;
    await writeChunk(res, '[');
    for await (const piece of this.bodies.innerTextOfLines(
      tx,
      logId,
      prevN,
      len,
      project,
    )) {
      await writeChunk(res, piece);
    }
    await writeChunk(res, ']');
  }

  /** Step (b). */
  private async readTreeMeta(
    rootId: number,
    descendantIds: number[],
  ): Promise<TreeMetaRow[]> {
    const descendantsLiteral = `{${descendantIds.join(',')}}`;
    const result = await this.db.execute(sql`
      SELECT s.id, s.session_id, s.parent_session_id, s.workflow_run_id,
             s.agent_description, s.workflow_phase, l.log_type,
             floor(extract(epoch from l.updated_at) * 1000000)::bigint AS ut
        FROM sessions s
        JOIN logs l ON l.session_id = s.id
       WHERE (s.id = ${rootId} AND l.log_type IN ('artisyn', 'claude'))
          OR (s.id = ANY(${descendantsLiteral}::int[])
              AND l.log_type = 'claude-subagent')
    `);
    const rows = result.rows as unknown as {
      id: DbScalar;
      session_id: string;
      parent_session_id: string | null;
      workflow_run_id: string | null;
      agent_description: string | null;
      workflow_phase: string | null;
      log_type: string;
      ut: DbScalar;
    }[];
    const out: TreeMetaRow[] = [];
    for (const r of rows) {
      const t = CODE_BY_LOG_TYPE[r.log_type];
      if (t === undefined || r.ut === null) continue;
      out.push({
        sid: Number(r.id),
        t,
        ut: microsToUt(r.ut),
        sessionId: r.session_id,
        parentSessionId: r.parent_session_id,
        workflowRunId: r.workflow_run_id,
        agentDescription: r.agent_description ?? null,
        workflowPhase: r.workflow_phase ?? null,
      });
    }
    return out;
  }

  /**
   * Step (c), metadata half: per row, in one statement so length and fingerprints come from the
   * same body version — the length, the fingerprint at the client's `prevN` and at the new length
   * (`lineFingerprintSql`, the expression the cursor is issued with), read from the block that
   * holds the line. No lines leave the database. A non-array body counts as `[]`.
   */
  private async readSliceMeta(requests: SliceRequest[]): Promise<SliceMeta[]> {
    if (requests.length === 0) return [];
    const values = sql.join(
      requests.map(
        (r) =>
          sql`(${r.sid}::int, ${DELTA_LOG_TYPES[r.t]}::text, ${r.prevN}::int, ${r.prevFp}::text)`,
      ),
      sql`, `,
    );
    const result = await this.db.execute(sql`
      SELECT v.sid, v.log_type, l.id AS log_id,
             floor(extract(epoch from l.updated_at) * 1000000)::bigint AS ut,
             x.len, f.fp_prev, f.fp_len
        FROM (VALUES ${values}) v(sid, log_type, prev_n, prev_fp)
        LEFT JOIN logs l ON l.session_id = v.sid AND l.log_type = v.log_type
        LEFT JOIN LATERAL (
          SELECT COALESCE(${sql.raw(logLineCountText('l'))}, 0) AS len
        ) x ON true
        LEFT JOIN LATERAL (
          SELECT
            CASE WHEN v.prev_n > 0 AND x.len >= v.prev_n
                 THEN ${lineFingerprintSql(sql`v.prev_n`)}
                 ELSE '' END AS fp_prev,
            CASE WHEN x.len > 0
                 THEN ${lineFingerprintSql(sql`x.len`)}
                 ELSE '' END AS fp_len
        ) f ON true
    `);
    const rows = result.rows as unknown as {
      sid: DbScalar;
      log_type: string;
      log_id: DbScalar;
      ut: DbScalar;
      len: DbScalar;
      fp_prev: string | null;
      fp_len: string | null;
    }[];
    const out: SliceMeta[] = [];
    for (const r of rows) {
      const t = CODE_BY_LOG_TYPE[r.log_type];
      if (t === undefined) continue;
      const exists = r.log_id !== null && r.ut !== null;
      out.push({
        sid: Number(r.sid),
        t,
        exists,
        logId: exists ? Number(r.log_id) : 0,
        ut: exists ? microsToUt(r.ut as string | number) : '',
        len: Number(r.len ?? 0),
        fpPrev: r.fp_prev ?? '',
        fpLen: r.fp_len ?? '',
      });
    }
    return out;
  }

  /** True while the row still extends the version the metadata saw. */
  private async stillExtends(
    tx: DrizzleTx,
    { logId, len, fpLen }: SliceTextRequest,
  ): Promise<boolean> {
    const result = await tx.execute(sql`
      SELECT (COALESCE(${sql.raw(logLineCountText('l'))}, 0) >= ${len}::int
          AND ${lineFingerprintSql(sql`${len}::int`)} = ${fpLen}::text) AS ok
        FROM logs l
       WHERE l.id = ${logId}
    `);
    return (result.rows as { ok: boolean | null }[])[0]?.ok === true;
  }

  /** Step (f): the full workflow list, linked to the tree's agents exactly as `/logs` does. */
  private async readWorkflows(
    rootId: number,
    meta: readonly TreeMetaRow[],
  ): Promise<WorkflowRun[]> {
    const workflows = await this.transcriptWorkflows.read(rootId);
    const linkageRows: WorkflowLinkageRow[] = meta
      .filter((r) => r.t === 's')
      .map((r) => ({
        subSessionId: r.sessionId,
        parentSessionId: r.parentSessionId,
        workflowRunId: r.workflowRunId,
      }));
    resolveWorkflowAgentLinkage(workflows, linkageRows);
    return workflows;
  }
}
