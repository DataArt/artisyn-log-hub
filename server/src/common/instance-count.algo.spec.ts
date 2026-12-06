/**
 * Table test for docs/knowledgebase/algorithms/worker-count.md: each row is one worker-count
 * decision — the `LOGHUB_WORKERS` override when valid, else the CPU rule capped by memory.
 */
import { loadExamples } from '../../../scripts/algo-docs/load-examples.cjs';
import { computeInstanceCount, parseWorkerOverride } from './instance-count';

interface WorkerCountInput {
  cpus: number;
  memoryMiB: number;
  override: string | null;
}

const rows = loadExamples<WorkerCountInput, number>('worker-count');

it.each(rows)('$id', ({ input, expected }) => {
  const count =
    parseWorkerOverride(input.override ?? undefined) ??
    computeInstanceCount(input.cpus, input.memoryMiB);
  expect(count).toBe(expected);
});
