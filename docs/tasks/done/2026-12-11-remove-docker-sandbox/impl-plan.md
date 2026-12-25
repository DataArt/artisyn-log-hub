---
type: "Implementation Plan"
title: "Remove the Docker Claude Sandbox and the ARTISYN_PROJECT_ROOT Override: implementation plan"
description: "Architecture decisions, external surface and chunks for removing the docker-dev sandbox and the hook's project-root override."
---

# Implementation plan: remove the Docker Claude sandbox and the `ARTISYN_PROJECT_ROOT` override

## TL;DR

- Pure removal: no new module, dependency, mechanism, API endpoint or DB change.
- External surface: the hook stops reading the `ARTISYN_PROJECT_ROOT` environment variable (hook 5.4.0 → 5.5.0),
  and the developer-only commands `claude-docker` and `check:linux-live` and the dev-server variable
  `LOG_HUB_VITE_HOST` disappear. Server and payload shapes stay
  as they are.
- **Breaking for anyone who sets the variable:** their linked worktree now uses the main checkout's config, work
  dir and `git.root`. This is what FR-4 asks for; a deprecation period was rejected because only the sandbox set it.
- `pat-connect.js` (the `loghub-api` skill's script) also uses the override and is not named in FR-4. It changes
  with the other hook files; otherwise the hook build breaks.
- `docker-dev/` is deleted **file by file from the tracked list, never as a folder**: the git-ignored
  `docker-dev/claude-home/` with the login token stays on disk.
- `.claude/claude-isolation.json` is deleted too, because only the sandbox launcher reads it.
- Kept, with comments reworded: `LOG_HUB_TEST_TIMEOUT_SCALE` (the nightly CI sets it), `TEST_DATABASE_URL`
  (the scenario runner and contract setup read it), and the local Postgres compose settings (renaming the network
  would only force developers to recreate the container).
- The big-prod `FR-WT` check moves from phase P8 to P9, because the branch is known only after ingestion.

## Reference

[requirements.md](requirements.md)

## Architecture decisions

- **Root lookup.** `resolveRootFromCommonDir` in `git-context.js` keeps only its `--git-common-dir` path, which
  already gives the main checkout. `resolveInstalledRoot` in `hook-guards.js` keeps the rest of its order: script
  install root, then `CLAUDE_PROJECT_DIR`, then the git root of the cwd. `project-root-override.js` is deleted with no
  replacement helper.
- **Session anchor.** `resolveSessionCwd` loses its override branch; the rest of the hook 4.3.0 anchor logic is
  unchanged. In `pat-connect.js`, "in a repository" means `nearestGitDir(cwd) !== null`.
- **Queued jobs written by an older hook** may still carry the variable in `env`. `applyJobEnv` ignores it, so such
  a job uploads the worktree's telemetry folder (`job.telemetryDir`) with the main checkout's config, and is dropped
  when the main checkout has no server URL or API key. No migration: only the sandbox set the variable, and its state
  is already cleaned up (`notes.md`).
- **S11 worktree.** `prepareWorktree` still copies the Claude settings and `.artisyn/`, but skips `ai_work_dir`
  and `log-hub.local.json` and changes no endpoint. It returns `{ dir }`, without a port.
- **`FR-WT`** is evaluated once, in P9, after S11 is ingested. It fails with a named reason when S11 did not run or
  was not ingested. The branch comes from `gitBranch` in the session list (`ApiClient.getSessions`).
- **S11 stays the last ts-webapp session.** A later session in the main checkout could sweep the worktree
  transcript and put the S11 id into the main `hook.log`, so `FR-WT` could pass for the wrong reason. The existing
  assertion stays; the rule's explanation moves to the S11 row of the KB scenario table.
- **Scenario `env` plumbing in big-prod** (`envFor`, the `env` field, the variable check in `cwdOk`) is removed:
  S11 was its only user.
- **`tool-wrap-check`**: the generator no longer builds the hook, because only the live run mounted the bundles.
  It still deletes nothing, so an existing check project keeps an unused `linux/live-settings.json`.
- **Acceptance grep.** Outside the allowed places, texts must not name the removed variable, even to say it is
  gone. This covers `INSTALL_HOOK.md`, KB prose and test-helper comments. "Sandbox" in other meanings (AgentBook,
  Claude Code's own sandbox feature, Stryker, the VS Code scenarios) is left alone.
- **Uncommitted GH-281 edits** are in several of the same KB and big-prod files. Edit on top of them, never restore
  a file from git.

## External surface

**API:** none.

**DB:** none.

**Other**

| Item | Change | Compatibility |
|---|---|---|
| Hook env variable `ARTISYN_PROJECT_ROOT` | No longer read by any hook script | Not compatible for users who set it: the worktree's own config and work dir are no longer used, so `serverUrl` and the API key must be in the main checkout. Telemetry left unsent in the worktree's work dir is no longer picked up by new sessions. The `loghub-api` token file is also looked up in the main checkout, so the user reconnects or moves it. Older installed hooks keep honouring it. The server accepts both |
| Values in hook uploads | Same fields. With the variable set, `git.root` is now the main checkout; `worktreeRoot` and `branch` still come from the worktree | Compatible: identical to what a worktree without the variable already sends |
| Launch directory outside any git checkout | Always a silent no-op; the variable no longer makes an exception | Affects only users who set the variable |
| Upload job file (`schema: 1`) | `env` no longer carries the variable | The format is compatible both ways. A job queued by an older hook with the variable set uploads the worktree's telemetry with the main checkout's config, and is dropped if that config has no server URL or key |
| `hook.log`, `session context:` line | Loses the `ARTISYN_PROJECT_ROOT=` field | Local diagnostics only, nothing parses it |
| Hook version | `5.4.0` → `5.5.0` (the next MINOR if another task takes 5.5.0 first), plus a behaviour-history row in `hook-api-versioning.md` | Normal upgrade path |
| Security-scan results | No `node-runtime/docker-dev` row, no docker-dev image scan or artifact | Compatible: `normalizeRows` drops a row whose label is unknown, so old results still render |
| `scripts/claude-docker*` commands and `.claude/claude-isolation.json` | Removed | Developer tooling, no replacement in this task |
| Env variable `LOG_HUB_VITE_HOST` (client dev server) | Removed from `client/vite.config.ts` | Only the sandbox launcher set it; without it Vite already uses its default host |
| `scripts/tool-wrap-check` | Removed: `--claude-home`, `--live`, `check:linux-live`, and the config keys `claudeHome`, `liveImage`, `hookDir` | Developer tooling. `check` and `check:linux` are unchanged; re-running the generator refreshes an existing project |

## Test coverage plan

- **Scenario:** `s-hook-01`. Step 13 becomes "the variable is ignored", step 14 stays, steps 15 and 15b go, 15c
  stays. No new scenario file; `s-hook-09` step 14 already covers launching in a worktree.
- **Algorithm:** the `sandbox-prune-classification` doc, rows file and test are deleted together, because
  `algo-docs.test.js` checks that they pair up. The `security-scan-summary` doc loses one label; its rows file does
  not mention that label, so no row changes.
- **Existing build-script test** `scripts/__tests__/big-prod-e2e-test.test.js`: only the S11 and `envFor`
  assertions change. No new test.
- **API contract:** no route changes.
- **Owner's step after implementation:** the last acceptance criterion needs a `/big-prod-e2e-test` run. Only the
  user starts it; it takes 30–90 minutes and spends real Claude credits.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Hook without the override | 6 | First: chunks 2, 7 and 8 describe or test this behaviour |
| 2 | Hook knowledgebase | 4 | After 1 |
| 3 | Delete the sandbox | 5 | Independent of 1–2 |
| 4 | CI and security scans | 5 | After 3, which removes the scanned Dockerfile |
| 5 | tool-wrap-check without the live run | 4 | After 3, which removes the sandbox image |
| 6 | Remaining sandbox references | 6 | After 3–5 |
| 7 | big-prod-e2e-test fixes | 6 | After 1 |
| 8 | Hook scenario and final reference check | 4 | Last: checks the result of all chunks |

### Chunk 1 — Hook without the override
No hook script reads `ARTISYN_PROJECT_ROOT`, and a linked worktree always resolves to its main checkout.
Where: `hook/.claude/telemetry_tool/` (`git-context.js`, `hook-guards.js`, `upload-queue.js`, `pat-connect.js`), `hook/INSTALL_HOOK.md`, the generated installer and dogfooded copies
- [ ] `project-root-override.js` is gone, and nothing in `hook/` mentions it or the variable, including comments, JSDoc and `tool-wrap-fidelity.algo.test.js`
- [ ] Config root, work dir and `git.root` of a worktree session are the main checkout's, with `worktreeRoot` and `branch` from the worktree, whether or not the variable is set
- [ ] `pat-connect.js` finds its repository through `nearestGitDir` and still falls back to the home folder outside a repository
- [ ] `INSTALL_HOOK.md` describes worktree behaviour without the variable (`HOW_HOOK_WORKS.md` never named it)
- [ ] The hook version is bumped per External surface and propagated by `npm run build:hooks-installer` and `npm run refresh:dogfooded-hook`; the dogfooded copy no longer contains the variable
- [ ] Hook lint and `npm test` in `hook/` pass

### Chunk 2 — Hook knowledgebase
The development KB describes only the remaining root lookup.
Where: `docs/knowledgebase/` — `hook-api-versioning.md`, `hook-system-overview.md`, `repo-identity.md`, `upload-job-queue.md`, `legacy-design-decisions-map.md`
- [ ] `hook-api-versioning.md` has one new behaviour-history row for the new version (what changes, what an older hook does); the existing rows are unchanged
- [ ] The prose of `hook-api-versioning.md` and the other four articles no longer names the variable or the sandbox launcher
- [ ] The new row says what happens to a job queued by an older hook with the variable set, per External surface
- [ ] `generated.at` is updated in the articles whose meaning changed

### Chunk 3 — Delete the sandbox
The sandbox code, its algorithm and its KB article are out of the repository.
Where: `scripts/claude-docker*`, `docker-dev/`, `.claude/claude-isolation.json`, the `sandbox-prune-classification` algorithm, KB indexes, `.gitignore`, `.gitattributes`
- [ ] All tracked files of `scripts/claude-docker*` and `docker-dev/`, plus `.claude/claude-isolation.json`, are deleted
- [ ] `docker-dev/claude-home/` and `.worktrees/` are still on disk with their contents
- [ ] The algorithm doc, rows file, test and its lines in `algorithms/README.md` and `index.md` are gone, and `npm run test:scripts` passes
- [ ] `docker-dev-container.md` and its `index.md` line are gone
- [ ] `.gitignore` still ignores `/docker-dev/claude-home/` and `/.worktrees/`, with comments that do not name the launcher; `.gitattributes` has no `docker-dev` rule

### Chunk 4 — CI and security scans
CI no longer scans or reports the docker-dev image.
Where: `.github/`, `scripts/ci/`, `.gitleaks.toml`, KB `ci-security-scans.md` and `algorithms/security-scan-summary.md`
- [ ] `security-scans.yml` has no docker-dev path filter, Dockerfile entry, scan scope, summary row or upload step, and stays valid YAML
- [ ] `node-runtime-check.js` checks only the root Dockerfile, and `security-summary.js` has no `node-runtime/docker-dev` label
- [ ] `dependabot.yml` and `gitleaks.yml` do not mention docker-dev
- [ ] The `GIT_PPA_KEY_FPR` allowlist entry in `.gitleaks.toml` still works and has a description that does not name docker-dev
- [ ] Both KB articles match the new workflow and label table

### Chunk 5 — tool-wrap-check without the live run
The verification project offers only `check` and `check:linux`.
Where: `scripts/tool-wrap-check/`, and KB `tool-monitoring.md` if it refers to the live run
- [ ] The generator and `run-check.mjs` have none of the flags, scripts and config keys listed in External surface, and no helper left without a user
- [ ] `template/linux/live-settings.json` is gone from the template and the generated file list; `template/linux/Dockerfile` stays
- [ ] The generator's folder safety checks are unchanged
- [ ] A project generated by the new script passes `npm run check` and `npm run check:linux`, and its README describes only those two

### Chunk 6 — Remaining sandbox references
No other tracked file refers to the sandbox.
Where: `CLAUDE.md`, `README.md`, `.claude/repo_config/repo-health-checks.json`, the root and `work-hub/image` Dockerfiles, comments in server, client, installer, Playwright and scenario-runner files, other KB articles
- [ ] `CLAUDE.md` has no "Claude sandboxes" section or sandbox note in "Environment", and `repo-health-checks.json` agrees with it and stays valid JSON
- [ ] `work-hub/image/Dockerfile` keeps its versions and sha256 pins unchanged and documents them in its own comments
- [ ] `README.md`, `server/README.md`, both test READMEs and the root `Dockerfile` do not mention the sandbox
- [ ] `LOG_HUB_TEST_TIMEOUT_SCALE` and `TEST_DATABASE_URL` work as before and are described without the sandbox (a slow machine, a separate test database)
- [ ] The KB articles `agentbook.md`, `git-hooks.md`, `release-pipeline.md`, `hook-installation.md` and `test/{contract-tests,scenarios,overview}.md` do not refer to it; `agentbook.md` states its deletion guards itself
- [ ] Code files in this chunk change only in comments, except that `client/vite.config.ts` no longer reads `LOG_HUB_VITE_HOST`; the local Postgres compose keeps its names and settings

### Chunk 7 — big-prod-e2e-test fixes
S11 is a plain linked-worktree session, and the `contextGrowth` verifier can reach its data.
Where: `.claude/skills/big-prod-e2e-test/`, its test in `scripts/__tests__/`, KB `test/big-prod-e2e-test.md`
- [ ] S11 runs in the worktree without extra environment, and the `env` / `envFor` plumbing and port helpers are gone
- [ ] `prepareWorktree` behaves per Architecture decisions: no `log-hub.local.json` in the worktree, OTEL endpoints equal to the main checkout's
- [ ] `FR-WT` is recorded in P9 and passes only when the S11 id is in the main `hook.log`, is not in a worktree `hook.log`, and the ingested session has the branch `big-test-wt`
- [ ] `contextGrowth.md` opens `{{SESSION_URL}}&tab=context-growth` and presses "Expand steps" on a turn row before it looks for `growth-step-row`
- [ ] `SKILL.md` and the KB article describe the new S11 and `FR-WT`; the `owner-mismatch` and `uploader-not-allowed` entries are gone, and the reason S11 stays last is in the scenario table
- [ ] `npm run test:scripts` passes with the S11 assertions updated

### Chunk 8 — Hook scenario and final reference check
A scenario proves the variable is ignored, and the repository is free of leftovers.
Where: `tests/scenarios/hook/s-hook-01.spec.ts`, `tests/scenarios/helpers/`
- [ ] Step 13 runs with `ARTISYN_PROJECT_ROOT=<worktree>` and gets the main checkout's API key, work dir and `git.root`, the worktree as `worktreeRoot`, and no work dir in the worktree
- [ ] Step 14 is unchanged in meaning, steps 15 and 15b and their unused setup are gone, 15c still passes, and the file header matches
- [ ] `hook-process.ts` and `installer.ts` do not name the variable
- [ ] The `git grep` of the first acceptance criterion in requirements.md finds only the exceptions listed there
