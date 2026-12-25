# Notes — Remove the Docker Claude Sandbox and the ARTISYN_PROJECT_ROOT Override

## 2026-12-24 — background moved from requirements.md

2026-12-10 big pre-prod test, hook 4.3.0: S11 runs a session in a linked worktree with
`ARTISYN_PROJECT_ROOT=<worktree>`. Claude Code runs the plugin scripts from the main checkout (the
worktree inherits the same committed marketplace id), so the hook registers `gitRoot=<worktree>`
with an uploader outside it, and the shared receiver (since hook 3.0.0, `isAllowedUploader`)
refuses with `uploader-not-allowed`. The same run failed the same way on hook 4.2.0. The failure
only happens with the override pointing at a worktree while the main checkout is visible. A plain
linked worktree (no override) is not affected: its `gitRoot` is the main checkout, which holds the
script.

The S1 `contextGrowth` failure is from the same run.

## 2026-12-24 — sandbox leftovers cleaned

The prune plan was empty (no sandbox state, containers, volumes or worktrees). The `log-hub-dev`
image and the three `log-hub-dev-cache-*` volumes were removed. Databases in the stopped
`log-hub-postgres` container were not checked.

## State at archiving (2026-12-24)

Archived at the owner's request without the big-prod-e2e-test run, so the last acceptance criterion
(S11 and S1 `contextGrowth`) is not confirmed. Check both, plus `FR-WT`, in the next run.
