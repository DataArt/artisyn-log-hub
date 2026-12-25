---
type: "Research Notes"
title: "Plan research findings: transcript cost double-counting"
description: "Verbatim report of the planning research subagent; audit archive only"
tags: [research, cost, transcript]
generated: { by: "claude-code", at: "2026-12-25T09:35:47.655Z" }
---

Research only: no files changed, no tests or PoC run. Code facts come from reading the source. Client paths are under `client/src/viewer/pages/repository/session-log/` (= `SL/`), hook paths under `hook/.claude/telemetry_tool/` (= `HK/`), server paths under `server/src/logs/` (= `SRV/`). Repo root: `d:/_work/Artisyn-LogHub/_repo`.

## Requirements summary

Count each billed API response once on server, client and hook, using three rules:
1. **Fork:** skip a line in token, cost, request-id, tool, file, prompt and work-time counts when `forkedFrom.sessionId` is a non-empty string different from the line's `sessionId`. Keep it for context size, the log view and the model fallback.
2. **Cache-write cap:** when `cache_creation_input_tokens` is a number smaller than the 5m + 1h split, `write1h = min(write1h, total)` and `write5m = total - write1h`. When it is absent, keep the split.
3. **One usage per `message.id`:** after rule 2, take the last line with any of input / output / cache read / capped cache write above 0. If there is none, usage is 0.

Other requirements:
- The log view marks copied lines "copied from parent session (its id)" with no cost.
- Stored sessions are never corrected, and `INGEST_VERSION` / `SESSION_LIST_FLAGS_VERSION` are not bumped (their comments record why).
- Owner decision: a compaction copy's repeated tool calls, files and request ids stay counted.
- AC-3 costs are 0.01130 (cases 1a and 2) and 0.18972 (1b). I recomputed both by hand from the PoC tokens and rates and they match exactly: (50+2500+2500+6250)/1e6 = 0.0113; 0.0905+0.08792+0.0113 = 0.18972.
- There are no open questions in `requirements.md` or `open_questions_ru.md`.

## Wireframes

None referenced. The "copied from parent session" marker has no drawing.

## Knowledgebase

- `docs/knowledgebase/algorithms/README.md`: format for the new algorithm doc.
  - Doc at `algorithms/<slug>.md`, rows at `docs/algorithm-examples/<slug>.json`, required sections, `reviewed: no`, a row in the README table and a line in `docs/knowledgebase/index.md`.
  - Each row's `note` is a hand derivation. `"only": "server"` skips a row on a twin.
  - `scripts/__tests__/algo-docs.test.js` fails on a rows file without a doc.
- `docs/knowledgebase/algorithms/session-list-flags.md`: rules 3, 5 and 6 change. 18 rows today (SLF-01..18). It says the version is bumped whenever the rules change, so the exception must be written there. Its "Twins" field lists the backfill SQL, which will now differ on purpose.
- `docs/knowledgebase/algorithms/advisor-evidence.md`: rules 2 and 5 (split, last entry wins) must change. 18 rows.
- `docs/knowledgebase/algorithms/work-time.md`: the hook twin's differences are pinned by `only` rows. The fork rule needs to be stated or referenced here.
- `docs/knowledgebase/algorithms/cost-formula.md`: starts from tokens already counted, so its formula does not change.
- `docs/knowledgebase/llm-call-math.md`: describes dedup per `message.id` and effort taken from the last line (around lines 147, 205, 241). Update it to the new rule.
- `docs/knowledgebase/twins-and-cross-cutting-rules.md`: change every twin copy in the same task and update the registry rows. A hook change also needs a hook version bump.
- `docs/knowledgebase/repo-local-packages.md`: how to share code (pure, erasable TypeScript, `.ts` imports). `@loghub/pricing` is already wired into server, client and hook, so a new module there needs no wiring. A new package needs a server `file:` dep, client Vite/tsconfig aliases and a hook dev dep.
- `docs/knowledgebase/algorithms/otel-cost-selection.md` (rule 6) and `docs/knowledgebase/budgets.md`: budget spend is the larger of the computed and OTEL tree cost (`selectBudgetTreeCostMicros`, `SRV/otel-cost.sql.ts`; also a `GREATEST` in `SRV/budgets/spend-read.sql.ts:492`). Fixing the computed side is enough for AC-3's budget clause.
- `docs/knowledgebase/algorithms/otel-coverage.md`: coverage reads `session_request_ids`, so dropping copied ids changes its facts for a fork.
- `docs/knowledgebase/session-log-view.md`, `raw-logs-renderers.md`, `harness-usage-tab.md`, `session-map.md`: read before the matching client edits.
- `docs/knowledgebase/log-schema/`: has no mention of `forkedFrom`. Candidate place for the fork line shape.
- `.claude/rules/hook.md`: bump `HK/version.json` (now 5.5.0), run hook lint and the `update-install-instructions` skill, then `npm run build:hooks-installer` and `npm run refresh:dogfooded-hook`. `docs/knowledgebase/hook-api-versioning.md` keeps the per-version behaviour history.

## Existing patterns

**Shared code**
- `packages/pricing/src/index.ts` re-exports `tiers`, `cost`, `mismatch`, `effort`. `effort.ts` is the precedent for a non-formula transcript rule living here. No shared usage-split, dedup or fork helper exists; the split has 5 hand-kept copies (below).

**Server**
- `SRV/claude-extractor.ts`:
  - `splitCacheCreationTokens` (line 230) turns a missing total into 0 through `asNumber`, so rule 2 needs its own "is a number" check.
  - `extractClaudeStats` keeps `lastUsageByMessageId`, `lastEffortByMessageId` (same key, so effort must follow the chosen line) and `lastUsageByMessageKeyAll` (per-request facts, sidechain included).
  - `cacheWriteTokens` and the service-tier `cacheCreation` are summed from the flat total, not from the split.
  - `sidechainModel` is the precedent for a model fallback taken from skipped lines.
- `extractHarnessUsage` (same file) has its own last-line-wins map. `extractHarnessSkillAndRuleUsage` is a separate walker, also feeding `harnessUsage`, and is **not named** in the requirements.
- `SRV/turn-walk.ts` `walkTurns`: first line wins today, and it adds cache creation during the single pass, so "last non-zero line" needs a deferred or second step. It must still sum to `extractClaudeStats().cacheWriteTokens` (documented invariant).
- `SRV/body-blocks/line-source.ts` `LineSource`: walkers use `.only([...kinds])`; `length` and `index` always refer to the whole body. A filtered wrapper would therefore have to keep `length` and indexes (`lineCount`, `at(lineIndex)` in `background-mcp.ts`). Existing visibility checks are per line: `isVisible` in `SRV/okf/okf-access-extractor.ts:544`, and a local `isVisible` in both `walkToolUses` (`SRV/tool-monitoring/mcp-call-extractor.ts`) and `SRV/okf/okf-node-facts.ts`.
- `scanToolUsageNode` (`SRV/tool-monitoring/tool-usage-builder.ts`) gets its calls from `walkToolUses`, and `extractMcpCalls` is in the same file as `walkToolUses`.
- `SRV/workflow-extractor.ts` `extractWorkflows` and `SRV/session-list-flags.ts` `computeSessionListFlags`: separate walkers sharing the Workflow predicate.
- `SRV/session-stats-writer.ts` `replaceSessionRequestIds` is delete-then-insert, so a fork's stale ids disappear when it is re-derived.

**Hook**
- `HK/post-turn-analysis-worker.js`: `splitCacheCreationTokens` (825), `deriveTokenTotals` (1131, **first** line wins), `deriveToolUsage`, `deriveFileUsage`, `deriveWorkTimeMs`, `buildPromptTurns`, all called separately from `deriveLocalAggregate`. When the server aggregate exists, tool and file usage are re-derived locally and merged (around line 1668). `computeContextUsage` is context size, so it keeps copied lines. `deriveLastAssistantModel` reads the last line.
- `HK/advisor-evidence.js`: `readTokens` (88) and `collectCalls` (115, last usage wins). `analyseTranscript` walks tool uses and results itself, apart from `collectCalls`; calls missing from its index fall back to `lastCallIndex`.

**Client**
- `SL/log-parser.ts`: `splitCacheWrite` (374), used by `breakdownFromUsage`, `callFromUsage`, `sumTokenBreakdown`, `sumOwnAssistantTokenBreakdown`, `extractSubagentStats` and the session summary loop (~2525).
  - `lastUsageUuidByMessage` compares by **uuid**. In case 1b the copy shares its original's uuid, so both lines pass. The session summary loop already compares by event object, which avoids this.
  - `extractSubagentStats` (1121) has no dedup at all.
  - `summary.promptCount` is `qualifyingEvents.length`, and `mcpCalls`, `skillsUsed`, `fileStats` and `linesChanged` are rolled up from turns/events. Copied turns must stay in `turns` for the log view but leave these totals.
- `SL/usage/session-usage-derive.ts`: `splitCacheCreation` (353) and `walkTranscript` (last usage line by object identity).
- `SL/session-map/session-map-model.ts`: `assistantMessages` picks `usageLine`, then `lineUsage` calls `extractSubagentStats([rec])`. `peakContext` uses the same function, but context size must keep copied lines, so one filter inside `assistantMessages` would be wrong for it.
- `SL/tool-calls.ts` `extractRawToolCalls` already has a `skipSidechain` option, a natural model for a fork option. `SL/bash-tab/collect-bash-calls.ts` uses it.
- `SL/harness-usage/harness-elements.ts` collects elements from tool_use, `nested_memory` attachments and slash-command user lines.
- Marker placement candidates: `SL/PromptTurnHeader.tsx` (Logs), `SL/TurnHeader.tsx` (Raw Logs turn row), `SL/RawLogsTab.tsx` line row, `SL/raw-logs/primitives.tsx` (`CommonFields`, `COMMON_KEYS`). Today `forkedFrom` would appear only under "Additional fields". `NoPricingBadge` and `DetailTooltip` are existing badge/tooltip components.

**Tests (repo policy: three kinds only)**
- Algorithm test templates: `SRV/session-list-flags.algo.spec.ts` with `server/test/helpers/line-sources.helper.ts` (runs array and file sources), `HK/__tests__/cost-formula.algo.test.js`, `HK/__tests__/advisor-evidence.algo.test.js`, `SL/session-map/session-map-model.algo.test.ts` (loads the `.cjs` loader through `createRequire`).
- PoC inputs to reuse as rows: `docs/pocs/2026-12-25-1259-transcript-dup-usage/fixtures.js` (`compactionCopy`, `parentLines`, `ownTail`, `CALLS`) and `run.js`. The fork itself is made by the real SDK there, so a row must hand-write its shape: new `uuid` and `sessionId`, same `message.id` / `requestId` / usage, plus `forkedFrom: {sessionId, messageUuid}` and `requestSessionId`; the last copied line's `timestamp` is the fork time.
- Scenario candidates to extend: `@S-COST-01` "one session, one cost in every place", `@S-SESS-03` (Logs: what counts as a prompt, how a turn reads), `@S-BUDG-01` (budget clause), `@S-COST-02`. Helpers: `tests/scenarios/helpers/prompt-session.ts`, `golden.ts`, `otel.ts`. Existing compaction golden: `tests/golden/gs-03-compaction/`.
- No route change was found to be needed, so no contract row is expected.

## Open gaps

1. **Walkers that read copied lines but are not in the requirements' lists.** The requirements say the fork rule applies to every count read from a transcript, so decide each:
   - Server: `extractHarnessSkillAndRuleUsage`; `SRV/okf/okf-node-facts.ts` (own tool_use walk); `countShellInvocations` (documented to agree with the extractor's commit/PR counts; used only by the shell-figures backfill of old rows).
   - Client: `effortMixOf` in `SL/effort.ts` (calls and output tokens by effort, own last-line rule); `computeModelUsage` in `SL/summary/session-summary-derive.ts` (steps per model).
   - Hook: `resolveSkillInvocations`, `collectChangedFiles`, and the tool walk in `analyseTranscript`.
2. **Old sessions can still be re-derived without a version bump**, so FR-6 "never recalculate" holds only for the upgrade and restart itself (AC-6). Existing triggers:
   - `POST :repoId/recompute-all-sessions` (the Maintenance button);
   - a repo config change (cause and file stats, `SRV/repositories.service.ts`);
   - a late artisyn upload (`SRV/session-reextract.service.ts`, `rewriteSessionTreeFileStats`);
   - the tool-usage drain for a tree marked stale.

   The plan should state whether these are accepted. The requirements only mention a changed upload.
3. **Three more versions must also stay unbumped**, though only two are named: `TOOL_USAGE_EXTRACTOR_VERSION` (3; its comment says a bump makes startup null older rows, so all are rebuilt), `WORKFLOWS_VERSION` (1; a bump goes with a migration that nulls the column) and `OKF_EXTRACT_VERSION` (5; a bump re-extracts PowerShell nodes). All three have "bump when the extraction changes" comments, so they probably need the same exception note.
4. **Edge semantics to fix in the algorithm doc:**
   - whether a message whose lines are all zero still adds a (zero) entry to `callTokens` and to the hook/client `calls`;
   - which line gives `effort`, `speed`, `service_tier` and web-search count (presumably the chosen usage line);
   - which uuid `walkTurns` credits when the chosen line is not the first.
5. **Background-MCP notifications:** `collectBackgroundTaskNotifications` reads all lines by task id. Not decided whether copied notifications are filtered. It looks harmless if copied tool calls are already skipped, but I did not verify that.
6. **Fork with no calls of its own:** cost should be 0, not empty. The sessions list joins `session_stats.has_main_assistant`, which still uses all lines. I did not read `SRV/session-cost/session-cost-writer.ts`, so whether empty call arrays plus a fallback model store exactly 0 needs checking.
7. **UI marker:** exact placement and look, and what a copied turn shows instead of tokens and cost, must be designed. Load the `ui-components` skill first.
8. **Where Claude Code before 2.1.352 stored the repeated tool list is unconfirmed** (PoC case 3 assumed `compactMetadata`). `notes.md` also says "the size-limit warning of AC-4 was not tested", but the current AC-4 has no size-limit warning, so that note looks stale.
9. **No existing fixture has `forkedFrom`:** a grep over server, client, hook, packages, tests, the KB and the rows files found none.
