'use strict';

/**
 * Table test for docs/knowledgebase/algorithms/transcript-folder-match.md against
 * `selectProjectFolders` in `session-files.js`. The folder names in the rows are written out as
 * Claude Code creates them, never computed from `gitRoot` with the hook's own formula.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');
const { selectProjectFolders } = require('../session-files');

for (const row of loadExamples('transcript-folder-match')) {
  test(row.id, () => {
    const { names, gitRoot, sessionFolder, platform } = row.input;
    assert.deepEqual(selectProjectFolders(names, gitRoot, () => sessionFolder, platform), row.expected);
  });
}
