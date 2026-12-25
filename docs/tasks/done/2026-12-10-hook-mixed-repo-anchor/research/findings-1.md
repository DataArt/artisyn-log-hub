---
type: "Research"
title: "Hook mixed-repo anchor — research findings 1"
description: "Codebase research report for the plan-deep run of 2026-12-10-hook-mixed-repo-anchor."
---

## Requirements summary
GH-236, hook only. A session can start in a repo where the hook is installed (the "harness" repo) and then `cd` into a sibling git repo that has no hook. From then on, half of the hook's paths are anchored at the install root and half at the git root of the payload `cwd`. Three things go wrong:
- **Uploads rejected.** The shared receiver rejects every OTEL register and every `Stop` job with `uploader-not-allowed`, because the uploader script is not inside the `gitRoot` that was sent.
- **Stray files.** `hook.log` and the per-project state go to `<sibling>/.artisyn/ai_work_dir/`.
- **Wrong repo links.** `prompt_start.git` names the sibling repo, so the server links the session to both repos. The transcript lookup by project-folder slug also breaks when the sibling has its own `~/.claude/projects/<slug>` folder.

The fix (FR-1) is one shared helper, e.g. `resolveSessionCwd` in `hook-guards.js`. It replaces the payload `cwd` once, at each entry point:
- It keeps the payload `cwd` when that path is inside the launch repo: the same git root, a linked worktree of it, or a non-git folder under it.
- Otherwise it uses the launch directory: `CLAUDE_PROJECT_DIR`, else the install root.
- The launch repo is `resolveInstalledRoot` evaluated against the launch directory, never against the current `cwd`.
- Git still runs in the launch directory, so a session launched in a worktree keeps that worktree's `worktreeRoot` and branch (FR-3).

FR-4 adds one diagnostic `hook.log` line per session per distinct `cwd` git root, and adds `gitRoot` and `uploader` to the `queued:` line and to the register warning. FR-5: no payload, receiver or server change, and no backfill. AC-1 to AC-6 must extend existing hook scenarios.

The PoC at `docs/pocs/2026-12-10-2334-hook-session-cwd-anchor/` (`fix/session-cwd.js`, `probe.cjs`) proves the approach. It covered five cases: a moved session (S1), staying in the repo (S2), a worktree launch that moves (S3), `ARTISYN_PROJECT_ROOT` set (S4) and staying in a worktree (S5).

## Wireframes
None referenced.

## Knowledgebase
- `docs/knowledgebase/hook-system-overview.md`
  - § "Path resolution": the root comes from `--git-common-dir`, `git.worktreeRoot` is uploaded too, and the `ARTISYN_PROJECT_ROOT` override applies only when the `cwd` is inside it. This section must gain the session-anchor rule.
  - § Design rules: fail-open, Node built-ins only, every Node LTS, CommonJS, and `windowsHide: true` on every git spawn.
  - § "Where the code lives": edit only `hook/.claude/telemetry_tool/`, bump `version.json`, run `npm run build:hooks-installer`, and refresh the dogfooded copy.
- `docs/knowledgebase/hook-api-versioning.md`
  - § "Hostile-repository hardening (3.5.0)" describes FR-19, the installed-root order and why `JOB_ENV_KEYS` carries `CLAUDE_PROJECT_DIR`. Extend it.
  - § "Hook-side behaviour history" needs a new row: what changed and what an older hook does.
- `docs/knowledgebase/upload-job-queue.md`: job schema, `--run-job` runner, `failed/` and the `queued:` line. The FR-4 change to the `queued:` line goes here.
- `docs/knowledgebase/otel-receiver.md`: register, the uploader role and `isAllowedUploader`. Its § "Per-user state bootstrap" already describes the launch-dir rule used for the deny rules, which is the same concept.
- `docs/knowledgebase/algorithms/otel-shared-routing.md` (register validation, rule 4 = `uploader-not-allowed`) and `algorithms/upload-job-queue.md`: the receiver side, which does not change.
- `docs/knowledgebase/test/scenarios.md`: hook scenarios run real hook scripts in throwaway repos under `os.tmpdir()`. The helpers are in `helpers/hook-process.ts`.
- `docs/knowledgebase/repo-identity.md`: how `extractRepoUrls` turns into repository rows (relevant to AC-4).
- Shipped docs to keep in sync through the `update-install-instructions` skill: `hook/INSTALL_HOOK.md:589-592` describes the installed-root order and "Older hooks read the config at the git root of the payload `cwd`".

## Existing patterns
- **`hook/.claude/telemetry_tool/hook-guards.js` → `resolveInstalledRoot(cwd, {env, scriptDir})`**
  - Order: `ARTISYN_PROJECT_ROOT` when it contains the argument, then the memoised `scriptInstallRoot` (a repo-local `.artisyn/marketplace` install), then `CLAUDE_PROJECT_DIR`'s git root, then the `cwd`'s git root.
  - The new helper belongs here and must call it with the launch dir (the PoC does `resolveInstalledRoot(projectDir || cwd)`).
  - `hook-guards` already requires `git-context`. Requiring `throttle-state` from it creates no cycle.
- **`git-context.js`**
  - `getGitRoot(cwd)` uses `resolveRootFromCommonDir`, which consults `projectRootOverride` first.
  - `getGitContext(cwd)` returns `{remote, root, worktreeRoot, branch, user}`.
  - `getWorkDirPath` / `ensureWorkDir` are what create `.artisyn/ai_work_dir` on every `hookLog`. That call is how the stray folder appears.
  - Downstream code keeps taking `cwd`.
- **Link-detection helpers to reuse instead of copying**
  - `session-files.js`: `isLinkedWorktreeOf(dir, gitRoot)` (fs-only, not exported today; the PoC copied it) and `isPathInside(child, root)` (segment-wise, case-folded on win32; exported).
  - `user-state-bootstrap.js`: `relationOf` and `denyRuleTargetDirs`. This is the same "launch dir inside the root or in a linked worktree of it" rule, already in production for the deny rules.
- **Entry points that read the payload `cwd` (the call sites FR-1 must change)**
  - `telemetry-hook.js:108`
  - `lifecycle-hook.js:128`
  - `send-logs-hook.js:1362` (Stop/SessionEnd main)
  - `post-turn-analysis-hook.js:61,65`
  - `tool-wrap-powershell.js:235` (`planPowerShellWrap`) and `:331`
- **Children that inherit an already-resolved `cwd`** (no change needed):
  - `prompt-upload-hook.js` (`--cwd` and `ARTISYN_PROMPT_UPLOAD_CWD` from `telemetry-hook`)
  - `post-turn-analysis-worker.js` (`--cwd`)
  - `--otel-sweep --cwd <registered gitRoot>` (it deletes `CLAUDE_PROJECT_DIR`, `send-logs-hook.js:805-807`)
  - `--run-job`: it uses `job.cwd`, and `applyJobEnv` restores `CLAUDE_PROJECT_DIR` from the job's `JOB_ENV_KEYS` (`upload-queue.js:70-78`)
- **Values that currently follow the payload `cwd`**
  - `send-logs-hook.js` `enqueueUploadJob` (≈1270): `cwd: jobCwd`, `gitRoot: getGitRoot(jobCwd)`, `uploader: path.resolve(__filename)`. The `queued:` line is at ≈1400 and needs FR-4's `gitRoot` and `uploader`.
  - `otel-register.js`: `buildOwnerPayload` / `buildRegistrationPayload` (`gitRoot`, `repo`, `repoKey`, `uploader`). The register warning is in `handleSharedRegisterResponse` (≈line 420) and needs FR-4's fields.
  - `session-files.js`: `findProjectSlugDirs(projectsDir, gitRoot, fallbackSessionId)`. The fallback scan by session id runs only when no slug matches, which is the AC-3 failure mode.
- **Receiver side, unchanged**: `otel-receiver.js` `isAllowedUploader` (≈4022). It accepts only when the uploader's realpath is under `gitRoot` or `~/.claude/plugins`; `validateQueueJob` (≈1970) applies the same check to jobs.
- **Once-per-session log (FR-4)**: `throttle-state.js` `claimSessionWarning(sessionId, key, cwd)` writes `otel-session-warnings.json` with a 24 h TTL. It is already used with keyed variants such as `config-${key}` and `tool-wrap-ps:${reason}`. A key like `session-moved:<cwdGitRoot>` gives "once per distinct cwd git root".
- **Server, read-only for AC-4**: `server/src/logs/artisyn-extractor.ts` `extractRepoUrls` collects distinct `git.repo` (or the top-level `cwd` when `git` is null) from all artisyn lines. It is called from `LogsService.upsert` (`logs.service.ts:821`). Once every line carries the launch repo, there is one link.
- **Tests (policy: algorithm rows, contract registry, scenario steps)**
  - **Algorithm**: no algorithm doc covers root resolution, session anchoring or the slug lookup. The closest are `algorithms/hook-user-state-bootstrap.md` (bootstrap decisions, not `denyRuleTargetDirs`), `otel-shared-routing.md`, `upload-job-queue.md` and `hook-upload-skip.md`. None of these is a natural home.
  - **Contract**: none, because there is no route change.
  - **Scenarios to extend**:
    - `tests/scenarios/hook/s-hook-09.spec.ts`: the built plugin installed repo-local (`installBuiltPlugin`), the real stand, and a fresh `dHome` so `SessionStart` bootstraps and spawns a real shared receiver. Step 14 already drives `runPluginEvent` with `CLAUDE_PROJECT_DIR: launchDir` and a `git worktree add`. This is the best home for AC-1/2/4/5/6 end to end, because the uploader must be repo-local to reproduce the rejection. Cleanup goes through `receiverHomes` / `killUploaderOf`.
    - `tests/scenarios/hook/s-hook-07.spec.ts` step 38 drives a real `SessionStart` from a nested repo with a repo-local tool copy (`copyToolDirTo(<repo>/.artisyn/marketplace/…)`) against a shared receiver and checks the persisted registry `gitRoot`. It suits the AC-1 register half and the FR-4 register warning.
    - `tests/scenarios/hook/s-hook-01.spec.ts` steps 12–15 (worktree and `ARTISYN_PROJECT_ROOT`, `uploadedGit()` reads `prompt_start.git`) suit AC-5 and the "unchanged when staying" checks. Steps 17–19 run a shared receiver, but the plugin sits under `~/.claude/plugins`, which is always allowed, so they cannot show `uploader-not-allowed`.
    - `tests/scenarios/installer/s-inst-01.spec.ts` step 10c (FR-19: a session that `cd`'d into a nested repo, with `CLAUDE_PROJECT_DIR: repo`) is the existing "session moved" precedent.
  - **Helper caveat**: `fakeHomeEnv` blanks `CLAUDE_PROJECT_DIR` and `ARTISYN_PROJECT_ROOT` (`helpers/hook-process.ts:206-221`), so a step must pass `CLAUDE_PROJECT_DIR` explicitly. Existing steps that don't pass it keep today's behaviour under the fix, because `installRoot` then falls back to the `cwd`'s git root.

## Open gaps
- **Algorithm test or not.** No algorithm doc covers this, so coverage is scenario steps only, unless the plan adds a new doc, rows file and `*.algo.test.js`. The resolver spawns git and walks the filesystem, so it is not pure; a table test would need temp repos or an injected git/fs.
- **Hot-path cost.** `resolveSessionCwd` adds at least one `git rev-parse` per hook call: `getGitRoot(cwd)`, plus `getGitRoot(CLAUDE_PROJECT_DIR)` inside `resolveInstalledRoot` when there is no repo-local script. `lifecycle-hook` fires on every `PostToolUse`, and `tool-wrap-powershell` runs on `PreToolUse`. The plan should decide on an fs-only fast path (for example: `cwd` under `installRoot` and the nearest `.git` is the root's own) or a per-process memo.
- **`SessionStart` after a move.** `source: compact`, `clear` or `resume` can fire after the session has moved. The SessionStart `git` block and `denyRuleTargetDirs` (which falls back to `input.cwd`) should get the resolved `cwd`. Check that the bootstrap still sees the real launch dir, so deny rules are never written into the sibling.
- **Non-git launch dir.** When the session was launched outside git and then `cd`s into a repo, `installRoot` is `getGitRoot(launchDir)`, which falls back to `launchDir`. The plan should pin the expected `git: null` + `cwd` payload for this case.
- **The FR-4 line.** Its exact text and which entry point emits it (each entry point, or only `telemetry-hook` / `send-logs-hook`). Its key in `otel-session-warnings.json`, and the fact that the file lives in the launch repo's work dir.
- **Version bump base.** `main` and `HEAD` are at 4.0.0, but this branch's working tree already carries 4.2.0 plus the 4.1.x/4.2.0 KB rows. The bump (PATCH, e.g. 4.2.1) and the behaviour-history row depend on which branch the task is cut from.
- **Old jobs.** Jobs written by an older hook with a sibling `cwd` are still rejected before spawn; nothing re-queues them, by design. The plan should state this.
- **Worktree launch, transcript slug.** For a session launched in a linked worktree, the slug lookup uses the main root's slug and relies on prefix or session-id fallback. Today's behaviour is unchanged by the fix, but AC-5's transcript expectations should be checked against it.
