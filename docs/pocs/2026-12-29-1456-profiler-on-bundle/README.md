---
type: "PoC"
title: "Profiling probe on the ncc bundle"
description: "A preload can instrument the bundled server (cluster workers and the extraction thread included) without a change to the server's code; also checks the idle-work rule and the browser probe under the app's CSP."
tags:
  - performance
  - observability
  - bundle
generated: { by: "claude-code", at: "2026-12-29T15:20:00+04:00" }
---

# PoC: the profiling probe on the ncc bundle

**Task:** [2026-12-29-heavy-op-profiling-mode](../../tasks/done/2026-12-29-heavy-op-profiling-mode/requirements.md).
Follows [heavy-op-profiler](../2026-12-29-1145-heavy-op-profiler/README.md), which worked only on the
unbundled server.

## Questions

1. Every installation runs the ncc bundle, where `require('pg')` and the server's classes are inlined.
   Can a preload still reach them without markers in the server's code?
2. Does it work in cluster mode and in the extraction thread, and on the unbundled build too?
3. How many findings do the threshold-free rules give, and is the idle-work rule right?
4. Does the browser probe work as an external script under the server's own CSP, and can it learn the
   route template of a request?

## Result

**1-2. Yes.** The probe wraps `Module.prototype._compile` and adds one call after the line of the
bundle's loader that runs a module (`__webpack_modules__[moduleId].call(…)`), in `index.js` and
`extract-worker.js` alike. Class and export names are not minified, so modules are recognised by what
they export. `pg`, `ExtractionThread`, `SchedulerRegistry`, `processRow` and all ten jobs of the PoC's
table were patched in both cluster workers, and the thread's file counters were merged into the upload
that asked for them (6.3 passes over one transcript). On the unbundled build the same code hooks
`Module.prototype.load`; both builds recorded the same 50 units.

**3.** The repository's perf scenarios at 5 iterations gave 55 distinct N+1 findings on the bundle (29 in
jobs, 17 in uploads, 9 in API calls) and 53 on the unbundled build. Idle work:

- comparing all returned rows gave 32 hits, all false: a job reads one setting (`server_secrets.value`)
  on every run. Comparing only `id` / `*_id` columns gave 0;
- `enqueueIdleRoots()`, the example the rule was written for, cannot be seen: it is one
  `INSERT … SELECT` that affects 0 rows and returns none, exactly like a healthy idle run. Its
  candidates never leave the database.

A repeating timer started inside a unit (lease renewal, session-store cleanup) is kept out of the unit by
creating it outside the unit's context.

**4. Yes.** An external same-origin script in `<head>` ran with no CSP refusal, saw the tab changes made
through the address and got the route template of each API answer from a response header the server probe
adds (`X-Loghub-Route`). `sendBeacon` was accepted by the browser. Not exercised: a tab change through
`pushState`, which the script wraps too.

The launcher was checked separately: a `sh` script that adds `--require` only for `LOGHUB_PROFILING=1` and
then runs `exec node` loads nothing for an unset, empty or `0` value.

## How to run

Needs a root `dist/` (`npm run build`), `npm run build` in `server/`, `npm run build:perf` in the root,
Playwright and a PostgreSQL. `DATABASE_URL` is the server's; the script creates a database
`poc_bundle_probe_<mode>` there and drops it at the end.

```bash
cd docs/pocs/2026-12-29-1456-profiler-on-bundle
DATABASE_URL=<…> node run.js work/<new name> bundle      # about 35 s
DATABASE_URL=<…> node run.js work/<new name> unbundled
DATABASE_URL=<…> node run.js work/<new name> browser
node show.js work/<new name>/probe.jsonl
```
