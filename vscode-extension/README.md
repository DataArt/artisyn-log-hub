# Log Hub Companion for VS Code (unofficial)

> An unofficial, personally maintained extension for Artisyn Log Hub. It is not an official
> Artisyn Log Hub or DataArt product.

See what your Claude Code sessions do and what they cost, without leaving VS Code.
[Artisyn Log Hub](https://dataart.github.io/artisyn-log-hub/) is a self-hosted monitor for AI
coding agents. The extension is a client: it connects to a Log Hub your team already runs, or
installs a local one for you, connects your project folders to it and shows their live and past
sessions next to your code.

![A live Claude Code session in the Log Hub panel](https://raw.githubusercontent.com/DataArt/artisyn-log-hub/main/vscode-extension/media/screenshots/live.png)

## What it adds

A **Log Hub** icon in the Activity Bar with three views:

- **Live**: the Claude Code sessions and agents running now in the repositories of this window,
  with what they cost so far. A click opens one in full in an editor tab: cost, tokens, agents and
  charts, updated as it runs. The status bar counts your live sessions and their cost.
- **Sessions**: the session list of this window's repositories, by branch, date, user or tag. A
  click opens the session: cost, context growth, call tree, tools and more.
- **Servers**: your email, the Log Hub this window works with and one row per folder. Connect to
  a Log Hub, or install, update or stop a local one with Docker, and connect a folder to it in one
  click.

![A past session opened from the Sessions view](https://raw.githubusercontent.com/DataArt/artisyn-log-hub/main/vscode-extension/media/screenshots/session.png)

## Which Log Hub

The extension needs a Log Hub to work with, but it does not have to run on your machine: a
colleague's machine, a VM on your network or your team's server will do.

### Connect to an existing Log Hub

1. In the **Servers** view click **Connect to another Log Hub…** (or run **Log Hub: Switch Log
   Hub…**) and enter its address, for example `http://10.0.0.2:5003`.
2. Your browser opens that Log Hub's **Sign in to VS Code** page. Sign in the way you usually do
   (password, SSO or email) and click **Allow**.
3. VS Code gets a revocable token: an API key named `VS Code · …`, kept in your OS keychain, so it
   survives a VS Code restart. Revoke it with **Sign out of this Log Hub** in the server's context
   menu, or under **My API Keys** in Log Hub.

Then everything works as with a local Log Hub: Live, Sessions, the panel, and connecting folders
(their hook uploads to that Log Hub).

### Or install a local one

No Log Hub yet? **Install local Log Hub** in the **Servers** view sets one up on your machine with
Docker (see [What it downloads and runs](#what-it-downloads-and-runs)).

### More than one Log Hub

Each window works with the Log Hub its folder uploads to, so a work project and a personal one can
use different servers side by side. **Switch Log Hub…** changes it by hand.

## Requirements

- A Log Hub to connect to, or **Docker** with Compose v2 to install a local one.
- **Node.js** and a **git** repository, to connect a folder (it runs the Log Hub hook installer).
- The panel and the Sessions view show Log Hub's own pages, which are **light theme only** for now;
  a dark theme that follows VS Code is planned.

Older Log Hub releases keep working: what a release does not offer yet shows a notice with
**Open in browser**.

## What it downloads and runs

The extension changes nothing on your machine until you click one of these actions. It sends no
telemetry of its own: apart from the update check below, it talks only to the Log Hub you work
with.

- **Install / Update** a local Log Hub, after a confirmation that names the version and folder:
  - downloads the Log Hub install kit (`install.sh`, or `install.ps1` on Windows) from this
    project's GitHub Releases and runs it;
  - the kit writes `docker-compose.yml` and `.env` to `~/artisyn-log-hub` and starts the Log Hub
    and PostgreSQL containers with Docker Compose, pulling the images from
    `ghcr.io/dataart/artisyn-log-hub`; Log Hub then answers at `http://localhost:5003`;
  - an update can first back up the database to `~/artisyn-log-hub/backups` and afterwards remove
    the previous Log Hub image.
- **Stop** runs `docker compose stop` in that folder; your data stays in it.
- **Connect / Upgrade hook** runs the Log Hub hook installer with `npx`, from the Log Hub you
  connect to, in the folder's git root. It writes the hook and its settings into the repository's
  `.claude/` folder, so new Claude Code sessions there upload to that Log Hub.
- **Checking for updates**: at most once a day the extension asks the GitHub API for the latest
  Log Hub release.

Everything it runs is logged in the **Log Hub** output channel. To remove a local Log Hub, run
`docker compose down` in `~/artisyn-log-hub` and delete the folder.

## Links

- [Documentation](https://dataart.github.io/artisyn-log-hub/)
- [Issues](https://github.com/DataArt/artisyn-log-hub/issues)
- [Source](https://github.com/DataArt/artisyn-log-hub/tree/main/vscode-extension)

License: MIT.
