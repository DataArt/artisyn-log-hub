# VS Code extension

The **Artisyn Log Hub** extension for VS Code runs a Log Hub on your own machine, connects your
project folders to it and shows live Claude Code activity without leaving the editor. It is meant
for one developer on one machine: the Log Hub it installs signs you in by email only
(`AUTH_MODE=none`, see [Authentication modes](authentication-modes.md)) and answers on
`http://localhost:5003` only.

It adds a **Log Hub** icon to the Activity Bar with three views:

- **Live** — the Claude Code sessions and agents running right now in the repositories of this
  window, with what they cost. A click shows one of them in full in an editor tab.
- **Sessions** — the web UI's session list of the repositories of this window, with the same
  controls (by branch, date, user or tag, tag filters). A click opens the session in an editor tab.
- **Servers** — the Log Hub this window works with and its setup steps (your email, the Log Hub
  itself, one row per folder open in this window), each with a check mark when done and one action
  when not; below it the other Log Hubs you added, then **Connect to another Log Hub…**.

The commands are also in the Command Palette under **Log Hub:** (Set email, Status, Install local
Log Hub, Update local Log Hub, Try update local Log Hub, Stop local Log Hub, Open Log Hub panel, Open Log
Hub in browser, Connect project, Upgrade hook, View Claude Sessions, Switch Log Hub).

## What you need

| For | You need |
|---|---|
| Installing, updating and stopping a local Log Hub | **Docker** with **Compose v2** (`docker compose version` works), running. Without it the view shows only "Docker is required". |
| Connecting a folder (Connect, Upgrade hook) | **Node.js** — the same version the hook needs (see [Connecting a repository](connect-repository.md#prerequisites)); Connect runs the hook installer with `npx`. Without it Connect shows "Node.js is required". The folder must be inside a **git** repository. |
| The Live view and the panel | A Log Hub of this release or newer in `AUTH_MODE=none`. |
| Install and Update | Internet access to GitHub Releases (the install kit) and `ghcr.io` (the image). |

## Install the extension

Install **Artisyn Log Hub** from the Extensions view: search for it on the VS Code Marketplace.
Every Log Hub release also carries the extension as a file, `artisyn-log-hub-vscode-<version>.vsix`
(listed in the release's `SHA256SUMS`). Use it in a network without the Marketplace, or in a VS
Code fork that installs from Open VSX (VSCodium, Cursor), where the extension is not published yet:
Extensions view → `…` menu → **Install from VSIX…**, or
`code --install-extension artisyn-log-hub-vscode-<version>.vsix`.

## Step 1 — Your email

The first thing the **Servers** view asks for is the email you use with Log Hub: press **Set your
email**. The box is prefilled from your Microsoft account in VS Code, when that is signed in, or
else from `git config user.email`. Check it and press Enter. **Your email** under Local server
shows it; click it to change it.

The extension uses this email to show your own sessions, to create API keys for your projects and
to sign you in to the panel and the Live view. It keeps the email in VS Code's own storage, never
in a project. To change it later, run **Log Hub: Set email**. Right after the extension is
installed and before an email is set, VS Code shows one hint: "Log Hub is installed. Open the Log
Hub view to set it up for this window."

## Step 2 — Find or install a local Log Hub

The **Log Hub** step under Local server looks for a Log Hub at the address in the setting
`logHub.url` (default `http://localhost:5003`) whenever VS Code starts, when the window gets focus
and when you press **Check again** in the view's title bar. It shows one of:

- **Log Hub is running**, with its version, and **Open Log Hub** under it. If you already run a Log
  Hub, the extension uses it and offers no install.
- **not found**, with **Install Log Hub…** under it.
- **port … is used by something else** — another program answers on that port, so nothing can be
  installed there.

Hover the step for the address, auth mode, latest release, install folder and whether Docker and
Compose v2 are present.

**Install** asks for your consent first and lists exactly what will happen:

- the folder: `~/artisyn-log-hub` (the install kit's default folder);
- the address: `http://localhost:5003`, on `127.0.0.1` only;
- the containers: `artisyn-log-hub` (app) and `artisyn-log-hub-db` (PostgreSQL);
- the version: the latest release, install kit from GitHub Releases, image from `ghcr.io`;
- sign-in: `AUTH_MODE=none` — no password, for this machine only;
- resources: `LOGHUB_WORKERS=2` and a 1 GiB memory limit for the app (`LOGHUB_APP_MEM_LIMIT=1g`
  in `.env`); PostgreSQL is not limited. See [Sizing the server](sizing.md).

Nothing happens if you decline. After you agree, the extension downloads the install kit and runs
it, the same kit [Install the server](install-server.md) describes; its output goes to the
**Log Hub** Output channel. The install succeeds when the new Log Hub answers. If it fails, one
notification shows the last error line with **Show log**; the install folder is never deleted.

Only one install or update runs at a time, across all VS Code windows: the other windows show
"An install/update is already running in another window."

## Update and stop

The extension checks GitHub for the latest release at most once a day. When it is newer than the
running version, the Log Hub step shows **Update to X…** and VS Code shows one notification. If the
check fails, the step's tooltip says "latest version unknown". **Log Hub: Status** shows the
version, whether it is up and the latest release. While the running version is already the latest
release there is nothing to update and no Update row. **Update…** and **Stop…** are also in the
Log Hub step's right-click menu.

**Update** asks first and names every project connected to this Log Hub. Database changes run when
the new version starts and are **one-way**: after the update you cannot go back to the old version.
Tick **Safe update (backup first)** to make a backup before the update:

1. the extension checks that the disk holding the install folder has room for the database copy
   and the new image, and refuses when it does not;
2. it writes a `pg_dump` backup to `~/artisyn-log-hub/backups/<old version>-<time>.dump` and shows
   its path and size;
3. after the new version starts and answers, the backup is deleted. If the update fails, the
   backup is kept and its path is shown.

Without Safe update no backup is made. After a successful update the previous Log Hub image is
removed when no container uses it; no other image is touched.

**Stop** asks first, names the connected projects (they cannot upload while it is stopped) and runs
`docker compose stop`. The containers stay stopped; your data in the install folder is kept. Start
it again with `docker compose start` in the install folder.

Update and Stop are offered only for a Log Hub the extension manages — one in
`~/artisyn-log-hub` whose running container belongs to that folder. For any other Log Hub the step
shows **Installed outside VS Code** and its menu has no Stop.

### Try update of a Log Hub you installed yourself

If that other Log Hub runs in Docker Compose — for example a copy of the kit in another folder, or
your own `docker-compose.yml` — **Installed outside VS Code** says "Try update works" and, when a
newer release exists, a **Try update to X…** row appears. It needs the Compose file to name the Log Hub image (`…/artisyn-log-hub:<tag>`,
any registry) on exactly one `image:` line.

- The confirmation shows the file and the service it will change, and warns that database
  migrations are one-way. **Safe update (backup first)** is there when the Compose project has a
  `db` service; otherwise back up your database yourself first.
- Try update changes only that one line to the latest release (the old file is kept next to it as
  `<file>.vscode-prev`), then runs `docker compose pull` and `docker compose up -d` for that one
  service. Your `.env`, other services and data are not touched.
- It is done when the new version answers. If it does not, the old file is put back and the
  service starts on the old version again; a backup, if made, is kept.

When Try update cannot help, the note says why: the Log Hub does not run in a Docker container on
this machine (for example a development server), was not started with Docker Compose, the container
on its port runs another image, the Compose file cannot be read, or the image is not named on
exactly one line (a variable or `build:`). Update such a Log Hub the way you installed it.

## Step 3 — Connect your projects

Under Local server there is one **Project <folder>** row per folder open in the window:

| State | Meaning | Action |
|---|---|---|
| not connected | No Log Hub hook in this repository yet. | **Connect <folder>** (the row under it) |
| connected | The hook uploads to this Log Hub. | **Reconnect** (right-click) |
| older hook | Connected, but the server has a newer hook. | **Upgrade hook to X** |
| uploads to … | The hook uploads to another Log Hub. | **Connect to this Log Hub…** (asks first) |

The first time, **Connect** opens the panel on Log Hub's **Data Collection Notice** and installs
nothing until you accept it there; then press **Connect now** in the notification, or **Connect**
again.

**Connect** creates an API key named `vscode-<folder>` for your email and runs the hook installer
in the folder's git root, with OTEL traces on and any OTEL setup of your own kept. It is the same
installer as in [Install the hook](../hook/INSTALL_HOOK.md); its output goes to the **Log Hub**
Output channel. Reconnecting a connected folder makes no new key: the installer keeps the one the
folder has. The extension itself stores no key — the installer writes it into the project's
`.artisyn/config/log-hub.local.json`, as usual.

New Claude Code sessions in a connected folder upload to this Log Hub. Several folders and several
VS Code windows can be connected to the same Log Hub at once.

After a Log Hub update, a folder with an older hook shows **Upgrade hook to X**, which runs the
installer's `upgrade` in its git root.

### Several Log Hubs

Servers keeps a list of Log Hubs: the local one and every one you added with **Connect to another
Log Hub…**. Each VS Code window works with one of them, on its own:

- Opening a folder whose hook already uploads to a Log Hub picks that Log Hub for the window.
- A click on another Log Hub in Servers (or **Switch Log Hub…** in the view's "…" menu) switches
  this window to it; VS Code remembers the choice for this folder. Other windows keep theirs.
- To connect a repository to another Log Hub, switch the window to it and press **Connect to this
  Log Hub…** on the project row.
- **Remove from list** (right-click an added Log Hub) drops it and signs VS Code out of it.
- With no folder hook and no choice, the window uses the `logHub.url` setting (default the local
  Log Hub).

**Connect to another Log Hub…** adds a Log Hub at another address and switches this window to it.
On this computer (for example one on port 3000) it works like the local one.

### A Log Hub on another machine

Enter its address, for example `http://10.0.0.5:5003`. Your browser opens that Log Hub's **Sign in to
VS Code** page: sign in as usual and press **Allow**. The browser hands a one-time code back to VS
Code (through a short-lived listener on `127.0.0.1`) and the tab says you can close it; if the
browser cannot reach VS Code, press **Paste a code instead** and paste the code the page shows.

- The sign-in is kept in your OS keychain (VS Code's secret storage), so it survives restarts of VS
  Code and of the server. It is never written to settings, logs or project files.
- Servers then shows **Log Hub at <host>** with **Signed in · <your email>** instead of "Your email";
  Live, Sessions, the panel and Connect work as with the local Log Hub. You need no email setting
  for it.
- The sign-in appears in that Log Hub's **My API Keys** as "VS Code · VS Code on <your computer> · …".
  Revoking it there signs VS Code out at its next check. **Sign out of this Log Hub** (right-click
  the Servers row) revokes it from VS Code.
- Not signed in (or after the sign-in was revoked), Live, Sessions and the panel say so; the panel
  has a **Sign in…** button, and Servers has **Sign in in the browser…**.
- The Log Hub needs a release with VS Code sign-in; with an older one the extension says so and
  offers the browser.
- To go back to the local Log Hub, click **Local server** in Servers.

## The Live view, the Sessions view and the panel

> **Light theme only, for now.** The Sessions view and the Log Hub panel show Log Hub's own pages,
> which have a light theme only. With a dark VS Code theme they stay light. A dark theme that
> follows VS Code is planned.

The **Live** view is a tree of what runs now in the repositories of the folders connected in this
window: each repository, its live sessions and their agents, with what each costs so far. Other
repositories and teams are not listed — the **Open Log Hub in browser** button (globe) in the
view's title bar shows everything the server has. While something is live, the view's icon shows
the number of your live sessions on this Log Hub (the tooltip reads "Live now: N sessions · M
agents · $x") and the status bar shows `Log Hub · Live N · M agents · $x`. The extension asks the
server every 10 seconds, only while the VS Code window has focus (the tree only while it is open).

- A click on a repository, session or agent opens it in the **Log Hub panel**, an editor tab: its
  live figures, charts and details, as in the web UI's Live window but without its tree. **Log Hub:
  Open Log Hub panel** opens the panel on the Home page of the full web UI, signed in as your email.
- The **Sessions** view is the web UI's session list of the repositories of this window (a
  repository picker above it when there are several): group **by branch** (the default), **by
  date**, **by user**, **by tag** or a plain list, filter by tags, and show other users' sessions
  as in the web UI. A click opens the session in the panel without the web UI's left menu and
  session list — the view is the list. The panel shows only that session (no menus to leave it);
  for anything else use **Open this page in browser**.
- **View Claude Sessions** (the Sessions view's "…" menu) opens the panel on the web UI's session
  list of the selected repository, else of the current connected folder's repository, else on the
  Home page.
- **Open this page in browser** (the arrow button in the panel tab's title bar) opens the same page
  in your browser.
- When the Log Hub stops answering, the tree keeps its last rows under "Offline since hh:mm" and
  the panel greys out; Local server says "not found" meanwhile. All come
  back by themselves when the server answers again.
- While a page loads the panel says "Loading Log Hub…". If it does not load, the panel says "Log Hub did not load in this view" with
  **Retry** and **Open in browser** instead of staying blank.

The Live tree (and Sessions alike) says "Set your email in Servers to see Live here" until an email is
set, "No local Log Hub found" until a Log Hub answers, "No project in this window is connected to
Log Hub" until you connect one, "Connected. Sessions show up here once Claude Code runs in this
folder." until the first session there, "Nothing is live in this window's repositories" when
nothing runs there, and "Update Log Hub to see Live here" for a Log Hub older than this release
(the panel then says "This Log Hub is too old to show inside VS Code", with Update and Open in
browser). When even the latest release is not newer than your Log Hub, the tree says "Live here
needs a later Log Hub release" and the panel offers only Open in browser.

## A Log Hub that uses sign-in

If the Log Hub at `logHub.url` uses any auth mode other than `AUTH_MODE=none` (a team server with
passwords or single sign-on), the views say "This Log Hub uses sign-in — use it in the browser",
and **Open in browser** is the only action: no panel, no Live view, no Connect, no Update or Stop.
Connect a project to such a server as [Connecting a repository](connect-repository.md) describes.

## Troubleshooting

- **"Log Hub could not sign you in as …"** in the panel or the Live view — check the
  email under **Servers → Local server** (**Log Hub: Set email**).
- **An install, update or Connect failed** — press **Show log** in the notification, or open the
  **Log Hub** Output channel (View → Output → Log Hub).
- **A Log Hub on another port** — set `logHub.url` to its address. A fresh install always uses
  port 5003.
