---
name: stale-processes-check
description: "ALWAYS before a push, next to the changelog skill, and when the user asks what is still running or to clean up processes: lists what development left running on this Windows machine (Claude Code sessions older than 24 h with their MCP servers, orphaned MCP servers, stands and dev servers of this repository) and offers to stop it."
---

Every open Claude Code tab keeps its own MCP servers. Forgotten tabs add up to hundreds of processes and
many gigabytes without any visible sign, so this check looks for them before each push.

## Steps

1. **List**, from the repo root (about 10 s, stops nothing):
   ```sh
   node .claude/skills/stale-processes-check/scripts/stale-processes.js
   ```
   - `CLEAN` or `SKIPPED` — go on, say so in one line.
   - `STALE` — step 2. The whole list is in `tmp/stale-processes.json`.
   - exit code 2 — the check itself failed: show the message and go on with the push.
2. **Show the user** each kind with its count, memory and oldest start, and **ask** whether to stop it.
   Never stop anything without a yes to this list; a yes from an earlier push does not count.
   - `old-session` — forgotten tabs. The conversations stay on disk and can be resumed.
   - `mcp-orphan` — nobody can use these servers any more.
   - `repo-run` — name the processes: another session's test run or dev server can be among them.
     For the warm dev stand use `node scripts/scenarios/dev-stand.mjs --stop` instead.
3. **Stop** only the kinds that the user agreed to:
   ```sh
   node .claude/skills/stale-processes-check/scripts/stale-processes.js --stop old-session mcp-orphan
   ```
   It stops only what was in the list and is still stale. Report its line, `not stopped` included.

The check never blocks a push: with a "no" or without an answer, push and leave the processes alone. When
nobody can answer (a one-shot run), only report the list.

Not found on purpose: this session, sessions younger than 24 h, busy ones or ones running a command, the
Claude desktop app and Docker containers.
