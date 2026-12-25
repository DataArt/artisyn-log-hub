---
type: "Task"
title: "Check transcript cost for double-counted compaction and forkSession copies"
description: "Verify Log Hub does not count usage twice from compaction copies or Agent SDK forkSession copies in transcripts, and fix it if it does"
---

# 2026-12-21: Check transcript cost for double-counted compaction and forkSession copies

**Status:** todo
**Priority:** medium
**Type:** bug
**Module(s):** server | client | hook | packages
**Owner:** denis.tsyplakov
**Created:** 2026-12-21
**Tracker:** GH-263 https://github.com/DataArt/artisyn-log-hub/issues/263

## Description

Raw idea (from the morning check 2026-12-21):

> Check that Log Hub does not double-count usage/cost from duplicated transcript records. Trigger:
> ccusage v20.1.4 (https://github.com/ccusage/ccusage/releases/tag/v20.1.4) changed its Claude
> parser to (1) ignore cache writes from zeroed compaction copies of assistant messages and (2) skip
> Agent SDK `forkSession` usage copies (a forked session repeats the parent's usage records).
> Verify both cases in Log Hub's transcript cost path (server transcript extractor / session cost,
> the hook's local cost math, OTEL vs transcript selection): build fixture transcripts with a
> compaction copy and a forkSession copy, compare Log Hub's token/cost totals with the expected
> de-duplicated totals, and fix if Log Hub counts them twice. Related: Claude Code 2.1.352 fixed
> transcripts growing by gigabytes because each compaction saved another list of all tool calls —
> confirm old huge transcripts do not inflate counts either.

Log Hub is affected by both cases: server, hook and client totals bill a fork's copied parent usage again, and
a compaction copy's cache writes are billed when the original is in another file. OTEL does not correct the
shown cost, which is always the computed one; budgets take the larger of the two.

## Functional Requirements

- FR-1: Determine how a compaction copy of an assistant message looks in a Claude Code transcript
  (zeroed usage, but cache-write tokens present) and whether Log Hub's transcript token / cost
  totals count its cache writes.
- FR-2: Determine how an Agent SDK `forkSession` transcript repeats the parent session's usage
  records and whether Log Hub counts those repeated records again for the forked session.
- FR-3: Check every place that sums transcript usage: the server transcript extractor and stored
  session cost, the hook's local cost math (`@loghub/pricing` via the hook bundle), and the
  OTEL-vs-transcript cost selection.
- FR-4: If either case is double-counted, de-duplicate it so each billed API response is counted
  once; record the rule in the relevant algorithm doc under `docs/knowledgebase/algorithms/`.
- FR-5: Confirm that old, very large transcripts written by Claude Code before 2.1.352 (a full
  tool-call list saved again on each compaction) do not inflate token, cost or tool-call counts.
- FR-6: Apply the new rules only to transcripts processed after the upgrade; never recalculate stored sessions.

## Acceptance Criteria

- [ ] AC-1: A transcript with a compaction copy gives the same token and cost totals as the same
  transcript without the copy (or the task records, with evidence, that Log Hub already did).
- [ ] AC-2: For a `forkSession` transcript, tokens, cost, request ids, tool calls, file counts, prompts, workflow
  runs and work time equal those of the fork's own lines alone, whether or not the parent session is uploaded; the
  log view and context size still include the copied lines, and the log view marks them "copied from parent session
  (its id)" with no cost.
- [ ] AC-3: For PoC cases 1a, 1b and 2, the server stored cost, client totals (turns, `extractSubagentStats` and
  Session Map main cost), hook aggregate and hook advisor all equal the expected de-duplicated cost (0.01130 for 1a
  and 2, 0.18972 for 1b, at the PoC rates, tolerance 1e-9); a response written on several lines with one
  `message.id` is counted once; when OTEL covers only the fork's own calls, usage copied from the parent does not
  raise its budget spend.
- [ ] AC-4: A tool-call list repeated on non-`assistant` lines does not change token, cost or tool-call counts.
- [ ] AC-5: Tests follow the repo policy — algorithm rows in `docs/algorithm-examples/` for the
  affected algorithm, or a step in an existing scenario.
- [ ] AC-6: After the upgrade and a restart, the stored figures of an existing session are unchanged and nothing is
  queued for it; a transcript uploaded after the upgrade gets the new figures.

## Proposed fix

1. **Fork copies:** skip a line in token, cost, request-id, tool-call, file, prompt and work-time counts when
   `forkedFrom.sessionId` is a non-empty string different from the line's `sessionId`. Keep it for
   context size, for the log view and as the fallback for the session's model.
2. **Cache-write cap:** when `cache_creation_input_tokens` is a number smaller than the 5m + 1h split,
   `write1h = min(write1h, total)` and `write5m = total - write1h`; when it is absent, use the split as it is.
3. **One usage per `message.id`:** apply rule 2 to every line first, then take the last line where input, output,
   cache read or capped cache write is above 0; if there is none, the usage is 0.
4. **Stored sessions:** no correction. `INGEST_VERSION` and `SESSION_LIST_FLAGS_VERSION` are not bumped, because
   either bump would re-derive old rows; the comments at both constants record this exception.

Decision (owner, 2026-12-25): all fixes are only for new sessions. Old sessions are not recalculated after the update,
and no code is written or changed only for their sake.

Decision (owner, 2026-12-25): for a compaction copy only tokens and cost are corrected. Its repeated tool calls, files
and request ids stay counted: this is how Claude Code writes the transcript, and Log Hub does not hide it.

Decision (owner, 2026-12-25): a fork shows only the cost of its own calls. If the parent was never uploaded,
its cost is not shown anywhere (ccusage does the same).

## Common sense considerations

- A session that continues after the upgrade is re-derived in full on its next changed upload, so it gets the new figures.
- An old session can show different figures in the list (stored, old rules) and in its log view (computed on the client, new rules); this is accepted.
- The changelog says that sessions processed from this version on can show a lower cost than before and that old ones are not recalculated; there is no UI notice.
- The fork rule applies to every count read from a transcript, including OKF accesses, Tools/MCP usage and per-call MCP rows.
- Server places for the fork rule: `extractClaudeStats`, `extractHarnessUsage`, `walkTurns`, `extractFileStatsByCategory`, `extractOkfDetail`, `scanToolUsageNode`, `mcp-call-extractor.ts`, `extractWorkflows` and `computeSessionListFlags`.
- Session-list flags of a fork: copied lines do not set `has_workflow`; `main_model` comes from the fork's own lines, falling back to the copied ones; `has_main_assistant` and `lineCount` still use all lines, so a fork with no calls of its own shows cost 0 and not an empty cost. `session-list-flags.md` and its rows file change to match.
- Not changed, because they only serve rows stored without derived figures: the SQL twin in `backfill-session-list-flags.ts` and the raw-JSONB fallback in `repositories.controller.ts` (`session_events`, `tool_uses_raw`, `vision_stats_cte`, `jsonbUsageCostColumnsSql`). The comments that say the SQL mirrors the TypeScript rule record this difference.
- Client places for the fork rule: the log parser, `walkTranscript` of the Usage tab, `assistantMessages` in `session-map-model.ts`, `collect-bash-calls.ts`, `harness-elements.ts` and `tool-calls.ts`.
- `session-map-model.ts` calls `extractSubagentStats` with one line at a time, so the one-usage-per-message rule is also applied where it picks `usageLine`.
- Hook places for the fork rule: `deriveTokenTotals`, `deriveToolUsage`, `deriveFileUsage`, `deriveWorkTimeMs`, `buildPromptTurns` and `collectCalls`, because some are also called outside `deriveLocalAggregate`.
- The cache-write cap is the same formula in `splitCacheCreationTokens` (server and hook), `readTokens` (hook advisor), `splitCacheWrite` and `splitCacheCreation` (client).
- The one-usage-per-message rule also replaces the first-line rule of the hook's `deriveTokenTotals` and the server's `walkTurns`.
- The three counting rules go into a new algorithm doc with its own rows file, because `cost-formula.md` starts from tokens already counted; `advisor-evidence.md` is updated to match.
- A fork with no calls of its own shows 0 cost and 0 calls.
- A fork with no calls of its own stores the model of the copied lines, so it is not read through the SQL fallback on every request.

## Open Questions

None.

## Notes

- Fixtures must be synthetic (made-up ids, timestamps and numbers), never real installation data.
- Research verdicts per FR and the separate `extractSubagentStats` bug: [notes.md](notes.md); evidence: [PoC 2026-12-25-1259-transcript-dup-usage](../../../pocs/2026-12-25-1259-transcript-dup-usage/README.md).
