import * as os from 'os';

/**
 * Memory one cluster worker is budgeted, MiB. Measured on a 1 GB Raspberry Pi 3 (load test
 * 2026-12-06): a worker's RSS is 60–215 MiB under ingest, so three workers in a 448 MiB container
 * pushed the host into swap and the upload queue fell behind; one worker kept up.
 */
export const WORKER_MEMORY_MIB = 512;

/** Highest worker count, whatever the CPU count or `LOGHUB_WORKERS` say. */
export const MAX_INSTANCES = 15;

/**
 * Computes the cluster worker count from a CPU count and the memory available to the app.
 *
 * - CPU rule: at least 3, at most floor(cpus / 2), capped at {@link MAX_INSTANCES} — no worker per
 *   core, which would multiply DB connections and memory.
 * - Memory cap: at most floor(memoryMiB / {@link WORKER_MEMORY_MIB}), never below 1. It wins over
 *   the CPU rule's floor of 3, so a small host or container runs one worker instead of swapping.
 *
 * Rules and worked examples: `docs/knowledgebase/algorithms/worker-count.md`.
 */
export function computeInstanceCount(
  cpus: number,
  memoryMiB: number = Number.POSITIVE_INFINITY,
): number {
  const byCpu = Math.max(3, Math.min(Math.floor(cpus / 2), MAX_INSTANCES));
  const byMemory = Math.max(1, Math.floor(memoryMiB / WORKER_MEMORY_MIB));
  return Math.max(1, Math.min(byCpu, byMemory));
}

/**
 * The explicit worker count from `LOGHUB_WORKERS` (a plain integer 1…{@link MAX_INSTANCES}), or
 * `null` when it is unset or not usable (then the computed count applies).
 */
export function parseWorkerOverride(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 && n <= MAX_INSTANCES ? n : null;
}

/**
 * Memory available to this process, MiB: the container (cgroup) limit when one is set and smaller
 * than the host's RAM, else the host's RAM.
 */
export function availableMemoryMiB(): number {
  const total = os.totalmem();
  const constrained =
    typeof process.constrainedMemory === 'function'
      ? process.constrainedMemory()
      : 0;
  const bytes = constrained > 0 && constrained < total ? constrained : total;
  return Math.floor(bytes / (1024 * 1024));
}

/** The worker count this host runs: `LOGHUB_WORKERS` when valid, else the computed one. */
export function resolveInstanceCount(
  env: Record<string, string | undefined> = process.env,
): number {
  return (
    parseWorkerOverride(env.LOGHUB_WORKERS) ??
    computeInstanceCount(os.availableParallelism(), availableMemoryMiB())
  );
}

/**
 * Per-worker `DB_POOL_MAX` ceiling for a given worker count — the cluster
 * primary passes this into every `cluster.fork()`. The 20 mirrors the
 * `Number(process.env.DB_POOL_MAX) || 20` fallback in
 * `database.module.ts` / `system-info.service.ts`, and the 5 is the floor
 * below which a single worker cannot serve concurrent requests comfortably.
 */
export function computeWorkerPoolMax(instances: number): number {
  return Math.max(5, Math.floor(20 / instances));
}
