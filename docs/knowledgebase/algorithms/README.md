---
type: Knowledgebase Bundle
title: Algorithm docs (doc-driven table tests)
description: Format of the per-algorithm docs in docs/knowledgebase/algorithms/, how their rows file docs/algorithm-examples/<name>.json becomes a table-driven unit test through scripts/algo-docs/load-examples.cjs in jest, vitest and node --test, and the AI-plus-owner review recorded in front-matter.
resource: scripts/algo-docs/load-examples.cjs
tags: [testing, algorithms, unit-tests, docs, review]
generated: { by: "claude-code", at: "2026-11-22T23:30:00+04:00" }
---

# Algorithm docs

Unit tests in this repo are kept only for **readable algorithms**: pure logic whose rules a person
can read and repeat on paper (cost formula, login backoff, change-surface concentration, ...).
Everything else is covered by the scenario suite ([../test/scenarios.md](../test/scenarios.md)).

Each such algorithm has one doc here and one **rows file** `docs/algorithm-examples/<name>.json`:
**the worked examples are the test cases**. The test holds no numbers of its own: it loads the
rows and runs every row against the real code. Editing a row changes the test without touching
test code; changing the code without the rows (or the rows without the code) turns the test red.

The rows live outside the KB on purpose (moved out 2026-11-03): they were ~55 % of this folder,
and agents reading or grepping the KB for the rules paid for them. Read a rows file only when you
change rows or debug a failing row.

Design background: `docs/qaa-overview/14-algorithm-units.md` (this README is the binding
format where the two differ).

## Docs

<!-- One row per doc; keep sorted by area. Review = the front-matter `reviewed`/`reviewer`. -->

| Doc | Code | Test runner |
|---|---|---|
| [cost-formula](cost-formula.md) | `packages/pricing/src/cost.ts` (server via `server/src/logs/cost.sql.ts`, client via `client/.../lib/format.ts`); twin hook `post-turn-analysis-worker.js` | jest, vitest, `node --test` |
| [effort-level](effort-level.md) | `packages/pricing/src/effort.ts`, `computeCostSplit` in `packages/pricing/src/cost.ts` (server and client import the package; no hook twin) | jest, vitest |
| [anthropic-pricing-parse](anthropic-pricing-parse.md) | `server/src/model-pricing/anthropic-pricing-parser.ts` | jest |
| [otel-cost-selection](otel-cost-selection.md) | `server/src/logs/otel-cost.sql.ts` | jest |
| [budget-spend-math](budget-spend-math.md) | `server/src/logs/budgets/budget-math.ts` | jest |
| [otel-facts](otel-facts.md) | `server/src/logs/otel/otel-classify.ts`, `otel-records.ts`, `otel-query-source-dictionary.ts` | jest |
| [otel-coverage](otel-coverage.md) | `server/src/logs/otel/otel-coverage.ts` (`computeOtelCoverage`); input loader `otel-coverage.sql.ts` | jest |
| [otel-live-tree](otel-live-tree.md) | `server/src/logs/otel/otel-live-tree.ts` (`parseOtelLiveNodeKey`, `formatOtelLiveNodeKey`, `buildOtelLiveTree`) | jest |
| [otel-trace-assembly](otel-trace-assembly.md) | `client/.../session-log/otel/otel-trace-assembly.ts` | vitest |
| [otel-delta-merge](otel-delta-merge.md) | `client/.../repository/otel/otel-merge.ts` | vitest |
| [otel-realtime-backoff](otel-realtime-backoff.md) | hook `otel-receiver.js` (`nextRealtimeDelay`, realtime encoding ladder: `decideRealtimeAnswer` & co.) | `node --test` |
| [otel-shared-routing](otel-shared-routing.md) | hook `otel-receiver.js` (`routeRecord`, pending spool, `validateRegisterPayload`, `forwardHeaders`, `forwardHealth`, `forwardBackoffMs`) | `node --test` |
| [upload-job-queue](upload-job-queue.md) | hook `upload-queue.js` (`buildJobName`, `parseJobName`, `listJobs`, `isHeartbeatFresh`, `decideHandOff`, `isClaimStale`, `isJobStuck`, `classifyRunOutcome`, `backoffMs`), `upload-logs.js` (`isUnreachableError`); twin `otel-receiver.js` | `node --test` |
| [hook-otel-blocked-chunks](hook-otel-blocked-chunks.md) | hook `otel-blocked.js` (`blockedBackoffMs`, `dueBlockedPaths`, `respreadBlocked`, `recordBlockedAttempt`, `splitMissing`, `diskGuardVictims`, summary / recommendation text); twin `otel-receiver.js` (`dueBlockedPaths`, `hasPendingChunks`); callers `send-logs-hook.js` | `node --test` |
| [node-version-check](node-version-check.md) | hook `node-version-check.js` (`classifyNodeVersion`, `nodeWarningText`, `shouldShowNodeWarning`, `effectiveNodeVersion`); twin `artisyn-hooks-installer/src/node-version.ts` (not table-tested) | `node --test` |
| [hook-user-state-bootstrap](hook-user-state-bootstrap.md) | hook `user-state-bootstrap.js` (`chooseOtelPort`, `binUpgradeDecision`), `user-otel-settings.js` (`decideSessionSettingsWrite`, `hasConnectionKey`); former installer twin `resolveSharedOtelPort` deleted in 4.0.0 | `node --test` |
| [otel-status-reason](otel-status-reason.md) | hook `otel-status.js` (`resolveEffectiveOtel`, `deriveConfigWarnings`, `deriveState`, `deriveReason`, `shouldWriteStatus`) | `node --test` |
| [cache-ratio-and-causes](cache-ratio-and-causes.md) | `server/src/logs/cache-ratio.sql.ts`, `reports/cache-read-ratio.service.ts`, `turn-walk.ts`; twin `client/.../lib/format.ts` | jest, vitest |
| [work-time](work-time.md) | `server/src/logs/claude-extractor.ts`; twin hook `post-turn-analysis-worker.js` | jest, `node --test` |
| [advisor-evidence](advisor-evidence.md) | hook `advisor-evidence.js` (`makePricer`, `collectCalls`, `cacheRebuilds`, `buildPromptCosts`), `post-turn-analysis-worker.js` (`buildPromptTurns`) | `node --test` |
| [session-time-span](session-time-span.md) | `server/src/logs/artisyn-extractor.ts` (`extractTimestampRange`), `server/src/logs/session-time-span.ts` (`extractLastAnswer`, `combineSessionSpan`) | jest |
| [session-list-flags](session-list-flags.md) | `server/src/logs/session-list-flags.ts` (`computeSessionListFlags`); twin backfill SQL `server/src/database/backfill-session-list-flags.ts` | jest |
| [session-logs-delta](session-logs-delta.md) | `server/src/logs/session-logs-delta.ts` (`encodeDeltaCursor`, `decodeDeltaCursor`, `classifyDeltaRows`, `checkGrowth`) | jest |
| [shell-file-changes](shell-file-changes.md) | `packages/tool-monitor/src/shell-changes.ts` (`readShellChanges`, `parseShellChanges`; server and hook), `server/src/logs/tool-stats.ts` (`movesGitWorkingTree`) | jest |
| [change-surface-concentration](change-surface-concentration.md) | `server/src/logs/change-surface/change-surface-metrics.ts` | jest |
| [repo-url-normalization](repo-url-normalization.md) | `server/src/logs/repo-url-normalizer.ts` | jest |
| [ndjson-tolerance](ndjson-tolerance.md) | hook `ndjson-sanitize.js`, `server/src/logs/ndjson-parser.ts` | `node --test`, jest |
| [upload-error-classify](upload-error-classify.md) | `server/src/logs/upload-error.ts` | jest |
| [transcript-binary-stub](transcript-binary-stub.md) | `packages/binary-stub/src/binary-stub.ts` (`@loghub/binary-stub`: `stripBinaryPayloads`, `imageDimensions`, `readBinaryInfo`; server and client); twin hook `binary-stub.js` (+ `stripNdjsonBinary`) | jest, `node --test` |
| [ingest-hash-skip](ingest-hash-skip.md) | `server/src/logs/ingest-skip.ts` (`decideIngestSkip`), `ingest-version.ts` (`INGEST_VERSION`); caller `LogsService.checkUnchanged` | jest |
| [ingest-body-inflate](ingest-body-inflate.md) | `server/src/logs/body-encoding.ts` (`detectBodyEncoding`, `declaredInflatedSize`, `boundedInflateStream`, staged-name suffixes); callers `logs/gzip-sniff.middleware.ts` | jest |
| [ingest-append](ingest-append.md) | `server/src/logs/ingest-append.ts` (`decideIngestAppend`); caller `LogsService.upsert` (append mode, `UpsertIngestMeta.appendStartLine`) | jest |
| [log-body-blocks](log-body-blocks.md) | `server/src/logs/body-blocks/`: `canonical-json.ts` (`canonicalJson`), `split-blocks.ts` (`splitBlocks`), `join-gzip.ts` (`compressBlockText`, `joinGzip`), `line-reader.ts` (`readLines`) | jest |
| [hook-upload-skip](hook-upload-skip.md) | hook `upload-skip.js` (`decideUploadSkip`, `canResumePending`, `paramsSha256`), `append-upload.js` (`planAppend`, `stateAfterFull`, `chooseAppendEncoding`), `upload-logs.js` (`isLogHubError`, `encodingRetry`, encoding ladder, `server-encodings.json`; twins in `otel-receiver.js`); callers `send-logs-hook.js`, `prompt-upload-hook.js`, `upload-logs.js` | `node --test` |
| [transcript-folder-match](transcript-folder-match.md) | hook `session-files.js` (`selectProjectFolders`); callers `findProjectSlugDirs`, `send-logs-hook.js`, `prompt-upload-hook.js` | `node --test` |
| [log-retention](log-retention.md) | `server/src/log-retention/log-retention-plan.ts` | jest |
| [worker-count](worker-count.md) | `server/src/common/instance-count.ts` (`computeInstanceCount`, `parseWorkerOverride`) | jest |
| [rebuild-load-governor](rebuild-load-governor.md) | `server/src/common/load-governor/rebuild-pace.ts` (`decideRebuildPace`), driven by `rebuild-governor.ts` | jest |
| [profiling-findings](profiling-findings.md) | `server/profiling/rules.cjs` (`sqlShape`, `fileRole`, `summarizeUnit`, `evaluateUnit`), `server/profiling/aggregate-findings.cjs` (`mergeFindings`) | jest |
| [login-backoff](login-backoff.md) | `server/src/auth/login-backoff.service.ts`; Work Hub twin `work-hub/server/src/auth/backoff.rs` | jest, `cargo test` |
| [password-policy](password-policy.md) | `server/src/auth/utils/password-policy.ts`; Work Hub twin `work-hub/server/src/auth/password_policy.rs` | jest, `cargo test` |
| [cognito-claims](cognito-claims.md) | `server/src/auth/cognito/cognito-claims.ts` (`extractCognitoEmail`, `extractCognitoDisplayName`); Log Hub only | jest |
| [auth-startup-config](auth-startup-config.md) | `server/src/auth/config/auth-startup-validation.ts`; Work Hub twin `work-hub/server/src/auth/startup.rs` | jest, `cargo test` |
| [secure-config-gate](secure-config-gate.md) | `server/src/auth/config/secure-config-gate.ts` (`checkSecureConfig`), `server/src/common/secure-config.ts` (`resolveLimit`, `isSecureMode`); Log Hub only | jest |
| [secret-detection](secret-detection.md) | `server/src/secrets/secret-detection.ts` (`detectSecrets`), `secret-rules.ts`, `private-keys.ts`, `secret-mask.ts`, `transcript-fields.ts` (`extractFields`), `key-files.ts`, `team-patterns.ts`, `secret-file-globs.ts` | jest |
| [local-request-detection](local-request-detection.md) | `server/src/auth/utils/localhost.util.ts`, `container-gateway.util.ts`; Work Hub twin `work-hub/server/src/auth/local_request.rs` | jest, `cargo test` |
| [workhub-names](workhub-names.md) | `work-hub/server/src/names.rs` (`validate_display_name`, `name_key`, `derive_branch`) | `cargo test` (`work-hub/server/tests/algo.rs`) |
| [workhub-repo-path](workhub-repo-path.md) | `work-hub/server/src/repo_path.rs` (`normalize`) | `cargo test` (`work-hub/server/tests/algo.rs`) |
| [workhub-devcontainer-subset](workhub-devcontainer-subset.md) | `work-hub/server/src/devcontainer.rs` (`parse`) | `cargo test` (`work-hub/server/tests/algo.rs`) |
| [workhub-remote-url](workhub-remote-url.md) | `work-hub/server/src/connections/remote_url.rs` (`parse`, `resolve`, `pr_url`) | `cargo test` (`work-hub/server/tests/algo.rs`) |
| [workhub-git-providers](workhub-git-providers.md) | `work-hub/server/src/connections/providers.rs` (`all`, `get`, `git_header`, `api_request`, `token_page_url`, `ssh_keys_page_url`, `greeting_user`, `base64_encode`) | `cargo test` (`work-hub/server/tests/algo.rs`) |
| [workhub-connection-fields](workhub-connection-fields.md) | `work-hub/server/src/connections/fields.rs` (`validate_base_url`, `validate_remote_name`, `validate_pat`, `validate_private_key`, `validate_expose_env`) | `cargo test` (`work-hub/server/tests/algo.rs`) |
| [workhub-terminal-replay](workhub-terminal-replay.md) | `work-hub/web/src/terminal/replay.ts` (`replaySegments`) | vitest (`work-hub/web`) |
| [agentbook-state-file](agentbook-state-file.md) | `agentbook/crates/core/src/state.rs` (`parse_state`, `write_state`, `id_from_bytes`, `is_valid_id`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-claude-dir](agentbook-claude-dir.md) | `agentbook/crates/core/src/claude_dir.rs` (`scan_descends`, `candidates`, `decide`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-container-paths](agentbook-container-paths.md) | `agentbook/crates/core/src/paths.rs` (`host_basename`, `shared_container_path`, `given_container_paths`, `ssh_alias`, `claude_link`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-broad-folder](agentbook-broad-folder.md) | `agentbook/crates/core/src/broad_folder.rs` (`classify`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-variables](agentbook-variables.md) | `agentbook/crates/core/src/variables.rs` (`starts_hidden`, `is_valid_name`, `credential_target`, `resolve_container_env_refs`, `resolve`, `render_env_file`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-mcp-signin](agentbook-mcp-signin.md) | `agentbook/crates/core/src/mcp_signin.rs` (`mcp_candidates`, `newest_cli`, `extract_auth_url`, `redirect_of`, `match_callback`, `redact`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-ssh-host](agentbook-ssh-host.md) | `agentbook/crates/core/src/ssh_host.rs` (`slug`, `friendly_alias`, `config_hosts`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-ssh-user](agentbook-ssh-user.md) | `agentbook/crates/core/src/ssh_user.rs` (`resolve`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-equipment](agentbook-equipment.md) | `agentbook/crates/core/src/equipment.rs` (`config_hash`, `equipment_state`, `clears_ccd_cli`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-host-exposure](agentbook-host-exposure.md) | `agentbook/crates/core/src/host_exposure.rs` (`detect`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-override-config](agentbook-override-config.md) | `agentbook/crates/core/src/override_config.rs` (`generate`, `mount_string`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-autocrlf](agentbook-autocrlf.md) | `agentbook/crates/core/src/autocrlf.rs` (`effective`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-docker-endpoint](agentbook-docker-endpoint.md) | `agentbook/crates/core/src/docker_endpoint.rs` (`resolve`, `parse_host`, `context_dir_name`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-session-count](agentbook-session-count.md) | `agentbook/crates/core/src/sessions.rs` (`count_established`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-forward-ports](agentbook-forward-ports.md) | `agentbook/crates/core/src/ports.rs` (`devcontainer_ports`, `effective`, `check`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [agentbook-openssh-version](agentbook-openssh-version.md) | `agentbook/crates/core/src/openssh.rs` (`parse_version`, `meets_floor`) | `cargo test` (`agentbook/crates/core/tests/algo.rs`) |
| [harness-snapshot](harness-snapshot.md) | hook `skill-catalog.js`, `harness-snapshot.js` | `node --test` |
| [workflow-agent-rows](workflow-agent-rows.md) | `client/.../session-log/workflow-agent-rows.ts` | vitest |
| [sysctx-anatomy](sysctx-anatomy.md) | `client/.../session-log/sysctx-anatomy/sysctx-anatomy.ts` | vitest |
| [system-prompt-view](system-prompt-view.md) | `client/.../session-log/sysctx-anatomy/system-prompt-view.ts` | vitest |
| [startup-recommendations](startup-recommendations.md) | `packages/recommendations/src/*` (`@loghub/recommendations`; `matchRecommendations`, `CATALOG`); client adapter `client/.../session-log/sysctx-anatomy/startup-facts.ts` | vitest |
| [tool-call-sections](tool-call-sections.md) | `client/.../session-log/tool-calls.ts` | vitest |
| [tool-call-outcome](tool-call-outcome.md) | `client/.../session-log/tool-outcome.ts`; twin `server/src/logs/tool-stats.ts` | vitest, jest |
| [session-lens-row](session-lens-row.md) | `client/.../repository/session-lenses.ts` (`lensRow`, `lensDefaultTab`), `client/.../repository/session-tab-groups.ts` (`pickGroupTab`) | vitest |
| [session-map-state](session-map-state.md) | `client/.../session-log/session-map/session-map-state.ts` (`buildSessionMapState`, `toParseInputs`) | vitest |
| [session-map-model](session-map-model.md) | `client/.../session-log/session-map/session-map-model.ts` | vitest |
| [nav-filter-match](nav-filter-match.md) | `client/.../pages/map/nav-tree.ts` (`matchNavFilter`) | vitest |
| [view-selector-filter](view-selector-filter.md) | `client/.../repository/analytics/view-tree-filter.ts` (`filterViewTree`) | vitest |
| [usage-activity-buckets](usage-activity-buckets.md) | `server/src/logs/analytics/usage-activity-buckets.ts`, `tool-analytics.service.ts` (`buildToolAnalytics`, `buildFileCategories`) | jest |
| [bash-command-view](bash-command-view.md) | `packages/bash-view/src/*` (`@loghub/bash-view`; client loader `client/src/viewer/lib/bash-view/`) | vitest |
| [powershell-command-view](powershell-command-view.md) | `packages/bash-view/src/ps-*.ts`, `shell.ts` (`@loghub/bash-view`; client loader `client/src/viewer/lib/bash-view/powershell-browser-parser.ts`, server `server/src/logs/okf/server-powershell-parser.ts`) | vitest |
| [okf-access-extraction](okf-access-extraction.md) | `server/src/logs/okf/okf-access-extractor.ts` | jest |
| [okf-task-context](okf-task-context.md) | `server/src/logs/okf/okf-task-context.ts` | jest |
| [okf-snapshot](okf-snapshot.md) | hook `okf-snapshot.js` | `node --test` |
| [okf-metadata](okf-metadata.md) | `server/src/logs/okf/okf-metadata.ts` | jest |
| [okf-usage-counting](okf-usage-counting.md) | `server/src/logs/okf/okf-usage-counting.ts` (`buildOkfUsageView`, `pickReferenceRoot`), `okf-paths.ts`, `okf-team-filter.ts`; display formats `client/.../lib/okf/okf-format.ts` | jest, vitest |
| [session-tag-rules](session-tag-rules.md) | `packages/session-rules/src/*` (`@loghub/session-rules`; server and client: `parseTagExpression`, `printTagExpression`, `matchTagExpression`, `testedTags`, `firstMatch`) | jest |
| [tool-monitor-name-validation](tool-monitor-name-validation.md) | `packages/tool-monitor/src/index.ts` (`@loghub/tool-monitor`; server and client); twin hook `tool-wrap-names.js` | jest, `node --test` |
| [mcp-call-extraction](mcp-call-extraction.md) | `server/src/logs/tool-monitoring/mcp-call-extractor.ts` | jest |
| [cli-command-recognition](cli-command-recognition.md) | `server/src/logs/tool-monitoring/cli-command-recognition.ts` | jest |
| [tool-wrapper-matching](tool-wrapper-matching.md) | `server/src/logs/tool-monitoring/wrapper-record-matching.ts` | jest |
| [tool-usefulness-signals](tool-usefulness-signals.md) | `server/src/logs/tool-monitoring/tool-call-signals.ts` | jest |
| [tool-output-format](tool-output-format.md) | `client/.../repository/tools/output-format.ts` | vitest |
| [tool-wrapper-fidelity](tool-wrapper-fidelity.md) | hook `tool-wrap-shims.js`, `tool-wrap-tee.js`, `tool-wrap-powershell.js` (real shells; skipped unless `LOGHUB_FIDELITY_TEST=1`, run from `scripts/tool-wrap-check/`'s verification project) | `node --test` |
| [executable-config-guard](executable-config-guard.md) | `scripts/ci/config-guard.js` | `node --test` (`npm run test:scripts`) |
| [security-scan-summary](security-scan-summary.md) | `scripts/ci/security-summary.js` | `node --test` (`npm run test:scripts`) |
| [release-version](release-version.md) | `scripts/ci/release-version.js` | `node --test` (`npm run test:scripts`) |
| [release-assets](release-assets.md) | `scripts/release-kit.js`, `scripts/ci/release-notes.js`, `scripts/ci/virustotal-scan.js` (`scopeFor`) | `node --test` (`npm run test:scripts`) |
| [user-docs-links](user-docs-links.md) | `scripts/user-docs/links.js` (`resolveLink`, `rewritePageLinks`) | `node --test` (`npm run test:scripts`) |
| [site-example-dataset](site-example-dataset.md) | `scripts/site/dataset.mjs` (`checkDataset`, `fillPlaceholders`) | `node --test` (`npm run test:scripts`) |
| [vscode-extension-decisions](vscode-extension-decisions.md) | `vscode-extension/src/decisions.ts` (`classifyProbe`, `isManaged`, `serverActions`, `updateAvailability`, `isReleaseCacheFresh`, `freeSpaceVerdict`, `folderConnection`, `viewSessionsTarget`, `emailPrefill`) | `node --test` (`npm test` in `vscode-extension/`) |

## File layout

- Doc: `docs/knowledgebase/algorithms/<name>.md`; `<name>` is a lowercase slug
  (`[a-z0-9-]`), e.g. `change-surface-concentration`.
- Rows: `docs/algorithm-examples/<name>.json`, same slug.
- Test: next to the code it tests.
  - server (jest): `<module>.algo.spec.ts` beside the module in `server/src/...`;
  - client (vitest): `<module>.algo.test.ts` under `client/src/...`;
  - hook (`node --test`): `hook/.claude/telemetry_tool/__tests__/<name>.algo.test.js`;
  - VS Code extension (`node --test` on the `.ts` file through Node's type stripping):
    `vscode-extension/src/__tests__/<module>.algo.test.ts`, importing the loader with a plain
    `import { loadExamples } from '…/load-examples.cjs'`; run by `npm test` from `vscode-extension/`;
  - Work Hub server (Rust): one `#[test]` per doc in `work-hub/server/tests/algo.rs`, which reads
    the rows file from `CARGO_MANIFEST_DIR/../../docs/algorithm-examples` with `serde_json`;
  - Work Hub web (vitest): `<module>.algo.test.ts` under `work-hub/web/src/`, importing the rows
    file as JSON (that package has no Node types for the shared loader).
  Both Work Hub runners are `npm run test:algo` from `work-hub/`.
  - AgentBook (Rust): one `#[test]` per `agentbook-*` doc in `agentbook/crates/core/tests/algo.rs`,
    which reads the rows file from `CARGO_MANIFEST_DIR/../../../docs/algorithm-examples`; run by
    `npm run test:algo` from `agentbook/`.
- Loader: `scripts/algo-docs/load-examples.cjs` (types: `load-examples.d.cts`), tested by
  `scripts/__tests__/algo-docs.test.js` (`npm run test:scripts`). That test also loads the rows of
  every doc in this directory except this README, checks that every rows file has its doc, and
  fails on a doc that still carries an inline ```examples table (e.g. one from an older branch),
  so a malformed table fails there even before its own test runs.
- Reviewer prompt: `scripts/algo-docs/review-prompt.md`.

Docs are written in English.

## Doc format

````markdown
---
type: "Algorithm"
title: "<Algorithm name>"
description: "<one line: what the algorithm computes and why>"
tags: [algorithm]
generated: { by: "<actor>", at: "<RFC 3339>" }
reviewed: no
reviewer: none
---

# <Algorithm name>

## Purpose
One or two sentences: why the user needs this number or behaviour.

## Code
- Implementation: `server/src/logs/change-surface/change-surface-metrics.ts` (`computeChangeSurface`)
- Twins: other copies of the same rule (e.g. in the client or the hook), or "none".
- Test: `server/src/logs/change-surface/change-surface-metrics.algo.spec.ts`

## Input and output
Only if the rules are unclear without it.

## Rules
Numbered steps, then the formulas, using the constant names from the code. A reader must be able
to compute every example by hand from this section alone.

## Edge cases
- One line per case, each naming the example id(s) that pin it: "Empty input: CS-13".

## Examples
Prose describing the input shape, then one pointer line:
Rows (13): [`docs/algorithm-examples/change-surface-concentration.json`](../../algorithm-examples/change-surface-concentration.json) — test data for the table test; ...

## Mutations
3-6 plausible wrong implementations and the example id that kills each:
- "E = 0 instead of 1 when K = 1" -> CS-02.

## Where the result is visible
Screen and field, or API field, or "safe behaviour: ...".
````

### Required sections

`Purpose`, `Code`, `Rules`, `Edge cases`, `Examples`, `Mutations`, `Where the result is visible`.
`Input and output` and anything else are added only when the doc is unclear without them.

### The rows file

- `docs/algorithm-examples/<name>.json`, one per doc; the doc's `## Examples` section keeps the
  prose about the input shape and a link to it, never the rows themselves.
- Its body is a JSON array (shown below as one `examples` row). Each row is an object:

  ```json
  [
    {
      "id": "CS-01",
      "input": {"folders": {"src/api": 1}},
      "expected": {"changedFiles": 1, "concentration": 100, "band": "focused"},
      "note": "K=1: E=S=M=D=1, score=1"
    }
  ]
  ```


  | Key | Required | Meaning |
  |---|---|---|
  | `id` | yes | Unique string within the doc (e.g. `CS-01`); the test title. |
  | `input` | yes | Any JSON; the doc's prose defines its shape and the test maps it to a call. |
  | `expected` | yes | Any JSON (`null`/`false` allowed); how it is compared is up to the test, normally a subset match (`expect.objectContaining`) of the listed keys. |
  | `note` | yes | The **independent derivation** of `expected` from the Rules section, with the arithmetic. Never "what the code returned". |
  | other | no | Passed through untouched, e.g. `tol` for a numeric tolerance the test honours, or `"only": "server"` for a row a twin cannot receive (the twin's test skips it, and the doc's Code section says why). |

- Rows are returned in file order. One case per row: a boundary checked on both sides is two rows.
- Numbers are **verified by running the real code** before the doc is accepted; a mismatch with
  the hand derivation is a defect in either the doc or the code and is settled by review, never
  by silently copying the code's output into `expected`.

### Front-matter

| Key | Values |
|---|---|
| `type`, `title`, `description`, `tags`, `generated` | OKF v0.3 keys, as for every KB article (`type: "Algorithm"`). |
| `reviewed` | `no` until reviewed, then the review date `YYYY-MM-DD`. |
| `reviewer` | `none`; `ai` once the AI review passed and the owner sign-off is pending; `ai+owner` once the owner signed. |

Re-review (reset to `reviewed: no`) whenever a rule or a formula changes. Adding or fixing a row
that only re-derives an existing rule does not need a re-review.

## Writing the test

The test maps `input` to a call of the real function and compares with `expected`. It contains
no numbers of its own.

Server, jest (ts-jest). The import compiles to a `require`; the jest transform does not match
`.cjs`, so node loads the loader as-is (no `allowJs`), and TypeScript takes the types from
`load-examples.d.cts`:

```ts
// server/src/logs/change-surface/change-surface-metrics.algo.spec.ts
import { loadExamples } from '../../../../scripts/algo-docs/load-examples.cjs';
import { computeChangeSurface } from './change-surface-metrics';

const rows = loadExamples('change-surface-concentration');

it.each(rows)('$id', ({ input, expected }) => {
  // `expected` is `unknown`; objectContaining takes it without a cast.
  expect(computeChangeSurface(toFacts(input))).toEqual(expect.objectContaining(expected));
});
```

`loadExamples<I, E>(name)` may name the documented input and output shapes, typed the way
`JSON.parse` is (the loader checks the row shape, not the contents), so a test reads
`input.tokens` without casts: `loadExamples<{ tokens: Tokens }, { cost: number | null }>('cost-formula')`.

Client, vitest. Vite would transform the `.cjs` file as ESM, so load it through node's `require`:

```ts
// client/src/viewer/lib/<module>.algo.test.ts
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const loader: typeof import('../../../../scripts/algo-docs/load-examples.cjs') = createRequire(
  import.meta.url,
)('../../../../scripts/algo-docs/load-examples.cjs');

it.each(loader.loadExamples('<name>'))('$id', ({ input, expected }) => { /* ... */ });
```

Hook, `node --test`:

```js
// hook/.claude/telemetry_tool/__tests__/<name>.algo.test.js
const { loadExamples } = require('../../../../scripts/algo-docs/load-examples.cjs');

for (const row of loadExamples('<name>')) {
  test(row.id, () => { /* ... */ });
}
```

The loader finds the repo root by walking up from its own directory to the first `.git`, or,
without one, to the first directory holding `docs/knowledgebase/algorithms/`, and reads
`docs/algorithm-examples/<name>.json` there; it is independent of the runner's working directory. The hook test reaches outside `hook/`, which is fine because
`hook/` tests never ship with the plugin.

## Review process

1. The author writes the doc and the test, runs the real code on every row and fixes whichever
   side is wrong.
2. A **separate** AI review: a fresh sub-agent that did not write the doc runs
   `scripts/algo-docs/review-prompt.md` against the doc. It recomputes every row from `input`
   and the rules without looking at `expected`, checks doc against code, mutations and
   boundaries, and returns a verdict.
3. On `reviewed`, the front-matter becomes `reviewed: <date>` / `reviewer: ai`, and the doc goes on
   the owner's sign-off list. The owner reads only Purpose, Rules and the rows file; after
   sign-off the front-matter becomes `reviewer: ai+owner`.
4. On `needs-changes`, fix the doc or the code and re-run the review.

No automation beyond the loader: no hashes, no generated summaries, no release gate.
