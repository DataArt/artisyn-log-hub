---
type: "Task Notes"
title: "Notes: Profiling Mode for Heavy Operations"
description: "Problems the heavy-op-profiler PoC found, moved out of requirements.md."
---

# Notes: Profiling Mode for Heavy Operations

## 2026-12-29: PoC findings (moved from the requirements Notes)

Evidence: [PoC heavy-op-profiler](../../../pocs/2026-12-29-1145-heavy-op-profiler/README.md). Found on
synthetic data, not fixed yet:

- the extraction thread reads a transcript 6 times;
- the OTEL projection tick is an N+1 (up to 254 queries);
- Logs, Raw logs, Context usage and Call tree put 51,000-78,000 DOM nodes on the page for a 5 MB
  session;
- a cold page load requests the session list twice.

## 2026-12-29: How to attach the probe to the bundle

[PoC profiler-on-bundle](../../../pocs/2026-12-29-1456-profiler-on-bundle/README.md): installations run the
ncc bundle, where the first PoC's hooks see nothing of `pg` or the jobs; one call added to the bundle's
module loader at compile time reaches all of them. The idle-work rule cannot compare returned rows or ids:
that flags healthy jobs that re-read a list, and it cannot see `enqueueIdleRoots()`, whose candidates never
leave the database. The plan uses one marker there instead.
