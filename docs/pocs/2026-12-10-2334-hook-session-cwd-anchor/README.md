---
type: "PoC"
title: "Hook Session Anchor: Upload a Moved Session to the Launch Repo"
description: "Proves that normalising the payload cwd once at the hook entry point (launch dir when the cwd left the install repo) fixes uploader-not-allowed, the stray .artisyn folder and the double repo link, without changing sessions that stay in the repo or its worktree."
---

# PoC — hook session anchor (launch repo for a session that moved)

**Task:** [2026-12-10-hook-mixed-repo-anchor](../../tasks/todo/2026-12-10-hook-mixed-repo-anchor/requirements.md)

## Question

A session starts in `harness-repo` (hook installed repo-locally) and `cd`s into a sibling
`app-repo-1` without a hook. Can one small change — resolving the payload `cwd` once at the hook
entry point — make every hook path use the launch repo, so that:

- the shared receiver accepts the OTEL register and the upload job (no `uploader-not-allowed`);
- `hook.log` and hook state stay in `harness-repo` (no `app-repo-1/.artisyn/`);
- the transcript is found through the launch repo's `~/.claude/projects` folder, and the sibling's own
  folder (an earlier session started there) is not scanned;
- `prompt_start.git` names the launch repo, so the server links the session to it only;

while a session that stays in the repo (or in a linked worktree of it, or with
`ARTISYN_PROJECT_ROOT` set) behaves exactly as today?

## The fix prototype

[`fix/session-cwd.js`](fix/session-cwd.js) — `resolveSessionCwd(payloadCwd)`:

- the install root is resolved against the **launch** dir (`CLAUDE_PROJECT_DIR`), not the current cwd;
- the payload cwd is kept when it is inside the install repo (same git root, a linked worktree of it,
  or a non-git folder under it) — today's behaviour;
- otherwise the launch dir (`CLAUDE_PROJECT_DIR`, else the install root) is used.

The entry point uses the result as its `cwd`; nothing downstream changes. Git still runs in the
launch dir, so a worktree launch keeps its own `worktreeRoot` / branch (scenario S3 shows that
running git in the install-root path instead would report the main checkout and `main`).

In the PoC only `telemetry-hook.js` is patched (one line, applied to the installed copy by
`poc.cjs`); the register / job / slug values are computed by `probe.cjs` with the hook's own
functions for the same effective cwd. The real fix applies the same line to every hook entry point
(the `--run-job` runner then follows automatically, because the job's `cwd` is the launch dir).

## How to run

From this folder (needs `node` ≥ 20 and `git`; no network, no server, no receiver is started):

```sh
node poc.cjs
```

Each run builds a fresh `work/run-<timestamp>/` (gitignored): two sandboxes (current hook and
hook + fix), each with `harness-repo` (+ linked worktree `harness-wt`) and `app-repo-1`, and a fake
home (`HOME`, `USERPROFILE`, `CLAUDE_CONFIG_DIR`). The real home is never touched. Nothing is
deleted; clean `work/` by hand. Exit code 1 when an expectation for the fixed hook fails. The full
values are in `work/run-<timestamp>/result.json`.

## Result

**The fix works; all expectations hold.** Output (2026-12-10, Windows, Node 26):

```text
S1 — launched in harness-repo, cd into app-repo-1
                                             | current hook               | hook + fix
register gitRoot                             | app-repo-1                 | harness-repo
receiver accepts register                    | false                      | true
job gitRoot                                  | app-repo-1                 | harness-repo
receiver accepts upload job                  | false                      | true
hook work dir (hook.log, state)              | app-repo-1/.artisyn/ai_work_dir | harness-repo/.artisyn/ai_work_dir
app-repo-1/.artisyn created (real hook run)  | true                       | false
slug folders scanned                         | app-repo-1                 | harness-repo
own transcript found by slug lookup          | false                      | true
prompt_start git.repo                        | app-repo-1.git             | harness-repo.git
repos the server links (extractRepoUrls)     | app-repo-1.git             | harness-repo.git

S3 — launched in linked worktree harness-wt (branch feature), cd into app-repo-1
                                             | naive: git in install root | fix: git in launch dir
git.worktreeRoot                             | harness-repo               | harness-wt
git.branch                                   | main                       | feature

S2 (stayed in harness) fixed == current: true
S4 (ARTISYN_PROJECT_ROOT) fixed register accepted: true
S5 (stayed in worktree) fixed == current: true
```

- The current hook reproduces the bug: the receiver's own `isAllowedUploader` rejects both the
  register and the job, the real `telemetry-hook.js` creates `app-repo-1/.artisyn/`, and with an
  existing `~/.claude/projects/<app-repo-1 slug>` the session's own transcript is not found.
- With the fix all of these are correct, and S2 / S5 are identical to the current hook (only the
  sandbox folder and the path-derived `repoKey` hash differ).
- No payload shape changes, so any receiver and any server version accept it; no server change is
  needed.
