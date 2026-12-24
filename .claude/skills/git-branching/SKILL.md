---
name: git-branching
description: "ALWAYS use this skill if the user asks to do any modifying git operations (branch, commit, merge, etc)."
---

## Branch naming

- `feature/<task>` — new functionality, tied to a task.
- `fix/<task>` — bug fix, tied to a task.
- `adhoc/<description-slug>` — the user asks to change something ad hoc, with no task behind it.

`<task>` is ALWAYS the task slug (in fact task folder name under `docs/tasks/todo`)  from `adlc-lh:tracker`

`<description-slug>` is a short kebab-case description of the change.

## Resolving whether a name is a task

Before treating a branch request as `adhoc/`, check whether it is actually a task slug:

- List the task folder directly — `ls docs/tasks/todo/` (and `docs/tasks/done/` if relevant) — and
  look for an exact or prefix match against the name the user gave. Do NOT rely on a `Glob`
  substring pattern like `docs/tasks/todo/*<slug>*`: directory-only matches can silently return no
  results, which looks like "task not found" when the task folder exists.
- If the user's wording already looks like a full task-folder name (e.g. `YYYY-MM-DD-slug`), check
  for that exact folder first before falling back to any fuzzy search.
- Only use `adhoc/<description-slug>` once you've confirmed no matching task folder exists.
- Once the task folder is found, read its `requirements.md` header (`Type:`) to pick `feature/` vs
  `fix/` — `bug` → `fix/`, anything else (`feature`, `chore`, etc.) → `feature/`.

## Rules

- Never commit directly to `main`. Always create/use a feature/fix/adhoc branch first.
- Before creating a new branch, check current branch and status (`git status`, `git branch`) so
  you don't branch off unexpected local changes.
- Before pushing, follow the `changelog` skill — the `docs/changelog/` entry for the change goes
  into the same push.

## Uncommitted changes you are leaving out — ask, never assume

"Commit" / "push" from the user does not say which of the working tree's changes are meant. Changes
you did not make (another session, the user's own edits, generated files) may be exactly what they
expect to be committed. Leaving them out silently has lost the user's work before: they read
"all done" and believed everything was committed.

- Before committing, run `git status --short` and compare it with what you are about to stage.
- If anything modified or untracked stays out of the commit — for any reason, including "not mine"
  — **ask the user BEFORE committing or reporting done**: list each such file and ask whether it
  goes into this commit, a separate commit, or stays out. Do not decide alone and do not report
  the work as done while that question is open.
- Ask again when it reappears later (e.g. after a merge, before switching branches): a file left
  out once is not a standing "leave it out".
- Never end a report with "the working tree still has changes I did not touch" as a footnote —
  that is the question above, asked too late. After the user answers, the final report names
  what was committed and what was deliberately left out by their choice.
