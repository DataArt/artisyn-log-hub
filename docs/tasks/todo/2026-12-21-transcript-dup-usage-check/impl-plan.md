---
type: "Implementation Plan"
title: "Plan: count each billed response once in transcripts"
description: "Shared counting rules for fork copies, compaction copies and repeated message lines, applied on server, hook and client"
tags: [cost, transcript, fork, compaction]
generated: { by: "claude-code", at: "2026-12-25T13:50:00+04:00" }
---

# Plan: count each billed response once in transcripts

## TL;DR

- The three counting rules become one new module in the existing `@loghub/pricing` package, used by server, hook
  and client. Rejected: patching the five hand-kept copies of the cache-write split, because they would drift again.
- On the server, fork copies are dropped by a new view on `LineSource` that each extractor applies itself.
  Rejected: filtering once before all extractors, because the line count, the model fallback and some list flags
  need the copied lines.
- No new dependency, service, table, column, migration or endpoint.
- Stored sessions are not recalculated: **none of the five** extraction version constants is bumped (the
  requirements name two; the other three would also re-derive old rows). Actions that already re-derive a session
  today will apply the new rules to it, some of them only in part (listed in External surface); this is accepted.
- A fork shows only its own cost. Its copied turns stay in the log view, marked and without cost.
- External surface: no contract changes; the values stored and returned for newly processed forks and compaction
  copies go down, and the hook gets a new version.

## Reference

- Requirements: [requirements.md](requirements.md)
- Evidence: [PoC](../../../pocs/2026-12-25-1259-transcript-dup-usage/README.md),
  [counting-rules-check.md](research/counting-rules-check.md)

## Architecture decisions

**Shared module** in `packages/pricing` (pure functions over raw transcript objects, exported from the package index):

- `isForkCopy(line): boolean` — rule 1 of the requirements.
- `splitCacheWrite(usage): { write5m, write1h }` — the current split plus the cap of rule 2. It replaces all five
  local copies.
- `replacesUsage(previous, next): boolean` — rule 3 for a walker that keeps one usage per message: true when there
  is no previous usage, when `next` has non-zero tokens after the cap, or when `previous` has none.

**Semantics the requirements leave open:**

- Fork copies are dropped first, then the usage of a message is chosen among the remaining lines.
- Effort, speed, service tier and web-search count come from the chosen usage line.
- A message whose lines are all zero stays one call with zero tokens, as today. The hook advisor leaves such calls
  out of its cache-rebuild comparison, otherwise the call after a compaction copy is reported as a rebuild.
- The total cache write is always `write5m + write1h` from `splitCacheWrite`, on server, hook and client; the flat
  field is no longer summed separately.
- `walkTurns` credits the chosen amount to the message's first own line, so its total still equals
  `extractClaudeStats().cacheWriteTokens`.
- Model fallback order on the server: own main lines, own sidechain lines, copied lines. The hook also takes the
  model from own lines first.
- The Claude Code version of a session and its list of deferred tools (server and client) are still read from all lines:
  they describe the session's state and are not counts.

**Server view:** `LineSource.withoutForkCopies()` works like `only()`: `length`, indexes and `at()` still refer to the
whole body, and it can be combined with `only()`.

**Readers the requirements do not name:**

- The fork rule also applies to `extractHarnessSkillAndRuleUsage`, `okf-node-facts.ts`, the client's `effortMixOf`
  and `computeModelUsage`, and the hook's `resolveSkillInvocations`, `collectChangedFiles`,
  `buildPromptCosts` and the tool walk of `analyseTranscript`.
- `countShellInvocations` is not changed: it only fills old rows.
- Background task notifications are not filtered: they are matched to own calls only.

**Client contract** between the parser and the views, on `PromptTurn`:

- `copiedFromSessionId: string | null` — the parent session id when the turn's prompt line is a fork copy.
- `copiedOutputTokens: number` — output tokens of the turn's copied calls (0 for an own turn), used only by the
  conversation-history estimate of the Context Usage tab.
- Copied turns stay in `turns` with their content and context size. Session totals, prompt count and the other
  counts leave them out. An own call that continues a copied prompt is still counted.
- Repeated lines are told apart by event object, not by `uuid`, because a compaction copy shares the `uuid` of its
  original.

**Versions:** `INGEST_VERSION`, `SESSION_LIST_FLAGS_VERSION`, `TOOL_USAGE_EXTRACTOR_VERSION`, `WORKFLOWS_VERSION` and
`OKF_EXTRACT_VERSION` keep their values, and the comment at each one records the exception.

## External surface

**API** — no endpoint, parameter or response shape changes. Tokens, cost and counts of a newly processed fork or
compaction copy are lower in every endpoint that returns them. Backward compatible.

**DB** — no table, column, index or migration.

- Values written for newly processed transcripts follow the new rules, including the per-request ids of a fork, which
  no longer contain the parent's ids. OTEL coverage of a fork is therefore measured on its own calls.
- The upgrade and a restart do not touch existing rows and queue nothing for them because of this change. A backfill
  that an earlier release left unfinished (tool usage, workflows, shell figures) still runs, with the new rules.
- Paths that already re-read a stored transcript today apply the new rules to an old session:
  - in full: a changed upload, an `artisyn` upload that changes the edit records of the session tree, and a zip import
    (the imported figures can then differ from those of the source installation);
  - in full, except the cause and file statistics of other teams and users: the Maintenance "recompute all sessions"
    action;
  - in part: adding a repository to a team and a change of the team's or a personal repository config (cause and file
    statistics), any other late `artisyn` upload (file statistics and OKF accesses), a rebuild of tool usage, and the
    OKF facts read on request.
- After a partial path an old fork can mix both rules, for example cause buckets that no longer add up to its stored
  cache writes. This is accepted, like the difference between the list and the log view in the requirements, and no
  code is added for it. Sessions without copies are not affected.

**Hook ↔ server** — the upload format does not change.

- The hook version in `version.json` is bumped (now 5.5.0), because its local cost and advisor figures change.
- An older hook works with the new server: the server derives stored figures from the uploaded transcript itself. Its
  local advisor text keeps the old sums until the hook is updated.
- A new hook works with an older server.

**Transcript format read from Claude Code** — one more optional field is read: `forkedFrom.sessionId`. Without it a
line counts as the session's own, so older transcripts are processed as before.

**Config keys, environment variables, CLI flags, events** — None.

## Test coverage plan

- **Algorithm:** new doc `docs/knowledgebase/algorithms/transcript-usage-counting.md` with rows in
  `docs/algorithm-examples/transcript-usage-counting.json`, run by one table test each on server, client and hook.
  - Rows cover PoC cases 0, 1a, 1b, 2 and 3, a streamed message, a fork without own calls, an absent flat total and an
    all-zero message.
  - Each row holds synthetic transcript lines, rates, and the expected tokens, call count and cost.
- **Algorithm, existing docs:** new or changed rows for `session-list-flags`, `advisor-evidence`, `work-time`,
  `session-map-model`, `cache-ratio-and-causes`, `okf-access-extraction`, `mcp-call-extraction` and
  `tool-call-sections`.
- **API contract:** nothing to add, no route changes.
- **Scenario steps in existing files:** `@S-COST-01` (fork and compaction cost in every place), `@S-SESS-03` (marker,
  log view, and the fork's prompt, tool, file, workflow and request-id counts), `@S-BUDG-01` (parent usage does not raise the budget spend), `s-ingest-05` (stored figures
  stay after a restart and until a changed upload).

## Visual/UX notes

- **Logs tab:** a copied turn has a neutral (slate) badge "copied from parent session" in its header, with the parent
  session id in the existing `DetailTooltip`. The turn's token and cost figures are not shown, unless it also has own
  calls; then only those are shown.
- **Raw Logs tab:** the same badge on the turn row and on each copied line. The raw `usage` fields of the line stay
  visible, because that tab shows the data as it is.
- The badge is plain text, not a link: the parent may not be uploaded.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Shared counting rules | 4 | First; every other chunk uses it |
| 2 | Server extraction | 6 | Needs 1 |
| 3 | Hook sums | 5 | Needs 1 |
| 4 | Client sums | 6 | Needs 1 |
| 5 | Copied-turn marker | 3 | Needs 4 |
| 6 | Scenarios and knowledgebase | 6 | Last |

### Chunk 1 — Shared counting rules
The three rules exist once, are documented and have worked examples.
Where: `packages/pricing`, `docs/knowledgebase/algorithms/`, `docs/algorithm-examples/`
- [ ] The package exports `isForkCopy`, `splitCacheWrite` and `replacesUsage` as defined in Architecture decisions
- [ ] The algorithm doc states the three rules, their order and the edge cases, follows the format in the algorithms README, and is listed there and in the knowledgebase index
- [ ] The rows file has the cases of the Test coverage plan, with the AC-3 costs (0.01130 for 1a and 2, 0.18972 for 1b) and a hand derivation in each note
- [ ] The package README lists the new module and what it covers

### Chunk 2 — Server extraction
Every figure the server derives from a new upload follows the rules.
Where: `server/src/logs` (line source, stats, turn walk, list flags, workflows, OKF, tool monitoring)
- [ ] `LineSource.withoutForkCopies()` exists as described and gives the same result for in-memory and file sources
- [ ] All server readers named in the requirements and in Architecture decisions leave out fork copies; line count, `has_main_assistant`, Claude Code version and deferred-tool detection still use all lines
- [ ] `extractClaudeStats`, `extractHarnessUsage` and `walkTurns` choose one usage per message with the shared rules, and the local cache-write split is gone
- [ ] A fork without own calls gets 0 calls, the model of its copied lines and cost 0, not an empty cost
- [ ] The five version constants are unchanged, and the comments at them, at the list-flags SQL twin and at the raw-JSONB fallback record the difference
- [ ] The server table test passes on the new rows file, and the rows of `session-list-flags`, `work-time`, `cache-ratio-and-causes`, `okf-access-extraction` and `mcp-call-extraction` cover a fork

### Chunk 3 — Hook sums
The local aggregate and the advisor agree with the server on every row.
Where: `hook/.claude/telemetry_tool` (post-turn worker, advisor evidence), hook docs and version
- [ ] All hook readers named in the requirements and in Architecture decisions leave out fork copies; context size still uses all lines
- [ ] `deriveTokenTotals` and `collectCalls` use the shared rules, and the local cache-write splits are gone
- [ ] The call after a zero-usage call is not reported as a cache rebuild because of it
- [ ] The hook table test passes on the new rows file, for both the aggregate and the advisor cost, and the `advisor-evidence` doc and rows match the new rules
- [ ] The hook version is bumped, and the installer package and the dogfooded copy are refreshed as `.claude/rules/hook.md` requires

### Chunk 4 — Client sums
Everything the client computes from a transcript follows the rules.
Where: `client/src/viewer/pages/repository/session-log` (parser, usage, session map, shell tab, harness usage, effort, summary, context usage)
- [ ] All client readers named in the requirements and in Architecture decisions leave out fork copies, and the local cache-write splits are gone
- [ ] Turn totals, session totals, `extractSubagentStats` and the Session Map main cost count one usage per message, also when a compaction copy shares the `uuid` of its original
- [ ] `PromptTurn` carries `copiedFromSessionId` and `copiedOutputTokens`, and the turns of a fork still include the copied ones
- [ ] Prompt count, tools, files, skills, lines changed and work time of a fork equal those of its own lines alone
- [ ] Context size, Context Growth and Context Usage of a fork, including the Session Map peak, still count the copied lines
- [ ] The client table test passes on the new rows file for all three sums, and the `session-map-model` and `tool-call-sections` rows cover a fork

### Chunk 5 — Copied-turn marker
A reader sees which turns came from the parent and why they have no cost.
Where: Logs tab and Raw Logs tab of `session-log`
- [ ] A copied turn in the Logs tab shows the badge with the parent session id and no token or cost figures of the copied calls
- [ ] The Raw Logs tab shows the badge on copied turns and copied lines
- [ ] Sessions without fork copies look the same as before

### Chunk 6 — Scenarios and knowledgebase
The behaviour is checked end to end and documented.
Where: `tests/scenarios`, `docs/knowledgebase`, `docs/changelog`
- [ ] `@S-COST-01` has a step where a fork and a transcript with a compaction copy show the expected cost in the list, the header, the Summary and the Session Map, with and without the parent uploaded
- [ ] `@S-SESS-03` has a step for the marker, for a fork's prompts, tool calls, files, workflow runs, harness usage and request ids equal to those of its own lines, for its Context Usage history and Context Growth including the copied turns, and for unchanged counts for a tool list repeated on non-`assistant` lines
- [ ] `@S-BUDG-01` has a step where OTEL covers only the fork's own calls and the budget spend rises by those calls alone
- [ ] `s-ingest-05` has a step where a session stored with old figures keeps them after a server restart, with nothing queued for it, and on an identical upload, and gets the new ones on a changed upload
- [ ] `llm-call-math.md`, the twins registry, `session-log-view.md`, `raw-logs-renderers.md`, the log-schema article and the hook version history describe the new rules and the `forkedFrom` field
- [ ] The changelog entry says that sessions processed from this version on can show a lower cost and that older ones are not recalculated
