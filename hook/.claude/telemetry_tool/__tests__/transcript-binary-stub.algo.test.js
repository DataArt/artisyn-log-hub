'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/transcript-binary-stub.md, hook side: every row
 * (except rows marked `"only": "server"`) runs against the hook twin `binary-stub.js`. The package
 * side runs in server/src/logs/transcript-binary-stub.algo.spec.ts.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const {
  stripBinaryPayloads, imageDimensions, readBinaryInfo, stripNdjsonBinary,
} = require('../binary-stub');

/** A base64 string, or parts concatenated in order; `{repeat, times}` repeats `repeat`. */
function base64Of(input) {
  if (input === undefined) return '';
  if (typeof input === 'string') return input;
  return input.map((part) => (typeof part === 'string' ? part : part.repeat.repeat(part.times))).join('');
}

for (const row of loadExamples('transcript-binary-stub')) {
  test(row.id, { skip: row.only === 'server' && 'server-only row' }, () => {
    const { input, expected } = row;
    switch (input.fn) {
      case 'strip': {
        const before = JSON.stringify(input.record);
        const result = stripBinaryPayloads(input.record);
        assert.equal(JSON.stringify(input.record), before, 'input mutated');
        assert.equal(result.stripped, expected.stripped);
        if (expected.unchanged) assert.equal(result.record, input.record);
        else assert.equal(JSON.stringify(result.record), JSON.stringify(expected.record));
        break;
      }
      case 'dimensions':
        assert.deepEqual(imageDimensions(base64Of(input.b64)), expected.dimensions);
        break;
      case 'read':
        assert.deepEqual(readBinaryInfo(input.holder || {}), expected.info);
        break;
      case 'ndjson': {
        const body = Buffer.from(input.lines.map((l) => `${l}\n`).join(''), 'utf8');
        const result = stripNdjsonBinary(body);
        assert.equal(result.stripped, expected.stripped);
        if (expected.unchanged) {
          assert.equal(result.body, body);
        } else {
          assert.equal(result.body.toString('utf8'), expected.lines.map((l) => `${l}\n`).join(''));
        }
        break;
      }
      default:
        throw new Error(`unknown fn '${input.fn}'`);
    }
  });
}
