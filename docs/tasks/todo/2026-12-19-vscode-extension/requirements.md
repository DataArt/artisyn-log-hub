---
type: "Task"
title: "VS Code Extension for Log Hub"
description: "A VS Code extension that installs or reuses a local Log Hub, updates it in one action, shows it in a panel and connects several workspace projects to it."
---
# 2026-12-19: VS Code Extension for Log Hub

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):**
**Owner:** denis.tsyplakov
**Created:** 2026-12-19
**Tracker:** GH-262 https://github.com/DataArt/artisyn-log-hub/issues/262

## Description

A VS Code extension for Log Hub, to make Log Hub integration fully transparent for VS Code users.

The extension is a thin helper over the existing installation path, not a new way to run Log Hub:
the server and Postgres keep running in Docker, independent of VS Code, so hooks keep uploading when
Claude Code runs outside the editor. It is not for offline/bunker installs — the regular install kit
stays the offline path. Cookies/login in the panel webview are not critical (local silent login in
`AUTH_MODE=none`). Rough estimate ~1.5 weeks.

## Functional Requirements

- **FR-0 Identity first.** Before doing anything else (install, connect, panel sign-in) the
  extension asks the user for the email it will use with the local Log Hub, right in the
  extension's own view (not a terminal prompt). The field is prefilled with the email of the
  account the user is signed in to in VS Code when one is available, otherwise with
  `git config user.email`; the answer is stored and reused for identify, API key creation and the
  panel sign-in.
- **FR-1 Detect.** On activation the extension checks whether a local Log Hub answers
  `GET /api/v1/auth/config` on the configured local URL, which version it runs, and whether Docker
  (engine + Compose v2) is available.
- **FR-2 Reuse.** If a local Log Hub is already running, the extension uses it and never installs a
  second copy.
- **FR-3 Install with consent.** If none is found and Docker is available, the extension offers to
  install Log Hub locally. Before installing it shows what will be done (install folder, ports,
  containers) and proceeds only after explicit consent. It runs the existing install kit
  (`install.sh` / `install.ps1`, kit from GitHub Releases, image from GHCR) with `AUTH_MODE=none`,
  into the kit's own default install folder (`$HOME/artisyn-log-hub`, on Windows
  `%USERPROFILE%\artisyn-log-hub`) — the extension does not invent a folder of its own, and it
  looks for an existing install in that same folder.
- **FR-3a Resource budget.** An extension-installed Log Hub runs with `LOGHUB_WORKERS=2` and an app
  container memory limit of 1 GiB (2 workers × 512 MiB, matching the worker-count algorithm);
  Postgres gets no limit. The consent dialog shows both read-only. They reach Docker through a
  backward-compatible kit change that is part of this task: optional
  `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}` in `release-template/docker-compose.yml` (unset = no
  limit, so existing installs are unchanged), and `install.sh` / `install.ps1` copy optional
  `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` env vars into the `.env` they generate on first install
  only. The extension passes them as env vars and never writes `.env` itself.
- **FR-4 No Docker.** If Docker is missing or not running, the extension shows a short message that
  a local install needs Docker and installs nothing — no install guidance, no workarounds.
- **FR-5 Status / Update / Stop.** Commands show the local Log Hub status (running version, up/down),
  update it in one action through the same installer path, and stop it. For a running Log Hub that
  is not in the kit's default install folder (dev server, hand-made compose, non-Docker), Update and
  Stop are disabled with "not managed by the extension: update it the way you installed it", while
  the panel, Connect and the Live view keep working.
- **FR-6 Easy update of an existing install.** When a newer Log Hub release exists than the running
  one, the extension says so and offers the one-action update; the update upgrades forward (DB
  migrations run on start) and keeps hooks of older versions working.
- **FR-6a Update safety.** The update confirmation warns that migrations are one-way and does not
  back up by default (a backup is large and most users would never clean it up). It has a
  **Safe update** checkbox: when ticked, the extension first checks free disk space (DB size plus
  the new image; if short it refuses and names the shortfall), then writes a compressed
  `pg_dump -Fc` (via `docker compose exec db`) to `<install>/backups/<old-version>-<timestamp>.dump`,
  showing its path and size. Once the updated server is up and healthy (`GET /health/version`
  answers with the new version) it deletes that backup by itself; if the update fails, the backup
  is kept and its path is shown.
- **FR-6b Image cleanup.** After a successful update the extension removes the previous Log Hub
  app image it replaced (by exact repo:tag / image ID, never a global prune), because most users
  are short of disk space.
- **FR-6c Hook upgrade offer.** After a server update the extension offers a one-click hook
  `upgrade` for each connected open folder whose hook is older than the server's.
- **FR-7 Panel.** A Log Hub panel shows the local Log Hub UI (webview on localhost), plus an
  "Open in browser" action.
- **FR-8 Connect project.** A "Connect project" action connects the current workspace folder to the
  local Log Hub by running `artisyn-hooks-installer` for it against the local server URL. Every
  newly connected folder gets its own new API key (named `vscode-<folder name>`); the extension
  stores no keys itself — the key lives only in that folder's hook config. Re-running Connect on an
  already connected folder keeps the key its hook already holds.
- **FR-9 Several projects at once.** Several workspace folders / VS Code windows can be connected
  and used at the same time against the one local Log Hub; the extension shows which open projects
  are connected.
- **FR-10 Publishing.** The extension is published to the VS Code Marketplace and Open VSX.
- **FR-11 Live telemetry in the Activity Bar.** The extension adds a Log Hub icon to the VS Code
  Activity Bar (its own View Container) with two views: **Live** (this FR) and **Local server &
  projects** (FR-0 … FR-9). The Live view shows the content of the web UI's Live modal (OTEL data
  only: the Home → team / No team → repository → session → agent tree, KPIs and the live session /
  agent figures, as served by `GET /api/v1/otel/live/status` and `GET /api/v1/otel/live`).
  - *One implementation.* The Live view is a webview that loads a new Live-only route of the local
    Log Hub web UI, built from the same components as the Live modal; the extension never
    re-implements the tree, KPIs, charts or their polling. The extension's own code is limited to
    the badge / status bar counters. The Live view signs in with the FR-0 email the same way as the
    FR-7 panel.
  - *Older servers.* A Log Hub without the Live-only route shows in the Live view "Update Log Hub
    to see Live here" with the FR-6 update action; the badge and status bar still work.
  - *Icon states.* The container icon itself is static (VS Code cannot animate or swap it).
    Idle: no badge. Live: a view badge with the live session count and a tooltip
    "Live now: N sessions · M agents · $x", plus a status bar item with an animated codicon and the
    same figures. Not found / not signed in / offline: no badge.
  - *Placeholders.* Before the FR-0 email is set or when no Log Hub is found: "No local Log Hub
    found" with a link to the other view. Nothing live: "Nothing is live right now". Server stops
    answering: the last data stays, greyed, under "offline since hh:mm", and the icon returns to
    idle.
  - *Whose data.* For the badge counters the extension host tells the server who it is: one
    password-less `POST /api/v1/auth/identify` with the FR-0 email (the same call the login page
    makes in `AUTH_MODE=none`), the returned cookie kept in memory and re-sent; on a 401 it simply
    identifies again. No server change.
  - *Polling.* The extension host polls only `GET /api/v1/otel/live/status`, every 10 s (the web
    UI's `LIVE_STATUS_POLL_MS`), only while the window is focused and a Log Hub was detected, paused
    while the server is down; this is an explicit exception to the "no tight polling" rule, which
    covers only the `auth/config` probe. The Live view's own data polling is the web UI's.
  - **View Claude Sessions** opens the FR-7 panel: from a selected repository / session / agent
    node, on that repository's page (`/repos/<repoId>`); with nothing selected, on the current
    workspace folder's repository if it is connected, otherwise on `/main`. Links clicked inside the
    Live view open in the FR-7 panel too.

![FR-11 Activity Bar icon states, side-bar Live view and View Claude Sessions](wireframes/activity-bar-live.svg)

![Log Hub sidebar view and status bar item](wireframes/sidebar-view.svg)

![Install consent dialog, install progress and "Docker is required" message](wireframes/install-consent.svg)

![Log Hub panel webview with Open in browser and update notification](wireframes/panel-webview.svg)

## Non-Functional Requirements

- Transparency: a VS Code user gets from nothing to a connected project and visible logs with a few
  clicks and no manual terminal steps.
- Local only: the extension only talks to a Log Hub on the local machine; its only outbound calls
  are to GitHub Releases and GHCR, for install, update and the latest-release check.
- Nothing is installed or changed without the user's consent.
- Backward compatibility: any server or hook change needed for the extension keeps older hooks and
  older installs working.

## Acceptance Criteria

- [ ]  FR-0: on first use the extension's view asks for the email before anything else, prefilled
  from the VS Code account (or `git config user.email`); the answer is reused afterwards.
- [ ]  FR-1: with Log Hub running locally the extension reports it as found (with its version);
  with it stopped it reports it as not found; Docker presence is reported correctly in both cases.
- [ ]  FR-2: with Log Hub already running, no install is offered and the panel and Connect work
  against the existing instance.
- [ ]  FR-3: on a machine with Docker and no Log Hub, the install is offered, shows folder / ports /
  containers, does nothing on decline, and after consent ends with a running local Log Hub in
  `AUTH_MODE=none`.
- [ ]  FR-4: on a machine without Docker (or with the daemon stopped) the user sees the short
  "Docker is required" message and nothing is installed.
- [ ]  FR-5: Status shows version and state; Stop stops the containers; Update brings the install to
  the latest release.
- [ ]  FR-6: an install of an older release is detected as outdated, the one-action update upgrades
  it, existing data is preserved, and a hook of the previous version still uploads after the update.
- [ ]  FR-6a: with **Safe update** ticked a backup is made before the update and is gone after a
  healthy start; with it unticked no backup is made and the one-way warning was shown.
- [ ]  FR-6b: after a successful update the replaced app image is removed and no other image is
  touched.
- [ ]  FR-6c: after a server update a connected open folder with an older hook gets a one-click
  hook upgrade offer.
- [ ]  FR-7: the panel opens the local Log Hub UI inside VS Code; "Open in browser" opens the same
  URL in the system browser.
- [ ]  FR-8: after "Connect project", a Claude Code session in that workspace appears in the local
  Log Hub.
- [ ]  FR-9: two different projects, opened in two VS Code windows and both connected, upload
  sessions concurrently and both show up in the local Log Hub; the extension lists both as connected.
- [ ]  FR-10: the extension is installable from the VS Code Marketplace and from Open VSX.
- [ ]  FR-3a: a fresh extension install has `LOGHUB_WORKERS=2` and a 1 GiB app memory limit in its
  `.env`; an existing install updated by the new kit keeps no limit; an update that runs a
  post-upgrade backfill finishes without OOM restarts of the app container.
- [ ]  FR-5: for a Log Hub outside the default install folder, Update and Stop are disabled with the
  "not managed by the extension" note, and the panel and Connect still work.
- [ ]  FR-11 live: with a Claude Code session running in a connected project, the icon has a badge
  with the live session count, the status bar item animates, and the Live view lists the session
  with the same figures as the web UI's Live modal.
- [ ]  FR-11 idle: with nothing running there is no badge and the view says "Nothing is live right
  now".
- [ ]  FR-11 unavailable: with no Log Hub found, or the server stopped mid-session, there is no badge
  and the view shows "No local Log Hub found" / last data under "offline since hh:mm".
- [ ]  FR-11 identity: the Live view shows the sessions of the FR-0 email; after a server restart it
  recovers on the next poll without user action.
- [ ]  FR-11 shared code: the Live view is the web UI's Live-only route in a webview, and the
  extension package contains no tree / KPI / chart code; against a server without that route the
  view shows "Update Log Hub to see Live here" and the badge still works.
- [ ]  FR-11 navigation: "View Claude Sessions" opens the panel on the selected node's repository
  page, or on the current folder's repository (or `/main`) with nothing selected.

## Open Questions

None.

## Common sense considerations

- API key in `AUTH_MODE=none`: the extension calls `POST /api/v1/auth/identify` (localhost only),
  then `POST /api/v1/api-keys`, and passes the key to the installer; no server change is needed.
- Running version comes from `GET /health/version` (public, no auth, no `/api/v1` prefix);
  `/api/v1/auth/config` gives presence and auth mode only.
- Latest release comes from GitHub Releases `releases/latest`, checked at most once per 24 h, cached
  and shared across windows; offline or rate-limited means no update prompt and Status shows "latest
  version unknown".
- The local `/api/v1/auth/config` probe runs on activation, on window focus and on user actions —
  no tight polling (the FR-11 live polling is the one stated exception).
- Default local URL is `http://localhost:5003` (as published by the kit); a `logHub.url` setting
  overrides it for detecting an existing instance; a fresh install always uses 5003.
- Something answering on the local port with no valid Log Hub `auth/config` JSON is reported as
  "port 5003 is in use by something else", and no install is offered.
- The install kit is downloaded from `releases/latest/download/`: `install.sh` on Linux / macOS,
  `install.ps1` via `powershell -ExecutionPolicy Bypass -File` on Windows, run non-interactively
  with `INSTALL_DIR` set; `AUTH_MODE=none` comes from the `.env` the kit generates on first
  install, and the extension never edits an existing install's `.env`.
- An install or update succeeds when the script exits with code 0 and
  `GET /health/version` answers (with the new version, for an update); the extension notes
  that post-upgrade background jobs may keep the machine busy for a while.
- The extension supports only `AUTH_MODE=none`; it is a quick local start for a developer. For a
  local instance in any other auth mode it only says "This Log Hub uses sign-in — use it in the
  browser" and offers Open in browser: no panel frame, Live view, badge, Connect, Update or Stop.
  A remote or shared Log Hub is used in the browser.
- "Connect project" runs the installer the local server serves
  (`npx "<url>/static/artisyn-hooks-installer.tgz?v=<hook version>" install --server-url <url> --api-key <key>`) with explicit `--otel-traces` / `--otel-existing` values and no TTY; without
  Node.js / npx it shows a short "Node.js is required" message and changes nothing.
- A folder is "connected" when its effective server URL — `serverUrl` from the gitignored
  `.artisyn/config/log-hub.local.json` if present, else from `.artisyn/config/log-hub.json` —
  equals the local URL (trailing slash ignored); the same rule drives the "already points at another
  Log Hub" check. The hook version for FR-6c is read from the installed plugin under
  `.artisyn/marketplace/plugins/log-hub-hooks/`.
- If a folder's hook already points at another Log Hub, Connect shows that URL and asks before
  switching; re-running Connect on a connected folder refreshes the hook.
- In a multi-root workspace each folder is connected separately; with no folder open, Connect is
  disabled.
- Installer output streams to a "Log Hub" Output channel; a non-zero exit shows one notification
  with the last error line and "Show log"; a half-finished install folder is left in place, never
  deleted.
- Install and update are serialized across windows by a lock in the extension's global storage;
  other windows show "an install/update is already running in another window" and re-detect after.
- Stop and Update ask for confirmation, naming that every connected project uploads to this server;
  other windows pick up the new state on their next probe.
- Update and Stop are disabled for a Log Hub outside the kit's default folder (FR-5).
- FR-11 says whose data to show with one password-less identify call; no server change.
- FR-11 polls at the web UI's intervals, only while focused / visible.
- One API key per connected repository, created on its first Connect; the extension stores none.
- FR-11 Live view is a webview of a new Live-only web UI route sharing the Live modal's code; no
  second implementation in the extension.
- "View Claude Sessions" opens `/repos/<repoId>` for a selected node, else the current folder's
  repository or `/main`.
- The Activity Bar icon is static; live state is a view badge plus an animated status bar item.
- The Log Hub View Container holds two views: Live and Local server & projects.
- FR-3a: app memory limit 1 GiB, no Postgres limit, shown read-only.
- The kit change that carries `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` is part of this task.
- FR-6a backup: `pg_dump -Fc` with a free-space check, deleted after a healthy start.

## Notes

<!-- Append timestamped notes here as work progresses -->
