---
type: "Task"
title: "Hook Breaks When a Session Moves From the Harness Repo Into Another Repo"
description: "When Claude Code is started in the repo where the hook is installed (a harness repo) and the session then cd's into a sibling git repo, the hook anchors half of its paths at the install root and half at the session cwd's git root: the receiver rejects every OTEL register and every end-of-turn upload as uploader-not-allowed, the session is linked to both repositories, and logs/state land in the other repo — anchor the whole session at the repo it was launched from."
---

# 2026-12-10: Hook Breaks When a Session Moves From the Harness Repo Into Another Repo

**Status:** done
**Archived:** 2026-12-25
**Priority:** medium
**Type:** bug
**Module(s):** hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-236 https://github.com/DataArt/artisyn-log-hub/issues/236

## Description

Raw report from the owner (translated; the evidence is a private `hook.log` kept only locally, so
the shape below is synthetic):

> The hook is installed in one repository, but it actually believes it works in another one — the
> user has one repository with the harness and changes all the other repositories from it.

Starting Claude Code in one repo and changing another from it is the user's choice and fully
normal. Everything the session does is uploaded to, and shown under, the repo it was launched from.

**Observed shape (synthetic).** The hook is installed in `harness-repo` (skills, CLAUDE.md, MCP
config). The user starts Claude Code there and, during the session, `cd`s into a sibling git repo
`app-repo-1` and works there. From then on:

- every OTEL register answers `400 uploader-not-allowed — this session is not registered`;
- every `Stop` job is queued (`queued: job=…_stop_…json`) and never runs — no `run-job` lines; the
  receiver rejects it as `uploader-not-allowed`, moves it to `~/.artisyn/upload/failed/` and never
  re-queues it, and says so only in `~/.artisyn/otel/receiver.log`, never in `hook.log`;
- only the prompt-time upload works (the `artisyn` file and the main transcript append); sub-agent
  transcripts, OTEL chunks and the harness snapshot wait until some turn ends with the session back
  in `harness-repo` — or never arrive;
- `hook.log`, throttle / tool-wrap / recommendation state go to `app-repo-1/.artisyn/ai_work_dir/`
  (a stray folder in a repo that has no hook), while telemetry and PostToolUse records still go to
  `harness-repo`.

**Mechanism** (analysis of hook code as of this date). Two anchors are mixed:

- **Install root** — `resolveInstalledRoot` (`hook/.claude/telemetry_tool/hook-guards.js`, script
  location, else `CLAUDE_PROJECT_DIR`): config, telemetry dir, OTEL dir, API key
  (`env-context.js`). Anchoring these at the install root is intended — a repo the session `cd`s
  into must not redirect uploads (FR-19 of hook 3.5.0).
- **Git root of the payload `cwd`** — `getGitRoot` / `getGitContext` / `getWorkDirPath`
  (`git-context.js`): `hook.log` and per-project state; `prompt_start.git` (`telemetry-hook.js`);
  the OTEL register `gitRoot` / `repo` / `repoKey` (`otel-register.js`) and the upload job `cwd` /
  `gitRoot` (`send-logs-hook.js`), while `uploader` is the install root's own `send-logs-hook.js`;
  the `--run-job` runner (`loadConfig(job.cwd)`, `runUpload(job.cwd)`, `clearFailedJobs(job.cwd)`);
  the end-of-turn scan of Claude project folders (`send-logs-hook.js`, `session-files.js`); the
  harness snapshot root; post-turn analysis (`repoUrl`, skill catalog); the tool-monitoring config
  request (`tool-wrap-config.js`); recommendations; the SessionStart `git` block
  (`lifecycle-hook.js`).

The receiver accepts a register / job only when the uploader script lies inside the `gitRoot` it was
sent (or under `~/.claude/plugins`) — `otel-receiver.js` (`isAllowedUploader`, `validateQueueJob`).
The install root's script is not inside `app-repo-1`, hence `uploader-not-allowed`.

The prompt-time upload works by luck: it looks for the transcript under
`~/.claude/projects/<app-repo-1 slug>`, finds nothing and falls back to a scan by session id
(`session-files.js`). If the user ever ran Claude Code directly in `app-repo-1`, that folder exists,
the fallback is skipped, the transcript stops uploading too, and that folder's other sessions (started
in a repo without the hook) are scanned for upload.

**Server-side effect.** Prompt lines carry both remotes, so `extractRepoUrls` links the session's
`artisyn` log to **both** repositories (`server/src/logs/logs.service.ts`): `app-repo-1` gets a
repository row although it has no hook, and its team sees a session started elsewhere.

**Fix shape** (FR-1, proven by the PoC
[`docs/pocs/2026-12-10-2334-hook-session-cwd-anchor/`](../../../pocs/2026-12-10-2334-hook-session-cwd-anchor/README.md)).
With the fix the receiver accepts the register and the job, no `app-repo-1/.artisyn/` is created,
the transcript is found under the launch repo's project folder, and the server links the session to
`harness-repo` only; sessions that stay in the repo or its linked worktree are unchanged.

## Functional Requirements

- **FR-1 (one session anchor):** every hook entry point resolves the payload `cwd` once and uses
  the result for the rest of the run: the payload cwd when its git root is the launch repo's root
  (including a linked worktree of it, or a non-git folder under it); otherwise the launch directory
  (`CLAUDE_PROJECT_DIR`, else the install root). The launch repo is `resolveInstalledRoot`
  evaluated against the launch directory, never against the current cwd, so it does not change
  when the session moves — also with `ARTISYN_PROJECT_ROOT` set and the cwd leaving it.
- **FR-2 (everything goes to the launch repo):** after the session moves into another repo, all of
  the following use the launch repo: OTEL register (`gitRoot`, `repo`, `repoKey`), upload job
  (`cwd`, `gitRoot`), `hook.log` and every per-project state file, telemetry, the end-of-turn scan
  of Claude project folders (only the launch repo's), the harness snapshot, `prompt_start.git` and
  the SessionStart `git` block, post-turn analysis (`repoUrl`, skill catalog), the tool-monitoring
  config request and recommendations. The hook never creates `.artisyn/` in a repo it is not
  installed in.
- **FR-3 (git context of the launch dir):** `git.repo` / `git.root` / `git.worktreeRoot` /
  `git.branch` are computed by running git in the launch directory, so a session launched in a
  linked worktree keeps that worktree's `worktreeRoot` and branch after it moves.
- **FR-4 (diagnostic logging):** when the payload `cwd`'s git root differs from the launch repo,
  `hook.log` records the launch repo, the cwd git root and `CLAUDE_PROJECT_DIR` once per session
  per distinct cwd git root. The `queued:` line and the register warning carry `gitRoot` and
  `uploader`.
- **FR-6 (no launch repo → no-op):** when the launch directory (`CLAUDE_PROJECT_DIR`, else the payload
  `cwd`, else the process cwd) is not inside a git checkout and not inside `ARTISYN_PROJECT_ROOT`, the hook was installed
  bypassing the installer; every hook entry point exits 0 silently and does nothing — no `hook.log`, no
  `.artisyn/`, no uploads, no receiver, no bootstrap, no output (owner decision, 2026-12-11).
- **FR-5 (backward compatibility):** no payload shape change, so the new hook works with every
  receiver and server version. No server change. Sessions already stored stay as they are.

## Acceptance Criteria

- [ ] AC-1 (FR-1, FR-2): a scenario session starts in a repo with the hook installed, `cd`s into a
  sibling git repo without a hook and works there for several turns, including a sub-agent: every
  OTEL register succeeds, every `Stop` job runs (`run-job done`), and the session's sub-agent
  transcripts and OTEL data reach Log Hub.
- [ ] AC-2 (FR-2): after that session, the sibling repo has no `.artisyn/` folder, and the install
  repo's `hook.log` holds all of the session's lines.
- [ ] AC-3 (FR-2): with a pre-existing `~/.claude/projects/<sibling slug>` folder (from an earlier
  session started in the sibling repo), the moved session's transcript is still uploaded and no
  transcript from the sibling's folder is uploaded.
- [ ] AC-4 (FR-2): the server shows the moved session under the launch repository only; the
  sibling repository gets no repository row from it.
- [ ] AC-5 (FR-3): a session launched in a linked worktree that moves into the sibling repo still
  sends the worktree's `worktreeRoot` and branch; a session that never leaves the repo or its
  worktree sends exactly what it sends today.
- [ ] AC-6 (FR-4): the moved session's `hook.log` has one line naming the launch repo, the cwd git
  root and `CLAUDE_PROJECT_DIR`, and its `queued:` lines carry `gitRoot` and `uploader`.

- [ ] AC-7 (FR-6): a hook run whose launch directory is not in a git checkout exits 0 with empty
  stdout/stderr, creates no `.artisyn/` anywhere, writes no `hook.log` and uploads nothing.

## Steps to Reproduce

1. Install the hook in `harness-repo`; have a sibling git repo `app-repo-1` with its own remote and
   no hook.
2. Start Claude Code in `harness-repo`; in the session, `cd ../app-repo-1` and work there for a few
   turns, including a sub-agent.
3. Look at `app-repo-1/.artisyn/ai_work_dir/hook.log`, `~/.artisyn/otel/receiver.log` and the
   session in Log Hub.

**Expected:** one `hook.log` in `harness-repo`; registers and Stop uploads succeed; the session is
shown under `harness-repo` only, with its sub-agents and OTEL data.
**Actual:** the observed shape and server-side effect described above.

## Common sense considerations

- The session belongs to the launch repo only; the repo it works in is not reported in any field.
- Change surface is unchanged: files edited in the other repo count as out-of-repo, as today.
- Sessions already linked to two repositories by older hooks stay as they are; no re-link, no
  backfill, no `INGEST_VERSION` bump.
- Older hooks keep today's behaviour against any server; the fix is to update the hook.
- No new detection of receiver-side job rejections: the fix removes their cause; the register's
  synchronous 400 is already logged (FR-4 adds `gitRoot` / `uploader` to it).
- Transcript lookup needs no change: with the launch-repo anchor the project-folder slug is the one
  Claude Code writes the transcript to (PoC).
- One shared helper (e.g. `resolveSessionCwd` in `hook-guards.js`) does the resolution; entry
  points call it, downstream code keeps taking `cwd`.
- The `--run-job` runner needs no own change: a new hook writes the launch dir as the job's `cwd`.
- Stray `.artisyn/ai_work_dir/` folders left by older hooks are not touched.
- AC-1 … AC-6 extend an existing hook scenario in `tests/scenarios/` (test policy).

## Open Questions

## Notes

<!-- Append timestamped notes here as work progresses -->
