---
name: archive
description: "Archive a completed task: mark it done in its requirements doc and move it from the todo directory to the done directory."
argument-hint: <task-id>
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/adlc-task.js" *)
---

You are archiving a completed task.

Task: $ARGUMENTS

## Progress tracking

Follow the Progress tracking rules of the `adlc-lh:tracker` skill. If they are not already in
context, read them: `${CLAUDE_PLUGIN_ROOT}/skills/tracker/SKILL.md`, section
`## Progress tracking`. If the file cannot be read, apply the minimum: write one line before
each step below and never report a failed step as done.

This skill's steps:

- `Locate the task folder`
- `Read task context`
- `Mark the task done`
- `Ensure the archive directory exists`
- `Move the task folder`

## Steps

### 1 — Locate the task folder

The argument is a task id — the folder-name prefix of the task: a tracker key (`PROJ-123`), a
date-based id (`2026-08-11-<slug>`), a legacy `T-7`, or the whole folder name. Resolve it with the
bundled resolver:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/adlc-task.js" --task "<task-id>" --project "${CLAUDE_PROJECT_DIR}"
```

Pass the id exactly as the user typed it. A task id contains only letters, digits, dots, hyphens
and underscores — if the argument has anything else in it (spaces, quotes, `$`, `;`, `|`, backticks),
it is not a task id: do not run the command, stop and ask the user what they meant.

The resolver prints one whole path per line — `TASK_DIR`, `REQUIREMENTS`, `IMPL_PLAN`,
`ARCHIVE_DEST`, `DONE_DIR`, and the two move commands. **Use those
strings verbatim.** Every path it prints is absolute, so it is correct no matter which directory
this session started in — pass each one to a tool or a shell command exactly as printed, and never
rewrite it as a relative path. Never build a task path yourself out of a directory and a folder
name, and never assume the docs live under `docs/tasks/` — a project can move them, and only the
resolver knows where they are. Repeat any `WARNING` lines it prints in your final report.

Act on `STATUS`:

- `found-in-todo` — continue.
- `ambiguous` — the id matches several task folders (a bare date can cover more than one task).
  Show the `CANDIDATE:` lines and ask the user which one to archive — never archive more than the
  one task you were asked to.
- `found-in-done` — stop: the task is already archived, at `TASK_DIR`.
- `not-found` — stop and tell the user: "No todo folder found for $ARGUMENTS. Is it already
  archived?"
- `error` — the resolver could not run (usually a bad `paths` block in
  `.claude/repo_config/project-env.json`). Show its `ERROR` line and stop.

### 2 — Read task context

Read the following files from the task folder:
- `REQUIREMENTS` — to understand what the task was about
- `IMPL_PLAN` — to understand what was implemented (skip it if the resolver marked it `(MISSING)`)

Extract:
- Task title (from the `# <task-id>: <Title>` heading in requirements.md)
- List of key files mentioned in the implementation plan (files created or modified)
- Any open questions or notes that were resolved during implementation

### 3 — Mark the task done

Edit `REQUIREMENTS` (still at its todo path — the move comes later) and change only its metadata
lines under the title heading:

- set the `**Status:**` line to `**Status:** done` (add it under the heading if missing);
- directly below it, add `**Archived:** YYYY-MM-DD` with today's date (replace an existing
  `**Archived:**` line rather than adding a second one).

Leave the rest of the file untouched. If `REQUIREMENTS` is marked `(MISSING)`, skip this step and
say so in the report.

There is no task index to update: the task's own folder is the whole record of it, so do not
create or edit any `index.md` — a file every archive edits conflicts on every pair of branches
that archive tasks at the same time.

### 4 — Ensure the archive directory exists

Ensure the `DONE_DIR` directory exists. If it does not, create it.


### 5 — Move the task folder

Move the entire folder from the todo directory to the archive directory by running the command the
resolver already assembled for you, exactly as printed:

- **Linux/macOS (Bash):** `MOVE_COMMAND_BASH`
- **Windows:** `MOVE_COMMAND_POWERSHELL`, via the PowerShell tool

Do not retype the paths — the resolver's are the correct ones for this project.

After moving, verify `ARCHIVE_DEST` exists and `TASK_DIR` is gone.

### 6 — Confirm to user

Report back with a confirmation message in this format:

```
Task <TASK_FOLDER_NAME> archived successfully.

Location: <ARCHIVE_DEST>
Marked done — archived YYYY-MM-DD.
```
