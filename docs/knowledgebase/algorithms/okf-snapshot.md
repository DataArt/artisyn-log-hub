---
type: "Algorithm"
title: "OKF snapshot: KB bundle detection, ignored flags and the snapshot id"
description: "The OKF tabs judge KB use \"as of session start\": which bundles (knowledge bases) the repository had, which files each held, how big they were and which were gitignored (private, never shown in a team view). The hook builds that picture — the `okf-snapshot` line — at upload time."
tags: [algorithm]
generated: { by: "ai:claude", at: "2026-12-12T18:00:00+04:00" }
reviewed: no
reviewer: none
---

# OKF snapshot: KB bundle detection, ignored flags and the snapshot id

## Purpose

The OKF tabs judge KB use "as of session start": which bundles (knowledge bases) the repository
had, which files each held, how big they were and which were gitignored (private, never shown in a
team view). The hook builds that picture — the `okf-snapshot` line — at upload time. Two things
decide what the server gets: **which** folders count as bundles and which `.md` files belong to
them, and the **content-only** id that lets the hook send the full body once per distinct KB state
and a cheap `okf-snapshot-ref` line on every other upload. A wrong detection shows the wrong KB or
leaks a private one; a wrong id either resends the body every upload or never resends it after a
real change.

## Code

- Implementation: `hook/.claude/telemetry_tool/okf-snapshot.js` — `buildOkfSnapshot({projectRoot,
  config, log, workDir})`, `detectOkfBundles`, `hasOkfFrontMatter`, `parseOkfFrontMatter`,
  `globToRegExp`, `computeOkfSnapshotId`, `buildOkfSnapshotRef`; constants
  `OKF_SNAPSHOT_SCHEMA_VERSION` = 1, `OKF_SNAPSHOT_MAX_FILES` = 20000,
  `OKF_FRONT_MATTER_READ_BYTES` = 8192 (512 before hook 3.1.0), `OKF_META_VALUE_MAX_CHARS` = 200,
  `OKF_SNAPSHOT_META_BUDGET_BYTES` = 8 MiB, `OKF_CHECK_IGNORE_TIMEOUT_MS` = 5000,
  `OKF_DETECTION_BUDGET_MS` = 300, `OKF_DEFAULT_EXCLUDE` = `["tmp/**"]`.
- `hook/.claude/telemetry_tool/git-context.js` — `gitWithInput(args, cwd, input, timeoutMs)`
  (`execFileSync` with stdin, never throws, returns `{status, stdout}`).
- `hook/.claude/telemetry_tool/okf-state.js` — `okf-state.json`: known ids
  (`OKF_KNOWN_SNAPSHOTS_MAX` = 20, `OKF_STATE_VERSION` = 1) and the content-hash cache.
- `hook/.claude/telemetry_tool/env-context.js` — the `okf` config key (`{ exclude: string[] }`).
- Delivery: `send-logs-hook.js` `getOkfPrefix()` (see [../okf-usage.md](../okf-usage.md)).
- External KB roots (hook 5.0.0+, rules 11–24): `hook/.claude/telemetry_tool/okf-external.js` —
  `createOkfExternalRun` (scan / `linesFor` / `commit`), `walkUpForOkfRoot`, `registerRoot`;
  constants `OKF_EXTERNAL_BUNDLES_MAX` = 10, `OKF_EXTERNAL_STUBS_MAX` = 50,
  `OKF_EXTERNAL_WALK_MAX_LEVELS` = 8, `OKF_EXTERNAL_FOLDER_CACHE_MAX` = 2000. Snapshot of a root:
  `okf-snapshot.js` `buildOkfExternalSnapshot`, `buildOkfExternalStub`,
  `computeOkfExternalSnapshotId`. State: `okf-state.js` `readExternalSession`,
  `writeExternalSessions`, per-root hash caches (`OKF_EXTERNAL_CACHE_DIR` = `okf-external-cache`,
  `OKF_EXTERNAL_STATE_TTL_MS` = 30 days, `OKF_EXTERNAL_SESSIONS_MAX` = 200). Key and access paths:
  `@loghub/okf-access` (`normaliseExternalKey`, `extractOkfAccessPaths`, `resolveRepoPath`) — the
  same code the server's extraction runs. Tree-sitter: `shell-parsers.js` (lazy).
- Twins: none. The server never recomputes the id; it only accepts `^[0-9a-f]{64}$`
  (`server/src/logs/okf/okf-snapshot.ts`, `OKF_SNAPSHOT_ID_RE`) and ignores an invalid one; it
  validates an external line's shape (`okf-external-snapshot.ts`, see
  [../okf-usage.md](../okf-usage.md)).
- Test: `hook/.claude/telemetry_tool/__tests__/okf-snapshot.algo.test.js` (`node --test`).

## Input and output

The line (DD-13); `size` is bytes on disk, `hash` the sha256 hex of the content, paths are
repo-relative with `/`, a bundle's `ignored` is its `index.md`'s flag. No `timestamp`.

```json
{ "type": "okf-snapshot", "okfSnapshotId": "<64 hex>", "schemaVersion": 1,
  "bundles": [ { "root": "docs/knowledgebase", "index": "docs/knowledgebase/index.md",
                 "ignored": false,
                 "files": [ { "path": "docs/knowledgebase/db-tables.md", "ignored": false,
                              "size": 12345, "hash": "<sha256 hex>" } ] } ] }
```

Hook 3.1.0+ (OKF v0.3) adds, all optional so the server accepts snapshots with and without them:
a bundle's `okfVersion`, `title`, `description` (strings, each only when present in its
`index.md`) and every file's `meta` =
`{ frontMatter, hasGenerated, hasTimestamp, type?, status?, superseded_by?, stale_after? }` — the
three booleans always, each scalar only when present (rule 3b).

Ref line: `{ "type": "okf-snapshot-ref", "okfSnapshotId": "<64 hex>" }`.

## Rules

**Detection** (`detectOkfBundles`, DD-15, DD-43):

1. The walk starts at the project (git) root and never enters a directory named `.git` or
   `node_modules` (at any depth), a symlinked directory (a symlinked file is read like a file), or
   a path matching an exclude glob. The globs are `OKF_DEFAULT_EXCLUDE` (`tmp/**`, always) plus
   `config.okf.exclude`, matched against the repo-relative path of every folder and file.
2. **Globs** (`globToRegExp`): `**` = any number of segments (`a/**` matches `a` itself and
   everything under it; `**/b` matches `b` at any depth), `*` = any characters inside one segment,
   `?` = one character; anything else is literal, a leading `./` or `/` and a trailing `/` are
   dropped. A glob without wildcards excludes exactly that path (a folder: everything under it).
3. A file named `index.md` (any case) roots a bundle when its first
   `OKF_FRONT_MATTER_READ_BYTES` = 8192 bytes (512 before hook 3.1.0), after an optional UTF-8 BOM
   and with `\r\n` read as `\n`, start with a `---` line and contain a line starting `okf_version`
   + optional spaces + `:` before the next `---` line (or the end of the 8192 bytes). The value
   does not matter (empty, `0.1`, `foo` all count). The bundle `root` is that index's folder
   (`''` for the repo root).

**Front-matter metadata** (hook 3.1.0+, OKF v0.3; `parseOkfFrontMatter(head)`):

3a. The head (the same first 8192 bytes) is parsed with a line scanner, no YAML library: drop a
    UTF-8 BOM, split lines, strip `\r`. Line 0 must trim to `---`, else the result is
    `{frontMatter: false, hasGenerated: false, hasTimestamp: false, fields: {}}`. The following
    lines are scanned until one trims to `---` (→ `frontMatter: true`); if the head ends first
    the block is **unclosed** and the same all-false result is returned (metadata ignored). A
    top-level key line matches `^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$` — an indented line is never
    a key; the first occurrence of a key wins. A `generated` key sets `hasGenerated`, a
    `timestamp` key `hasTimestamp`. The whitelisted keys `okf_version`, `title`, `description`,
    `type`, `status`, `superseded_by`, `stale_after` keep a normalised scalar in `fields`: trim;
    a value starting with `"` or `'` with a matching closing quote → the inner text (the rest of
    the line ignored, a `#` inside kept); otherwise cut at the first whitespace-preceded `#` and
    trim; `''`, `null`, `~`, `|`, `|-`, `>`, `>-` (and an empty quoted string) → absent; an
    unquoted value starting with `"` / `'` (no closing quote), `[` or `{` (a flow sequence or
    mapping, e.g. a broken `title: [unclosed`) is not a scalar → absent; cap at
    `OKF_META_VALUE_MAX_CHARS` = 200 characters.
3b. A bundle's `okfVersion` / `title` / `description` are its root `index.md`'s `okf_version` /
    `title` / `description` fields. Every file of a bundle (its `index.md` included) gets `meta`
    from its own head: the three booleans plus `type`, `status`, `superseded_by`, `stale_after`
    when present — values exactly as written (case kept, `superseded_by` not resolved; the
    server interprets them, see [okf-metadata](okf-metadata.md)). `title` never goes into a
    file's `meta`.
4. Every `.md` file (any case) found by the walk belongs to the **deepest** bundle root containing
   it; files under no root are dropped. A nested `index.md` without `okf_version` is an ordinary
   file of its parent bundle. Links inside an index are never followed, so nothing outside the
   walk is ever read.
5. Bundles are sorted by `root`, files by `path` (plain code-unit order).
6. More than `OKF_SNAPSHOT_MAX_FILES` = 20000 files in all bundles → no snapshot (logged).

**Ignored flags** (DD-16):

7. One `git check-ignore --stdin -z` over all found file paths (`OKF_CHECK_IGNORE_TIMEOUT_MS` =
   5000). Exit 0 → the listed paths are ignored; exit 1 → none is ignored; any other outcome (not
   a git repo, git missing, timeout) → **every** file is ignored (fail closed: a private file must
   never reach a team view). A bundle's `ignored` = its `index.md`'s flag.

**Content and id** (DD-14):

8. Each file is read once: `size` = bytes, `hash` = sha256 hex of the content, `meta` from the
   first 8192 bytes of the same buffer. With `workDir` the hash and `meta` are reused from
   `okf-state.json`'s cache when the file's `(mtimeMs, size)` is unchanged (files modified in the
   last 2 s are not cached); the cache never changes the result. A cache entry is
   `[mtimeMs, size, sha256, meta]`; a hit needs matching mtime and size, a string hash and an
   object `meta` with the three booleans. A legacy 3-element entry (hook < 3.1.0) is a miss: the
   file is re-read once and the cache is rewritten even when the tree key and entry count are
   unchanged. Older hooks read only elements 0..2, so a 4-element entry is still a hit for them;
   `OKF_STATE_VERSION` stays 1.
9. `okfSnapshotId = sha256Hex(JSON.stringify(canon))`, `canon` = the bundles sorted by `root`,
   each projected to `{root, index, ignored, files}` and then `okfVersion`, `title`,
   `description` appended in that order only when they are strings; its files sorted by `path`
   and projected to `{path, ignored, size, hash}` and then `meta` only when it is an object, its
   keys projected in the fixed order `frontMatter, hasGenerated, hasTimestamp, type, status,
   superseded_by, stale_after` (absent or wrongly typed keys omitted, unknown keys dropped).
   Nothing else enters the id — never an mtime — so the id is independent of input and key order
   and changes on any change of a file's content, path, size, ignored flag or metadata. A
   snapshot without the new fields has exactly the id it had before hook 3.1.0.

**Size guard** (hook 3.1.0+):

9a. When `Buffer.byteLength(JSON.stringify(snapshot))` exceeds `OKF_SNAPSHOT_META_BUDGET_BYTES`
    = 8 MiB, every bundle field of rule 3b and every file `meta` is stripped, the id recomputed
    (= the pre-3.1.0 id of rule 9) and one line is logged:
    `okf-snapshot: body with metadata is <n> bytes, over the <budget> budget — metadata dropped`.
    So a huge KB still fits the server's 10 MiB `OKF_SNAPSHOT_MAX_BYTES` instead of being
    rejected and resent on every upload (real KBs cost ~80 B of `meta` per file).
10. A repository without any bundle still gets a snapshot with `bundles: []`, so the server can
    tell "no KB" from "hook too old to say".

**Timing** (DD-18): detection runs only at upload (`send-logs-hook.js`), never at `SessionStart`.
Over `OKF_DETECTION_BUDGET_MS` = 300 ms it is logged (a measurement threshold, not a cut-off).
Measured on Windows: this repo (2 bundles, 84 files) ~55–60 ms with or without the cache; a
generated tree of 5 002 `.md` files in 2 bundles ~1.4 s without the cache (read + sha256 ≈
1.35 s of it) and ~0.14 s with a warm cache. Detection-only probes on this repo: the fs walk ~80
ms, `git check-ignore --stdin` ~70 ms; `git ls-files -o -i --exclude-standard` (~500 ms) is not
used.

**External KB roots** (hook 5.0.0+; plan of `2026-12-11-okf-external-kb-bundles`). The in-repo
rules 1–10 and the `okf-snapshot` line are unchanged — external roots never affect the in-repo
walk, line or id.

11. **Accesses.** At upload, before any file is sent, the hook reads the not yet scanned complete
    lines of every `claude` / `claude-subagent` transcript of the run (offset per transcript in
    the session's state; a transcript first seen starts at 0 for the current session and at the
    size the upload manifest last recorded for a backlog one, so lines uploaded by an older hook
    are not re-read) and runs each `tool_use` block through `extractOkfAccessPaths` with the
    line's `cwd` (Read, Edit / Write, Grep, Glob, Bash, PowerShell — the server's rules of
    [okf-access-extraction](okf-access-extraction.md) rules 3–5). A shell call whose command has
    no `/`, `\`, `.md` or `..` skips the parse; the tree-sitter parsers load only on the first
    shell call that needs them (a load failure skips shell calls only, logged). The accesses
    count for the transcript's **root** session.
12. **External.** An access is external when its path is an `.md` file (any case) or a folder and
    lies outside both the main checkout root (`getGitRoot`) and the worktree root
    (`git rev-parse --show-toplevel`). `~`, variable, UNC and unresolvable relative paths give no
    key and are ignored, as in-repo.
13. **Key** (`normaliseExternalKey`, FR-5, lexical, no `realpath`): `\` → `/`; a `\\?\` prefix
    dropped; on Windows a Git Bash `/d/…` becomes `D:/…` (on POSIX `/d/…` is a real folder and
    stays); upper-case drive letter; `.` / `..` and empty segments resolved; no trailing slash
    (a drive root stays `D:/`, the POSIX root `/`). `~`, relative, drive-relative (`D:x`) and UNC
    paths → `null`. Keys compare case-insensitively on Windows, as they are on POSIX.
14. **Walk-up** (`walkUpForOkfRoot`, FR-2) from the file's folder (or the accessed folder). Per
    folder, in this order: stop **before** it when it is the home folder (`home`), a drive or
    file-system root (`fs-root`), or a folder that contains a project root (`contains-project-
    root`); otherwise inspect it with **one directory listing**: an `index.md` entry (any case,
    file or symlink) whose first 8192 bytes pass rule 3 marks it OKF; a `.git` entry (folder or
    file) marks it a git root. An OKF folder becomes the current root (so the **outermost** OKF
    folder seen wins); a git root stops the walk **after** it (`git-root`) and is the KB's git
    root; after `OKF_EXTERNAL_WALK_MAX_LEVELS` = 8 parent steps the walk stops (`max-levels`). An
    unreadable folder is neither. No OKF folder → no root. The git root is never found by running
    git; with no `.git` on the walk the KB is "not in git".
15. **Folder cache.** Inspection results are cached per session (`[okf, git]` per folder, cap
    `OKF_EXTERNAL_FOLDER_CACHE_MAX` = 2000, oldest dropped first). A recorded Write / Edit of an
    external `index.md` drops that folder and all its ancestors from the cache.
16. **Tracking and containment** (`registerRoot`): a root inside a tracked one adds nothing; a
    root that contains tracked ones replaces the first of them **in its slot** (keeping its
    first-seen time) and removes the others — the inner bundle then travels as a nested bundle of
    the outer snapshot; otherwise it takes the next slot. Slots keep first-detection order and are
    never reordered. Up to `OKF_EXTERNAL_BUNDLES_MAX` + `OKF_EXTERNAL_STUBS_MAX` roots are tracked;
    later ones are only counted (distinct keys up to 1000, then a plain counter).
17. **Snapshot of a root** (`buildOkfExternalSnapshot`): rules 1–9 with the walk root = the key,
    never entering a project root; `tmp/**` and `okf.exclude` are matched relative to the KB's git
    root (the KB root when not in git). `git check-ignore` runs **once**, with `cwd` = the KB's git
    root and paths relative to it (a foreign absolute path through the session repo fails with
    exit 128); no git root, a git root that no longer holds `.git` or does not contain the key, or
    any git failure / timeout / "dubious ownership" → every file ignored (fail closed). The hash
    cache is the root's own file `okf-external-cache/<first 16 hex of sha256(key)>.json` (rule 8's
    entry shape), so an unchanged KB costs one `stat` per file and no reads.
18. **Line shape.** `{ type: 'okf-external-snapshot', schemaVersion: 1, okfExternalSnapshotId, key,
    takenAt, omitted?, droppedRoots?, bundles }`; every bundle has the absolute `root` (the
    outermost = `key`, nested OKF bases as their own bundles, deepest root owns a file as in rule
    4), `index` and `files[].path` relative to that bundle's root, `ignored` and the rule 3b fields.
    Field order fixed; no `timestamp`.
19. **Id** (`computeOkfExternalSnapshotId`): `sha256Hex(JSON.stringify([key, omitted ?? null,
    droppedRoots ?? 0, canon(bundles)]))` with rule 9's bundle canon. `takenAt` is not part of it,
    so an unchanged KB keeps its id.
20. **Size.** Over `OKF_SNAPSHOT_META_BUDGET_BYTES` the metadata is dropped as in rule 9a (logged
    `okf-external: <key>: body with metadata is …`); still over `OKF_SNAPSHOT_MAX_BYTES` → nothing
    is sent for the root (`not sent — body is …`).
21. **Stubs.** A root over `OKF_SNAPSHOT_MAX_FILES` files → stub `omitted: 'max-files'`; a tracked
    root past the first `OKF_EXTERNAL_BUNDLES_MAX` slots → stub `omitted: 'max-bundles'`; a stub
    has `bundles: []`. At most `OKF_EXTERNAL_STUBS_MAX` stubs per session; the number of roots past
    them (rule 16's dropped ones included) goes as `droppedRoots` on the **last** stub line only.
22. **Unwalkable.** A root that is gone, unreadable, whose `index.md` is no OKF index any more, or
    with no bundle left: nothing is sent for it this upload (`okf-external: <key>: not sent — …`);
    the server keeps the last bound snapshot.
23. **Sending.** Per session and root the state keeps `lastSentId`. A root's line is appended to
    that root session's `artisyn` body (current or backlog session) only when its id differs from
    `lastSentId` — first sight, or a content change; otherwise nothing. `lastSentId` is written
    only after that upload succeeded (`commit`). Accepted gap: a line the server accepted but did
    not bind is not resent while the KB is unchanged.
24. **Opt-out and timing.** `okf.external: false` skips rules 11–23 entirely. Scan + build time
    over `OKF_DETECTION_BUDGET_MS` = 300 ms is logged (`detection took N ms`), never cut. Any
    failure is logged and yields no external lines, never a failed upload. Sessions unused for 30
    days (and the oldest beyond 200) are pruned from the state, hash cache files unused for 30 days
    deleted.

## Edge cases

- Two bundles, files outside every bundle dropped: OS-01.
- A nested `index.md` without `okf_version` is a file of the parent bundle: OS-02; with
  `okf_version` it roots its own, deeper bundle: OS-03.
- `tmp/` excluded by default: OS-04; `okf.exclude` drops a bundle and the default still applies:
  OS-05.
- A link from an index to `../private_kb` outside the repository is not followed: OS-06.
- Front matter not at the start, `okf_version` after the closing `---` and under
  `node_modules`; a BOM and CRLF accepted; `okf_version` past byte 512 detected: OS-07.
- A 1 KB `description` before `okf_version` detected, `description` capped at 200: OS-15;
  `okf_version` past byte 8192 not detected: OS-16.
- `okf_version` empty, `0.1`, quoted `"0.2"`, `0.3`, numeric, unknown with a comment, and a
  malformed-YAML head — all detected, bundle fields as parsed: OS-17.
- File `meta` of an article with all keys, no front matter, a v0.1 `timestamp`, an unclosed
  block and the index: OS-18.
- Quoted / single-quoted / commented values: OS-19; empty, `null`, `~`, block scalars, `""`:
  OS-20; flow `[…]` / `{…}` values and an unclosed quote absent: OS-31; 200-char cap: OS-21; unclosed block: OS-22; BOM + CRLF: OS-23; `generated` /
  `timestamp` booleans, first key wins, non-whitelisted key: OS-24; indented (nested) keys are
  not top-level: OS-25; no front matter: OS-26.
- Legacy id kept without the new fields: OS-27; a bundle `title` changes the id: OS-28; file
  `meta` changes it: OS-29; `meta` key order and unknown keys do not: OS-30.
- The 3-element → 4-element cache upgrade is checked by scenario `s-hook-09` (the table has no
  `workDir` input); the size guard (rule 9a) by code review only — a > 8 MiB fixture is not worth
  a row.
- Gitignored file and gitignored bundle flagged: OS-08; not a git repository → everything
  ignored: OS-09.
- No bundle → `bundles: []`: OS-10.
- Id stable under an mtime-only change: OS-11; changes on content: OS-12; changes on an ignored
  flag: OS-13; independent of bundle and file order (an extra field ignored): OS-14.
- External walk-up (rule 14): a deep file, no git, stop at the file-system root: OS-32; nested
  OKF bases (outermost wins) and the git-root stop: OS-33; a non-OKF `index.md` above the KB, on
  disk: OS-34; `INDEX.md` in another case and a `.git` file, on disk: OS-35; the home folder never
  tested: OS-36; a drive root never tested: OS-37; a folder containing the project root never
  tested: OS-38; the 8-level cap: OS-39.
- External key (rule 13): Windows, `.` / `..`, drive root, Git Bash with and without `msys`:
  OS-40; POSIX, empty segments, the POSIX root, `\\?\`: OS-41; `~`, relative, drive-relative, UNC
  and empty → no key: OS-42.
- External line (rules 17–19, 21): a sibling KB in its own git repo with a nested bundle and a
  gitignored file, field order, the id independent of `takenAt`, the in-repo id unchanged by the
  sibling KB: OS-43; a plain folder not in git → everything ignored: OS-44; a `max-bundles` stub
  with `droppedRoots` in its id: OS-45.
- The hook's detection of the external paths of
  [okf-access-extraction](okf-access-extraction.md) OA-46 to OA-50 equals the server's `ext:` keys
  (run by this doc's test, see that doc's Examples).

## Examples

Five `kind`s. In `detect` and `compare` rows a `tree` maps a path to file content; it is written
under a fresh temporary directory `<tmp>/repo` used as `projectRoot` (a key starting `../` lands
beside it, outside the repository). Unless the row says `"git": false`, `git init` runs in
`<tmp>/repo` first; with `"git": false` the temporary directory must not be inside any git
repository.

- **`detect`**: `buildOkfSnapshot({projectRoot, config: input.config})`. `expected.bundles` lists
  each bundle as `{root, index, files}` with `files` the paths in order; `expected.ignored` is the
  list of file paths flagged `ignored: true` (bundle order, then file order);
  `expected.ignoredBundles` the roots of bundles flagged `ignored: true`. Optional
  `expected.bundleFields` maps a root to its `{okfVersion?, title?, description?}`, compared
  exactly (a key not listed must be absent); optional `expected.fileMeta` maps a file path to a
  subset of its `meta`, where a `null` value means "this key is absent".
- **`compare`**: `{before, after}`, each a `{tree, mtimeOverride?}` written to its own directory
  (`mtimeOverride` re-stamps a file's mtime, in ms, after writing). `expected.sameId` says whether
  the two `okfSnapshotId`s are equal.
- **`order`**: `computeOkfSnapshotId(input.bundles)` and the same call on the bundles in reverse
  order, each with its files reversed. `expected.sameId` compares the two; `expected.id` is the id
  of the first call.
- **`meta`**: `parseOkfFrontMatter(input.head)`; every key listed in `expected`
  (`frontMatter`, `hasGenerated`, `hasTimestamp`, `fields`) is compared exactly.
- **`id`**: `computeOkfSnapshotId(input.bundles)`; `expected.id` is the id it must equal,
  `expected.differsFrom` an id it must not equal (either or both).

Four more kinds for external roots. A `<base>` in a row's strings is the normalised key of the
row's temporary folder.

- **`walk`** (rule 14): `walkUpForOkfRoot(input.start, {projectRoots, home})`; `expected` is
  `{root, gitRoot, stop}`. With `input.folders` the folder results are given as keys →
  `[okf, git]` (a folder not listed is `[0, 0]`); with `input.tree` the tree is written under a
  fresh `<base>` (no `git init`; a `.git` key writes a `.git` file) and inspected from disk.
- **`key`** (rule 13): `normaliseExternalKey(path, {msys})` for each `[path, msys]` of
  `input.cases`; `expected.keys` lists the results (`null` = no key).
- **`external`** (rules 17–19): the tree is written as for `detect` (KB files under `../kb/…`);
  `input.kbGit` runs `git init` in the KB folder, which is then its git root (otherwise there is
  none); `buildOkfExternalSnapshot({key: input.root, gitRoot, skipDirs: [projectRoot]})`.
  `expected.fields` is the line's key order, `expected.bundles` / `ignored` / `ignoredBundles` as
  for `detect` (absolute roots, paths relative to each bundle root); `expected.sameIdLater`
  compares the id with a rebuild one day later; `expected.inRepoSameId` compares the in-repo id of
  the tree with and without the `../` files.
- **`stub`** (rule 21): `buildOkfExternalStub(key, omitted, droppedRoots)`; `expected.fields`,
  `expected.bundles`, and `expected.differsWithoutDropped` (the id differs from the stub without
  `droppedRoots`).

Rows (45): [`docs/algorithm-examples/okf-snapshot.json`](../../algorithm-examples/okf-snapshot.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Files assigned to the shallowest instead of the deepest root -> OS-03.
- A nested index without `okf_version` treated as a bundle -> OS-02.
- `tmp/**` not applied, or replaced by the user's list -> OS-04, OS-05.
- The front-matter check scanning the whole file or past the closing `---` -> OS-07 (`b`), OS-16;
  BOM or CRLF not handled -> OS-07 (`c` missing); `node_modules` entered -> OS-07.
- Index links followed -> OS-06.
- `git check-ignore` failure read as "nothing ignored" (fail open) -> OS-09; exit 0 output not
  applied -> OS-08.
- mtime in the id -> OS-11; size-only instead of content hash -> OS-12; `ignored` left out of the
  canon -> OS-13; canon not sorted, or extra fields kept -> OS-14.
- No snapshot when there is no bundle -> OS-10.
- The old 512-byte window kept -> OS-07 (`d`), OS-15; the whole file scanned -> OS-16.
- Quotes not stripped, or a `#` inside quotes cut -> OS-17, OS-19; empty / block markers kept
  as values -> OS-20; no 200-char cap -> OS-15, OS-21; an unclosed block parsed -> OS-18 (`d`),
  OS-22; indented keys treated as top-level -> OS-25; the last duplicate key winning -> OS-24.
- New fields always in the canon (even when absent), breaking the legacy id -> OS-27; meta or
  bundle fields left out of the canon -> OS-28, OS-29; meta keys in input order or unknown keys
  kept -> OS-30.
- The innermost instead of the outermost OKF folder kept -> OS-33, OS-34; the walk going on past
  a `.git` -> OS-33, OS-35; a `.git` file not counted -> OS-35; `index.md` matched case-sensitively
  -> OS-35; home, drive root or the project root's parent tested -> OS-36, OS-37, OS-38; no level
  cap, or off by one -> OS-39.
- `/d/…` always (or never) read as a drive -> OS-40; a trailing slash kept -> OS-40, OS-41;
  `~` / relative / UNC paths keyed -> OS-42.
- `takenAt` in the id -> OS-43 (`sameIdLater`); `check-ignore` run in the session repo or with
  absolute paths -> OS-43 (`private.md` not ignored); not-in-git read as "nothing ignored" ->
  OS-44; `droppedRoots` left out of the id -> OS-45.

## Where the result is visible

- Session pane → **OKF** tab: bundle cards (tracked / gitignored chip, file count), the "not in
  KB at start" chip, the "No KB snapshot for this session" banner when absent.
- Repository → **OKF** tab: bundle select, KB FILES and NOT READ tiles, the not-read list, the
  "No longer in KB" group, the team view's hiding of ignored files.
- API: `POST /api/v2/logs` `okfSnapshotId` / `okfSnapshotFull` and `unknownOkfSnapshotId`;
  `okf_snapshots.body`.
- Hook 5.0.0+ external roots (rules 11–24): the "N external KBs" chip and the external Versions
  rows of both OKF tabs; `okf_external_snapshots.body` / `session_okf_external_bundles`; `hook.log`
  lines `okf-external: …`.
- Hook 3.1.0+ metadata: bundle card title / description / "OKF x.y" chip, the deprecated,
  past-`stale_after` and can-improve chips (derived on the server, see
  [okf-metadata](okf-metadata.md)).
