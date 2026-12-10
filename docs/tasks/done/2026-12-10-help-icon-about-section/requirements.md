---
type: "Task"
title: "Blue Help Icon With ? and About Section in Help"
description: "Make the in-app help icon blue with a question mark and add an \"About\" section to the help."
---

# 2026-12-10: Blue Help Icon With ? and About Section in Help

**Status:** done
**Archived:** 2026-12-10
**Priority:** medium **Type:** feature **Module (s):** client, user-docs **Owner:** denis.tsyplakov
**Created:** 2026-12-10 **Tracker:** GH-231 https://github.com/DataArt/artisyn-log-hub/issues/231
**Tracker:** GH-231 https://github.com/DataArt/artisyn-log-hub/issues/231

## Description

Raw idea (verbatim):

> make help icon blue with ? and add "about" section to help

## Functional Requirements

- FR-1: The top-nav Help button that opens the in-app help shows its icon in blue with a question mark ("?").
- FR-2: The in-app help contains an "About" section.

![Top nav with the blue Help icon and icon style candidates](wireframes/help-icon-topnav.svg)

![Help modal with the new About section](wireframes/help-about-section.svg)

## Acceptance Criteria

- [ ] AC-1 (FR-1): The top-nav Help button (`aria-label="Help"`) shows a blue "?" icon in light and dark mode and stays
  blue on hover and focus; other question-mark icons are unchanged.
- [ ] AC-2 (FR-2): The help menu has a last section "About" with the article "About Log Hub"; opening it shows the
  agreed About content; the help still opens on "Getting started" by default.

## Open Questions

- What exactly should the About section show: the product name and a one-line purpose, the running server version, build
  date and commit (as served by `GET /api/v1/health/version` and shown in the top-nav build tooltip), the hook version,
  the license, a copyright line, links to the in-help "Changelog" and "Third-party components" articles, or some other
  set?

license, version 

- Should About be a static Markdown help article (a new `user-docs/about.md` listed in `user-docs/nav.json`, with no
  live version info), or a dynamic panel rendered by `HelpModal.tsx` that shows the live build info of the running
  server? If dynamic, what should the GitHub Pages site and the Map tree (both built from `nav.json`) show for that
  page?

static

- What should the blue help icon look like: the existing outline question-mark-in-a-circle icon with a blue stroke, a
  filled blue circle with a white "?", or a blue button background? (Options A/B/C in the top-nav wireframe.)

use B - blue one

## Common sense considerations

- Only the top-nav Help button (`MainNav.tsx`) turns blue; the other question-mark icons (home question chips, map
  questions, map tree rows, raw-log unknown-tool icon) and text help links stay unchanged.
- The Help button keeps its accessible name "Help" (scenarios find it by that name).
- The icon uses the Help modal's existing blue family (Tailwind `blue-*`, as on its active menu item), with a lighter
  shade in dark mode; on hover and keyboard focus it stays visibly blue (slightly darker) over the usual ghost-button
  hover background.
- The help still opens on "Getting started" by default (`DEFAULT_HELP_SLUG`); About is reached from the menu.
- About is a new last section "About" in the help menu, with one article titled "About Log Hub", slug `about`.
- About has no online-only links (offline-first); any links point to in-help articles.
- If About shows live version data and the version request fails, each missing value reads "unknown".
- A static About article appears on the GitHub Pages site and in the Map tree like every other `nav.json` article.

## Notes

<!-- Append timestamped notes here as work progresses -->

2026-12-10 — implemented via adlc-lh:implement; checks green.
