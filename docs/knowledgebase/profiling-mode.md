---
type: "Architecture Guide"
title: "Profiling Mode"
description: "The launch-attached profiling mode (LOGHUB_PROFILING=1): how the probe reaches the server and the browser, the files in logs/perf, where findings are shown, how to add a background job to units.cjs, how to mark a job for the idle-work rule, and what breaks the probe."
tags:
  - server
  - client
  - performance
  - observability
generated: { by: "claude-code", at: "2026-12-29T19:00:00+04:00" }
---

# Profiling Mode

With `LOGHUB_PROFILING=1` the server looks for inefficient operations in itself and in its pages: the
same SQL many times in one request, a file read twice, a repeated request, a log walked twice, a
background job that repeats the same work. An anti-pattern is a finding even when it occurs once and is
fast; there are no thresholds. The mode is off by default, and then nothing is loaded, measured or
written. The exact rules are in [Profiling Findings](algorithms/profiling-findings.md).

## Files

Everything is plain CommonJS in `server/profiling/`, outside the bundle. `scripts/build-assets.js` and the
Dockerfile copy it to `dist/profiling/`.

| File | Role |
|---|---|
| `start.sh` | The image's launcher: adds `--require ./profiling/probe.cjs` when the variable is `1` |
| `probe.cjs` | The preload: interception, units of work, writer, retention, the bridge |
| `units.cjs` | Tables of the jobs, the upload method and the units the scenario expects |
| `rules.cjs` | Pure rules: SQL shape, file role, the five anti-patterns |
| `aggregate-findings.cjs` | Merge of the finding files, also a CLI |
| `tab-probe.js` | The browser probe |

`server/src/profiling/` holds the bridge type, both routes and the `index.html` middleware.

## Turning it on

- **Image / release install:** `LOGHUB_PROFILING=1` in `.env`, then recreate the app container.
- **Without the launcher:** `node --require ./profiling/probe.cjs index.js` with the variable in the
  process environment. The variable alone, or the preload alone, does nothing.
- **From the sources:** `npm run start:profiling` in `server/`. Vite serves the client in dev, so tabs
  are measured only on a bundle or a stand.
- **Scenario stand:** `LOGHUB_PROFILING: '1'` in the stand's env; `scripts/scenarios/stand.mjs` adds the preload.

Only the exact value `1` counts. In cluster mode the workers inherit the preload; the primary measures nothing.

## How it works

- **Attachment.** The probe recognises modules by their exports. In the ncc bundle it adds one call to the
  bundle's module loader while Node compiles it (`Module.prototype._compile`); in the unbundled build it uses
  `Module.prototype.load`. The product code has no wrapped call sites.
- **Units of work.** An API call (`req.route`, never the raw URL), an upload (`processRow`, named by source
  kind, with the extraction thread), a run of a job, and the activation of a session tab or a page load.
  `AsyncLocalStorage` carries the unit; `setInterval` callbacks run outside any unit.
- **Browser.** The server adds `<script src="/profiling/tab-probe.js">` first in `<head>` and serves
  `index.html` uncached and uncompressed. The script counts requests and log walks per activation and sends them to
  `POST /api/v1/perf/tab-summary`. It learns route templates from the response header `X-Loghub-Route`.
  A function that walks a whole session log calls `markLogWalk(lines)` (`client/src/viewer/lib/mark-log-walk.ts`)
  once; a new function of that kind needs the same call.
- **Is the mode on?** The server asks only `profilingBridge()` (`server/src/profiling/profiling-bridge.ts`),
  which is `undefined` when it is off. Never read the variable in the server code.
- **Safety.** The measured call keeps its arguments, result and error. An error of the probe goes to stderr
  once per step, as `[profiling] … failed`.

## Output

Files in `logs/perf/`, one per worker and day, only appended to, deleted after 14 days:

- `findings-<date>-<instance>.jsonl` — one line per fingerprint and minute with its count; the first line
  of a fingerprint in a file has an example. The current minute is also written on `SIGTERM` and on exit.
- `units-<date>-<instance>.jsonl` — the first run of each unit that day, and `{ missing, time }` for every
  part of the server the probe did not find. No `units-*` file means the mode was not on.

They hold SQL shapes, file roles, route templates and numbers: no parameters, paths or session data.

Findings are read in three ways, all through the same merge:

- Admin → Profiling, shown only while the mode is on (`GET /api/v1/admin/profiling`);
- `node aggregate-findings.cjs <perf dir>`, which prints JSON and needs no other file;
- the `perf-findings` skill, which reports what is new for an installation since the last look and checks it
  against the [Profiling Findings Register](profiling-findings-register.md): what was fixed, kept on purpose or false.

## Add a job

Every background job registers its timer with `SchedulerRegistry.addInterval(name, …)`. A name that is not
in `units.cjs` is written as `missing`, and S-PROF-01 fails with it.

1. Add `'<interval name>': ['<Class>', '<method>']` to `JOBS` in `server/profiling/units.cjs`.
   - The class is found by its **export name**.
   - The method is **one run** of the job: a method of the class (not an arrow function in a field) that
     returns the promise of that run. Choose the one that every start goes through, a nudge as well as the
     timer. If the promise is not returned, the unit ends before its queries run.
2. If the job runs at start or within seconds on a stand, add `'job <interval name>'` to
   `EXPECTED_UNITS`. Leave it out when stands switch the job off (those that call the internet) or its
   first run comes later.
3. Run `npm run test:scenarios -- --mode a --only scenarios --grep "@S-PROF-01"`.

After a rename of a class or a method, change its entry in the same way. Two names may point to different
methods of one class.

## Mark a job for the idle-work rule

The rule finds a job that picks the same items run after run and changes nothing. Which items a run picked
cannot be seen from outside, so only jobs that report them are checked. Today that is
`OtelProjectionService.enqueueIdleRoots()` with the marker `idle-otel-roots`.

Inside the run of the job, where its items are known:

```ts
profilingBridge()?.picked('stale-exports', rows.map((row) => row.id));
```

- Call it **within the method named in `JOBS`** (or what it awaits). Outside a unit it does nothing.
- Report the **whole set** the run picked, with stable ids. The order does not matter. An empty set is never a
  finding, so an idle job with nothing to do is clean.
- The name is a constant: a letter first, then letters, digits, `_ . : -`, at most 80 characters. It is
  the finding's detail; the ids are only hashed in memory and never stored.
- A run counts as "changed something" when any `INSERT`, `UPDATE`, `DELETE` or `MERGE` in it changed a
  row. A job that always writes, e.g. a heartbeat, can never be found idle.
- When the items never leave the database (`INSERT … SELECT`), read them **only if the bridge exists**, and
  catch the error of that extra query. `reportIdleRoots()` is the example.
- The previous run is remembered per worker, so a job that moves between workers needs longer to be found.

## What breaks the probe

It depends on internal names: job classes and methods, `processRow`, `ExtractionThread`, the exports of `pg`,
and the text of ncc's module loader. None of them fails a build when it changes. The part is then missing from the
measurements and is written as `missing`. Two things catch it:

- scenario S-PROF-01 on the **built** stand (`--dev` does not run the bundle), whose step 2 lists every
  part not found and every expected unit that did not run;
- the `profiling-probe-check` skill, which runs that scenario before every push.

## Related

- [System Info & Cluster](system-info-and-cluster.md) — the image, its `CMD` and the workers
- [Server Log Subsystem](log-subsystem.md) — the rest of `logs/`; its retention does not touch `perf/`,
  and the logs archive of the admin panel includes it
- [Scenario suite](test/scenarios.md) — S-PROF-01
