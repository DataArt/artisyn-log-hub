/**
 * Table test for docs/knowledgebase/algorithms/okf-task-context.md: a row with `input.text` runs
 * `cleanTaskText` against `expected.text`; a row with `input.entries` runs `filterUserPrompts`
 * against `expected.prompts`; a row with `input.kbPath` runs `isTaskContextKbPath` (the bound
 * external snapshots through `buildOkfExternalIndex`) against `expected.isKb`.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import {
  buildOkfExternalIndex,
  type OkfExternalSnapshotInput,
} from './okf-external-match';
import {
  cleanTaskText,
  filterUserPrompts,
  isTaskContextKbPath,
  type TaskContextBundle,
} from './okf-task-context';

const rows = loadExamples<
  {
    text?: string;
    entries?: unknown[];
    subagent?: boolean;
    kbPath?: {
      path: string;
      bundles: TaskContextBundle[] | null;
      external?: OkfExternalSnapshotInput[];
    };
  },
  { text?: string | null; prompts?: string[]; isKb?: boolean }
>('okf-task-context');

it.each(rows)('$id', ({ input, expected }) => {
  if (input.kbPath !== undefined) {
    const { path, bundles, external } = input.kbPath;
    expect(
      isTaskContextKbPath(path, bundles, buildOkfExternalIndex(external)),
    ).toBe(expected.isKb);
  } else if (input.entries !== undefined) {
    expect(
      filterUserPrompts(input.entries, {
        isSubagentLog: input.subagent === true,
      }),
    ).toEqual(expected.prompts);
  } else {
    expect(cleanTaskText(input.text ?? '')).toBe(expected.text);
  }
});
