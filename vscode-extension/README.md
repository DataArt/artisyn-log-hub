# Artisyn Log Hub for VS Code

See what your Claude Code sessions do and what they cost, without leaving VS Code.
[Artisyn Log Hub](https://dataart.github.io/artisyn-log-hub/) is a self-hosted monitor for AI
coding agents; this extension runs a local Log Hub for you, connects your project folders to it
and shows its live and past sessions next to your code.

![A live Claude Code session in the Log Hub panel](https://raw.githubusercontent.com/DataArt/artisyn-log-hub/main/vscode-extension/media/screenshots/live.png)

## What it adds

A **Log Hub** icon in the Activity Bar with three views:

- **Live**: the Claude Code sessions and agents running now in the repositories of this window,
  with what they cost so far. A click opens one in full in an editor tab: cost, tokens, agents and
  charts, updated as it runs. The status bar counts your live sessions and their cost.
- **Sessions**: the session list of this window's repositories, by branch, date, user or tag. A
  click opens the session: cost, context growth, call tree, tools and more.
- **Servers**: your email, the Log Hub this window works with and one row per folder. Install,
  update or stop a local Log Hub with Docker, and connect a folder to it in one click.

![A past session opened from the Sessions view](https://raw.githubusercontent.com/DataArt/artisyn-log-hub/main/vscode-extension/media/screenshots/session.png)

## More than one Log Hub

Each window works with the Log Hub its folder uploads to, so a work project and a personal one can
use different servers side by side. **Switch Log Hub…** changes it by hand. A Log Hub on another
machine signs VS Code in through your browser; the token is kept in your OS keychain and can be
revoked in Log Hub.

## Requirements

- **Docker** with Compose v2, to install a local Log Hub (not needed for a Log Hub that already
  runs).
- **Node.js** and a **git** repository, to connect a folder (it runs the Log Hub hook installer).
- The panel and the Sessions view show Log Hub's own pages, which are **light theme only** for now;
  a dark theme that follows VS Code is planned.

Older Log Hub releases keep working: what a release does not offer yet shows a notice with
**Open in browser**.

## Links

- [Documentation](https://dataart.github.io/artisyn-log-hub/)
- [Issues](https://github.com/DataArt/artisyn-log-hub/issues)
- [Source](https://github.com/DataArt/artisyn-log-hub/tree/main/vscode-extension)

License: MIT.
