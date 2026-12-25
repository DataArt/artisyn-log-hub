---
type: Test Strategy
title: Test Strategy Overview
description: The test suites of this repo — scenarios on an isolated stand, API vs DB contracts, doc-driven algorithm units (the only unit tests left, since 2026-10-16), the legacy tests/e2e remainder — the canonical commands and health checks, the shared-DB rule, the 80 % scenario-coverage target and where a new test belongs.
tags: [testing, strategy, overview]
generated: { by: "claude-code", at: "2026-12-24T02:10:00+04:00" }
---

The repo's tests are organised around **user scenarios on an isolated stand**. The scenario suite
covers user-visible behaviour end to end; contracts pin API rows against SQL; algorithms a person
can check on paper get doc-driven table tests. **Those are the only unit tests**: on 2026-10-16 every
other server, client, hook and installer unit / `*.e2e-spec.ts` test was deleted. Target:
**≥ 80 % coverage from scenarios** — code a scenario does not reach is a missing scenario or dead
code. Start here, then open the suite you need:

| Suite | Runner | Where | KB |
|---|---|---|---|
| **Scenarios** (P0 user scenarios, screen tours, corpus) | Playwright on its own stand, auth modes A/B/C | `tests/scenarios/`, `tests/golden/`, `tests/corpus/` | [scenarios.md](./scenarios.md) |
| **API vs DB contracts** | Jest, own app and `contract_*` schema | `server/test/contract/` | [contract-tests.md](./contract-tests.md) |
| **Algorithm units** (doc examples = test rows) | jest / vitest / `node --test` | `*.algo.spec.ts`, `*.algo.test.ts` next to the code | [../algorithms/README.md](../algorithms/README.md) |
| Server jest runner (algorithm tests + migration lock check, no DB) | Jest | `server/src/**` | [below](#the-server-jest-runner) |
| Client vitest runner (algorithm tests) | Vitest | `client/src/**` | [client-unit-tests.md](./client-unit-tests.md) |
| Hook `node:test` runner (algorithm tests) | `node --test` | `hook/.claude/telemetry_tool/__tests__/` | below |
| **Legacy e2e** (specs not yet replaced by scenarios) | Playwright against the running dev app | `tests/e2e/` | [e2e-tests.md](./e2e-tests.md) |
| Memory-limited check of very large transcripts, ingest timing of two images (manual, not a health check) | `node scripts/load-test/large-transcript.js` against a Docker image; options in its header | `scripts/load-test/` | [upload-queue.md](../upload-queue.md#memory-of-large-transcripts) |
| Manual pre-prod run | `/big-prod-e2e-test` skill | `.claude/skills/big-prod-e2e-test/` | [big-prod-e2e-test.md](./big-prod-e2e-test.md) |

Never add another unit, component or `*.e2e-spec.ts` test in any package (CLAUDE.md → "Test
policy"); `tests/e2e/` is legacy and takes no new specs either.

For contributors, [tests/README.md](../../../tests/README.md) and
[tests/scenarios/README.md](../../../tests/scenarios/README.md) are the public, self-contained guides:
environment (Postgres, Mailpit, `bun`, ports), the `AUTH_MODE` matrix, and how to run each suite.

A host dev server in `AUTH_MODE=password-confirm` (Mode 3, the `server/.env.example` default) outside
`NODE_ENV=test` refuses to start unless Mailpit (`localhost:1025`) is running — Mode 3 fails fast on an
unreachable SMTP relay. The contract suite (`NODE_ENV=test`) and the scenario stand are unaffected (the
stand's mode B brings its own Mailpit).

# Canonical commands

These are the ONLY approved commands. The source of truth is
`.claude/repo_config/repo-health-checks.json`; [CLAUDE.md → "Test & build commands (canonical)"](../../../CLAUDE.md)
and this table mirror it. How the commands behave and how to run them: [Build and run notes](#build-and-run-notes).

| Purpose | Command | Run from | Health check |
|---|---|---|---|
| Build (all packages → `dist/`) | `npm run build` | repo root | `build` |
| Client lint | `bun run lint` | `client/` | `client-lint` |
| Client typecheck (tsc) | `bun run typecheck` | `client/` | `client-typecheck` |
| Client algorithm tests (Vitest) | `bun run test` | `client/` | `client-unit` |
| Server lint | `npm run lint` | `server/` | `server-lint` |
| Server typecheck (tsc) | `npm run typecheck` | `server/` | `server-typecheck` |
| Server algorithm tests (Jest, no DB) | `npm run test` | `server/` | `server-unit` |
| API vs DB contracts | `npm run test:contract` | `server/` | `contract` |
| Build-script tests (`node --test`) | `npm run test:scripts` | repo root | `scripts-unit` |
| Tests typecheck (tsc over `tests/`) | `npm run typecheck:tests` | repo root | `tests-typecheck` |
| Hook algorithm tests | `npm test` | `hook/` | `hook-tests` |
| Scenarios, every auth mode (A–E) at once + corpus | `npm run test:scenarios -- --only scenarios,corpus` | repo root | `scenarios` (final only) |
| Legacy e2e, fast `@core` loop | `npm run test:e2e` | repo root | `e2e-fast` |
| Legacy e2e, rest (every test not tagged `@core`) | `npm run test:e2e:full` | repo root | `e2e-full` (final only) |
| Published site check (S-SITE-01, `tests/site/`: the GitHub Pages site, deck and one-pager in Chromium; needs internet) | `npm run test:site` | repo root | none — CI job `site` in `checks.yml` |

- **Fast set vs full set.** Every iteration (`finalRun: false`) runs the fast set: all `static`
  checks plus `build`. `contract`, `scenarios`, `e2e-fast` and `e2e-full` are
  `finalOnly` and run only in the final verification. While iterating, run just the touched
  scenario: `npm run test:scenarios -- --dev --mode <a|b|c|d|e> --only scenarios --grep "<@S-TAG>"`.
- Never use `npx vitest`, `npx playwright test`, bare `jest`/`npx jest` or `ng lint`. The root
  `package.json` has no `lint`/`test` scripts — use the per-package commands above.
- `npm run test:site` is a build check of the published site, not a product test and not one of
  the three test kinds: it has no stand, is no health check and runs in CI on pull requests (see
  [scenarios.md](./scenarios.md) → "The published-site check").
- Manual pipelines, not health checks: `npm run corpus:generate` (monthly corpus refresh, see
  [scenarios.md](./scenarios.md)) and `npm run corpus:bootstrap` (records and approves a local set;
  `tests/corpus/sets/` is gitignored and the corpus tests skip without a set).

# Build and run notes

- **Root `npm run test:scripts` is not a stub** (unlike a root `lint` / `test`): it runs Node's
  built-in test runner over `scripts/__tests__/*.test.js` and `client/scripts/__tests__/*.test.cjs`
  (build/release-script helpers only — no docker, no DB, no dev app).
- **`npm run build`** is orchestrated by `scripts/build.js`: it runs the client build, the server
  (ncc) build and the hooks-installer branch concurrently, then does every copy step in a single
  process (`scripts/build-assets.js`). Output is byte-identical to the old flat chain, still
  available as `npm run build:serial` to bisect a build problem serially.
- **Lint cache.** Both lint commands use `eslint --cache` (cache files under `tmp/`). A first run
  after changing eslint config or dependencies is full-cost; later runs only re-lint changed files.
  Delete `tmp/.eslintcache-*` if you suspect a stale cache.
- **Neither build typechecks, so `typecheck` is not optional.** The client build is bare
  `vite build`; esbuild strips TypeScript types without checking them, so a wrong `import type` path
  or a type error compiles clean. The server build compiles via `ncc` from `server/src/main.ts`, so
  it only sees that module graph and never `server/test/**`. eslint is not type-aware here either.
  `bun run typecheck` / `npm run typecheck` (~6 s and ~4 s, `static` group) are the only checks that
  catch type errors. Never silence a type error with `any`, `as` or a widened type — fix the root
  cause. `tsc` reports only the first incompatible property of an object literal at a time, so
  after fixing one, re-run: more may be queued behind it.
- **Foreground vs background.** In an interactive session, long-running commands
  (`npm run build`, `npm run test:e2e:full`, server `npm run test`) run in the background so the
  session stays responsive. Inside a one-shot check subagent (`adlc-lh:check-health`) the opposite
  applies: run in the foreground with an explicit `timeout`, never backgrounded — that agent has
  nothing else to do, `TaskOutput` is not available to it, and background-and-poll was measured
  adding several minutes per check.
- **Scenarios** (`npm run test:scenarios`, check `scenarios`, 900 s, `finalOnly`). One check on
  purpose: all modes A–E run at the same time, each on stands of its own; mode A runs a 6-worker
  parallel invocation and a 1-worker `@serial` one on two stands at once (`SCENARIOS_WORKERS`
  overrides the 6); `--sequential` runs the modes one at a time. The 900 s is for a fast machine — a
  run on a slow one with `LOG_HUB_TEST_TIMEOUT_SCALE` can exceed it. The stand is built once; each stand has its own
  port and `scn_*` schema and never touches the dev server. Needs Postgres and, for modes B and D,
  Mailpit (`docker compose -f tests/scenarios/docker-compose.yml up -d`). Modes D
  (`strict-managed`) and E (`cognito-oauth`) restart their stand once on the same schema before the
  scenarios run; mode E also runs an offline mock OIDC provider in the runner (no AWS). It is in
  the `app` group because its stand build rewrites the installer in place like `npm run build`.
  While iterating, `--dev` uses the warm dev stand: a background supervisor
  (`scripts/scenarios/dev-stand.mjs`, started by the first `--dev` run and left running) keeps
  `server/dist-scn` compiled from the sources; stop it with
  `node scripts/scenarios/dev-stand.mjs --stop`. See [scenarios.md](./scenarios.md) and
  `tests/scenarios/README.md`.
- **Contracts** (`npm run test:contract` from `server/`, check `contract`, 600 s, `finalOnly`): own
  app on a free port, own `contract_*` schema with the world-v1 fixture, needs only Postgres. In
  the `app` group because it shares Postgres with the e2e suites and the scenario stand;
  `npm run test:scenarios` also runs it as its `contract` step. See
  [contract-tests.md](./contract-tests.md) and `server/test/contract/README.md`.

# Shared resources

- The **contract suite**, the **scenario stand** and the **legacy e2e** use the same Postgres
  server. Contracts and scenarios each work in their own throwaway schema (`contract_*`, `scn_*`);
  the legacy e2e drives the dev app and the dev DB. They and the build are in the `app`
  health-check group, which runs them one at a time.
- `npm run build` rewrites `server/src/public/static/*`; the watched dev backend reloads on that,
  which drops the backend mid-run of a legacy e2e suite. The scenario stand is built into
  `tmp/scenarios/stand/` and never touches `server/src/public/static` or the dev DB (the runner
  fails the run if either changed).
- The `static` group (lint, typecheck, the server jest run, vitest, script and hook tests) needs no DB and no
  dev app and runs alongside the `app` group.

# The server jest runner

`npm run test` in `server/` runs only the `*.algo.spec.ts` table tests and
`src/database/migration-lock-check.spec.ts` (the startup half of the migration immutability guard,
[../db-schema-code.md](../db-schema-code.md)). The `jest` block of `server/package.json` has **no
`globalSetup`**: no Postgres, no schema, no app, which is why it is a `static` health check. Every
other server spec, including all `*.e2e-spec.ts`, was deleted on 2026-10-16 — do not add new ones.
`jest.contract.config.js` runs the contract suite; `jest.stryker.config.js` is for mutation runs.
`server/test/` holds only the contract suite and the two helpers it imports
(`helpers/create-app.helper.ts`, `helpers/env-snapshot.helper.ts`).

# The hook algorithm tests

The hook (`hook/`) is a standalone, dependency-free Node package. `npm test` (from `hook/`) runs
`node scripts/run-tests.js`, which collects `hook/.claude/telemetry_tool/__tests__/*.test.js` and
hands them to `node --test` (a glob given straight to `node --test` needs Node ≥ 21; the hook
supports Node ≥ 22). Only the three `*.algo.test.js` files remain (`cost-formula`, `work-time`,
`ndjson-tolerance`); doc rows marked server-only are skipped there by design.
`__tests__/test-helpers.js` stays because `tests/scenarios/helpers/hook-process.ts` uses it.

Hook and installer behaviour seen by a user (upload, state, compatibility with old hook versions,
install / upgrade / uninstall) is covered by `tests/scenarios/hook/` and
`tests/scenarios/installer/`. The installer package has no test suite of its own any more.

# Which suite should a test go in?

Only three kinds of tests exist (CLAUDE.md → "Test policy"); do not multiply them:

| You changed… | Test | Where |
|---|---|---|
| An algorithm that has a doc in `docs/knowledgebase/algorithms/` | Rows in its rows file `docs/algorithm-examples/<name>.json` (the `*.algo.*` test reads them); a new test file only with a new doc | [../algorithms/README.md](../algorithms/README.md) |
| A route (new or changed response) | A contract registry row | [contract-tests.md](./contract-tests.md) |
| Behaviour (UI, API flow, hook, installer, schedulers, error paths) | A **step in an existing scenario**; a new scenario file only for a genuinely new feature (screen tours and golden sessions are scenarios too) | [scenarios.md](./scenarios.md) |

Anything a scenario cannot reach is a missing step or code that is not needed — never a unit test.

Do not add new specs to `tests/e2e/`: write a scenario instead.

# Related

- [../task-checks-guide.md](../task-checks-guide.md) — where tests fit in the task lifecycle and post-implementation checks
- [../server-endpoint-map.md](../server-endpoint-map.md) — guards and access rules of the routes the contract and scenario suites exercise
- `docs/qaa-overview/13-new-test-suite.md` — design of the scenario-based suite
