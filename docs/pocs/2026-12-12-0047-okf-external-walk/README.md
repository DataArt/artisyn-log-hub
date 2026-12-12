---
type: "PoC"
title: "External OKF KBs: Walk-up, Large-KB Cost, Git Edge Cases and Key Normalisation"
description: "Measures the cost of a 1000-file / 100 MB and a 20000-file external OKF KB with the hook's own snapshot code, prototypes the FR-2 walk-up and the FR-5 key normaliser, and records what real git does for a home under git, a linked worktree, a foreign repo's .gitignore and dubious ownership."
---

# PoC: external OKF KBs (walk-up, large-KB cost, git edge cases, key normalisation)

**Task:** [2026-12-11-okf-external-kb-bundles](../../tasks/todo/2026-12-11-okf-external-kb-bundles/requirements.md)
(FR-2 to FR-6, NFR "Large external KBs").

## Questions

1. **Large KB cost.** For an external OKF KB of 1000 files / ~100 MB and one of 20000 files (the
   `OKF_SNAPSHOT_MAX_FILES` boundary): detection walk, `git check-ignore`, first hashing (empty hash
   cache), second run with a warm hash cache (should be stat-only), and the snapshot body raw /
   gzip / zstd. How does the FR-4 10 MB per-upload budget relate to the 64 MB public-mode
   `LOGS_MAX_BODY_MB`, and is the budget about raw or compressed bytes?
2. **Walk-up prototype (FR-2).** Does an "outermost OKF index, stop at git root / home / fs root /
   8 levels, never a folder containing the project root" walk pick the right root, and what does it
   cost per check?
3. **Git edge cases.** (a) a plain folder under a parent repo (home under git); (b) a linked
   worktree; (c) `git check-ignore --stdin -z` in a foreign repo; (d) a repo owned by another user.
4. **Key normalisation (FR-5).** What a lexical normaliser gives for drive, msys, POSIX and UNC
   spellings, and what `server/src/logs/change-surface/path-normalise.ts` already provides.

## How to run

From this folder, Node.js 22.18+ (24/26 recommended: zstd in `node:zlib`, `.ts` type stripping for
question 4), real `git` on `PATH`. No dependencies; the hook and server modules are only `require`d.

```sh
node gen-fixtures.js      # ~5 s: big (1000 × 100 KiB) and many (20000 small) KB repos
node measure-large.js     # question 1
node walk-up.js           # question 2 (exit 1 if a case fails)
node git-edges.js         # question 3
node normalise-key.js     # question 4
```

Fixture trees are generated under `<repo>/tmp/okf-external-walk-fixtures/` (gitignored, and
excluded from the hook's in-repo OKF walk by `OKF_DEFAULT_EXCLUDE` = `tmp/**`); the scripts refuse
to write anywhere else and never delete outside that folder. Delete it by hand when done.
`results/*.json` (ignored) holds the last run with machine paths replaced by `<repo>` / `<home>`.

## Result

Measured on Windows 11, Node 26, git 2.56 (Windows build), NTFS, OS page cache warm (the fixtures
were just written, so "cold" below means an empty **hook** hash cache, not a cold disk).

### 1. Large KB cost

| | 1000 files / 97.7 MiB (2 bundles, 100 gitignored) | 20000 files / 12.8 MiB (1 bundle) |
|---|---|---|
| `detectOkfBundles` walk of the external root | 3.0 ms (2nd: 1.8 ms) | 30 ms |
| one `git check-ignore --stdin -z`, cwd = external root | 33 ms (exit 0, 100 ignored) | 61 ms (exit 1) |
| `buildOkfSnapshot` without hash cache | 151 ms (1002 reads) | 796 ms (20000 reads) |
| `buildOkfSnapshot`, empty hash cache ("first hashing") | 164 ms (1002 reads + 1002 stats) | 1087 ms |
| `buildOkfSnapshot`, warm hash cache | **52 ms, 0 `.md` reads**, 1002 stats | **466 ms, 0 `.md` reads**, 20000 stats |
| snapshot id cold = warm | yes | yes |
| hash-cache size in `okf-state.json` | 323 KiB | **6.44 MiB** |
| body raw (with v0.3 `meta`) | 242 KiB (247 B/file) | **4.86 MiB** (255 B/file) |
| body gzip (default level) / zstd-3 | 41.7 KiB / 44.7 KiB | 819 KiB / 832 KiB |
| body raw without `meta` | 158 KiB | 3.22 MiB |

- The body never holds file content, only path + size + hash + meta (~250 B per file), so 100 MB
  of text costs ~0.24 MiB of body; **the file count, not the text volume, drives the body**. At
  20000 files (the cap) the body is 4.9 MiB raw; the 10 MiB `OKF_SNAPSHOT_MAX_BYTES` would only
  be reached at ~41 000 files of this path length, or with paths ~2× longer. `OKF_SNAPSHOT_MAX_FILES`
  binds first; the 8 MiB meta guard (rule 9a) never fires for a capped bundle with normal paths.
- The warm run is stat-only as designed, but it is not free: 20000 stats + parsing a 6.4 MiB
  `okf-state.json` ≈ 0.47 s. Ten external sections share one cache file, so the shared entry cap
  of FR-4 also bounds the size of `okf-state.json`, which is rewritten as a whole: an entry cap of
  ~20000–40000 total keeps it at 6–13 MiB.
- A file modified less than 2 s before the build is hashed but not cached
  (`OKF_HASH_CACHE_MIN_AGE_MS`): one run right after generating saw 793 re-reads on the warm pass.
- **Raw vs compressed:** `LOGS_MAX_BODY_MB` counts **inflated** bytes (`logs-body-limit.ts`), so
  compression does not buy room: 64 MiB holds at most **6** full 10 MiB bodies (38 if it counted
  compressed bytes). But every body over `CHUNK_SIZE_BYTES` (900 KiB) is sent chunked, each chunk a
  separate request of ≤ 900 KiB on the wire, inflated per chunk, so the 64 MiB limit applies per
  chunk, not per upload (no total-size check on a chunked upload was found). A 10 MiB raw body is
  ~1.6 MiB gzip / zstd = 2 chunk requests. So the 10 MB per-upload budget should be stated in
  **raw (serialised) bytes** — that is what `OKF_SNAPSHOT_MAX_BYTES` checks on the server and what
  the server holds in memory — while the wire cost is ~1/6 of it.

### 2. Walk-up prototype (`walk-up.js`)

One `readdirSync` per folder (finds `index.md` in any case **and** `.git`, no git spawn) plus one
8192-byte head read only where an `index.md` exists, tested with the hook's `hasOkfFrontMatter`.

| Case | Root found | Stop | Folders / readdirs / head reads | Time |
|---|---|---|---|---|
| deep file, non-OKF `index.md` on the way | `notes/kb` | home | 5 / 5 / 2 | 0.86 ms |
| nested base (`area/INDEX.md` under `kb`) | `notes/kb` (outermost) | home | 3 / 1 / 1 (2 cache hits) | 0.39 ms |
| sibling git repo under an OKF folder | `sibling/docs/kb` | git root | 4 / 4 / 1 | 0.31 ms |
| OKF index at the git root itself | the repo root | git root | 2 / 2 / 1 | 0.23 ms |
| plain non-git folder | `plain-kb` | home | 2 / 2 / 1 | 0.18 ms |
| OKF folder that contains the project root | inner `work/kb` | contains project root | 1 / 1 / 1 | 0.13 ms |
| no OKF index (OKF index at home skipped) | none | home | 2 / 2 / 0 | 0.10 ms |
| OKF index 10 levels up | none | max levels (9 folders) | 9 / 9 / 0 | 0.39 ms |

All 8 cases pass. A second trigger in a checked folder: 0 readdirs, 0 reads (5 cache hits). A cold
walk averages **0.22 ms**; one `git rev-parse --show-toplevel` spawn costs **35–55 ms**, so the
"file's git root" stop should come from the `.git` entry seen by the same `readdir`, not from git.

### 3. Git edge cases (`git-edges.js`, real git)

a) **Home under git.** From `<home>/notes/kb` of a home that is a repo:
`rev-parse --show-toplevel` → `<home>` (exit 0); `check-ignore` → only `secret/private.md` (exit 0),
so the untracked, not-ignored `index.md` and `untracked.md` look **tracked** to a check-ignore
test; `ls-files -z --cached -- .` → only `tracked.md`. A plain folder under another repo (here this
repo's gitignored `tmp/`) gets that outer repo as its top level and every file reported ignored.
With `GIT_CEILING_DIRECTORIES=<parent of the folder>` both commands exit **128** `fatal: not a git
repository`; a ceiling *above* the home repo does not hide it, a ceiling *at* the home does.

b) **Linked worktree.** From the worktree: `--show-toplevel` → the worktree folder,
`--git-common-dir` → `<main>/.git` (absolute), `--git-dir` → `<main>/.git/worktrees/<name>`; from
the main checkout `--git-common-dir` → `.git` (relative). The hook's `getGitRoot(worktree)` → the
main checkout. A file in the main checkout's KB is inside roots = {main, worktree}: **true**.

c) **Foreign repo `.gitignore`.** cwd = foreign repo, repo-relative paths → its `private/` rule
applies (exit 0, `docs/kb/private/p.md`); cwd = the external bundle root with **bundle-relative**
paths → same answer (`private/p.md`), output relative to cwd; absolute paths with cwd = bundle root
also work (echoed absolute). cwd = the **session** repo with absolute foreign paths → exit **128**
`fatal: '…' is outside repository at '<session repo>'` — the whole batch fails, so the check must
run per external root with cwd inside that root.

d) **Dubious ownership** (simulated per process with `GIT_TEST_ASSUME_DIFFERENT_OWNER=1`; global
config untouched): `rev-parse`, `check-ignore` and `ls-files` all exit **128** with
`fatal: detected dubious ownership in repository at '…'` plus a `git config --global --add
safe.directory …` hint. `git -c safe.directory=* …` per command overrides it (exit 0) — the hook
must **not** do that (it would read a repo the user did not trust); exit 128 → fail closed.

### 4. Key normalisation (`normalise-key.js`)

| Input | Key (hook on Windows) | Key (hook on POSIX) |
|---|---|---|
| `d:\work\kb`, `D:/work/kb/`, `d:\work\kb\..\kb\.\`, `\\?\D:\work\kb` | `D:/work/kb` | `D:/work/kb` |
| `/d/work/kb`, `/D/work/kb/`, `/cygdrive/d/work/kb` | `D:/work/kb` | unchanged (`/d/work/kb` …) |
| `C:\local-kb` | `C:/local-kb` | `C:/local-kb` |
| `/home/u/kb`, `/home/u/kb/../kb/` | `/home/u/kb` | `/home/u/kb` |
| `/mnt/d/work/kb` (WSL) | unchanged | unchanged |
| `\\server\share\kb`, `//server/share/kb/`, `\\?\UNC\server\share\kb` | `//server/share/kb` | `//server/share/kb` |
| `\\server`, `C:kb`, `~/kb`, `docs/kb`, `""` | null | null |
| `C:`, `/d` (Windows) | `C:/`, `D:/` (a drive root — never a valid key, FR-2) | |

Server reuse: `path-normalise.ts` exports `resolveRepoPath`, `usableRepoRoots`,
`stripRepoRootPreservingCase`, `collapseRepoRelative`, …; `msysToWindows` and `collapseDots` are
module-private. `resolveRepoPath(access, [key])` already works as the FR-9 external matcher for
drive / msys / POSIX keys (`d:\work\kb\sub\a.md` and `/d/work/kb/sub/a.md` → `sub/a.md`,
`D:/work/kb2/a.md` → null, `D:/work/kb/../other/a.md` → null, the root itself → `''`), but returns
**null for every UNC path**: `collapseDots` drops the leading `//`, so `//server/share/kb/a.md`
becomes `/server/share/kb/a.md` and no longer matches the key. It also matches POSIX paths
case-insensitively (`/home/U/kb/a.md` → `a.md`), as it does for repo roots today.

### Findings outside the four questions

- **A big folder of OKF files inside the repo kills the in-repo snapshot, even when gitignored.**
  `buildOkfSnapshot` checks `OKF_SNAPSHOT_MAX_FILES` on the walk result **before** `git
  check-ignore`, and the walk skips only `.git`, `node_modules`, `tmp/**` and `okf.exclude` — it
  enters gitignored folders and nested git repos. A first run of this PoC generated its fixture
  repos inside the PoC folder (gitignored); their OKF `index.md` files became in-repo bundles and
  pushed this repo past 20000 files, so the dogfooded hook logged "no snapshot sent". The external
  design must not copy this order: count and cap per external root, and keep the in-repo cap from
  being hit by ignored trees (for example skip gitignored folders or nested repos in the walk, or
  apply the cap to non-ignored files).

### Design recommendations

1. FR-2 walk: one `readdir` per folder; take the git-root stop from a `.git` entry (dir **or**
   file — worktrees and submodules use a file), not from a git spawn; cache per folder; stop before
   testing home / fs root.
2. "Folder is in a git repo of its own": after the walk, run git with cwd = the external root and
   `GIT_CEILING_DIRECTORIES` = the parent of the home folder **and** treat a top level equal to the
   home folder or a drive / fs root as "no repo of its own" (a dotfiles home repo is not the KB's
   repo). Also treat a top level that contains the session project root as "not its own".
   Then decide team visibility (FR-12) by **tracked** status — `git ls-files -z --cached -- .`
   from the external root — not by "not ignored": check-ignore shows untracked files as public.
   Exit code ≠ 0 (not a repo, 128 dubious ownership, timeout) → fail closed (all private).
3. FR-4 `check-ignore` / `ls-files`: one call per external root, cwd = that root, bundle-relative
   paths (`--stdin -z`); never batch foreign paths through the session repo (exit 128 for all).
4. Worktree: roots = {`getGitRoot(cwd)` (main checkout via `--git-common-dir`), `--show-toplevel`}
   already covers "main checkout KB is in-repo".
5. Budget: define `OKF_EXTERNAL_UPLOAD_BUDGET_BYTES` on raw serialised bytes; at ~250 B/file even
   10 capped bundles total ≤ ~50 MiB raw, ~8 MiB on the wire, spread over ~10 chunk requests.
   Cap the shared hash cache by entries (it costs ~330 B/file in `okf-state.json`).
6. FR-5 key: use the normaliser above (msys rewrite only when the hook runs on Windows; keep UNC
   `//`; reject relative / drive-relative). On the server, export a shared absolute-path
   normaliser (move `msysToWindows` / `collapseDots` into a package such as the planned
   `@loghub/okf-access`) and fix the UNC case before using `resolveRepoPath` for external roots.
