---
type: "Task"
title: "Secret Audit: One Logical Place per Scope (Team, Repo, Personal Repo)"
description: "Team secret aggregates move to a Team › Secrets tab, the repo Secrets tab shows only that repo, the repo owner edits secret settings from any view, and a repository gets its own secret patterns."
---

# 2026-12-08: Secret Audit: One Logical Place per Scope (Team, Repo, Personal Repo)

**Status:** done
**Archived:** 2026-12-08
**Priority:** high
**Type:** bug
**Module(s):** client, server
**Owner:** denis.tsyplakov
**Created:** 2026-12-08

## Description

Follow-up to 2026-12-06-transcript-secret-audit.

The secret audit views and settings are spread over three places with different rules:

- The repo **Secrets** tab inside a team starts with the whole team's aggregates (all the team's
  repositories), so a repo looks like it shows the team's report. The team itself has no Secrets
  tab.
- Repo **Settings › Secret files** in a team context is read-only ("managed by the repository owner
  from their own repository view") even for the repository owner — the owner has to find the same
  repo under My Repos to edit it. Repository visibility sits inside the same "Secret files" panel.
- Custom key formats exist only per team (Team › Settings › Secret patterns). A single repository,
  and any personal repository outside a team, cannot have its own key formats.

## Functional Requirements

- FR-1: The team page gets a **Secrets** tab (team aggregates and the owner's per-person table,
  or the restricted-team privacy note). The repo Secrets tab no longer shows team aggregates, in
  any context; it shows only that repository.
- FR-2: Repo **Settings › Secrets** (renamed from "Secret files") is editable by the repository
  owner from every view (personal and team). Non-owners keep a read-only view.
- FR-3: Repo Settings › Secrets holds, in order: repository visibility, files Claude must not
  read, **this repository's secret patterns** (new), and the team patterns that also apply
  (read-only, with where to edit them).
- FR-4: Repository secret patterns: regex key formats owned by `(repo owner, repo URL)` (like the
  secret-file list), with the same save check, safety check, examples, severity and time limit as
  team patterns. The secret value itself is never stored — only a regex (a regex equal to a
  literal key is the owner's choice). They apply to the owner's own transcripts linked to that
  repository, inside or outside a team. Findings use rule `repo.<id>`.
- FR-5: Backward compatibility: transcripts with no repository patterns keep their scan config key
  (no mass re-scan on upgrade); old hooks are unaffected (server-only change).

## Acceptance Criteria

- [ ] `#/teams/<id>` has a Secrets tab with the team aggregates; `#/teams/<id>/repos/<r>?mtab=secrets`
      shows no team block.
- [ ] The repository owner can edit files Claude must not read, visibility and repository patterns
      from `#/teams/<id>/repos/<r>?mtab=settings`.
- [ ] A repository pattern saved for a repo produces `repo.<id>` findings in that repo's report
      after the re-scan; deleting it removes them.
- [ ] Repository pattern routes have contract registry rows; detection has an algorithm row for a
      repository pattern.

## Steps to Reproduce

1. Open `#/teams/1/repos/77?mtab=secrets` on a transparent team.
2. Open `#/teams/1/repos/77?mtab=settings&stab=secret-files` as the repository owner.

**Expected:** only this repository's findings; editable settings and a place to add a key format.
**Actual:** the team's aggregates over all repositories on top; read-only settings; no per-repo
key formats.

## Notes
