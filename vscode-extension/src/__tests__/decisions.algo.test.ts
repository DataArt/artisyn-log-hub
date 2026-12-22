// Table test of docs/knowledgebase/algorithms/vscode-extension-decisions.md: every row of
// docs/algorithm-examples/vscode-extension-decisions.json runs against src/decisions.ts.
// Run with `npm test` (node --test; Node runs this .ts file directly through type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import {
  activeServer,
  classifyProbe,
  emailPrefill,
  folderConnection,
  freeSpaceVerdict,
  isManaged,
  isReleaseCacheFresh,
  knownServers,
  retagImage,
  serverActions,
  serverApiVersion,
  serverOrigin,
  tryUpdatePlan,
  updateAvailability,
  viewSessionsTarget,
  windowLiveTree,
  type ActiveServerInput,
  type EmailPrefillInput,
  type FolderInput,
  type FreeSpaceInput,
  type LiveTreeNode,
  type ManagedInput,
  type ProbeInput,
  type ReleaseCache,
  type ServerActionsInput,
  type SessionsTargetInput,
  type TryUpdateInput,
  type UpdateInput,
} from '../decisions.ts';

/** Each row names the decision (`fn`) and its argument (`args`); the rows file's prose is in the doc. */
type Row =
  | { fn: 'classifyProbe'; args: ProbeInput }
  | { fn: 'isManaged'; args: ManagedInput }
  | { fn: 'serverActions'; args: ServerActionsInput }
  | { fn: 'updateAvailability'; args: UpdateInput }
  | { fn: 'isReleaseCacheFresh'; args: { cache: ReleaseCache | null; now: string } }
  | { fn: 'freeSpaceVerdict'; args: FreeSpaceInput }
  | { fn: 'folderConnection'; args: FolderInput }
  | { fn: 'viewSessionsTarget'; args: SessionsTargetInput }
  | { fn: 'emailPrefill'; args: EmailPrefillInput }
  | { fn: 'tryUpdatePlan'; args: TryUpdateInput }
  | { fn: 'windowLiveTree'; args: { nodes: LiveTreeNode[]; repoIds: number[] } }
  | { fn: 'retagImage'; args: { text: string; imageRepo: string; tag: string } }
  | { fn: 'activeServer'; args: ActiveServerInput }
  | { fn: 'knownServers'; args: { local: string; added: string[]; active: string } }
  | { fn: 'serverOrigin'; args: { url: string } }
  | { fn: 'serverApiVersion'; args: { vscodeApi?: unknown; capabilities: string[] } };

function run(row: Row): unknown {
  switch (row.fn) {
    case 'classifyProbe':
      return classifyProbe(row.args);
    case 'isManaged':
      return isManaged(row.args);
    case 'serverActions':
      return serverActions(row.args);
    case 'updateAvailability':
      return updateAvailability(row.args);
    case 'isReleaseCacheFresh':
      return isReleaseCacheFresh(row.args.cache, row.args.now);
    case 'freeSpaceVerdict':
      return freeSpaceVerdict(row.args);
    case 'folderConnection':
      return folderConnection(row.args);
    case 'viewSessionsTarget':
      return viewSessionsTarget(row.args);
    case 'emailPrefill':
      return emailPrefill(row.args);
    case 'tryUpdatePlan':
      return tryUpdatePlan(row.args);
    case 'windowLiveTree':
      return windowLiveTree(row.args.nodes, row.args.repoIds);
    case 'retagImage':
      return retagImage(row.args.text, row.args.imageRepo, row.args.tag);
    case 'activeServer':
      return activeServer(row.args);
    case 'knownServers':
      return knownServers(row.args.local, row.args.added, row.args.active);
    case 'serverOrigin':
      return serverOrigin(row.args.url);
    case 'serverApiVersion':
      return serverApiVersion(row.args.vscodeApi, row.args.capabilities);
  }
}

const rows = loadExamples<Row, unknown>('vscode-extension-decisions');

test('the rows file has rows', () => {
  assert.ok(rows.length > 0);
});

for (const row of rows) {
  test(`${row.id} ${row.input.fn}`, () => {
    assert.deepStrictEqual(run(row.input), row.expected);
  });
}
