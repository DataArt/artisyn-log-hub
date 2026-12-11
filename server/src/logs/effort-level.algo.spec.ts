/**
 * Table test for docs/knowledgebase/algorithms/effort-level.md: every row of
 * docs/algorithm-examples/effort-level.json runs against the shared `@loghub/pricing` effort
 * rules and `computeCostSplit`. A second table runs `computeCostSplit` over the client-side rows
 * of cost-formula.json: its total must be `computeCostBreakdown`'s and its groups must sum to it.
 * The client runs the same rows (`client/src/viewer/lib/effort-level.algo.test.ts`).
 */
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
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';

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

const rows = loadExamples<EffortInput, EffortExpected>('effort-level');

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

describe('computeCostSplit over cost-formula rows', () => {
  const costRows = loadExamples<
    { tokens: DocTokens; calls?: DocTokens[]; pricing: DocPricing },
    unknown
  >('cost-formula').filter((row) => row.only !== 'server');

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
