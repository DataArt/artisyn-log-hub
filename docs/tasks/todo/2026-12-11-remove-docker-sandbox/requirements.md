---
type: "Task"
title: "Remove the Docker Claude Sandbox and the ARTISYN_PROJECT_ROOT Override"
description: "Delete the unused docker-dev Claude sandbox, the hook's ARTISYN_PROJECT_ROOT root override that only it needed, and fix the two big pre-prod test failures they leave behind."
---

# 2026-12-11: Remove the Docker Claude Sandbox and the ARTISYN_PROJECT_ROOT Override

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** hook, scripts, ci, docs, tests
**Owner:** denis.tsyplakov
**Created:** 2026-12-11
**Tracker:** GH-237 https://github.com/DataArt/artisyn-log-hub/issues/237

## Description

Remove the docker-dev Claude sandbox and the ARTISYN_PROJECT_ROOT hook override. The owner does
not use the Docker sandbox (`scripts/claude-docker*`, `docker-dev/`) and AgentBook will replace it.

Remove: `scripts/claude-docker*`, `docker-dev/`, the sandbox-prune-classification algorithm doc +
`scripts/__tests__/sandbox-prune.algo.test.js` + its rows file, KB `docker-dev-container.md` and
its mentions (index, ~15 KB articles, CLAUDE.md "Claude sandboxes" section and sandbox notes in
Environment, `repo-health-checks.json` environmentNotes, project-env if any), CI parts
(`security-scans.yml` docker-dev image scan and node-runtime/docker-dev row, `dependabot.yml`,
`gitleaks.yml` comment), `tests/timeout-scale.ts` / `LOG_HUB_TEST_TIMEOUT_SCALE` if nothing else
needs it. Move the sha256 pins that `work-hub/image/Dockerfile` says it shares with
`docker-dev/Dockerfile` into Work Hub's own comments; fix the `docker-dev/provision.mjs` comment in
`artisyn-hooks-installer/src/otel-env.ts`.

Hook: remove the ARTISYN_PROJECT_ROOT override (`project-root-override.js`, its branch in
`git-context.js`, `hook-guards.js` `resolveSessionCwd`, `upload-queue.js`), a minor hook version
bump with a `hook-api-versioning.md` behaviour row (a hook that sees the variable now treats a
linked worktree like any other: project root = main checkout); update `INSTALL_HOOK.md` /
`HOW_HOOK_WORKS.md` / KB; `s-hook-01` steps that set the variable; big-prod-e2e-test S11 becomes a
plain linked-worktree session without the variable (this also removes the S11
`uploader-not-allowed` failure seen in the 2026-12-10 big test, which only happens with the
override pointing at a worktree while the main checkout is visible).

Also fix the big-prod-e2e-test contextGrowth check prompt
(`scripts/prompts/checks/contextGrowth.md`): tell the verifier to click "Expand steps" and not to
open `tab=charts` (it redirects to the dashboard) — the S1 failure of the same run.

Background (2026-12-10 big pre-prod test, hook 4.3.0): S11 runs a session in a linked worktree with
`ARTISYN_PROJECT_ROOT=<worktree>`. Claude Code runs the plugin scripts from the main checkout (the
worktree inherits the same committed marketplace id), so the hook registers `gitRoot=<worktree>`
with an uploader outside it, and the shared receiver (since hook 3.0.0, `isAllowedUploader`)
refuses with `uploader-not-allowed`. The same run failed the same way on hook 4.2.0. A plain linked
worktree (no override) is not affected: its `gitRoot` is the main checkout, which holds the script.

## Functional Requirements

- FR-1: The Docker sandbox is gone from the repository: `scripts/claude-docker*`, `docker-dev/`,
  the sandbox-prune algorithm (doc, rows file, algo test) and KB `docker-dev-container.md`.
- FR-2: No tracked file refers to the sandbox any more: KB index and articles, `CLAUDE.md`,
  `repo-health-checks.json` (`environmentNotes`), `project-env.json`, CI workflows
  (`security-scans.yml` image scan and `node-runtime/docker-dev` row, `dependabot.yml`,
  `gitleaks.yml`), comments in `artisyn-hooks-installer/src/otel-env.ts` and the root `Dockerfile`.
  `tests/timeout-scale.ts` / `LOG_HUB_TEST_TIMEOUT_SCALE` are removed if nothing else uses them.
- FR-3: `work-hub/image/Dockerfile` keeps its sha256 pins documented in its own comments instead of
  pointing at `docker-dev/Dockerfile`.
- FR-4: The hook no longer reads `ARTISYN_PROJECT_ROOT`: a linked worktree always resolves to the
  main checkout as project root (config, work dir, `git.root`), with `worktreeRoot` / branch from
  the worktree, also when the variable is set. MINOR hook version bump; `hook-api-versioning.md`
  gets a behaviour-history row (what changes, what an older hook does); `INSTALL_HOOK.md`,
  `HOW_HOOK_WORKS.md` and the KB stop documenting the variable.
- FR-5: Scenario steps that set `ARTISYN_PROJECT_ROOT` (`s-hook-01` and any other) are removed or
  turned into plain linked-worktree checks; big-prod-e2e-test S11 runs as a plain linked-worktree
  session without the variable, and its FR-WT check follows (the session is in the main checkout's
  work dir, under the worktree's branch).
- FR-6: The big-prod-e2e-test `contextGrowth` check prompt tells the verifier to expand the steps
  with "Expand steps" and to reach Context Growth without opening `tab=charts`.

## Acceptance Criteria

- [ ] `git grep -E "claude-docker|docker-dev|ARTISYN_PROJECT_ROOT"` finds nothing outside
  `docs/tasks/`, `docs/changelog/`, frozen legacy-hook fixtures and the version-history row that
  records the removal.
- [ ] CI workflows parse and the security-scans summary has no `node-runtime/docker-dev` row.
- [ ] A hook session in a linked worktree with `ARTISYN_PROJECT_ROOT` set behaves exactly like one
  without it (project root = main checkout), shown by a scenario step.
- [ ] The full check set (`adlc-lh:check-health`, `finalRun: true`) passes.
- [ ] A big-prod-e2e-test run passes S11 (plain worktree session ingested) and S1 `contextGrowth`.

## Notes

<!-- Append timestamped notes here as work progresses -->
