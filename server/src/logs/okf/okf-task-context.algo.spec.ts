/**
 * Table test for docs/knowledgebase/algorithms/okf-task-context.md: a row with `input.text` runs
 * `cleanTaskText` against `expected.text`; a row with `input.entries` runs `filterUserPrompts`
 * against `expected.prompts`, from memory and from a line file; a row with `input.kbPath` runs
 * `isTaskContextKbPath` (the bound external snapshots through `buildOkfExternalIndex`) against
 * `expected.isKb`.
 */
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import {
  LINE_SOURCE_KINDS,
  withLineSource,
} from '../../../test/helpers/line-sources.helper';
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

it.each(rows)('$id', async ({ input, expected }) => {
  if (input.kbPath !== undefined) {
    const { path, bundles, external } = input.kbPath;
    expect(
      isTaskContextKbPath(path, bundles, buildOkfExternalIndex(external)),
    ).toBe(expected.isKb);
  } else if (input.entries !== undefined) {
    for (const kind of LINE_SOURCE_KINDS) {
      const prompts = await withLineSource(kind, input.entries, (entries) =>
        filterUserPrompts(entries, { isSubagentLog: input.subagent === true }),
      );
      expect({ kind, prompts }).toEqual({ kind, prompts: expected.prompts });
    }
  } else {
    expect(cleanTaskText(input.text ?? '')).toBe(expected.text);
  }
});
