'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/hook-otel-blocked-chunks.md against `otel-blocked.js`.
 * The twin rows (`due`, `constants`) run once against `otel-blocked.js` and once against the
 * built-ins-only copy in `otel-receiver.js` (`dueBlockedPaths`), so the two cannot drift apart.
 * `pending` rows run against the receiver's `hasPendingChunks` on a temp otel dir.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const blocked = require('../otel-blocked');
const receiver = require('../otel-receiver');

const TWINS = { 'otel-blocked': blocked, 'otel-receiver': receiver };
const TWIN_KINDS = new Set(['due', 'constants']);

function runTwin(mod, input) {
  switch (input.kind) {
    case 'due':
      return { paths: mod.dueBlockedPaths(input.file, input.now) };
    case 'constants':
      return { OTEL_BLOCKED_FILE: mod.OTEL_BLOCKED_FILE, BLOCKED_PER_RUN: mod.BLOCKED_PER_RUN };
    default:
      throw new Error(`unknown twin kind ${JSON.stringify(input.kind)}`);
  }
}

function runPending(input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otel-blocked-'));
  try {
    for (const rel of input.chunks) {
      const file = path.join(dir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{}\n');
    }
    if (typeof input.blockedText === 'string') fs.writeFileSync(path.join(dir, receiver.OTEL_BLOCKED_FILE), input.blockedText);
    return { pending: receiver.hasPendingChunks(dir, input.now) };
  } finally {
    // Only the temp dir this row created itself.
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runRespread(input) {
  const draws = Array.isArray(input.random) ? input.random.slice() : [];
  const { file, respread } = blocked.respreadBlocked(blocked.normalizeBlockedFile(input.file), {
    hookVersion: input.hookVersion,
    serverUrl: input.serverUrl,
    now: input.now,
    random: () => (draws.length > 0 ? draws.shift() : 0),
  });
  const records = {};
  for (const [key, r] of Object.entries(file.records)) records[key] = { attempts: r.attempts, nextAttemptAt: r.nextAttemptAt };
  return { respread, records };
}

function runModuleOnly(input) {
  switch (input.kind) {
    case 'backoff':
      return { delayMs: blocked.blockedBackoffMs(input.attempts) };
    case 'respread':
      return runRespread(input);
    case 'record':
      return blocked.recordBlockedAttempt(input.prev, input.attempt);
    case 'guard':
      return { victims: blocked.diskGuardVictims(input.records, input.now) };
    case 'missing':
      return blocked.splitMissing(input.records, input.existing);
    case 'normalize': {
      const file = blocked.normalizeBlockedFile(input.raw);
      return { hookVersion: file.hookVersion, serverUrl: file.serverUrl, keys: Object.keys(file.records).sort() };
    }
    case 'pending':
      return runPending(input);
    case 'summary':
      return { line: blocked.formatBlockedSummary(input.summary) };
    case 'recommendation':
      return { text: blocked.blockedRecommendationText(input.summary) };
    default:
      throw new Error(`unknown input.kind ${JSON.stringify(input.kind)}`);
  }
}

for (const row of loadExamples('hook-otel-blocked-chunks')) {
  if (TWIN_KINDS.has(row.input.kind)) {
    for (const [twin, mod] of Object.entries(TWINS)) {
      test(`${row.id} [${twin}]`, () => {
        assert.deepEqual(runTwin(mod, row.input), row.expected);
      });
    }
  } else {
    test(row.id, () => {
      assert.deepEqual(runModuleOnly(row.input), row.expected);
    });
  }
}
