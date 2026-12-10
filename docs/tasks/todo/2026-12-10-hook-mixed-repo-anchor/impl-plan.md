# Implementation Plan — Hook Session Anchor (2026-12-10-hook-mixed-repo-anchor)

## TL;DR

- **Hook only, one new helper.** `resolveSessionCwd` in `hook-guards.js` (the PoC's helper, productised)
  turns the payload `cwd` into the session's anchored cwd; the five hook entry scripts call it once and pass
  the result on. No new module, dependency, process or storage; downstream code keeps taking `cwd`.
- **The anchor is the launch repo** (`resolveInstalledRoot` evaluated against `CLAUDE_PROJECT_DIR`): a cwd
  inside it (same checkout, a linked worktree, a non-git folder under it) is kept as is; any other cwd is
  replaced by the launch dir. Git keeps running in the launch dir, so a worktree launch keeps its
  `worktreeRoot` / branch.
- **Nested checkouts count as "moved":** a cwd in a nested clone or submodule inside the launch repo is
  anchored at the launch dir too (FR-1: its git root differs), so such sessions now report the outer repo.
  The linked-worktree test is therefore strict (`gitdir:` under `<root>/.git/worktrees/`), not the looser
  `session-files.js` one that also accepts `.git/modules/`.
- **Fs-only fast path:** a cwd under the launch dir with no `.git` in between (launch dir inside the install
  repo) is kept without any git spawn (one `git rev-parse` costs 38.1 ms on Windows vs 0.026 ms for the fs walk —
  `research/session-anchor-analysis.md`); `PostToolUse` / `PreToolUse` of a session that never moves pay
  nothing extra. Rejected: the PoC's `getGitRoot(cwd)` on every call.
- **No launch repo → the hook does nothing (FR-6, owner decision).** When the launch dir
  (`CLAUDE_PROJECT_DIR`, else the payload cwd) has no `.git` at or above it and is not under
  `ARTISYN_PROJECT_ROOT`, the hook was installed bypassing the installer: every entry point exits 0
  silently — no `hook.log`, no `.artisyn/`, no uploads, no receiver, no bootstrap, no output. This ends
  today's upload of non-git sessions (`git: null` + `cwd`) from new hooks; the server keeps accepting them
  from older hooks. Rejected: anchoring at the non-git folder (one local-path repo for every session, a
  `hook.log` in `~`), and keeping today's per-cwd upload.
- **External surface: no payload, receiver, server or config change.** The values change (a moved session
  reports the launch repo), the shapes do not; two `hook.log` lines gain fields and one new `hook.log` line
  plus one new key in the existing `otel-session-warnings.json` appear; non-git launches are no longer
  uploaded. Hook MINOR version bump (a visible behaviour change, not only a fix).
- Backward compatible both ways: a new hook works with every receiver / server; older hooks keep today's
  behaviour; no backfill, no re-link, old failed jobs stay in `failed/`.

## Reference

- Requirements: [requirements.md](requirements.md)
- PoC: `docs/pocs/2026-12-10-2334-hook-session-cwd-anchor/` (S1–S5 pass)
- Gaps settled during planning: [research/session-anchor-analysis.md](research/session-anchor-analysis.md)

## Architecture decisions

- The resolver lives next to `resolveInstalledRoot` in `hook-guards.js` (same concern: which root the hook
  belongs to); it reuses `isPathInside` of `session-files.js` (requiring it from `hook-guards.js` makes no
  cycle) and a strict linked-worktree check (target under `<root>/.git/worktrees/`) — a parameter or strict
  variant of `isLinkedWorktreeOf`, whose current semantics stay unchanged for transcript discovery.
- Entry points that resolve: `telemetry-hook.js`, `lifecycle-hook.js` (all events, SessionStart bootstrap
  input included), `send-logs-hook.js` Stop/SessionEnd main path, `post-turn-analysis-hook.js`,
  `tool-wrap-powershell.js`. Not resolved again: `--run-job` (uses `job.cwd`, already anchored),
  `--otel-sweep` (uses the registered `gitRoot`), and the children that receive an already-resolved
  `--cwd` (`prompt-upload-hook.js`, `post-turn-analysis-worker.js`).
- Without `CLAUDE_PROJECT_DIR` (very old Claude Code, scenario helpers that blank it) the launch dir falls
  back to the install root resolved against the payload cwd. For a non-repo-local install that is today's
  behaviour; for a repo-local install (script root wins) a cwd in a sibling or nested repo is anchored at
  the script's repo — new behaviour, so scenario steps that blank `CLAUDE_PROJECT_DIR` while running a
  repo-local copy (e.g. `s-inst-01` 10c) follow the anchor rule.
- Non-git launch dir (no `.git` at or above it, no override containing it — fs-only, no git spawn): the
  resolver returns `noLaunchRepo: true` and the entry point returns before any other work (before reading
  config, logging, the bootstrap or spawning anything) with exit 0 and no output. The script's own install
  location does not matter: a repo-local plugin enabled while launched in a non-git folder is a no-op too.
  The launch dir for this check is `CLAUDE_PROJECT_DIR`, else the payload `cwd`, else the process cwd — so
  empty / invalid stdin in a non-git process cwd is a no-op too. The check sits in each script's main,
  never inside exported helpers such as `planPowerShellWrap` (the tool-wrap fidelity algo test calls it
  with a non-git project dir).
- `ARTISYN_PROJECT_ROOT`: the anchor is the override whenever it contains the launch dir; any cwd under the
  override counts as inside (nested repos included), any cwd outside it is moved.
- The fast path applies only when the launch dir sits in the install repo as far as the fs shows: the
  folder holding the launch dir's nearest `.git` is the repo-local script's base folder (the parent of
  `.artisyn/marketplace`), or — for a non-repo-local install — the launch dir is in any checkout. A repo-local
  plugin enabled while launched in another folder takes the slow path.
- The "moved" verdict is fs-only (nearest `.git` walk + linked-worktree check); git is spawned only by
  `resolveInstalledRoot`, and only on the slow path.
- The resolver is fail-open: any exception yields the payload cwd unchanged (hook design rule).
- FR-4 line is written once per session per distinct cwd checkout root via the existing
  `claimSessionWarning` (key below), at the entry point that first sees the move; the "cwd git root" is the
  folder holding the nearest `.git` from the fs walk.
- Version: MINOR bump over the hook version on the implementation branch (4.3.0 on top of 4.2.0); new row
  in the behaviour-history table of `hook-api-versioning.md`.

Internal contracts:

```js
// hook-guards.js
resolveSessionCwd(payloadCwd, { env?, scriptDir? }) => {
  cwd,          // the anchored cwd every downstream call gets
  payloadCwd,   // path.resolve(payload cwd)
  launchDir,    // CLAUDE_PROJECT_DIR resolved, else installRoot
  installRoot,  // null on the fast path and for a non-git launch dir (not computed)
  cwdRoot,      // folder holding the nearest .git of payloadCwd, null when none; set only when moved
  moved,        // true when cwd !== payloadCwd because the session left the launch repo
  noLaunchRepo, // true → the entry point exits 0 silently and does nothing (FR-6)
}
```

- FR-4 claim key: `session-moved:<cwdRoot>` (or `session-moved:none` for a non-git cwd outside the root).
- FR-4 line (level `warn`, text stable for scenario asserts):
  `session moved out of launch repo: launchRepo=<installRoot> cwdGitRoot=<cwdRoot> CLAUDE_PROJECT_DIR=<value or "(unset)"> — anchored to <cwd>`.

## External surface

- **API** — none. No route, request or response changes; the receiver and server are untouched.
- **DB** — none. No migration, no backfill; sessions already linked to two repositories stay as they are.
- **Other:**
  - *Hook → receiver/server payloads* (`prompt_start.git`, SessionStart `git` block, top-level `cwd`, OTEL
    register `gitRoot` / `repo` / `repoKey` / `uploader`, upload job `cwd` / `gitRoot` / `uploader`,
    post-turn analysis `repoUrl` and skill catalog, harness snapshot content, recommendations,
    tool-monitoring config request and tool-call / tool-wrap records): shapes unchanged; for a moved
    session the values and contents now come from the launch repo instead of the repo the session `cd`'d
    into. Backward compatible with every receiver and server version (FR-5). Which sessions report
    differently from today:
    - a session that `cd`s into a sibling repo — the bug case;
    - a session that `cd`s into a **nested checkout inside the launch repo** (nested clone, submodule):
      today it reports the nested repo, now the outer launch repo; an older hook keeps reporting the
      nested repo.
    Sessions that stay in the launch repo (any subfolder) or its linked worktree send byte-identical
    values.
  - *Sessions launched in a non-git folder* (FR-6): a new hook sends nothing at all for them (no
    `artisyn` lines, transcripts, OTEL register or jobs) and writes nothing locally. The server's `git:
    null` + `cwd` handling (`extractRepoUrls`, local-path repository rows) stays for older hooks; already
    stored non-git sessions stay as they are. Users of such installs need to install through the installer
    into a git repo to be tracked.
  - *Local files written by the hook:* `hook.log` and all per-project state of a moved session go to the
    launch repo's `.artisyn/ai_work_dir/`; no `.artisyn/` is created in the sibling repo. Stray folders left
    by older hooks are not touched.
  - *`hook.log` format:* the `queued:` line becomes `queued: job=<name> gitRoot=<gitRoot> uploader=<path>
    elapsedMs=<n>`; the register warning(s) on a non-200 answer append `gitRoot=<…> uploader=<…>`; one new
    `warn` line per FR-4 contract above. Additive — no tool parses these lines except scenarios.
  - *`otel-session-warnings.json`* (existing file, launch repo's work dir): new key family
    `session-moved:<root>`, same entry shape and 24 h TTL as the existing keys. Older hooks ignore unknown
    keys.
  - *Transcript discovery:* the `~/.claude/projects` slug lookup now uses the launch repo, so a sibling's
    own project folder is never scanned for a moved session.
  - *Config keys, env vars, CLI flags:* none new. `CLAUDE_PROJECT_DIR` (set by Claude Code) gains a role in
    choosing the anchor; `ARTISYN_PROJECT_ROOT` keeps its meaning.
  - *Hook `version.json`:* MINOR bump; installer tarballs and the dogfooded plugin copy refreshed.
  - *Old queued jobs* with a sibling `cwd` written by older hooks are still rejected and stay in
    `~/.artisyn/upload/failed/`; nothing re-queues them.

## Test coverage plan

- **Scenario** (only kind needed): extend `tests/scenarios/hook/s-hook-09.spec.ts` (repo-local built
  plugin, real stand — the only setup that reproduces `uploader-not-allowed`) with a "session moved into a
  sibling repo" sequence. Its main chain deliberately runs every Stop in process (no receiver), so the new
  sequence gets its own bootstrapped fake home, like steps 13–14, registered in `receiverHomes` so its
  shared receiver is cleaned up: SessionStart in the install repo, prompts / PostToolUse /
  sub-agent Stop / Stop with payload `cwd` in a sibling git repo and `CLAUDE_PROJECT_DIR` = launch dir;
  asserts AC-1 (register accepted, `run-job done`, sub-agent transcript and OTEL data on the server),
  AC-2 (no sibling `.artisyn/`, all lines in the install repo's `hook.log`), AC-3 (pre-created
  `~/.claude/projects/<sibling slug>` with a foreign transcript: own transcript uploaded, foreign one not),
  AC-4 (session under the launch repository only, no repository row for the sibling), AC-6 (FR-4 line once,
  `queued:` fields).
- Same file, the existing worktree step (step 14, `git worktree add` + `CLAUDE_PROJECT_DIR`): add the
  AC-5 checks — worktree launch that moves keeps `worktreeRoot` / branch; a session staying in the repo or
  its worktree sends the same `git` block as before.
- `tests/scenarios/hook/s-hook-01.spec.ts` steps 12–15 (worktree, `ARTISYN_PROJECT_ROOT`) must keep
  passing unchanged — the regression guard for "unchanged when staying"; next to them add two steps
  (values via `uploadedGit()` / `prompt_start`): `ARTISYN_PROJECT_ROOT` set, launch dir inside it, cwd
  leaving it → anchored at the override; launch in a non-git folder (`CLAUDE_PROJECT_DIR` non-git), cwd
  in a repo → nothing uploaded, no `.artisyn/` in either folder (AC-7).
- `tests/scenarios/hook/s-hook-04.spec.ts` step 6 (non-git dir, every entry script exits 0 with empty
  stdout): the `non-git dir` case asserts AC-7 — empty stderr, no `.artisyn/` created, no `hook.log`. Its
  `empty stdin` / `non-JSON stdin` / `unknown event` cases move into a fake git repo (`makeFakeGitRepo`)
  so their existing "one `exit:` line" contract for `send-logs-hook.js` / `post-turn-analysis-hook.js`
  stays covered — in a non-git dir they would now be no-ops. This is the only existing step the no-op
  breaks (survey of all hook-running steps in `tests/scenarios/**`; `s-hook-09` step 14's non-git
  `deny-outside` launch already expects no effect).
- `tests/scenarios/installer/s-inst-01.spec.ts` step 10c (session `cd`'d into a nested repo with
  `CLAUDE_PROJECT_DIR` set) — its expectations follow the nested-checkout rule (outer repo reported).
- `tests/scenarios/hook/s-hook-07.spec.ts` (shared receiver, repo-local tool copy in a nested repo, the
  receiver's foreign-project / `uploader-not-allowed` refusals) runs unchanged as the guard that the
  receiver-side validation still rejects what it should.
- **Algorithm:** none — no algorithm doc covers root resolution and the resolver is fs/git-bound; the
  scenario steps above cover the case table (moved, stayed, worktree, nested clone, override, non-git
  launch). Submodules follow the nested rule through the strict worktree check; no separate step.
- **Contract:** none — no route change.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Session anchor in the hook | 6 | Hook runtime code only |
| 2 | Hook docs, version, packaging | 5 | After 1; ships the behaviour change |
| 3 | Scenario steps | 6 | After 2; needs the rebuilt plugin |

### Chunk 1 — Session anchor in the hook
Every hook entry point anchors a moved session at its launch repo and logs the move.
Where: `hook/.claude/telemetry_tool/` — `hook-guards.js`, the five entry scripts, `send-logs-hook.js` queue
line, `otel-register.js` register warning.
- [ ] `resolveSessionCwd` exists in `hook-guards.js` with the contract in Architecture decisions: strict
  linked-worktree check (existing `isLinkedWorktreeOf` behaviour unchanged for its current callers), fs-only
  fast path, `noLaunchRepo` for a non-git launch dir, fail-open.
- [ ] `telemetry-hook.js`, `lifecycle-hook.js`, `send-logs-hook.js` (Stop/SessionEnd main path),
  `post-turn-analysis-hook.js` and `tool-wrap-powershell.js` replace the payload `cwd` with the resolved one
  before any other use, and on `noLaunchRepo` exit 0 with no output, no file and no spawn (FR-6);
  `--run-job` and `--otel-sweep` paths are unchanged.
- [ ] For a moved session (PoC S1 shape) the register `gitRoot`, the job `cwd` / `gitRoot`, the work dir,
  the slug lookup and `prompt_start.git` all name the launch repo; for S2–S5 shapes the values equal today's
  (re-running the PoC probe against the patched hook shows this).
- [ ] The FR-4 `warn` line is written once per session per distinct cwd checkout root, per the contract in
  Architecture decisions.
- [ ] The `queued:` line and the non-200 register warning carry `gitRoot` and `uploader` per External surface.
- [ ] Hook fast set passes: hook algorithm tests (`npm test` in `hook/`), lint/typecheck groups of
  `repo-health-checks.json` that cover the hook.

### Chunk 2 — Hook docs, version, packaging
The behaviour change is documented, versioned and propagated to the installer and the dogfooded copy.
Where: `hook/.claude/telemetry_tool/version.json`, `docs/knowledgebase/` hook articles, shipped hook docs,
installer package, `.artisyn/marketplace/plugins/log-hub-hooks/`.
- [ ] `version.json` has the MINOR bump; `hook-api-versioning.md` has a behaviour-history row (what changed —
  sibling, nested-checkout and non-git no-op cases per External surface — and what an older hook does)
  and its hostile-repo / installed-root section states the session-anchor rule; its `cwd`-only-when-`git`-
  is-null note and `repo-identity.md`'s non-git row say that hooks from this version send nothing for a
  non-git launch.
- [ ] `hook-system-overview.md` § "Path resolution" states the anchor rule, the fast path and the FR-6
  no-op; `upload-job-queue.md` shows the new `queued:` line; `otel-receiver.md` mentions that a moved
  session registers with the launch repo.
- [ ] Shipped docs (`hook/INSTALL_HOOK.md`, `hook/HOW_HOOK_WORKS.md`, `hook/README.md` where they describe
  root resolution) are updated via the `update-install-instructions` skill and stay self-contained.
- [ ] `npm run build:hooks-installer` ran and the dogfooded install under
  `.artisyn/marketplace/plugins/log-hub-hooks/` is refreshed per `.claude/rules/hook.md`.
- [ ] `docs/knowledgebase/index.md` needs no change (no KB file added/renamed) or is updated if one was.

### Chunk 3 — Scenario steps
The moved-session behaviour is pinned end to end by steps in existing hook scenarios.
Where: `tests/scenarios/hook/s-hook-09.spec.ts`, `s-hook-01.spec.ts`, `s-hook-04.spec.ts`,
`tests/scenarios/installer/s-inst-01.spec.ts`
(and their helpers only if a step needs a small extension).
- [ ] A moved-session sequence in `s-hook-09`, with its own bootstrapped fake home in `receiverHomes`,
  asserts AC-1, AC-2, AC-3, AC-4 and AC-6 per Test coverage plan.
- [ ] The worktree step of `s-hook-09` asserts AC-5 (moved worktree launch keeps `worktreeRoot` / branch;
  staying sessions unchanged).
- [ ] `s-hook-01` has the override-leave and non-git-launch steps per Test coverage plan; its steps 12–15
  pass unchanged.
- [ ] `s-inst-01` step 10c expects the outer launch repo for the nested-repo session; `s-hook-04` step 6
  asserts AC-7 for the `non-git dir` case of every entry script and runs its other cases in a fake git repo
  per Test coverage plan.
- [ ] `npm run test:scenarios -- --dev --mode a --only scenarios --grep "@S-HOOK-09|@S-HOOK-01|@S-HOOK-04|@S-HOOK-07|@S-INST-01"`
  passes (use the mode(s) those scenarios declare), and `npm run typecheck:tests` passes.
- [ ] Every folder the new steps create lives under `os.tmpdir()` sandboxes per the scenario conventions;
  no cleanup touches anything outside them.
