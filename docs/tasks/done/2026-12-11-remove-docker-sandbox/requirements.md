---
type: "Task"
title: "Remove the Docker Claude Sandbox and the ARTISYN_PROJECT_ROOT Override"
description: "Delete the unused docker-dev Claude sandbox, the hook's ARTISYN_PROJECT_ROOT root override that only it needed, and fix the two big pre-prod test failures they leave behind."
---

# 2026-12-11: Remove the Docker Claude Sandbox and the ARTISYN_PROJECT_ROOT Override

**Status:** done
**Archived:** 2026-12-24
**Priority:** medium
**Type:** feature
**Module(s):** hook, scripts, ci, docs, tests
**Owner:** denis.tsyplakov
**Created:** 2026-12-11
**Tracker:** GH-237 https://github.com/DataArt/artisyn-log-hub/issues/237

## Description

Remove the docker-dev Claude sandbox, which the owner does not use and AgentBook will replace, and the
hook's `ARTISYN_PROJECT_ROOT` override that only the sandbox needed. Also fix the two
big-prod-e2e-test failures of the 2026-12-10 run: S11 (caused by the override) and S1 `contextGrowth`.

## Functional Requirements

- FR-1: The Docker sandbox is gone from the repository: `scripts/claude-docker*`, `docker-dev/`,
  the sandbox-prune-classification algorithm (doc, rows file,
  `scripts/__tests__/sandbox-prune.algo.test.js`) and KB `docker-dev-container.md`. Only
  tracked files are deleted; the git-ignored `docker-dev/claude-home/` (login token, history,
  transcripts) and `.worktrees/` stay on disk for the owner to delete or move.
- FR-2: No tracked file refers to the sandbox any more: KB index and ~15 KB articles, `CLAUDE.md`
  ("Claude sandboxes" section and the sandbox notes in "Environment"), `repo-health-checks.json`
  (`environmentNotes`), `project-env.json` (if it has any mention), CI workflows
  (`security-scans.yml` docker-dev image scan and `node-runtime/docker-dev` row, `dependabot.yml`,
  `gitleaks.yml` comment), the `docker-dev/provision.mjs` comment in
  `artisyn-hooks-installer/src/otel-env.ts` and comments in the root `Dockerfile`.
  `tests/timeout-scale.ts` / `LOG_HUB_TEST_TIMEOUT_SCALE` are removed if nothing else uses them.
  The only allowed leftovers are the exceptions listed in the first acceptance criterion.
- FR-3: `work-hub/image/Dockerfile` keeps the sha256 pins it shares with `docker-dev/Dockerfile`,
  documented in its own comments instead of pointing at that file.
- FR-4: The hook no longer reads `ARTISYN_PROJECT_ROOT` (`project-root-override.js`, its branch in
  `git-context.js`, `hook-guards.js` `resolveSessionCwd`, `upload-queue.js`): a linked worktree
  always resolves to the main checkout as project root (config, work dir, `git.root`), with
  `worktreeRoot` / branch from the worktree, also when the variable is set. MINOR hook version bump;
  `hook-api-versioning.md` gets a behaviour-history row (what changes, what an older hook does);
  `INSTALL_HOOK.md`, `HOW_HOOK_WORKS.md` and the KB stop documenting the variable.
- FR-5: In `s-hook-01`, step 13 becomes the check that `ARTISYN_PROJECT_ROOT=<worktree>` is ignored
  (main checkout's config key, work dir and `git.root`; `worktreeRoot` = the worktree), step 14
  stays as the plain worktree check, steps 15 and 15b are removed. big-prod-e2e-test S11 runs as a
  plain linked-worktree session without the variable, which also removes its `uploader-not-allowed`
  failure: `prepareWorktree` gives the worktree no OTEL port and no `log-hub.local.json` of its own,
  and its Claude settings keep the main checkout's OTEL endpoints. FR-WT passes when the S11 session
  id is in the main checkout's `ai_work_dir/hook.log`, is not in a `hook.log` of the worktree, and
  the ingested session has the branch `big-test-wt`.
- FR-6: The big-prod-e2e-test `contextGrowth` check prompt
  (`scripts/prompts/checks/contextGrowth.md`) tells the verifier to expand the steps with
  "Expand steps" and to reach Context Growth without opening `tab=charts`, which redirects to the
  dashboard.
- FR-7: `scripts/tool-wrap-check` loses its live Linux check, which ran in the sandbox image:
  `check:linux-live`, `--live`, `--claude-home`, `liveImage`, the code and settings only they use, and
  the README section. `check` and `check:linux` keep working.

## Acceptance Criteria

- [ ] `git grep -E "claude-docker|docker-dev|ARTISYN_PROJECT_ROOT"` finds nothing outside
  `docs/tasks/`, `docs/changelog/`, `docs/pocs/`, `tests/fixtures/legacy-hooks/`, the
  version-history rows of `hook-api-versioning.md` (old rows unchanged, one added for the removal),
  the `/docker-dev/claude-home/` line of `.gitignore`, and the `s-hook-01` step that proves the
  variable is ignored.
- [ ] CI workflows parse and the security-scans summary has no `node-runtime/docker-dev` row.
- [ ] A hook session in a linked worktree with `ARTISYN_PROJECT_ROOT` set behaves exactly like one
  without it (project root = main checkout), shown by a scenario step.
- [ ] The full check set (`adlc-lh:check-health`, `finalRun: true`) passes.
- [ ] A big-prod-e2e-test run passes S11 (plain worktree session ingested) and S1 `contextGrowth`.

## Common sense considerations

- The `.gitignore` lines `/docker-dev/claude-home/` and `/.worktrees/` stay permanently, as a guard
  against committing a login token from a leftover folder; their comments no longer name the launcher.
- The changelog entry says only that the sandbox and the override are gone; cleanup commands do not
  go there, because its text ships in the release notes.
- The `GIT_PPA_KEY_FPR` allowlist entry in `.gitleaks.toml` stays with a description that does not
  name `docker-dev`, because the CI secret scan reads the full git history.
- The S11 `owner-mismatch` and `uploader-not-allowed` troubleshooting entries in
  `docs/knowledgebase/test/big-prod-e2e-test.md` are removed; the rule that S11 stays the last
  ts-webapp session is dropped only if the new FR-WT check no longer needs it.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

- Root cause of the S11 `uploader-not-allowed` failure: [notes.md](notes.md).
