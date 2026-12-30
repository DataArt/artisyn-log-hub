---
type: "Architecture Guide"
title: "Client Component Hierarchy"
description: "React SPA routing, layout, provider hierarchy, major page components, the All views map route and Ctrl+K door, per-user browser storage keys, cross-component window events, location.state tab seeding, data-fetching patterns, and embed mode (embed=vscode&as=<email>, the X-LogHub-Identify-As fetch wrapper, frame messages) with the bare #/embed/live page the VS Code extension frames."
tags:
  - client
  - routing
generated: { by: "claude-code", at: "2026-12-29T22:40:00+04:00" }
---

# Client Component Hierarchy

React/Vite SPA at `client/src/`. Entry point: `client/src/main.tsx`.

---

## Top-level bootstrap (`main.tsx`)

```
QueryClientProvider (react-query)
  AuthProvider          — provides UserProfile via useAuth()
    RouterProvider      — react-router-dom createHashRouter
      Bootstrap         — calls fetchMe(), prefetches the consent queries, shows spinner
        AuthGuard       — redirects unauthenticated users to /login
          AppLayout     — consent gate: notice screen OR AuthedApp
            AuthedApp   — wraps AppShell around route pages; runs the new-user nudge
              AdminGuard — wraps admin-only routes; redirects non-admins to /main
```

`Bootstrap` resolves auth state before rendering routes. `AuthGuard` redirects to `/login` (with saved `from` location; a single sign-on leaves the app, so its buttons keep that page in `sessionStorage` and the index route opens it, `viewer/lib/sso-return.ts`) — except in embed mode, where it shows `EmbedSignInFailed` instead (see [Embed mode and `/embed/live`](#embed-mode-and-embedlive)). `AdminGuard` redirects non-admins to `/main`.

Before any of this, the first statement of `main.tsx` is `installEmbedMode()` (`viewer/lib/embed-mode.ts`), which reads the embed hash parameters once and, with an identity hint, wraps `window.fetch`.

### Embed mode and `/embed/live`

The Log Hub VS Code extension frames the SPA in a webview with `embed=vscode&as=<email>` in the hash
query (`#/embed/live?embed=vscode&as=a@b.c`, or `#/<any route>?embed=vscode&as=…` in its panel).
Contract and extension side: [vscode-extension.md](vscode-extension.md#frames-live-and-the-embed-contract).

- **Boot.** `installEmbedMode()` reads both parameters once (`parseEmbedParams`) and keeps them for
  the life of the page: in-app navigation drops them from the URL, embed mode stays
  (`isEmbedMode()`, `embedParams()`). Without `embed=vscode` nothing changes.
- **Identity.** With `as=<email>`, every same-origin `fetch` carries `X-LogHub-Identify-As: <email>`
  (the server's Mode 1 hint, [authorization § identity hint](authorization-and-authentificaiton.md#mode-1-identity-hint-x-loghub-identify-as)),
  because the session cookie never sticks in the frame.
- **Token (FR-12).** With `auth=bearer` instead of `as` (VS Code signed in to a Log Hub on
  another machine) the frame posts `auth-request` to its parent and every same-origin `fetch`
  waits (at most `BEARER_WAIT_MS`, 15 s) for the parent's `{source: 'loghub-host', type: 'auth',
  token}`, accepted only from `window.parent`, then carries `Authorization: Bearer <token>`.
  The token is never in the URL.
- **`panes=0`** in a route's query (embed mode only, `embedPanesHidden`): `AppShell` drops the
  top nav and the left nav, `RepositoryView` the repository header and its tab bar (`PageTabs`
  `hideBar`), and `RepositorySessionsPanel` the session list column — the extension lists sessions
  in its own Sessions view and frames one session, which fills the panel from its own header down.
  The page is a dead end (`useEmbedPanesLock` in `AppShell`): the first `panes=0` URL of a frame
  locks its pathname; a navigation to another pathname, or one that drops `panes=0`, is replaced
  by the last allowed URL. In-page changes (session tabs, another `?session=`) stay free; anything
  else is opened in the browser from the panel's title bar.
- **Sign-in failure.** A 401 from `/auth/me` in embed mode does not navigate to `/login`:
  `AuthGuard` renders `EmbedSignInFailed` (`viewer/components/EmbedSignInFailed.tsx`, "Log Hub could
  not sign you in as … — check the email in Servers"). `MainNav` hides "Edit email" and
  logout in embed mode and shows only the email.
- **`#/vscode/authorize`** (`ROUTE.vscodeAuthorize`, `'auth'`, outside every layout, Auth chunk):
  `VscodeAuthorizePage` asks the signed-in user to allow VS Code (`client`, `challenge`,
  `redirect`, `state` from the query), gets a code (`issueVscodeCode`) and sends the browser to
  the extension's redirect, or shows the code for `urn:loghub:paste`. A login on the way keeps the
  query: `LoginPage` returns to `from.pathname + from.search`. The page checks `redirect` with the
  client twin of the server's allow-list and refuses to run inside a frame: a foreign redirect or a
  frame shows `vscode-authorize-invalid` with neither Allow nor Cancel (Cancel navigates without
  asking the server, so it would be an open redirect). The paste screen warns never to send the code.
- **`#/embed/live`** (`ROUTE.embedLive`, `ROUTE_ACCESS` `'auth'`, screen-registry row) renders inside
  `EmbedLayout`: the same consent and disclosure gates as `AppLayout`, but no `AppShell` — no top
  nav, no left nav. `EmbedLivePage` (`viewer/live/EmbedLivePage.tsx`) renders `LiveWorkspace` —
  the Live modal's tree, KPIs, details and polling, shared with `LiveModal` — without the Dialog.
  It fills the frame and stacks the tree above the details below `LIVE_EMBED_STACK_WIDTH_PX`.
  Its empty state is the workspace's own "Nothing is live right now". With `tree=0`
  (`EMBED_LIVE_TREE_PARAM`; `#/embed/live?live=<key>&tree=0`) `LiveWorkspace` gets `hideTree`: no
  tree pane and no tree splitter, only the node's view and details at full width. The extension
  uses that for a node clicked in its native Live tree, in its editor panel.
- **`#/embed/sessions`** (`ROUTE.embedSessions`, `'auth'`, screen-registry row `embed.sessions`)
  renders `EmbedSessionsPage` (`viewer/pages/repository/EmbedSessionsPage.tsx`, lazy through
  `repository-tabs-lazy-group.ts`) inside `EmbedLayout`: the web `SessionListPanel` of one repository
  (`?repo=<id>&name=<label>`, repeated per repository; a select picks one when there are several)
  with its own view modes, tag filters and prefs. A click posts `{type: 'open', path:
  '/repos/<id>?session=<sid>&panes=0'}` (`embedSessionPath`); picking a repository posts
  `{type: 'selection', repoId}`. The VS Code extension's Sessions view frames it.
- **Frame → parent messages** (`postEmbedMessage`, a no-op outside embed mode or a frame):
  `window.parent.postMessage({source: 'loghub', type, …}, '*')`, paths and ids only. On
  `/embed/live` a link click (`useOpenLiveTarget` in `viewer/live/live-links.ts`) posts
  `{type: 'open', path}` (with `panes=0` added, so the target opens alone) instead of navigating; a change of the selected node posts
  `{type: 'selection', repoId}` (`null` for home, a team or a node without a repository). Every
  other route — the extension's panel — keeps normal in-app navigation. On every route `main.tsx`
  posts `{type: 'ready'}` once after the first render, so the extension can tell a booted page
  from a blank frame.
- Scenario: `@S-OTEL-02` (`#/embed/live?embed=vscode` renders without the top nav and shows the
  empty state).

### The data-collection consent gate

`AppLayout` calls `useDataCollectionConsent()` and, while it returns `'required'`, renders `<DataCollectionConsentScreen />` **instead of** `<AppShell><Outlet /></AppShell>` — it replaces the app rather than overlaying it. Consequences worth knowing:

- No top nav, no left nav and no page content exist behind the notice, and none of the shell's data queries fire. "Not bypassable by navigating directly to another route" is therefore structural, not behavioural — a deep link to `/#/api-keys` renders the same screen.
- The gate sits inside `AuthGuard`, so it never appears on `/login` or `/signup`.
- `Bootstrap` prefetches `['user-settings']`, `['consent-notice']` and `['retention-days']` (all defined once in `viewer/lib/consent-queries.ts`, all `staleTime: Infinity`) before flipping its status to `ok`. The gate therefore decides from cache at first paint: no second spinner, and no flash of the app for a user who has not accepted — nor of the notice for one who has.
- The accepted branch renders `AuthedApp`, a separate component purely so `useNewUserNudge()` is never called conditionally. That hook sends a user with zero repos and zero teams to `/#/api-keys` once per browser session.
- Acceptance is stored as one `user_settings` row (`dataCollectionNotice`) holding the hash of the notice text accepted; editing `user-docs/data-collection-notice.md` (copied byte-for-byte to the generated `client/public/help/data-collection-notice.md`) re-asks every user exactly once. `tests/e2e/global.setup.ts` writes that row for all five storageState roles — without it every existing spec would sit behind the notice.

---

## Hash-based routing (react-router-dom `createHashRouter`)

Routing uses `react-router-dom`'s `createHashRouter`. Path helpers are in `viewer/hooks/useHashRoute.ts` (`routes` object). Navigation uses `useNavigate()` from react-router-dom; in-page URL state uses `useSearchParams()`. No custom `parseHash()` exists.

| Hash pattern | Page component |
|---|---|
| `#/login` | `LoginPage` |
| `#/signup` | `SignupPage` |
| `#/forgot-password` | `ForgotPasswordPage` (public) |
| `#/reset-password` | `ResetPasswordPage` (public) |
| `#/confirm-email` | `ConfirmEmailPage` (public) |
| `#/api-reference` | `ApiReferencePage` (public, outside `Bootstrap`) |
| `#/main` | `MainPage` (Home) |
| `#/map` | `MapPage` (All views map; `teamId`, `repoId`, `session` prefill the context rail, `q` is the filter) |
| `#/teams` | `TeamsPage` |
| `#/teams/:teamId` | `TeamDetailPage` |
| `#/repos/:repoId` | `RepositoryView` |
| `#/teams/:teamId/repos/:repoId` | `RepositoryView` |
| `#/repos/:repoId/hook-state` | `HookStatePage` |
| `#/api-keys` | `ApiKeysPage` |
| `#/admin` | `AdminPage` (admin only — `AdminGuard` redirects non-admins to `/main`) |
| `#/embed/live` | `EmbedLivePage` — the bare Live page the VS Code extension frames; under `AuthGuard` but in `EmbedLayout` (no `AppShell`), see [Embed mode and `/embed/live`](#embed-mode-and-embedlive) |
| `#/embed/sessions` | `EmbedSessionsPage` — the bare session list the VS Code extension's Sessions view frames; under `AuthGuard` in `EmbedLayout` |

> Any unmatched route redirects to `/main`. `RepositoryView` reads `repoId` and optional `teamId` via `useParams()`, not props.

Every route except `RepositoryView` loads lazily; see [Code splitting](#code-splitting).

---

## Code splitting

The client bundle is split into a small, fixed set of lazily loaded chunks, each one a `React.lazy()` boundary
placed where its code is first needed. The budget is about 8 dynamically loaded chunks and never more than 10:
related small pages are grouped into one chunk instead of lazy-loading each file.

There are 10 distinct `import()` targets: 3 route chunks (Auth, Workspace, Admin), the Help chunk, the
repository-tabs chunk, the Reports chunk, the session-tabs chunk, and the three shell parser chunks
(`browser-parser` for Bash, `powershell-browser-parser` for PowerShell, and the `web-tree-sitter`
runtime both load). A new page or tab joins an existing barrel instead of adding an
`import()`.

**Route chunks** (`client/src/main.tsx`). Every route in the table above except `RepositoryView` is
`React.lazy()`-loaded and wrapped in `<Suspense fallback={<LazyFallback fullScreen />}>` by a local
`withSuspense()` helper:

| Chunk | Contents | How it is grouped |
|---|---|---|
| Auth | `LoginPage`, `SignupPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `ConfirmEmailPage`, `VscodeAuthorizePage`, `ApiReferencePage` | barrel `viewer/pages/auth-lazy-group.ts` |
| Workspace | `MainPage`, `TeamsPage`, `TeamDetailPage`, `ApiKeysPage`, `MapPage`, `HookStatePage` | barrel `viewer/pages/workspace-lazy-group.ts` |
| Admin | `AdminPage` and its tabs | own `import()` |

Grouping uses barrel files because Rollup merges dynamic-import targets only when they share the same
`import()` specifier. One `import()` per page file would produce one tiny chunk per page.

**In-page chunks.** The heavy tabs are boundaries inside their host page, each `lazy()` in its own
`<Suspense fallback={<LazyFallback />}>` (not full-screen, so it fills the tab content area), and grouped
into two barrels:

| Chunk | Contents | Barrel |
|---|---|---|
| Repository tabs | `RepositoryAnalytics`, `RepoToolsTab`, `RepoOkfTab`, `RepoOtelTab` (`RepositoryTeamWideTabs`; `RepoToolsTab` is also the session Tools/MCP tab), `SpendTab` (repository and team Spend tab; no own chunk), `LiveModal` (the OTEL Live view, lazy in `LiveNavItem` — it shares the OTEL chart code and Recharts, so no own chunk) and `EmbedLivePage` (the `#/embed/live` route, lazy in `main.tsx`; same reason) | `pages/repository/repository-tabs-lazy-group.ts` |
| Reports | `ReportsPanel` — kept apart because it carries the PDF and zip export libraries (~1.4 MB), which the light tabs above must not download | own `import()` in `RepositoryTeamWideTabs` |
| Session tabs | `SessionChartsTab`, `SessionChangeSurfaceTab`, `SessionHarnessUsageTab`, `SessionOkfTab`, `SessionSysctxAnatomyTab`, `SessionOtelTab`, `SessionBashTab` (`SessionTabContent`, through `session-lazy-tabs.ts`) | `pages/repository/session-tabs-lazy-group.ts` |

The code is fetched when the first tab of a group opens; the other tabs of that group then open with no
further request. Shared heavy dependencies (recharts and the like) are split out by Rollup on its own.

**Shell parser chunks.** The shell command view's tree-sitter parsers are loaded per shell, each through its
own `import()` from `useBashView`, never with the main bundle:

| Entry | Loads | When |
|---|---|---|
| `client/src/viewer/lib/bash-view/browser-parser.ts` | `tree-sitter-bash` grammar ~1.36 MB WASM | the first time a Bash call is shown |
| `client/src/viewer/lib/bash-view/powershell-browser-parser.ts` | `tree-sitter-powershell` grammar ~1.1 MB WASM (+ its `highlights.scm` as `?raw`) | the first time a PowerShell call is shown |
| `web-tree-sitter` runtime (`bash-parser.ts` `loadTreeSitterParser`) | runtime ~210 KB WASM, `Parser.init` once per page | with the first of the two above |

"Shown" means the Logs modal, the Context Growth step modal or the Shell tab; the Shell tab loads only the
parsers of the shells its rows use, so a Bash-only session never requests `tree-sitter-powershell-<hash>.wasm`.
The `.wasm` files are Vite `?url` assets; `vite.config.ts` excludes `web-tree-sitter` from `optimizeDeps`. The
Shell tab's count in the tab bar needs no WASM (`collectBashCalls` is pure).

**Help chunk.** `HelpModal` (with `react-markdown` and `remark-gfm`) is lazy in `MainNav.tsx`, but it is
mounted only after `helpLoaded` flips true on the first click. `helpOpen` and `helpLoaded` are separate flags so
that closing the modal does not unmount it and cut off the exit animation, and re-opening does not refetch. Its
`Suspense fallback` is `null`, because there is no visible chrome yet to show a spinner in.

### Rejected alternatives

- A hand-rolled `manualChunks` vendor split is not used, because Rollup already splits out and dedupes shared
  dependencies across `import()` boundaries once those boundaries exist. The heavy code (recharts, the PDF and
  zip export libraries, the session charts) sits behind the route and tab boundaries above, so a user who only
  opens `/main` or the Admin panel does not download it.
- One lazy chunk per page file is not used, because it multiplies small requests without deferring more code.

---

## AppShell layout (authenticated app shell)

Used by all authenticated routes.

```
AppShell
  MainNav                     — top bar: logo, title, Home, All views, Help, NotificationBell, user email / account menu
  AppLeftNav                  — collapsible, resizable left sidebar (default 320px)
    TeamNavItem[]             — collapsible team rows; fetches team repos on expand
    [My Repos section]        — flat list of user's own repos
    [API Keys link]
  <page content>              — flex-1 area, route-dependent
```

### `MainNav`
Top bar: app title, "Home" button on the left next to the title (`nav-home`, navigates to `routes.main`; `aria-current="page"` + `bg-accent` while on Home), then `LiveNavItem` (the OTEL "Live" button with a red dot while something is live; see § "The `live` param" below), then right-aligned `AccessModeBadge` (team routes only), "All views" button (`nav-all-views`, light tooltip "All views (Ctrl+K)"), Help button (`HelpCircle` icon — opens `HelpModal`), `NotificationBell`, then, under `AUTH_MODE=none`, user email from `useAuth()` plus an "Edit email" button (calls `logout()` API then redirects to `#/login`); in every other mode the `UserMenu` account menu (Log out, Change password, Delete account).

### The All views map and its doors (`/map`, Ctrl+K)
`MapPage` (`pages/map/`, in the Workspace chunk) is the tree of every view; its model is the pure `nav-tree.ts` (`buildNavTree`, `matchNavFilter`) plus `nav-questions.ts` (`NAV_QUESTIONS`, shared with Home). Two doors open it, both through `useOpenAllViews()` in `hooks/useAllViewsShortcut.ts`:

- the `MainNav` "All views" button, and
- **Ctrl/Cmd+K**: `useAllViewsShortcut()`, mounted once in `AppShell`, adds a capture-phase `window` keydown listener for `(ctrlKey||metaKey) && !altKey && !shiftKey && key 'k'`. It calls `preventDefault()` (suppressing the browser's own Ctrl+K) and works inside text inputs too. No other key is handled.

A door calls `navigate(routes.map(mapParamsFromLocation(pathname, search)), { state: { from: pathname + search } })`, so the rail is prefilled with the current route's team / repository / session. On `/map` it does not navigate; it dispatches `MAP_FOCUS_FILTER_EVENT` (`'loghub:map-focus-filter'`) and the map focuses its filter. Esc on an empty filter or "Back" calls `navigate(-1)` when `state.from` is set (`isMapOpenState`), else goes to `routes.main`. The `q` param is synced with `setSearchParams(…, { replace: true })`.

### `AppLeftNav`
Left sidebar, collapsible and resizable; `AppShell` owns its width. A toggle button above the nav collapses
it to a 48px icon rail and expands it again. While expanded, the drag handle on its right border resizes it between
150px and 80% of the viewport (default 320px, `useDraggableWidth`). Both states persist in `localStorage`
(`artisyn:leftNavCollapsed`, `artisyn:leftNavWidth`), and the stored width is clamped to 80% of the current
viewport on render. Sections:
- **Teams** — lists teams from `GET /api/v1/teams`. Each team is a `TeamNavItem` that expands to show repos (fetched lazily from `GET /api/v1/teams/:id/repositories`). Navigates to `#/teams/:id/repos/:rid`.
- **My Repos** — repos from `GET /api/v1/repositories`. Navigates to `#/repos/:id`.
- **API Keys** link.
- **Installed Hooks** — collapsible section below the API Keys link, gated by `useQuery(['api-keys'])` (hidden until the user has >=1 API key). Rows from `useQuery(['hook-repos'])` → `GET /api/v1/repositories/hooks`; orange row/dot + "N issue(s)" when `issueCount > 0`, green dot + "OK" otherwise. Navigates to `#/repos/:id/hook-state` (`HookStatePage`).

Active item is highlighted. Scrolls active item into view on route change.

---

## Page components

Which folder and file holds each page: [`client-component-map.md`](client-component-map.md). This
section covers only the page-level behaviour that the files do not make obvious.

### `RepositoryView` (`pages/repository/RepositoryView.tsx`)
Reads `repoId` and optional `teamId` from `useParams()`; no props. A thin shell: URL-derived state is in
`useRepositoryViewState.ts`, every query of the page in `useRepositoryData.ts` (query keys
`['repo-sessions' | 'repo-summary' | 'repo-contexts', repoId, teamId]`,
`['session-logs', repoId, sessionId, teamId]`, …). Main tabs (`mtab`, `REPO_MAIN_TABS`): Sessions,
Analytics, Spend, Reports, Tools/MCP, OKF, OTEL, Settings; all but Sessions and Spend only where
`canSeeTeamWideTabs` allows.

**Spend tab** (`mtab=spend`) — its `PageTabsContent` is rendered **outside** `RepositoryTeamWideTabs` and
its registry row has no `visible` predicate, so a plain member of a restricted team reaches it (the server
answers with an own-spend `restricted` view; see [budgets.md](budgets.md)). The tab fallback keeps
`spend` like `sessions` when `canSeeTeamWideTabs` is false. URL params (`useSpendUrlState.ts`):
`sp=day|week|month` (default `month`, dropped from the URL) and `so=<offset ≤ 0>` (default 0, clamped to
`[-400, 0]`); a period change resets `so`. Writes use `{ replace: true }`. The same params drive the
team Spend tab. Settings › Budgets is `stab=budgets`; a budget notice opens
`#/repos/:id?mtab=spend&sp=…&so=…`, its team-repo variant, or `#/teams/:id?ttab=spend&…`
(`budgetNoticePath` in `pages/budgets/budget-format.ts`).

**Sessions tab** — session list on the left, `SessionDetailPane` on the right.

- **Session tabs** come from the tab registry (`tab-ids.ts` `TAB_REGISTRY` / `SESSION_TABS`): labels,
  groups (Overview · Transcript · Cost & context · Effects, also the "More ▾" section order) and
  visibility live there, not in the pane. The chart views are plain session tabs (`CHART_TABS`);
  `tab=charts` is a legacy alias the pane redirects to the last chart shown (`charts-sub-tab`, else
  `dashboard`). Heavy tabs load lazily (see [Code splitting](#code-splitting)).
- **Lens** (`lens=` URL param, `session-lenses.ts`, DD-7): the `SessionLensSwitcher` "View" select at the start of the tab row picks `what-happened` / `cost` / `harness` / `failed-tool` / `all`. The bar always has one row (`SessionLensRow`): the lens's promoted tabs (`all` = every visible tab), the out-of-lens active tab after a divider, and every other tab in "More ▾" under its group heading. There is no group row and no sub-tab bar. Effective lens = valid `lens=` → the per-user `session-lens` storage item → `cost`. A lens switch writes `lens` and the lens's default tab in one `replace` (`switchLens`) and stores `session-lens`; every other tab change (`setSessionTab`) leaves `lens` alone. Loading never writes a lens or a tab: no `tab=` opens Summary under every lens, an explicit `tab=` always wins. `lens` survives session switches and is dropped with `tab` when leaving the Sessions tab or closing the session.
- Tab-specific behaviour is in each tab's own article (index in [`client-component-map.md`](client-component-map.md#pagesrepositorysession-log)).

### `HookStatePage` (`pages/hook-state/HookStatePage.tsx`)
Standalone page (not a `RepositoryView` tab). Reads `repoId` via `useParams()`. `useQuery(['hook-state', repoId])` → `fetchHookState`. Renders, in order: header (repo URL) with a manual refresh button; `HookStatusCard` (orange/green status summary — installed vs. latest version, last activity, "Copy upgrade cmd" button); Recommendations card; Non-uploadable logs table; Errors & warnings list; a dark monospace hook-log-tail `<pre>` block (intentional dark-surface exception — see `ui-principles.md`). 404/403 responses render "not reported yet" / "No access" via `PageState`.

### `TeamDetailPage` and `ApiKeysPage`
`TEAM_TABS`: Members, Repositories, Invitations, Spend (every member) and, with team-wide access
(`canSeeOtel`), OTEL and Settings (the team Budgets section). The team tab is URL-backed: `ttab=<TeamTab>`
(`useTeamTabState` in `TeamDetailPage.tsx`), else the `location.state` seed, else `members`; a seed is
written into `ttab` once with `replace`, so the tab survives a refresh, and the default tab is dropped from
the URL. The team Spend tab uses the same `sp` / `so` params as the repository one.
`API_KEYS_TABS` (Install, API Keys, Access Tokens) are URL-backed: `tab=<ApiKeysTab>`, the default tab
(Install) is left out. **`#/api-keys?tab=access-tokens` and `#/api-reference` are linked from installed
hooks, which can be old: never rename or remove them.** The Access Tokens tab (`AccessTokensTab.tsx`)
lists, creates and revokes the user's personal access tokens; while tokens are off for the server or the
user it hides the form and shows the tokens as rejected. The page, not the tab, holds a new token's value,
so switching tabs does not lose it.

### `ApiReferencePage` (`pages/api-reference/ApiReferencePage.tsx`)
`#/api-reference`, the reference of the public API. The route sits outside `Bootstrap`, so it needs no
user and calls no API: it only fetches the generated static file `/openapi/v1.json`
(`scripts/openapi/`). Reading of the document (`$ref`, type labels, field tree, search, `curl` line) is
in the pure `openapi-schema.ts`; the tree opens one level at a time, so recursive types are safe.

### `AdminPage` (`pages/admin/AdminPage.tsx`)
Admin-only panel; tabs from `visibleTabs('admin', { isAdmin, m2mConfigured, profilingEnabled })` (`ADMIN_TABS`), URL-backed via `useAdminTabState`. The M2M tab (`AdminM2mTab`: switch, token ids, actions, `M2mLogTable`) exists only when `GET /api/v1/admin/m2m` answers `configured: true` (`useM2mAdminState`, also read by the All views map); without a token `?tab=m2m` opens the default tab. The Profiling tab (`AdminProfilingTab`: findings with an expandable example) follows the same pattern: it exists only while `GET /api/v1/admin/profiling` answers `enabled: true` (`useProfilingState`). The Access Tokens tab (`tabs/access-tokens/`) switches between two views (URL param `view`): Tokens (`PatSettingsCard`: server switch and maximum lifetime; `PatTokenList`: all users' tokens, paged by the server) and Usage (`PatUsageView`: requests per hour and totals for all, one user or one token); the per-user "PATs allowed" switch is on the Users tab. The Repos / Teams / Users tabs use `AdminDataTable` (TanStack Table): client-side sort, a debounced 300 ms filter on the name / URL / email column. System Info: [`system-info-and-cluster.md`](system-info-and-cluster.md).

**Route guard** (`AdminGuard` in `main.tsx`): redirects to `/main` if `user.role !== 'admin'`; placed inside `AppLayout` before the `*` catch-all. `AppLeftNav` shows the `ShieldCheck` "Admin Panel" link only to admins.

### `MainPage`
Home: repository entries, questions, Needs attention, This week, Pinned and Recent widgets (`pages/main/home/`); Get started when the viewer has no repositories and no teams.

---

## Shared UI components

### `HelpModal` (`help/HelpModal.tsx`)
Opened from the Help button in `MainNav`, `React.lazy()`-loaded, its own chunk (see [Code splitting](#code-splitting)). The left nav is the repo-root `user-docs/nav.json` (imported through the `@loghub/user-docs` alias as `helpNav`), the shared page set of the in-app help and the site — see [user-docs-and-site.md](user-docs-and-site.md). The right pane fetches `/help/<slug>.md` at runtime — files **generated** from `user-docs/` into `client/public/help/` (gitignored, never edit them) — and renders it with `ReactMarkdown` + `remark-gfm`, `rehype-slug` giving every heading a GitHub-style id. Default article: `DEFAULT_HELP_SLUG = 'getting-started'`.

Links go through `help/HelpMarkdownLink.tsx` (parsing: the pure `parseHelpHref` in `help/help-links.ts`): `#anchor` scrolls inside the pane (missing id → no-op); `<slug>.md[#anchor]` with a known slug switches the article and then scrolls to the anchor or the top; `#/route` (e.g. `#/api-reference`) opens that page of the app in a new tab (only in the app: the published site shows such a link as plain text); an unknown slug only logs `console.warn('[help] unknown help page: …')`; `http(s):` / `mailto:` open in a new tab with a trailing ` ↗`.

---

## Contexts and models

`AuthContext` (`context/AuthContext.tsx`) provides `user: UserProfile | null` and `setUser` through
`useAuth()`; it is the only React context. `src/models/` holds type-only mirrors of API response
shapes, one file per area; server code never imports them.

---

## Key patterns

**API fetching** — all API calls go through `src/viewer/api.ts`. The internal `apiFetch` wrapper redirects to `#/login` on 401. All data is cached via react-query (`useQuery` / `useMutation`).

The lists `['my-repos']`, `['teams']` and `['team-repos', id]` are shared by the left navigation and the pages. A component that mounts after the navigation gives its query `staleTime: LATE_LIST_STALE_MS` (5 s, `viewer/lib/list-stale-time.ts`), the Teams page `TEAMS_PAGE_STALE_MS` (1 s: opening it must find out about a logout in another tab), so a page load sends each request once. `AppLeftNav`, the new-user check of the app shell and the `QueryClient` defaults have none. A mutation that changes one of these lists must invalidate its key, otherwise the change can stay hidden for 5 s.

**Tab navigation** — `RepositoryView`, `AdminPage`, `ApiKeysPage` and `TeamDetailPage` (`ttab`) use URL-backed tab state via `useSearchParams()` (see `useRepositoryViewState.ts`, `useAdminTabState.ts` and `useTeamTabState` in `TeamDetailPage.tsx`) so the active tab is bookmarkable/shareable and survives refresh.

### `location.state` tab seeding
Team tabs have a URL param (`ttab`), but a `teamTab` router state still works: `navigate(path, { state: { teamTab } })` (an All views map leaf, the Live view). `TeamDetailPage` (`stateTeamTab`) accepts a valid `TEAM_TABS` id and copies it into `ttab` (see [TeamDetailPage](#teamdetailpage-and-apikeyspage)). No other page is seeded this way; the API keys page is linked with `routes.apiKeysTab(tab)`.

### Per-user browser storage keys
`lib/user-storage.ts` (`readUserItem` / `writeUserItem` / `removeUserItem`, every access in try/catch, a parse failure reads as `undefined`) stores per-user items in `localStorage` under `artisyn:<userId>:<name>`; the user id is `useAuth().user.id`, and without a user nothing is read or written.

| Name | Value | Written by |
|---|---|---|
| `session-lens` | last picked lens id | `useSessionLens` (used by `SessionDetailPane`) on a lens switch |
| `recent-visits` | `{v:1, repos[], sessions[]}`, at most 10 + 10 (`recent-visits.ts`) | `RepositoryView` via `useRecentVisits` |
| `map-expanded` | string[] of expanded map node ids | `MapTree` |

Other browser keys: `artisyn:leftNavCollapsed` / `artisyn:leftNavWidth` (not per user, `AppLeftNav`), `artisyn:liveChartMode` (`'tiles' | 'carousel'`, the Live view chart mode, not per user; missing / unknown / unreadable = tiles; `LIVE_CHART_MODE_STORAGE_KEY` in `viewer/live/live-chart-mode.ts`) and `charts-sub-tab` (`CHART_TAB_STORAGE_KEY`, the last chart tab shown, read only by the legacy `tab=charts` redirect). Home pins are not in the browser: they are the `home.pins` user setting (`saveUserSetting`, `useHomePins`), so they follow the user across browsers.

### Cross-component window events
| Event | Dispatched by | Listener | `detail` |
|---|---|---|---|
| `loghub:map-focus-filter` (`MAP_FOCUS_FILTER_EVENT`) | a map door used while on `/map` | `MapPage` focuses its filter | — |

**Hash routing** — uses `react-router-dom`'s `createHashRouter`. `viewer/hooks/useHashRoute.ts` exports only the `routes` path-builder object (e.g. `routes.repo(id)`, `routes.teamRepo(tid, rid)`). Page navigation uses `useNavigate()` from react-router-dom with `routes.*` paths. In-page URL sync (tabs, filters, selected item) uses `useSearchParams()`: copy the current params, mutate the copy, then call `setSearchParams(next, ...)`. Never set `window.location.hash` directly.

- **Opening a session pushes history.** `handleSessionSelect` (`useRepositoryViewState.ts`) calls `setSearchParams(next)` **without** `replace`, so Back returns to the previously open session.
- **Every other param replaces.** The tab, top-N and users-filter setters keep `{ replace: true }`, so switching tabs or filters creates no history entry.
- **The URL `session` param is the only source of the selected session.** `useRepositoryData.ts` uses the branch-local selection only while its `sessionId` equals the URL's; otherwise the session is resolved from the sessions query, and `RepositoryView.tsx` clears a stale branch selection. Back/forward and hand-edited `?session=` therefore switch the pane without a reload.
- **The detail pane is keyed by session.** `RepositorySessionsPanel.tsx` renders `<SessionDetailPane key={selectedSession.sessionId}>`, so a session change remounts it and resets all per-tab local state — no per-tab reset code is needed.
- **Not-found state.** When `session` is set, the sessions query has settled (success, or 403/404) and no listed session (nor the matching branch query) has that id, the pane shows `SessionNotFoundState`. Its Close removes `session` and `tab` with `{ replace: true }`. With no `session` param the "Select a session…" placeholder stays.

**The `live` param** (OTEL Live view, `client/src/viewer/live/useLiveUrlState.ts`, `LIVE_URL_PARAM`). `?live=<nodeKey>` works on every route that has the top bar: `LiveNavItem` (inside `MainNav`) mounts `LiveModal`, which is open iff `searchParams.has('live')`. Opening copies the current params, sets `live=home` and **pushes**; selecting a tree node **replaces** with the node's canonical key (as sent by the server; the client never builds keys); ✕ / Esc delete `live` with `{ replace: true }`; Back pops the opening push. When the server answers a different `selected` key (an unqualified key resolved to its canonical form, or the fallback to `home`), the URL is replaced with it. The details-panel key is local state, not a param. "Open session ↗" navigates to `routes.teamRepo` / `routes.repo` + `?session=`, which drops `live` and closes the modal.

**Left nav lazy loading** — team repositories are fetched only when the team node is expanded (`enabled: isExpanded`). The active item is scrolled into view after route changes.
