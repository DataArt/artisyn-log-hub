---
type: "Architecture Guide"
title: "Hook System Overview"
description: "Current behaviour of the Claude Code hook: where its source lives versus the build output and the installed and dogfooded copies, the minified esbuild build (thin entries plus one shared core.js, compile cache, WASM, source maps as a release asset), event wiring, the non-obvious scripts, path resolution, the upload pipeline (namespaces, manifest, append path, lock, chunking/gzip, injected lines), local files and the design rules (fail-open, minified but auditable shipped code, every Node.js LTS, CommonJS)."
tags:
  - hooks
  - otel
generated: { by: "claude-code", at: "2026-12-23T20:30:00+04:00" }
---

# Hook System Overview

The Log Hub hook is a set of Node.js scripts wired into Claude Code's hook events (since hook
`5.0.0` shipped as esbuild bundles, see "Build"). It
records telemetry about each session and uploads the session's logs to the Log Hub server. It is
monitoring only: it never blocks a tool call and never returns a permission decision.

This article describes **current behaviour**. Which hook version introduced what, and what an old
hook still installed on a user's machine does, is in [hook-api-versioning.md](hook-api-versioning.md)
(compatibility matrix and § "Hook-side behaviour history"). Install / config keys:
[hook-installation.md](hook-installation.md). OTEL receiver: [otel-receiver.md](otel-receiver.md).

---

## Where the code lives — edit the source, not the installed copy

| Location | What it is |
|---|---|
| `hook/.claude/telemetry_tool/` | **The source of truth.** Every hook module, `version.json`, and the algorithm tests (`__tests__/*.algo.test.js`, run by `npm test` in `hook/`, which builds first and runs them against the build). Edit only here — plus the repo-local `packages/` the hook imports as `@loghub/*`. |
| `hook/scripts/build.js`, `hook/build/` | The hook build (hook `5.0.0`+, `npm run build` in `hook/`): minified thin entry files plus one shared `core.js` (hook `5.2.0`+; self-contained bundles per entry point in `5.0.0`/`5.1.0`), `wasm/`, `version.json`, `package.json` and linked source maps into the gitignored `hook/build/` — see "Build" below. |
| `hook/skills/` | The Claude Code skills of the plugin (hook `5.3.0`+; today `loghub-api`). Plain Markdown, not built: the packer copies the folder to `skills/` in the plugin. An upgrade removes skill files that are no longer shipped. See [hook-installation.md](hook-installation.md#the-loghub-api-skill-and-its-token-file-hook-530). |
| `scripts/build-hooks-installer.js` | Packs the plugin from the build: runs the hook build, checks that every entry point the plugin starts exists (`hooks.json` commands, spawned `__dirname, '<x>.js'` / `*_SCRIPT` names, `BIN_FILES`; `HOOK_JS_FILES` is now this entry-point list), **generates** `hooks/hooks.json` from its `HOOKS_JSON` constant (there is no hand-written `hooks.json` in the source; its event list is checked against `hook/INSTALL_HOOK.md`), writes `.claude-plugin/plugin.json` and `config-template/log-hub.json`, packs `hook/build/` without the `.map` files (`core.js` is a shipped non-entry file) plus `hook/README.md` (its audit section filled with the hook version and, from `LOGHUB_RELEASE_VERSION`, the release tag), `INSTALL_HOOK.md` and `HOW_HOOK_WORKS.md`, and prints the tarball size. Run via `npm run build:hooks-installer`. |
| `artisyn-hooks-installer/` | The installer package (TypeScript). Its version tracks the bundled hook version; some hook modules have TS twins here (`user-state.ts`, `managed-settings.ts`). Tarballs go to `server/src/public/static/` (gitignored) and are served by the installer download route. An upgrade from 4.x replaces the plugin's `scripts/` content, so no 4.x module stays next to a bundle; `install` / `upgrade` refuse Node.js < 22. |
| `<user repo>/.artisyn/marketplace/plugins/log-hub-hooks/` | The **installed** plugin: `scripts/` (the thin entries, `core.js`, `wasm/`, `version.json`, `package.json`), `skills/` (hook `5.3.0`+), `hooks/hooks.json`, `.claude-plugin/plugin.json`, `config-template/`, and (hook `5.2.0`+) `README.md`, `INSTALL_HOOK.md`, `HOW_HOOK_WORKS.md`. Paths that hook logs and `hook.log` lines print (`scripts/…`) are these. |
| This repo's `.artisyn/marketplace/plugins/log-hub-hooks/` | This repo **dogfoods** its own install: a git-tracked installed copy (a fresh clone must run its own hooks), loaded via `.claude/settings.json` `enabledPlugins`. Never edited by hand: `npm run build:hooks-installer` then `npm run refresh:dogfooded-hook` (`scripts/refresh-dogfooded-hook.js`) writes the packed plugin tree and removes the files the tarball no longer has (steps in `.claude/rules/hook.md`). |
| `hook/HOW_HOOK_WORKS.md`, `hook/INSTALL_HOOK.md`, `hook/README.md` | Shipped, user-facing docs (offline-first: they must stay self-contained). `HOW_HOOK_WORKS.md` has the per-event payloads, config reference and upload mechanics in user terms; keep it in sync via the `update-install-instructions` skill. |

Project config lives outside the plugin tree: `.artisyn/config/log-hub.json` (tracked) and
`log-hub.local.json` (gitignored, per developer: `apiKey`, `serverUrl`, …). Every hook change bumps
`version.json`; the hook API must stay backward compatible because installed hooks upgrade late.

---

## Event wiring

The authoritative wiring is `HOOKS_JSON` in `scripts/build-hooks-installer.js` (exec form
`{"type":"command","command":"node","args":["${CLAUDE_PLUGIN_ROOT}/scripts/<script>.js"]}`).

| Event(s) | Script | Does |
|---|---|---|
| `UserPromptSubmit` | `telemetry-hook.js` | Writes `prompt_start`; throttled spawn of the background upload; re-arms the OTEL receiver |
| `PreToolUse` (matcher `PowerShell`) | `tool-wrap-powershell.js` | Prefixes a PowerShell command that mentions a monitored CLI tool with a logging wrapper (`updatedInput`). Not a guardrail: no permission decision, exits 0 with no output on any failure. See [tool-monitoring.md](tool-monitoring.md) |
| Lifecycle events (`SessionStart`, `SessionEnd`, tool, permission, sub-agent, compaction, `PostToolBatch`, `StopFailure`) | `lifecycle-hook.js` | Writes `type: 'artisyn'` events; at `SessionStart` also spawns the OTEL receiver (since hook `3.0.0` in shared mode regardless of `otelEnabled`, because it is also the upload-queue runner — [upload-job-queue.md](upload-job-queue.md)), shows the merged `systemMessage` (OTEL endpoint warning + Node.js version warning), generates the tool-wrap Bash shims and runs the OTEL config checks |
| `Stop` | `send-logs-hook.js`, then `post-turn-analysis-hook.js` | Upload hand-off to the shared receiver (a `stop` job) or an in-process full upload run; post-turn advisor / attribution ([turn-end-cost-advisor.md](turn-end-cost-advisor.md)) |
| `SessionEnd` | `lifecycle-hook.js` + `send-logs-hook.js` | Event, then a scoped flush of the ending session |

Detached processes that are **not** hook entry points: `prompt-upload-hook.js` (background
upload), `otel-receiver.js` (long-lived loopback OTLP receiver), `tool-wrap-tee.js` (stdout tee of
a wrapped CLI tool), `post-turn-analysis-worker.js`, and `otel-ensure-receiver.js` (a user-level
`SessionStart` hook that the bootstrap copies to `~/.artisyn/otel/bin/`; it is wired into the user
settings in `proxy` mode only, by the installer). `pat-connect.js` is started by the agent that follows
the `loghub-api` skill, never by Claude Code itself.

**`permissions.denyInsteadOfPrompting` (Claude Code 2.1.319).** With this setting a call that would
have prompted is denied without a prompt. Observed for one denied Bash call:

- Hooks that fire: `PreToolUse`, `PermissionRequest` (no `tool_use_id`, so the viewer joins it by
  name + input — `lifecycle-hook.js:146-149`) and `PostToolBatch` (its `tool_calls[]` carries the
  id and the denial text).
- Hooks that do **not** fire: `PermissionDenied`, `PostToolUse`, `PostToolUseFailure`.
- OTEL `claude_code.tool_decision`: `decision:"reject"`, `source:"config"` — the same source as a
  deny rule or an auto-allow, so OTEL cannot single these denials out; nothing is projected for it.
- Transcript `tool_result`: `is_error:true`, `toolDenialKind:"permission-rule"`, and
  `permissionDecision {decision:"reject", source:"config", reasonType:"asyncAgent",
  reasonCode:"bashMiss:no-rule-match"}`.
- The server counts the call as a denial and the UI shows "⊘ rejected". There is no separate
  badge, because `reasonType:"asyncAgent"` likely also marks headless runs that do not use the
  setting.

**`PostToolUse` after an interrupt (Claude Code 2.1.319).** `PostToolUse` also fires after a
Ctrl+Enter interrupt, with a 10 s cap; a hook still running at the cap is killed. `lifecycle-hook.js`
calls `writeTelemetry` (`lifecycle-hook.js:205`) before the OTEL re-arm, so only the re-arm can be
lost, never the event.

There was once a `PreToolUse` guardrail (`guardrail-hook.js`, `guardrail*` config keys). It is
gone; leftover `guardrail*` keys in `log-hub.json` are ignored but deliberately **not** removed by
the installer — an older hook reading a config without them would fall back to its guardrail-on
defaults.

---

## Build (hook `5.0.0`+)

The hook ships as bundles, not as its source modules. `hook/scripts/build.js` (`npm run build` in
`hook/`, needs `npm install` there once; also run by `npm test` and `npm run build:hooks-installer`):

- **Entry points** (`ENTRY_FILES`, 12): every script Node starts directly — the `hooks.json`
  commands, the scripts the hooks spawn by path (`prompt-upload-hook.js`,
  `post-turn-analysis-worker.js`, `otel-receiver.js`, `tool-wrap-tee.js`), the receiver files the
  bootstrap copies to `~/.artisyn/otel/bin/` (`otel-receiver.js`, `otel-ensure-receiver.js`,
  together with `core.js` and `version.json` as one version-matched set, hook `5.2.0`+),
  the installer's bootstrap CLI (`user-state-bootstrap.js`) and the skill's helper (`pat-connect.js`,
  hook `5.3.0`+). Each source starts with
  `#!/usr/bin/env node`; the build fails when that set and `ENTRY_FILES` differ. A module that is
  only `require`d needs nothing — it goes into `core.js`.
- **Output** (`hook/build/`, gitignored, same folder depth as the old `scripts/`, so `hooks.json`
  and every `__dirname`-relative path are unchanged), all esbuild, `platform: node`, `format: cjs`,
  `target: node22`, **minified** (hook `5.2.0`+; `5.0.0`/`5.1.0` shipped one self-contained,
  unminified bundle per entry):
  - **Thin entries** — one file per entry holding only that entry's own source; every import it
    makes is a stub `require("./core.js").get("<repo-relative id>")` (pass 1, an esbuild plugin;
    esbuild's async API, so `buildHook()` returns a Promise).
  - **`core.js`** — one file with every module any entry imports plus what those pull in (pass 2,
    from a generated id → lazy `require` table). esbuild's per-module wrappers keep each module
    unevaluated until its first `get()`, so tree-sitter, `js-yaml`, OKF and the other upload-only
    code never run on the per-tool-call path (`lifecycle-hook.js`, `telemetry-hook.js`,
    `tool-wrap-powershell.js`). The build fails when any input lands in more than one output
    (metafile check). Stub ids are not a public contract: entries and `core.js` always ship and
    are copied together.
  - **Library entry** — an entry source that another module also requires (today only
    `user-state-bootstrap.js`) exports its CLI start as `main()`; the generated thin entry calls
    `core.get(<id>).main()`. A library entry without `main` fails the build.
  - `wasm/` (`web-tree-sitter.wasm`, `tree-sitter-bash.wasm`, `tree-sitter-powershell.wasm`, copied
    from `node_modules` by direct path; the grammar packages are installed with `ignore-scripts`),
    `version.json`, `package.json` (`{"type":"commonjs"}`).
  - Linked source maps (`<file>.js.map`, one per entry and `core.js`) whose `sources` point at
    `hook/.claude/telemetry_tool/` and `packages/`, so scenario V8 coverage of a copy anywhere
    still maps onto the sources. They are **not in the plugin** (the shipped `.js` keep their
    `//# sourceMappingURL=` line); they ship as the GitHub Release asset
    `log-hub-hook-<hook version>-sourcemaps.zip`, with `sources` rewritten to repo-relative paths
    (`release-pipeline.md` → "Install kit").
- **Thin-entry prologue** (generated, right after `"use strict"`): (1) turn on Node's **compile
  cache** in `<home>/.artisyn/compile-cache/` (`module.enableCompileCache`, try/catch;
  `NODE_DISABLE_COMPILE_CACHE` and a user-set `NODE_COMPILE_CACHE` keep Node's own meaning; an
  unwritable folder silently disables it); (2) `require('./core.js')` (try/catch); (3) compare
  `core.v` with the hook version baked into the entry. Missing `core.js` → fail open silently
  (`core.js` holds the logger); mismatched version → one best-effort `hook.log` line, then fail
  open. Fail-open is exit 0 with no output, except `tool-wrap-tee.js` (it sits in the user's pipe),
  which copies stdin to stdout unchanged and exits 0. Under `--self-check` / `--self-check-parsers`
  (the build's and the installer's diagnostics) a missing, broken or mismatched `core.js` is
  reported on stderr with exit 1 instead, so the post-install check names the failing script and
  its error (e.g. an ESM `package.json` next to the scripts). The cache folder is per user, not the shared
  `os.tmpdir()` default, so another user on the same machine cannot plant a code cache; Node keys
  it by file content and Node version and ignores stale entries (~0.2–0.3 MB per Node version and
  hook build). The installer's uninstall removes it together with `~/.artisyn/otel/bin/`.
- **Checks**: a shipped file may `require` Node built-ins and `./core.js` only (FR-3,
  `foreignRequires` with a `./core.js` allowlist); after the build every entry runs
  `--self-check` and `send-logs-hook.js` also `--self-check-parsers` (loads both grammars). The
  `npm test` bundle pass (`buildModuleBundles`) uses the same esbuild options, `minify` included,
  so the algorithm rows check minified code.
- **`@loghub/*`** imports resolve through esbuild aliases to `packages/<name>/src/index.ts`, as the
  client aliases them; `web-tree-sitter` resolves through its `require` export condition.
- **Consumers**: every in-repo consumer runs the build output, never the raw sources — the
  installer tarball, the dogfooded copy, corpus generation, the tool-wrap check project, the
  legacy-hook freezer (`--modules` builds an older commit's hook), the scenario stand and the
  dev-stand supervisor (rebuilds on hook change).
- **Payload** (hook `5.2.0`, measured on the build): shipped JavaScript 597 947 B (`core.js`
  417 508 B, the 11 thin entries 858 B – 72 147 B; `otel-receiver.js` and `send-logs-hook.js` are
  the largest because their own sources are) versus 2 425 583 B of self-contained bundles in
  `5.1.0`; `wasm/` ~2.7 MB, unchanged, and changes only on a tree-sitter version bump. Plugin
  tarball `hooks.tar.gz` ~634 000 B gzip including the three shipped docs (~57 KB gzip), versus
  911 477 B in `5.1.0` (4.3.1: ~377 KiB). Start-up: with the compile cache, `require('./core.js')`
  takes ~2.5 ms instead of ~8 ms, and every entry lands within noise of `5.1.0` (Linux Node 22/24:
  −3…+2 ms); without the cache every start would be +6–8 ms. Earlier bound (`5.0.0`): within 20 %
  of 4.3.1 (`requirements.md` of `2026-12-11-okf-external-kb-bundles`, FR-17 note). Numbers and
  method: PoC `docs/pocs/2026-12-12-2218-hook-core-bundle/`.

---

## Scripts worth knowing about

The rest of `hook/.claude/telemetry_tool/` is named for what it does — list the folder. These carry
rules you would not guess:

- **`spawn-hidden.js`** — `spawnDetachedHidden()`: one `spawn(…, {detached: true, stdio: 'ignore',
  windowsHide: true})` on every platform; `detached` (→ `DETACHED_PROCESS`) is what guarantees no
  console on Windows. A former Windows path ran a self-deleting VBScript via `wscript.exe` from
  `%LOCALAPPDATA%\Temp`; it was **dropped because EDR flagged it as malware** (several
  commodity-loader indicators at once), and the console flash it was meant to fix actually came
  from *grandchild* processes that omit `windowsHide`. Hence the rule: every `child_process` call
  inside a detached script (e.g. `git` from `loadConfig()` / `getGitRoot()`) **must** pass
  `windowsHide: true`. Only `spawn-hidden.js` is pinned by a test (scenario `s-hook-09`, "no
  visible window"); the `git-context.js` calls are not. Detached children still receive every
  parameter both as argv and as an env var (`ARTISYN_OTEL_*`, `ARTISYN_PROMPT_UPLOAD_*`) for
  compatibility with old hooks whose launch carried env only.
- **`process-marker.js`** — `buildProcessMarkerEnv()` stamps `ARTISYN_PROC_*` provenance env vars
  into every spawned child (inert metadata, never branched on). `killProcessTree(child)` is the
  **mandatory** replacement for `child.kill()` on any `shell: true` child: on Windows that child is
  a `cmd.exe` wrapper and the real program its grandchild, so a plain kill orphaned MCP servers and
  timed-out `claude -p` calls for days. It is wired into `spawnDetachedHidden()` centrally. Windows
  does not expose another process's environment via `Win32_Process`; on Linux/macOS
  `/proc/<pid>/environ` shows the markers.
- **`write-telemetry.js`** — appends one JSON line. **Suppressed entirely when
  `ARTISYN_HOOK_SERVICE` is set**: the hook's own `claude -p` evaluation sessions inherit that env
  var and run the full hook set; without suppression each recorded a full session of itself (57.7 %
  of all artisyn files on a measured dev machine) that would then be uploaded and classified. So an
  evaluation session produces no artisyn file at all. Appends take a `<session_id>.jsonl.lock`
  (`wx`) because on WSL `/mnt/<drive>` and network shares `O_APPEND` is not atomic across
  processes; the wait is bounded and the append goes ahead unlocked after it (telemetry is never
  blocked).
- **`scripts/package.json` = `{"type": "commonjs"}`** (written by the build). The plugin runs from
  inside the user's repo and Node takes a `.js` file's module type from the nearest
  `package.json`; without it, a repo whose root says `"type": "module"` killed every hook with
  `require is not defined in ES module scope` and nothing was recorded.
- **`hook-log.js`** — `hook.log` writer, `getHookVersion()`, and `exitIfSelfCheck()`: every entry
  script calls it right after its requires, so `node <script> --self-check` loads the whole module
  graph and exits 0 — the installer's post-install load check.
- **`user-state-bootstrap.js`** (hook `4.0.0`+) — the only writer of the per-user state under
  `~/.artisyn/otel/` (`port.json`, `token`, the `repos.json` entry, `bin/`) and, through
  **`user-otel-settings.js`**, of the user OTEL keys, `forward.json` and the DD-21 entry. `SessionStart`
  runs it in session mode (1 s budget, fail-soft, never rewrites what exists except an older `bin/`)
  before `resolveOtelPort`, so a fresh home is in shared mode in its first session; the installer
  runs it as a CLI (`--installer`, plan on stdin, result on stdout) with the user's choices. So a
  teammate who only cloned the repo needs no installer run, just their API key. Details:
  [otel-receiver.md](otel-receiver.md) § "Per-user state bootstrap", rules
  [algorithms/hook-user-state-bootstrap.md](algorithms/hook-user-state-bootstrap.md).
- **`otel-receiver.js`** deliberately `require`s no other hook module; every parameter is passed
  in. **`otel-ensure-receiver.js`** is standalone too. Details: [otel-receiver.md](otel-receiver.md).
- **Shared packages instead of twins** (hook `5.0.0`+): the hook imports `@loghub/tool-monitor`
  (`tool-wrap-names.js` re-exports it), `@loghub/binary-stub` (`binary-stub.js` keeps only the
  hook-only `stripNdjsonBinary`), `@loghub/pricing` (local cost math) and `@loghub/okf-access` (the
  OKF access extraction of `okf-external.js`) straight from `packages/`, bundled by the build
  ([repo-local-packages.md](repo-local-packages.md)). **Twins** that still must change together:
  `user-state.js` / `managed-settings.js` / `user-otel-settings.js` ↔ the installer's `user-state.ts` /
  `managed-settings.ts` / `user-settings.ts` / `foreign-otel.ts` (since 4.0.0 the installer side only reads and
  uninstalls; see [twins-and-cross-cutting-rules.md](twins-and-cross-cutting-rules.md)).
- **`shell-parsers.js`** (hook `5.0.0`+) — the lazy tree-sitter loader of the upload path:
  `require('web-tree-sitter')` and the two grammars from `scripts/wasm/` happen only when a scan
  meets a shell call that can name a path, and the V8 flags `--no-wasm-tier-up` /
  `--no-wasm-dynamic-tiering` are set before the first compile (they cut process exit after a
  WASM compile from ~0.3–1.3 s to ~60–90 ms). The server has its own loader
  (`server-shell-parsers.ts`); no hook entry other than `send-logs-hook.js` ever loads it.
- **`proxy-agent.js`** (hook `5.1.0`+) — `proxyAgentFor(url)`: the `agent` of every request to Log
  Hub or a forwarded collector (`upload-logs.js`, `otel-receiver.js` realtime and forward,
  `tool-wrap-config.js`, `post-turn-analysis-worker.js`). `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`
  (and lowercase) through Node's built-in `http(s).Agent({ proxyEnv })` (CONNECT for `https:`;
  verified on Node 22.23 / 24.22 / 26.15, ignored — direct, as before — on Node 22.0). A loopback
  target (incl. IPv4-mapped `::ffff:127.x`) is **always direct**: Node itself would send
  `localhost` through the proxy. No variable set → `undefined` (default agent). Logs name the
  proxy only as `via=<host:port>` (`proxyLabel`), never its credentials. Through a proxy the
  socket arrives already connected, so the upload's connect timer is cleared at once and only the
  request timeout applies. A pure leaf module — the one hook module the receiver may `require`.
- **`git-context.js` `resolveRootFromCommonDir`** (hook `5.1.0`+) — memoises
  `git rev-parse --git-common-dir` per process and resolved cwd for 10 s (a failed lookup is not
  memoised). Before, one `lifecycle-hook.js` event (every tool call) spawned it six times through
  `getWorkDirPath` / `resolveInstalledRoot`: ~150 ms of a ~250 ms event on Windows
  (`docs/pocs/2026-12-12-2031-hook-compile-cache/`, which also rejected Node's compile cache — no
  gain). A new per-event `git` call on the hot path needs the same care.
- **`okf-external.js`** (hook `5.0.0`+) — detection of OKF knowledge bases outside the session
  repository and their `okf-external-snapshot` lines; rules in
  [algorithms/okf-snapshot.md](algorithms/okf-snapshot.md) "External KB roots".
- **`code-inventory.js`** — one `git diff --numstat <EMPTY_TREE_SHA> HEAD` (object store, tracked
  files only, HEAD basis; `git ls-files` is deliberately not used because it reports the index).
  An unmeasurable repo (no git, no commits) returns `null` → **no event**, so the report shows
  "n/a" instead of dividing by zero.
- **`edit-result-counts.js`** — derives `{filePath, added, removed, changeKind}` for
  `Edit`/`Write`/`MultiEdit` **on the machine**; `structuredPatch`, `originalFile` and every other
  tool result stay local and are never uploaded. `PostToolUse` carries the call identity plus this
  `edit_result`, never the tool's output. It is the only source of `+`/`−` for workflow-agent
  transcripts; when absent the call stays *uncovered* server-side, never a confident zero.
- **`otel-status.js`** — effective OTEL scope and the `otel-status` event rules:
  [algorithms/otel-status-reason.md](algorithms/otel-status-reason.md).

---

## Path resolution

- **Repo root from `git rev-parse --git-common-dir`**, never `${CLAUDE_PLUGIN_ROOT}` (that points
  into `~/.claude/plugins/cache/` and changes on every plugin update). So a session opened in any
  subdirectory, or inside a **linked worktree**, resolves to the main repo root. Config, telemetry
  dir and `ai_work_dir` hang off it.
- The **worktree root** (`--show-toplevel`) is resolved too and uploaded as `git.worktreeRoot`
  next to `git.root`; without it, every path in a worktree session would classify as out-of-repo.
- **Checked 2026-11-17 on Claude Code 2.1.326 (GH-149 FR-5):** in a `git worktree add` worktree
  (and in Claude Code's own `--worktree`) the plugin loads from the main checkout's marketplace path,
  every hook fires and writes to the main checkout's `.artisyn/ai_work_dir`, and OTEL export works
  as in the main checkout (the installer's OTEL keys are user-scope settings, which a worktree
  cannot skip). No fix needed.
- **`ARTISYN_PROJECT_ROOT` override** (`project-root-override.js`): when set to a non-blank
  directory **and** the hook's `cwd` is inside it, that directory replaces the `--git-common-dir`
  root everywhere (config, `ai_work_dir`, transcript slug, OTEL owner, code inventory, `git.root`).
  The Claude sandbox launcher sets it because the main checkout is not mounted
  ([docker-dev-container.md](docker-dev-container.md)). The cwd-inside rule keeps child processes
  in unrelated repos (test fixture repos) unaffected even when the variable is set container-wide.
- **Session anchor** (hook 4.3.0, `resolveSessionCwd` in `hook-guards.js`, GH-236). A session
  belongs to the repo it was **launched** in. Every entry point — `telemetry-hook.js`,
  `lifecycle-hook.js` (all events), `send-logs-hook.js` (Stop / SessionEnd), `post-turn-analysis-hook.js`,
  `tool-wrap-powershell.js` — resolves the payload `cwd` once, before any other work, and passes
  the result on; downstream code keeps taking `cwd`. `--run-job` (uses the already anchored
  `job.cwd`), `--otel-sweep` (the registered `gitRoot`) and children given `--cwd` do not resolve
  again.
  - **Launch repo** = `resolveInstalledRoot` evaluated against the launch dir (`CLAUDE_PROJECT_DIR`,
    else the install root of the payload cwd), never against the current cwd, so it does not change
    when the session moves.
  - **Kept** (byte-identical values): a cwd in the launch repo's checkout (any subfolder, a non-git
    folder under it), a strict linked worktree of it (`gitdir:` under `<root>/.git/worktrees/`), or
    anything under an `ARTISYN_PROJECT_ROOT` that contains the launch dir (nested repos included).
  - **Moved** → the cwd becomes the launch dir: a sibling repo, a non-git folder outside the launch
    repo, a cwd outside the override, and also a **nested clone or submodule inside the launch repo**
    (its nearest `.git` differs, and `.git/modules/` does not pass the strict worktree check). Git
    then runs in the launch dir, so a worktree launch keeps its `worktreeRoot` / branch, and
    `hook.log`, state, telemetry, the register `gitRoot`, the upload job `cwd` / `gitRoot`, the
    transcript slug, `prompt_start.git` and the SessionStart `git` block all name the launch repo;
    no `.artisyn/` is ever created in the repo the session moved into. The first entry point that
    sees a move writes one `warn` per session per cwd checkout root (claim key
    `session-moved:<root>` / `session-moved:none` in `otel-session-warnings.json`):
    `session moved out of launch repo: launchRepo=<root> cwdGitRoot=<root|none> CLAUDE_PROJECT_DIR=<dir|(unset)> — anchored to <cwd>`.
  - **Fast path** (no git spawn): when the launch dir sits in the install repo as far as the fs
    shows (its nearest `.git` folder is the repo-local script's base folder, or — non-repo-local
    install — it is in any checkout) and the cwd is the launch dir or under it with no `.git` in
    between, the cwd is kept after an fs walk only. One `git rev-parse` costs ~38 ms on Windows, so
    `PreToolUse` / `PostToolUse` of a session that never moves pay nothing extra. Otherwise the slow
    path runs `resolveInstalledRoot` once and decides "moved" from the fs.
  - **No launch repo → no-op (FR-6).** When the launch dir (`CLAUDE_PROJECT_DIR`, else the payload
    `cwd`, else the process cwd) has no `.git` at or above it and no `ARTISYN_PROJECT_ROOT` contains
    it, the hook was installed bypassing the installer: every entry point exits 0 silently — no
    output, no `hook.log`, no `.artisyn/`, no uploads, no receiver, no bootstrap — wherever the
    script itself is installed. Empty or invalid stdin in a non-git process cwd is a no-op too.
  - Without `CLAUDE_PROJECT_DIR` the launch dir is the install root of the payload cwd; for a
    repo-local install (script root wins) a cwd in another repo is anchored at the script's repo.
  - Fail-open: any exception keeps the payload `cwd` unchanged.
- **`ARTISYN_GIT_TIMEOUT_MS`** (hook 3.7.0, tests/diagnostics only): an integer 100…60000 in the
  environment replaces `GIT_DEFAULT_TIMEOUT_MS` (2000 ms), the default budget of `git()` /
  `gitWithInput()` in `git-context.js`; anything else is ignored. Never read from the config files.
  The scenario helpers (`tests/scenarios/helpers/hook-process.ts`, `SCENARIO_HOOK_ENV`) set it to
  15000 so a loaded parallel run cannot drop the harness snapshot's git status fail-open. Its OTEL
  receiver twins are `ARTISYN_OTEL_FORWARD_BACKOFF_MIN_MS` and `ARTISYN_OTEL_RT_MIN_INTERVAL_MS`
  ([otel-receiver.md](otel-receiver.md)).
- **`~/.claude` means `claudeConfigDir()`** (`claude-config-dir.js`): `$CLAUDE_CONFIG_DIR` when set,
  else `~/.claude` — for transcripts, user skills, plugins and settings. Never hard-code `~/.claude`.
- Windows, WSL and Git Bash path formats are normalised uniformly.

---

## Upload pipeline

All uploads go to `POST /api/v2/logs`, except the deltas of `claude` / `claude-subagent`
transcripts, which go to `POST /api/v2/logs/append` (hook `3.3.0`+, § "Append path") (contract: [hook-api-versioning.md](hook-api-versioning.md);
server side: [upload-queue.md](upload-queue.md)). `send-logs-hook.js` exits 0 even when uploads
fail.

### Namespaces

| Namespace | Source | Notes |
|---|---|---|
| `artisyn` | `<telemetryDir>/<session_id>.jsonl` | The hook's own events, plus lines injected at upload (below) |
| `claude` | `<claudeConfigDir>/projects/<slug>/<session>.jsonl` | Claude Code transcripts, uploaded **as is** — never augmented, except that base64 binary payloads are replaced with stubs (hook `4.2.0`+, `binary-stub.js`) |
| `claude-subagent` | `…/<session>/subagents/*.jsonl` and `…/subagents/workflows/<wf-id>/agent-*.jsonl` | `parentSessionId` = `agent-<parentAgentId>` from the sibling `<agent-id>.meta.json` (any nesting depth), falling back to the main session when the meta is missing; workflow agents also send `workflowRunId` = the `<wf-id>` folder name. Since `2.31.0` the same `.meta.json` read (`readAgentMeta`, one read per agent, fail-open) also gives `agentDescription` (its `description`) and `workflowPhase`, sanitised (`sanitizeAgentMeta`: trimmed, empty dropped, cut to 255 code points) and sent as query params only when non-empty, on the plain upload and every chunk — see [hook-api-versioning.md](hook-api-versioning.md) § "agentDescription / workflowPhase" |
| `claude-otel` | `<telemetryDir>/otel/<session_id>/<epochMs>-<seq>.jsonl` | One immutable chunk per inbound OTLP request; gated on `otelEnabled`; collected unfiltered |
| `tool-calls` | `<workDir>/tool-wrap/upload/<session_id>.jsonl` | Assembled by `tool-wrap-records.js` just before upload; the whole cumulative set is re-sent each time (the server keeps one per session) |

### The `Stop` pipeline (hook `3.0.0`+)

`send-logs-hook.js` on `Stop` first decides where the upload runs (`decideHandOff`,
[upload-job-queue.md](upload-job-queue.md)):

- **Hand-off** (the shared receiver's `heartbeat.json` is fresh and the queue dir usable): write one
  `stop` job into `~/.artisyn/upload/queue/`, log `queued: job=… elapsedMs=…` and exit — no re-arm,
  no `otel-status`, no upload, no HTTP request. The receiver runs it as `--run-job`; every queued
  `stop` job of the same repo is coalesced into that one full scan (`hook-status.uploadQueue.mode:
  'job'`).
- **In process** (otherwise): (re)spawn the shared receiver when allowed (DD-7 throttle), re-arm the
  OTEL session, write `otel-status`, take the upload lock (2 s budget), **take over stuck jobs** of
  this repo (older than 5 min, no live claim — logged `stuck jobs taken over: N`), run the full
  scan, delete the taken-over jobs, and after a `done` outcome clear this repo's `failed/` jobs and
  the `upload-jobs-failed` recommendation (`hook-status.uploadQueue.mode: 'in-process'`).

`post-turn-analysis-hook.js` runs in parallel with it either way (both are `Stop` entries).

### Order within a full scan

1. The current session's own `claude` / `claude-subagent` files first — a **best effort** for the
   post-turn analysis: it races the upload (both `Stop` entries run in parallel, and a handed-off
   `Stop` uploads later from the receiver), so the advisor never relies on it and falls back to a
   local aggregate ([turn-end-cost-advisor.md](turn-end-cost-advisor.md) § "Sessions not yet
   ingested").
2. Everything else in original relative order (backlog sessions, all `claude-otel` chunks — their
   global write order must be preserved).
3. The current session's own `artisyn` file **last**, because its `hook-status` line reports this
   run's own outcomes. In a coalesced `stop` job the current session is the newest job's.

### Manifests (`.claude-logs.sent` and `.claude-logs.sent.v2`) — dedup

- **Two manifests** (hook `3.2.0`+, DD-26 of task `2026-11-23-session-logs-streaming`):
  - `.claude-logs.sent` — unchanged `<manifestKey> <size>` lines; older hooks read and write only
    this one, so it keeps its format and keeps being written.
  - `.claude-logs.sent.v2` — JSON `{"version":2,"entries":{"<manifestKey>":{"size","mtimeMs",
    "paramsSha256","fp"?}}}` (`upload-skip.js` `readManifestV2` / `writeManifestV2`, temp +
    rename). `size` is the byte length **read**, `mtimeMs` the stat taken **before** the read,
    `paramsSha256` the sha256 of `[type, sessionId, parentSessionId, workflowRunId,
    agentDescription, workflowPhase]` (absent = `''`). For `tool-calls`, `size` is Σ(size+1) of its
    source files (`toolCallsSourceSize`, also the old manifest's number), `mtimeMs` 0 and `fp` the
    sha256 of their sorted `name\tsize\tmtimeMs` lines (`toolCallsFingerprint`).
  - Both are written in the same flush, under `.upload.lock`, and pruned by the same rule.
- **Skip rule** (`decideUploadSkip`, algorithm doc
  [algorithms/hook-upload-skip.md](algorithms/hook-upload-skip.md)): a file is skipped only when
  the old size, the v2 size and a fresh stat size are all equal and the mtime, the params hash and
  (for `tool-calls`) `fp` match the v2 entry. With no v2 entry yet (first run after the upgrade) an
  old-size match is skipped and the v2 entry **adopted** from the current stat. Anything else is
  sent — so a same-length rewrite, a late `<agent>.meta.json` (changes the params) and a same-size
  `tool-calls` change are re-sent, which the size-only rule of `3.1.0` and older missed. A
  `tool-calls` session is assembled only when it is not skipped.
- An entry is written only **after** a successful upload (worst case after a kill: a redundant
  re-upload, never a skipped one).
- **Scoped-path recording**: the `UserPromptSubmit` background upload (`prompt-upload-hook.js`)
  and the `SessionEnd` flush record exactly one entry, in both manifests: the current session's own
  `claude` transcript (`claude/<sessionId>.jsonl`, read size, pre-read mtime, params of
  `['claude', sessionId]`), after a 201 and only when `sanitizeNdjson` dropped no line (the
  `SessionEnd` flush still sends the raw body and sanitizes only to detect drops). So the next
  `Stop` does not re-send an unchanged transcript. They never record `artisyn` or anything else
  (`upload-skip.js` `recordScopedClaudeUpload`).
- The **current session's `artisyn` file is never manifested**: its uploaded body carries
  injected lines that the on-disk size does not reflect. The skip check and the write share one
  guard so they cannot drift. Other current-session files are manifested — Claude Code appends
  `turn_duration` after `Stop`, so a real change still re-uploads.
- **`claude-otel` chunks are deleted once uploaded**, never fingerprinted and never given a v2
  entry — they keep the size-only check against the old manifest (a chunk is immutable,
  so the local copy is dead weight) — both after a successful upload and when a manifest entry
  already proves an earlier upload (that reclaims chunks left by older hooks). `pruneOtelDir()`
  stays as the safety net for zero-byte chunks and abandoned `.tmp` files.
- **Manifest pruning** drops entries whose file the scan did not see, but only for namespaces whose
  root was actually enumerated (`prunableNamespaces`) — otherwise a failed directory resolve would
  look like "empty" and wipe thousands of entries, re-uploading everything next run.
- **Write batching** (`flushManifest()`, `MANIFEST_FLUSH_EVERY` / `MANIFEST_FLUSH_INTERVAL_MS`):
  the whole map is rewritten on every write, so per-file writes made cost scale with history.
  Batched rather than deferred to the end so a run killed mid-way keeps credit for what it shipped.

### Append path (hook `3.3.0`+)

A `claude` / `claude-subagent` transcript only grows, so when the hook knows how much of it the
server already holds it sends only the new complete lines to `POST /api/v2/logs/append`
(contract: [hook-api-versioning.md](hook-api-versioning.md) § "`POST /api/v2/logs/append`";
server: [upload-queue.md](upload-queue.md) § "Append rows"). Code:
`hook/.claude/telemetry_tool/append-upload.js`; pure rules in
[algorithms/hook-upload-skip.md](algorithms/hook-upload-skip.md) (`planAppend`, `stateAfterFull`,
`chooseAppendEncoding`).

- **State.** A `.claude-logs.sent.v2` entry may carry `appendBytes` (raw bytes of the file the
  server holds, always up to a newline), `appendLines` (records in them — `sanitizeNdjson().records`,
  the server's `jsonb_array_length`) and `appendSha256` (sha256 of those raw bytes). All three or
  none; `readManifestV2` drops an invalid set. A call site uses the state only when the entry's
  `paramsSha256` matches the current params (`appendStateForEntry`).
- **Plan.** `planAppend` falls back to the full upload when there is no state, append is off for
  this server, a chunked upload of the key is pending in `.claude-logs.pending`, the file is shorter
  than `appendBytes` or its first `appendBytes` bytes hash differently. Otherwise the delta is the
  sanitized text of the complete lines after `appendBytes`; a trailing partial line waits for its
  newline, and a growth with no record (blank / torn lines only) sends nothing but advances the
  state.
- **Sending** (`uploadWithAppend`). `startLine` = `appendLines`, `contentSha256` of the delta.
  Gzip only for a delta ≥ 16,384 bytes, not loopback, not latched off (`isGzipUnsupported()`), and
  only when smaller; an encoding rejection retries the same delta once uncompressed. A delta over
  512,000 bytes uncompressed or a wire body over `CHUNK_SIZE_BYTES` takes the full path.
- **`append-off.json`** (`<telemetryDir>`): `{ "<serverUrl without trailing slash>":
  <untilEpochMs> }`, temp + rename. A `404` or `413` from the append route (an older server) sets
  it for 1 h (`APPEND_OFF_MS`), logs `append route not available on <origin> (HTTP <code>) — append
  uploads off for 1 h` and the full upload runs. Missing or malformed file = append on.
- **Fallback reasons** (`hook.log`: `<key>: append not used (<reason>) — full upload`, never
  written for `no-state`): `no-state`, `append-off`, `pending-chunked`, `shorter`,
  `hash-changed`, `over-budget`, `route-missing` (404/413), `http-<status>`, `timeout`,
  `network`, `error` (an exception), and `failed-feedback` — the append `201` carried a
  `failedUploads` entry for this very file, so the server's copy is not what the state says and
  the full upload runs at once. A successful append logs `<key>: appended <records> lines from
  line <startLine>: <plainBytes> B → <wireBytes> B gz` (or `… B uncompressed`).
- **After a full upload** the v2 entry gets `stateAfterFull(buf)` — none when the file ended in a
  parseable record without a newline (the server holds a record the counter cannot place), or when
  the answer's `failedUploads` names this file.
- **Three call sites**, `claude` / `claude-subagent` only (`artisyn`, `tool-calls`,
  `claude-otel` and `.meta.json` stay on the full route):
  1. the `Stop` scan's `processFile` (`send-logs-hook.js`), after `decideUploadSkip` (a skipped
     file never reaches it): `none` records the new state and counts the file as skipped,
     `appended` records it, `full-needed` runs the unchanged sanitize → upload → manifest code;
  2. the `UserPromptSubmit` background upload (`prompt-upload-hook.js`), for the session's own
     transcript;
  3. the `SessionEnd` scoped flush (`runSessionEndFlush`), for the session's own transcript.

  The scoped paths read the state with `readScopedAppendState` and record it as the 5th argument
  of `recordScopedClaudeUpload`, under the existing scoped recording rule.

### Concurrency and triggers

- **Shared lock** `<telemetryDir>/.upload.lock` (`acquireUploadLockWithWait()` in `upload-logs.js`)
  keeps `Stop`, `SessionEnd`, the background upload and `--run-job` runs mutually exclusive. A lock
  whose holder pid is dead (same host) or that is older than `2 × sendLogsOnPromptTimeoutMs` is
  stale and taken over. Lock wait budgets:

  | Run | Budget | On a busy lock |
  |---|---|---|
  | in-process `Stop` | `LOCK_WAIT_STOP_MS` 2 s | `skipped: upload lock held …` — the next trigger uploads |
  | `SessionEnd` fallback | `LOCK_WAIT_SESSION_END_MS` 800 ms (hook `3.0.0`+; 20 s before) | writes a `session-end` job (`queued (fallback): lock busy …`), else `skipped` |
  | `--run-job` (either trigger) | `LOCK_WAIT_STOP_MS` 2 s | exit 12 `busy`; the receiver retries after 5 s |
  | background upload (`UserPromptSubmit`) | none | skips |

- **Hand-off to the shared receiver** (hook `3.0.0`+): when the receiver's `heartbeat.json` is
  fresh, `Stop` and `SessionEnd` write one upload job each and return at once
  (`queued: job=… elapsedMs=…`); the receiver runs it as `send-logs-hook.js --run-job <job>`,
  retries a failed run with backoff and moves a hopeless one to `~/.artisyn/upload/failed/`.
  Without a fresh heartbeat they fall back to the in-process path. Details:
  [upload-job-queue.md](upload-job-queue.md).
- **No connection fails fast** (hook `3.0.0`+): a 3 s connect timeout per request, and every upload
  run stops at the first unreachable result with `aborted: server unreachable (…) — N files left
  for the next run`.
- **Background upload on `UserPromptSubmit`** (`sendLogsOnPromptEnabled`): throttled by
  `PROMPT_UPLOAD_THROTTLE_MS` via `<workDir>/prompt-upload-throttle.json`, whose timestamp is
  written **before** spawning so a burst of prompts cannot all pass. The child gets `--cwd` /
  `--sessionId` on argv (a detached child has no stdin). It uploads only the current session's
  `artisyn` + `claude` files (`session-files.js`), has a watchdog
  (`sendLogsOnPromptTimeoutMs`, deliberately not `unref`'d), skips if the lock is held, reads no
  manifest and writes only the scoped-path entry of its own `claude` transcript (above).
- **`SessionEnd` scoped flush** (`runSessionEndFlush()`): uploads only the ending session's own
  files, no sweep, no manifest read, only the scoped-path entry of its own `claude` transcript,
  no injected lines except `otel-status`. Why it exists: a `Stop`
  in another session can hold the lock for tens of seconds; a session ending inside that window
  used to strand its final delta. A session whose artisyn body lacks `prompt_start` gets
  `logs.first_prompt = NULL` and is **invisible** in the session list — not just stale.

### Chunking, gzip, resume

Details and their server contract: `hook/HOW_HOOK_WORKS.md` § "Upload mechanics" and
[hook-api-versioning.md](hook-api-versioning.md). The rules that bite:

- `CHUNK_SIZE_BYTES` is the **on-the-wire** budget per request, kept well under 1 MB because a
  reverse proxy in front of the server can enforce its own body cap below the app's
  (hook-api-versioning § "Known limitation"). Whether a file is chunked is decided on the
  **uncompressed** size; small files take the single-request path with no chunk params (old-server
  compatible).
- Gzip is on by default, skipped for loopback servers and when it is not smaller. A peer that
  rejects gzip (`415`, a `400` that matches none of the server's validation messages, or a
  non-JSON `403` — a WAF in front of the server blocking the binary body) flips a
  process-wide `gzipUnsupported` flag — `upload-logs.js`'s one deliberate piece of module-level
  state, because it records a capability of the *peer*. So the server must keep size errors as
  `413` and gzip errors as `400 Malformed gzip request body`.
- The whole slice plan is computed before chunk 0 because the server pins `totalChunks` there.
  `.claude-logs.pending` (whole-file JSON, `version: 2`) replays slice boundaries verbatim on
  resume; anything invalid restarts the file from chunk 0 with a fresh `uploadId`. `totalSize` and
  `upload_queue.size_bytes` count **uncompressed** bytes.

### Lines injected into the current session's `artisyn` upload

Backlog sessions get none of these, except the OKF snapshot lines (hook `3.1.0`+): the OKF
snapshot is pinned per session, so a backlog session without one would otherwise never get it.

- **`hook-status`** — hook version, `hook.log` tail, this run's non-uploadable files and the
  recommendations from `.artisyn/ai_work_dir/hook-recommendations.json` (upsert-by-`rule`, e.g.
  `timeout-on-upload`, `broken-upload-file` from the response `warnings`). Feeds the Hook State
  panel. If this upload fails, that run's status is lost until the next `Stop` (accepted).
- **Harness snapshot** (`harness-snapshot.js`, `skill-catalog.js`, `harness-state.js`) — a
  `harness-snapshot-ref` line always, the full `harness-snapshot` only when its `snapshotId` is not
  yet known to have reached the server. The id is a **content hash** (sha256 of a canonical
  projection; MCP probe results and capability flags are excluded), and the server never
  recomputes it. Known ids are committed only after a successful full upload and dropped again on
  an `unknownSnapshotId` response. **The MCP `tools/list` probe runs at most once per run**, only
  when the id is unknown: it spawns each stdio server sequentially with a per-server timeout, and
  the old per-file design turned a backlog into a multi-hour run that never finished. Catalog
  rules (enabled-plugin gates, project-wins collisions) and the shape — since hook 3.6.0 including
  the optional `denyReadRules` (`permissions.deny` `Read(...)` entries, project ones uploaded,
  joined to the id only when non-empty): `hook/HOW_HOOK_WORKS.md`
  § "Harness snapshot" and [algorithms/harness-snapshot.md](algorithms/harness-snapshot.md).
- **OKF snapshot** — same ref/full pattern: [okf-usage.md](okf-usage.md),
  [algorithms/okf-snapshot.md](algorithms/okf-snapshot.md).
- **`okf-external-snapshot`** (hook `5.0.0`+, also on backlog sessions) — one line per OKF
  knowledge base outside the repository that the session's transcripts accessed, full line only on
  first sight and whenever its content id changed, recorded as sent after the upload succeeded; no
  ref line, no query param. Off with `okf.external: false`. [okf-usage.md](okf-usage.md) "External
  knowledge bases".
- **`code-inventory`** — on its **own time throttle** (`code-inventory-state.json`), not on the
  harness change detection: the harness rarely changes, so an inventory tied to it would go stale
  for weeks and silently skew every Change Surface percentage. No once-per-session rule; the server
  keeps the history and divides by the newest snapshot before each period end
  ([change-surface.md](change-surface.md)).
- **`otel-status`** — at `Stop` and `SessionEnd`, `maybeWriteOtelStatus` asks the receiver's
  `session-status` for routed record counts and appends a line when the write rule allows
  (per-session mark in the throttle state). Rules:
  [algorithms/otel-status-reason.md](algorithms/otel-status-reason.md); server side:
  [otel-tabs.md](otel-tabs.md).

---

## Local files

`TELEMETRY_DIR` defaults to `<project_root>/.artisyn/ai_work_dir/telemetry`: one
`<session_id>.jsonl` per session, `otel/` one level down (written by the receiver; top-level-only
listing keeps the two apart). Sidecars, all safe to delete (re-created; a missing or corrupt one
costs work, never correctness):

| File | Owner | Purpose |
|---|---|---|
| `.claude-logs.sent` | `send-logs-hook.js` | Upload manifest (size only; read by every hook version) |
| `.claude-logs.sent.v2` | `send-logs-hook.js`, `upload-skip.js` | Upload manifest v2 (size, pre-read mtime, params hash, `tool-calls` fingerprint; hook `3.2.0`+; append state `appendBytes` / `appendLines` / `appendSha256`, hook `3.3.0`+) |
| `append-off.json` | `append-upload.js` | Per-server 1 h cooldown of append uploads after a `404` / `413` (hook `3.3.0`+) |
| `.claude-logs.pending` | `upload-logs.js` | In-progress chunked uploads (v2 JSON; an old positional file is ignored; a record with a zstd slice stores `sha256z`, so an older hook restarts it) |
| `gzip-stat.json` | `upload-logs.js` | Last compression ratio per encoding (`ratio` gzip, `zstd.ratio`), seeds the next slice-size prediction |
| `server-encodings.json` | `upload-logs.js` | Per server: the `X-LogHub-Accept-Encoding` list from Log Hub answers (24 h) and a refused zstd (`zstdRefusedUntil`, 24 h); missing = gzip only. Algorithm: `algorithms/hook-upload-skip.md` rules 13–17 |
| `.upload.lock` | `upload-logs.js` | Upload mutual exclusion |
| `<session_id>.jsonl.lock` | `write-telemetry.js` | Per-append lock (WSL / network shares) |

`.artisyn/ai_work_dir/` also holds `hook.log`, `hook-recommendations.json`, `harness-state.json`,
the throttle state, `tool-wrap/`, `okf-state.json` (known in-repo snapshot ids, hash cache and,
since `5.0.0`, the per-root-session `external` section: tracked roots with `lastSentId`, walk-up
folder cache, scan offsets) and `okf-external-cache/` (one hash-cache file per external KB root,
named by the first 16 hex of sha256 of its key, deleted after 30 days unused).

**`hook.log`** — `<ISO> [<file>] [<session_id>] [<event>] <message> [hook v<version>]`.
`send-logs-hook.js` writes at least one line per run, including every early exit (`exit: …`), so
**no line at all means the script never ran** (bad wiring, `require` crash, unwritable log dir).
Debugging procedure: the `hook-debugging` skill.

---

## Design rules

- **Fail-open** — hooks always exit 0; nothing a hook does may block Claude Code.
- **Self-contained build output, nothing installed in the monitored project** — no `npm install`
  there; each shipped script may `require` Node.js built-ins and `./core.js` only (checked by the
  build). Third-party code is limited to what the build carries: `web-tree-sitter` and the Bash / PowerShell grammars
  (MIT) and, since hook `5.1.0`, `js-yaml` (MIT, frontmatter of skills / agents;
  `BUNDLED_JS_PACKAGES` in `build.js`, licence shipped as `wasm/js-yaml.LICENSE`), listed in
  `user-docs/third-party-components.md`. A new runtime dependency needs the same
  listing and a decision. (Before hook `5.0.0`: plain source modules, built-ins only.)
- **Runs on every current Node.js LTS line.** Hooks run with the **user's own `node` from `PATH`**
  (`"command": "node"`), so the version is whatever the machine resolves. No API or syntax newer
  than the oldest supported line, no reliance on version-specific module-loader behaviour (hence
  the explicit CommonJS marker above), and a fix that depends on Node behaviour is verified on
  each current LTS line. The `engines` floor in `hook/package.json` is not raised without a
  decision. Requiring Node on the user's machine is a deliberate trade-off (auditable JS built from public sources).
  **Rejected: running the hooks with Claude Code's own runtime** — the native `claude` executable
  is a Bun-compiled binary that does not run an arbitrary script (`BUN_BE_BUN=1 claude script.js`
  is treated as a prompt) and `CLAUDE_CODE_EXECPATH` only names the binary; even if it worked it
  would be an undocumented, non-Node interface. Since hook `5.0.0` the bundles target `node22`
  and `install` / `upgrade` refuse an older Node.js.
- **Minified, not obfuscated — auditable from the sources** (hook `5.2.0`+; replaces the former
  "readable shipped code / not minified" rule). The shipped JavaScript is minified and the shared
  code lives in one `core.js`. Why:
  - *Release-diff size* — the git-tracked dogfooded copy made the `5.0.0`/`5.1.0` release diff
    +54k/−25k lines of build output; minified files are a few long lines each.
  - *Tarball size* — every entry carried its own copy of the shared modules: shipped JS
    2 425 583 B → 597 947 B, tarball 911 477 B → ~634 000 B (with the three docs).
  - *Start-up* — kept within noise of `5.1.0` by Node's compile cache (see "Build").
  - *The WASM precedent* — since `5.0.0` the hook already ships the tree-sitter `.wasm` grammars,
    which nobody reads in the installed folder either, so "plain readable source" was no longer
    true; auditability moved to "the public sources build to exactly these files".
  The audit path (stated in the shipped `README.md` for the exact hook version, offline): the
  sources at the release tag build to exactly the shipped files (`npm ci --ignore-scripts &&
  npm run build` in `hook/`, then compare `hook/build/*.js` with `scripts/*.js`; the minified
  output is byte-identical whatever the working directory), the
  `log-hub-hook-<hook version>-sourcemaps.zip` release asset maps every shipped line back to those
  sources, and each third-party licence ships as `wasm/<package>.LICENSE`. Nothing needs the
  maps to run. Rejected along the way: a hot/cold `core` split (owner: the size difference is
  small) and a WASM `core.js` (a JS engine in WASM interpreting it is slower and has no Node APIs).
  The only binary content is the three tree-sitter `.wasm` files (the packages' own prebuilt
  grammars, copied unchanged, loaded only in the upload path). No native binaries, no `.node`
  addons, no run-time downloads. Performance-motivated native code still belongs on the server.
- **Never augment Claude Code's transcripts** — upload them as is; the hook's own knowledge goes
  into `artisyn` lines (`.claude/rules/hook.md`). One owner-approved exception (hook `4.2.0`+):
  base64 binary payloads (images, PDFs) in a `claude` / `claude-subagent` upload are replaced with a
  stub (`data`/`base64` emptied, `bytes` and PNG/JPEG `width`/`height` appended) by `binary-stub.js`
  — on the full, append, `SessionEnd` and prompt uploads. Every record is kept, an unparsable line
  goes out unchanged, the local file is never touched; `contentSha256` and the chunked-resume hash
  cover the stripped body sent, while the append state and the upload-skip manifest stay over the
  raw file (stripping is not a drop). Rule: [transcript-binary-stub](algorithms/transcript-binary-stub.md).
- **HARD PRIVACY CONSTRAINT — never upload the content of user or local files.** Owner decision
  (2026-12-07); no feature, option or debug mode may relax it. Files in scope are those the hook
  reads itself that are personal to the developer:
  - **user scope** — anything under `~/.claude/` and `~/.claude.json` (user `settings.json`, user
    `CLAUDE.md`, user skills / agents / commands / rules, user-scope MCP servers);
  - **local scope** — the project's `*.local.*` files (`.claude/settings.local.json`,
    `CLAUDE.local.md`, `log-hub.local.json`) and project files git does not track
    (`untracked` / `ignored` / `outside-repo`).

  The hook may, and should, send their **characteristics**: name, kind, scope / source, a
  repo-relative or `~`-relative path (never an absolute local path), size, created / modified
  dates, content hash, git status. It must **not** send their content or anything taken out of
  it: no body, no settings values, no rule strings (e.g. a `permissions.deny` `Read(...)` entry),
  no MCP command, args or URL. Content may feed a local hash (`snapshotId`) but never leaves the
  machine in readable form. This is why `toMetadataOnlyUpload` (FR-23, hook 3.5.0) strips personal
  bodies and why `denyReadRules` (hook 3.6.0) uploads only `project` entries. A new field built
  from such a file must go through the same rule, and the server must not need it. Out of scope:
  Claude Code's own transcripts, which are uploaded as is (rule above) — the model may quote these
  files there; that data is protected by access control
  ([product-purpose-and-data-capture.md](../product-kb/product-purpose-and-data-capture.md)).
  The asymmetry is deliberate: a secret that reaches the transcript (typed into a prompt, or read
  into the context) is already a leak by the developer, and the secret audit
  ([secret-audit.md](secret-audit.md)) exists to report it. The right practice is to keep the value
  in a file and have the agent use it through a script, so it never enters the conversation. Files
  the developer never put in the conversation stay private, and the hook must not leak them on its
  own.
- **Secrets stay in `log-hub.local.json`** (gitignored); `log-hub.json` is safe to commit.
- **Backward compatible** — installed hooks upgrade late; a missing route on an older server reads
  as "feature off". See [hook-api-versioning.md](hook-api-versioning.md).
