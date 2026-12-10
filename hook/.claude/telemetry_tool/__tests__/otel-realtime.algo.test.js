'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/otel-realtime-backoff.md against the receiver's
 * `nextRealtimeDelay` (rows without a `kind`) and the realtime encoding ladder and answer decision
 * (plan 2026-12-10-otel-loss-waf-heal): `realtimeEncodingLadder`, `decideRealtimeAnswer`,
 * `realtimeSuccessMemory`, `nextIntermediaryStreak`, `shouldLogIntermediary`, `realtimeSnippet`,
 * `hasRealtimeZstdContentSize` and `encodeRealtimeBody`. In a `body`, `{{pad:N}}` stands for N `x`
 * characters and `truncateAt` cuts the body after that many characters (the raw-body cap). A
 * `sequence` row plays the ladder loop of `sendRealtimeBatch` over canned answers.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const rt = require('../otel-receiver');

/** The row's answer body: `{{pad:N}}` expanded, then cut at `truncateAt`. */
function rowBody(input) {
  let body = String(input.body || '').replace(/\{\{pad:(\d+)\}\}/g, (_m, n) => 'x'.repeat(Number(n)));
  if (typeof input.truncateAt === 'number') body = body.slice(0, input.truncateAt);
  return body;
}

/** The ladder loop of `sendRealtimeBatch`, on canned answers. */
function runSequence(input) {
  const tried = [];
  const steps = [];
  const sent = [];
  let encoding = input.ladder[0];
  for (const answer of input.answers) {
    sent.push(encoding);
    tried.push(encoding);
    const decision = rt.decideRealtimeAnswer({
      status: answer.status, error: answer.error, bodyText: rowBody(answer), sentEncoding: encoding,
      ladder: input.ladder, tried, steps, halved: false,
    });
    if (decision.step) steps.push(decision.step);
    if (decision.action === 'resend') {
      encoding = decision.encoding;
      continue;
    }
    const memory = decision.action === 'accept'
      ? rt.realtimeSuccessMemory(steps, encoding, input.now)
      : { latch: null, refuseZstd: false };
    return { sent, action: decision.action, latch: memory.latch, refuseZstd: memory.refuseZstd };
  }
  throw new Error('sequence ran out of answers');
}

function runRow(input) {
  switch (input.kind) {
    case undefined:
      return { delayMs: rt.nextRealtimeDelay(input.failures) };
    case 'ladder':
      return { ladder: rt.realtimeEncodingLadder(input, input.now) };
    case 'answer': {
      const d = rt.decideRealtimeAnswer({
        status: input.status, error: input.error, bodyText: rowBody(input), sentEncoding: input.sentEncoding,
        ladder: input.ladder, tried: input.tried, steps: input.steps, halved: input.halved,
      });
      const out = { action: d.action };
      if (d.encoding !== undefined) out.encoding = d.encoding;
      if (d.reason !== undefined) out.reason = d.reason;
      if (d.step && d.action !== 'drop') {
        out.intermediary = d.step.intermediary;
        out.encodingRefusal = d.step.encodingRefusal;
      }
      return out;
    }
    case 'sequence':
      return runSequence(input);
    case 'streak': {
      let state = { streak: input.streak, disable: false };
      for (const [action, logHubSeen] of input.actions) state = rt.nextIntermediaryStreak(state.streak, action, logHubSeen);
      return state;
    }
    case 'logThrottle':
      return { log: rt.shouldLogIntermediary(input.lastLoggedAt === null ? undefined : input.lastLoggedAt, input.now) };
    case 'snippet': {
      const snippet = rt.realtimeSnippet(rowBody(input));
      assert.ok(!/[\r\n]/.test(snippet), 'snippet is one line');
      const bytes = Buffer.byteLength(snippet, 'utf8');
      return 'snippet' in input.expectedShape
        ? { snippet, maxBytes: bytes <= rt.RT_SNIPPET_MAX_BYTES ? rt.RT_SNIPPET_MAX_BYTES : bytes }
        : { snippetLength: snippet.length, maxBytes: bytes <= rt.RT_SNIPPET_MAX_BYTES ? rt.RT_SNIPPET_MAX_BYTES : bytes };
    }
    case 'zstdFcs':
      return { declaresSize: rt.hasRealtimeZstdContentSize(Buffer.from(input.hex, 'hex')) };
    case 'zstdOwnOutput': {
      const enc = rt.encodeRealtimeBody('zstd', Buffer.from('{"sessionId":"s","lines":[]}'.repeat(50), 'utf8'));
      const ok = enc.encoding === 'zstd' ? rt.hasRealtimeZstdContentSize(enc.body) : enc.encoding === 'gzip';
      return { zstdDeclaresSizeOrGzip: ok };
    }
    default:
      throw new Error(`unknown row kind ${JSON.stringify(input.kind)}`);
  }
}

for (const row of loadExamples('otel-realtime-backoff')) {
  test(row.id, () => {
    assert.deepEqual(runRow({ ...row.input, expectedShape: row.expected }), row.expected);
  });
}
