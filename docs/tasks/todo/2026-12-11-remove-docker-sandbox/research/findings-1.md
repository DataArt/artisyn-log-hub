---
type: "Research"
title: "Remove the Docker Claude Sandbox: codebase research"
description: "Archive of the planning-time research report: references, patterns and open gaps"
---

Read-only pass; nothing was modified or run. Paths are relative to `d:/_work/Artisyn-LogHub/_repo/` unless absolute.

## Requirements summary
Delete the docker-dev Claude sandbox: 21 tracked files in `scripts/claude-docker*` and `docker-dev/`, plus its algorithm doc, rows file, test and KB article. Remove every tracked reference to it. Remove the hook's `ARTISYN_PROJECT_ROOT` override, so a linked worktree always resolves to the main checkout; this is a MINOR hook bump (current version 5.4.0, so 5.5.0). Drop the `tool-wrap-check` live Linux check. Fix two big-prod-e2e-test failures: S11 becomes a plain worktree session, and the `contextGrowth` prompt is corrected. Git-ignored `docker-dev/claude-home/` and `.worktrees/` both exist on disk and must stay. `open_questions_ru.md` has no open questions. `notes.md` holds the S11 root cause and says the local sandbox leftovers are already cleaned.

## Wireframes
None referenced.

## Knowledgebase
**Articles that set rules for this work**
- `.claude/rules/hook.md`
  - Edit only `hook/.claude/telemetry_tool/` and bump `version.json` there.
  - Run the `update-install-instructions` skill, then `npm run build:hooks-installer`, then `npm run refresh:dogfooded-hook`.
  - The dogfooded copy `.artisyn/marketplace/plugins/log-hub-hooks/` is git-tracked, and both its `INSTALL_HOOK.md` and minified `core.js` contain the variable. The acceptance grep therefore fails until it is refreshed.
- `docs/knowledgebase/hook-api-versioning.md`
  - The behaviour-history table has the columns version / what changes / what an older hook does. The last row is `5.4.0` (line 1216); add the new row after it.
  - Old rows stay unchanged (1194 `2.23.0`, 1207 `4.3.0`, 1208 `4.3.1`).
  - Prose to rewrite: 539–547, 623, 638, 726.
- `docs/knowledgebase/algorithms/README.md`: a doc, its rows file and its README row go together. `scripts/__tests__/algo-docs.test.js` checks that docs and rows files pair one to one, so delete `algorithms/sandbox-prune-classification.md`, `docs/algorithm-examples/sandbox-prune-classification.json`, `scripts/__tests__/sandbox-prune.algo.test.js`, README line 125 and `index.md` line 140 together.
- `docs/knowledgebase/algorithms/security-scan-summary.md`: the label table is part of the algorithm doc (lines 42–43). Rule 1 silently drops rows whose `tool/scope` is not in the table, so a leftover old `node-runtime/docker-dev` row does no harm. The rows file `security-scan-summary.json` does not mention `docker-dev` or `node-runtime`, so no row has to change.
- `docs/knowledgebase/hook-system-overview.md` § Path resolution (279–315): the main-checkout root and session-anchor model that remains.
- `CLAUDE.md` test policy: only algorithm, API contract and scenario tests. Here that means steps in the existing `s-hook-01`, no new spec.

**KB articles to edit for references (line numbers)**

| Article | Lines |
|---|---|
| `index.md` | 92, 140 |
| `agentbook.md` | 142 ("deletion guards as in docker-dev-container.md"; inline the rule) |
| `ci-security-scans.md` | 43, 51, 145, 290 |
| `git-hooks.md` | 37–38, 73 |
| `legacy-design-decisions-map.md` | 110 (T-79) |
| `release-pipeline.md` | 32 |
| `repo-identity.md` | 33 |
| `upload-job-queue.md` | 134 |
| `hook-installation.md` | 603 ("dev-container provisioning") |
| `test/contract-tests.md` | 27–30 |
| `test/scenarios.md` | 37–39, 79, 131 |
| `test/overview.md` | 107 |
| `test/big-prod-e2e-test.md` | 4, 72, 77, 103, 168, 314–327 |

`tool-monitoring.md` 189–192 is about Claude Code's own sandbox feature, not this one; leave it.

**Uncommitted edits.** The working tree already has uncommitted changes from another task (GH-281) in `index.md`, `test/{overview,scenarios,contract-tests,big-prod-e2e-test}.md` and big-prod `scripts/lib/node-lts.mjs`. Edit on top of them.

## Existing patterns

**Hook (`hook/.claude/telemetry_tool/`)**
- `git-context.js` `resolveRootFromCommonDir`: the single root lookup. It calls `projectRootOverride(cwd)` first; without that call the memoised `--git-common-dir` path is already the wanted behaviour. `getGitContext` already returns `worktreeRoot` and `branch` from the worktree.
- `hook-guards.js`, four places:
  - `resolveInstalledRoot` (line 79).
  - `resolveSessionCwd` (198: the `override` block and `!override && !launchGitDir`).
  - `logSessionContext` (336: prints `ARTISYN_PROJECT_ROOT=` in the log line).
  - The header and JSDoc comments.
- `upload-queue.js` `JOB_ENV_KEYS` (line 73): drop the key.
- **Not named in FR-4:** `pat-connect.js` lines 55 and 147 also import and use `projectRootOverride` (`resolvePlace`). Deleting the module without changing it breaks the build. The replacement is `nearestGitDir(cwd) !== null`.
- `__tests__/tool-wrap-fidelity.algo.test.js` 53–55 deletes the env var; it must go for the acceptance grep.
- `INSTALL_HOOK.md`: 645, 716–729, 738, 753, 758. `HOW_HOOK_WORKS.md` has no mention of the variable (only a generic worktree phrase at 478), so nothing needs removing there.
- S11 failure mechanism: `isAllowedUploader` (`otel-receiver.js` 4054) requires the uploader inside the job's `gitRoot` or the user's plugins dir. With `gitRoot` = main checkout it passes unchanged.

**Scenario (`tests/scenarios/hook/s-hook-01.spec.ts`)**
- Steps 12–15b are at lines 736–826, the header comment at 76–80. `promptAndStop(sid, projectRoot)`, `uploadedGit` and the per-config `KEYS` can be reused.
- Step 13 should take step 14's assertions (`KEYS.main`, root = `mainRepo`, `worktreeRoot` = `worktree`) with the variable set, plus "no work dir in the worktree".
- The `elsewhere` dir is used only by step 15. Step 15c is unrelated to the override and stays.
- `helpers/hook-process.ts` `fakeHomeEnv` (220, 233) and the comment in `helpers/installer.ts` (87) name the variable. Neither is on the allowed-leftovers list, so both must go.
- `s-hook-09.spec.ts` step 14 (898–960) already covers a worktree launch without the variable.

**big-prod-e2e-test (`.claude/skills/big-prod-e2e-test/`)**
- `scripts/lib/worktree.mjs` `prepareWorktree`: today copies the settings and `.artisyn/` (including `log-hub.local.json`), allocates a port and rewrites the endpoints. The new version skips `log-hub.local.json` and the port. `freePort`, `rewriteOtelPort`, `readJson` and `writeJson` then have no other user (`scripts/scenarios/stand.mjs` has its own `freePort`).
- `scripts/run.mjs`: P5 worktree block (436–445, logs the port), `checkWorktreeOverride` (683–703, currently `inWt && !inMain`, called right after S11 in P8). `aiWorkDirHasSession(dir, sid)` can be reused with the condition inverted.
- Branch check: `ApiClient.getSessions(rid)` in `scripts/lib/api.mjs` returns rows of the sessions list, which carry `gitBranch` (`server/src/logs/repositories.controller.ts` 1357, client `RepositorySession`). `WORKTREE_BRANCH` is already exported.
- `scripts/scenarios.mjs` S11 (212–222) and its comment at 19. S11 is the only scenario that sets this variable. The override branch in `scripts/lib/sessions.mjs` `cwdOk` (102–112) goes with it.
- Also `SKILL.md` 27 and 32–33.
- `scripts/__tests__/big-prod-e2e-test.test.js` pins S11: `env` at 893, "S11 stays the last session" at 895, `envFor` at 934, `envFor(…, null)` throwing at 941. These need updating.
- `scripts/prompts/checks/contextGrowth.md`: `tab=charts` redirects to `readChartTab()`, the last chart shown, Dashboard by default (`SessionDetailPane.tsx` 217–224). The direct tab id is `context-growth`, so open `{{SESSION_URL}}&tab=context-growth`.
- `growth-step-row` exists only after the turn row (`growth-row`) is expanded with the button titled "Expand steps" (`ContextGrowthChart.tsx` 348). `tests/scenarios/view/s-sess-14.spec.ts` 222–240 has the exact flow.

**CI and scripts**
- `.github/workflows/security-scans.yml`:
  - 41 and 71: `docker_changed` regex.
  - 896–904: `DOCKERFILES` and "both Dockerfiles" comment.
  - 1052–1054: comment.
  - 1078: scope loop.
  - 1104: `SUMMARY_ROWS`.
  - 1130–1137: upload step.
- `scripts/ci/node-runtime-check.js`: header comment, `dockerDevVersion` (also exported), `targetVersion`, scope loop at 171.
- `scripts/ci/security-summary.js` line 69 (`LABELS`).
- Also: `.github/dependabot.yml` 1–3, `.github/workflows/gitleaks.yml` 25, `.gitleaks.toml` 19 (description only), `.gitattributes` 3–4 (not named in FR-2), `.gitignore` 25–28 (comments only, keep both paths) and 39 (comment says "sandbox worktree").
- `work-hub/image/Dockerfile` lines 7 and 14 mention docker-dev. The Node and Claude pins are identical in both files (Node 26.15.1, Claude 2.1.304, same sha256), and the source URLs are already in its own comments.
- `scripts/tool-wrap-check/`:
  - `create-check-project.mjs`: `--claude-home`, `claudeHome`, `liveImage`, the `check:linux-live` script, the `live-settings.json` entry, the `buildHook()` call commented as being for the live run, `hookDir` in the config.
  - `template/run-check.mjs`: `runLive`, `LIVE_*`, args, and helpers to check for other users (`readCalls`, `safeReaddir`, `readJsonOrNull`, `SESSION_ID_PATTERN`).
  - `template/linux/live-settings.json`: whole file. `template/README.md`: live parts.
  - `template/linux/Dockerfile` serves `check:linux` and stays.

**Other references FR-2 does not list by name**
- `README.md` 142–147.
- `server/README.md` 22–23.
- `server/artisyn-log-run-local/docker-compose.yml` 5–9 and 31 (comments; `log-hub-net` network).
- `server/test/contract/README.md` 21–22 and `server/test/contract/setup/global-setup.ts` 106.
- `scripts/scenarios/run.mjs` 123 and 649.
- `client/vite.config.ts` 40.
- `artisyn-hooks-installer/src/install.ts` 2169, and `otel-env.ts` 41 as well as its header.
- Comments in `playwright.config.ts`, `playwright.scenarios.config.ts` and `playwright.site.config.ts` ("5 in a Claude sandbox").
- `tests/scenarios/README.md` 133.
- `.claude/claude-isolation.json`: outside the launcher and sandbox files, the only reference my grep found is `README.md` 147.
- `.claude/repo_config/repo-health-checks.json`: line 9 (`environmentNotes`), plus a "sandbox" hit in the scenarios check instructions at line 47.
- `project-env.json` has no mention of the sandbox.

**`tests/timeout-scale.ts` and `LOG_HUB_TEST_TIMEOUT_SCALE` must stay.** `.github/workflows/nightly-scenarios.yml` line 60 sets it to `3`. `scripts/scenarios/run.mjs` `resolveWorkers`, `scripts/__tests__/scenarios-run.test.js`, the three Playwright configs, the scenario fixtures and `s-site-01` use it. Only the sandbox wording in its comments changes.

## Open gaps
1. **`pat-connect.js`** is missing from FR-4's file list; the plan must add it.
2. **`TEST_DATABASE_URL`**: the sandbox was its documented reason, but the scenario runner and contract setup still read it. The requirements do not say whether to keep it. Keeping it and rewording the docs is the smaller change.
3. **`.claude/claude-isolation.json`, the `log-hub-net` network and fixed container name, and `max_connections=300`** were (partly) there for sandboxes. The requirements do not say whether to remove them. I did not check whether AgentBook or Work Hub use the network.
4. **FR-WT timing**: it runs in P8 right after S11, but the branch check needs an ingested session, and ingestion is polled in P9. Either poll in P8 or split/move the check to P9.
5. **"S11 stays last" rule**: its reason was a later main-root session sweeping the worktree transcript into the main `hook.log`. The new check expects the id in the main log, so that reason looks gone, but the same sweep could make the "in main `hook.log`" part pass for the wrong reason. The plan should decide.
6. **OTEL in the S11 worktree**: the copied `settings.local.json` keeps the main endpoints. That a plain worktree session registers and ingests end to end is supported by the KB (GH-149 check, 2026-11-17) and `notes.md`, not by a run I made. Only the final big-prod run proves it, and that run is user-invoked and spends real Claude credits.
7. **Acceptance grep vs "ignored" step**: the allowed leftovers cover only the `s-hook-01` step. A comment in `hook-process.ts` or the new `INSTALL_HOOK.md` text naming the removed variable would fail it.
8. **Queued jobs from older hooks** may still carry `ARTISYN_PROJECT_ROOT` in `env`, with `gitRoot` = the worktree. The new code would not read the variable; I did not trace how such a job finishes. This could go in the versioning row.
