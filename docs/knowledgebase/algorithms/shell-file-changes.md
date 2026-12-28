---
type: "Algorithm"
title: "Files and Lines Changed by a Shell Command"
description: "How Log Hub reads the file changes that Claude Code records for a Bash or PowerShell call, and which calls are not counted."
tags: [algorithm, change-surface, lines-changed, bash, powershell, hook, transcript]
generated: { by: "claude-opus-5-6", at: "2026-12-28T18:00:00Z" }
reviewed: no
reviewer: none
---

# Files and lines changed by a shell command

Agents change files with shell commands too (`sed -i`, a Node script, a formatter). These changes
count in the added and removed lines and in the changed files, next to those of `Edit` / `Write` /
`MultiEdit`.

**Code:** `packages/tool-monitor/src/shell-changes.ts` (`readShellChanges`, `parseShellChanges`; server
and hook), `server/src/logs/tool-stats.ts` (`movesGitWorkingTree`). Callers:
`server/src/logs/claude-extractor.ts`, hook `edit-result-counts.js` (`deriveShellChanges`).
**Rows:** `docs/algorithm-examples/shell-file-changes.json`.
**Test:** `server/src/logs/shell-file-changes.algo.spec.ts`.

## Input

Claude Code 2.1.269+ puts `bashEditDiff` into the result of a shell call: `toolUseResult` in the
transcript, `tool_response` in the `PostToolUse` payload. It is a public beta, its shape may change.

| Field | Meaning |
|---|---|
| `files[]` | At most 5 files with a diff: `filePath`, `hunks[].lines[]`, `created`, `deleted` |
| `changedFiles[]` | Paths of all changed files, at most 200 |
| `createdFiles[]`, `deletedFiles[]` | The same for created and deleted files (2.1.335+) |
| `moreFiles` | Number of changed files without a diff |
| `unavailable` | Claude Code could not take the diff |
| `skipped` | No diff, because the command is a git command that moves the working tree |

Claude Code records it only in the `auto` and `bypassPermissions` permission modes, or in every mode
with `bashEditDiffEnabled: true` in the user or managed settings. A call that changed nothing has no
field. So **a missing field does not prove that nothing changed**, and Log Hub shows a note instead
of a zero when a session has shell calls and no recorded change.

## Rules

1. No `bashEditDiff` object, or `skipped` is set → nothing is counted.
2. Each entry of `files` with a path is one changed file. A repeated path counts once, the first wins.
   Lines are the hunk lines that start with `+` or `-`. A file without a readable hunk has unknown
   lines (`null`), not zero.
3. A path that only `changedFiles`, `createdFiles` or `deletedFiles` names is a changed file with
   unknown lines.
4. The kind is `deleted` when the entry or `deletedFiles` says so, else `added` when the entry or
   `createdFiles` says so, else `modified`.
5. `unnamedFiles` = `moreFiles` minus the files of rule 3, not below 0: files known only by number.
6. No file and no unnamed file → nothing is counted. An unknown shape ends here too, never in an error.
7. **Server only:** a call whose command runs `git am`, `checkout`, `cherry-pick`, `merge`, `pull`,
   `rebase`, `reset`, `restore`, `revert`, `stash` or `switch` is not counted, even when it has a diff.
   The files come from the history, the agent did not write them. The whole call is dropped, because
   the diff does not say which part of a compound command changed a file. `git apply` counts.

## How the result is used

- The transcript wins; the hook's `shell_result` is used only when the transcript has no record of the
  call. Workflow-agent transcripts never have one, the hook gets it for them too
  ([PoC](../../pocs/2026-12-28-1728-hook-bash-edit-diff/README.md)).
- Known lines go into `session_stats.lines_added` / `lines_removed` and, as a part of them, into
  `shell_lines_added` / `shell_lines_removed`. Files with unknown lines and unnamed files go into
  `shell_files_without_lines`.
- Every named file goes into `session_changed_paths` with one more edit call; its lines are covered
  only when known.

## Limits

- Files that git ignores, files in submodules and outside the repository are not in the record, nor
  are changes of background commands.
- When two shell calls run at the same time, Claude Code marks both with `shared`, and one change can
  be in both diffs. Log Hub counts both.
- Rule 7 sees git only at the start of a command segment, as commit counting does: `(git pull)`,
  `sudo git pull` or `X=1 git pull` is not recognised. Claude Code itself skips most git commands
  that move the tree (rule 1).
