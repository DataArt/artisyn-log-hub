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
import {
  teamSessionFilterSql,
  type TeamRowScope,
} from './team-member-repos.sql';

// Calls, tokens and cost of one part of a level (`GET …/sessions/:sessionId/effort`).
/** Calls, tokens and cost of one part of a session. */
export interface SessionEffortPart {
  /**
   * Number of calls of the Claude API. 0 for a session recorded before Log Hub counted calls by
   * effort level; its tokens and cost are still there.
   */
  calls: number;
  /** Input tokens, without the prompt cache. */
  inputTokens: number;
  /** Output tokens. */
  outputTokens: number;
  /** Tokens read from the prompt cache. */
  cacheReadTokens: number;
  /** Tokens written to the prompt cache. */
  cacheWriteTokens: number;
  /**
   * Cost in US dollars. Null when the cost of the whole session is unknown, because some model has
   * no price.
   */
  cost: number | null;
}

// One effort level of the session tree.
/** One effort level of a session. */
export interface SessionEffortLevel {
  /**
   * Effort level, such as `low`, `medium` or `high`. Null for calls whose level was not reported.
   */
  effort: string | null;
  /** The calls of the session itself. */
  lead: SessionEffortPart;
  /** The calls of its sub-agents. */
  subagents: SessionEffortPart;
  /**
   * All calls at this level. Can be more than `lead` and `subagents` together: it also has the
   * calls outside the transcripts, such as generating the title, and cost that only OpenTelemetry
   * reported for sub-agents.
   */
  total: SessionEffortPart;
}

// One (model, level) row of the session tree.
/** One model at one effort level. */
export interface SessionEffortModelRow {
  /** Id of the model. Null when it is unknown. */
  model: string | null;
  /** Effort level. Null when it was not reported. */
  effort: string | null;
  /**
   * Number of calls of the Claude API. 0 for a session recorded before Log Hub counted calls by
   * effort level; its tokens and cost are still there.
   */
  calls: number;
  /** Output tokens of these calls. */
  outputTokens: number;
  /** Cost in US dollars. Null when the cost of the whole session is unknown. */
  cost: number | null;
}

// One stream (the lead at one level, or one sub-agent at one level) above its model default.
/** The session itself or one of its sub-agents, running above the default level of its model. */
export interface SessionEffortStream {
  /** `lead` for the session itself, `subagent` for a sub-agent. */
  kind: 'lead' | 'subagent';
  /** Id of the model. Null when it is unknown. */
  model: string | null;
  /** The effort level it ran at. */
  effort: string;
  /** The level the model uses when none is set. Null when Log Hub does not know it. */
  defaultEffort: string | null;
}

// The above-default hint (FR-7): the measured numbers of the calls above their model default.
/** The calls that ran at a higher effort level than the default of their model. */
export interface SessionEffortAboveDefault {
  /** Output tokens of these calls. */
  outputTokens: number;
  /** Cost of these calls in US dollars. Null when the cost of the session is unknown. */
  cost: number | null;
  /** Their share of the output tokens of the session, 0 to 1. */
  outputShare: number;
  /** Their share of the cost of the session, 0 to 1. Null when that cost is unknown or 0. */
  costShare: number | null;
  /** The levels above the default that were used, from low to high. */
  levels: string[];
  /**
   * What ran at these levels: one entry for each level of the session itself and of each sub-agent.
   */
  streams: SessionEffortStream[];
}

// `GET /api/v1/repositories/:repoId/sessions/:sessionId/effort`.
/** Cost of a session by effort level and model. */
export interface SessionEffortResponse {
  /** The whole session, sub-agents and calls outside the transcripts included. */
  total: {
    /** Cost in US dollars. Null when a model has no price or nothing is recorded. */
    cost: number | null;
    /**
     * Number of calls of the Claude API. 0 for a session recorded before Log Hub counted calls by
     * effort level; its tokens and cost are still there.
     */
    calls: number;
    /** Output tokens of these calls. */
    outputTokens: number;
  };
  /**
   * The effort level with the most output tokens, sub-agents included. Null when it was not
   * reported or nothing is recorded.
   */
  dominantEffort: string | null;
  /**
   * One entry for each effort level the session ran at, from low to high; calls without a reported
   * level are one more entry.
   */
  levels: SessionEffortLevel[];
  /** The same calls by model and effort level. */
  models: SessionEffortModelRow[];
  /** The calls above the default level of their model. Null when there were none. */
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
    scope: TeamRowScope,
  ): Promise<number | null> {
    if (repoIds.length === 0) return null;
    const ownerFilter = teamSessionFilterSql(scope, {
      logsAlias: 'l',
      rootId: sql`l.session_id`,
      repoId: sql`lr.repo_id`,
    });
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
