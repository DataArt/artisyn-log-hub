---
type: "Research"
title: "Path shapes of .md access outside the session repository"
description: "Scan of real Claude Code transcripts on one Windows dev machine: how paths to .md files outside the session repo are spelled and whether the server extraction handles each shape (2026-12-12)."
---

Script: `scan-transcript-paths.mjs` (this folder; heuristic shell splitting, not the product's
tree-sitter parsers). Raw output with real paths stays in the gitignored `tmp/`.

## Base numbers

- 3,518 transcripts, ~80k tool calls; 29,323 `.md` accesses, 87 % inside the line's `cwd`.
- 2,875 outside `cwd` but inside the session's git root (cwd moved into a subfolder) — not external.
- 1,080 truly outside (3.7 %): Claude scratchpad/temp 62 %, `~/.claude/projects/*/memory` 18 %,
  other `~/.claude` 3 %, other drive folders 4.4 %, rest noise.
- Only 17 hits (1.8 % of the checkable ones) sit under an OKF `index.md` — 4 distinct OKF roots.
  All 17 came through Bash relative paths (16 after a `cd`), none through the Read tool.

## Shapes

| Shape | Share | Example | Server extraction today |
|---|---|---|---|
| Relative after `cd` in the same command | 39.4 % | `cd "D:/<x>/kb" && cat a.md` | correct (first `cd` is the work dir); paths from variables dropped |
| Windows backslash | 26.9 % | `D:\<x>\kb\a.md` | correct |
| Windows forward slash | 18.5 % | `D:/<x>/kb/a.md` | correct |
| Rooted `/x` (not msys) | 12.4 % | path strings inside heredoc / `node -e` | noise, never exist on disk |
| msys `/d/…` | 1.8 % | `cat /c/<u>/<x>/a.md` | correct only via the `msysToWindows` retry inside `resolveRepoPath` |
| `~/…` | 0.4 % | `ls ~/.claude/<x>.md` | dropped (`toAbsolute` returns null) |
| `..` with or without `cd` | 0.6 % | `cat ../<y>/README.md` | correct |
| UNC | 0.1 % | `\\<host>\<share>\a.md` | wrong (`//host` collapsed to `/host`) |

File tools (Edit / Write / Read / Grep) use backslash paths; Bash uses relative-after-`cd`, forward
slashes and msys. The transcript `cwd` never leaves the session's git root (229 of 3,365 sessions
change `cwd`, all inside it), so external access shows up only in tool path arguments.

## Conclusions for the plan

- The external match must run on the absolute path that `toAbsolute` already produces and reuse the
  `msysToWindows` retry of `resolveRepoPath` — not a new normaliser.
- `cd` tracking already gives the right absolute path for the dominant shape (relative after `cd`).
- `~`, variable paths and UNC are rare (< 1.5 % together); they stay unsupported, as for in-repo
  OKF — no new rule.
- Real OKF KBs outside the repo are few per user (4 roots on this machine), which supports small
  per-session limits.
