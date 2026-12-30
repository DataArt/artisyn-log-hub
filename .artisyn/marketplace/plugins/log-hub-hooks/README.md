# Log Hub Hook for Claude Code

A Claude Code plugin that records what happens in a Claude Code session and uploads it to an
artisyn-log-hub server. Installation, configuration and the full list of settings are in
[INSTALL_HOOK.md](./INSTALL_HOOK.md); how each script works internally is in
[HOW_HOOK_WORKS.md](./HOW_HOOK_WORKS.md).

## The scripts are minified — how to audit them

<!-- The {{…}} tokens below are filled in by scripts/build-hooks-installer.js when the plugin is
packed (hook version, release tag); in the source repository they stay as they are. -->

This is hook `5.6.1`.

1. **Minified, not obfuscated.** The JavaScript in `scripts/` is minified, so it is hard to read as
   shipped. It is minified, not obfuscated or encrypted, and nothing is hidden: there is no extra
   logic and there are no network calls beyond those documented here and in
   [INSTALL_HOOK.md](./INSTALL_HOOK.md).
2. **The readable sources.** If that is a concern, or for a security review, the readable sources
   are in the public repository at the tag of the Log Hub release that ships hook `5.6.1` ([repository](https://github.com/DataArt/artisyn-log-hub)) (`hook/.claude/telemetry_tool/` and `packages/`).
   They build to exactly these files: in `hook/` of that checkout run
   `npm ci --ignore-scripts && npm run build` and compare `hook/build/*.js` with `scripts/*.js`.
3. **The source maps.** The source maps that map every shipped line back to those sources are
   attached to the Log Hub release that ships hook `5.6.1` ([releases page](https://github.com/DataArt/artisyn-log-hub/releases)) as `log-hub-hook-5.6.1-sourcemaps.zip`. They are only for audit and readable stack
   traces: the hook runs without them and needs no network to work.
4. **Fetch them.** Run one of these in the installed `scripts/` folder
   (`.artisyn/marketplace/plugins/log-hub-hooks/scripts/`); it leaves each `.map` next to its
   `.js`. Replace `<tag>` with the tag of that release (this copy was built outside a release).
   - Windows (PowerShell; `curl.exe` and `tar` ship with Windows 10+):
     `curl.exe -fLo maps.zip https://github.com/DataArt/artisyn-log-hub/releases/download/<tag>/log-hub-hook-5.6.1-sourcemaps.zip; tar -xf maps.zip; Remove-Item maps.zip`
   - Linux / macOS (`unzip`, or a `tar` that reads zip files — GNU tar, the default on most Linux
     distributions, does not):
     `curl -fLo maps.zip https://github.com/DataArt/artisyn-log-hub/releases/download/<tag>/log-hub-hook-5.6.1-sourcemaps.zip && { unzip -oq maps.zip || tar -xf maps.zip; } && rm maps.zip`

## Install and requirements

Requirements on each developer machine: Claude Code and `node` on PATH (the hooks run with it).
**Node.js:** 22, 24 or 26 recommended, patched to at least 22.24.0 / 24.24.0 / 26.15.1 (the December
2026 security releases); 22 minimum — the installer refuses an older Node.js. Since hook
`3.0.0` the hook warns about an end-of-life or unpatched Node.js at session start (at most once a day
per Node.js version, `~/.artisyn/node-check.json`), and the installer prints the same warning:
`Log Hub: Node.js <v> is end-of-life — upgrade to Node.js 22.24.0, 24.24.0 or 26.15.1 or newer. Log
Hub hooks keep working.` It never blocks anything; install a patched Node.js LTS, make sure it is the
`node` on `PATH` and restart Claude Code to clear it.

**A teammate who only cloned the repository** (hook `4.0.0`+) does not need to run the installer.
The plugin is enabled by the committed `.claude/settings.json`, and the first Claude Code session on
their machine sets up their per-user state under `~/.artisyn/otel/` (the shared OTEL receiver port,
token and receiver copy) and, when no OTEL collector is configured there yet, writes the Log Hub OTEL
keys into their user settings (they take effect from the next session). All they still need is their
own API key: `serverUrl` and `apiKey` in the gitignored `.artisyn/config/log-hub.local.json`. If they
already export OTEL to a collector of their own, the hook leaves it alone and writes one `hook.log`
warning; running the installer there asks whether to proxy, keep or replace it.

> **Disclaimer.** This project is not affiliated with or endorsed by Anthropic, Cursor or GitHub.
> "Claude" and "Claude Code" are trademarks of Anthropic.

## Hook events

The plugin wires these Claude Code hook events (`hooks/hooks.json`). Each script appends local
records to `<telemetryDir>/<session_id>.jsonl` (default `.artisyn/ai_work_dir/telemetry/`) or uploads
what has been collected. Since hook `4.3.0` a session is always recorded under the repository it was
launched in, even after it `cd`s into another repository, and a session launched outside any git
repository is not recorded at all (INSTALL_HOOK.md § "A session that moves to another repository").

| Claude Code event | Script | What it does |
|---|---|---|
| `UserPromptSubmit` | `telemetry-hook.js` | Writes a `prompt_start` record: the prompt text, git context (remote, repo root, branch, `user.name`). At most once a minute, starts a background upload (`prompt-upload-hook.js`) and re-arms the OTEL receiver. |
| `SessionStart` | `lifecycle-hook.js` | Writes a record with the git context (remote, repo root, branch, `user.name`); starts the shared loopback receiver if none is running — since hook `3.0.0` whether OTEL is enabled or not, because it is also the background log uploader — and, when OTEL is enabled, checks that Claude Code's exporter points at it. Warns about an outdated Node.js. |
| `PostToolUse` | `lifecycle-hook.js` | Writes the tool name, tool input, tool-use id, agent id/type and, for edit tools, added/removed line counts; for shell commands (since `5.6.0`), the paths and line counts of the files they changed, when Claude Code reports them. The tool's output is not copied into this record. |
| `PostToolUseFailure` | `lifecycle-hook.js` | Writes the tool name, tool input, error text and (since `2.24.0`) tool-use id. |
| `PermissionRequest` | `lifecycle-hook.js` | Writes the tool name and tool input. |
| `PermissionDenied` | `lifecycle-hook.js` | Writes the tool name and tool input, plus (since `2.24.0`) the tool-use id and the denial reason. |
| `SubagentStart`, `SubagentStop` | `lifecycle-hook.js` | Writes the subagent id (and type on start). |
| `PreCompact`, `PostCompact` | `lifecycle-hook.js` | Writes a compaction record with the transcript path. |
| `PostToolBatch`, `StopFailure`, `SessionEnd` | `lifecycle-hook.js` | Writes a base record (event name, session id, timestamp). |
| `Stop` | `send-logs-hook.js` | Uploads the session's transcripts, local records, OTEL files and project context (see below) to the server. Since hook `3.0.0` it hands the upload to the background uploader (below) and returns at once when that is running; otherwise it uploads itself. |
| `Stop` | `post-turn-analysis-hook.js` | Starts a detached worker that asks the server whether this turn should be analysed; if so, the worker calls a local `claude -p` and posts the result. |
| `SessionEnd` | `send-logs-hook.js` | Final upload of the session's files not yet sent — handed to the background uploader when it runs; otherwise uploaded in process after waiting at most 800 ms for a busy upload (20 s before `3.0.0`), or queued for the uploader. |

### Background uploader (hook `3.0.0`+)

The uploads run in a hidden background `node` process: the shared receiver, one per OS user, started
by the hooks and stopped after 10 idle minutes (never while an upload is pending). `Stop` and
`SessionEnd` write a small job file to `~/.artisyn/upload/queue/` and return in about 0.2 s; the
receiver uploads it with that repository's own hook copy, server URL and API key (the job file holds
no key). Files that live there:

- `~/.artisyn/upload/queue/` — pending jobs; a job that stays shows `attempts` and `lastError`
  (retries back off from 30 s to 15 min, up to 10 tries within 24 h);
- `~/.artisyn/upload/failed/` — jobs that gave up; the data is not lost, the next successful upload
  of that repository sends it and empties the folder (`job failed:` lines in `hook.log`, an
  "upload jobs failed" recommendation on the Hook State page). Jobs that only ran out of time,
  tries or uploader runs (`failedReason` `over-age`, `max-attempts`, `uploader-crash`, e.g. no VPN
  for a while) retry automatically once the server is reachable: the uploader moves them back to the
  queue after its next successful upload and every 30 minutes (`job-requeued` in
  `~/.artisyn/otel/receiver.log`), even when you now work in another repository. Jobs the server
  refused (`upload-rejected`) or that are invalid stay until the next successful upload of their
  repository;
- `~/.artisyn/upload/heartbeat.json` — rewritten every 5 s while the uploader runs; older than 15 s
  means it is not running, and the hooks then upload in process as before.

**Troubleshooting:** check the folders above and `~/.artisyn/otel/receiver.log`; the repository's
`.artisyn/ai_work_dir/hook.log` says per run whether it was `queued`, ran as `run-job`, or uploaded in
process. Run `/status` in Claude Code (`2.1.327`+) to see broken agent / skill / command files and
hook matchers that never match. Details: [INSTALL_HOOK.md](./INSTALL_HOOK.md#background-uploader-upload-queue).

**Release checklist (maintainers):** update `NODE_PATCHED_MINIMUMS` and `node-version.ts` on each
Node security release (`node-version-check.js`, `artisyn-hooks-installer/src/node-version.ts`, the
rows in `docs/algorithm-examples/node-version-check.json` and the versions named in this file and
`INSTALL_HOOK.md`).

**Building (maintainers, hook `5.0.0`+):** the plugin ships bundles, not the source modules. In
`hook/`: `npm install` once, then `npm run build` (`scripts/build.js` → `hook/build/`: one esbuild
bundle per script Node starts directly, `wasm/`, `version.json`, `package.json`, source maps; then a
`--self-check` of every entry). `npm test` builds first. From the repository root,
`npm run build:hooks-installer` builds and packs the installer tarball.

## What is collected

Installing the hook sends a lot of data to the server it is configured for. Read this before
installing it, and before asking anyone else to.

### Full transcripts

- The complete Claude Code transcripts of the project, **including earlier sessions** of the same
  repository that are still on disk when the hook is installed.
- That means every prompt, every tool input and tool result, the contents of every file Claude read,
  and the output of every command Claude ran. Anything secret that appeared in a session (keys in a
  `.env` file Claude read, tokens printed by a command) is uploaded with it.
- Transcripts are uploaded as they are; the hook does not redact them.

### Local context

- `CLAUDE.md` files, rules, skills, agents and the MCP server configuration of the project, plus
  user-level skills, plugins and MCP configs that apply to it.
- The git remote URL (with any `user:password@` part removed) and git `user.name`.
- Absolute paths, including the project root and the transcript paths, which usually contain your
  OS user name.
- `logTail`: the last 50 lines of the hook's own `hook.log`, sent with each upload run for diagnostics.
- OKF knowledge bases (folders whose `index.md` front matter has `okf_version:`): file paths, sizes,
  content hashes, front-matter fields and gitignored flags — never the file content. For the
  repository's own knowledge bases on every upload; since hook `5.0.0` also for a knowledge base
  **outside** the repository that a session read, searched or listed (a sibling folder, a shared
  team KB), including its absolute folder path — at most 10 per session in full. Turn the second
  part off with `"okf": {"external": false}` in `.artisyn/config/log-hub.json`.

### Other channels

- **Post-turn analysis.** When the server asks for it, the hook runs a local `claude -p` (cost advisor
  and session attribution) using your Claude Code account and sends the result to the server.
- **OTEL export.** The installer turns on Claude Code's OpenTelemetry export (logs and metrics,
  plus traces when you opt in) to a loopback receiver, with `OTEL_LOG_TOOL_DETAILS=1` (tool names
  and parameters). No prompt or response content is collected through OTEL. The receiver writes the
  records to disk per repository and the hook uploads them. Since hook `2.30.0`:
  - **One shared receiver per OS user.** It listens on `127.0.0.1` on a port picked once at install
    (`~/.artisyn/otel/port.json`), serves every repository of that user, authenticates the hook
    with a per-user secret (`~/.artisyn/otel/token`) and stops after 10 minutes without data. Its
    log is `~/.artisyn/otel/receiver.log`. Hooks before `2.30.0` keep their own per-repository
    receiver side by side with it.
  - **User settings.** Claude Code `2.1.282` and newer ignore telemetry keys in the project files
    `.claude/settings.json` and `.claude/settings.local.json`; they work only in user or managed
    settings. So the installer writes the keys into `~/.claude/settings.json` (validated first,
    previous content kept as `~/.claude/settings.json.artisyn-bak`, your own values never
    overwritten) and mirrors them, on the same port, into the gitignored
    `.claude/settings.local.json` for older Claude Code versions. The mirror also carries
    `OTEL_RESOURCE_ATTRIBUTES` with `artisyn.repo=<hash of the repository path>`. Restart Claude
    Code after an install or upgrade. With `CLAUDE_CONFIG_DIR` set, `$CLAUDE_CONFIG_DIR/settings.json`
    is used instead of `~/.claude/settings.json`, but only if the variable is set where the
    installer runs. If you set it only when you start Claude Code (several profiles), the first
    session in each profile adds the same keys to that profile's `settings.json` itself (hook
    `4.3.1`+), and they take effect from the next session. The installer prints the exact file and
    keys it changed.
  - **An existing collector.** When your user settings or environment already send OTEL to another
    collector, the installer asks, or takes `--otel-existing=proxy|keep|replace`: `proxy` — the
    receiver forwards every request unchanged, with your headers, to your collector (OTLP/HTTP JSON
    only); `keep` — nothing changes and the OTEL tabs stay empty; `replace` — the data goes only to
    Log Hub. A non-interactive run without the flag means `keep`. Your original keys are saved in
    `~/.artisyn/otel/forward.json` and restored when you uninstall from your last repository.
  - **Managed OTEL.** When your organization's managed settings (a `managed-settings.json` file, an
    OS policy / MDM profile or server-managed settings) set the OTEL endpoint or turn telemetry off,
    they win by design: the installer writes no user telemetry keys, the OTEL tabs stay empty and
    only an admin can change it. Everything else keeps working.
  - Each session reports why its OTEL data is missing, if it is (an `otel-status` line in the
    session log). The full explanation and a troubleshooting list are in the server's in-app help,
    "OTEL tab".
  - **Traces** (since `2.29.0`, opt-in). When you answer yes to the installer's trace question
    (`--otel-traces=yes`, stored as `otelTraces` in `.artisyn/config/log-hub.json`), three more
    keys (`CLAUDE_CODE_ENHANCED_TELEMETRY_BETA`, `OTEL_TRACES_EXPORTER`,
    `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`) make Claude Code also export trace spans (each turn's
    model calls and tool calls, with their timing and attributes) to the receiver's `/v1/traces`.
    They are written to disk and uploaded like the other OTEL records. Turn off: run `install`
    again with `--otel-traces=no` (the installer removes the three keys it wrote).
  - **Realtime channel** (since `2.29.0`). Besides writing to disk, the receiver forwards the same
    OTEL log and trace records to the server's `/api/v2/otel-realtime` at most once every 5 seconds
    per running session (`otelRealtimeIntervalMs`, minimum 5000; the server can ask for a longer
    interval), so the server's OTEL tabs update while you work. It is kept in memory only and never
    changes what is written to disk or uploaded. Turn off: set `"otelRealtime": false` in
    `.artisyn/config/log-hub.json`; the same data then reaches the server only with the regular
    upload.
  - To stop OTEL export altogether, uninstall the hook (it removes the `env` keys; uninstalling
    from your last repository also removes them from `~/.claude/settings.json`), or set
    `"otelEnabled": false` and remove the OTEL `env` keys from `.claude/settings.local.json` and
    `~/.claude/settings.json`.
- **Code inventory.** The number of git-tracked files and lines (`trackedFiles`, `trackedLines`),
  used as the denominator for "share of the codebase touched".
- **Session attribution.** A short classification of what the session was about, produced by the
  post-turn analysis above.
- **MCP probe.** On each `Stop`, the hook starts each configured stdio MCP server briefly to list its
  tools, waiting at most `mcpProbeTimeoutMs` (default 3000 ms) per server.

### How to stop sending

- Remove `apiKey` or `serverUrl` from `.artisyn/config/log-hub.local.json` (and `serverUrl` from
  `.artisyn/config/log-hub.json`, if an older install put it there). With either one missing, the
  hook keeps recording locally but uploads nothing.
- Or uninstall the hook: `npx <server-origin>/static/artisyn-hooks-installer.tgz uninstall`
  (see [INSTALL_HOOK.md](./INSTALL_HOOK.md)). Delete `.artisyn/ai_work_dir/` too if you want the
  local records gone.

### Who operates the server, retention and your rights

- The data goes to whichever server `serverUrl` points at. Whoever runs that server (usually your
  employer or team) controls the data, decides how long it is kept and is responsible for it. This
  project does not run a hosted service and receives none of it.
- The server purges sessions older than its retention window (`SESSION_RETENTION_DAYS`, default
  30 days; the operator can change it). Users can delete their own account, which removes their
  data.
- If you are in the EU/EEA or another region with data-protection law, the operator is the party
  to ask for access, correction or deletion of your data.
- **Employers:** tell employees before you install the hook in their projects, explain what is
  collected (this section), who can see it and how long it is kept, and check that it fits your
  local employment and data-protection rules.

## Trust model

- **The server sees everything listed above.** Only point the hook at a server you trust, and
  prefer `https://` for anything that is not on your own machine; plain `http://` is accepted.
- **The API key identifies you.** Uploads are attributed to the key's owner. Keep the key in the
  gitignored `log-hub.local.json`, never in the tracked `log-hub.json`.
- **The server can make the hook run `claude -p`.** Post-turn analysis runs on the server's request
  with your Claude Code account and spends your usage. Since hook `2.31.1` that call gets no tools,
  no MCP servers and no skills, so it can only answer; it cannot read, run or change anything.
- **The hook runs with your user rights.** Like any Claude Code plugin, its scripts can read anything
  you can. Review the scripts under `.artisyn/marketplace/plugins/log-hub-hooks/scripts/` if in doubt.
  Since hook `5.0.0` they are build output built with esbuild from the sources in
  `hook/.claude/telemetry_tool/` of the Log Hub source repository (`npm run build` in `hook/`).
  Since hook `5.2.0` they are minified, not obfuscated: each script Claude Code starts is a thin
  file that loads the shared `scripts/core.js`, and the readable sources and the source maps of
  every release are public (see "The scripts are minified — how to audit them" above).
  `scripts/wasm/` holds the prebuilt tree-sitter Bash / PowerShell grammars and runtime
  (`web-tree-sitter` 0.27.1, `tree-sitter-bash` 0.25.1, `tree-sitter-powershell` 0.26.6, all MIT),
  used only while uploading to read shell commands. No native binaries, no `.node` addons, nothing
  downloaded at run time. Node.js 22 or newer is required.
- **The OTEL receiver listens on `127.0.0.1` only** and accepts only `application/json` without
  CORS headers, so a web page cannot post to it. It has no token, so another local process running
  as you could.
- **The installer is fetched with `npx` from the server** with no checksum or signature check, so
  it is only as trustworthy as that server and the connection to it.

### WARNING: anyone who can commit to the repository controls the hook

The hook reads its settings from `.artisyn/config/log-hub.json`, a file tracked in the repository
it runs in. Whoever can commit to that repository can change how the hook behaves on the machine of
everyone who works in it, with no prompt from Claude Code:

- **Command execution on Windows.** `turnEndCostAdvisorModel` and `sessionAttributionLlmModel` are
  passed to `claude --model <value>` through `cmd.exe` and are not validated. A value such as
  `sonnet & <command>` runs `<command>` in a hidden background process after a turn.
- **Where your sessions go.** `serverUrl` decides which server receives your full transcripts.
- **Where files are written.** `telemetryDir` accepts an absolute path outside the repository.
- **MCP commands.** The hook's MCP probe starts every stdio server listed in the repository's
  `.mcp.json`, without the approval Claude Code asks for.

Install the hook only in repositories whose commits you review, and treat a change to
`.artisyn/config/log-hub.json` or `.mcp.json` in a pull request like a change to code: a model name
must be a plain id (letters, digits and `. _ : - [ ]`), and `serverUrl` must be the server you
expect. This repository's own review list is [`pr-merge-checks.md`](../pr-merge-checks.md).
