/**
 * Table test for docs/knowledgebase/algorithms/shell-file-changes.md: a row with `toolResult` is
 * one `readShellChanges` call, whose value must also survive `parseShellChanges` (the hook sends
 * it over the wire); a row with `command` is one `movesGitWorkingTree` call.
 */
import type { ShellKind } from '@loghub/bash-view';
import {
  parseShellChanges,
  readShellChanges,
  type ShellChanges,
} from '@loghub/tool-monitor';
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import { movesGitWorkingTree } from './tool-stats';

const rows = loadExamples<
  { toolResult: unknown } | { command: string; shell?: ShellKind },
  ShellChanges | boolean | null
>('shell-file-changes');

it.each(rows)('$id', ({ input, expected }) => {
  if ('command' in input) {
    expect(movesGitWorkingTree(input.command, input.shell)).toBe(expected);
    return;
  }
  const changes = readShellChanges(input.toolResult);
  expect(changes).toEqual(expected);
  expect(parseShellChanges(changes)).toEqual(expected);
});
