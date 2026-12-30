---
okf_version: "0.3"
---

# Knowledgebase Index

Before reading any KB file, check this index to find the right file. Do not glob the knowledgebase
directory.
After adding, removing, or renaming any KB file, update this index.

Each line says **when to read** the article and names its key files or terms, nothing more — the
article itself holds the details. Keep new lines to one or two sentences.

## Cross-cutting

* [Technical Design Principles](technical-design-principles.md) - Read before designing an install, update, self-bootstrap or state-file change in any component: upgrade forward on rollout (replace older processes / copies, convert old state, add needed settings) and what "safely" means

## Client

* [Client Components Structure](client-component-map.md) - Read when you do not know which folder holds a UI area (skip it for a change inside a file you already found): folder-level map of `client/src`, entry files, owning KB articles, and modules not where their name suggests (`tab-ids.ts`, session tab bar and lens, `MainNav`). Not a per-file list — find files with grep/glob
* [Client Component Hierarchy](client-routing-and-layout.md) - Read before touching SPA routing, the provider tree / consent gate, lazy chunks (~8, never more than 10), URL state (`lens=`, `session=`, tab params), per-user browser storage keys, window events, `location.state` tab seeding, or embed mode / `#/embed/live` (VS Code frames)
* [UI Principles](ui-principles.md) - Read before implementing any UI behaviour: access messaging, error handling, light-only colour scheme, chart patterns
* [Client Feature Flags](client-feature-flags.md) - Read before hiding an unfinished client feature behind a `VITE_*` build flag (`lib/feature-flags.ts`)
* [Session Log View](session-log-view.md) - Read before touching the session Logs tab or the `/logs` payload: the payload contract (`agent-` prefix rules, descendant loading, client-only types), the Workflow tool lifecycle (rejected-before-launch = failed), log parser, tool-call core, `ToolCallView` and the Shell tab (Bash + PowerShell calls, `shell` filter), Context Growth steps, nested `claude -p` sessions, background MCP calls (`⧗ background`)
* [Session Map Tab](session-map.md) - Read before touching the session Map tab (`session-log/session-map/`) or `GET …/logs/delta`: delta → merge → parse → model flow, polling and reload, `/logs` watermark suspension, tool families, file list
* [Raw Logs Renderer Subsystem](raw-logs-renderers.md) - Read before touching `session-log/raw-logs/`: layers, dependency graph, adding a renderer
* [System Context Anatomy Tab](sysctx-anatomy-tab.md) - Read before touching the `sysctx` session tab, its "View system prompt" modal, its Recommendations modal or the Logs `StartupContextLine`: data sources, partitions, banners, the prompt viewer, recommendations, test ids
* [Harness Usage Tab](harness-usage-tab.md) - Read before touching the session "Harness usage" tab: the five element kinds, slash-command shapes, tree assembly rules, why it bypasses `parseSessionLogs`
* [Executive Summary Report](executive-summary-report.md) - Read before changing the Executive Summary report or its PDF (sections, cost rollup, the CSP `'wasm-unsafe-eval'`)
* [Bytes-per-Token Ratio](token-byte-ratio.md) - Read before using or changing `BYTES_PER_TOKEN` (3.5) and what it must not be used for

## Server and API

* [Server HTTP API map](server-endpoint-map.md) - Read before adding or changing an HTTP route: guards legend, access rules (admin grants no session-data access, team reads only current members' rows, 404 for not-yours), error / body-limit / ingest-order / no-store / security-header conventions, the M2M API rules, hook-route backward compatibility, a controller index and the routes with non-obvious behaviour. Not a route list — grep the controllers
* [Public API and Personal Access Tokens](public-api.md) - Read before touching `server/src/pat/`, a handler marked `@PatReadable` or its response type, or `scripts/openapi/`: which routes a PAT can read, how to add one, the OpenAPI generator (`npm run build:openapi`) and the compatibility rule within v1
* [Twins Registry and Cross-Cutting Rules](twins-and-cross-cutting-rules.md) - Read before changing any constant, regex or rule that may also exist in another package (server / client / hook / installer / M2M token generator), and before adding an env var, a lazy chunk, an installer-written setting, a background job or a Workflow status rule
* [Server Conventions](server-conventions.md) - Read before writing server code: gotchas (Drizzle array binding → `malformed array literal`, never read transcripts in list/analytics endpoints), DB query patterns, Argon2id hashing, perf-test framework, pino logging
* [Server Log Subsystem](log-subsystem.md) - Read before touching the server's own operational logs (not session telemetry): pino loggers, daily + `LOG_FILE_MAX_MB` size rotation, log-safe URLs and aggregated anonymous 401/404 lines, hourly retention sweep, where logs live in the container
* [Upload Queue](upload-queue.md) - Read before touching `POST /api/v2/logs` / `POST /api/v2/logs/append` ingest or adding any background job/queue (the house `SKIP LOCKED` + lease pattern): request-path guards (key before body, bounded inflate, 400/413/415/429), per-user contained staging, claim, lost-lease quarantine, 900 KB chunks, malformed-line tolerance, append rows (`start_line`, `upload-full`), bounded-memory ingest and its measured peaks (448 MB container, V8 WASM flags), worker stats, admin Upload Queue tab
* [Session Log Part Disk Cache](session-part-cache.md) - Read before touching the parts route's disk cache (`server/src/logs/part-cache/`, `SESSION_PART_CACHE_*`): hit/miss read path, fill, TTL and size-cap sweep, removal with deleted data, `partCache` on admin/system and the Part cache card
* [Repository Identity](repo-identity.md) - Read before touching how `repositories.repo_url` is derived: URL normalisation, local `<email>/<path>` identities, team add-repo mapping, the startup merge
* [Team Session Rules](team-session-rules.md) - Read before adding or changing ANY read that shows a team sessions, or touching `server/src/logs/session-rules/`, the tables `team_repository_session_*` / `team_session_rules_queue` or the "Edit rules" dialog: allow / deny rules on session tags, the shared filter `teamSessionFilterSql`, evaluation on write, lock order, recalculation queue
* [Session Data Retention](data-retention.md) - Read before touching the session purge job (`SESSION_RETENTION_*` env vars, eligibility, audit), the M2M log retention (`M2M_LOG_RETENTION_DAYS`), the deletion of dead personal access tokens and their usage counts or the hook-side OTEL file prune
* [Session Export, Import and Statistics Export](session-export-import.md) - Read before touching repository export/import or the statistics export: zip format, `export_import_jobs`, import validation and merge
* [System Info & Cluster](system-info-and-cluster.md) - Read before touching `server/src/cluster/` (worker launch, `CLUSTER_MODE`), the System Info API/tab or the `ai-tool-versions` scheduler
* [Profiling Mode](profiling-mode.md) - Read before touching `server/profiling/`, `server/src/profiling/` or `markLogWalk`, and when adding or renaming a background job (`units.cjs`): `LOGHUB_PROFILING=1`, how the probe attaches, `logs/perf/`, the idle-work marker, what breaks the probe
* [Profiling Findings Register](profiling-findings-register.md) - Read before investigating or fixing a profiling finding, and before removing a repeated query or read: every known finding with its decision (`open`, `fixed`, `kept`, `false`) and reason; the `perf-findings` skill checks against it
* [Static Asset Serving](static-asset-serving.md) - Read before touching how the built SPA or server static files are served: the three `static-dir.ts` runtime layouts (installer 404 trap), brotli/gzip precompression, `Accept-Encoding` negotiation, `/assets/` cache policy, gzip of large `/api` JSON answers (`json-gzip.ts`), the server never writing into the served static dir at runtime
* [Repo-Local Packages](repo-local-packages.md) - Read before touching `packages/` (`@loghub/pricing`, `@loghub/bash-view`, `@loghub/binary-stub`, `@loghub/session-rules`, `@loghub/recommendations`) or sharing code between server, client and hook: linking, alias, hook bundle, Docker, package rules

## Database

* [Database Structure — cross-table rules](db-tables.md) - Read before writing queries or ingest logic that span tables: core ER diagram and the rules the DDL cannot show (session trees, soft vs hard delete and cascades, extracted `logs` fields, hook upload replaces `logs.body` vs keep-longer on zip import, OTEL rows, derived per-session tables, pricing, team vs personal scoping, `server_settings`, `m2m_log`)
* [DB Schema - Code Location and Structure](db-schema-code.md) - Read when adding or changing a table: Drizzle schema location (`server/src/database/schema/index.ts`), DI wiring, the hand-written migration with `COMMENT ON` then `npm run db:state` (**never run `drizzle-kit generate`**), the ambient transaction (`runInTransaction` / `afterCommit`), Drizzle limitations
* [Current DB State (DDL)](db_state.sql) - First stop for any table or column name and schema question: the current DDL with table and column comments (not the migration history); regenerated by `npm run db:state`, never edit by hand

## Cost, sessions and analytics

* [LLM Call Math](llm-call-math.md) - Read before any token or cost formula: `TokenBreakdown`, `computeCost`, cache and vision costs, sub-agent aggregation, utility calls, the session price date, `costBreakdown` / `totalCost`, the per-effort-level split (`session_effort_costs`, `treeEffortSplitCtes`)
* [Session Metric Scope (root vs tree)](session-metrics-scope.md) - Read before adding or showing ANY session metric: additive metrics are summed over the root and all sub-agents, canonical helpers, the double-count trap, per-surface status
* [Budgets, Spend tab and Threshold Notices](budgets.md) - Read before touching `server/src/logs/budgets/`, the Spend tab, Settings › Budgets, the budget notices (bell, banner, email) or the Budget burn view / Budget report: scope kinds, who may view or manage, the caller-independent spend rows, root selection, the threshold job, cleanup, routes and file map
* [Change Surface](change-surface.md) - Read before counting changed files / folders / modules: the concentration formula, union-never-SUM, path normalisation, `repo_code_inventory` denominators
* [Turn-End Cost Advisor and Session Attributes](turn-end-cost-advisor.md) - Read before touching the post-turn analysis hook/worker, the advisor or session attributes (`attr=` filters, `attr:<key>` group-by)
* [Claude Code Version Check](claude-version-check.md) - Read before touching `server/src/ai-tool-versions/`, per-session Claude Code version extraction or the `claude-version` detector
* [Researching Model Pricing & Context Length](model-pricing-research.md) - Read before writing a `model_pricing` backfill migration: where to look up current prices and context windows
* [session_id vs sessionId](session-id-vs-sessionid.md) - Read before joining on a transcript's snake_case `session_id`: it is a `--resume` artifact, never an attribution key

## Hook

* [Hook System Overview](hook-system-overview.md) - Read first for any hook change: where the source lives (`hook/.claude/telemetry_tool/`) vs the installed and dogfooded copies, event wiring, the minified esbuild build (thin entries + one shared core.js, compile cache, WASM, source maps as a release asset), non-obvious scripts, path resolution, upload pipeline (namespaces, manifest, lock, gzip/chunks, injected lines), design rules (fail-open, minified but auditable code, every Node.js LTS, CommonJS, the hard privacy constraint: user and local files are uploaded as metadata only, never their content), `denyInsteadOfPrompting` and post-interrupt PostToolUse behaviour
* [Hook Installation Guide](hook-installation.md) - Read before touching install / upgrade / uninstall or the hook config: gotchas (marketplace dedup by folder path, `npx` caches by name+version), `log-hub.json` keys (OTEL, `okf`, `toolWrap`), per-user OTEL state, the user-scope and project `settings*.json` env blocks, the `Read` deny rules, the `loghub-api` skill and its token file
* [Hook API Versioning](hook-api-versioning.md) - Read before changing any hook-facing route or payload: `/api/v2/logs` (v1 removed) and `/api/v2/logs/append`, the hook-version × route compatibility matrix, body limits, receiver contracts, additive fields by hook version, and the hook-side behaviour history by version
* [OTEL Receiver](otel-receiver.md) - Read before touching `otel-receiver.js`, `otel-register.js`, `user-state.js` or the receiver install steps: the per-user shared receiver (2.30.0), register / hello / routing, legacy per-project mode, restarts, chunk layout, realtime sender, Claude apps gateway sessions, the uploader role, queue-only mode and the idle rule (3.0.0)
* [Upload Job Queue](upload-job-queue.md) - Read before touching `upload-queue.js`, the `Stop` / `SessionEnd` hand-off in `send-logs-hook.js`, `--run-job` or the receiver's uploader role: `~/.artisyn/upload/` layout, job name and schema, exit codes, heartbeat, hand-off decision and 800 ms `SessionEnd` fallback, claims, retries and `failed/`, queue-only receiver, no-connection fast fail, component / hand-off / fallback diagrams (hook 3.0.0)
* [Log Schema Reference](log-schema/index.md) - Read when you need the shape of a Claude Code transcript line: message types, assistant/user structure, attachment sub-types

## Feature subsystems (OTEL, OKF, Tools/MCP)

* [OTEL Tabs](otel-tabs.md) - Read before touching `server/src/logs/otel/`, the repository / session / team OTEL tabs or `POST /api/v2/otel-realtime`: channels, `otel_*` tables, classification, states, access, per-session OTEL status, compatibility matrix
* [OKF Usage](okf-usage.md) - Read before touching the session or repository OKF tab (summary line, Versions, Wrong format, Hot files, Explorer), `server/src/logs/okf/`, `OkfUsageResponse`, `session_okf_access` / `okf_snapshots`, the reference snapshot, the OKF team filter the hook's OKF snapshot upload, or knowledge bases outside the session repository (`okf-external-snapshot` line, `okf_external_snapshots` / `session_okf_external_bundles`, `ext:` keys); also lists what the 2026-11-21 cut removed
* [Tool Monitoring (Tools/MCP tab)](tool-monitoring.md) - Read before touching the Tools/MCP tab, `server/src/logs/tool-monitoring/`, `packages/tool-monitor/` or the hook's CLI tool wrapper: channels, config merge, shims, safety, routes, background MCP calls (CC ≥ 2.1.212)
* [Secret Audit](secret-audit.md) - Read before touching `server/src/secrets/` outside the pure detection engine: the background `SecretScanService` (claim, lease, append vs full scan, retries), the ingest / import mark, the config key and its invalidation events, the backfill, the fingerprint key, env vars, and the read API (own-sessions scope, OK marks, `others`, team aggregates / patterns)

## Auth and accounts

* [Authorization and Authentication](authorization-and-authentificaiton.md) - Read before touching auth or any data-access check: the admin role grants no session-data access, the six `AUTH_MODE`s (incl. strict-managed admin-provisioned accounts, bootstrap admin, email limiter, and cognito-oauth AWS Cognito sign-in with its `ADMIN_CONTACT_EMAIL` bootstrap and `users.display_name`), startup validation, rate limits, route gating, Mode 1's local-caller gate, team access modes and roles, team reads limited to current members' repository rows (404 for not-yours), Cognito subject binding and provider policy, session cookie name, user disable, API-key format 2 and failed-key throttle, logged security events, the Mode 1 identity hint header `X-LogHub-Identify-As`, the M2M token of a larger platform (`M2M_TOKEN_HASHES`), personal access tokens (`lhp_…`, `PAT_*`)
* [User Account Flows](user-account-flows.md) - Read before touching invites, signup, password reset, strict-managed set-password links (admin create / resend, bootstrap), admin reset link / email rename, accounts created through the M2M API, the data-collection consent or the new-user nudge
* [Deployment Auth Mode](deployment-auth-mode.md) - Read before changing a deployed instance's auth: why Mode 4 never falls back, how `AZURE_*` and other env vars reach the container, the public AWS topology decisions (one ECS task, task-local storage, how `TRUST_PROXY` is measured) and the link to the must-have settings, verifying the live mode

## Build, CI, release and dev environment

* [Release Pipeline](release-pipeline.md) - Read before touching `release.yml` / `checks.yml`, `scripts/release-kit.js`, `release-template/` or when cutting a release: versioning, job order, GHCR tags, install kit (incl. the hook source-maps zip and the audit path, and the `m2m/` folder), local test bundle, Node.js version
* [CI Security Scans](ci-security-scans.md) - Read before touching `security-scans.yml`, `virustotal.yml`, `scripts/ci/` or the config-guard allowlist, or when a scan row / PR security block looks wrong
* [Git Hooks and Secret Scanning](git-hooks.md) - Read before touching `.githooks/`, gitleaks config or when a commit/push is blocked by the scan
* [Local Image Generation](local-image-generation.md) - Read when you need a picture from a prompt (icons, mascots, About art) or touch `scripts/imagegen.js`: stable-diffusion.cpp in Docker/native + FLUX.1-schnell on a local GPU, no Python; setup, presets, styles, prompt tips, what never goes into git
* [VS Code Extension](vscode-extension.md) - Read before touching `vscode-extension/` or the web UI's embed mode: modules and the pure `decisions.ts`, detection and the managed check, install / update / stop via the kit and the cross-window `kit.lock`, Connect, the panel and Live frames, the embed contract (hash params, `X-LogHub-Identify-As`, frame messages, `vscode-embed-1`)
* [VS Code Extension ↔ Log Hub API Contract](vscode-extension-api-contract.md) - Read before changing anything the extension and the server / client use from each other (routes it calls, `/health/version` capabilities, framed client routes and embed parameters, frame messages) or releasing the extension: the tables, the additive-only and fallback rules, the extension's own version, and `scripts/check-vscode-api.js` (skill `vscode-api-compat`)
* [User Docs and Site](user-docs-and-site.md) - Read before editing `user-docs/`, the in-app help menu or the GitHub Pages site/deck/one-pager: `nav.json`, link rules, the help generator, the site renderer

## Tests and algorithm docs

* [Test Knowledgebase](test/index.md) - Read before writing or changing tests: suites (scenarios, contracts, algorithm tables, legacy e2e), the 80 % scenario-coverage target, run commands, the scenario stand and contract registry
* [Task Workflow and Post-Implementation Checks](task-checks-guide.md) - Read before running or adding a post-implementation check: the `/adlc-lh:*` lifecycle in short, the checks, discovery and naming
* [Algorithm Docs (doc-driven table tests)](algorithms/README.md) - Read before writing a unit test for an algorithm: one doc per algorithm plus its rows file `docs/algorithm-examples/<name>.json` (the test table — read it only to change rows); required sections and review. Lists every algorithm doc, including those not repeated below
* [Cost Formula](algorithms/cost-formula.md) - Read before touching the per-call cost formula or its twins (`@loghub/pricing`, hook `post-turn-analysis-worker.js`)
* [Effort Level](algorithms/effort-level.md) - Read before touching effort-level order, per-model Claude Code defaults, the above-default test, the dominant level or the per-level cost split (`@loghub/pricing` `effort.ts`, `computeCostSplit`)
* [Budget Spend Math](algorithms/budget-spend-math.md) - Read before touching `budget-math.ts`: budget forecast / runs-out-in, anomaly days, costly sessions (2σ / 3σ) and which crossed threshold gets a notice vs is superseded
* [Files and Lines Changed by a Shell Command](algorithms/shell-file-changes.md) - Read before touching how `bashEditDiff` of Bash / PowerShell calls is read (server extractor, hook `shell_result`), which git commands are left out, or the `shell_*` columns of `session_stats`
* [Work Time](algorithms/work-time.md) - Read before touching session work-time (idle gaps) in `claude-extractor.ts` or its hook twin
* [Transcript Binary Stub](algorithms/transcript-binary-stub.md) - Read before touching how base64 images / PDFs in transcripts are stripped to a stub (`@loghub/binary-stub`, hook `binary-stub.js`, server ingest) or how image bytes / PNG-JPEG dimensions are read back
* [Advisor Evidence](algorithms/advisor-evidence.md) - Read before touching the hook's `advisor-evidence.js` (per-call price, cache rebuilds, cost per prompt, queued prompts) or what the Turn-End Cost Advisor is shown
* [Upload Error Classify](algorithms/upload-error-classify.md) - Read before touching how ingest errors are classified (`upload-error.ts`)
* [Secure Config Gate](algorithms/secure-config-gate.md) - Read before touching `REQUIRE_SECURE_CONFIG` (public mode), its startup refusals (`secure-config-gate.ts`) or any hardening limit resolved by `resolveLimit` in `common/secure-config.ts`
* [Password Policy](algorithms/password-policy.md) - Read before touching `PASSWORD_POLICY` (`any` / `mid` / `long`), its limits and where it is enforced
* [Cognito Claims](algorithms/cognito-claims.md) - Read before touching which email and display name a Cognito sign-in takes from the ID token (`COGNITO_EMAIL_CLAIM`, `COGNITO_EMAIL_FALLBACK`, `email_verified`)
* [Secret Detection](algorithms/secret-detection.md) - Read before touching `server/src/secrets/` detection: secretlint preset, Groups 0–3 custom rules, private keys, placeholder filter, most-specific-rule merge, mask / secretId / HMAC fingerprint, transcript line attribution (FR-5 sources, open-call map), key files in git status, team-pattern save check and vm runner, secret-file list
* [Anthropic Pricing Page Parse](algorithms/anthropic-pricing-parse.md) - Read before touching `parseAnthropicPricing` (model table, web-search price, prompt-length tiers)
* [Harness Snapshot](algorithms/harness-snapshot.md) - Read before touching the hook's harness catalog build or its `snapshotId` hash
* [OTEL Shared Routing](algorithms/otel-shared-routing.md) - Read before touching the shared receiver's `routeRecord`, pending spool, register validation or forwarding
* [OTEL Status Reason](algorithms/otel-status-reason.md) - Read before touching `otel-status.js` (effective scope, config warnings, ok / partial / none, reasons)
* [Upload Job Queue rules](algorithms/upload-job-queue.md) - Read before touching the table-tested queue rules in `upload-queue.js` or their `otel-receiver.js` twins: job name grammar, heartbeat freshness, `decideHandOff`, claims and stuck jobs, `classifyRunOutcome`, `backoffMs`, unreachable codes
* [Hook Blocked OTEL Chunks](algorithms/hook-otel-blocked-chunks.md) - Read before touching `otel-blocked.js`, `otel-blocked.json`, the receiver's `hasPendingChunks` / `dueBlockedPaths` or how `send-logs-hook.js` handles a `blockedByIntermediary` OTEL chunk: backoff 1 h → 24 h, ≤ 20 per run, re-spread after a hook/server change, prune exemption, 1 GB / 90-day disk guard, `otel-chunks-blocked` recommendation
* [Hook User State Bootstrap](algorithms/hook-user-state-bootstrap.md) - Read before touching the hook 4.0.0 bootstrap's pure decisions: `chooseOtelPort` (pin / endpoint / prime-step walk), `binUpgradeDecision` (never downgrade `bin/`) and `decideSessionSettingsWrite` (when a session may write the user OTEL keys)
* [Node Version Check](algorithms/node-version-check.md) - Read before touching `node-version-check.js` or the installer's `node-version.ts`: `NODE_PATCHED_MINIMUMS`, eol / unpatched / unknown classification, the warning text and its per-day throttle
* [OTEL Coverage](algorithms/otel-coverage.md) - Read before touching `computeOtelCoverage` or the `otel-coverage` route: which transcript calls count as missing before / after the OTEL start, unconfirmed realtime calls, the late-start rule and the no-facts-unless-complete rule
* [OTEL Live Tree](algorithms/otel-live-tree.md) - Read before touching the Live view's node-key grammar or `buildOtelLiveTree` (placement under teams / No team, retention, DISTINCT-root totals, agent liveness)
* [Workflow Agent Rows](algorithms/workflow-agent-rows.md) - Read before touching the "#" numbering in the workflow Agents table
* [Session List Flags](algorithms/session-list-flags.md) - Read before touching `session_stats` `main_model` / `has_workflow` / `has_main_assistant`
* [System Context Anatomy](algorithms/sysctx-anatomy.md) - Read before touching `sysctx-anatomy.ts` (startup block, per-partition token estimates)
* [System Prompt View](algorithms/system-prompt-view.md) - Read before touching `system-prompt-view.ts` (prompt viewer modal: snapshot selection, boundary split, path masking)
* [Startup Context Recommendations](algorithms/startup-recommendations.md) - Read before touching `packages/recommendations/` (catalog entries, `matchRecommendations`: byte ownership, precedence, rounding) or the Recommendations modal's numbers
* [Tool-Call Sections and Permission Attribution](algorithms/tool-call-sections.md) - Read before touching `session-log/tool-calls.ts`: which section a call is listed in, which call a permission event belongs to
* [Tool-Call Outcome](algorithms/tool-call-outcome.md) - Read before touching `classifyToolOutcome` (client or its server twin): success / failure / unresolved and the Logs status
* [Usage Activity Buckets](algorithms/usage-activity-buckets.md) - Read before touching `usage-activity-buckets.ts` or the `activity` / `activityBuckets` / `fileCategories` fields of `analytics/tools`: the time axis of the Usage Ranking charts, which bucket a session tree falls into, the row sums
* [View Selector Filter](algorithms/view-selector-filter.md) - Read before touching `view-tree-filter.ts`: which groups, views and metrics of the Analytics view selector a filter text shows, opens and highlights
* [Bash Command View](algorithms/bash-command-view.md) - Read before touching `packages/bash-view/` or the client loader: command layout, FILES summary, `readAccess` kinds
* [PowerShell Command View](algorithms/powershell-command-view.md) - Read before touching the `ps-*.ts` modules or `shell.ts` of `packages/bash-view/`: PowerShell parse masks and `;`-split fallback, layout, working dir, here-string fold, wrapper prefix, FILES analysis (cmdlet table, aliases), highlighting
* [OKF Access Extraction](algorithms/okf-access-extraction.md) - Read before touching `okf-access-extractor.ts` or `okf-pointers.ts`: how a transcript becomes `session_okf_access` rows and the facts route's access sequence, including the `ext:` match against external KB roots
* [OKF Task Context](algorithms/okf-task-context.md) - Read before touching `okf-task-context.ts`: which user entries count as the task
* [OKF Snapshot](algorithms/okf-snapshot.md) - Read before touching the hook's `okf-snapshot.js`: bundle detection, `git check-ignore` flags, front-matter metadata, `okfSnapshotId`, and (`okf-external.js`) the walk-up to external KB roots and the `okf-external-snapshot` line
* [OKF Metadata](algorithms/okf-metadata.md) - Read before touching `okf-metadata.ts`: newer-format hint, `stale_after`, deprecated / `superseded_by`, format hints, bundle summary
* [OKF Usage Counting](algorithms/okf-usage-counting.md) - Read before touching `okf-usage-counting.ts`, `okf-paths.ts`, `okf-team-filter.ts` or the client's `okf-format.ts`: what counts as a KB read, N of M, tokens, the KB cost estimate, files / folders, reference snapshot, team filter, versions / wrong format, external KB roots, display formats
* [Tool Output Format](algorithms/tool-output-format.md) - Read before touching Tools/MCP `output-format.ts`: JSON / table / plain detection and re-alignment
* [Tool Wrapper Fidelity](algorithms/tool-wrapper-fidelity.md) - Read before changing the hook's CLI tool wrapper: fidelity and fail-open rows, the env-gated check project
* [Log Retention](algorithms/log-retention.md) - Read before touching `planLogCleanup` / `LogRetentionService`: which `logs/app-*` / `sql-*` files are deleted by age and size cap
* [Worker Count](algorithms/worker-count.md) - Read before touching `computeInstanceCount` / `resolveInstanceCount` or sizing a small host: cluster worker count from CPUs and memory (container limit or RAM), the `LOGHUB_WORKERS` override
* [Rebuild Load Governor](algorithms/rebuild-load-governor.md) - Read before touching `decideRebuildPace`, `RebuildGovernor.admit()` or `CpuLoadSampler`: run / slope / pause / drain-mode pacing of background rebuilds by CPU load (`REBUILD_*` env vars)
* [Profiling Findings](algorithms/profiling-findings.md) - Read before touching `server/profiling/rules.cjs` or `aggregate-findings.cjs`: SQL shape, file role, the five anti-pattern rules, which names may be stored, the merge of finding files
* [Ingest Body Inflate](algorithms/ingest-body-inflate.md) - Read before touching `body-encoding.ts` or `gzip-sniff.middleware.ts`: gzip / zstd / plain detection (declared, sniffed, mismatch, 415), the declared inflated size (ISIZE, zstd Frame_Content_Size) and the bounded inflate limits (size, ratio, zstd window 2^23)
* [Ingest Hash Skip](algorithms/ingest-hash-skip.md) - Read before touching `decideIngestSkip`, `INGEST_VERSION`, `LogsService.checkUnchanged` or the `body_sha256` / `stats_edit_sha256` columns: when an identical upload is dropped unparsed
* [Ingest Append](algorithms/ingest-append.md) - Read before touching `decideIngestAppend`, the append mode of `LogsService.upsert` or `upload_queue.start_line`: when a staged transcript delta is appended, discarded as stale or failed as `upload-full`
* [Log Body Blocks](algorithms/log-body-blocks.md) - Read before touching `server/src/logs/body-blocks/` or the table `log_blocks`: how a body is split into blocks of about 4 MB, canonical JSON and block checksums, the line limit `LOGS_MAX_LINE_MB`, one gzip stream joined from parts per block
* [Hook Upload Skip](algorithms/hook-upload-skip.md) - Read before touching `decideUploadSkip`, `.claude-logs.sent` / `.claude-logs.sent.v2`, `toolCallsFingerprint`, pending-upload resume or `append-upload.js` (`planAppend`, `stateAfterFull`, `chooseAppendEncoding`) or the upload encoding ladder (`isLogHubError`, `encodingRetry`, zstd → gzip → plain, `server-encodings.json`): when the hook skips re-sending a collected file, when it sends only the new lines, and how it steps encodings after a refusal
* [Transcript Folder Match](algorithms/transcript-folder-match.md) - Read before touching `selectProjectFolders` / `findProjectSlugDirs` in the hook's `session-files.js`, or when sessions are missing from the list although the hook reports successful uploads: which `~/.claude/projects` folders belong to a repo, letter case on Windows, the lookup by session id
* [Executable-Config Guard](algorithms/executable-config-guard.md) - Read before touching `checkConfigGuard` (`scripts/ci/config-guard.js`) or its allowlist
* [Security Scan Summary](algorithms/security-scan-summary.md) - Read before touching `scripts/ci/security-summary.js`: row validation, PR block, badge

## Work Hub (separate product in `work-hub/`)

* [Artisyn AI Work Hub](work-hub.md) - Read before touching anything under `work-hub/` (Rust server, web, image, scripts, tests): container model, Docker names / labels and cleanup rules, env vars, run modes, its own commands, licence and agent-name checks, test stand and fake agent, the checkpoint layer limit
* [Work Hub git proxy and connections](workhub-git-proxy.md) - Read before touching Work Hub remotes, connections, clone-from-a-connection, close + push or `work-hub/sidecar/`: the git proxy sidecar (`wh-gitproxy-<instance>`, `wh-net-<instance>`, `wh-gitcache-<instance>`), vault and capabilities, `wh-git-ctl` commands, push policy, exact error messages, provider-name lint guard, and how to debug the sidecar with `docker exec`

## AgentBook (separate product in `agentbook/`)

* [AgentBook (local sandbox tool)](agentbook.md) - Read before touching anything under `agentbook/` (Rust desktop tool giving Claude Desktop Docker laptops over SSH): crates, per-user data folder, Docker labels, in-container contract, its own commands and checks, scenario suite and manual acceptance list

## Product (separate KB) and history

Product, competitors, product ideas and UX research live in the separate product / PDLC KB:
[`docs/product-kb/index.md`](../product-kb/index.md). The one article from it every developer needs:

* [Product Purpose and Full Data Capture](../product-kb/product-purpose-and-data-capture.md) - Read before proposing redaction or "privacy fixes" to capture: the product captures session data in full by design
* [Legacy Design Decisions Map](legacy-design-decisions-map.md) - Read when you meet a bare legacy task id (T-NN): its topic, summary and the KB section with the current behaviour
