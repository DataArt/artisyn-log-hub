---
type: "Research Note"
title: "Research findings 1: Profiling Mode for Heavy Operations"
description: "Archive of the codebase research report behind impl-plan.md: knowledgebase, existing patterns, open gaps."
---

All findings come from reading code and docs. I ran no probe and no tests, and changed no files. Items marked (inferred) follow from the code but were not executed.

## Biggest finding: the PoC attach mechanism does not work on the production build
- FR-0 says "attached as in the PoC". The PoC preload patches by `Module._load('pg')` and by path regexes (`/upload-queue-scheduler\.service$/`, `/otel-projection\.service$/`). That only works on the unbundled tsc output (`server/dist/main.js`, `server/dist-scn/main.js`). The PoC README says so under "Not covered", and says the product should wrap the points in code, which contradicts FR-0.
- Production is an **ncc single-file bundle**: `Dockerfile` server-build, root `build:server`, and the scenario stand via `scripts/scenarios/build-stand.mjs`.
- In the current `dist/index.js`, `class Pool`, `class Client`, `SchedulerRegistry`, `OtelProjectionService` and `UploadQueueSchedulerService` are all inlined, so a preload never sees them load.
- Only Node built-ins remain real `require`s (`fs`, `node:fs`, `node:fs/promises`, `http`, `worker_threads`). `fs`, `http` and `Worker` patches should therefore still work in the bundle (inferred).
- `pg` / `pg-pool` contain no `diagnostics_channel` hook, so there is no outside signal for queries.
- **The plan must choose how to reach `pg` and the ticks.** My recommendation is a few in-code markers that hand objects to a global set by the preload and do nothing when it is absent:
  - the pool / `Client` in `server/src/database/database.module.ts`;
  - `processRow`;
  - one tick-naming point.
- The alternatives are making `pg` an ncc external, or rewriting the bundle source at load. Both are more fragile.

## Requirements summary
An off-by-default debugging mode (`LOGHUB_PROFILING=1`), attached at launch by a server preload plus a browser probe script injected into `index.html`.
- **Records:** per unit of work (`api` / `upload` / `job` / `tab`), SQL shapes with counts, file passes, tab requests and log-line walks.
- **Findings:** binary anti-patterns with no thresholds: repeated SQL shape, file re-read, repeated request, repeated log walk, idle background job.
- **Storage:** per-minute JSONL lines per worker per day in `perf/`, kept 14 days. One aggregation script feeds both a read-only admin page and a "what's new" skill.
- **Guard:** a pre-push skill fails, naming the missing unit, if an expected unit is not recorded.
- **Constraints:** no SQL params, log content or paths stored; must work in cluster mode and offline; a probe failure never breaks the operation; minimal diff to existing code.

`notes.md` holds the PoC problems, none fixed:
- the extraction thread reads a transcript 6 times;
- the OTEL projection tick is an N+1, up to 254 queries;
- four tabs put 51,000-78,000 DOM nodes on the page;
- a cold page load requests the session list twice.

An open to-do in the requirements: check whether PostgreSQL JIT also slows the session list.

## Wireframes
None referenced. The admin page has only the FR-6 text.

## Knowledgebase (`docs/knowledgebase/`)
- **`log-subsystem.md`**
  - Logs live in cwd-relative `logs/` with an `-i<NODE_APP_INSTANCE>` suffix. The variable is unset in dev and in the cluster primary.
  - Only `/app/dist/logs` is bind-mounted in the release compose.
  - `GET /admin/logs-archive` zips the whole `logs/` directory. The retention sweep ignores subfolders and other file names.
- **`static-asset-serving.md`**
  - The server never writes into the served static dir, so inject `index.html` in memory.
  - In dev, Vite serves the SPA, so server-side injection does not happen there.
  - Check static changes in the ncc bundle, not only in dev.
- **`system-info-and-cluster.md`, `upload-queue.md`, `otel-tabs.md`**: listed in the index as relevant (cluster workers, ingest, projection drain). I did not read their bodies.
- **`server-endpoint-map.md`**: guard shorthands (`session`, `admin`), and what to update when a controller or rule changes.
- **`twins-and-cross-cutting-rules.md`**
  - A new env var gets a commented line in `release-template/.env.example`, with no compose `environment:` entry.
  - New lazy pages join an existing lazy group.
  - Register any rule duplicated between probe and server.
- **`algorithms/README.md`**: algorithm tests need a doc plus `docs/algorithm-examples/<name>.json`. Good candidates are SQL-shape normalisation, the finding rules, and aggregation/merge. `log-retention.md` is the closest model.
- **`server-conventions.md`, `.claude/rules/server.md`**: `npm run perf` must not degrade by more than 20%. Routes need JSDoc descriptions.
- **Also relevant:** `test/index.md`, `client-routing-and-layout.md`, `ui-principles.md`, `release-pipeline.md` (indexed, not read).

## Existing patterns

**Launch and packaging**
- `scripts/scenarios/coverage-flush.cjs` with `scripts/scenarios/stand.mjs` (`COVERAGE_PRELOAD`, `nodeArgs`): an existing `--require` preload on the bundled server, and its comments confirm the extraction thread inherits it. It is the best model, and `stand.mjs` is where scenarios would add the probe.
- `Dockerfile` ends with `CMD ["node","index.js"]`. There is no entrypoint script, so conditional attachment needs a new small launcher. Alpine has `sh`; it should `exec` node so signals still reach it.
- Places a new probe file must be copied or launched:
  - `scripts/build-assets.js` (→ `dist/`), `Dockerfile`, `scripts/scenarios/build-stand.mjs` (outputs and the `INPUT_DIRS` / `BUILDER_FILES` hash), `scripts/scenarios/dev-stand.mjs`;
  - `server/package.json` `start*` scripts, which run through `nest start`, so they need `NODE_OPTIONS` or similar.
- `server/src/cluster/cluster-primary.ts` `forkSlot()`: workers get `NODE_APP_INSTANCE`; `cluster.fork` inherits `execArgv`. The probe also loads in the primary and must stay silent there.

**Server measuring points**
- `server/src/database/database.module.ts`: `pool.query` is already wrapped for the SQL log. `pool.query` ends in `client.query`, so **count only at `Client.query`** or every query counts twice. The PoC does this.
- `server/src/logs/upload-queue-scheduler.service.ts`: `tick()` loops over `processRow()` (private), which calls `ingestRow()`. The upload unit nests inside the tick unit, so it must be separate. `UploadLease` repeats its renewal UPDATE on a timer inside the unit.
- Background jobs: 25 `schedulerRegistry.addInterval(NAME, interval)` calls across `server/src`, each with a stable name constant.
  - That registry name is the natural job name and the expected-units list for FR-8.
  - Several services also run a first tick directly at start-up, outside the interval.
- `server/src/logs/otel/otel-projection.service.ts`: `tick()` → `projectChunks` / `projectRoot` (the N+1, one transaction per root) and `enqueueIdleRoots()` (the idle-work case).
- Extraction thread: `server/src/logs/extraction/extraction-thread.service.ts` and `extract-worker.ts`.
  - It is one long-lived worker, one job at a time.
  - Messages are `progress` / `done` / `failed`, and the host's `onReply` switch ignores unknown kinds, so an extra counters message is safe.
  - Background jobs use the thread too (e.g. `repositories.service.ts:1707`), so counters must merge into whichever unit posted the job, not always an upload.
- `server/src/logs/body-blocks/line-source.ts` `FileLineSource`: one `openSync`, then repeated positional `readSync` walks. Opens alone miss re-reads, so passes must come from bytes or offsets. `only(kinds)` walks are partial, so bytes ÷ size gives fractions.
- File roles can be derived from the directories: staged uploads in `UPLOAD_QUEUE_DIR`, `ingest-tmp/spool-*.jsonl` (`ingest-temp-files.service.ts`), `part-cache`, `EXPORT_IMPORT_DIR`.
- `server/src/common/request-context.ts` `requestContextStorage`: existing per-request ALS, but it holds the raw path, so it is not usable as a unit key.

**PoC traps to carry over**
- Stop counting once a unit has ended (timers keep the request context).
- Bind `Pool.connect` callbacks with `AsyncResource`.
- Do not attach `data` listeners to streams; use `bytesRead`.

**Server module, route and page**
- `server/src/error-logs/` (module, service, types; reads files, returns empty when the dir is missing), exposed through `server/src/admin/admin-panel.controller.ts` (`SessionAuthGuard, AdminGuard`). Closest model for FR-6.
- `server/src/log-retention/` (pure `log-retention-plan.ts` plus a service): model for the 14-day cleanup.
- `server/src/common/body-limits.ts` with `app.module.ts` `configure()`: the global limit is 500 KB, and smaller per-route limits are wired there.
- `server/src/common/security-headers.ts`: CSP is `script-src 'self' 'wasm-unsafe-eval'`, so the probe must be a **same-origin external file, not inline**. A classic script in `<head>` runs before the deferred app module.
- `ServeStaticModule` in `app.module.ts` and `createPrecompressedStaticMiddleware` in `main.ts`: injection must run before both and cover `/`, `/index.html` and the SPA fallback. `/index.html` may otherwise be served as a prebuilt `.br` / `.gz`.

**Client**
- Admin tab: `client/src/viewer/tab-ids.ts` (`ADMIN_TABS`, `TAB_REGISTRY`), `pages/admin/AdminPage.tsx`, `pages/admin/tabs/AdminErrorLogsTab.tsx` + `ErrorLogDetailModal.tsx`, `api.ts` `fetchErrorLogs`.
- Conditional tab: `m2mConfigured` / `useM2mAdminState` / `canSeeM2m` shows a tab only when the server feature is on. It also feeds `pages/map/nav-tree.ts` and `useNavTreeInput.ts`.
- Session tab ids: `SESSION_TABS`. The active tab is the `tab` param in the hash (absent = `summary`). React Router changes it through the History API, so `hashchange` alone will not fire; wrap `pushState` / `replaceState` (inferred).
- `client/src/viewer/lib/embed-mode.ts` also wraps `window.fetch`, after the probe would. In VS Code embed mode auth travels in headers, which `sendBeacon` cannot send, so unload beacons there would get 401 (inferred).
- Walk counter: `parseSessionLogs` in `session-log/log-parser.ts:1787` is the common parser. It is called from `useRepositoryData.ts:332`, `SessionLogView.tsx:92`, `CallTreeView.tsx:72`, the charts, the session map and others.

**Tests (only the three allowed kinds)**
- Contract: rows in `server/test/contract/registry/f01-infra.ts`, next to `F01-admin-error-logs`.
- Scenario:
  - `ownStandTest(mode, env)` in `tests/scenarios/helpers/own-stand.ts` starts a stand with its own env;
  - `platform/s-plat-01.spec.ts` covers headers and is a natural "mode off" step;
  - `auth/s-adm-01.spec.ts` covers admin tabs and access;
  - a new tab needs a row in `tours/screen-registry.ts`.

**Skills and push flow**
- `.claude/skills/changelog/SKILL.md` and the `# changelog` section of `CLAUDE.md` are where FR-8 hooks in.
- `.claude/skills/nodejs-script` requires CommonJS, synchronous, built-ins only.
- Installation access details come from the personal KB (gitignored); `tmp` is gitignored. Keep installation names out of the plan.

## Open gaps the plan must decide
1. **Reaching `pg` and ticks inside the ncc bundle** (above). This also affects acceptance criterion 1.
2. **Where `perf/` lives.** "Next to the server's logs" as `dist/perf` is outside the mounted volume and is lost when the container is recreated. `logs/perf/` persists and is ignored by the current sweep, but would be included in the logs archive and the disk-usage figure. I recommend `logs/perf/`.
3. **Binary rule vs legitimate repeats.** With no threshold, these would report on nearly every run:
   - lease-renewal UPDATEs;
   - per-row or per-root loops inside one tick;
   - batched block reads and writes (inferred);
   - known ingest repeats: the PoC saw statements repeated up to 7 times.

   Decide whether that is accepted or needs explicit exemptions.
4. **"File read more than once"**: define a pass for partial `only()` walks and `at()` reads, and make sure writes and appends (log streams) are not counted.
5. **Request identity in the browser**: FR-3 counts by route template, but FR-4 says "one request sent more than once". Fetching one log part per sub-agent repeats a template with different URLs. The PoC tracked both. I recommend flagging identical method + URL in memory and storing only the template.
6. **Client route templates**: the browser sees only raw URLs with session ids. No shared route-template list exists; the PoC regex handles only UUIDs and numbers.
7. **"Log lines walked"**: many tabs bypass `parseSessionLogs`: `collect-bash-calls.ts`, `deriveSessionUsage`, `session-summary-derive.ts`, `harness-session-tree.ts`, `otelTurnStartsFromLog`, the sysctx tab, Raw logs. One counter in the parser misses them. The parser also loops over events many times internally, so the unit should be "one `parseSessionLogs` call per log array".
8. **Page load as a unit**: FR-4 mentions repeated requests per page load, but unit kinds include only `tab`. It needs a name.
9. **API unit names**: requests ended by middleware (401, static files) have no `req.route`. Decide whether static and `/health` requests are units at all, and exclude the probe's own `tab-summary` route.
10. **Idle-work rule**: no existing mechanism. Needs a definition of "same items" and how many consecutive ticks count (hash of returned ids plus affected-row count, in memory per worker). With `SKIP LOCKED`, workers may alternate.
11. **Launcher for conditional attach** in Docker, `dist/`, dev and stands: nothing exists today.
12. **Admin page when the mode is off**: hide the tab (m2m pattern) or show an empty state. Old findings may still exist on disk.
13. **Sharing the aggregation script** between the bundled server and a standalone skill: no exact precedent. Options are a `packages/` module or a plain CommonJS file shipped beside the probe. The skill may run against a container without the repo.
14. **Dev mode**: with Vite serving the SPA there is no injection, so tab measuring works only on the bundle or stand unless the plan adds a Vite path.
