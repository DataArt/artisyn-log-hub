---
type: "PoC"
title: "Profiling findings: timing of the batched queries"
description: "Compares the batched queries planned for the profiling findings with the per-item queries they replace, for a batch of one and a full batch."
---

# Batched query timing

Task: [Fix the Inefficient Operations Found by the Profiling Mode](../../tasks/done/2026-12-29-profiling-findings-fix/requirements.md)

## Question

Are the batched queries of FR-1 (team scopes), FR-7 (repository visibility) and FR-9 (changed paths and
counters of a tree) at least as fast as the queries they replace, without JIT compilation?

## How to run

```sh
node timing.mjs --ssh <user@host> [--runs 7]
```

Reads run in `BEGIN READ ONLY`. The write group works on `TEMP` copies of the two tables and always rolls
back, so no stored row is changed.

## Result

Medians of 7 runs of planning plus execution time inside PostgreSQL 18, given as a comparison only. Round
trips between the server and the database are not included; they favour the batch.

| Group | Statements, per item | Statements, batched | Batched against per item | JIT |
|---|---|---|---|---|
| Team scopes, one team | 3 | 1 | slightly slower | no |
| Team scopes, several teams | 3 per team | 1 | about 3 times faster | no |
| Visibility, one repository | 1 | 1 | equal | no |
| Visibility, several repositories | 1 each | 1 | about 5 times faster | no |
| Changed paths, one session | 3 | 3 | equal | no |
| Changed paths, a large tree | 2 or 3 per session | 3 | about 4 times faster | no |

- The batched forms are faster for a full batch and equal for one item, with one exception: for a single
  team the scope query costs slightly more inside the database. So the single-team path keeps its queries
  and only the multi-team path uses the batch.
- The inserts are `INSERT … SELECT` from a copy, not `VALUES` with parameters, so the time to send and
  parse the values is not measured. It is the same for both forms.
