---
type: "Implementation Plan"
title: "Implementation Plan: Profiling Mode for Heavy Operations"
description: "Architecture decisions, external surface and chunks for the launch-attached profiling mode."
---

# Implementation Plan: Profiling Mode for Heavy Operations

## TL;DR

- **All profiling code is a new folder of plain CommonJS files, `server/profiling/`**, shipped to
  `dist/profiling/` and loaded with `node --require` only when `LOGHUB_PROFILING=1`. No new dependency, no
  DB change.
- **The probe instruments the ncc bundle while Node compiles it.** Installations run the bundle, where the first PoC's
  hooks see neither `pg` nor the ticks. The new [PoC](../../../pocs/2026-12-29-1456-profiler-on-bundle/README.md)
  shows that one added call in the bundle's module loader reaches both, in cluster workers and the
  extraction thread. Rejected: markers at `pg`, `processRow` and every tick
  (less fragile, but it is the call-site wrapping FR-0 forbids). An ncc or method-name change breaks the
  probe visibly: it is reported as a missing unit, and the FR-8 skill fails.
- **Docker starts through a small `sh` launcher** instead of `node index.js`; it ends in `exec node`, so signals and PID 1 stay as they are.
- **Findings go to `logs/perf/`**, not to a sibling of `logs/`: only `logs/` is a mounted volume in the release compose, so a sibling
  would be lost with the container.
- **External surface, all additive:** two new API endpoints (`POST /api/v1/perf/tab-summary`, `GET /api/v1/admin/profiling`),
  one env variable, a changed image `CMD`, two JSONL file formats, an aggregation CLI and a `start:profiling` script. Only while the
  mode is on: a script tag in `index.html`, the script's own route and one response header.
- **Expect a flood at first:** a 30-second load gave 55 distinct N+1 findings, because the rules have no
  thresholds, as required. The plan adds no exemption list.
- **Idle work needs one marker in the server code.** The FR-4 example, `enqueueIdleRoots()`, is one `INSERT … SELECT` that returns
  nothing, so from outside a stuck run looks like a healthy one. With the mode on, the job reads its candidates and reports them to the
  probe. Rejected: comparing the ids that queries return, as the requirements suggest. It misses this case and would flag
  healthy jobs that re-read a list, such as the budget check.

## Reference

- [requirements.md](requirements.md)
- PoCs: [heavy-op-profiler](../../../pocs/2026-12-29-1145-heavy-op-profiler/README.md) (what to measure,
  traps), [profiler-on-bundle](../../../pocs/2026-12-29-1456-profiler-on-bundle/README.md) (how to attach)

## Architecture decisions

**Files of `server/profiling/`**

- `probe.cjs` (preload: interception, units, writer, retention), `rules.cjs` (pure: SQL shape, file role,
  anti-pattern rules, fingerprint), `aggregate-findings.cjs` (pure merge plus a CLI), `units.cjs` (tables of
  jobs and expected units), `tab-probe.js` (browser), `start.sh` (launcher).
- `scripts/build-assets.js` and the Dockerfile copy the folder to `dist/profiling/`.
- The scenario stand adds `--require` with `server/profiling/probe.cjs` when a stand's env has
  `LOGHUB_PROFILING=1`, next to the existing coverage preload in `scripts/scenarios/stand.mjs`.
- A `start:profiling` script in `server/package.json` runs the unbundled build with the preload. In dev
  Vite serves the client, so tabs are measured only on a bundle or a stand.

**Probe**

- Modules are recognised by their exports; the bundle is hooked in `Module.prototype._compile`, the
  unbundled build in `Module.prototype.load`.
- The pending minute is written on `SIGTERM` as well as on `exit`: Nest ends a stopped worker by re-sending the signal, so `exit` never
  fires there. The probe's own signal listener must not keep the process alive.
- The probe does nothing in the cluster primary, and nothing at all unless `LOGHUB_PROFILING` is exactly `1`.
- Every hook catches its own errors; the original call always runs with its own arguments and result.
- Queries are counted only at `Client.query` (`Pool.query` ends there). `Pool.connect` callbacks are bound
  with `AsyncResource`. A unit stops counting when it ends.
- `setInterval` callbacks run outside any unit, so lease renewals and library timers are nobody's N+1.
- API units: name from `req.route` when the response closes; `<METHOD> unmatched` for `/api` requests without a route;
  static files are not units, and neither is the `tab-summary` route.
- Job units: the name is the interval name given to `SchedulerRegistry.addInterval`. `units.cjs` maps each of
  those names to the class and the promise-returning method that is one run. An interval registered but not in the table,
  a table entry whose method is not found, and a loader line that is not found are each written as `missing`.
- An upload is one `processRow` run, named by its source kind, separate from the tick that claimed it. The extraction
  thread returns its file counters with its reply, and they are merged into the unit that asked, upload or job.
- File roles come from the known directories: `staged-upload`, `transcript` (the ingest temp files),
  `part-cache`, `export-import`, otherwise `other:<extension>`.

**Rules**

- N+1: one SQL shape more than once in a unit, transaction control excluded. String and number literals
  in the text become `?` before hashing, so an inlined value is never stored.
- Repeated read: more bytes read from a file than its size. Partial reads of different ranges are not a repeat;
  opens for writing are not counted.
- Repeated request: the same method and full URL more than once in one activation. The browser compares URLs in memory
  and sends only the route template.
- Repeated walk: the same log array walked by more than one marked function call in one activation. The parser's internal loops
  are one walk.
- Idle work: a job reports the same non-empty set of picked items in two runs in a row in one worker, and neither run changed a row.
  Only jobs with the marker are checked; today that is `enqueueIdleRoots()`. The ids are hashed in memory and never stored.

**Server and client**

- The probe publishes `globalThis.__loghubProfiling`. Its presence is what "the mode is on" means for the
  server, which never reads the variable and never imports the files:

  ```ts
  interface ProfilingBridge {
    tabProbeFile: string;                    // absolute path of tab-probe.js
    recordTabs(records: TabRecord[]): void;
    picked(name: string, ids: (number | string)[]): void;  // idle-work marker, called inside a job
    findings(): Finding[];                   // the FR-5a merge of logs/perf
  }
  ```

- One new server module, `server/src/profiling/`, holds both routes and the `index.html` middleware. The middleware is
  applied in `AppModule.configure()` after `securityHeaders`, only when the bridge exists. It matches `originalUrl` (`/`,
  `/index.html` and the SPA fallback), drops the encoding headers set for the precompressed file, and serves
  `/profiling/tab-probe.js`. The script is external because the CSP allows no inline script.
- The browser probe publishes `window.__loghubTabProbe = { walk(lines: object): void }`. The client gets one helper,
  `markLogWalk(lines)`, that calls it when present, with one call in each function that walks a whole log:
  `parseSessionLogs`, `deriveSessionUsage`, `computeModelUsage`, `collectBashCalls`, `otelTurnStartsFromLog`,
  `buildHarnessUsageModel`, `resolveFindingTurns`, `buildSysctxAnatomy`, `hasPromptSnapshot`, `buildStartupFacts` and `sortRawLogs`. FR-3's single counter in the parser would miss the tabs that do not use it.
- An activation starts when the `tab` value in the address changes (`pushState`, `replaceState`, `popstate`,
  `hashchange`) and ends at the first idle after rendering with no open request. The first one of a page is the unit
  `page-load`.
- In a VS Code frame the unload beacon carries no token and is refused; the regular batches still arrive, since they go through
  `window.fetch`.

**Storage and skills**

- `units-*.jsonl` is written besides the findings: without it nothing on disk shows that a clean unit was measured, and the
  FR-8 check needs that.
- The admin tab is shown only while the mode is on, by the pattern of the M2M tab (`m2mConfigured`).
- FR-7: a fingerprint not yet in the state file is reported in full. Known fingerprints seen again since the last look are
  only counted in one closing line, which satisfies both FR-7 and its acceptance criterion.
- FR-8: the skill runs the new profiling scenario on the built stand (not `--dev`), because the bundle is what can break.
- Expected units have two levels in `units.cjs`. Every job must be found and patched, else it is `missing`; this catches a rename
  also for jobs that never run on a stand (stands switch off the three that call the internet). A named subset, the API calls,
  uploads, tabs and short-interval jobs of the scenario, must also have run.

## External surface

**API**

- `POST /api/v1/perf/tab-summary` (new). Auth: any logged-in user. Body, at most 16 KB:

  ```ts
  { records: TabRecord[] }                    // at most 50
  interface TabRecord {
    tab: string;                              // /^[a-z0-9-]{1,40}$/, a tab id or "page-load"
    requests: { route: string; count: number; repeats: number }[];  // at most 100; "GET /api/v1/…/:id"
    walks: number;                            // most walks over one log array
  }
  ```

  `count` is all requests of the route, `repeats` the most identical ones. Answers: 204; 400 for a malformed body; 401
  without a login; 404 when the mode is off; 413 over the limit. Unknown fields are dropped. A route that is not `<METHOD> /api/…` or that has a
  UUID or all-digit segment is dropped.
- `GET /api/v1/admin/profiling` (new). Auth: admin, session. Response:

  ```ts
  { enabled: boolean; findings: Finding[] }   // off: { enabled: false, findings: [] }
  interface Finding {
    fingerprint: string;
    rule: 'n-plus-one' | 'repeated-read' | 'repeated-request' | 'repeated-walk' | 'idle-work';
    unit: string;                             // "<kind> <name>"
    detail: string;                           // SQL shape hash, file role, route, "log-lines" or marker name
    firstSeen: string; lastSeen: string;      // ISO 8601
    count: number;
    example: object | null;
  }
  ```

  Sorted by `lastSeen`, newest first. 401 without a login, 403 for a non-admin.
- `GET /profiling/tab-probe.js` (new, only while the mode is on): the static browser probe, no auth, no data.
- `index.html`, only while the mode is on: one more tag, `<script src="/profiling/tab-probe.js"></script>`, first in `<head>`, and no
  caching or precompressed copy of the page. The CSP does not change.
- Response header `X-Loghub-Route: <route template>` on API answers, only while the mode is on.

Compatible: nothing existing changes. An older cached client sends nothing; hooks and the VS Code extension do not use these
routes.

**DB** — none.

**Other**

- Env variable `LOGHUB_PROFILING` (default unset = off; only `1` turns the mode on), read by the launcher and the probe.
  It must be in the process environment, not only in a `.env` file the app loads itself; the release
  compose passes `.env` through `env_file`. A start without the launcher (`node dist/index.js`) needs `--require ./profiling/probe.cjs` as well.
  Documented as a commented line in `release-template/.env.example` and in `user-docs/internal-variables.md`.
- Docker image: `CMD ["node","index.js"]` becomes `CMD ["sh","profiling/start.sh"]`, same working directory. A
  deployment that overrides the command with `node index.js` keeps working, without the mode.
- `server/package.json`: new script `start:profiling`.
- Files in `logs/perf/`, `<date>` as in the app's log names, `<instance>` = `NODE_APP_INSTANCE` or `0`, deleted after 14 days:
  - `findings-<date>-<instance>.jsonl`:
    `{ fingerprint, rule, unit, detail, time, count, example? }`, one line per fingerprint per minute; `example` only on its first
    line in the file: `{ sql?: [{ shape, count }], files?: [{ role, passes }], requests?: [{ route, count, repeats }], walks?, dbMs?, poolWaitMs?, cpuMs? }`.
  - `units-<date>-<instance>.jsonl`: `{ unit, time, sql, files, requests?, walks?, dbMs?, poolWaitMs?, cpuMs? }` for the first run of each unit key that day, in
    the shapes of `example`, or `{ missing: string, time }`.

  New files. The current log retention ignores subfolders; the admin logs archive will include them, which is acceptable because
  they hold no session data. Readers skip lines they cannot parse and fields they do not know.
- CLI: `node aggregate-findings.cjs <perf dir>` prints `Finding[]` as JSON. It has no dependencies, so it runs inside
  the container or on a copied folder.
- `globalThis.__loghubProfiling` and `window.__loghubTabProbe` are internal, not supported interfaces.

## Test coverage plan

- **Algorithm:** a new doc `docs/knowledgebase/algorithms/profiling-findings.md` with rows
  `docs/algorithm-examples/profiling-findings.json` and one table test in `server/src/profiling/`. Rows cover SQL shapes
  (lists, literals, transaction control), each of the five rules with a hit and a clean case, and the merge (several days and
  workers, a broken last line, the count of 1,000).
- **API contract:** two rows in `server/test/contract/registry/f01-infra.ts`, with the mode off.
- **Scenario:** one new file in `tests/scenarios/platform/`, since no scenario covers this feature. It uses `ownStandTest` with
  `LOGHUB_PROFILING=1`: an API call, an upload and the ticks are recorded with their counts; no `missing` line; every expected unit is present; two identical
  requests and two walks forced from the page become findings; an admin sees the tab, its table and an expanded example, another user
  is refused; a bad or oversized
  `tab-summary` gets 400 or 413, and unknown fields and a route with an id are dropped; after a restart of the stand a planted file older than 14
  days is gone. The stand runs two cluster
  workers.
- **Scenario, extended:** `platform/s-plat-01.spec.ts` gets a mode-off step (no script in `index.html`, 404, no `logs/perf`).
  The runner's stand has the mode off, so `auth/s-adm-01.spec.ts` leaves the tab out of its expected list as it does `m2m`, and the tab's row in
  `tours/screen-registry.ts` is marked as needing the mode, so the admin tour does not open it.
- **Image:** no scenario starts the image, so chunk 3 is checked with `adlc-lh:post-impl-check-docker-build` and one start and
  stop of the container with the mode on and off; with it on, the last minute must be on disk after `docker stop`.

## Visual/UX notes

- Admin tab "Profiling", built like the Error logs tab: a table of rule, unit, detail, first seen, last seen and count, sorted by last
  seen, newest first. The last-seen header toggles the order.
- A row expands in place to its example: SQL shapes, file roles or requests with counts, then the timings.
- Empty state: "No findings yet". No filters, no actions.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Rules and aggregation | 5 | Pure functions, no dependencies |
| 2 | Server probe | 6 | Uses the rules of chunk 1 |
| 3 | Launch and packaging | 6 | Starts the probe of chunk 2 |
| 4 | Server module | 5 | Uses the bridge of chunk 2 |
| 5 | Browser probe and walk markers | 5 | Sends to the route of chunk 4 |
| 6 | Admin tab | 4 | Uses the route of chunk 4 |
| 7 | Scenarios | 5 | Needs chunks 1-6 |
| 8 | Skills and documentation | 6 | Uses the scenario of chunk 7 |

### Chunk 1 — Rules and aggregation
The pure part of the profiler exists and is covered by an algorithm table test.
Where: `server/profiling/` (`rules.cjs`, `aggregate-findings.cjs`), the algorithm doc and its rows file, the table test in `server/src/profiling/`
- [ ] SQL shape, file role, fingerprint and the five rules behave as in Architecture decisions
- [ ] No SQL literal, parameter, path or raw URL can appear in a fingerprint, detail or example
- [ ] The merge gives the right first seen, last seen, total count and example across days and workers, and skips a broken line
- [ ] The CLI prints the merged findings per External surface and an empty list for a missing folder
- [ ] The algorithm doc, its rows file and the table test follow `algorithms/README.md`, and the server algorithm tests pass

### Chunk 2 — Server probe
A server started with the preload records its units and writes findings.
Where: `server/profiling/` (`probe.cjs`, `units.cjs`), the marker in the OTEL projection service
- [ ] On the ncc bundle and on the unbundled build, in cluster workers and the extraction thread, API calls, uploads and jobs are recorded with SQL shapes, file passes, database time, pool wait and CPU time, including queries of transactions
- [ ] Every interval registered in `SchedulerRegistry` has a job entry in `units.cjs`; anything not found is written as `missing`
- [ ] The files in `logs/perf/` follow External surface: one line per fingerprint per minute, never rewritten, the pending minute written on SIGTERM and on normal exit without delaying or blocking the shutdown, files older than 14 days removed
- [ ] An error inside the probe never changes the result or the error of the measured operation
- [ ] Without `LOGHUB_PROFILING=1` the preload patches and writes nothing
- [ ] The bridge and the `X-Loghub-Route` header exist as described, and `enqueueIdleRoots()` reports its candidates only when the bridge exists

### Chunk 3 — Launch and packaging
The mode is turned on by the one variable in Docker, in the stand and from the sources.
Where: `Dockerfile`, `.gitattributes`, `scripts/build-assets.js`, `scripts/scenarios/stand.mjs`, `server/package.json`, `release-template/.env.example`, `server/profiling/start.sh`
- [ ] The image starts through the launcher; with the variable unset, empty or `0` the node command line has no `--require`
- [ ] `start.sh` has an LF rule in `.gitattributes`, so an image built from a Windows checkout starts
- [ ] The launcher ends in `exec node`, so a container stop still shuts the server down cleanly
- [ ] `dist/profiling/` holds the profiling files after `npm run build` and in the image
- [ ] A stand whose env has `LOGHUB_PROFILING=1` runs with the probe; other stands are unchanged
- [ ] `start:profiling` works from `server/`, and `.env.example` has the commented variable

### Chunk 4 — Server module
The server takes tab summaries, serves findings and adds the browser probe to the page.
Where: `server/src/profiling/`, `server/src/app.module.ts`, `server/src/common/body-limits.ts`, the contract registry, `docs/knowledgebase/server-endpoint-map.md`
- [ ] `POST /api/v1/perf/tab-summary` and `GET /api/v1/admin/profiling` behave per External surface, with the mode on and off
- [ ] With the mode on, `index.html` carries the external probe script on every path that serves it, under the unchanged CSP and with no stale encoding
- [ ] With the mode off, `index.html` is served exactly as before and `/profiling/tab-probe.js` does not exist
- [ ] The server reads the mode only from the bridge
- [ ] Both routes have contract rows and are in the endpoint map

### Chunk 5 — Browser probe and walk markers
Opening a session tab produces a record with its requests and log walks.
Where: `server/profiling/tab-probe.js`; in `client/src/viewer/`, a `markLogWalk` helper and the functions that walk a whole log
- [ ] Each session tab activation and the page load give one record; a hidden page gives none
- [ ] Requests are sent as route templates with `count` and `repeats`; no raw URL leaves the page
- [ ] The eleven functions named in Architecture decisions call `markLogWalk` once each; the client diff has nothing else
- [ ] Records are sent in batches and flushed with `sendBeacon` on unload; the probe's own requests are not counted
- [ ] Without the probe script the helper does nothing, and a failing probe never breaks the page

### Chunk 6 — Admin tab
An admin sees the findings while the mode is on.
Where: `client/src/viewer/` (tab registry, admin page and its tabs, navigation tree, API client)
- [ ] The tab appears for admins only, and only when `enabled` is true, in the admin page and in the navigation map
- [ ] The table, sorting, expandable example and empty state match Visual/UX notes
- [ ] The tab is loaded in the existing lazy group of admin tabs
- [ ] Client lint, typecheck and algorithm tests pass

### Chunk 7 — Scenarios
The behaviour is covered end to end on the built stand.
Where: `tests/scenarios/` (a new platform scenario, `s-plat-01`, `s-adm-01`, the screen registry)
- [ ] The new scenario covers everything listed in Test coverage plan and passes on the built stand
- [ ] Its failure message names each job that is not patched and each required unit that did not run
- [ ] A renamed job method makes it fail with the name of that job
- [ ] The mode-off step is in `s-plat-01`, and the tours and `s-adm-01` pass with the tab hidden
- [ ] The tests typecheck passes

### Chunk 8 — Skills and documentation
The maintainer can ask for new findings, and a broken probe is caught before a push.
Where: `.claude/skills/`, `CLAUDE.md`, `docs/knowledgebase/`, `user-docs/`
- [ ] A findings skill runs the aggregation CLI on a named installation and reports per the FR-7 decision, with its state in `tmp/perf-findings/<installation>.json`
- [ ] That skill takes paths, hosts and names only from the personal KB; none is in a tracked file
- [ ] A pre-push skill runs the new scenario on the built stand in a subagent and reports the missing units
- [ ] The push flow in `CLAUDE.md` calls the pre-push skill next to `changelog`
- [ ] A KB article `profiling-mode.md` describes the mode, how to add a job to `units.cjs` and how to mark a job for the idle-work rule; the KB index links it, and `system-info-and-cluster.md` has the new image `CMD`
- [ ] `user-docs/internal-variables.md` describes `LOGHUB_PROFILING`, including a start without the launcher; nothing needs internet access
