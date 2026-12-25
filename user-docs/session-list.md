# Working with the Session List

Open a repository from **My Repos** to land on the **Sessions** tab: the session list on the
left, and the selected session's details on the right. (The other repository tabs are
**Analytics**, **Spend**, **Reports**, **Tools/MCP**, **OKF**, **OTEL** and **Settings**; see
[Analytics & Reports](analytics-reports.md), [Budgets](budgets.md#the-spend-tab),
[Tools/MCP tab](#toolsmcp-tab), [OKF tab](okf-tab.md) and [OTEL tab](otel-tab.md).)

## View modes

The dropdown at the top of the list offers four ways to group sessions:

- **By branch** (default) — one collapsible group per git branch. The header shows the branch,
  a session count, and the latest activity, work time, and total cost; hover for details.
  Sessions load when you expand a branch.
- **By date** — one group per calendar day, newest open.
- **By user** — one group per uploader, useful on team repositories. This mode always shows all
  uploaders.
- **Plain list** — one flat list.

Your choice is remembered per browser.

## Reading a session row

- **First line:** end date-time and the session cost. Cost is color-coded relative to the other
  visible sessions — green (cheapest), blue, orange (most expensive), red for an outlier. A star
  marks a favorite.
- **Second line:** the session's first prompt (truncated).
- **Badges:** the git branch (green), **⚡ Workflow** if the session ran a workflow (purple),
  **hook-service** for internal background sessions (amber), and sky-blue **attribute chips**
  like `Jira Ticket: ABC-123` once the session has been auto-classified.
- An **effort icon** (five bars) shows the session's dominant
  [effort level](cost-and-context.md#effort-level), with an amber dot when it ran above its
  model's default and faded icons for its other levels. No icon means the level was not reported.
- A yellow **lightbulb** in the corner means the Advisor has cost-saving advice for this
  session — clicking it opens the session directly on its Advisor tab.
- **⚠ no pricing** (amber) means the session's model has no pricing configured, so its cost
  can't be computed — see [The "⚠ no pricing" badge](cost-and-context.md#the--no-pricing-badge).

## Filtering

- **Filter by attribute** — the button under the view-mode dropdown (shown once your team has
  session attributes configured). It lists each attribute's values with session counts; click a
  value to show only matching sessions. Special entries: **Not determined** (evaluated, but the
  value couldn't be established) and **Unattributed (no evaluation yet)**. One filter is active
  at a time; **Clear filter** removes it. The active filter also carries over into Reports.
- **Hide hook-service sessions** — on by default; toggle it in **Settings → Display** if you
  want to see the hook's internal background sessions.
- On a personal repository the list shows **your** sessions by default. If other people uploaded
  sessions to the same repository, an amber notice reports how many are hidden, with a
  **Show all** link.

## Staying up to date

The refresh button (circular arrow, left of the tab row) re-fetches everything. A small **red
dot** on it means new sessions have arrived that the current view doesn't show yet — the app
checks roughly every 15 seconds. Click refresh to pull them in.

## Working with a session

Click a row to open the session. The header shows start/end times, user, model, prompt count,
work time, token totals, cost, max context, and skills used. The toolbar below it has:

- A **star** to favorite the session (favorites show the star in the list).
- **Refresh** — reloads just this session's logs (useful while a session is still running).
- The session tabs: a **View** select picks the tabs shown in the row, **More ▾** holds the rest,
  and each chart is a tab of its own. Every tab is described in
  [Session Log → Views and tabs](session-log.md#views-and-tabs). **Raw Logs** is shown to the
  session's owner and, in a team view, to whoever the server lets read the session's logs (any
  member of a transparent team; the team owner, managers and ADLC trainers of a restricted one),
  never to an administrator as such.
- **Remove** (session owner or admin only) — permanently deletes the session and all its data,
  after a confirmation dialog. This cannot be undone.

## Team repositories

- What you see in a team repository depends on the team's access mode and your role — see
  [Team roles and access modes](team-roles.md). In a **restricted** team (the default) a plain
  member sees only **their own** sessions; the owner, managers and ADLC trainers see every
  member's sessions with prompts. In a **transparent** team everyone sees all members' sessions
  and analytics.
- The team owner and managers can limit the repository to
  [some sessions by their tags](session-rules.md). Then
  sessions, also your own ones, can be missing in the team repository. You find your own in your
  personal repository.
- **Raw Logs** of another member's session are shown only where the team grants it: to every
  member of a transparent team, and to the team owner, managers and ADLC trainers of a restricted
  one.
- The **Spend** tab is open to every member. A plain member of a restricted team sees only their
  own spend there; the team-wide spend, its slices and the budgets are for the team owner,
  managers and members with team analytics access. See [Budgets](budgets.md).

## Tools/MCP tab

The repository's **Tools/MCP** tab shows every MCP server call and every call of a monitored CLI
tool the agents made in the chosen period, and whether each one worked. MCP calls are always
recorded. CLI tools are recorded once you add them under **Monitored tools (N)** (the button opens
**Settings → Monitored Tools**); the hook then captures their real exit code and full output
(hook 2.27.0 or newer).

- **Top bar** — date range, status, search, the active scope chip and **Monitored tools (N)**.
- **Tools tree** — All tools → MCP / CLI → tool → operation, with calls, error %, retried % and
  last use; sort by any of them. Click a node to narrow the table to it.
- **Calls table** — one row per call with its time, status and input; ↑ / ↓ move through it.
- **Call details** — Parameters, Input, Output, stderr and Signals, each with a copy button. The
  output can be shown as a terminal, "As the agent saw it" or raw. **Open in session ↗** opens the
  Logs tab of the call's session at its turn.

Every filter and the selected call are kept in the page address. **Which tools fail most?** on
Home opens this tab filtered to the errors of the last week. Each session has its own
[Tools/MCP tab](session-log.md#toolsmcp) with the same layout for that session alone.
