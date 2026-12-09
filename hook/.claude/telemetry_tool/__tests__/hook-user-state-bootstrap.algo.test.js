'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/hook-user-state-bootstrap.md against the bootstrap's
 * pure decisions: `chooseOtelPort` and `binUpgradeDecision` (`user-state-bootstrap.js`) and the
 * session-mode user settings write decision `decideSessionSettingsWrite` with `hasConnectionKey`
 * (`user-otel-settings.js`).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const { chooseOtelPort, binUpgradeDecision } = require('../user-state-bootstrap');
const { decideSessionSettingsWrite, hasConnectionKey } = require('../user-otel-settings');

for (const row of loadExamples('hook-user-state-bootstrap')) {
  test(row.id, () => {
    const input = row.input;
    switch (input.kind) {
      case 'port':
        assert.deepEqual(
          chooseOtelPort({
            pin: input.pin,
            userLogsEndpoint: input.userLogsEndpoint,
            origin: input.origin,
            shift: input.shift,
            i: input.i,
          }),
          row.expected,
        );
        break;
      case 'bin':
        assert.deepEqual(
          { decision: binUpgradeDecision(input.binVersion, input.filesComplete, input.hookVersion) },
          row.expected,
        );
        break;
      case 'settings':
        assert.deepEqual(
          {
            decision: decideSessionSettingsWrite({
              valid: input.valid,
              forwardPresent: input.forwardPresent,
              foreignPresent: input.foreignPresent,
              hasConnectionKey: hasConnectionKey(input.userEnv),
              managed: input.managed,
            }),
          },
          row.expected,
        );
        break;
      default:
        throw new Error(`${row.id}: unknown input.kind ${JSON.stringify(input.kind)}`);
    }
  });
}
