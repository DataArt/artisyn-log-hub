---
type: "Task"
title: "Profiling Mode for Heavy Operations"
description: "An off-by-default mode, attached at launch, that finds anti-patterns (N+1, repeated file reads, repeated requests and log walks) in API calls, parsed files, background jobs and browser tabs and writes them to files on disk."
---

# 2026-12-29: Profiling Mode for Heavy Operations

**Status:** done
**Archived:** 2026-12-29
**Priority:** medium
**Type:** feature
**Module(s):** server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-29
**Tracker:** GH-296 https://github.com/DataArt/artisyn-log-hub/issues/296

## Description

The idea, a non-functional requirement for every potentially heavy operation:

1. API calls;
2. parsing of uploaded files;
3. rendering of the browser tabs that are built from logs.

For each of them look inside (white box): which queries run and how many times, which files are read
and how many passes, which requests a tab sends and how many times it walks the log lines. An
anti-pattern is binary: it is there or it is not, and if it is there it is a bug, whatever it costs in
milliseconds. There are no thresholds and no timing rules; the mode's own overhead is not a constraint.

The mode is a debugging one: off by default, always on in the maintainer's installation. Findings go to
files on disk; later the maintainer asks Claude to look at an installation and Claude reports what is
new since the last look.

The PoC [heavy-op-profiler](../../../pocs/2026-12-29-1145-heavy-op-profiler/README.md) shows that this
works on the unchanged server and client and finds real problems. It also lists the traps of the
implementation. Today's SQL log is not enough: it misses the queries of transactions, cannot tell
background jobs apart, and knows nothing about files.

## Functional Requirements

- FR-0: The profiler is attached by how the application is launched, not built into its code, as in
  the PoC. The server gets a preload module (`node --require <probe>`), added by the start script /
  Docker entrypoint only when the mode is on; it intercepts `pg`, `http`, `fs` and the known units of
  work from outside, with `AsyncLocalStorage` / `async_hooks`, and reaches the extraction Worker through
  the inherited `execArgv`. The browser gets a separate probe script that the server adds to the served
  `index.html` only when the mode is on. Changes in the existing code are limited to a few small
  markers where the probe cannot see from outside (e.g. a log-line walk counter in the client parser, a
  name for a unit of work); no wrapping of call sites across the codebase. New code lives in the probes
  and one new server module.
- FR-1: One environment variable, `LOGHUB_PROFILING=1`, turns the mode on; it is off by default. When it
  is off, the probes are not loaded and nothing is measured or written.
- FR-2: The server probe records, per unit of work (each API call, each processed upload with the
  extraction thread, each run of a background job): queries by SQL shape with their counts, opens and
  passes per file, and, as context for a finding, database time, pool wait and CPU time. Queries inside
  transactions count too.
  - Unit key = kind (`api` | `upload` | `job` | `tab`) + name: HTTP method + route template for API
    calls (read from `req.route` when the request ends, `unmatched` for 404s; never the raw URL), the
    source kind for uploads (one unit for the whole upload, extraction thread included, so a file read
    once by each of several steps is a repeated read; step names go into the finding's detail), a fixed
    tick/job name for background jobs, the tab id for tabs.
  - SQL shape = the parameterised statement text with `IN (...)` / `VALUES` lists collapsed, hashed.
    Files are identified by role (`transcript`, `staged-upload`, ...), never by path.
  - What the preload intercepts: incoming HTTP requests, `pg` `Pool.query`, `Pool.connect` (bound with
    `AsyncResource`), `Client.query` (transactions), file opens and reads in `fs`, each background tick
    / `processRow` as its own explicitly ended unit, and the extraction Worker, which counts locally and
    sends its counters back to be merged into the upload.
- FR-3: The client probe records, per session tab activation (from the switch to the first idle after
  rendering; hidden tabs are not measured): requests by method + route template with their counts
  (wrapped `fetch`) and how many times the log lines are walked (the one counter added in the parser).
  It sends its records to `POST /api/v1/perf/tab-summary` (any logged-in user, small body limit, tab id
  and numbers only, unknown fields dropped, 404 when the mode is off), batched per page and flushed with
  `sendBeacon` on unload.
- FR-4: Anti-patterns, each a finding when it occurs even once:
  - one SQL shape run more than once in one unit (N+1); transaction control statements (`BEGIN`,
    `COMMIT`, `ROLLBACK`, `SAVEPOINT`) are not counted;
  - one file read more than once (more than one pass) in one unit;
  - one request sent more than once by one tab activation or by one page load;
  - the log lines walked more than once by one tab activation;
  - a background job that, tick after tick, picks up the same items and changes nothing (the PoC's
    stuck `enqueueIdleRoots()` candidates).
- FR-5: Findings are appended to files on disk, in a `perf/` folder next to the server's logs, one JSONL
  file per worker per day (`findings-<date>-<NODE_APP_INSTANCE>.jsonl`); files are never rewritten.
  - Fingerprint = rule + unit key + detail (SQL shape hash, file role or request route).
  - The worker counts occurrences in memory and once a minute appends one line per fingerprint seen in
    that minute: fingerprint, rule, unit key, detail, time, count; the first line of a fingerprint in a
    file also carries one example (SQL shapes / file roles / requests with counts and the context
    timings).
  - Files older than 14 days are deleted.
- FR-5a: One aggregation script reads all `perf/*.jsonl` files (all days, all workers) and merges the
  lines by fingerprint into: first seen, last seen, total count, example. Both the admin page and the
  skill use it; nothing is merged at write time.
- FR-6: A simple admin page lists the findings merged by the FR-5a script: rule, unit, detail, first seen,
  last seen, count, with the example expandable. Read-only, admin role only, no filters beyond sorting
  by last seen.
- FR-7: A skill runs the FR-5a script on the `perf/` files of a named installation and reports the
  findings that are new or seen again since the last look, keeping what it has already reported in a
  gitignored state file under `tmp/perf-findings/`, one per installation. How to reach each
  installation's `perf/` folder (path, container, host) is read from the personal KB `docs/kb-local/`;
  installation names, hosts and paths never appear in tracked files, the skill included.
- FR-8: Because the probe depends on internal names (modules, ticks, `processRow`), a skill checks it
  before every push: when the user tells the agent to push, the agent runs the skill in a local
  subagent, which starts the server with the mode on, runs a short load (API calls, an upload, the
  background ticks, opening the session tabs) and fails, naming the missing unit, if any expected unit
  kind or name is not recorded. The push flow in `CLAUDE.md` calls it next to the `changelog` skill.

## Out of scope

- Profiling the hook: its esbuild bundle hides internal names from a preload and attaching one would
  change the launch commands the installer writes on users' machines. A later option is an `fs`-only
  preload via `NODE_OPTIONS` on the maintainer's own machine.
- Work Hub and AgentBook.

## Non-Functional Requirements

- Stored data holds no SQL parameters, log content, file paths of users or other session data.
- The `perf/` folder is bounded, by the per-minute lines and the retention of FR-5.
- It works in cluster mode and in an installation without internet access.
- A failure of the profiler never fails the measured operation.

## Acceptance Criteria

- [ ] The diff to existing server and client code is limited to the launch scripts, the `index.html`
      injection and a few small markers; everything else is new files (FR-0).
- [ ] Without the variable the probes are not loaded, `index.html` has no probe script, nothing is
      written and the summary route stores nothing (FR-1).
- [ ] An API call, an upload and a background job each record their SQL shapes with counts and file
      passes; queries of a transaction are included; the unit key holds no ids (FR-2).
- [ ] Opening a session tab records its requests and log-line walks (FR-3).
- [ ] A deliberate double query, a double file read, a double request and a double log walk are each
      reported, even when they cost under 1 ms; a unit without them gives no finding (FR-4).
- [ ] The same anti-pattern seen 1,000 times in one minute adds one line with count 1000; files older
      than 14 days are removed (FR-5).
- [ ] The aggregation script merges the lines of several days and several workers into one finding per
      fingerprint with the right first seen, last seen and total count (FR-5a).
- [ ] An admin sees the findings on the admin page; another user cannot open it (FR-6).
- [ ] The skill reports a finding once and then only when it is new for that installation (FR-7).
- [ ] After renaming a background tick function the pre-push skill fails and names the missing unit
      (FR-8).

## Open Questions

## Common sense considerations

- Unit keys use route templates, stage names, job names and tab ids, never raw URLs or paths (privacy NFR).
- Files are identified by role.
- SQL shape is the parameterised text with `IN`/`VALUES` lists collapsed, hashed.
- Transaction control statements are not an N+1.
- The idle-work rule compares, per background query, a hash of the returned row ids with the previous tick and whether any row was changed; the hash stays in memory.
- Timings are kept only as context of a finding, never as a rule.
- CPU time is measured exactly (`async_hooks`) for every unit, since overhead does not matter.
- One append-only JSONL file per worker per day avoids write contention in cluster mode; the aggregation script merges them.
- A partial last line (a crash mid-append) is skipped by the aggregation script.
- The variable is `LOGHUB_PROFILING=1`.
- The client needs no mode flag: the probe script is present in `index.html` only when the mode is on.
- The probe's dependence on internal names is caught by the pre-push skill, not by building the probe into the code.

## Notes

<!-- Append timestamped notes here as work progresses -->

- 2026-12-29: Problems the PoC found, not fixed yet: [notes.md](notes.md).
- 2026-12-29: To check: whether PostgreSQL's JIT compilation also slows the session list, as it did the
  idle OTEL session check, and whether `jit=off` for Log Hub's connections is the better general fix.
