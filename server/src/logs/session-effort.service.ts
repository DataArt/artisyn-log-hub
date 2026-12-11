import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  compareEffort,
  dominantEffort,
  isAboveDefault,
  modelDefaultEffort,
} from '@loghub/pricing';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  loadTreeEffortSplit,
  type TreeEffortSplitRow,
} from './session-effort.sql';
import { loadTreeCostRows, readTreeCost } from './session-tree-cost.sql';

/** Calls, tokens and cost of one part of a level (`GET …/sessions/:sessionId/effort`). */
export interface SessionEffortPart {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** USD; null when the session's total cost is null (some part unpriced). */
  cost: number | null;
}

/** One effort level of the session tree. */
export interface SessionEffortLevel {
  /** null = not reported (also the OTEL excess of old sub-agents and unmatched utility calls). */
  effort: string | null;
  lead: SessionEffortPart;
  subagents: SessionEffortPart;
  /** lead + subagents + utility calls + the old-sub-agent OTEL excess. */
  total: SessionEffortPart;
}

/** One (model, level) row of the session tree. */
export interface SessionEffortModelRow {
  model: string | null;
  effort: string | null;
  calls: number;
  outputTokens: number;
  cost: number | null;
}

/** One stream (the lead at one level, or one sub-agent at one level) above its model default. */
export interface SessionEffortStream {
  kind: 'lead' | 'subagent';
  model: string | null;
  effort: string;
  defaultEffort: string | null;
}

/** The above-default hint (FR-7): the measured numbers of the calls above their model default. */
export interface SessionEffortAboveDefault {
  outputTokens: number;
  cost: number | null;
  /** Share of the tree's output tokens. */
  outputShare: number;
  /** Share of the tree's cost; null when the cost is null or zero. */
  costShare: number | null;
  /** The distinct levels above default, low → max. */
  levels: string[];
  streams: SessionEffortStream[];
}

/** `GET /api/v1/repositories/:repoId/sessions/:sessionId/effort`. */
export interface SessionEffortResponse {
  total: { cost: number | null; calls: number; outputTokens: number };
  /** Most output tokens over transcript calls; null = not reported or nothing recorded. */
  dominantEffort: string | null;
  levels: SessionEffortLevel[];
  models: SessionEffortModelRow[];
  aboveDefault: SessionEffortAboveDefault | null;
}

function emptyPart(): SessionEffortPart {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cost: 0,
  };
}

function addRow(part: SessionEffortPart, row: TreeEffortSplitRow): void {
  part.calls += row.calls;
  part.inputTokens += row.inputTokens;
  part.outputTokens += row.outputTokens;
  part.cacheReadTokens += row.cacheReadTokens;
  part.cacheWriteTokens += row.cacheWriteTokens;
  part.cost = (part.cost ?? 0) + (row.cost ?? 0);
}

/**
 * Builds the response from a tree's `tree_effort_split` rows and its total cost
 * (`resolveSessionTotalCost`). With a null total every cost is null (a partial sum would
 * under-report); otherwise `Σ levels[].total.cost = total.cost` (the split's rows sum to it).
 * The dominant level and the above-default test cover transcript calls only (lead, sub-agents).
 */
export function buildSessionEffortView(
  rows: readonly TreeEffortSplitRow[],
  totalCost: number | null,
): SessionEffortResponse {
  const priced = totalCost != null;
  const nullCosts = (p: SessionEffortPart): SessionEffortPart =>
    priced ? p : { ...p, cost: null };

  const levels = new Map<
    string,
    {
      lead: SessionEffortPart;
      subagents: SessionEffortPart;
      total: SessionEffortPart;
    }
  >();
  const models = new Map<string, SessionEffortModelRow>();
  const dominantSums = new Map<string, number>();
  let calls = 0;
  let outputTokens = 0;
  const above = { outputTokens: 0, cost: 0 };
  const aboveLevels = new Set<string>();
  const streams: (SessionEffortStream & { sessionRowId: number })[] = [];

  for (const row of rows) {
    calls += row.calls;
    outputTokens += row.outputTokens;

    let level = levels.get(row.effort);
    if (!level) {
      level = { lead: emptyPart(), subagents: emptyPart(), total: emptyPart() };
      levels.set(row.effort, level);
    }
    addRow(level.total, row);
    if (row.part === 'lead') addRow(level.lead, row);
    if (row.part === 'subagent') addRow(level.subagents, row);

    const modelKey = JSON.stringify([row.modelId, row.effort]);
    const m = models.get(modelKey) ?? {
      model: row.modelId === '' ? null : row.modelId,
      effort: row.effort === '' ? null : row.effort,
      calls: 0,
      outputTokens: 0,
      cost: 0,
    };
    m.calls += row.calls;
    m.outputTokens += row.outputTokens;
    m.cost = (m.cost ?? 0) + (row.cost ?? 0);
    models.set(modelKey, m);

    if (row.part === 'lead' || row.part === 'subagent') {
      dominantSums.set(
        row.effort,
        (dominantSums.get(row.effort) ?? 0) + row.outputTokens,
      );
      const model = row.modelId === '' ? null : row.modelId;
      const effort = row.effort === '' ? null : row.effort;
      if (effort !== null && isAboveDefault(effort, model) === true) {
        above.outputTokens += row.outputTokens;
        above.cost += row.cost ?? 0;
        aboveLevels.add(effort);
        streams.push({
          kind: row.part === 'lead' ? 'lead' : 'subagent',
          model,
          effort,
          defaultEffort: modelDefaultEffort(model),
          sessionRowId: row.sessionRowId,
        });
      }
    }
  }

  const toEffort = (e: string): string | null => (e === '' ? null : e);
  const levelList: SessionEffortLevel[] = [...levels.entries()]
    .map(([effort, l]) => ({
      effort: toEffort(effort),
      lead: nullCosts(l.lead),
      subagents: nullCosts(l.subagents),
      total: nullCosts(l.total),
    }))
    .sort((a, b) => compareEffort(a.effort, b.effort));

  const modelList = [...models.values()]
    .map((m) => (priced ? m : { ...m, cost: null }))
    .sort(
      (a, b) =>
        (a.model ?? '￿').localeCompare(b.model ?? '￿') ||
        compareEffort(a.effort, b.effort),
    );

  const dominant = dominantEffort(
    [...dominantSums].map(([effort, tokens]) => ({
      effort: toEffort(effort),
      outputTokens: tokens,
    })),
  );

  const aboveDefault: SessionEffortAboveDefault | null =
    streams.length === 0
      ? null
      : {
          outputTokens: above.outputTokens,
          cost: priced ? above.cost : null,
          outputShare: outputTokens > 0 ? above.outputTokens / outputTokens : 0,
          costShare: priced && totalCost !== 0 ? above.cost / totalCost : null,
          levels: [...aboveLevels].sort(compareEffort),
          streams: streams
            .sort(
              (a, b) =>
                (a.kind === b.kind ? 0 : a.kind === 'lead' ? -1 : 1) ||
                a.sessionRowId - b.sessionRowId ||
                compareEffort(a.effort, b.effort),
            )
            .map(({ kind, model, effort, defaultEffort }) => ({
              kind,
              model,
              effort,
              defaultEffort,
            })),
        };

  return {
    total: { cost: totalCost, calls, outputTokens },
    dominantEffort: dominant,
    levels: levelList,
    models: modelList,
    aboveDefault,
  };
}

/**
 * The session Info tab's effort split (2026-12-11 effort-level-per-call, FR-3 / FR-7): reads only
 * `session_effort_costs`, `session_costs`, `session_stats` and the root's OTEL calls — never a
 * log body or `session_call_tokens`.
 */
@Injectable()
export class SessionEffortService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /**
   * `sessions.id` of a non-deleted session the caller may see through `repoIds`, or `null`
   * (the lookup of the other per-session routes; it joins only the logs' metadata).
   */
  async findSessionDbId(
    repoIds: number[],
    sessionId: string,
    visibleUserIds: number[] | null,
  ): Promise<number | null> {
    if (repoIds.length === 0) return null;
    const ownerFilter =
      visibleUserIds === null
        ? sql``
        : sql`AND l.user_id = ANY(${`{${visibleUserIds.join(',')}}`}::int[])`;
    const result = await this.db.execute(sql`
      SELECT s.id
      FROM sessions s
      JOIN logs l ON l.session_id = s.id
      JOIN log_repositories lr ON lr.log_id = l.id
      WHERE s.session_id = ${sessionId}
        AND s.deleted = false
        AND lr.repo_id = ANY(${`{${repoIds.join(',')}}`}::int[])
        ${ownerFilter}
      LIMIT 1
    `);
    const row = result.rows[0] as { id: string | number } | undefined;
    return row === undefined ? null : Number(row.id);
  }

  /** The split of the tree rooted at `sessionDbId` (`null` → the empty answer). */
  async getSessionEffort(
    sessionDbId: number | null,
  ): Promise<SessionEffortResponse> {
    if (sessionDbId === null) return buildSessionEffortView([], null);
    const [splits, costs] = await Promise.all([
      loadTreeEffortSplit(this.db, [sessionDbId]),
      loadTreeCostRows(this.db, [sessionDbId]),
    ]);
    const total = readTreeCost(costs.get(sessionDbId)).total;
    return buildSessionEffortView(splits.get(sessionDbId) ?? [], total);
  }
}
