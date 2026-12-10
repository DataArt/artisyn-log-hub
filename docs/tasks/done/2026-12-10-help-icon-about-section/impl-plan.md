# Implementation Plan: Blue Help Icon With ? and About Section in Help

## TL;DR

- No external surface changes: no API, DB, hook, config or env change; one new user-docs page (`about`) in
  `user-docs/nav.json`.
- Top-nav Help button icon becomes option B — a filled blue circle with a white "?" (light/dark shades, darker on
  hover/focus); only this button changes.
- "About Log Hub" is a **static** Markdown article (`user-docs/about.md`) in a new last help section "About"; it flows
  through the existing `build:help` / site / Map pipeline with no new mechanism.
- Version in a static article: the page explains where the running installation shows its exact version (top-nav build
  label and its tooltip, Admin → System Build tile) instead of baking a number in — rejected: a build-time `{{version}}`
  substitution, because the exact release version is computed in CI from git tags and the same page is published on the
  GitHub Pages site, which is not one installation.

## Reference

- Requirements: [requirements.md](requirements.md) (answers to the open questions are inline there: content = license +
  version; static; icon option B)
-
Wireframes: [help-icon-topnav.svg](wireframes/help-icon-topnav.svg), [help-about-section.svg](wireframes/help-about-section.svg) —
the "This installation" live block in the About wireframe is dropped (static article).

## Architecture decisions

- **About is a regular nav.json page.** Reuses the existing user-docs pipeline (`scripts/user-docs/generate-help.js` →
  `client/public/help/about.md`, `scripts/site/build-site.mjs`, the in-app Map tree), so it is offline, link-checked and
  published on the site like every other article. The "About" section is not added to the site's top-nav
  `SECTION_LABELS` (same as "Changelog").
- **Article content (static):** title `# About Log Hub`; a one-line product purpose; a **Version** section — how
  versions are numbered (release line `X.Y` + patch, see the Changelog) and where this installation shows its exact
  version, build date and commit (top-nav build label + tooltip; admins: Admin → System, Build tile); a **License**
  section — MIT License, `Copyright (c) 2026 DataArt`, with the full MIT text copied from the repo `LICENSE`
  (self-contained, offline-first), and a link to [Third-party components](third-party-components.md) for bundled
  components' licenses; a short **See also** with in-help links to Changelog and Third-party components. No online-only
  link carries a fact the page needs.
- **Icon:** filled blue circle with a white "?" sized like the current `size-4` icon, Tailwind `blue-600` in light /
  `blue-500` in dark, one step darker on hover and keyboard focus; the button stays `variant="ghost"`,
  `aria-label="Help"`. Other `HelpCircle` usages are untouched.

## External surface

- **API:** None.
- **DB:** None.
- **Other:** `user-docs/nav.json` gets a new last section
  `{"section": "About", "articles": [{"slug": "about", "title": "About Log Hub", "description": "<50–160 chars, unique across the site>"}]}` —
  additive; the generated `client/public/help/about.md` and the site page `docs/about.html` appear. Backward compatible:
  existing slugs, `DEFAULT_HELP_SLUG` (`getting-started`) and the Help button's accessible name are unchanged.

## Test coverage plan

- **Scenario (extend existing):** `tests/scenarios/tours/screen-registry.ts` — add `['about', 'About Log Hub']` to
  `HELP_ARTICLES`, so TOUR-09 (`tests/scenarios/tours/tour-09-help-consent.spec.ts`) opens the About article offline
  like every help page and TOUR-10 (`tour-10-registry.spec.ts`) keeps nav.json and the registry in sync. TOUR-09's
  existing step "opens on «Your first session», menu sections in nav.json order" already covers the default article and
  that "About" is the last section.
- **Algorithm / API contract:** none (no algorithm doc touched, no route).
- **Build checks:** `npm run build:help` (link check) and `npm run build:site` pass with the new page; site description
  rules (50–160 chars, unique) hold.
- **Visual check:** Help button in light and dark mode, at rest, hover and keyboard focus; the About article in the Help
  modal.

## Visual/UX notes

- Icon option B from `help-icon-topnav.svg`; the button position and size in the top nav do not change.
- The About menu entry is the last section of the help sidebar, below Changelog (`help-about-section.svg`), with no
  live-data block.

## Implementation Chunks

| # | Chunk                            | Items | Notes |
|---|----------------------------------|-------|-------|
| 1 | Blue Help icon and About article | 5     | —     |

### Chunk 1 — Blue Help icon and About article

Make the top-nav Help icon a blue filled "?" and add the static "About Log Hub" help article.
Where: `client/src/viewer/pages/main/MainNav.tsx`, `user-docs/about.md`, `user-docs/nav.json`,
`tests/scenarios/tours/screen-registry.ts`

- [x] The top-nav Help button (`aria-label="Help"`) shows a filled blue circle with a white "?" in light and dark mode,
  stays visibly blue (slightly darker) on hover and keyboard focus, and still opens the Help modal on "Your first
  session"; no other question-mark icon changed.
- [x] `user-docs/nav.json` ends with section "About" holding one article `about` / "About Log Hub" with a 50–160-char
  unique description, and `user-docs/about.md` exists with the purpose line, Version, License (MIT, copyright line, full
  license text) and See also sections, its in-help links resolving to Changelog and Third-party components.
- [x] `npm run build:help` and `npm run build:site` succeed and produce `client/public/help/about.md` and the site's
  `about` page.
- [x] `HELP_ARTICLES` in `tests/scenarios/tours/screen-registry.ts` has the `about` row and TOUR-09 / TOUR-10 pass
  (`--grep "@TOUR-09|@TOUR-10"`, mode a).
- [x] Visual check done: Help icon in light/dark at rest, hover and focus; About article rendered in the Help modal.
