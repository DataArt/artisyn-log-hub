# Session Log

The Session Log view displays a complete record of a single Claude Code session. Open it by clicking any row in the repository's session list.

## Views and tabs

A session has one row of tabs. It starts with the **View** select, which picks the few tabs that
answer one question and shows them in the row:

| View | Tabs in the row | Opens on |
|---|---|---|
| What happened | Summary, Logs, Shell, Timeline, Agent Tree, Session Map, Change surface | Summary |
| Cost | Summary, Statistics, Call Tree, Context Growth, Dashboard, Advisor, OTEL | Statistics |
| Harness & context | System context anatomy, Context Usage, Harness usage, [OKF](okf-tab.md#session-okf-tab), Info | System context anatomy |
| Failed tool call | Tools/MCP, Logs, Shell, Tool Heatmap, OTEL | Tools/MCP |
| All tabs | every tab | Summary |

- **Cost** is the view you start with. Log Hub remembers the last view you picked, per user, in
  this browser.
- Switching the view opens the tab in the **Opens on** column. A session link without a tab
  always opens **Summary**, whatever the view.
- Tabs a view does not show are under **More ▾** at the end of the row, under the headings
  Overview, Transcript, Cost & context and Effects. The same menu takes the tabs that do not fit
  on a narrow screen.
- When you open a tab that is not in the view (from More, a Summary card or a link), it shows at
  the end of the row after a divider, so you always see which tab is open.
- Tabs that have nothing to show for this session are left out, for example Advisor without an
  advisor result. Raw Logs is shown to the session's owner and, in a team view, to whoever the
  server lets read the session's logs (any member of a transparent team; the team owner, managers
  and ADLC trainers of a restricted one — see [Team roles and access modes](team-roles.md)). The
  administrator role alone does not show it.
- The view is part of the page address (`&lens=harness`), so a copied link opens the same view.
  Choosing a tab never changes the view.

The headings in **More ▾** group the tabs like this:

| Heading | Tabs |
|---|---|
| Overview | Summary, Info, Statistics, Advisor, Session Map |
| Transcript | Logs, Shell, Raw Logs |
| Cost & context | Dashboard, Context Growth, Context Usage, Agent Tree, Timeline, Tool Heatmap, Call Tree, System context anatomy, Harness usage, OTEL |
| Effects | Change surface, Tools/MCP, [OKF](okf-tab.md#session-okf-tab) |

A red dot on **Tools/MCP** means an MCP server call of this session failed. Hover any tab for a
one-line description of what it shows.

The **Summary** tab ends with **Where to look next**: one card per tab worth a look, with its key
figure and **Open →**, and a row of questions (**Why so expensive?**, **What happened?**, **What
gets loaded?**, **Which tool failed?**) that switch to the matching view.

## Tabs

### Summary

The session at a glance: tiles for cost, peak context, turns, code impact, delegation, session
shape and change surface, the **Detected issues** findings (for example "Low cache reuse"),
**Extended details** with token, cache and sub-agent figures, and **Where to look next** (see
above).

If you own or manage a team that limits this repository by
[session rules](session-rules.md) and open the session in that
team, a **Team rule** tile shows the rule that lets the team see it (**Allow all** when no rule does).

### Info

Session metadata in collapsible sections, plus the token and cost table:

| Section | What it shows |
|---|---|
| Identity | Session UUID, repository, branch and user. |
| Timeline | Start, end, duration and autonomous work time. |
| Activity | Log records, prompts, sub-agents spawned, skills invoked and rules injected, with their context size. |
| Tokens & Cost | Tokens by kind and the cost of each, with the **"Calculated approx. total"** row. |
| By effort level / By model × effort | Calls, tokens and cost per [effort level](cost-and-context.md#effort-level), for the lead and the sub-agents, and per model and level; the costs add up to the session cost. A hint above them shows when the session ran above its model's default. |
| Workflows | Each workflow run with its agents, tokens and cost (only when workflows ran). |
| Files & Tools | Reads and bytes per file category, edit/write calls, [lines changed](analytics-reports.md#lines-changed) and log size. |
| MCP Usage | MCP calls by server (only when MCP servers were called). |
| Vision | Images examined (only when the session read images). |
| Productivity | Lines per autonomous hour, cost per autonomous hour and cost per line. |
| CLAUDE.md Context | Total bytes, estimated tokens and the instruction files loaded. |

### Statistics

Counters and tables for the whole session tree: **Productivity counters** (lines added and removed
from the edit diffs, commits, pull requests, turns), **Tool analytics** (calls, success rate,
failures and unresolved calls per tool), **Cache TTL and service tier**, and a **Per-API-call
iterations breakdown**. It is the tab the **Cost** view opens on.

### Advisor

Shown only when the hook's Turn-End Cost Advisor analysed the session: a **Summary**, the **Cost
factors** it found and **Harness advice**, with the cost and tokens of the analysis itself. The
lightbulb on a session row opens this tab.

### Logs

Shows each **prompt turn** in chronological order. The turn header carries the time, work time,
token chips, the **Cost** chip and the **Context** chip. Expand a turn to see the prompt, the
assistant's reply and the turn's sections: **Files**, **Skills**, **Rules**, **Tools**,
**Agents**, **Sub-agents** and **Workflows** (each only when it has entries). Each turn and
each sub-agent also shows an **effort icon** (five bars) when Claude Code recorded the
[effort level](cost-and-context.md#effort-level) of its calls; hover it for the level, the model
default, the source and how to change it. No icon means the level was not reported.

Every tool call is listed once, in the section it belongs to: **Files** (Read, Edit, Write,
MultiEdit, Glob), **Skills**, **Agents** or **Tools** (everything else). Click a row in Files,
Skills, Agents or Tools to open the call's details: its input, its full output and, for Bash and
PowerShell, the readable command view described under [Shell](#shell). Agent calls that never started a sub-agent
(for example "Concurrent subagent limit reached") are listed under Agents as compact rows. A Tools
row starts with the call's own one-line description when the agent gave one (Bash and PowerShell
calls usually do), followed by the rest of its input in grey.

#### Call status

Each call shows how it ended:

| Badge | Meaning |
|---|---|
| ✓ ok | The call ran and returned a result. |
| ✗ error | The call ran and failed (for example "String to replace not found"). Files and Skills rows show a red ✗; hover it for the error. |
| ⊘ rejected | The call never ran: the user said no, or a permission rule or auto mode blocked it. Hover the badge for the reason. Files and Skills rows show an amber ⊘. |
| ⏸ interrupted | The user interrupted the call while it was running. |
| output not captured | The log has no result for this call (the session ended or was compacted first). |
| ⚠ requested / ⚠ denied | Claude Code asked for permission to run this call / the permission was denied. |

Rejected, interrupted and uncaptured calls are not counted as failures on the Statistics tab.

#### Sub-agents and workflow agents

The **Sub-agents** section shows the agents a turn started as a tree, nested agents under their
parent. A **Workflows** section lists each workflow run with its status, duration and a stats
strip (`N agents · M tokens · ~$cost · P tool uses`). Expand a run to see its args, summary,
findings and the **Agents (N)** table: one row per agent with `#`, Task, Duration, Tokens and
Cost, numbered `1`, `1.1`, … for nested agents. The table gains a **Phase** column when any agent
of the run has a workflow phase. Click a row to open that agent's session in a window with its own
**Logs** and **Raw logs** tabs.

A sub-agent is labelled by the description its parent gave it (sessions recorded with **hook
2.31.0 or newer** also carry the description and phase from the agent's own metadata), else by
the start of its task, else by its agent id. The same label is used in the Logs tab, the charts,
the Call Tree and the Session Map.

### Shell

Every shell command of the session — Bash and PowerShell, from the main session and all its
sub-agents — in the order they ran. The tab label shows how many there are (both shells together;
the Summary card and the All views map count the same way).

- **Left list:** one row per command with its number, start time, duration, status, a "changes N"
  chip when the command changed files, and a preview (the command's description, else its first
  statement). Commands run by a sub-agent carry the sub-agent's badge. Use ↑ / ↓ to move through
  the list; the selected command is kept in the page URL, so the link opens the same command.
- **Sessions with both shells:** a filter above the list — **All**, **Bash** and **PowerShell**,
  each with its count — and a small `bash` / `pwsh` badge on every row. The filter is kept in the
  page URL (`&shell=bash` or `&shell=powershell`), so a reload or a copied link keeps it. Row
  numbers stay the same under the filter. If a link names a command that the filter would hide,
  the command wins and the filter goes back to All. A session that ran only one shell shows no
  filter and no badges.
- **Right pane:** the selected command, top to bottom:
  - the description, with `timeout` / background chips;
  - **WORKING DIR** — the directory of a leading `cd` (PowerShell: `Set-Location`, `cd`, `sl`,
    `Push-Location`, …), shown relative to the repository;
  - **FILES** — what the command touched: Changes, Reads, Runs (`npm run build`, `git status`, …)
    and inline scripts (`node -e`, heredocs into an interpreter), which are only noted, never
    analysed. A file the command removed (`rm`, `Remove-Item`, `del`, …) is listed under Changes
    with "(deleted)". Long lists are grouped by folder. For PowerShell the common file cmdlets
    and their aliases are read (`Get-Content`, `Set-Content`, `Out-File`, `Copy-Item`,
    `Move-Item`, `Select-String`, `Get-ChildItem`, …), and native programs (`git`, `npm`, `grep`)
    the same way as in Bash. This is a best-effort reading of the command, not a record of what
    happened on disk;
  - **COMMAND** — the command laid out as a short script: one statement per line, loop, `if` and
    script-block (`{ … }`, `try` / `catch`) bodies indented, long `&&` / `||` / `|` chains broken
    after the operator, long heredocs and PowerShell here-strings (`@' … '@`) folded behind a
    "▸ block n" toggle, with line numbers and syntax colours. **Formatted | Raw** switches to the
    original layout, and **Copy original** copies the command exactly as Claude ran it;
  - **OUTPUT** — the command's output, scrollable, with its size and token estimate.
- "Open sub-agent →" opens the sub-agent's own log for a sub-agent's command.

Paths under the repository root are shown relative to it. A command that cannot be parsed is shown
as plain text. The same command view opens from the Logs tab and from a Context Growth step. The
PowerShell part of the view is loaded only when a session has a PowerShell command.

### Charts

Each chart is a tab of its own, all under **Cost & context** in **More ▾**. An older link that ends
in `tab=charts` opens the chart you looked at last (the dashboard the first time).

- **Dashboard** — Context Growth, Context Usage, Agent Tree, Timeline, Tool Heatmap and Call Tree
  as small cards on one screen; click a card to open its full tab.
- **Context Growth** — how the context window grew turn by turn. Expand a turn to see its steps;
  the number on the right of a step is how much the context grew until the next step (`+20k`,
  `−3k`, or `—` for the last step). Click a step row (or focus it and press Enter) to open its
  details: every tool call of the step with its status, input and output — the largest result
  first — followed by the assistant's text.
- **Context Usage** — what the context is made of at its peak: system overhead, file contents,
  tool results, images, prompt text and conversation history.
- **Agent Tree** — the main session and its sub-agents as a tree, workflow agents grouped under
  their workflow. Hover a node for its task, cost, duration and model; click it for its details.
- **Timeline** — a Gantt chart of when each agent worked, one lane per agent on one time axis.
  Hover a bar for its duration, cost, tool calls and model.
- **Tool Heatmap** — which tools were called when: one row per tool, one column per step, darker
  cells for more calls.
- **Call Tree** — where the session's tokens and cost went, as a tree: the system context and
  CLAUDE.md files, each prompt with its skills, files, output and cache, and each agent with a
  branch of its own. Every row shows its share of the cost, so the most expensive branch stands
  out.

### Harness usage

What harness the session used: a tree of the main session and every agent sub-session it spawned
(workflow fan-outs grouped under one node), and for the selected session a chronological list of
the skills, rules, sub-agent spawns, workflow runs, MCP tool calls and slash commands it used.
Turn on **Include sub-sessions** to fold in everything its descendants used as well. Ordinary
tool calls (Read, Bash, Edit…) are not listed here — the Logs and Statistics tabs cover those.

### Change surface

Where the session tree wrote: the changed files, folders and modules, the lines changed, and how
concentrated or spread out the changes were.

### Tools/MCP

The MCP server calls and monitored CLI tool calls of the session and all its sub-agents — the
repository's [Tools/MCP tab](session-list.md#toolsmcp-tab) narrowed to this one session. A red dot
on the tab means an MCP call of the session failed. The tree on the left groups calls by MCP / CLI,
tool and operation; the table lists each call with its status; click a call for its parameters,
input, output, stderr and signals. **Open in session ↗** opens the call's turn on the Logs tab.

### Session Map

In the **Overview** group, and in the **What happened** view after Agent Tree. It shows the whole
session as a map of cards — the main session, every workflow run and every agent — and lets you
watch it unfold over time, live or as a replay.

![Session Map replaying a finished workflow session: the main card, one column per workflow run with its agent cards, and the timeline at the bottom](images/session-map.png)

**Realtime and replay.** The badge at the top left says which mode you are in:

| Badge | Meaning |
|---|---|
| LIVE · following now | The session is running. The map checks for new activity every 10 seconds (not while the browser tab is hidden) and shows the current moment. |
| LIVE · paused at HH:MM | The session is running, but you moved back in time. Click **Live** to follow it again. |
| Replay · finished session | The session has ended. Use **Play** or the timeline to move through it. |

A session counts as running only when its **OTEL data** is arriving (realtime OTEL or a recent
OTEL upload in the last 10 minutes; see the OTEL tab). Without OTEL the map still works, but always
as a replay: refresh the session to see new activity.

**Header.** The first prompt of the session and five counters for the chosen moment: elapsed time,
failed calls (red when there are any), calls, agents started out of all agents, and cost so far out
of the total.

**Controls.**

- **Highlight** — None, **Top 5 by cost**, or **Agents with failed calls**. Other cards are dimmed.
- **Order** — cards in each column **By start** or **By cost**.
- The colour legend next to them explains the cost bar on each card (green to red as an agent's
  cost approaches the most expensive agent).

**Cards.**

- The **main card** is the main session. Below it, one column per **workflow run**
  (`<workflow name> · run #N`), ordered by when it started, and a last column **Agents spawned by
  the main session**. An agent started by another agent is shown indented under it.
- Each agent card shows its name, cost bar, a strip of its tool calls by kind, its most used tools,
  a red **N failed** badge, its context use and its duration.
- A card for an agent that has not started yet at the chosen moment is faded with a dashed border;
  a running agent has a **running** label and a growing duration; a finished one looks normal.
- **No groups** means the session started no agents.
- When the cards do not fit, scroll the map or **drag it with the mouse** in any direction, as in a
  diagram tool. The header and the timeline stay in place, the main card stays in view while you
  move sideways, and each column keeps its heading at the top.

**Side panel.** Click a card to open a panel with its model, cost and share, calls, failed calls,
peak context (against the model's context window, `n/a` when unknown), duration and start time.
Below is its call log: filter it with the chips (**all**, each tool kind, **failed**), click a row
to move the map to that call's moment, or click **⤢** to open the call's full details. The selected
card is part of the page address, so a copied link opens it again.

**Timeline.** At the bottom, the session split into equal time slices. Each slice is coloured by
the kinds of tool calls in it — Read · Grep · Glob, Edit · Write, Bash · PowerShell, MCP,
Skill · Agent · Workflow and other — with a red mark for slices with failed calls, and a blue line
for the cost so far. Click or drag on it to move to a moment. Below it:

- **Play / Pause** and the speeds **1×, 10×, 60×, 300×** (60× by default);
- **End** jumps to the end of the session;
- **Live** (live sessions only) goes back to following the current moment.

The **refresh** button in the session header checks for new activity at once while this tab is open.

### Raw Logs

The unprocessed JSONL log lines captured by the hook. Useful for debugging hook issues or writing custom analysis.

### System context anatomy

In the **Cost & context** group. It shows what Claude Code sent to the model **before you typed anything** — the
startup context of the session's first request — and how big each part of it was. The top of the
Logs tab shows the same total in one line, "Startup context · N tokens", with a **View anatomy →**
link to this tab.

![System context anatomy tab: the startup context split by source in a coloured bar, with the table of parts below](images/system-context-anatomy.png)

- **Total** — the exact size of the first request in tokens (input + cache write + cache read, as
  the model reported it).
- **The bar** — the total split into coloured parts: the system prompt, the memory index
  (MEMORY.md), the tool definitions, environment details, built-in tool names, MCP servers,
  subagent types, the skills listing, instruction files (CLAUDE.md and friends), system reminders
  and your first prompt.
  Hover a part for its size and share; click it (or its table row) to select it.
- **The table** — the same parts with bytes, ≈ tokens and share. Expand a part to see what it is
  made of: one row per skill, per file, per MCP server (with its status, tool count and the tools
  it loaded later on demand) or per prompt line. Only names, paths and sizes are shown — never
  the text of a file or prompt.

Every part except the total is an **estimate**: its size in bytes divided by a bytes-per-token
ratio for the model (shown under the total). Only the total is exact.

**Tool definitions** are the descriptions and input schemas of every tool offered to the model
(Bash, Read, Edit, Agent, … and MCP tools loaded at start) — often the largest part of the
first request. Expand the row to see one row per tool. They are measured when Claude Code logged
them (version 2.1.280 or newer); tools that load only when searched are not counted.

**Formatting & unlogged text** (the hatched part) is what is left: the exact total minus every
part above — message formatting, short texts the log does not keep and the combined error of the
estimates, usually a few percent. In sessions from older Claude Code versions, which did not log
their tools, this part is called **Harness internals** and the tool definitions are in it. If the
estimates add up to more than the measured total, a warning shows the difference and there is no
Harness internals part.

**View system prompt.** When Claude Code recorded a snapshot of its system prompt in the session
log, a **View system prompt** button sits next to the total. Its header shows how the window fits
into the first request: "First request N tokens (exact) = System prompt ≈ … + Tool definitions ≈ …
+ ≈ … everything else" — the system prompt is the table's System prompt and Memory index rows,
the tool definitions are its Tool definitions row, and everything else is the other rows (the
opening messages) plus Formatting & unlogged text. It has three tabs:

- **System prompt** — the prompt parts Claude Code started the session with, each with its size.
  They are grouped into **Shared** (the same for every session) and **Session-specific** (your
  working directory, environment, memory) when Claude Code marked the split. The summary line
  splits the size into the harness core and the memory index, the two table rows; the `# Memory`
  part is tagged "Memory index row".
- **Tool definitions** — every tool offered to the model, with its description and input schema
  and its share of the tools' size. A tool from an MCP server has an `MCP · <server>` badge. The
  total equals the **Tool definitions** row of the table above.
- **Flags** — the other settings recorded with the snapshot.

Click a row to expand it, or use **Expand all** / **Collapse all**. Local paths are masked:
paths inside the repository are shown relative to its root, files under `~/.claude` keep that
prefix with the project folder hidden, and any other absolute path is shown as
`<outside>/<file name>`. **Copy as Markdown** copies the whole view to the clipboard and
**Download .md** saves it as a Markdown file — both with the same masked paths. Sessions without a
snapshot (older Claude Code versions, or logs without it) have no button. The snapshot is an
internal, undocumented Claude Code format, so its contents may change with any Claude Code
release.

**Recommendations.** When parts of the startup context match a known group you may be able to
switch off, a **Recommendations** button with a count sits next to **View system prompt**. It
opens a table, one row per group, in a fixed order: rarely needed built-in tools, a second shell
tool, claude.ai connectors (signed in or not) and their instructions, organisation skills,
user-level and project MCP servers, auto-memory, the project CLAUDE.md and rules, MCP servers that
failed to connect, plugin skills, agent and question tools, and subagent types. Each row shows the
matched items, what the group is for, its ≈ tokens and share of this session's first request, who
controls it (Claude Code built-in, claude.ai account, organisation, user profile or project) and
how to disable it, often with a settings snippet you can copy. The header sums the matched rows
and names the session's Claude Code version and the catalog version. No row counts the same bytes
twice. Each row also links to the Claude Code documentation page of its setting (**Docs:**, opens in a
new tab when you are online). The advice is a curated list and settings change between Claude
Code releases, so after changing one, start a new session and check this tab again to see that
the group is gone. Sessions with no
match have no button.

The skills and files tables show where each item lives and its **git status**:

| Git status | Meaning |
|---|---|
| tracked | The file is committed to the repository. |
| untracked | The file is inside the repository but not added to git. |
| ignored | The file is inside the repository and ignored by `.gitignore`. |
| outside repo | The file lives outside the repository — your home folder (`~/.claude/…`), a plugin or an organisation-synced skill. |
| unknown | Log Hub has no git status for this file. |

Git status and file sizes on disk come from the hook. Git status needs **hook 2.28.0 or newer**;
with an older hook the tab says so and shows `unknown` (or `outside repo` for files clearly outside
the repository). Sessions recorded with a hook older than 2.22.0 have no file sizes on disk either.
A skill synced to you by your organisation is shown with the source **org-synced**.

Right after a session starts, the tab may say **Session data is still arriving**: the hook uploads
the first prompt at once and the transcript with Claude's first reply a minute or two later. Press
Refresh after a moment to see the anatomy.
