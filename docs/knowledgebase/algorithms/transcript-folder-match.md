---
type: "Algorithm"
title: "Transcript folder match"
description: "Which folders under ~/.claude/projects hold the transcripts of a repository: equal slug, subdirectory prefix, letter case on Windows, and the lookup by current session id when no folder has the repository's exact name."
tags: [algorithm, hooks, upload]
generated: { by: "claude-code", at: "2026-12-30T02:10:00+04:00" }
reviewed: no
reviewer: none
---

# Transcript folder match

## Purpose

Claude Code keeps a session's transcript in `~/.claude/projects/<slug>/`, where the slug is the working
directory with every character outside `[a-zA-Z0-9-]` replaced by `-`. The hook has to find the folders of
its repository. If it misses one, the session's `artisyn` and `claude-otel` files still upload and every
counter looks healthy, but the session never appears in Log Hub.

The slug keeps the letter case of the directory that created the folder. On Windows the same repository is
`D:\repo` in a terminal and `d:\repo` in VS Code, and both sessions write into whichever folder was
created first.

## Code

- Implementation: `hook/.claude/telemetry_tool/session-files.js`, `selectProjectFolders` (pure).
- Callers: `findProjectSlugDirs` (reads the folder), used by the full scan in `send-logs-hook.js` and by
  `collectScopedFiles` (`prompt-upload-hook.js`, the `SessionEnd` flush).
- Test: `hook/.claude/telemetry_tool/__tests__/transcript-folder-match.algo.test.js`.
- End to end: S-HOOK-01, step 8b.

## Input and output

Input: `names` (folder names), `gitRoot`, `sessionFolder` (what the lookup by current session id answers, or
`null`) and `platform`. Output: the chosen folders in order, each `{ name, prefixOnly }`. From a `prefixOnly`
folder only transcripts whose recorded `cwd` lies in the repository are uploaded (`transcriptBelongsToRepo`).

## Rules

1. **Compare**: on `win32` names and slug are compared in lower case; elsewhere exactly.
2. **Equal** to the slug: chosen, `prefixOnly: false`.
3. **Starts with** `<slug>-`: chosen, `prefixOnly: true`. It may be a subdirectory or an unrelated sibling.
4. **Lookup by session**: only when rule 2 chose nothing, the folder holding the current session's transcript
   is added, unless it is already chosen. It is `prefixOnly` when rule 3 chose something, else not.

## Edge cases

- Drive letter in both directions: TF-02, TF-03; with a subdirectory folder in the other case: TF-04.
- Case is significant outside Windows: TF-06.
- A longer name without the dash: TF-08.
- Session lookup next to prefix matches: TF-10, TF-11; not used when an equal name exists: TF-12.

## Examples

Rows (13): [`docs/algorithm-examples/transcript-folder-match.json`](../../algorithm-examples/transcript-folder-match.json) — test data for the table test; the rules above are enough to understand the algorithm.

**Write folder names out by hand.** Until hook 5.6.1 every test computed the folder name from the repository
path with the hook's own formula, so the two always agreed and the case difference could not show up.

## Mutations

- "Compare exactly on Windows" -> TF-02, TF-03, TF-04, TF-05.
- "Compare case-insensitively everywhere" -> TF-06.
- "Look up by session only when nothing was chosen" -> TF-10.
- "Take the looked-up folder whole next to prefix matches" -> TF-10.

## Where the result is visible

`hook.log`, one line per full run: `claude transcripts: folders=N exact=N files=N current=found|missing`.
`missing` is normal only for a session that keeps no transcript (the hook's own LLM calls).
