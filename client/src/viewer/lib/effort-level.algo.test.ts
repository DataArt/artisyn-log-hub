/**
 * Table test for docs/knowledgebase/algorithms/effort-level.md on the client: the same rows as
 * the server test (`server/src/logs/effort-level.algo.spec.ts`), against the shared
 * `@loghub/pricing` effort rules and `computeCostSplit` the client imports, plus the
 * `computeCostSplit` total check over the client-side cost-formula.json rows.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  compareEffort,
  computeCostBreakdown,
  computeCostSplit,
  dominantEffort,
  isAboveDefault,
  modelDefaultEffort,
  type CallTokens,
  type CostRates,
  type CostSplitGroup,
  type CostSplitTokens,
  type PricingTier,
} from '@loghub/pricing';

// Vite would transform the .cjs loader as ESM; node's own require loads it as-is.
const loader: typeof import('../../../../scripts/algo-docs/load-examples.cjs') =
  createRequire(import.meta.url)(
    '../../../../scripts/algo-docs/load-examples.cjs',
  );

/** Token counts in `session_stats` column names, as the rows write them; omitted = 0. */
interface DocTokens {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
  webSearchRequests?: number;
  inputTokensFast?: number;
  outputTokensFast?: number;
}

type DocPricing = Omit<CostRates, 'tiers'> & { tiers?: PricingTier[] | null };

type EffortInput =
  | { kind: 'order'; values: (string | null)[] }
  | { kind: 'default'; model: string | null }
  | { kind: 'above'; effort: string | null; model: string | null }
  | {
      kind: 'dominant';
      rows: { effort: string | null; outputTokens: number }[];
    }
  | {
      kind: 'split';
      tokens: DocTokens;
      calls?: DocTokens[];
      callGroups?: (string | null)[];
      callWebSearch?: number[];
      pricing: DocPricing;
    };

type DocGroup = CostSplitGroup & { effort: string | null };

interface EffortExpected {
  sorted?: (string | null)[];
  defaultEffort?: string | null;
  aboveDefault?: boolean | null;
  dominantEffort?: string | null;
  total?: number;
  groups?: DocGroup[];
}

function callTokens(t: DocTokens): CallTokens {
  return {
    input: t.inputTokens ?? 0,
    output: t.outputTokens ?? 0,
    cacheRead: t.cacheReadTokens ?? 0,
    cacheWrite5m: t.cacheWrite5mTokens ?? 0,
    cacheWrite1h: t.cacheWrite1hTokens ?? 0,
    inputFast: t.inputTokensFast ?? 0,
    outputFast: t.outputTokensFast ?? 0,
  };
}

function splitTokens(
  tokens: DocTokens,
  calls?: DocTokens[],
  callGroups?: (string | null)[],
  callWebSearch?: number[],
): CostSplitTokens {
  return {
    ...callTokens(tokens),
    webSearchRequests: tokens.webSearchRequests ?? 0,
    ...(calls ? { calls: calls.map(callTokens) } : {}),
    ...(callGroups ? { callGroups } : {}),
    ...(callWebSearch ? { callWebSearch } : {}),
  };
}

/** The split's groups as doc rows, sorted by level (not reported last). */
function docGroups(groups: Map<string | null, CostSplitGroup>): DocGroup[] {
  return [...groups.entries()]
    .sort(([a], [b]) => compareEffort(a, b))
    .map(([effort, g]) => ({ effort, ...g }));
}

describe('effort-level (shared @loghub/pricing rules)', () => {
  const rows = loader.loadExamples<EffortInput, EffortExpected>('effort-level');

  it.each(rows)('$id', ({ input, expected }) => {
    switch (input.kind) {
      case 'order':
        expect([...input.values].sort(compareEffort)).toEqual(expected.sorted);
        return;
      case 'default':
        expect(modelDefaultEffort(input.model)).toBe(expected.defaultEffort);
        return;
      case 'above':
        expect(isAboveDefault(input.effort, input.model)).toBe(
          expected.aboveDefault,
        );
        return;
      case 'dominant':
        expect(dominantEffort(input.rows)).toBe(expected.dominantEffort);
        return;
      case 'split': {
        const split = computeCostSplit(
          splitTokens(
            input.tokens,
            input.calls,
            input.callGroups,
            input.callWebSearch,
          ),
          input.pricing,
        );
        expect(Math.abs(split.total - (expected.total ?? NaN))).toBeLessThan(
          1e-9,
        );
        const got = docGroups(split.groups);
        const want = expected.groups ?? [];
        expect(got.map((g) => g.effort)).toEqual(want.map((g) => g.effort));
        got.forEach((g, i) => {
          const { cost, ...counts } = g;
          const { cost: wantCost, ...wantCounts } = want[i];
          expect(counts).toEqual(wantCounts);
          expect(Math.abs(cost - wantCost)).toBeLessThan(1e-9);
        });
        const sum = got.reduce((s, g) => s + g.cost, 0);
        expect(Math.abs(sum - split.total)).toBeLessThan(1e-9);
        return;
      }
    }
  });
});

describe('computeCostSplit over cost-formula rows', () => {
  const costRows = loader
    .loadExamples<
      { tokens: DocTokens; calls?: DocTokens[]; pricing: DocPricing },
      unknown
    >('cost-formula')
    .filter((row) => row.only !== 'server');

  it.each(costRows)('$id', ({ input }) => {
    const groups = input.calls?.map((_, i) => (i % 2 === 0 ? 'high' : null));
    const tokens = splitTokens(input.tokens, input.calls, groups);
    const split = computeCostSplit(tokens, input.pricing);
    expect(split.total).toBe(computeCostBreakdown(tokens, input.pricing).total);
    let sum = 0;
    for (const g of split.groups.values()) sum += g.cost;
    expect(Math.abs(sum - split.total)).toBeLessThan(1e-9);
  });
});
