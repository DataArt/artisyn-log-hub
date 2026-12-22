# Changelog

The extension has its own version, independent of the Log Hub version. It works with every Log Hub
release: features a Log Hub does not offer yet show a notice with **Open in browser**.

## 0.0.4

- Renamed to **Log Hub Companion (unofficial)**: an unofficial companion to Artisyn Log Hub, not
  Log Hub itself. The extension id stays `tsyplakov-labs.artisyn-log-hub`, so installs update as
  usual.

## 0.0.3

- The Marketplace page explains how to connect to an existing Log Hub (a local one is optional)
  and what the extension downloads and runs on your machine.

## 0.0.2

- Extension icon and Marketplace listing.
- Published on the VS Code Marketplace with every Log Hub release.

## 0.0.1

First build, shipped as a file with Log Hub 1.7.0.

- **Live** view: the Claude Code sessions and agents running now in the repositories of this
  window, with their cost; a click shows one in full in an editor tab.
- **Sessions** view: the Log Hub session list of this window's repositories (by branch, date, user
  or tag); a click opens the session in an editor tab.
- **Servers** view: your email, the Log Hub this window works with, one row per folder (connect it
  to Log Hub in one click), install, update and stop a local Log Hub with Docker.
- Several Log Hubs: each window works with the one its folder uploads to; switch by hand when
  needed.
- Sign in to a Log Hub on another machine through your browser; the token is kept in the OS
  keychain and can be revoked in Log Hub.
