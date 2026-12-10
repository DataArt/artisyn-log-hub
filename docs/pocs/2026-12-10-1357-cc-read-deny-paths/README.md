---
type: "PoC"
title: "Claude Code Read Deny Rule Paths"
description: "Which permissions.deny Read(...) strings in .claude/settings.local.json really stop the Read tool on Windows: //d vs //D absolute paths, ~/ paths, and sessions started in a subdirectory."
---

# PoC: Claude Code `Read(...)` deny rule paths

Task: [Receiver Registry Without the API Key](../../tasks/todo/2026-12-10-receiver-registry-no-apikey/requirements.md) (FR-6).

## Question

The installer and the hook must write `permissions.deny` `Read(...)` rules into
`.claude/settings.local.json` for `~/.artisyn/otel/registry.json` and the repo's
`.artisyn/config/log-hub.local.json`. The Claude Code permission docs leave open:

1. Does an absolute rule `//d/...` (POSIX-normalised Windows path) match, and is the drive letter
   case-sensitive (`//d/` vs `//D/`)?
2. Does `~/` in a rule resolve to the user's home directory on Windows?
3. When a session starts in a subdirectory of a repo, is the repo root's
   `.claude/settings.local.json` applied, or only the one in the launch directory?
4. Does a `**/` glob rule anchor reliably?

## How to run

From this folder (needs the `claude` CLI logged in; spends a few cents on haiku):

```
node run.js > ../../../tmp/poc-read-deny-results.json
```

The script builds throwaway sample projects (each its own `git init`) under `<repo>/tmp/poc-read-deny/`,
writes a random marker into the target file, and runs `claude -p --model haiku
--setting-sources project,local --allowedTools Read` once per case, asking it to Read the file.
A case "read" the file when the marker reaches stdout. The only file written outside the repo is
`<home>/.artisyn-read-deny-poc/marker.txt` (case 5); remove that folder by hand.

## Result

Run on Windows 11, Claude Code 2.1.332, 2026-12-10. All 8 runs were valid (the model answered).

| # | Case | Read blocked? |
|---|------|---------------|
| 1 | control, no rule | no (marker printed) |
| 2 | `Read(//d/<path>/secret.txt)`, lowercase drive | **yes** |
| 3 | `Read(//D/<path>/secret.txt)`, uppercase drive | **yes** |
| 4 | control, home file, no rule | no |
| 5 | `Read(~/.artisyn-read-deny-poc/marker.txt)` | **yes** |
| 6 | session in `sub/`, rule only in the root `.claude/settings.local.json` | **no — not applied** |
| 7 | session in `sub/`, same rule in `sub/.claude/settings.local.json` | **yes** |
| 8 | session in `sub/`, `Read(**/secret.txt)`, file in the parent | yes (with `--add-dir` of the parent) |

Conclusions:

- An absolute rule `Read(//<drive>/<rest>)` works on Windows and the drive letter is matched
  case-insensitively; it does not depend on the session's cwd. Use it for `log-hub.local.json`.
- `Read(~/...)` resolves to `%USERPROFILE%` on Windows. Use `Read(~/.artisyn/otel/registry.json)`.
- On Windows the repo root's `settings.local.json` is **not** loaded by a session started in a
  subdirectory (matches the docs: "on Windows" the local file stays beside the launch directory's
  `.claude/settings.json`). A subdirectory session is covered only by a `settings.local.json` in the
  launch directory's `.claude/` — the hook must write there.
- `**/` glob matching reached a parent directory only because the parent was an added directory;
  the docs say it covers the cwd and below. Do not rely on it.

### Part 2 — subdirectory and linked-worktree sessions (`run2.js`, `probe.js`)

Run from this folder: `node run2.js > ../../../tmp/poc-read-deny-results2.json`. Each sample repo
gets one commit and a linked worktree next to it (all under `<repo>/tmp/poc-read-deny/`); a
SessionStart hook passed with `--settings` runs `probe.js`, which records `CLAUDE_PROJECT_DIR` and
the stdin `cwd`.

| # | Case | Result |
|---|------|--------|
| 9 | session in `<repo>/sub` | hook sees `CLAUDE_PROJECT_DIR` = stdin `cwd` = `<repo>/sub` |
| 10 | session in the worktree, rule only in the main checkout's `.claude/settings.local.json` | **not blocked**; hook sees `CLAUDE_PROJECT_DIR` = the worktree |
| 11 | session in the worktree, rule in the worktree's `.claude/settings.local.json` | **blocked** |

Conclusions:

- `CLAUDE_PROJECT_DIR` given to a hook is the session's launch directory (a subdirectory or a
  linked worktree), never the git root or the main checkout.
- On Windows only the launch directory's `.claude/settings.local.json` applies; a rule in the main
  checkout does not protect a worktree session. The docs say macOS/Linux read the file at the
  repository root (main checkout for a worktree) instead — so a writer that must cover both writes
  the rule into the launch directory's file **and** the installed root's file.
- The `log-hub.local.json` rule must be the absolute `//` form of the key file's path (in a worktree
  the file lives in the main checkout).
