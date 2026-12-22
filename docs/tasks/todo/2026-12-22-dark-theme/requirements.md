---
type: "Task"
title: "Dark Theme, Following VS Code in the Extension"
description: "A dark theme for the whole web UI with a light / dark / system switch; when framed by the VS Code extension the pages follow the VS Code theme."
---

# 2026-12-22: Dark Theme, Following VS Code in the Extension

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** client, vscode-extension
**Owner:** denis.tsyplakov
**Created:** 2026-12-22
**Tracker:** GH-272 https://github.com/DataArt/artisyn-log-hub/issues/272

## Description

Dark theme for Log Hub, following the VS Code theme when framed by the extension. Today the web UI
is light only (Tailwind `dark:` classes exist in a few components, but nothing switches a `.dark`
class), so in a dark VS Code the Sessions view and the Log Hub panel are a white block. Scope: a
dark theme for the whole web UI with a user switch (light / dark / system), and in VS Code embed
mode the theme follows VS Code (the extension passes the VS Code theme kind to the frame, e.g. an
embed parameter plus a frame message on theme change; a new capability, see
docs/knowledgebase/vscode-extension-api-contract.md). Charts, cost colours, code views and tooltips
must stay readable. Once done, drop the "Light theme only" note in user-docs/vscode-extension.md
and the Light Modern setting of the @S-VSC-01 test VS Code.

## Functional Requirements

- FR-1: The web UI has a dark theme covering every page, modal, chart, code view and tooltip.
- FR-2: A user switch chooses light, dark or system (follows the OS); the choice is kept per user
  across reloads.
- FR-3: In VS Code embed mode the framed pages (panel, Sessions view, Live) follow the VS Code
  theme kind (light, dark, high contrast), at load and when the user changes the VS Code theme,
  without a reload; the user switch does not apply there.
- FR-4: The server announces the feature with a new capability (and the next VS Code API version);
  an extension facing an older server keeps working, the pages just stay light.
- FR-5: When done, the "Light theme only" note leaves `user-docs/vscode-extension.md` and the
  `@S-VSC-01` test VS Code no longer forces `Default Light Modern`.

## Acceptance Criteria

- [ ] FR-1: every screen of the registry tour renders readable in dark (no white blocks, no
  low-contrast text), cost colours and chart series stay distinguishable.
- [ ] FR-2: switching to dark, reloading, and signing in again keeps dark; "system" follows the OS
  setting.
- [ ] FR-3: in a dark VS Code the panel and the Sessions view are dark; switching VS Code to light
  turns them light without reopening the panel.
- [ ] FR-4: the capability is in `/health/version`, the contract article and
  `node scripts/check-vscode-api.js` agree; against a server without it the extension frames light
  pages with no error.
- [ ] FR-5: the note and the test setting are gone; `@S-VSC-01` passes in a dark VS Code.

## Notes

<!-- Append timestamped notes here as work progresses -->
