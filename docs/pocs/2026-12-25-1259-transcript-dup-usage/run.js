#!/usr/bin/env node
'use strict';

/** Runs every transcript token / cost sum of Log Hub over the fixtures. Async: the SDK is async. */

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const p = require('./dist/product.js');
const f = require('./fixtures.js');

const RATES = {
  priceIn: 5, priceOut: 25, priceCacheR: 0.5, priceCacheW5m: 6.25, priceCacheW1h: 10, priceWebSearch: 0.01,
};
const PRICING = { [f.MODEL]: { ...RATES, charsPerToken: null, contextLength: 200000 } };
const row = (cost, i, o, r, w5, w1, tools, turns) => ({
  cost: Number(cost.toFixed(6)), tokens: [i, o, r, w5, w1].join('/'), tools, turns,
});

function expectedOf(calls, tools, turns) {
  const s = calls.reduce((a, c) => a.map((v, k) => v + f.CALLS[c][k]), [0, 0, 0, 0, 0]);
  const cost = (s[0] * 5 + s[1] * 25 + s[2] * 0.5 + s[3] * 6.25 + s[4] * 10) / 1e6;
  return row(cost, ...s, tools, turns);
}

function measure(lines) {
  const src = new p.ArrayLineSource(lines);
  const s = p.extractClaudeStats(src);
  const server = p.computeSessionCostBreakdown({ ...s, calls: s.callTokens }, RATES);
  const tools = p.extractHarnessUsage(src).reduce((n, r) => n + r.uses, 0);

  const parsed = p.parseSessionLogs(lines, { pricing: PRICING });
  const b = parsed.turns.map((t) => t.tokenBreakdown).filter(Boolean);
  const sum = (k) => b.reduce((n, t) => n + t[k], 0);
  const sub = p.extractSubagentStats(lines).tokens;
  const subCost = p.computeCost(sub, PRICING[f.MODEL]);

  const h = p.deriveLocalAggregate(lines, { fileCategories: [] });
  const t = h.tokens;
  const call = (c) => ({
    input: c.inputTokens, output: c.outputTokens, cacheRead: c.cacheReadTokens,
    cacheWrite5m: c.cacheWrite5mTokens, cacheWrite1h: c.cacheWrite1hTokens,
    inputFast: c.inputTokensFast, outputFast: c.outputTokensFast,
  });
  const hookCost = p.computeCostBreakdown(
    { ...call(t), webSearchRequests: 0, calls: t.calls.map(call) }, { ...RATES, tiers: null },
  ).total;
  const calls = p.collectCalls(lines, p.makePricer(PRICING, p.pickCallRates));
  return {
    'server stats': row(server.cost, s.inputTokens, s.outputTokens, s.cacheReadTokens, s.cacheWrite5mTokens, s.cacheWrite1hTokens, tools, '-'),
    'client turns': row(b.reduce((n, x) => n + p.computeCost(x, PRICING[f.MODEL]), 0), sum('input'), sum('output'), sum('cacheRead'), sum('cacheWrite5m'), sum('cacheWrite1h'), '-', parsed.turns.length),
    'client extractSubagentStats': row(subCost, sub.input, sub.output, sub.cacheRead, sub.cacheWrite5m, sub.cacheWrite1h, '-', '-'),
    'hook local aggregate': row(hookCost, t.inputTokens, t.outputTokens, t.cacheReadTokens, t.cacheWrite5mTokens, t.cacheWrite1hTokens, h.toolUsage.reduce((n, r) => n + r.calls, 0), h.turnCount),
    'hook advisor calls': { cost: Number(calls.reduce((n, c) => n + c.cost, 0).toFixed(6)), tokens: `${calls.length} calls`, tools: '-', turns: '-' },
    extra: {
      cacheWriteTotal: s.cacheWriteTokens, splitSum: s.cacheWrite5mTokens + s.cacheWrite1hTokens,
      requestIds: s.requestIds.length, workTimeMs: s.workTimeMs,
      serverTurnCauseCreation: p.walkTurns(src).totalCreationTokens, hookContext: p.computeContextUsage(lines),
    },
  };
}

function report(name, lines, expected) {
  const { extra, ...rows } = measure(lines);
  process.stdout.write(`\n## ${name}\n`);
  console.table({ EXPECTED: expected, ...rows });
  process.stdout.write(`${JSON.stringify(extra)}\n`);
}

async function realFork(parent) {
  const home = path.join(__dirname, 'claude-home');
  process.env.CLAUDE_CONFIG_DIR = home;
  const dir = path.join(home, 'projects', '-work-demo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${f.PARENT}.jsonl`), `${parent.map((l) => JSON.stringify(l)).join('\n')}\n`);
  const sdk = await import(pathToFileURL(path.join(__dirname, 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs')).href);
  const { sessionId } = await sdk.forkSession(f.PARENT);
  const text = fs.readFileSync(path.join(dir, `${sessionId}.jsonl`), 'utf8');
  return { sessionId, lines: text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

async function main() {
  const parent = f.parentLines();
  const tail = f.ownTail(f.CONTINUED);
  const copy = f.compactionCopy(parent[3], f.CONTINUED);
  report('0. Parent alone (control)', parent, expectedOf([1, 2], 1, 1));
  report('1a. Compaction copy, original in another file', [copy, ...tail], expectedOf([3], 0, 1));
  report('1b. Compaction copy after its original in the same file', [...parent, f.boundary(f.PARENT, 9, []), copy, ...tail], expectedOf([1, 2, 3], 1, 2));

  const fork = await realFork(parent);
  const own = f.ownTail(fork.sessionId);
  const first = fork.lines.find((l) => l.type === 'assistant');
  process.stdout.write(`\nforkSession copy vs original assistant line:\n${JSON.stringify({
    types: fork.lines.map((l) => l.type), sameUuid: first.uuid === parent[1].uuid,
    sameMessageId: first.message.id === parent[1].message.id, requestId: first.requestId ?? null,
    sameTimestamp: first.timestamp === parent[1].timestamp, usageKept: first.message.usage.input_tokens,
    forkedFromParent: first.forkedFrom?.sessionId === f.PARENT, requestSessionIdParent: first.requestSessionId === f.PARENT,
  }, null, 1)}\n`);
  report('2. forkSession copy (made by the SDK) + one own call', [...fork.lines, ...own], expectedOf([3], 0, 1));

  const tools = Array.from({ length: 2000 }, (_, i) => `mcp__demo__tool_${i}`);
  const huge = [...parent, ...Array.from({ length: 50 }, (_, i) => f.boundary(f.PARENT, 100 + i, tools)), ...tail];
  report('3. 50 compactions, each with a 2000-tool list', huge, expectedOf([1, 2, 3], 1, 2));
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
