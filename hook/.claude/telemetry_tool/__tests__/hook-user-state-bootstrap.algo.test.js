'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/hook-user-state-bootstrap.md against the bootstrap's
 * pure decisions: `chooseOtelPort` and `binUpgradeDecision` (`user-state-bootstrap.js`) and the
 * session-mode user settings write decision `decideSessionSettingsWrite` with `hasConnectionKey`
 * (`user-otel-settings.js`), and (hook 4.1.0) `decideReceiverReplace` and the Read deny rules
 * `denyRuleStrings` + `mergeDenyReadRules` (`user-state-bootstrap.js`).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const {
  chooseOtelPort,
  binUpgradeDecision,
  decideReceiverReplace,
  denyRuleStrings,
  mergeDenyReadRules,
} = require('../user-state-bootstrap');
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
      case 'replace':
        assert.deepEqual(
          decideReceiverReplace({
            receiverVersion: input.receiverVersion,
            hookVersion: input.hookVersion,
            state: input.state,
            now: input.now,
          }),
          row.expected,
        );
        break;
      case 'deny': {
        const before = JSON.stringify(input.settings);
        const rules = denyRuleStrings(input.keyPath);
        const merged = mergeDenyReadRules(input.settings, rules);
        const actual = { rules, changed: merged.changed, next: merged.next };
        if (merged.invalid !== undefined) actual.invalid = merged.invalid;
        assert.deepEqual(actual, row.expected);
        // Pure: the input object is never mutated.
        assert.equal(JSON.stringify(input.settings), before);
        break;
      }
      default:
        throw new Error(`${row.id}: unknown input.kind ${JSON.stringify(input.kind)}`);
    }
  });
}
