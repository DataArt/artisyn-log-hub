# Analytics & Reports

Once a few sessions have been recorded, these repository tabs help you understand them:

- **Analytics** — interactive charts for exploring: pick a view, a time window, and slice by
  branch or user.
- **Spend** — the spend of a day, week or month against its budget, with the forecast and what
  the money went on (see [Spend view](#spend-view)).
- **Reports** — finished, printable documents with KPIs and trends, each downloadable as a PDF —
  made for sharing with a team or management.

## Analytics tab

The toolbar at the top controls every view:

- **View:** the button with the name of the current view and **Select…** opens the
  [view selector](#choose-a-view). The pin next to it puts the view on your Home page.
- **Time window:** presets **1d / 2d / 3d / 1w / 2w / 1m** (rolling from now), or **Custom** for
  an exact date range.
- **Group by:** no grouping, by branch, by user (team repositories only), or — under
  **Attributes**, once session attributes are configured — by any session attribute. **Group by
  effort level** splits each session's calls, tokens and cost by the
  [effort level](cost-and-context.md#effort-level) they ran at; a session that ran at several
  levels is counted once per level.
- **Branches** / **Users:** popovers to limit the data to a selection.
- **Effort:** keeps only the sessions whose dominant effort level (the level with the most
  output tokens) is one of the picked levels; **not reported** keeps the sessions without a
  recorded level.
- **Layout:** **Vertical (timeline)** — values over time — or **Horizontal (ranking)** — totals
  side by side.

A control that does not apply to the current view is hidden.

### Choose a view

The view selector lists all views in four groups: **Time & money**, **Code changes**, **Tools,
MCP & vision** and **Activity**. Some views (Files & Tools, Vision, Productivity, Change Surface)
have several metrics, listed below the view; the button then shows both, for example
**Productivity › Cost per line**.

- **Filter:** type a word, for example `mcp`, `images` or `cost per line`. The filter looks at
  names, descriptions and common other names.
- **Explanation:** the right side tells what the highlighted view or metric shows, which questions
  it answers, how to read it and which toolbar controls it works with.
- **Keyboard:** **↑ ↓** move, **→ ←** expand and collapse, **Enter** selects, **Esc** closes.
- **All views (Ctrl+K)** opens the [map of all views](all-views.md) of Log Hub.

Selecting a view that has metrics only shows or hides its metrics; the chart changes when you pick
one of them. The view and the metric are part of the page address: a reload or a shared link shows the
same chart.

### Available views


| View | What it shows |
|---|---|
| Work Time | How long the AI worked autonomously per day |
| Cost | Spend over time |
| Files & Tools | Files edited/written, [lines changed](#lines-changed), reads per file category |
| Vision | Images examined and image bytes |
| MCP Invocations | Calls to external MCP servers |
| Productivity | Lines per hour, cost per hour, cost per line |
| Log Lines | Volume of recorded log data |
| Cache Read Ratio | How well prompt caching is being reused |
| Change Surface | How widely each session's file changes spread across folders and modules |
| Usage Ranking | Tools, MCP servers and file categories, ranked, each with a chart of its activity (see [Usage Ranking](#usage-ranking)) |
| Token Breakdown | Input / output / cache token volumes |
| Productivity Counters | Lines added and removed per day, with the part made by shell commands, commits and pull requests |
| Active Sessions | Sessions by last activity |
| Budget Burn | Cumulative spend of the budget period against the budget, with the forecast |

### Lines changed

**Lines changed**, **Cost per line** and **Lines per hour** use one count everywhere: lines added plus
lines removed, by the diffs of the edits. Two kinds of edits count, sub-agents included:

- the Edit, Write and MultiEdit tools;
- shell commands, such as `sed -i` or a script that rewrites files. Git commands that move the
  working tree (`git checkout`, `git pull`, `git stash` and the like) do not count.

Claude Code 2.1.269 or later records the file changes of a shell command, but by default only in
the **auto** and **bypassPermissions** modes. To record them in every mode, add this to your
`~/.claude/settings.json`:

```json
{ "bashEditDiffEnabled": true }
```

Claude Code gives line counts for up to 5 files per command. When a command changed more, the note
under the figures says how many files have no line counts. Changes made by workflow agents with
shell commands need the Log Hub hook 5.6.0 or later.

### Usage Ranking

Three tables show what the sessions of the period and all their sub-agents used most:

- **Tools** — calls, success rate, failures, unresolved calls and durations per tool. Click a
  column header to sort. The switch above the table shows all calls, or those of the main agent or
  of the sub-agents alone. An unresolved call has no result, or was rejected or interrupted; it
  does not count as a failure.
- **MCP servers** — the same calls added up per MCP server.
- **File categories** — how often files of each [category](tuning-your-setup.md#file-categories) were read, and the
  size of the text these reads returned, in characters.

The **Activity** column draws a small bar chart over the selected period. A session counts at the
time it started, together with its sub-agents. Each chart is scaled to the peak of its own row:
compare the shapes of two rows, not the heights of their bars. Point at a bar to see its time and
number.

### Budget Burn

**Budget Burn** works differently from the other views: it has no time window and no **Group
by**. Its x-axis is the current period of the budget you pick (monthly first, then weekly, then
daily). It draws the cumulative spend, the budget line with its thresholds, the forecast to the
end of the period, the previous period for comparison and markers on anomaly days. **Branches**
and **Users** narrow only the spend line, which the label *filtered — budget line is for the
whole scope* points out. Without a budget it shows the cumulative spend of the current month in
your time zone. The spend is the one of [Budgets](budgets.md#what-counts-as-spend), so the last
point equals the Spend tab's total.

## Spend view

The **Spend** tab of a repository (and of a team page) answers "how much did we spend this
day / week / month, will we stay within the budget, and on what did the money go?":

- a budget card with the spend, the % of the budget, the burn rate, the forecast, when the
  budget runs out and the previous period;
- daily (or hourly) spend bars with the budget pace line and the anomaly days;
- cost slices by model, user, repository, branch, sub-agent, skill and MCP server;
- the costly sessions, far above the period's average.

The Model slice, the Budget report's top model slice, the Executive Summary's model mix and the
OTEL tabs have a **Split by effort** switch that splits each model row by
[effort level](cost-and-context.md#effort-level).

Every member of a team can open it; a plain member of a restricted team sees only their own
spend. How to set a budget, how the spend and the forecast are computed, and the notices are in
[Budgets](budgets.md).

## Reports tab

Pick a report from the **Reports** tree on the left, adjust the parameter strip (**Date range**,
**Group by**, **Branches**, **Users**), and press **Generate**. Every report shows an on-page
preview and a **Download as PDF** button.

- **Summary → Executive Summary** — the one to share upward: total AI cost, sessions, adoption
  rate, average cost per session, Advisor and Attribution spend, weekly usage/cost trends, model
  mix, a per-engineer table, and the top 5 most expensive sessions.
- **Activity** — **Session Timeline** (sessions per day), **Work Time Distribution**,
  **Usage Ranking** (tools, main agent vs sub-agents, MCP servers, file categories), **Active Sessions**.
- **Code** — **Branch Summary** (sortable per-branch totals) and **Change Surface** (the files,
  folders and modules the period's sessions changed, and how spread out the changes were).
- **Cost** — **Cost by Branch**, **Cost by User**, **Cache Read Ratio** (including "Why was
  cache creation high?"), **Token Usage** (by service tier and by day), **Budget** (every budget
  of the repository, each of its periods in the date range with spend and % of the budget, the
  current one with its forecast, plus the top cost slices; without a budget, the monthly spend).
  The Budget report takes only the date range: no grouping and no branch or user filter.
- **Productivity** — **Productivity** (cost per line by day) and **Productivity Counters**.
- **Harness** — **Harness Usage**: every skill, rule, MCP server, and tool available in your
  setup, with how often each was actually used and its token share — the report that finds
  never-used harness elements you're paying context for. **Claude Code Version Usage**: the
  Claude Code versions each user ran in the period.
- **Attributes** — **Attribute Breakdown** (sessions and cost per attribute value) and
  **Attribute Extraction Usage** (what the attribute evaluations themselves cost).

If an attribute filter is active in the session list, the reports inherit it and print an
"Attribute filter:" line in their header.

## Which one answers your question?

| Question | Where to look |
|---|---|
| "What did AI usage cost this month, overall?" | Executive Summary |
| "Which branch / person is spending the most?" | Cost by Branch, Cost by User |
| "Are we reusing the prompt cache well?" | Cache Read Ratio |
| "Which skills and MCP servers are dead weight?" | Harness Usage |
| "What kind of work were the sessions doing?" | Attribute Breakdown, Analytics grouped by an attribute |
| "Which tools fail, and which kinds of files are read the most?" | Analytics → Usage Ranking, Usage Ranking report |
| "Is everyone on a current Claude Code?" | Claude Code Version Usage |
| "What's happening right now / this week?" | Analytics tab with a 1d–1w preset |
| "Will we stay within the budget this month?" | Spend tab (forecast, runs out in), Analytics → Budget Burn |
| "On what did this month's money go?" | Spend tab → cost slices and costly sessions |
| "How did we do against the budget last quarter?" | Budget report with that date range |
