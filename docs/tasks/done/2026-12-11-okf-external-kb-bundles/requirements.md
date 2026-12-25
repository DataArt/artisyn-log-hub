---
type: "Task"
title: "OKF Tabs: Knowledge Bases Outside the Session Repository"
description: "When the agent opens an .md file outside the session repository, the hook checks that folder (and its parents) for an OKF index.md; such a folder becomes an external OKF bundle of the session, and the session and repository OKF tabs show its use like an in-repo bundle."
---

# 2026-12-11: OKF Tabs: Knowledge Bases Outside the Session Repository

**Status:** done
**Archived:** 2026-12-25
**Priority:** medium
**Type:** feature
**Module(s):** hook (incl. its build and packaging), installer, server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-11
**Tracker:** GH-243 https://github.com/DataArt/artisyn-log-hub/issues/243

## Description

Raw idea from the owner (translated):

> OKF has a use case where the harness lives with a person in one repository — without code — and
> from it they change the other repositories in other places. I need the OKF tab to see that in
> another repository I opened a document index, and to show information for it too, as it does for
> an index inside the repository. Trigger: an MD file is opened; quickly check whether there is an
> index in the same folder; if there is, this may be an OKF base.

**Top-level criterion (owner, 2026-12-11)** — every requirement below serves this one:

> The agent reads `abc.md` in a folder outside the project. Somewhere above it there is an OKF
> index — at some level, not necessarily the top level of that OKF knowledge base. I see this base
> and its usage statistics in the session and in the repository report as an **external OKF DB**;
> everything else works the same as for an in-repo (native) bundle.

**Why it does not work today** (analysis of the current code, see
`docs/knowledgebase/okf-usage.md` and the algorithm docs below):

- The hook builds the OKF snapshot by walking **only the project (git) root**
  (`okf-snapshot.js` `detectOkfBundles`, rule 1 of `algorithms/okf-snapshot.md`); links in an index
  are never followed (rule 4). A KB in a sibling repository or any folder outside the session repo
  is never in the snapshot.
- The server extraction resolves every accessed path against the session's repo roots
  (`resolveRepoPath`, rule 3 of `algorithms/okf-access-extraction.md`); a path outside every root
  is **dropped**. So reads of an external KB leave no `session_okf_access` row at all, even though
  the absolute paths are in the uploaded transcript.
- The snapshot is bound to the root session on its first upload and never rebound
  (`okf_snapshot_id … WHERE okf_snapshot_id IS NULL`). An external KB is usually opened later in the
  session, after that first upload.

Related: `2026-12-10-hook-mixed-repo-anchor` (GH-236) — the same "harness repo drives other repos"
setup; that task anchors the session at its launch repo, this one makes the OKF tabs see the KBs of
the other places.

## Functional Requirements

**Detection (hook)**

- FR-1. **Trigger.** Any access to an `.md` file (any case) **outside** the session's project root
  that the in-repo OKF access extraction already recognises — the same tools and the same rules as
  `algorithms/okf-access-extraction.md`: Read / Edit / MultiEdit / Write, Grep, Glob, and Bash /
  PowerShell reads (`cat`, `sed -n`, `Get-Content`, …) — with no trigger-only rules of its own (owner
  decision 2026-12-11: "the same mechanisms as for the in-repo OKF"). Whatever form of read the
  extraction learns later becomes a trigger too. The hook runs **the same code** as the server —
  the OKF access extraction and the shell analysis of `packages/bash-view` (tree-sitter WASM),
  bundled into the hook (owner decision 2026-12-11; build and packaging: FR-14–FR-19).
  **Detection runs at upload time** in `send-logs-hook.js`, over the `tool_use` inputs of every
  transcript of the session tree (the root `claude` log and every subagent / workflow-agent log, each
  since its own last uploaded offset) — never in PostToolUse (no hot-path cost, no race of parallel
  PostToolUse processes on shared state). External snapshot lines always ride on the root session's
  `artisyn` upload. "Outside the project root" means outside both the git repo root and the worktree
  root of the session (the server's candidate roots), so a linked-worktree session reading the main
  checkout's KB stays in-repo. A folder access to an external path (Glob, Grep with a folder
  `path`, `grep -r <dir>`, `ls`) triggers too: the FR-2 walk starts at that folder (for Glob, the
  pattern's static prefix).
- FR-2. **Quick check.** From the file's folder, look for `index.md` (any case) whose front matter
  carries `okf_version` (the same test as rule 3 of `okf-snapshot.md`, same 8192-byte head). If
  that folder's `index.md` is missing or not OKF, step to the parent folder and repeat. The walk
  does **not** stop at the first OKF index: it keeps going up to the git root of that file, the
  user's home folder, a drive / filesystem root, or `OKF_EXTERNAL_WALK_MAX_LEVELS` levels —
  whichever comes first — and the **outermost** OKF index found is the external root (owner
  decision 2026-12-11). FR-4 then walks that root, so nested OKF indexes under it become their own
  bundles by the existing rule, and the whole base is visible after one read anywhere in it. A
  non-OKF `index.md` on the way is an ordinary file of the enclosing bundle (rule 4). An OKF index at
  the home folder or a drive / filesystem root is never chosen: the root is the outermost OKF index
  strictly below it, and with none no bundle is made (logged). An OKF index whose folder contains
  the session project root is never chosen either (the root is the outermost one that does not), and
  the project root's subtree is excluded from every external walk. When a later upload finds an
  external root that contains an already bound one, each accessed path goes to the deepest bound root
  (the existing deepest-root rule).
- FR-3. **Cheap.** The check is a few `stat` / 8 KB reads per new folder; a folder already checked
  in this session (positive or negative) is cached under a per-session key of `okf-state.json`
  (capped, pruned with the session) and not checked again — except that a recorded Write / Edit /
  MultiEdit of an `index.md` outside the project root drops that folder and its ancestors from the
  cache, so a KB created or turned into OKF during the session is found. Detection cost is measured
  and logged over `OKF_DETECTION_BUDGET_MS`.
- FR-4. **One snapshot per external bundle.** At upload the hook builds every external bundle found
  so far with the existing rules (walk of that root's subtree only, `tmp/**` and `okf.exclude` globs
  relative to the bundle's git root, deepest-root assignment, nested OKF indexes are their own
  bundles, `git check-ignore` in **that** folder's repository, fail closed when it is not a git repo
  / git fails, size + hash + v0.3 metadata, the same body budget). Each external bundle is its own
  content-addressed snapshot sent as a **new additive line type** — a full `okf-external-snapshot`
  body the first time its id is seen, an `okf-external-snapshot-ref` line afterwards (like
  `okf-snapshot` / `okf-snapshot-ref`). The new lines carry no `timestamp`. The existing
  `okf-snapshot` line, its `schemaVersion` and its id are unchanged. The content-hash cache gets one
  section per external bundle (keyed by its normalised absolute root), under one total entry cap
  shared by all external sections, least-recently-used section dropped first, so an unchanged
  external KB costs one `stat` per file and no reads on later uploads.
  - **Unit.** The unit of an external snapshot, its key, binding and `OKF_EXTERNAL_BUNDLES_MAX` is
    the **external root** (the outermost OKF index of FR-2). Its line holds a `bundles[]` array like
    `okf-snapshot`; nested OKF indexes are bundles inside it, each labelled with its own absolute
    root path. When a newly found root contains an already bound root, the inner binding stays
    (grow-only), the hook stops sending the inner key, and its files count under the new root.
  - **Unwalkable root.** When a known external root cannot be walked on an upload (folder gone,
    index no longer OKF, drive offline, read error, git timeout), the hook sends a ref to the last
    good id for that key (nothing if there is none) and logs why; a bound snapshot is replaced only
    by a successfully built one.
  - **Slots.** External roots take the `OKF_EXTERNAL_BUNDLES_MAX` slots in first-detection order,
    kept in `okf-state.json` and never reordered; a bound root is never downgraded to a stub.
    `max-bundles` stub lines are capped (exact cap in the plan) plus one count field for the rest.
  - **Old server.** When an upload response lacks `unknownOkfExternalSnapshotIds`, the hook records
    in `okf-state.json` (per server URL) that the server does not support external snapshots and
    sends no full external bodies to it until a re-check (at most once a day, or when the hook or
    server version changes).
  - **Full vs ref protocol.** The server reads external ids and full/ref only from the body line
    types — no new query params. The upload response gets an additive
    `unknownOkfExternalSnapshotIds: string[]` (on the same single-upload and chunk-complete paths as
    `unknownOkfSnapshotId`): every ref-only external id the server neither stores nor has in flight.
    The hook forgets each listed id and resends its full line on the next upload, and marks an
    external id as known only when the response carries that field (even empty), so a new hook on an
    old server never treats external ids as stored.
  - **Known ids** live in a separate list of `okf-state.json`, capped at
    `OKF_KNOWN_EXTERNAL_SNAPSHOTS_MAX` = 2 × `OKF_EXTERNAL_BUNDLES_MAX`, so they never push out the
    in-repo ids of `knownSnapshotIds`.
  - **Per-upload budget.** Full external bodies on one request total at most
    `OKF_EXTERNAL_UPLOAD_BUDGET_BYTES` = 10 MB; every bundle still gets a line (ref for those that do
    not fit, which stay unknown and go out in full on later uploads). The in-repo snapshot is never
    displaced by external bodies.
  - **Left-out bundles.** A bundle over `OKF_EXTERNAL_BUNDLES_MAX`, `OKF_SNAPSHOT_MAX_FILES` or the
    10 MB body cap is sent as a stub `okf-external-snapshot` line (key, label,
    `omitted: 'max-bundles' | 'max-files' | 'max-bytes'`, no files), which is how the server shows
    the FR-6 count and warnings.
- FR-5. **Identity of an external bundle.** Each external bundle carries:
  - a **key**, which is also its display **label**: **the absolute path of the bundle root**, `/`
    separators on every OS (e.g. `D:/work/repo1/docs/kb`, `C:/local-kb`, `/home/u/notes/kb`; owner
    decision 2026-12-11). Git plays no part: an external bundle may live in another repository or in
    a plain folder of OKF files, and the key is built the same way. The hook computes it; it is the
    access-row prefix (`ext:<key>/<path in bundle>`, FR-9), the `bundle` query-parameter value and
    the FR-11 grouping key. Users with a different folder layout get different keys for the same KB;
    that is accepted. The key is normalised lexically (no `realpath`, so it matches the paths the
    agent used): msys `/d/…` → `D:/…`, upper-case drive letter, `/` separators, no trailing slash;
    the server compares drive-letter keys case-insensitively;
  - the files with paths relative to the bundle root.
- FR-6. **Limits.** At most `OKF_EXTERNAL_BUNDLES_MAX` = 10 external bundles per session and a
  walk-up of at most `OKF_EXTERNAL_WALK_MAX_LEVELS` = 8 levels. Further bundles are logged and shown
  as a count in the summary line of both OKF tabs ("Show, don't limit"). An external bundle never
  affects the in-repo snapshot: `OKF_SNAPSHOT_MAX_FILES` and the 10 MB body cap apply to each
  external bundle on its own; a bundle over them is left out whole, logged, and shown with a warning
  naming the cap (sent as a stub line, FR-4).
- FR-7. **Opt-out.** A hook config key (e.g. `okf.external: false` in `log-hub.json`) turns the
  feature off; default on.

**Server**

- FR-8. **Snapshot binding.** External bundle snapshots are stored in their own rows (additive
  migration: a table of external snapshots unique per `(user_id, id)` and a per-root-session binding
  `(session, bundle key) → snapshot id`); the in-repo binding (`okf_snapshot_id`, "first upload
  wins") is untouched. The hook sends a line for every external bundle seen in the session on each
  root upload; the server binding is grow-only (a bundle once bound is never dropped) and, per
  bundle key, the latest upload's snapshot wins. Only a **new** bundle key triggers a rebuild of the
  tree's OKF access rows (the existing writer, once per root per upload); a content-only change of a
  known bundle does not. When a binding moves to a newer snapshot, the same transaction deletes the
  replaced external snapshot row (scoped to the user and the old id, only if no other binding points
  to it). The orphan sweep, export / import, `loadSnapshotForNode` and the reference-snapshot query
  cover the external rows. External snapshot rows keep `bundle_key`, `label`, `taken_at` and the file
  count as plain columns and the binding table is indexed on `(session_id)` and `(bundle_key)`, so
  picking the newest snapshot per key never reads bodies; a tab request loads at most one body per
  key (design bound: 10 keys × 10 MB). Extraction loads bodies only for the keys the node's
  accesses actually hit, and reads only file `path` / `size` from them.
- FR-8a. **Server validation.** Each `okf-external-snapshot` / `-ref` / stub line is checked like
  the in-repo snapshot line, plus: the key is a normalised absolute path (FR-5) of at most
  `OKF_PATH_MAX_CHARS` with no `.` / `..` segments; file paths are relative and never escape the
  root; `omitted` is one of the three allowed values; the body is at most `OKF_SNAPSHOT_MAX_BYTES`;
  external keys per root session have a breakage guard far above `OKF_EXTERNAL_BUNDLES_MAX`
  (hitting it is logged and shown). An invalid line is skipped and logged; the upload still
  succeeds and the in-repo snapshot is unaffected.
- FR-9. **Extraction.** A path that `resolveRepoPath` drops is tried against the external bundle
  roots (absolute, case-insensitive, `\` → `/`, msys `/d/…`, same boundary rule); a match becomes an
  access row keyed `ext:<bundle key>/<path in bundle>`, which can never collide with a repo-relative
  key. Read tool, Grep, Glob, Bash and PowerShell accesses all count, with the same
  byte split, ranges and op rules. The OKF facts route (`GET /api/v2/okf-usage/facts`) and the
  task-context / value-signal extraction treat external bundle files as KB files exactly like
  in-repo ones. `OKF_EXTRACT_VERSION` is bumped only if stored rows of existing
  sessions change meaning; sessions without external bundles need no re-extraction.
- FR-10. **Counting.** External bundles are counted exactly like in-repo bundles: summary N of M,
  tokens, ≈ $, Versions, Wrong format, Hot files, Explorer, the KB folder filter. Invariants of
  `OkfUsageResponse` keep holding with external bundles included.
- FR-11. **Repository tab reference.** On the repository route the in-repo bundles keep the current
  reference-snapshot rule; for each external bundle the reference is the snapshot bound to the scoped
  root session with the newest `startTime` among roots that have a binding for that key (no branch
  preference; on a tie the earlier list item wins, as in rule 16 of `okf-usage-counting.md`).
- FR-12. **Team view (fail closed).** An external bundle appears in a team view only when its files
  are tracked in git (not ignored) per the author's machine; a non-git folder or a failed check
  hides it completely — no count, no path, no label. A left-out (stub) bundle follows the same rule:
  its tracked status is unknown, so it is hidden in team views.

**Client**

- FR-13. Session OKF tab and Repository OKF tab show external bundles next to in-repo ones, marked
  as external with their label, the absolute root path (e.g. chip "external · `D:/work/kb-repo/docs/kb`");
  the Explorer roots, Versions rows, Hot files paths and the KB folder select use that label, in
  personal and team views alike (owner decision 2026-12-11).

![Repository OKF tab with external OKF bundles](wireframes/repo-okf-tab-external.svg)

![Session OKF tab with an external OKF bundle](wireframes/session-okf-tab-external.svg)

![KB folder select with external bundles, personal and team view](wireframes/okf-kb-folder-select-external.svg)

**Hook build and dependencies (owner decision 2026-12-11)** — prerequisite of FR-1: the hook stops
being dependency-free plain JS so it can run the server's own extraction code.

- FR-14. **Sources and dependencies.** `hook/.claude/telemetry_tool/` stays the source of truth.
  Hook sources may import npm packages (build-time `devDependencies` of `hook/`, since everything
  ships bundled) and the repo-local packages under `packages/` (at least `@loghub/bash-view` and
  the OKF access extraction). The path-producing stage of the OKF access extraction (absolute paths
  with op / range from `tool_use` inputs, no Node APIs, no repo-root filtering) moves into a new
  repo-local package (e.g. `@loghub/okf-access`); the server keeps repo / external-root matching,
  the byte split and pointers on top of it. The tree-sitter loader (resolving the `.wasm` files
  next to the build output) is shared by server and hook or moved into a package (plan's choice).
  `web-tree-sitter`, `tree-sitter-bash` and `tree-sitter-powershell` are pinned to the same
  versions as server and client. Only pure JS and WASM dependencies — no native addons, nothing
  compiled or downloaded on the user's machine.
- FR-15. **Bundled build.** A bundler (esbuild or Vite library mode; chosen in the plan) builds
  one self-contained CommonJS file per hook entry point, `target: node22`, plus the WASM files it
  loads, into a build folder. Entry-point file names and the `hooks.json` commands stay exactly as
  today, and `--self-check` keeps working. Every user-run hook script ships bundled; the user's
  machine never runs `npm install`.
- FR-16. **Packaging.** `npm run build:hooks-installer` runs the hook build and packs its output
  (instead of the raw source files) into the plugin tarball; the `HOOK_JS_FILES` completeness check
  becomes an entry-point check. The repo's dogfooded copy
  `.artisyn/marketplace/plugins/log-hub-hooks/` is refreshed from the build output (update
  `.claude/rules/hook.md`). The build prints the tarball size.
- FR-17. **Hot path stays cheap.** WASM grammars load only in the upload path (`send-logs-hook.js`)
  and only when a Bash / PowerShell command has to be analysed; PostToolUse / SessionStart / Stop
  entry points do not load them, and their start-up time stays within 20 % of hook 4.3.x (measured
  and recorded in the task notes).
- FR-18. **Version.** Hook version bumps to the next **major** (5.0.0: new packaging and the Node.js
  22 floor); the installer version follows via the build. `engines` is `>=22` in `hook/package.json`
  and the installer (done 2026-12-11: the installer refuses `install` / `upgrade` on Node.js < 22).
- FR-19. **Docs.** `hook/INSTALL_HOOK.md` (via `update-install-instructions`), `hook/README.md`,
  `user-docs/component-reference.md` (drop "no third-party dependencies, no minified code"; say what
  is bundled), `user-docs/third-party-components.md` (each new runtime dependency with its licence),
  the hook KB articles and `CLAUDE.md` / `.claude/rules/hook.md` (build step, where to edit).

## Non-Functional Requirements

- Hot path: nothing is added to PostToolUse (FR-1, FR-17).
- API shape: additive only — external bundles get `key`, `label`, `external: true` and (repository
  route) their own reference `takenAt`; `bundleRoots` stays for older clients; the client model
  changes in step. Exact field names are fixed in the plan.
- **Large external KBs (owner, 2026-12-11).** An external KB of 1000+ documents and ~100 MB of text
  must never break the hook or the server: no failed or slowed upload, no lost session data, no
  server error or oversized request. In particular an external bundle that is too big must never
  cost the session its **in-repo** OKF snapshot (today `OKF_SNAPSHOT_MAX_FILES` = 20000 drops the
  whole snapshot, and the server rejects a snapshot body over `OKF_SNAPSHOT_MAX_BYTES` = 10 MB);
  the hook reads only the 8 KB head and the hash of each file; the content-hash cache (FR-4), the
  per-upload budget (FR-4) and the per-bundle caps (FR-6) enforce this.
- Privacy: the absolute path of an external bundle may contain the OS user name; it is shown like
  the transcript paths already are (owner decision 2026-12-11).
- Offline first and no new outbound calls: the repository name comes from local git config only.
- Paths: no assumption about the developer's OS — Windows drive paths, msys paths and POSIX paths
  all work (CLAUDE.md "display/process paths rules").

## Backward compatibility

| Combination | Expected behaviour |
|---|---|
| New hook → old server | `okf-external-snapshot(-ref)` lines are an unknown line type without `timestamp`, skipped by the session-span rule and every extractor; in-repo OKF works as before; nothing breaks; after the first response without `unknownOkfExternalSnapshotIds` the hook stops sending full external bodies until a re-check (FR-4). |
| Old hook → new server | No external bundles; the tabs behave exactly as today. |
| In-repo snapshot | The `okf-snapshot` line, its `schemaVersion` (1) and its `okfSnapshotId` are byte-identical to before this change. |
| Sessions stored before the change | Shown as before; no backfill (they never had external bundles). |
| Export / import | External snapshot lines and their bindings travel with the session; an old zip imports with none. |
| Hook 4.x install → 5.0.0 upgrade | `upgrade` replaces the plugin scripts with the bundled build; `hooks.json` commands are unchanged; users on Node.js < 22 keep their 4.x hook and get the upgrade message. |
| Hook 4.x on a new server | Works as today (no external bundles). |

## Acceptance Criteria

- [ ] FR-1/FR-2: reading `<sibling>/docs/kb/sub/article.md` from a session started in another repo,
  where `<sibling>/docs/kb/index.md` has `okf_version`, makes `<sibling>/docs/kb` an external bundle;
  a folder with a non-OKF `index.md` only is not a bundle; the walk never goes above the file's git
  root / home / drive root.
- [ ] FR-2 (deep file): reading `<sibling>/docs/kb/a/b/c/abc.md` where only `<sibling>/docs/kb`
  has an OKF `index.md` makes `<sibling>/docs/kb` the external bundle.
- [ ] FR-2 (nested base): with OKF indexes in both `<sibling>/docs/kb` and `<sibling>/docs/kb/area`,
  reading `<sibling>/docs/kb/area/x.md` makes `docs/kb` the external root, and both `docs/kb` and
  `docs/kb/area` show as external bundles.
- [ ] FR-1 (shell read): a session whose only access to the external KB is `cat` (Bash) or
  `Get-Content` (PowerShell) of one of its `.md` files registers the base.
- [ ] Scope: the KB's own repository, when registered in Log Hub, shows no reads from the other
  repository's session.
- [ ] FR-3: a second trigger in an already-checked folder does no filesystem work (cache hit);
  writing `<sibling>/kb/index.md` with `okf_version` after an earlier negative check makes
  `<sibling>/kb` an external bundle at the next upload; detection cost is logged when over budget.
- [ ] FR-4/FR-5: each external bundle arrives as an `okf-external-snapshot` line with key, label,
  files and ignored flags, and as a ref line on later uploads while unchanged; a second upload with
  an unchanged external KB does one `stat` per file and no reads; the `okf-snapshot` line and id are
  unchanged (existing algorithm rows unchanged); a KB at `D:\work\repo1\docs\kb` gets the key
  `D:/work/repo1/docs/kb`, and a plain non-git OKF folder `C:\local-kb` gets `C:/local-kb`.
- [ ] FR-6/FR-7: over the external-bundle limit the extra bundles are logged and counted in the
  summary line; an external bundle over `OKF_SNAPSHOT_MAX_FILES` is left out with a warning while
  the in-repo snapshot is still sent; an OKF index at the home folder or a drive root yields no
  bundle and a log line; with `okf.external: false` no external detection runs.
- [ ] Large KB (NFR): a session reading an external KB of 1000+ files / ~100 MB uploads without
  error or rejected request, and its in-repo OKF tab is intact.
- [ ] FR-8: an external KB first opened in a later turn shows up in the session OKF tab after that
  turn's upload; a later upload with one more external bundle keeps the first upload's in-repo
  bundles byte-identical and shows both external bundles.
- [ ] FR-9/FR-10: Read, `cat`/`sed -n` (Bash) and `Get-Content` (PowerShell) of external KB files
  appear in Hot files, Explorer and the summary numbers; response invariants hold.
- [ ] FR-9: the OKF facts route counts external KB reads as KB reads.
- [ ] FR-11: the repository OKF tab of the harness repo lists the external bundle with the newest
  snapshot seen for it in the period; with two sessions on different branches and different
  snapshots of the same external bundle, the newer one's Versions row is shown.
- [ ] FR-12: in a team view a gitignored or non-git external bundle is invisible; a tracked one shows
  its label.
- [ ] FR-1 (subagent): an external KB read only by a subagent shows up as an external bundle in the
  root session's OKF tab.
- [ ] FR-1 (worktree): a linked-worktree session reading `<main checkout>/docs/kb/x.md` counts it
  in-repo, not as an external bundle.
- [ ] FR-2 (home root): with an OKF `~/index.md` and an OKF `~/notes/kb/index.md`, reading
  `~/notes/kb/x.md` makes `~/notes/kb` the external root.
- [ ] FR-4 (protocol): a ref line for an external id the server does not know is echoed in
  `unknownOkfExternalSnapshotIds`, and the next upload sends the full body and binds it; a new hook
  on an old server sends full external bodies at most once per re-check window and its uploads
  succeed.
- [ ] FR-4 (unwalkable root): renaming the external KB folder between two uploads keeps the
  earlier snapshot in the session OKF tab.
- [ ] FR-4 (containment): a later read that finds an outer root containing a bound root shows the
  inner bundle's files under the outer root, and the inner binding stays.
- [ ] FR-5: `d:\work\kb`, `D:/work/kb/` and `/d/work/kb` give the same key `D:/work/kb`.
- [ ] FR-1 (folder access): a session whose only external access is a Glob over the KB registers it.
- [ ] FR-8a: a malformed external line is skipped and logged, and the upload still succeeds.
- [ ] FR-4 (budget): with 10 external bundles near the body cap every upload stays under the
  public-mode body limit and the in-repo snapshot arrives on the first one.
- [ ] FR-8: after N content-changing uploads of one external bundle in a session, exactly one
  external snapshot row remains for that binding.
- [ ] FR-13: external bundles are visibly marked in both tabs and the KB folder filter works for them.
- [ ] FR-14/FR-15/FR-16: the plugin tarball holds the bundled entry points and WASM files and no
  `node_modules`; installing it on Node.js 22, 24 and 26 (Windows, macOS, Linux) needs no network
  and no `npm install`; every entry passes `--self-check`; the dogfooded copy runs this repo's
  sessions.
- [ ] FR-1/FR-15: the hook's bundled extraction gives the same accesses as the server for every
  external-path row of `okf-access-extraction.json`, including Bash `cat` / `sed -n` and PowerShell
  `Get-Content` rows.
- [ ] FR-17: PostToolUse / SessionStart / Stop entry points load no WASM, and their start-up time
  is within 20 % of hook 4.3.x.
- [ ] FR-18: hook 5.0.0; `install` / `upgrade` on Node.js < 22 exit 1 with the upgrade message;
  upgrading a 4.x install to 5.0.0 works and leaves no stale 4.x module that breaks a hook.
- [ ] Backward-compatibility table verified (new hook → old server upload succeeds).

## Tests (per the repo test policy)

- **Algorithm:** new rows in `docs/algorithm-examples/okf-snapshot.json` (walk-up detection, stop
  conditions, external bundle shape, unchanged id without external bundles), with the walk-up
  (outermost OKF index, stop conditions) as its own rules section in `algorithms/okf-snapshot.md`;
  rows in `okf-access-extraction.json` (external path match, key namespace, msys / drive paths);
  rows in `okf-usage-counting.json` (external reference snapshot, team filter). The existing
  `hook/.claude/telemetry_tool/__tests__/okf-snapshot.algo.test.js` runs the external-path rows
  of `okf-access-extraction.json` through the hook's bundled extraction (no new test file).
  Rows for: worktree read of the main checkout, home-root index above an inner one, overlapping
  roots, absolute-path key for a sibling repo and for a plain non-git folder (Windows, msys and
  POSIX forms), newest-`startTime` reference.
- **API contract:** the changed `OkfUsageResponse` shape in the existing registry rows of both OKF
  routes and of the OKF facts route (`server/test/contract/registry/`).
- **Scenario:** a step in the existing OKF scenario (`@S-REPO-16`) and the hook OKF scenario: a
  session started in one fixture repo reads a KB in a sibling fixture folder. The scenario stand
  installs the bundled hook, so every scenario covers FR-15 / FR-16. `npm test` in `hook/` builds
  the hook first and runs the algorithm tests that need shared-package code against the build
  output; `hook/scripts/run-tests.js` and the hook test entry of `repo-health-checks.json` change
  accordingly.

## Open Questions

- Once the hook is bundled, should this task also replace the hook's hand-kept plain-JS copies of
  shared packages — `binary-stub.js` → `@loghub/binary-stub` (keeping the hook-only
  `stripNdjsonBinary`), `tool-wrap-names.js` → `@loghub/tool-monitor`, the
  `computeLocalSessionCost` math → `@loghub/pricing` — with the package READMEs,
  `docs/knowledgebase/repo-local-packages.md` and the CLAUDE.md "Shared packages" paragraph
  updated, or leave them for a named follow-up task?
- When an external KB is edited during the session and its id changes every turn, should full
  re-sends of a changed bundle be throttled (e.g. at most once per 10 minutes and always at Stop /
  SessionEnd, refs in between), or should every turn rebind? What worst-case write volume per
  session is acceptable?
- Should full `okf-external-snapshot` lines be stripped from the artisyn body before it is stored in
  `logs.body` (export rebuilding them from the snapshot rows), or is up to 10 MB of duplicated
  snapshot JSON per session in the artisyn log acceptable?
- Is a total cap on external snapshot bytes per session needed (e.g. 20 MB, the rest sent as
  `max-bytes` stubs), on top of loading only touched keys and only `path` / `size` (FR-8), to bound
  server memory on small installs?

**Owner answers (2026-12-11)**

- Nested OKF indexes: walk up to the top of the base — the outermost OKF index is the external root
  (FR-2).
- Only the session's repository sees external KB reads; the KB's own repository (even when
  registered in Log Hub) does not — Log Hub is session-centric.
- Triggers: every read the in-repo OKF extraction can detect, by the same mechanisms (FR-1).

## Common sense considerations

- Detection runs at upload time from transcript `tool_use` inputs, not in PostToolUse (no hot-path
  cost, no race on shared hook state).
- Each external bundle is its own content-addressed snapshot on a new additive line type
  (`okf-external-snapshot` / `-ref`, no `timestamp`); the `okf-snapshot` line, `schemaVersion`
  and id stay unchanged.
- An additive DB migration is allowed; orphan sweep, export / import, `loadSnapshotForNode` and the
  reference-snapshot query cover the external rows; each external body has the in-repo body cap.
- The hook re-sends every external bundle seen in the session on each root upload; the server
  binding is grow-only and the latest upload wins per bundle key.
- Bundle key = label = absolute bundle root (`/` separators), git or not. It is the access-row
  prefix `ext:<key>/`, the `bundle` filter value and the repository-tab grouping key.
- Access-row keys are built on the server from the bundle key and bundle-relative paths.
- Response shape is additive; exact field names are fixed in the plan; the client model changes in
  step.
- The over-limit bundle count shows in the summary line of both OKF tabs.
- The OKF facts route and task-context extraction are in scope ("everything else as for in-repo").
- File / byte caps apply per external bundle; an external bundle never nulls the in-repo snapshot; a
  bundle over a cap is left out whole with a warning naming the cap.
- `OKF_EXTERNAL_WALK_MAX_LEVELS` = 8, `OKF_EXTERNAL_BUNDLES_MAX` = 10.
- A recorded Write / Edit of an external `index.md` invalidates the folder cache for that folder and
  its ancestors.
- Access rows are rebuilt only when a new external bundle key is bound, never on content-only
  changes.
- The hash cache has one section per external bundle under one shared total cap, LRU section
  dropped first.
- Missing acceptance criteria (detection cache, cap overflow, home / drive root, branch-independent
  reference, large KB) are added.
- The hook detects reads with the server's own extraction code, bundled into the hook.
- Detection covers every transcript of the session tree; external lines ride on the root upload.
- "Outside the project root" = outside both the git repo root and the worktree root.
- Full/ref is carried by body line types only; `unknownOkfExternalSnapshotIds` echoes unknown refs;
  an id is marked known only when the response carries that field.
- Known external ids have their own list, `OKF_KNOWN_EXTERNAL_SNAPSHOTS_MAX` = 20.
- Full external bodies per upload ≤ `OKF_EXTERNAL_UPLOAD_BUDGET_BYTES` = 10 MB; the rest go as refs
  and are sent in full later.
- Left-out bundles travel as stub lines with an `omitted` reason; they are hidden in team views.
- Home / drive-root OKF index is skipped; the outermost OKF index strictly below it is the root.
- An OKF index containing the project root is never an external root; the project subtree is
  excluded from external walks; nested bound roots resolve by deepest root.
- The session repository root is the GH-236 anchor repo root.
- Repository-tab reference per external key = snapshot of the scoped root with the newest
  `startTime`, tie by earlier list item.
- A replaced external snapshot is deleted in the rebinding transaction when no binding points to it.
- External snapshot metadata (`bundle_key`, `label`, `taken_at`, file count) are plain indexed
  columns; at most one body per key is loaded per tab request.
- A folder access (Glob, Grep folder, `ls`) to an external path triggers the walk from that folder.
- The external root is the unit of snapshot, key, binding and limit; nested bundles live inside it.
- An unwalkable known root is sent as a ref to its last good id; a bound snapshot is never replaced
  by an empty or partial one.
- Slots go in first-detection order, never reordered; stub lines are capped plus a count.
- A server that does not return `unknownOkfExternalSnapshotIds` gets no full external bodies until
  a daily / version re-check.
- Bundle key is normalised lexically (msys → drive, upper-case drive, `/`, no trailing slash), no
  `realpath`; drive-letter keys compare case-insensitively.
- Server validates external lines; an invalid line is skipped and logged, the upload succeeds (FR-8a).
- Extraction loads bodies only for touched keys and only `path` / `size`.
- The extraction's path-producing stage moves into a new repo-local package; the server keeps
  root matching, byte split and pointers.
- Tree-sitter deps are build-time `devDependencies` pinned to the server / client versions.
- Hook `npm test` builds first and tests shared-package code through the build output.

## Notes

<!-- Append timestamped notes here as work progresses -->

**2026-12-12 — planning: owner decisions and PoCs** (the plan `impl-plan.md` is authoritative where
it differs from the FR text above)

- A snapshot line is metadata only (~255 B per file; a 1,000-file / 100 MB KB is ~0.25 MB of body),
  so the size machinery of FR-4 is dropped: no ref line, no `unknownOkfExternalSnapshotIds`, no
  upload budget, no `max-bytes` stub, no old-server tracking, no separate known-ids list. The hook
  sends the full `okf-external-snapshot` line on first sight in the session and on id change.
  Evidence: `research/snapshot-size-check.md`.
- Open questions answered: hand-kept hook copies of shared packages are replaced in this task; no
  throttling; lines stay in `logs.body`; no per-session byte cap.
- PoC `docs/pocs/2026-12-12-0046-hook-esbuild-bundle/`: esbuild bundles every hook entry with
  tree-sitter and the server's OKF extraction into self-contained CJS (no `node_modules`), hot-path
  start-up is faster than 4.3.x; the upload path needs `--no-wasm-tier-up` /
  `--no-wasm-dynamic-tiering` set via `v8.setFlagsFromString`, or process exit takes 0.3–1.3 s.
- PoC `docs/pocs/2026-12-12-0047-okf-external-walk/`: the FR-2 walk-up costs < 1 ms per check; the
  git-root stop must come from the `.git` entry seen during the walk; `git check-ignore` must run in
  the external repo with relative paths; a home folder under git would otherwise leak as the KB's
  repo. Also confirmed a pre-existing bug: the in-repo file cap is checked before `git check-ignore`.
- Path shapes of real external reads: `research/transcript-path-shapes.md`.

**2026-12-12 — implementation: hook 5.0.0 bundled build, start-up time (FR-17)**

Measured on Windows, Node v26.15.0: each entry run with `--self-check` (loads the whole module graph
and exits), 20 round-robin runs after 3 discarded warm-up rounds, wall time in ms. 4.3.1 = the
sources of the last 4.3.1 commit; 5.0.0 = `hook/build/` (send-logs-hook.js carries the lazy
tree-sitter runtime but loads no WASM).

| Entry (event) | 4.3.1 median / p90 | 5.0.0 median / p90 | Median change |
|---|---|---|---|
| `lifecycle-hook.js` (PostToolUse, SessionStart) | 46.3 / 58.7 | 44.2 / 45.8 | −4.6 % |
| `send-logs-hook.js` (Stop, SessionEnd) | 57.4 / 71.2 | 50.9 / 74.4 | −11.4 % |
| `post-turn-analysis-hook.js` (Stop) | 41.6 / 46.6 | 39.3 / 43.8 | −5.6 % |
| `telemetry-hook.js` (UserPromptSubmit) | 51.1 / 61.6 | 47.2 / 51.1 | −7.6 % |

All within the 20 % bound (all faster). Plugin tarball: 809 KiB gzip (20 files, 4.5 MiB raw) vs
~377 KiB for 4.3.1.

**2026-12-12 — implementation: visual check of the OKF tabs against the wireframes**

Checked on the dev scenario stand (`@S-REPO-16` step 15 data, 1280 px wide), personal and team views,
against `wireframes/session-okf-tab-external.svg`, `repo-okf-tab-external.svg` and
`okf-kb-folder-select-external.svg` (screenshots kept locally in gitignored `tmp/visual/okf-external/`):
summary chip "N external KBs", Versions rows with the "external · <key>" chip, the reference snapshot
time and the "not tracked in git" chip, Hot files as chip + path in the bundle, Explorer roots after the
in-repo ones, the KB folder select label "KB folder (N in this repo · M external)" with the "In this
repo" / "External" groups, and the team view with no trace of the gitignored KB all match. One defect
found and fixed: in the narrow repository-tab Explorer the external root chip of a gitignored KB shrank
under its "external ·" lead and the "not tracked in git" chip overlapped it and the Files column; the
chip now clips, keeps a minimum width there, and the not-in-git chip truncates (full text in its title).
Step 15 of `@S-REPO-16` now also exercises the KB folder select groups and filtering by an external key.
