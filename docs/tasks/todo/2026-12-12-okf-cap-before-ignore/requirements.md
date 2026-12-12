---
type: "Task"
title: "OKF Snapshot: Gitignored Files Count Toward the File Cap"
description: "The hook's OKF walk counts gitignored files against OKF_SNAPSHOT_MAX_FILES before git check-ignore filters them, so a KB folder with a large ignored tree loses its whole snapshot as max-files."
---

# 2026-12-12: OKF Snapshot: Gitignored Files Count Toward the File Cap

**Status:** todo
**Priority:** medium
**Type:** bug
**Module(s):** hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-12
**Tracker:** GH-248 https://github.com/DataArt/artisyn-log-hub/issues/248

## Description

In-repo OKF snapshot: OKF_SNAPSHOT_MAX_FILES is checked before git check-ignore. The hook's in-repo
walk (hook/.claude/telemetry_tool/okf-snapshot.js) counts every file under a KB bundle root,
including gitignored ones (build output, caches, node_modules), against OKF_SNAPSHOT_MAX_FILES
before `git check-ignore` filters them. A repo whose KB folder contains a large gitignored tree
therefore exceeds the cap and its whole in-repo snapshot is dropped as `max-files`, although the
real KB files are few. Confirmed by both PoCs of task 2026-12-11-okf-external-kb-bundles
(docs/pocs/2026-12-12-0046-hook-esbuild-bundle/, docs/pocs/2026-12-12-0047-okf-external-walk/) and
recorded in its impl-plan.md as "Pre-existing bug, not in this task". The same walk now also serves
external KB roots (okf-external.js), so the fix covers both. Expected: ignored files do not count
toward the cap (filter first or count only non-ignored files), with a guard far above honest use so
a huge ignored tree cannot make the walk itself expensive ("show, don't limit"). Compatibility:
fixing it changes the in-repo okf-snapshot id for affected repos — the server must accept the new
id as an ordinary snapshot change; old hooks keep sending the old shape. Tests: okf-snapshot
algorithm rows (docs/algorithm-examples/okf-snapshot.json) for a KB folder with a large ignored
subtree.

## Functional Requirements

- FR-1: Files that `git check-ignore` reports as ignored do not count toward
  `OKF_SNAPSHOT_MAX_FILES`; the cap is compared with the number of non-ignored files of a bundle
  root.
- FR-2: The rule applies to every caller of the shared walk: the in-repo `okf-snapshot` line and the
  external `okf-external-snapshot` lines (`okf-external.js`).
- FR-3: A separate breakage guard on the number of walked entries (ignored included) keeps a huge
  ignored tree from making the walk itself expensive. It is set far above honest use, and hitting it
  is shown (a stub reason or a logged, counted warning), never silent.
- FR-4: The server treats the changed in-repo snapshot id of an affected repo as an ordinary
  snapshot change; older hooks that still send the old shape keep working.

## Acceptance Criteria

- [ ] A KB folder with few tracked `.md` files and a gitignored subtree larger than
      `OKF_SNAPSHOT_MAX_FILES` produces a full snapshot (no `max-files`), with the ignored files
      absent or marked as today. (FR-1)
- [ ] The same case under an external KB root produces a full `okf-external-snapshot` line. (FR-2)
- [ ] A tree past the walk guard yields a visible signal (stub / counted warning), and the walk stops
      in bounded time. (FR-3)
- [ ] Snapshots of repos without large ignored trees keep a byte-identical line and id (existing
      `okf-snapshot.json` rows unchanged). (FR-4)
- [ ] An upload with the new id replaces the old binding as any snapshot change does; an old hook's
      line still ingests. (FR-4)
- [ ] New rows in `docs/algorithm-examples/okf-snapshot.json` cover a KB folder with a large ignored
      subtree, in-repo and external.

## Steps to Reproduce

1. In a git repo, create an OKF bundle (`index.md` with OKF front matter) with a few articles.
2. Inside that bundle folder, add a gitignored subtree with more files than `OKF_SNAPSHOT_MAX_FILES`.
3. Run a Claude Code session in the repo so the hook uploads.

**Expected:** the snapshot lists the bundle's articles.
**Actual:** the bundle is dropped as `max-files`, and the OKF tabs show no metadata for it.

## Notes

<!-- Append timestamped notes here as work progresses -->
