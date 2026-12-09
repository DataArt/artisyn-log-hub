# Connecting a Repository

Connecting a project takes one install command and one Claude Code session to confirm data is
flowing. You do this once per repository.

## Prerequisites

- **Node.js** — a current LTS line (22, 24 or 26), patched to at least 22.23.5 / 24.22.3 / 26.13.1.
  The hook still starts on Node.js 18.19+, but 18 and 20 are end-of-life and get no security fixes.
- **Git** (the project must be a git repository)
- **Claude Code** installed and working in the project
- An account on this Log Hub server

## Step 1 — Install the hook

Install the hook into your project as described in [Install the hook](../hook/INSTALL_HOOK.md).

**Joining a repository a teammate already connected** (hook 4.0.0 or newer): you do not need to run
the installer. The hook is enabled by the project's committed `.claude/settings.json`, and your
first Claude Code session sets up everything it needs in your home folder by itself. You only need
your own API key: open **My API Keys**, create a key and put it, with the server address, into
`.artisyn/config/log-hub.local.json` in the project (this file is not committed):

```json
{ "serverUrl": "https://loghub.example.com", "apiKey": "<your API key>" }
```

OTEL data (the OTEL tabs) starts with your second Claude Code session, because Claude Code reads
the OTEL settings the first session wrote only when it starts. If you already send OTEL to a
collector of your own, the hook leaves it alone; run the installer to choose whether Log Hub
proxies, keeps or replaces it.

## Step 2 — Run a first session

Open Claude Code **in the project's root directory** and submit any prompt. If you open it in a
subdirectory, the hook will ask you to reopen from the root before continuing. Let the turn
finish — the hook uploads at the end of each turn.

## Step 3 — Verify it worked

Within seconds of the first completed turn:

- The repository appears under **My Repos** in the left sidebar.
- An **Installed Hooks** section appears in the sidebar with a green dot and **OK** next to your
  repository.
- Opening the repository shows your session in the **Sessions** tab.
- While the session runs, the **Live** item in the top bar shows it under your repository, with
  its tokens and cost updating every few seconds (see
  [OTEL tab → Live view](otel-tab.md#live-view)).

## The Hook State page

Click a repository row in **Installed Hooks** to open its **Hook State** page — the main place to
check hook health:

- A status card: **Hook up to date** (green), or **Hook outdated** / **Hook has open issues**
  (orange), with the installed vs. latest version, last activity time, and a
  **Copy upgrade cmd** button.
- **Recommendations** — actionable configuration hints reported by the hook itself.
- **Non-uploadable logs** — files that failed to upload, with the reason.
- **Errors & warnings** and the tail of the hook's own log.

An orange dot with "N issues" in the sidebar means something on this page needs attention.

## Upgrading and uninstalling

- **Upgrade:** use the **Upgrade Hooks** card on the Install tab (or the **Copy upgrade cmd**
  button on the Hook State page). Upgrading keeps your existing configuration and is safe to
  re-run.
- **Traces question:** installing hook **2.29.0** or newer asks
  `Also export Claude Code traces (enhanced telemetry beta) to Log Hub? [Y/n]`. Traces feed the
  trace waterfall of the session [OTEL tab](otel-tab.md). Answer it in a non-interactive run with
  `--otel-traces=yes` or `--otel-traces=no` on the `install` command (a run without a terminal and
  without the flag means yes). The answer is stored as `otelTraces` in
  `.artisyn/config/log-hub.json`; an upgrade keeps it without asking again. To change it, run
  `install` again with the other `--otel-traces` value.
- **Live OTEL updates:** hook 2.29.0 also sends OTEL data to Log Hub every few seconds while a
  session runs, so the OTEL tabs update almost live. To turn that off, set
  `"otelRealtime": false` in `.artisyn/config/log-hub.json`; the OTEL data then arrives with the
  regular upload at the end of each turn.
- **Uninstall:** run the same installer command with `uninstall` — it removes the hook and its
  configuration from the project.

## Troubleshooting

- **PowerShell: `npx.ps1 cannot be loaded because running scripts is disabled on this system`** —
  the PowerShell execution policy blocks the `npx.ps1` wrapper. Run the same command with
  `npx.cmd` instead of `npx`; no policy change is needed. The same applies to the `upgrade` and
  `uninstall` commands.
- **Repository doesn't appear in the sidebar** — it only appears after the first successful
  upload. Finish at least one full turn, then check `.artisyn/ai_work_dir/hook.log` in your
  project for upload results or errors.
- **Upload errors in hook.log** — the usual causes are a missing or wrong `apiKey` in
  `log-hub.local.json` or a missing `serverUrl` (it may be in `log-hub.local.json` or the tracked
  `log-hub.json`; the local one wins, and new installs put it in `log-hub.local.json`). Fix the
  config; the next turn
  retries automatically.
- **Prompt blocked with "reopen in project root"** — close Claude Code and reopen it from the
  repository's root directory.
- **Orange "issues" state** — open the Hook State page: upgrade if outdated, and follow any
  recommendations shown there.
