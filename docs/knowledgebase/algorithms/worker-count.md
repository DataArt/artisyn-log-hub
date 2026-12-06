---
type: "Algorithm"
title: "Worker count: how many cluster workers a host runs"
description: "Picks the number of Node cluster workers from the CPU count and the memory available to the app (container limit or host RAM), with an explicit LOGHUB_WORKERS override, so a small host runs one worker instead of swapping."
tags: [algorithm, cluster, performance, sizing]
generated: { by: "claude-code", at: "2026-12-06T21:30:00+04:00" }
reviewed: no
reviewer: none
---

# Worker count: how many cluster workers a host runs

## Purpose

The Docker image runs Log Hub as a Node cluster (`CLUSTER_MODE=primary`). More workers use more
cores, but every worker costs memory. A load test on a 1 GB Raspberry Pi 3 (2026-12-06) showed it:
three workers in a 448 MiB container pushed the host into swap, and the upload queue fell minutes
behind with five simulated developers. One worker on the same box kept the queue empty with ten.
So the count is capped by memory as well as by CPU, and an operator can set it outright.

## Code

- Implementation: `server/src/common/instance-count.ts`: `computeInstanceCount(cpus, memoryMiB)`,
  `parseWorkerOverride(raw)`, and `resolveInstanceCount(env)`, which applies them to
  `os.availableParallelism()`, `availableMemoryMiB()` and `LOGHUB_WORKERS`.
- Callers: `cluster/cluster-primary.ts` (forks that many workers), `system-info.service.ts`
  (`instances.expected`), `admin/upload-queue-stats.service.ts` (`worker.instanceCount`).
- Twins: none.
- Test: `server/src/common/instance-count.algo.spec.ts`.

## Input and output

`{cpus, memoryMiB, override}` → the worker count (an integer 1…15).

- `cpus`: `os.availableParallelism()`.
- `memoryMiB`: memory available to the app. `availableMemoryMiB()` takes the container (cgroup)
  limit from `process.constrainedMemory()` when one is set and is smaller than the host's RAM,
  else the host's RAM (`os.totalmem()`).
- `override`: the raw `LOGHUB_WORKERS` value, or absent.

## Rules

1. **Override.** `override` that is a plain integer from 1 to 15 is the answer. Anything else
   (blank, `0`, `16`, `two`, `-1`, `2.5`) is ignored and the count is computed.
2. **CPU rule.** `byCpu = max(3, min(floor(cpus / 2), 15))`: at least 3, one worker per two cores,
   never more than 15.
3. **Memory cap.** `byMemory = max(1, floor(memoryMiB / 512))`: one worker per 512 MiB, never
   below 1. The 512 MiB comes from the measured worker RSS of 60–215 MiB under ingest, plus room
   for the heap to grow and for the page cache.
4. **Result.** `min(byCpu, byMemory)`. The memory cap wins over the CPU rule's floor of 3.

## Worked examples

Rows: `docs/algorithm-examples/worker-count.json`.

- A 4-core Raspberry Pi with a 448 MiB container limit: byCpu = max(3, 2) = 3, byMemory =
  max(1, floor(448 / 512)) = 1 → **1**.
- A 2-core, 4 GiB VM with no container limit: byCpu = 3, byMemory = 8 → **3**.
- A 32-core, 64 GiB server: byCpu = min(16, 15) = 15, byMemory = 128 → **15**.
- The Pi with `LOGHUB_WORKERS=2`: **2**, whatever the memory says.

## Edge cases

- `CLUSTER_MODE` unset (dev server, scenario stand) runs one process and never reads this count;
  `system-info` still reports the computed `expected` figure.
- `process.constrainedMemory()` returns 0 (or a huge value) without a cgroup limit, so the host's
  RAM is used.
- The DB pool per worker is `computeWorkerPoolMax(instances) = max(5, floor(20 / instances))`,
  unchanged.
