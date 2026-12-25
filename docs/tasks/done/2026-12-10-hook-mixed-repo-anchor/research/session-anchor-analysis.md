---
type: "Research"
title: "Session anchor — open gaps settled during planning"
description: "Decisions and measurements made in plan-deep step 2.5 for the hook session-anchor fix: hot-path cost, non-git launch dir, SessionStart after a move, FR-4 log key, version base."
---

# Session anchor — open gaps settled during planning (2026-12-11)

Source of the approach: PoC `docs/pocs/2026-12-10-2334-hook-session-cwd-anchor/` (S1–S5 all pass).

## Hot-path cost (measured)

Windows 11, Node 26, this repo, mean of 20 runs:

- one `git rev-parse --git-common-dir` spawn: **38.1 ms**;
- one fs walk from `server/src` up to the nearest `.git` (`existsSync` per level): **0.0264 ms**.

`getGitRoot` has no memo, and `lifecycle-hook.js` runs on every `PostToolUse`, `tool-wrap-powershell.js` on
every `PreToolUse`. The PoC resolver spawns git at least once per call (`getGitRoot(cwd)`, plus
`getGitRoot(CLAUDE_PROJECT_DIR)` inside `resolveInstalledRoot` for a non-repo-local install).
**Decision:** an fs-only fast path — payload cwd equal to, or under, the launch dir with no `.git` entry
between them keeps the cwd without any git spawn (the common "never moved" case). Only a cwd outside the
launch dir, or in a nested checkout below it, takes the slow path; the "inside / moved" verdict itself is
fs-only (nearest `.git` is the install root's own, or a linked worktree of it, or no `.git` under the root,
or the install root is the `ARTISYN_PROJECT_ROOT` override); git is spawned only by `resolveInstalledRoot`.

## Non-git launch dir

Launched in a non-git folder `D` and `cd`'d into repo `R`. The literal FR-1 reading would anchor at `D`
(`git: null` + `cwd: D`, one local-path repository for every such session, `hook.log` in `~` for a `~`
launch). **Owner decision (2026-12-11, FR-6):** a non-git launch dir means the hook was installed bypassing
the installer — every entry point exits 0 silently and does nothing. The check is fs-only (no `.git` at or
above the launch dir, not under `ARTISYN_PROJECT_ROOT`), so it costs no git spawn.

## SessionStart after a move (`source: compact | clear | resume`)

`lifecycle-hook.js` passes the resolved cwd to everything, including the SessionStart `git` block and the
bootstrap input. `denyRuleTargetDirs` reads `CLAUDE_PROJECT_DIR` first and only falls back to `input.cwd`,
so the deny-rule targets do not change; with the resolved cwd as the fallback they can never be the sibling.

## FR-4 log key

`claimSessionWarning(sessionId, 'session-moved:<cwd checkout root>', <anchored cwd>)` — the file lives in the
launch repo's work dir; the cwd checkout root is the folder holding the nearest `.git` found by the fs walk
(no extra git spawn).

## Version base

`main` / `HEAD` carry hook 4.0.0; this working tree carries an uncommitted 4.2.0. The bump goes
over whatever version the implementation branch has — MINOR (4.3.0 on top of 4.2.0) after FR-6 made
non-git launches a no-op.

## Old jobs

Jobs written by an older hook with a sibling `cwd` are rejected by the receiver before spawn and stay in
`~/.artisyn/upload/failed/`; nothing re-queues them (by design, Common sense considerations).
