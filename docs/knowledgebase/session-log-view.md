---
type: "Architecture Guide"
title: "Session Log View"
description: "Session log view (Logs tab): the /logs payload contract (agent- prefix rules, descendant loading, client-only types), the Workflow tool lifecycle in transcripts, log parser, tool-call core (sections, status, permission attribution), the shared tool view, Context Growth steps, the Shell tab (Bash and PowerShell calls), text extraction, and MCP handling."
tags:
  - client
  - logs
generated: { by: "claude-code", at: "2027-01-01T13:00:00Z" }
---

# Session Log View

## Overview

The session log view is the **Logs tab** inside `RepositoryView`. It replaces a raw JSON dump with a structured
display of Claude Code telemetry data. All parsing is done **client-side** from raw log events. The viewer
loads them in parts (`GET …/sessions/:sessionId/logs/parts` plus one request per stored log, see
[Client: loading a session in parts](#client-loading-a-session-in-parts)); the single-document
`GET /api/v1/repositories/:repoId/sessions/:sessionId/logs` stays for older clients.

Key files live in `client/src/viewer/pages/repository/session-log/`:

| File | Purpose |
|---|---|
| `types.ts` | All TypeScript types for log events, turns, and summary |
| `log-parser.ts` | `parseSessionLogs()` — parses raw event array into `ParsedSession` |
| `SessionLogView.tsx` | Root container; renders loading/error states, calls parser, renders `StartupContextLine` + `PromptTurnList`; optional prop `onOpenAnatomy` |
| `StartupContextLine.tsx` | One-line band at the top of Logs (`data-testid="startup-context-line"`): "Startup context · N tokens" (or "total unknown") from `computeStartupTotal(main)` and a "View anatomy →" link that opens the `sysctx` tab; renders nothing for an empty transcript. Replaced the old System Context panel — see [System Context Anatomy Tab](sysctx-anatomy-tab.md) |
| `sysctx-anatomy/` | The System context anatomy tab (`SessionSysctxAnatomyTab`, bar, table, drill-downs, the "View system prompt" modal `SystemPromptModal`, and the pure builders `buildSysctxAnatomy`, `buildSystemPromptView`, `findToolDefinitions`) — see [System Context Anatomy Tab](sysctx-anatomy-tab.md) |
| `instruction-files.ts` | Pure helpers behind `summary.claudeMd` (and `toUserDisplayPath` for the anatomy tab): `extractInstructionFiles` (`instructions` attachment), `rulesToInstructionFiles` (on-demand `nested_memory`), `mergeInstructionFiles`, `toUserDisplayPath`, `classifyInstructionRole` |
| `PromptTurnList.tsx` | Scrollable list of prompt turns |
| `PromptTurnItem.tsx` | Single turn row (header + metrics + skills + rules + tools + files + images + agent activations + sub-agents + workflows); clicking a tool, file, skill or orphan Agent-call row opens `ToolCallDetailModal` |
| `tool-calls.ts` | Tool-call core: `TOOL_SECTION` / `toolSection`, `FILE_TOOL_NAMES`, `buildToolResultIndex`, `extractRawToolCalls`, `buildAllToolCalls`, `extractPermissionEvents`, `attributePermissionEvents`, `deepEqual` / `deepSubset` — see [Tool calls](#tool-calls-tool-callsts-tool-outcomets) and `algorithms/tool-call-sections.md` |
| `tool-outcome.ts` | `classifyToolOutcome` / `outcomeToStatus` / `REJECTION_MARKERS` — shared by the parser and the Statistics walker; see `algorithms/tool-call-outcome.md` |
| `tool-call-view/` | The shared tool view (`ToolCallView`, `ToolViewProvider` / `useToolView`, `StatusBadge` / `StatusMark`, `ToolOutputBlock`, `BashCommandView`, `tool-bodies.tsx`, `useBashView`) used by the Logs modal, `SubAgentDetail`, the Context Growth step modal and the Shell tab |
| `ToolCallDetailModal.tsx` | Modal shell for one tool call: `Dialog` + `ToolCallView` (header with badges, a body per tool, the output block) |
| `prompt-turn-helpers.tsx` | Extracted helper components: `ToolCallRow`, `FileRow` (status mark, clickable when it has a call), `ImageRow`, `SectionHeader`, summary builders |
| `session-map/` | The Session Map tab (`session-map`): its own delta poll (`GET …/logs/delta`), merge, `parseSessionLogs` + map model, cards, side panel and timeline — see [Session Map Tab](session-map.md) |
| `bash-tab/` | The session Shell tab (id `bash`): `collectBashCalls`, `SessionBashTab`, `BashCallList`, `useBashCallParam`, `useShellFilterParam` — see [Shell tab](#shell-tab) |
| `SubAgentNode.tsx` | Collapsible sub-agent node for the turn-level Sub-agents section (supports arbitrary nesting depth); trigger + `children` recursion, the body is `SubAgentDetail` |
| `SubAgentDetail.tsx` | Sub-agent detail body of `SubAgentNode` — prompt (200-char collapse), model, tokens + cost tooltip, duration, Skills, Rules, Tools (`ToolCallDetailModal`), Files |
| `WorkflowNode.tsx` | Collapsible workflow run node; shows name pill + status badge + duration; expands to show args (captioned "Args"), stats strip, summary, the "Agents (N)" table (`WorkflowAgentsTable`, not collapsible), and findings |
| `WorkflowAgentsTable.tsx` | Workflow "Agents (N)" table — `#`, Task, Duration, Tokens, Cost; a row click opens `WorkflowAgentModal` (no inline expansion) |
| `workflow-agent-rows.ts` | Pure row logic for the table: `orderAgentRows` (ordering + `N.M` numbering) and `agentRowLabel` — see `algorithms/workflow-agent-rows.md` |
| `WorkflowAgentModal.tsx` | Modal with one workflow agent's session in two tabs: "Logs" (the same `PromptTurnList` as the Logs tab) and "Raw logs" (the same `RawLogsTab` as the Raw Logs tab) |
| `AgentActivationItem.tsx` | Agent activation row inside session log |
| `CallTreeView.tsx` | Call Tree tab — hierarchical token-cost breakdown tree |
| `SessionInfoTab.tsx` | Info tab — session metadata panel with summary stats (prompts, tokens, work time, cost, max context, etc.), computed via the extracted pure function `computeSessionInfoDerived` (`session-info-derive.ts`) so the same derivation also backs the "Session Statistics Export" feature (`session-export-runner.ts`, see `client-component-map.md`); delegates the Tokens & Cost, Workflows, MCP, and Vision sections to the components below |
| `session-info-derive.ts` | `computeSessionInfoDerived(session, parsedLogs, pricing)` — pure, JSON-serializable derivation of every Info tab field; also exports `groupMcpCallsByServer`, used by `SessionInfoMcpSection.tsx` |
| `session-info-primitives.tsx` | Shared `CollapsibleSection`/`InfoRow` components and formatters used across the Info tab sections |
| `SessionInfoTokensCostSection.tsx` | Info tab — Tokens & Cost budget table |
| `SessionInfoWorkflowsSection.tsx` | Info tab — Workflows section (omitted if no workflows ran) |
| `SessionInfoMcpSection.tsx` | Info tab — MCP Usage section |
| `SessionInfoVisionSection.tsx` | Info tab — Vision/image usage section |
| `call-tree/` | Supporting types and hooks for the call tree |
| `turn-anchor.ts` | `resolveTurnAnchor(visibleTurns, targetIndex)` — the DOM-free scroll target of the cross-tab scroll-to-turn effect |
| `tool-use-turn.ts` | `findTurnIndexForToolUse(turns, toolUseId, subagentLogs, agentParentMap)` — the root turn holding a `tool_use` id; see [Deep links into the Logs tab](#deep-links-into-the-logs-tab) |

### Deep links into the Logs tab

The Logs tab can be opened scrolled to one turn. Two sources feed the same transient target-turn
state, which `SessionTabContent.tsx` owns (`targetTurnIndex`, `onGoToTurn`) and `SessionLogView`
consumes once (scroll via `resolveTurnAnchor`, then `onTargetTurnConsumed`, so a later manual visit
does not re-scroll):

- **Summary tab** findings and per-prompt cost rows call `onGoToTurn(turnIndex)` and switch to Logs.
- **Tools/MCP "Open in session"** (DD-19, [tool-monitoring.md](tool-monitoring.md)) links to
  `#/repos/:repoId?session=<rootSessionId>&tab=logs&tu=<toolUseId>` (the team route
  `#/teams/:teamId/repos/:repoId?…` in a team view).
  `useRepositoryViewState.ts` reads the `tu` param (`targetToolUseId`) and passes it through
  `RepositorySessionsPanel` → `SessionDetailPane` → `SessionLogView`. Once the session is parsed,
  `findTurnIndexForToolUse` resolves the turn: the root turn's own calls, then its sub-agent tree
  (any depth), then the sub-agent logs the turn model did not attach, walked up `agentParentMap` to an
  agent some turn activated. A found turn goes to the target-turn state; either way the param is
  dropped right after (`clearTargetToolUse`, `replace: true`), so a reload or a later tab switch does
  not re-scroll. An unknown id just opens the Logs tab at the top. An `indirect` wrapper call without
  a `toolUseId` links to the session without `tu`.

### The `/logs` payload contract

`GET /api/v1/repositories/:repoId/sessions/:sessionId/logs` is `getSessionLogs` in
`server/src/logs/repositories.controller.ts`. The server writes the body as a **hand-concatenated
JSON string** (log bodies are spliced in as text, never parsed), so there is no server-side
response type to grep. The named types live only on the client: `SessionLogsData` and
`SubagentStats` in `client/src/viewer/api.ts` (the parser's narrower view is `SubagentStatEntry`
in `log-parser.ts`). `WorkflowRun` is the exception: declared in
`server/src/logs/workflow-extractor.ts` and mirrored by hand in `client/src/models/workflows.ts`.

- **Streaming (bounded memory).** The answer is **streamed one block of about 4 MB at a time**
  (`SessionLogsStreamService.writeLegacyLogs`, `server/src/logs/session-logs-stream.service.ts`):
  first every access check and every small figure is resolved from metadata only
  (`readTreeLogsMeta` in `server/src/logs/session-tree-logs-meta.ts` — the tree's log rows
  without bodies, root claude/artisyn first, then sub-agents by `sessions.session_id`; stats;
  workflows; advisor; attribution; harness), 404 / 422 are answered before any byte, then the
  bodies are read block by block (`LogBodyText`, `server/src/logs/body-blocks/log-body-text.ts`; a
  body still in `logs.body` comes through a cursor) in one read-only `REPEATABLE READ` transaction
  and written through the backpressure writer (`server/src/logs/streaming/response-stream.ts`). The
  open transaction holds a connection, so a client that reads nothing for 120 s
  (`CLIENT_STALL_TIMEOUT_MS`) is disconnected; a slow one that keeps reading is not. At most `SESSION_LOGS_MAX_CONCURRENT_STREAMS` (default 2) bodies stream
  per worker at once (`LogStreamLimiter`, FIFO, no timeout; a queued request leaves when its
  client closes). A failure after the first byte destroys the socket — the client sees a broken
  response, never a truncated 200 that parses.
- **`workflows`** come from `session_stats.workflows`, stored at ingest
  (`readStoredWorkflows`, `server/src/logs/stored-workflows.ts`, keys put back in extractor
  order); for a session the backfill has not reached yet they are extracted
  from the root claude body in the extraction thread (`TranscriptWorkflows`).
- **`main`** = the session's `artisyn` body spliced **before** its `claude` body (one array, artisyn
  lines first). No `claude` row → 404; a null body → 422.
- **Descendants** (`subagents`): every session below the root at any depth
  (`getDescendantSessionIds`), each `LEFT JOIN`ed only to its `claude-subagent` log row. A
  descendant without that row is dropped from `subagents` but still feeds the workflow linkage;
  `subagentStats` (`selectSubagentStats`) has its own guard — a `session_stats` row plus some
  transcript row, so an OTEL-only node is left out. Each entry ends with `cacheWrite5mTokens` /
  `cacheWrite1hTokens` (the TTL split of `cacheWriteTokens`, appended last so earlier keys keep
  their position), so a sub-agent's cost can be priced from its stats without its log body. A descendant's `claude` rows are never read. `parentSessionId` is the
  DB-authoritative immediate parent (`sessions.parent_session_id`) — the only reliable nesting
  source beyond depth 1 (see "Sub-agent nesting"). Each entry also carries `agentDescription` /
  `workflowPhase` (`string | null`; `sessions.agent_description` / `workflow_phase`, sent by hook
  `2.31.0`+ from the agent's `.meta.json`, see "Sub-agent meta labels" below). Both are optional
  on the client type, because an older server omits them.
- **`agent-` prefix rules.** Server-side ids are `sessions.session_id`, so `subagents[].sessionId`,
  `parentSessionId` (unless it is the root), every `subagentStats` key and every
  `workflows[].agentSessionIds` entry carry the `agent-` prefix. The client maps (`subagentLogsMap`,
  `agentParentMap`, `turn.agentActivations[].agentId`, the `subagentLogs` option of
  `parseSessionLogs`) are keyed by the **bare** id — strip the prefix when building them, re-add it
  when looking up `subagentStats` (`subagentStats['agent-' + id]`). A row whose id lacks the prefix
  (the legacy workflow `journal` upload) is ignored by the workflow linkage.
- **`workflows`** come from the root's `claude` body only (`extractWorkflows`), then
  `resolveWorkflowAgentLinkage` (`server/src/logs/workflow-linkage.ts`) fills `agentSessionIds` from
  `sessions.workflow_run_id` + `parent_session_id`. See "Workflow tool lifecycle" below.
- **`harnessSnapshot`** is loaded by the artisyn log **owner**, not the viewer (see "Special log
  event fields").
- Adding a field: extend the extras in `gatherSessionLogsMeta` (shared with the parts manifest),
  the tail string in `getSessionLogs` and `SessionLogsData`; keep it optional on the client if
  older cached responses may lack it.

### The parts API (manifest + one blob per request)

The viewer's replacement for one big `/logs` document (task 2026-11-23-session-logs-streaming,
DD-8, DD-11..DD-14). Server: `repositories.controller.ts` (`getSessionLogParts`,
`getSessionLogPart`) and `server/src/logs/session-log-parts.service.ts`; types:
`server/src/logs/dto/session-log-parts.dto.ts`. `/logs` stays for older clients and exports.

- **Manifest** — `GET …/sessions/:sessionId/logs/parts?teamId=`. Same access chain and errors as
  `/logs` (`resolveSessionLogsAccess`; 404 without a root claude row, 422 for its NULL body); no
  body is read (only the root claude body while the workflows backfill has not reached the
  session). `parts` lists every `readTreeLogsMeta` row whose body is not NULL, in the same order
  (root `claude`, root `artisyn`, then `claude-subagent` rows by `sessions.session_id`), each with
  `sessionId`, `logType`, `rev`, `parentSessionId`, `agentDescription`, `workflowPhase`,
  `workflowRunId`. The other keys (`subagentStats`, `rootStats`, `workflows`, `turnEndAdvisor`,
  `sessionAttribution`, `harnessSnapshot`) are the very objects `/logs` carries — both routes build
  them in one private method, `gatherSessionLogsMeta`.
- **`rev`** (DD-8) — `logs.body_rev` (a sequence value the `logs_body_guard` trigger assigns on
  every body write) when set, else `'u' + updated_at` in microseconds for a legacy row without one. Compare it only for equality: the sequence has gaps. A changed
  `rev` is what tells the client a part must be refetched (FR-4).
- **`blocks`** — `{ rev, lines, bytes }` per stored block, in order; absent while the body is still in
  `logs.body`. `rev` is the checksum of the block, with the suffix `-s` in the `artisyn` part of a
  viewer who is not the owner. When a log grows, all blocks but the last keep their `rev`.
- **`derivedLagging`** (DD-14) — true when an `upload_queue` row of one of the tree's sessions is
  still `pending` / `processing` more than `DERIVED_LAG_MS` (30 s) after `received_at`, or a
  `session_reextract_queue` row for the root is older than that. The viewer shows a muted "figures
  may lag" notice; nothing else depends on it.
- **Part body** — `GET …/logs/parts/:partSessionId/:logType?teamId=&rev=` answers the row's body
  as a JSON array of log lines. The client merges the root's artisyn lines before its claude
  lines, exactly as `/logs` `main` does (DD-4). `?rev=` is only a cache-buster.
  - Errors: the `/logs` access errors first; `logType` outside `claude` / `artisyn` /
    `claude-subagent` → 400; a `(partSessionId, logType)` not among the tree's rows with a body →
    404 `Session log part not found`.
  - Headers (mirroring `common/precompressed-static.ts`): `Content-Type: application/json;
    charset=utf-8`, `Vary: Accept-Encoding`, `ETag: "<rev>"`, `Cache-Control: no-store` (FR-15: every `/api` answer is `no-store`).
  - **`?block=<n>`** (0-based) answers only the lines of that block, with `ETag: "<rev of the block>"`
    and the same 304, gzip and `no-store`. Not a non-negative integer → 400; no such block, or a
    body not moved to blocks yet → 404. A client compares the ETag with the `rev` it expects and
    reloads the manifest when they differ.
  - **304** when `If-None-Match` names the current ETag — decided from metadata, so no body is
    read and no `LogStreamLimiter` permit is taken.
  - **gzip** when `Accept-Encoding` admits it: one gzip stream joined from the parts of the blocks
    (`log_blocks.gz`, built by `LogBodyGzService`; algorithm
    [log-body-blocks](algorithms/log-body-blocks.md)). A part that is missing is compressed on the
    way; `Content-Length` is sent only when all parts are stored.
  - **Without gzip** the text of the blocks is streamed. The ETag sent with a 200 is the revision of
    the bytes actually read. The stripped `artisyn` body is projected block by block.
  - The body is written under a `LogStreamLimiter` permit through the backpressure writer, like
    `/logs`; a failure after the first byte destroys the socket.
  - **Disk cache** (task 2026-11-24-session-parts-disk-cache, details in
    [session-part-cache.md](session-part-cache.md)). When the cache is on and the row has a numeric
    `body_rev`, `streamPart` first opens `<cache dir>/<logId>/<bodyRev>.json.gz`. **Hit**: one query
    reads only the revision; if the row is gone → 404; if the revision still matches, the first
    chunk is read before any header is set (a read failure falls back to the DB path), then the file
    is sent with the same headers / ETag as above (gzip as-is with `Content-Length`, or gunzipped),
    and its mtime is refreshed at most hourly. **Miss**: a gzip answer is written to the cache while
    it is sent; an aborted answer leaves no file. Hits still take a `LogStreamLimiter` permit.

### Client: loading a session in parts

Client side of the parts API (DD-13, DD-30..DD-33), in `client/src/viewer/pages/repository/`:

- **`session-parts/useSessionLogParts.ts`** — called by `useRepositoryData`. The manifest query
  keeps the historic key `['session-logs', repoId, sessionId, teamId]`, so the watermark, Refresh
  and every invalidator refetch only the manifest. Part queries are keyed
  `['session-log-part', repoId, sessionId, partSessionId, logType, rev]` with
  `staleTime: Infinity`: a changed `rev` refetches only parts already loaded, and the previous
  body stays on screen until the new one lands. The root claude + artisyn parts load with the
  session; sub-agent parts load only on `requestAgent(id, withDescendants)` / `requestAll()`, at
  most `PART_LOAD_CONCURRENCY` (3) at a time. `assemble-session-logs.ts` turns manifest + loaded
  parts into the legacy `SessionLogsData` (artisyn lines, then claude lines; `subagents` = loaded
  parts only), so views written against `/logs` keep their props. `subagentLogsMap` holds the
  loaded bodies; `agentParentMap`, `subagentMeta` and `knownAgentIds` cover every manifest part.
- **Watermark of the open session** — `useRepositoryData` polls the sessions list under its own
  key (`session-watermark-poll`, every `SESSION_POLL_INTERVAL_MS`) and compares the open session's
  pair of `endTime` and `updatedAt` with the pair its manifest was last read at. When either value
  changed it invalidates the manifest; when neither did, nothing is requested. Both are needed:
  `endTime` moves when a transcript arrives alone, `updatedAt` (when Log Hub last stored the
  `artisyn` log) moves with every upload of the hook log, which usually leaves `endTime` as it was
  ([session-time-span](algorithms/session-time-span.md)). The reload is silent: no "Loading updated
  session…" banner (only Refresh shows it), and the displayed session list is not refetched. With
  an older server that sends no `updatedAt`, the end time alone decides.
- **Loading in blocks** — a part with two or more `blocks` loads through `?block=<n>`
  (`session-parts/load-session-log-part.ts`), a root part three blocks at a time, a sub-agent part
  one by one; any other part loads whole. The `ETag` of each block must equal the `rev` in the
  manifest. When it does not, or the block answers 404, the manifest is read again and only the
  blocks with a new `rev` load, so a log is always one version. A new version of a loaded log also
  takes its unchanged blocks from the cached one: a live session refetches just its last block.
  `session-parts/log-load-store.ts` keeps the blocks of unfinished loads (a retry continues from
  them), the progress, and the lines shown so far, which grow only when the loaded part has
  doubled, so all parses together cost about two full ones.
- **Partial log** — `logsData` (`logsQuery.data`) stays undefined until the root logs are complete.
  The first blocks are `partialLogs` in `SessionPartsContext`; only `SessionLogView` may use them.
  It shows `LogLoadBar` ("Loading the log: 212 of 350 MB", "Block 53 of 88") above the prompts.
  When a block fails, the bar turns red, says that the log is not complete and offers Retry;
  `AllSessionPartsGate` shows the error with the same button. A log of one block shows no bar.
- **`session-parts/SessionPartsContext.tsx`** — `{requestAgent, requestAll, loaded, total,
  allLoaded, error, retry, logLoad, partialLogs}`, built in `RepositoryView` and provided by `SessionDetailPane` around the tab
  content; read with `useSessionParts()`. Outside a provider every request resolves at once and
  `allLoaded` is true.
- **`session-parts/AllSessionPartsGate.tsx`** — views that aggregate across the whole agent tree
  render only once every part is in: the tabs `bash`, the charts (`dashboard`, `context-growth`,
  `context-usage`, `agent-tree`, `timeline`, `tool-heatmap`, `call-tree`), `usage` and
  `harness-usage` (wrapped in `SessionTabContent`). It calls `requestAll()` on mount and shows
  "Loading session logs {n} of {m}" with a progress bar meanwhile. The header's Shell count badge
  and the MCP failure dot (`SessionDetailPane`) also wait for `allLoaded`; the pane's `usage` walk
  covers the root transcript only (tree figures come from `subagentStats`).
- **On-demand agents** — `AgentActivationItem` requests its agent (with descendants) on first
  open, shows "Loading agent log…" until the part arrives, and parses the log only while open.
  `ToolViewContext.openSubAgent` awaits `requestAgent(id, true)` before opening
  `WorkflowAgentModal` (the latest click wins). The `tu` deep link in `SessionLogView` calls
  `requestAll()` first, since the call may sit in any sub-agent's log.
- **Banners** — `SessionLoadBanners.tsx` (under the header) holds the "Loading updated session…"
  line and the non-dismissible amber `derivedLagging` notice.
- **Stable root totals (DD-31)** — `parseSessionLogs(…, {knownSubagentIds})` decides which agents
  are priced from their own transcript from the manifest's ids, not from the loaded
  `subagentLogs`, so the root's totals do not shift as parts arrive.
- **Pricing from stats (DD-32)** — `statsToTokenBreakdown(entry)` (in `log-parser.ts`) turns a
  `subagentStats` entry into a `TokenBreakdown` (`cacheWrite5m = cacheWrite5mTokens ??
  cacheWriteTokens`, `cacheWrite1h = cacheWrite1hTokens ?? 0`, so an older server still prices
  everything as 5m). `computeTurnDirectAgentCost` and `computeWorkflowCostPerToken` take
  `subagentStats` and price an agent whose part is not loaded from its stats entry (its `model`
  and the helper); a loaded agent is still priced from its transcript.
- **Export** — `session-export-runner.ts` loads the manifest and every part with the same
  fetchers (large parts block by block) and assembles them; it no longer calls `/logs`.

### Sub-agent meta labels (description / phase)

Plan: `docs/tasks/done/2026-10-21-workflow-agent-meta-labels/impl-plan.md` (DD-8–DD-13).

- **Meta map.** `buildSubagentMeta(subagents)` (`log-parser.ts`, next to `buildAgentParentMap`)
  returns a `SubagentMetaMap` = `Map<bareAgentId, { agentDescription, workflowPhase }>`, keyed by
  `stripAgentPrefix(sessionId)`; a missing field (old server) maps to `null`. It is built with
  `useMemo` wherever `agentParentMap` is derived from `logsData`: `useRepositoryData.ts`,
  `SessionLogView.tsx`, `CallTreeView.tsx`, `SessionChartsTab.tsx`. `parseSessionLogs` takes it as
  the `subagentMeta` option and copies non-null values onto `SubAgentNode.agentDescription` /
  `workflowPhase` (`buildSubAgentTree`); `buildAgentNodesForIds` takes it as a trailing argument
  (threaded `SessionLogView → PromptTurnList → PromptTurnItem`).
- **Helpers** (`workflow-agent-rows.ts`): `agentDescriptionText(v)` trims and returns `null` when
  empty; `cutAgentLabel(text)` is the `AGENT_LABEL_LIMIT` (60) "…" cut; `agentRowLabel(node)` =
  `cutAgentLabel(agentDescriptionText(node.agentDescription) ?? (cleanText(node.prompt) || node.agentId))`.
- **Label order, every view:** (1) the spawning Agent tool call's `description`, where the view
  has one; (2) else the meta description (`agentDescriptionText(subagentMeta.get(id)?.agentDescription)`);
  (3) else that view's old fallback.

| View | Label |
|---|---|
| Agents table (`WorkflowAgentsTable`) and its modal title | `agentRowLabel(node)`; the Task cell's hover `title` is unchanged (cleaned prompt, else agent id) |
| Turn Sub-agents tree (`SubAgentNode.tsx`) | `cutAgentLabel(description)` with `title` = full agent id and no `font-mono`; else `truncateAgentId(agentId)` (mono) |
| `AgentActivationItem.tsx` | `activation.description ?? metaDesc ?? agent-<id>` |
| Call Tree (`useCallTreeNodes.ts`) | `Agent: ${activation.description ?? metaDesc ?? agentId.slice(0, 20)}` |
| Charts (`chart-data.ts` `resolveAgent`) | `activation.description ?? metaDesc ?? agent-<id>` |
| "Open sub-agent →" modal (`ToolViewContext.tsx`) | caller's `label`; else `agentRowLabel(node)` when the node has a description; else `Agent <id 8>` |
| Session Map card | see [session-map.md](session-map.md) |

- **Phase column.** `WorkflowAgentsTable` shows a `Phase` column between Task and Duration only
  when some row of the run (nested rows included) has a non-empty `workflowPhase`; the cell is
  `cutAgentLabel(phase)` or a muted `—`. Row order and nesting are unchanged. Phase is shown in no
  other view.
- **Freshness.** The Logs and Charts tabs receive the meta when they refetch the manifest (the
  root's watermark, `endTime` or `updatedAt`, moves); a sub-agent upload alone does not move it — an existing
  limitation for all sub-agent data. The Session Map gets meta live through `/logs/delta`.

### Workflow tool lifecycle in transcripts

How a `Workflow` tool call becomes a `WorkflowRun` (`extractWorkflows`,
`server/src/logs/workflow-extractor.ts`):

1. **Call** — an assistant `tool_use` block with `name: "Workflow"` and an `id`. Its input names the
   workflow by `name` or by `scriptPath`.
2. **Launch result** — the matching `tool_result` on a `user` line. A launched call returns at once
   with `toolUseResult.workflowName`. A call **rejected before launch** (input validation, unknown
   script …) has `is_error: true` and its text wrapped in `<tool_use_error>`; it never gets a
   notification, so it must be shown as **failed** with that text as the summary — reading only
   notifications left such runs "running" forever.
3. **Completion** — a `queue-operation` line with `operation: "enqueue"` whose `content` is a
   `<task-notification>` (`<tool-use-id>`, `<status>`, `<usage>` as JSON or XML, `<result>` JSON
   that may be truncated, `<diagnostics>` carrying the `wf_…` run id). It can arrive long after the
   turn, and never if the session ends first.

Status: notification `completed` / `failed` wins; without one, `failed` when the launch result is
an error, else `running`. Name: input `name`, else `workflowName` from the launch result, else the
`scriptPath` basename. `wfId` comes only from the notification, so a running or rejected run has no
`agentSessionIds`. The session-list flag `has_workflow` counts the `tool_use` alone, so a session
whose only Workflow call was rejected still has the flag
([algorithms/session-list-flags.md](algorithms/session-list-flags.md)).

---

## Log Parser (`log-parser.ts`)

### Entry point

`parseSessionLogs(raw, options)` — read the options type in `log-parser.ts`; the inputs that come
from `/logs` are described in "The `/logs` payload contract" above.

- Filters non-object entries (null, strings, numbers) — silently skipped.
- Builds a `uuid → event` index and a `parentUuid → [childUuid[]]` map.
- Assigns 1-based global index to **all** `type=user` events (including non-qualifying ones).
- Identifies *qualifying* user events: `type=user`, `isSidechain` absent or `false`, `isMeta` absent or `false`,
  `toolUseResult.agentId` absent, `message.content` has at least one `type=text` block.
- Builds `PromptTurn[]` for each qualifying event. Everything inside this loop reads `turnEvents`, the
  lines of that prompt (`eventsOfUuids`), never all `events`: a walk over the whole log per prompt makes
  the parse quadratic (7 s instead of 0.15 s on a 500 MB log).
- Computes session-level `SessionSummary`.

### Token counting rules (critical — do NOT change without re-reading this)

Token sources and what to include:

| Source | Field | In `turn.tokenBreakdown`? | In `turn.ownTokenBreakdown`? |
|---|---|---|---|
| Main session assistant events | `message.usage` on `type=assistant` | Yes | Yes |
| Sub-agent final result | `toolUseResult.usage` on `type=user` where `toolUseResult.agentId` is set | Yes | **No** |
| Workflow `session_stats` fallback fold | `subagentStats['agent-<id>']`, gated on `workflowAgentIds` | Yes | **No** |
| Sub-agent streaming (per-response) | `data.message.message.usage` on `type=progress, data.type=agent_progress` | **Never** — double-counts sub-agent work | **Never** |

Double-counting was confirmed in 43/83 observed sessions. Excluding `data.message.message.usage` is intentional.

Every `TokenBreakdown` also carries the required TTL split `cacheWrite5m` / `cacheWrite1h`,
accumulated by `splitCacheWrite(usage)` in `log-parser.ts`: from `usage.cache_creation`'s
`ephemeral_5m_input_tokens` / `ephemeral_1h_input_tokens` when that object is present, and entirely
into the **5m** bucket when it is absent (older transcripts). The same fallback applies to the
sub-agent `toolUseResult.usage` fold and the workflow `session_stats` fold, so
`cacheWrite5m + cacheWrite1h === cacheWrite` holds at every level. Both fields are **required**
`number`s, not optional, so the invariant is structurally guaranteed at every construction site —
do not make them optional to avoid touching a call site. Server twin:
`splitCacheCreationTokens()` in `claude-extractor.ts`. See `llm-call-math.md` § 1.

Three more **required** `number`s on `TokenBreakdown` exist, for the same reason — an optional
field is a field some fold site forgets, and a forgotten field reads as a genuine zero:

| Field | Source on a raw `TokenUsage` | Semantics |
|---|---|---|
| `webSearchRequests` | `usage.server_tool_use.web_search_requests` | Billed **per request** at `model_pricing.price_web_search`, not per token. `web_fetch_requests` is not billed and is not counted |
| `inputFast` | `usage.input_tokens` when `usage.speed === 'fast'` | **Subset of** `input`, not extra tokens |
| `outputFast` | `usage.output_tokens` when `usage.speed === 'fast'` | **Subset of** `output`, not extra tokens |

`usage.speed` absent or `'standard'` contributes 0 to both fast fields, and `input` / `output` keep
their existing grand-total meaning — so `fast + standard = input` holds by construction and nothing
that already reads `input` shifts. Cost therefore prices fast mode as a *surcharge* on the total
(`llm-call-math.md` § 1–§ 2), never as a separate term added on top.

**Every fold in the table above must populate all three.** `breakdownFromUsage()` reads them
directly; the sub-agent `toolUseResult.usage` fold gets them from the same `usage` object; the
workflow `session_stats` fold reads them off the `subagentStats` entry, which is why
`GET :repoId/sessions/:sessionId/logs` grew `webSearchRequests` / `inputTokensFast` /
`outputTokensFast` per agent — without those the fold could only write 0 and would
under-report fast and web-search spend for workflow-driven sessions.

### `PromptTurn.ownTokenBreakdown` — scope

`ownTokenBreakdown: TokenBreakdown | null` is produced by `sumOwnAssistantTokenBreakdown(events,
uuidSet)` and sums **only** the turn's own in-scope `type === 'assistant'` events. It deliberately
receives neither the sub-agent `toolUseResult.usage` fold nor the workflow `session_stats` fold, so
it measures the main session's own cache behaviour rather than the whole descendant tree.
`turn.tokenBreakdown` is unchanged and keeps both folds.

It exists to back the per-turn **cache read ratio** chip (`cacheRead / (cacheRead + cacheWrite)`,
`n/a` at a zero denominator — see `llm-call-math.md` § 8). Because it is a strict subset,
a turn containing sub-agent work must yield an `ownTokenBreakdown` strictly smaller than its
`tokenBreakdown`; nested Skills/Tools rows carry no ratio at all. `null` means the turn had no
in-scope assistant events.

### BFS turn boundary rule

`collectTurnUuids` uses a BFS from the qualifying user event's `uuid` through the `parentUuid → children` map,
but stops at UUIDs of **other qualifying user events**. This keeps per-turn token counts from accumulating
across turn boundaries.

**Work time** is computed from timestamps; `turn_duration` events are not read (they show up only
in Raw Logs). A turn's `workTimeMs` is the timestamp of the **last assistant event** in the turn
minus the qualifying user event's timestamp (`null` when the turn has no later assistant event).
The assistant events come from a second, tighter BFS (`workTimeUuidSet`) that also stops at every
other turn-boundary user event — `<command-name>` lines that do not qualify as prompts.
A `<task-notification>` is **not** a boundary: when a turn hands work to a background agent or
workflow, the main thread stops and is later woken by the notification to finish the job; that
continuation belongs to the prompt, so the turn runs from the user pressing Enter to the last
answer before the next prompt. Tokens, context, tool calls and files keep using the wider
per-turn BFS above.
`totalWorkTimeMs` is the sum over turns. The server's `session_stats.work_time_ms`
(`claude-extractor.ts` `computeWorkTime`) follows the same rule without the parent chain: for each
prompt, the latest assistant timestamp after it and not after the next prompt, minus the prompt's
timestamp. Golden session GS-07 (`tests/golden/`) pins that a `<task-notification>` nobody answers
(five minutes after the last prompt) does not extend work time; S-SESS-03 step 6a pins that an
answered one does.

### Sub-agent nesting

Claude Code can spawn agents that themselves spawn further agents (orchestrator → chunk-agent →
research-agent, 3+ levels deep). Manual Playwright verification against a real historical session
 found that neither of the two transcript-content mechanisms below reliably captures nesting
beyond depth 1, because agents run in the background by default: a background-launched agent's
completion notification can arrive *after* its parent's own session/turn has already ended, so the
parent's own persisted transcript never receives it. One real parent agent was found with 8
genuine `Agent` tool_use calls but **zero** matching completions and **zero** `agent_progress`
events anywhere in its own saved log.

- `parseSessionLogs` accepts an optional `subagentLogs?: Map<string, Record<string, unknown>[]>`
  (agentId → that sub-agent's own raw event array; `SessionLogView.tsx` passes the same
  `subagentLogsMap` built from `logsData.subagents` that's also used for per-turn display). When
  present, each sub-agent's own log is parsed once; its uuids/completions are merged into the
  shared `eventIndex`/`completionMap`, and its `agent_progress` events (when present) are indexed
  by the *owning* agentId (`nestedProgressByOwner`) and pulled into each turn's tree via BFS. This
  feeds `buildSubAgentTree` (unchanged — parentToolUseID/parentUuid matching), but is a **defensive
  best-effort path only**: real captured sub-agent transcripts essentially never contain
  `agent_progress` events, so this rarely finds anything beyond what the root's own transcript
  already shows.

Sub-agents with no event having a non-empty `data.prompt` are omitted entirely.
Sub-agents absent from the completion map fall back to `subagentStats` (from `session_stats`, keyed by
`agent-<agentId>`) for `tokens` when available — this happens for Workflow agents whose `toolUseResult` never
carries inline `usage`. Only when neither source has data are `tokens`/`durationMs` left undefined; `durationMs`
has no fallback and is always sourced from `completionMap` only.

The turn-level "main" `tokenBreakdown`'s own `session_stats` fallback fold (`log-parser.ts`,
after `workflowAgentIds` is built) is explicitly restricted to agent
ids present in `workflowAgentIds` — a `Set` built once per session parse from
`workflows[].agentSessionIds` (stripped of the `agent-` prefix) — **not** to any agent whose inline
`toolUseResult.usage` happens to be null. Prior to this fix the guard only checked for a missing
`agentId`/`usage`, so a directly-activated, non-workflow `Agent` completion with null inline usage
(common for background-launched agents) was folded into "main" *and* summed again as the turn's
separate "+subagent" addend (`computeTurnDirectAgentCost`, below) — double-counting that agent's
cost in the displayed `main + subagents (+ workflows) = total` line. Restricting the fold to
confirmed workflow members keeps each agent's cost counted exactly once (see `llm-call-math.md` §6).

**Per-turn sub-agent cost rollup (the actually-reliable path):** the union logic lives in
`computeTurnDirectAgentCost(turn, subagentLogsMap, agentParentMap, pricing)` (`log-parser.ts`) —
**not** inline in `PromptTurnItem.tsx` — so it can be shared by two call sites that must stay
consistent: `PromptTurnItem.tsx`'s own `subagentCost` (its displayed "+subagent" addend) and
`SessionLogView.tsx`'s `costPerToken` estimate (see below), which sums it across every turn to
subtract directly-activated-agent cost out of the workflow-only rate's numerator. It unions three
descendant sources per turn-level `agentActivation`, in order of decreasing reliability:

1. **`collectDescendantAgentIdsFromParentMap`** (log-parser.ts) — the DB-authoritative source.
   `SessionLogView.tsx` builds `agentParentMap: Map<agentId, parentAgentId | null>` directly from
   `logsData.subagents[].parentSessionId` (both stripped of any `agent-` prefix) — this field comes
   from `sessions.parent_session_id` via the `/logs` endpoint (added specifically for this; see
   "The `/logs` payload contract" above) and is threaded down through
   `PromptTurnList` to `PromptTurnItem`. Since it reflects the DB linkage (Chunks 1-2's fix), it is
   correct at any depth regardless of what transcript content does or doesn't contain.
2. `collectDescendantAgentIds` — walks each agent's own transcript for `Agent` tool_use +
   `toolUseResult.agentId` completion pairs (kept as a defensive fallback for the case where the
   completion IS present — e.g. a foreground/blocking agent call).
3. The `SubAgentNode` subtree under `turn.subAgents` (agent_progress-derived, when present) — also
   purely defensive.

Each id in the union is priced independently via `extractSubagentStats`/`subagentLogsMap` at its
own model's rate, deduplicated across activations within a turn via a `counted` Set. If
`agentParentMap` is unavailable (e.g. an older cached response), sources 2-3 still apply; if all
three come up empty, the activation's own tokens are used, the simplest fallback.

### Nested `claude -p` runs are separate sessions (not grouped, by decision)

A session (or one of its sub-agents / workflow agents) can start another Claude Code process through
the Bash or PowerShell tool, e.g. `claude -p --allowedTools "Read,Grep,Glob" < prompt.txt`. Such a run
is **not** a sub-agent and is intentionally shown as an ordinary top-level session in the session
list, not nested under the session that launched it.

Why no linkage exists:

- To Claude Code it is a brand-new standalone session: its transcript is a top-level
  `~/.claude/projects/<slug>/<session-id>.jsonl`, not `<parent-session-id>/subagents/<agent-id>.jsonl`,
  and there is no sibling `.meta.json`. The hook therefore uploads it in the `claude` namespace, not
  `claude-subagent`, and `sessions.parent_session_id` stays `NULL` (the server writes that column only
  for `claude-subagent` uploads, `logs.service.ts` `upsert()`).
- The parent's transcript only holds a Bash `tool_use` with the command line, never the child's
  session id, so none of the three sources in "Sub-agent nesting" above can find it.

Recognising one: a top-level session whose first prompt is a templated instruction (for example the
algorithm-doc reviewer prompt from `scripts/algo-docs/review-prompt.md`), with `parent_session_id` and
`workflow_run_id` both `NULL`, whose time span falls inside another session of the same repo and user.
To confirm, grep the suspected parent's transcript directory (including `subagents/**`) for `claude -p`.
Observed example: the five reviewer sessions of 2026-10-20 21:23–21:34 UTC were started by agent
`a841ae90eb294635f` of workflow `wf_12ca9b05-ef4` inside session `5a834865-…` (`/adlc-lh:implement-deep`).

Research (2026-10-21, Claude Code on Windows), kept for the case the decision is revisited:

- In a hook of the nested process, `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID` are the **child's own**
  values; Claude Code overwrites them, so the parent id is not visible there. Hook input (stdin)
  carries only the child's `session_id`. No documented hook field, env var or registry file holds
  the parent session id of a separately launched CLI process.
- Non-`CLAUDE_*` environment variables **are** inherited. A parent `SessionStart` hook that appends
  `export SOME_VAR=<session_id>` to `$CLAUDE_ENV_FILE` makes the variable visible to the parent's Bash
  tool, and the nested `claude -p`'s hooks read it (verified end to end). The PowerShell tool does
  **not** read `CLAUDE_ENV_FILE` (a `.sh` file; confirmed while building the CLI tool wrapper, which
  for that reason wraps PowerShell through a `PreToolUse` `updatedInput` hook instead of the PATH
  export — see [tool-monitoring.md](tool-monitoring.md)), so a variable set this way never reaches a
  `claude -p` launched from PowerShell. Also, the link would point at the root session, not the
  workflow agent that ran the command.
- Alternatives considered: walking the OS process tree to the parent `claude` process (per-OS code,
  PID reuse), and a time-window heuristic in the UI (wrong when several sessions run in parallel in
  one repo).

Decision: none of these is implemented. A `claude -p` run is its own session and its cost is **not**
rolled into the launching session's tree (see `session-metrics-scope.md`).

The display formatters (`formatDuration`, `formatTimestamp`, `formatCompact` …) and
`getPromptText` / `stripSystemBlocks` are exported from `log-parser.ts` — reuse them rather than
writing a new formatter in a component.

---

## Tool calls (`tool-calls.ts`, `tool-outcome.ts`)

One module decides where a tool call is shown, how it is joined to its result and which call a
permission event belongs to. Nothing else in the client hard-codes tool names for this (the old
`SKIP` set, `fileToolNames` and `name === 'Agent'` checks are gone).

- **`allToolCalls` is the source.** `PromptTurn.allToolCalls` holds every call of the turn in call
  order (stable sort by `startedAt`, calls without a timestamp last), built by
  `buildAllToolCalls(extractRawToolCalls(events, {uuidSet}), buildToolResultIndex(events))`.
  `SubAgentNode.allToolCalls` is the same over the agent's own transcript, deduped by id (fork
  sub-agents repeat their parent's ids). Everything else derives from it:
  - `toolCalls` = section `'tool'`;
  - `files` = section `'file'` (`Read`/`Edit`/`Write`/`MultiEdit`/`Glob`) → `FileAccess`;
  - `skills` = section `'skill'` → `SkillInvocation` (skill content bytes as before);
  - section `'agent'` calls link to `agentActivations` / `subAgents` by `toolUseId`.
  - Chart counts read `allToolCalls` too: `turnToolCallCount` and the heatmap in
    `charts/chart-data.ts` (an image no longer counts on top of the call that returned it);
    the Summary band says "N other tool calls" for `toolCalls`.
- **Sections** (`toolSection(name)`): `TOOL_SECTION` maps the five file tools, `Skill` and
  `Agent`; every other name (Bash, PowerShell, MCP, `NotebookEdit`, the legacy `Task`, new tools)
  is `'tool'`. Rules and examples: `algorithms/tool-call-sections.md`.
- **Result index** (`buildToolResultIndex`): one pass per log, `tool_use_id` → `{content,
  isBinary, isError, timestamp, interrupted, bytes, uuid, denialKind}`; the first result for an id
  wins. `denialKind` is the result line's top-level `toolDenialKind` (`user-rejected`,
  `permission-rule`, `automode-blocked`, `interrupted`). It replaced four per-call linear scans
  and is also used by the Shell tab.
- **Status** (`outcomeToStatus` over `classifyToolOutcome`): no result → `'missing'` ("output not
  captured"); `interrupted`, a `denialKind`, or a rejection marker on an `is_error` result →
  `'rejected'` ("⊘ rejected", "⏸ interrupted" when `interrupted`, tooltip from `denialKind`);
  other `is_error` → `'error'` ("✗ error"); a background MCP call (below) → `'background'`
  without a notification, else `'success'` / `'error'` by its `<status>`; else `'success'`. A
  marker in a successful result is
  ordinary output. The Statistics walker (`usage/session-usage-derive.ts`) and the server twin
  `server/src/logs/tool-stats.ts` use the same rule. Rules and examples:
  `algorithms/tool-call-outcome.md`.
- **Timing:** `startedAt` = the `tool_use` line's timestamp, `endedAt` = the `tool_result` line's,
  `durationMs` = their difference when both exist and it is ≥ 0.
- **Section rows carry status (DD-21):** `FileAccess`, `SkillInvocation` and `AgentActivation`
  gain `toolUseId`; files and skills also `status`, and files `error` (the result's first line, cut
  to `FILE_ERROR_MAX_CHARS` = 200). A failed or rejected Read gets no `bytes` / `estTokens`.
- **Permission attribution** (`attributePermissionEvents`, once per log — main and each
  sub-agent): artisyn `PermissionRequest` / `PermissionDenied` events (`extractPermissionEvents`)
  set `permissionRequested` / `permissionDenied` on the call they belong to, in any section. An
  event with `tool_use_id` (`PermissionDenied` from hook 2.24.0) takes that call; otherwise the
  same-name calls pending within `PERMISSION_WINDOW_MS` = 2000 are scored by input (equal 3,
  subset 2, no input 1), the best wins and a tie goes to the latest start at or before the
  event. No match → counted in `ParsedSession.unattributedPermissionEvents` (diagnostics only);
  there is no name-only fallback.
- **Steps:** each `AssistantStep` has `toolCallIds` parallel to `toolCallNames` /
  `toolCallSummaries` / `toolCallInputs` (named `tool_use` blocks only; `''` for a block without
  an id), concatenated when consecutive lines of one response are merged. The Context Growth step
  modal looks them up in `turn.allToolCalls`.
- **`ParsedSession.repoRoot`** (display only): the effective repo root of path normalisation when
  non-empty, else the first main event's `cwd`; forward slashes, no trailing slash, `''` when
  unknown. `ToolViewProvider` passes it to the tool views, which show paths repo-relative with
  `toRepoRelative` (`packages/bash-view/src/display-paths.ts`, `@loghub/bash-view`). Copy actions use the original text.

### Background MCP calls (CC ≥ 2.1.212)

Since Claude Code 2.1.212 an MCP call still running after a few seconds is moved to a background
task: its `tool_result` is only an ack ("… It was moved to the background as task `<id>` …"), and
the real end arrives later as a `<task-notification>`. `session-log/background-mcp.ts` is the client
twin of `server/src/logs/background-mcp.ts` (rules, notification sources and the server side:
[tool-monitoring.md](tool-monitoring.md) § "Background MCP calls").

- **Detection (shape only, old and new CC):** the call name starts with `mcp__`, the result is not
  `is_error: true` (`isBackgroundCandidate`), and the **full** result text matches
  `BACKGROUND_ACK_RE` (`matchBackgroundAckTaskId`, never the 200-char scan cut). No match — old
  CC, in-session MCP calls, Bash `run_in_background` acks — keeps today's handling.
- **Notifications** (`collectBackgroundTaskNotifications(events)`): string-content user lines
  starting with `<task-notification>` (which `buildToolResultIndex` skips) and `queue-operation`
  `enqueue` lines (local `QueueOperationLine` guard, no `TelemetryEvent` change); the user line
  wins for the timestamp, the enqueue is the fallback (a `-p` run that ends its turn writes only a
  `failed` enqueue).
- **Result index** (`buildToolResultIndex`): such a result gets `background: {taskId, status}`
  (`status` null without a notification). With a notification its `<result>` (or `''`) replaces
  `content` and `bytes`, and its time (`new Date(ts).toISOString()`) replaces `timestamp`, so the
  Logs modal output and `durationMs` (`endedAt − startedAt`) show the real end. Without one,
  `content` is `backgroundPendingText(taskId)` instead of the ack, and `buildAllToolCalls` gives
  the call no `durationMs` (the ack time is only the hand-off). A live session's later upload with
  the notification turns the call into its real result.
- **Status** (`outcomeToStatus`, DD-4 of the plan, also in `algorithms/tool-call-outcome.md`):
  no notification → `'background'`; `completed` → `'success'`; any other status → `'error'`; no
  `interrupted`, no `denialKind`. `classifyToolOutcome` gives `unresolved` / `success` / `failure`,
  so a call that may still be running never inflates the failure rate.
- **Badge** (`StatusBadge.tsx`): `⧗ background`, the `missing` badge's muted style, tooltip
  "Moved to the background; no completion notification in this log (still running, or the session
  ended first)."
- **Duration:** the Logs modal header shows `⏱ <duration>` for `mcp__*` calls as well as
  Bash/PowerShell (`ToolCallView.tsx`). The Statistics walker (`usage/session-usage-derive.ts`)
  uses the notification time first, source `backgroundTask`, labelled "background task
  (notification time)".

The four PoC shapes: `new-full` (user line + enqueue: `slow_echo` ✓ 8.1 s, `slow_fail` ✗ 10.0 s),
`new-close` (enqueue only, `Task failed: Connection closed`: ✗ 10.3 s), `new-live` (no
notification: `⧗ background`, no duration, the "No result in this log" text) and `old-full` (CC before 2.1.212: ✓ 8.0 s, unchanged). The
server's per-session `session_tool_stats` of sessions stored before this change keeps the ack-based
numbers until re-ingest or `recompute-all-sessions`. Re-capture with the PoC
`docs/pocs/2026-11-09-1318-mcp-mock-old-new-cc/` when Claude Code changes the wording or shape.

### Shared tool view (`tool-call-view/`)

- **`ToolViewProvider`** is mounted by `SessionDetailPane` around the whole tab content, so every
  tool view of every tab (Logs, all three `ContextGrowthChart` mounts, Shell) gets
  `{repoRoot, openSubAgent}`. It owns one `WorkflowAgentModal` that `openSubAgent(agentId,
  label?)` opens with the agent's transcript from `subagentLogsMap` (a no-op without one).
  Outside a provider `useToolView()` returns `{repoRoot: ''}`.
- **`ToolCallView`** `{call, charsPerToken, turnFiles?, subAgents?, defaultOpen?}`: header =
  tool badge, `StatusBadge` (status and permission badges), `≈N tok`, and `⏱` duration for
  Bash / PowerShell. Body by tool: any name with `shellOfTool(name) !== null` (`Bash` → `'bash'`,
  `PowerShell` → `'powershell'`, `@loghub/bash-view` `shell.ts`) → `BashCommandView` with that
  `shell` — PowerShell calls get the same formatted view as Bash, there is no `forceFallback`
  any more; section `'file'` → `FileToolBody` (repo-relative path, range, size from
  `turnFiles`, input JSON, "File content is not stored" for Read); `Agent` → `AgentToolBody`
  (description, prompt, "Open sub-agent →"); anything else → `GenericToolBody` (JSON). Output
  always goes through `ToolOutputBlock` (`TRUNCATE_AT` = 20 000 chars, show all / less, copy of
  the full output, `N lines · X KB · ≈Yk tok`).
- **`BashCommandView`**: caption (`description`, `timeout` / background chips) → WORKING DIR →
  FILES (`BashFileSummary`) → COMMAND (Formatted | Raw toggle, "N lines (was M)", "⧉ Copy
  original" = `input.command` — for PowerShell the `stripLhWrap` text, i.e. without a defensive
  `__lhWrap` wrapper prefix —, `HighlightedScript` with line numbers, heredoc / here-string folds
  and a colour legend) → OUTPUT. FILES lists removed paths (`files.deleted`: Bash `rm` / `rmdir`,
  PowerShell `Remove-Item` and its aliases) in Changes with a muted `(deleted)` suffix.
  `useBashView(command, shell)` builds with `buildShellView` and highlights with `highlightBash` /
  `highlightPowerShell`; `useBashViews(rows)` loads only the parsers of the shells present in the
  rows.
- **Per-shell WASM loading:** each shell has its own browser entry, reachable only through
  `import()` — `lib/bash-view/browser-parser.ts` (`getBrowserBashParser`, `HIGHLIGHT_QUERY`) and
  `lib/bash-view/powershell-browser-parser.ts` (`getBrowserPowerShellParser`,
  `PS_HIGHLIGHT_QUERY`); both call `loadTreeSitterParser(key, assets)` in `bash-parser.ts` (one
  cached promise per shell, a failure is not cached, `Parser.init` once per page). So a Bash-only
  session never requests `tree-sitter-powershell-<hash>.wasm` (~1.1 MB), and neither grammar is in
  the main bundle. The raw text shows while loading and when a command cannot be parsed. Rules and
  examples: `algorithms/bash-command-view.md` and `algorithms/powershell-command-view.md`.

---

## Types (`types.ts`)

Read the fields in `types.ts`; only the rules a field list does not show are kept here:

- `WorkflowRun` is not declared in `types.ts`: it is re-exported from
  `client/src/models/workflows.ts` (a hand mirror of the server type, see the `/logs` contract).
- `PromptTurn.allToolCalls` is the source; `toolCalls`, `files`, `skills` are derived from it
  (see [Tool calls](#tool-calls-tool-callsts-tool-outcomets)).
- `TokenBreakdown`'s TTL split and fast / web-search fields are **required** on purpose (see
  "Token counting rules").
- `FileAccess.category` is a free-form string from `resolveFileCategory` / `RepoConfig`, not a fixed
  union; `bytes` / `estTokens` exist only for a successful Read.
- `ClaudeMdFile.role` absent means `'claude-md'` (old sessions).
- `SessionSummary.skillDefinitions` is absent without a harness snapshot.

---

## MCP Burden Display

### MCP servers in the startup context

The old System Context panel's "MCP Servers" block (a `toolCount × 150` token guess) is gone. The
per-server startup cost — deferred tool-name bytes plus `mcp_instructions_delta` instruction bytes,
status, tool count and names loaded on demand — is the `mcp-server` partition of the System context
anatomy tab ([System Context Anatomy Tab](sysctx-anatomy-tab.md)).

`summary.deferredTools` is still populated by the log parser from all `deferred_tools_delta` event
payloads; the Context Usage chart reads it (`charts/context-usage/context-data.ts`).

### ToolCallRow — MCP tool label

There is no `ToolCard` component. Tool rows are rendered by `ToolCallRow` in `prompt-turn-helpers.tsx`, using
two helpers on `call.name`:
- `getOtherToolStyle(name)` gives `mcp__`-prefixed tools a distinct violet badge color (vs. amber for `Bash`,
  sky for `WebFetch`/`WebSearch`, muted for everything else).
- `formatOtherToolName(name)` strips the `mcp__` prefix and rejoins the remaining `__`-separated segments with
  `:`, e.g. `mcp__playwright__browser_click` → `playwright:browser_click`. This is a single combined
  `server:tool` label in one badge — not a separate server-name pill plus a bare tool name.

### SessionInfoTab — MCP Usage section

A collapsible "MCP Usage" section is rendered when `parsedSession.mcpCalls` has at least one entry. It shows:
- Per-server grouping: server name + total calls for that server.
- Per-tool breakdown within each server: tool name + individual call count.

`mcpCalls` is a flat `Record<string, number>` keyed by full tool name (`mcp__server__tool`); the UI groups by the server segment.

---

## Error / loading states (`SessionLogView`)

| Condition | Display |
|---|---|
| `isLoading=true` | Centered spinner |
| `ApiError(403)` | "No access" |
| `ApiError(422)` | "Log data is unavailable for this session." |
| Any other `ApiError` (401, 404, etc.) | "Failed to load session logs. Please try again." |
| Non-`ApiError` | "Failed to load session logs. Please try again." |
| Empty / all-system turns | "No user prompts found in this session." (from `PromptTurnList`) |

---

## Session Summary Stats

Session-level summary metrics are displayed in `SessionInfoTab.tsx` (the Info tab), not as a standalone panel in the log view. Metrics include prompts, total tokens (with breakdown), work time, cost, max context, skills used, and file stats.

The top of the Logs tab holds only `StartupContextLine` — one line with the exact startup token
total and a "View anatomy →" link. The former collapsible System Context panel (Files / MCP / Tools /
Skills / Agents / Rules tabs and five detail modals) was removed; its breakdown lives in the
**System context anatomy** tab — see [System Context Anatomy Tab](sysctx-anatomy-tab.md).

### `summary.claudeMd` — sources and merge

`summary.claudeMd` (Session Info, Call Tree, Context Usage)
is the union of three sources, built in `log-parser.ts` with the helpers in `instruction-files.ts`:

1. the harness snapshot's `systemContext` (hook ≥ 2.22.0; the only source for Claude Code versions
   before ~2.1.280);
2. every `attachment.type === "instructions"` line of the Claude log — `files[]` with `path`, `type`
   (`User` / `Project` / `Local`) and `content` — the initial context;
3. the per-turn `nested_memory` injections (`turn.rulesInjected`) — loaded during the session; they
   carry an internal `onDemand: true` that the UI does **not** show (only name/path, type, size and
   tokens are kept).

Only path, type (`typeLabel` = attachment `type` lowercased; snapshot-only files fall back to the
role: `local-md` → `local`, `user-md` → `user`, else `project`) and UTF-8 size are kept — **file text is never stored or shown**, from any source (the rule `content` the snapshot
carries is dropped). User-type paths are rewritten to
`~/.claude/<rest>` at extraction time and are skipped by the repo-root auto-detection and path
normalisation. The merge runs after normalisation, keyed by the path with `\` → `/` lowercased, in
the order snapshot → `instructions` → on-demand (later wins, first-seen order kept); `totalBytes` is
the sum over the merged set. Call Tree and Context Usage skip `onDemand` files because those bytes
are already counted per turn via `rulesInjected`.

---

## Prompt text extraction pipeline

Prompt text in `type=user` events may contain XML-like system blocks injected by Claude Code. The display pipeline strips these before rendering.

> There used to be a separate `<ide_opened_file>` extraction step (`extractIdeOpenedFiles()` / `IdeOpenedFile` in `prompt-turn-helpers.tsx`, `stripIdeContext()` in `session-list-helpers.tsx`) that pulled IDE-opened-file mentions out of the prompt text and rendered them as filename badges. That code no longer exists anywhere in `client/src/` — it was removed with no replacement. IDE-opened-file text is no longer specially extracted or badged; it is only affected by the generic stripping described below.

`stripSystemBlocks` (`log-parser.ts`) removes Claude Code system XML blocks; `cleanText`
(`prompt-turn-helpers.tsx`) additionally strips every remaining `<tag>` and collapses whitespace.

### Rendering in `PromptTurnItem`

1. `stripSystemBlocks(getPromptText(turn))` → `rawText`
2. `cleanText(rawText)` → `displayText` (used for the collapsed one-line preview)
3. If `displayText === ''`, the trigger shows `(system message)` in italic muted text
4. The expanded collapsible body (rendered by `PromptTurnPromptText.tsx`) shows `rawText` verbatim (XML system blocks stripped, but otherwise unstripped — including any raw `<ide_opened_file>` tags, whitespace, etc.)

### Rendering in `SessionItem` (session list)

`session.firstPrompt` is the server-returned first prompt string, truncated directly via `truncate(text, 50)` in `session-list-helpers.tsx` — no stripping or filtering is applied before truncation.

---

## Prompt Turn Item

Each qualifying user event renders:
- Header: `✦` symbol + timestamp (`YYYY-MM-DD HH:mm:ss` or `—`) + work time (with clock icon and tooltip)
- Collapsible prompt text (collapsed by default; no character truncation), rendered by `PromptTurnPromptText.tsx`; expanded body shows raw text after `stripSystemBlocks` only (not `cleanText`)
- Metrics row: token breakdown (Input / Output / cache_r / cache_w / cache_ratio), optional cost, context tokens (each omitted if null)
  - `cache_ratio` is an emerald pill inserted after `cache_w`, computed from
    `turn.ownTokenBreakdown` (main-session assistant events only, see above) — so it can and does
    differ from a ratio derived from the displayed `cache_w`. Hovering opens a `DetailTooltip` with
    Cache read / Cache write — 5m TTL / Cache write — 1h TTL / **Cache write total (denominator)**
    rows, a mono formula line and a footnote stating the main-session-only scope. A zero
    denominator renders a muted slate `n/a` pill, never `0.0%`. Nested Skills/Tools rows carry no
    ratio.
  - Cost format when no extras: `Cost $X.XX` (violet, with `CostBreakdownTooltip`)
  - Cost format when subagents or workflows present: `$main + $subagents + ~$workflows = $total`; subagent in orange, workflow estimate in amber with `~` prefix
  - Workflow cost rate uses `subAgentCost / totalWorkflowTokens` (DB-accurate) when `session.totalCost` is available; falls back to main session average rate otherwise. Passed as `costPerToken` via `SessionLogView → PromptTurnList → PromptTurnItem`. `subAgentCost` here is `sessionTotalCost - mainCost - directAgentCost`, where `directAgentCost` is the sum of `computeTurnDirectAgentCost` across every turn (the same directly-activated-agent cost already shown per-turn as "+subagent") — subtracted so that cost doesn't also leak into the workflow-only rate's numerator.
- Skills section (omitted if empty): skill name + estimated tokens; duplicate occurrences show a `"dup"` text badge in `text-muted-foreground/60`; a failed / rejected `Skill` call shows a red ✗ / amber ⊘ (`StatusMark`); a row with a call is clickable and opens `ToolCallDetailModal`
- Rules section (omitted if empty): rule name + estimated tokens
- Tools section (omitted if empty): tool call rows (`StatusBadge`: status and permission badges); the preview cell (`tool-call-row-preview`) leads with `input.description` when it is a non-empty string, then the remaining input as muted `key=value` text; clicking opens `ToolCallDetailModal`
- Files section (omitted if empty): grouped by category (`'code'` first, then others); Glob entries append `(N)` — the raw `globMatchCount`, no unit word; a failed / rejected call shows a red ✗ / amber ⊘ before the path (`title` = `error`) plus its permission badges; a row with a call (`toolUseId` found in `allToolCalls`) is clickable and opens `ToolCallDetailModal`
- Images section (omitted if empty): one `ImageRow` per `image` block inside a `tool_result`
  (`extractImagesInTurn` in `log-parser.ts`; pasted images are not counted). Size, width and height
  come from `readBinaryInfo` of `@loghub/binary-stub`: the stub fields (`bytes` / `width` /
  `height`) that the hook (4.2.0+) or the server ingest wrote in place of the base64 payload, else
  — for a body stored before stubbing — decoded from the base64 `data`, so a stubbed and an
  unstripped copy of the same image show the same row. PNG and JPEG get `W×H` and `~N tok`
  (`estimateImageInputTokens`, [llm-call-math.md](llm-call-math.md) §4); other formats show the size
  only. Stub shape: [log-schema/user-message-types.md](log-schema/user-message-types.md) §4,
  algorithm [transcript-binary-stub.md](algorithms/transcript-binary-stub.md)
- Agent activations section (omitted if empty): `<AgentActivationItem>` per activation; Agent calls with neither an activation nor a sub-agent node (e.g. "Concurrent subagent limit reached", a background fork) are listed under the Agents header as compact clickable rows (`Agent` badge, description, `StatusBadge`)
- Sub-agents section (omitted if empty): `<SubAgentNode depth={0}>` per root agent
- Workflows section (omitted if `turn.workflows` is empty): purple left-border section; `<WorkflowNode>` per run; turn header also shows `⚡ N workflow(s) · duration` badge in purple when present

### WorkflowNode stats strip

When a `WorkflowRun` is expanded, the stats strip shows: `N agents · M tokens · ~$cost · P tool uses`. The cost is in amber with a `~` prefix (rough estimate). It is computed as `wf.subagentTokens × costPerToken` where `costPerToken` is the DB-accurate rate when available (see Metrics row above). The `N agents` count prefers `agentNodes.length` (the resolved `agentSessionIds` forest, below) over the self-reported `workflow.agentCount` whenever `agentNodes` is non-empty; it falls back to `agentCount` for a running/legacy/unresolvable workflow where `agentSessionIds` is `[]`.

### Workflow "Agents (N)" drill-down

`WorkflowRun.agentSessionIds` (server-resolved, `agent-<id>`-prefixed, full multi-level linkage — a
workflow's direct agents plus their own regular Task-tool sub-agents at any depth) is turned into a
`SubAgentNode[]` forest per workflow and rendered as an "Agents (N)" block inside `WorkflowNode`,
sitting between the Summary and Findings blocks. It is not collapsible: a plain "Agents (N)" caption
followed by a table (`WorkflowAgentsTable.tsx`), shown as soon as the workflow node is open (one
nesting level less than the old Agents collapsible). It is not the `SubAgentNode` tree (the
turn-level Sub-agents section keeps the tree). Omitted entirely when the forest is empty
(running workflow, pre-migration/legacy session, or an unresolvable link) — no error state.

- `PromptTurnItem.tsx` computes this per workflow: `wf.agentSessionIds.map(stripAgentPrefix)` (the
  prefix must be stripped before use — `agentParentMap`/`subagentLogsMap` are bare-id-keyed; the
  maps are keyed by the bare agent id) passed into `buildAgentNodesForIds(ids, agentParentMap,
  subagentLogsMap, subagentStats)`, memoized per `turn.workflows`/`agentParentMap`/
  `subagentLogsMap`/`subagentStats`, and keyed by `wf.toolUseId`.
- `buildAgentNodesForIds(agentIds, agentParentMap, subagentLogsMap, subagentStats?)`
  (`log-parser.ts`) restricts nesting to exactly the given id set — a root is any id whose parent
  (per `agentParentMap`) is absent or falls outside the set. Per-agent prompt comes from
  `firstUserPromptText` on that agent's own transcript (`subagentLogsMap.get(agentId)`), since
  workflow agents have no `Task`/`Agent` tool_use in the root session's transcript to source a
  prompt from the usual way; tokens/model come from `extractSubagentStats` on the same transcript,
  falling back to `subagentStats['agent-'+agentId]` (the `session_stats`-derived totals) when the
  transcript itself carries no inline usage. An id absent from `subagentLogsMap` is skipped.
  Output order is the `agentIds` input order (the server's BFS order); sorting happens only in
  `orderAgentRows` (below).
- **Timing.** `agentLogTimeSpan(logs)` (`log-parser.ts`) scans the same transcript: only records
  whose `timestamp` is a string `Date.parse` accepts count; `startMs` is the minimum and `endMs`
  the maximum. `buildAgentNodesForIds` spreads `startMs` when defined and
  `durationMs = endMs − startMs` when both are — so the agent modal's Duration line now shows
  for workflow agents too.
- `subagentStats` is threaded `SessionLogView.tsx` (`logsData?.subagentStats`) →
  `PromptTurnList.tsx` → `PromptTurnItem.tsx`, alongside the existing `subagentLogsMap`/
  `agentParentMap`/`pricing`/`sessionModel` props. `PromptTurnItem` also passes `subagentLogsMap`
  to `WorkflowNode`, which passes it with `pricing`/`sessionModel` to `WorkflowAgentsTable`.

#### The agents table (`WorkflowAgentsTable.tsx`)

- **Columns:** `#`, Task, Duration, Tokens, Cost. Styling follows `SessionInfoWorkflowsSection`
  (`border-collapse`, uppercase `text-[10px]` muted header, right-aligned mono numeric cells,
  `hover:bg-muted/30` rows); the table is `table-fixed` and capped at `max-w-4xl`.
- **Ordering and numbering:** `orderAgentRows(agentNodes)` (`workflow-agent-rows.ts`, memoized)
  sorts each sibling group stably by `startMs` ascending (nodes without `startMs` last, in input
  order), walks depth-first so a parent is followed by its own children, and numbers rows `1`,
  `2`, `2.1`, `2.1.1`. Nesting is never changed. Full contract and examples:
  [algorithms/workflow-agent-rows.md](algorithms/workflow-agent-rows.md).
- **`#` cell:** a `<button aria-haspopup="dialog" aria-label="Open agent N">` holding the number
  in `font-semibold text-purple-700 dark:text-purple-300` — the keyboard way to open the modal.
- **Task cell:** the label from `agentRowLabel(node)` — `cleanText(node.prompt)`, falling back to
  `agentId` when that is empty, truncated to 59 chars + `…` when longer than 60
  (`AGENT_LABEL_LIMIT`); the cell's `title` is the untruncated cleaned text (or the id). Under it,
  the id line: `truncateAgentId` (12 chars, `prompt-turn-helpers.tsx`) plus a `CopyButton` that
  copies the full bare id. Nested rows are indented 16px per depth level, get a muted `↳ ` prefix
  and an 11px label (12px for roots).
- **Formats:** Duration is `formatDuration(durationMs)` from `log-parser.ts` (`h:mm:ss`, the same
  formatter as the detail's Duration line); Tokens is `formatTokens(input + output + cacheRead +
  cacheWrite)`; Cost is `formatCost(computeCost(tokens, pricing[node.model ?? sessionModel]))`
  (4 decimals). Missing data shows `–`.
- **No inline expansion:** rows never expand in place (an inline detail row inside the already
  nested workflow node was unreadable). A row click or the `#` button sets the table's `openAgent`
  state and opens that agent in `WorkflowAgentModal`. Nested agent rows are always rendered.
- **Test hooks:** each agent row is `<tr data-testid="workflow-agent-row" data-agent-id={bareId}>`.

#### One agent's session (`WorkflowAgentModal.tsx`)

- Props: the `agent` node, the row label, `logs = subagentLogsMap.get(agentId) ?? []`, the whole
  `subagentLogsMap` (so the agent's own sub-agents resolve), `pricing`, `sessionModel`; both tabs
  use `model = agent.model ?? sessionModel`.
- No extra network call and no extra access gate: the logs are the ones the session's `/logs`
  payload already loaded for this viewer.
- Parsing: `parseSessionLogs(logs, { isSubagent: true, pricing, subagentLogs })`, memoized while
  the modal is open; the one result feeds both tabs.
- Layout: `Dialog` with `DialogContent` `max-w-5xl h-[85vh] flex flex-col`; the title shows the
  label and the id in `font-mono text-xs`. Below it, two tabs with local state (a transient modal,
  not page state, so not in the URL), "Logs" by default:
  - **Logs** (`data-testid="workflow-agent-logs"`): the very same `PromptTurnList` the Logs tab
    renders, over the agent's own turns — header, tokens/cost, Skills, Rules, Tools, Files.
  - **Raw logs** (`data-testid="workflow-agent-raw-logs"`): the very same `RawLogsTab` the Raw Logs
    tab renders, with `parsedSession` = that parse, so the records group under `TurnHeader` rows.

### SessionInfoTab cost table

Two indented `↳ 5m TTL` / `↳ 1h TTL` sub-rows (violet band) sit under the **Cache write** row,
each with its own $/M and Cost cells; they always sum back to the row above them. Below the
table, the long-standing `cacheHitRate` row is labelled **"Cached input share"**
(`cacheRead / (input + cacheRead)`, unchanged behaviour including its `0` case) and a separate
**"Cache read ratio"** row (`cache read ÷ (cache read + cache write)`) sits beside it — two
different metrics that were previously easy to confuse. Tooltips in this file are plain HTML
`title=` attributes, not `DetailTooltip`.

The Tokens & Cost table shows a **Sub-agents** row (`session.totalCost - derived.totalCost`) when DB-tracked sub-agent costs exist. A **Workflow agents** rough-estimate row is shown when `workflowSubagentTokens > 0`, unless both `subAgentCost` and `workflowEstimatedCost` are known (non-null) AND `subAgentCost >= workflowEstimatedCost × 0.5` — i.e., it is shown by default (including whenever `subAgentCost` is still `null`, the common case right after workflow agents run but before their JSONL cost is uploaded), and suppressed only once DB-tracked sub-agent cost reaches at least half the rough workflow estimate. The workflow estimate uses `derived.totalCost` (main session only) as the base rate to avoid circularity.

### SessionInfoTab Workflows section

Collapsible section, omitted entirely when the session ran no workflows (`workflowStats === null`, computed by flattening every `turn.workflows[]` across the session). Shows: a "Workflows run" count (with failed/running counts appended when non-zero); a table with one row per `WorkflowRun` — name (⚡ prefixed), status pill (green completed / red failed / blue running), duration, agent count (`agentSessionIds.length` when resolved, else the self-reported `agentCount` — same authority rule as design decision 8 elsewhere), tool uses, tokens — plus a totals row and an "Est. workflow cost" row reusing the same `workflowEstimatedCost` value as the cost table above.

---

## Context Growth steps (`charts/context-usage/`)

The Context Growth chart (`ContextGrowthChart.tsx`; mounted by the Context Growth session tab, the Charts
dashboard and the Summary tab's extended details) composes `TurnBreakdownDialog`,
`ContextGrowthSubStepRow`, `StepDetailsModal`, `step-bars.ts` and `step-label.ts`.

- **Step delta rule** (`stepBars(turn)`): step row `si` before the last has `prior =
  steps[si].contextTokens`, `total = steps[si+1].contextTokens`, `delta = total − prior` — the
  step's own output plus the tool results it brought back. The last row has `delta = null` and
  shows `—` with no growth segment. Negative deltas are kept (`−3k`, zero-width segment).
  `formatStepDelta` prints `Math.round(delta / 1000)` + `k`, with `+` / `−`. The bar, the right
  label, the tooltip line and the modal header all use it. The sum of the deltas equals
  `contextTokens − contextTokensStart` except in compaction turns.
- **Clickable step rows** (`ContextGrowthSubStepRow`): `role="button"`, `tabIndex=0`, hover
  highlight and a "details →" hint; click or Enter / Space opens `StepDetailsModal`. The tooltip
  stays. Single-step turns, turn rows and compaction rows are not clickable.
- **Step modal** (`StepDetailsModal`, a sibling `Dialog` so the chart's expansion and scroll
  survive): title `Turn #N · Step k`, the delta and the time; one collapsible `ToolCallView` per
  `step.toolCallIds` entry looked up in `turn.allToolCalls` (an empty or unknown id renders from
  the step's name and input with status `'missing'`); a single call is expanded, with several the
  largest result is expanded and tagged "largest" and "Expand all / Collapse all" appears; the
  assistant text and `stop: <reason>` come last.

---

## Shell tab

Session tab `bash` (after Logs, always shown; label `Shell` plus a muted count; the id, the
`bashCall` URL param and the `bash-*` test ids keep their old names). It lists every shell command
of the session tree — Bash and PowerShell calls together. Tooltip: "Bash / PowerShell — every
shell command the session tree ran, with exit status."; search synonyms include `bash`,
`powershell`, `pwsh`. Files in `session-log/bash-tab/`; the tab bar is `SessionTabBar.tsx`.

- **Collection** (`collectBashCalls(mainLogs, subagentLogsMap)`): per log — the main transcript,
  then each sub-agent's — `buildAllToolCalls(extractRawToolCalls(events, {skipSidechain}),
  buildToolResultIndex(events))`, where `skipSidechain` is true only for the main transcript (every
  line of a sub-agent transcript is `isSidechain: true`, as in the parser and the server), with the same per-log permission attribution as Logs, filtered to
  `shellOfTool(name) !== null` (`Bash` and `PowerShell`); each row carries `shell: ShellKind`
  (`'bash' | 'powershell'`). Rows are deduped by id, stably sorted by `startedAt` (missing last) and
  numbered `n` after sorting, across both shells. Sub-agent rows carry `agentId` and `agentLabel` (`Agent · <type>`
  from `collectAgentTypes` / `collectSpawnedAgentTypes` in `harness-session-tree.ts`, else
  `Agent <8 chars>`). Pure and WASM-free: `SessionDetailPane` memoises the length for the tab
  count, so the tab count, the Summary card and the map nav tree count both shells.
- **UI** (`SessionBashTab`, `data-testid="session-bash-tab"`, lazy-loaded): a 340 px `listbox`
  (`BashCallList`, `aria-label="Shell commands"`, rows `bash-call-row` with `data-call-id` and
  `data-shell`) — `#n`, time, duration, status mark, "changes N", a preview (`description`, else
  the first formatted statement, else the first raw line) and a sub-agent badge; ↑ / ↓ move the
  selection. `useBashViews(rows)` loads each present shell's parser once (a Bash-only session never
  loads the PowerShell grammar); until then there are no chips and previews are raw. The right pane
  shows the sub-agent badge, "Open sub-agent →" (`openSubAgent`) and `ToolCallView`. Empty state:
  "No shell commands in this session".
- **Mixed sessions** (both shells have calls): a filter row above the list — chips `All <n>` /
  `Bash <n>` / `PowerShell <n>` (`data-testid="shell-filter-<all|bash|powershell>"`, counts over
  the whole session) — and a `bash` / `pwsh` badge (`data-testid="shell-badge"`) on every row,
  after the sub-agent badge and before the preview. A single-shell session shows neither. Row
  numbers `n` never change under the filter. The list sits beside the details only when the tab is at least 42rem wide
  (container query `@container/bash` + `@2xl/bash:`); below that, e.g. at 1024 px with the sidebar
  and the session list open, it stacks above them at up to 40 % of the height.
- **URL:** the selected call is the `bashCall` search param (`useBashCallParam`,
  `setSearchParams(next, {replace: true})`); a missing or unknown id selects the first visible row
  without rewriting the URL. The filter is the `shell` search param (`useShellFilterParam`, values
  `bash` | `powershell`, same `replace: true` pattern; it can rewrite `bashCall` in the same
  update). An unknown value, or a filter on a single-shell session, reads as All. Precedence on
  load: when `bashCall` names a row that `shell` would hide, `shell` is dropped from the URL and
  that row stays selected. Picking a filter that hides the selected row selects the first visible
  row and rewrites `bashCall`.

---

## Special log event fields

- `isMeta=true` on `user` events: injected context (e.g., skill output delivered to model) — excluded from qualifying user event check.
- `attachment` events with `attachment.type=nested_memory`: CLAUDE.md / rule files injected into context — collected as `RuleInjection[]` per turn (with `content.type` as `RuleInjection.type`; a `User` file's path becomes `~/.claude/…`), and also merged into `summary.claudeMd`.
- `attachment` events with `attachment.type=instructions`: the initial instruction files (`files[]` with `path`, `type`, `content`) — merged into `summary.claudeMd` (see "`summary.claudeMd` — sources and merge"); the anatomy tab reads the startup ones straight from the raw transcript.
- The Claude Code 2.1.280 types `atis-latch`, `cost-state` (top-level) and the attachments `prompt_snapshot`, `total_tokens_reminder`, `silent_turn_reminder`, `deferred_tools_record`, `remote_session_change` are not read by the log parser (every loop is gated on its own type) and feed no metric — in particular `cost-state.totalCostUSD` is never a cost source and the tool catalogues in `prompt_snapshot` / `deferred_tools_record` never count as tool usage. In Raw Logs they are collapsed rows with no special renderer (`docs/knowledgebase/raw-logs-renderers.md` § "Types with no special renderer").
- Skill definitions and the snapshot part of `claudeMd` are **not** parsed from log lines. They come from the `harnessSnapshot` field of the `GET .../logs` response (a `HarnessSnapshot | null`, built server-side from the `harness_snapshots` table — see `docs/knowledgebase/db-tables.md` and the `harness-snapshot` algorithm doc, `docs/knowledgebase/algorithms/harness-snapshot.md`). `parseSessionLogs(raw, { harnessSnapshot })` builds, from that one object: `skillDefinitions` (every snapshot skill except `anthropic-skills:*`; read by the per-turn skill detail, which labels an `org-synced` source `ORG-SYNCED`) and the snapshot part of `claudeMd` (`snapshot.systemContext`). With no snapshot, both are absent. The System context anatomy tab reads the same `harnessSnapshot` directly, not through the parser.
- The old `skill_listing` attachment fallback (reading "Project"/"Built-in" section headers out of the listing `content` to backfill `skillDefinitions`) has been **removed**, along with the parsing of the four synthetic hook events that used to carry this data: `system-context`, `skill-definitions`, `agent-definitions`, `mcp-config`. Sessions uploaded by a hook older than 2.22.0 carry only those old events and no `harnessSnapshot` — they lost the snapshot-backed skill definitions (and, at the time, the System Context panel's Skills, Agents, MCP, Files and Rules tabs) with no fallback and no backfill; today the anatomy tab shows its old-hook banner for them (an explicit, owner-accepted exception to the usual hook backward-compatibility rule, for this change only). Their raw event lines are unaffected and still render in Raw Logs through the existing renderers (`docs/knowledgebase/raw-logs-renderers.md`).

---

## Session refresh

A refresh button (`<RefreshCw>`) in the session detail header calls:
```ts
queryClient.invalidateQueries({ queryKey: ['session-logs', repoId, selectedSession?.sessionId, teamId] })
```
This re-fetches the log data without a full page reload.
