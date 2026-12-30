# Lines changed now include edits made by shell commands

- "Lines changed" is one figure everywhere: lines added plus lines removed by diff. The separate "written lines" figure is gone from the UI; the API still returns it.
- File changes that Claude Code records for Bash and PowerShell commands now count, and the counters show how many lines came from Edit/Write and how many from the shell. Git commands that only move the working tree are not counted.
- When some changes have no recorded diff, the page says so. When none are recorded, it names the Claude Code setting that turns the recording on.
- After the upgrade the server recalculates older sessions that have shell commands from Claude Code 2.1.269 or later, in the background; no data is deleted.
- Hook 5.6.0 also reports shell edits made by workflow agents.
