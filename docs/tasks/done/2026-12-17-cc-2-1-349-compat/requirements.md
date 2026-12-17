---
type: "Task"
title: "Morning-Check Backlog 2026-12-14..17: Claude Code 2.1.348–2.1.351 Compatibility, Red Nightly Scenarios, Dependency Refresh"
description: "One PR for everything the morning checks of 2026-12-14..17 left open: failed/cancelled tries of Claude Code 2.1.349+ counted in their own thread instead of hidden/utility cost, the claude -p fresh-clone note, the plugin/skill-name hint, the flaky TOUR-01 identify screen behind red nightly scenarios (#216), a dependency refresh, and archiving the merged 2026-12-15 task."
---

# 2026-12-17: Morning-Check Backlog 2026-12-14..17

**Status:** done
**Archived:** 2026-12-17
**Priority:** high
**Type:** bug
**Module(s):** server | client | hook docs | tests | dependencies
**Owner:** denis.tsyplakov
**Created:** 2026-12-17
**Tracker:** GH-255 https://github.com/DataArt/artisyn-log-hub/issues/255

## Description

The owner asked for one task and one PR that closes everything the morning checks of
2026-12-14, 2026-12-16 and 2026-12-17 left open (reports in the gitignored
`docs/morning-check/daily/`). Product ideas from those reports (prompt attachments, never-called MCP
servers, spend hidden by filters, branch-pushed tagging, per-turn tickets) are **out of scope**.

State on 2026-12-17:

- Done and merged: PR #254 (hook 5.2.1 — IPv6 server URLs, span attribute cap, Node advisory
  warning), which closed items 1–2 of the 2026-12-14 report. Its task folder
  `2026-12-15-ipv6-url-node-cve-span-cap` is still in `todo/` and issue #253 is still open.
- Open: Claude Code 2.1.349 per-try `api_request`; the 2.1.348 plugin/skill-name change; red
  nightly scenarios (#216); dependency advisories.

### Facts from the PoC

PoC [docs/pocs/2026-12-17-1313-cc-2-1-349-plugin-and-otel/](../../../pocs/2026-12-17-1313-cc-2-1-349-plugin-and-otel/README.md)
(Docker, Claude Code 2.1.348 vs 2.1.351, real API):

- **Plugin auto-load — no regression.** Log Hub's repo-local *directory* marketplace still loads in
  the first interactive session of a trusted fresh clone on 2.1.351, same as 2.1.348 (the 2.1.349
  change is about downloading remote project-declared marketplaces). `claude -p` in a never-opened
  clone loads nothing on either version (pre-existing). The installer already runs
  `marketplace add` + `plugin install --scope project`, leaving committed files untouched — no
  installer change.
- **Per-try `api_request`.** On 2.1.349+ a try whose response started and then broke is an extra
  `api_request` with `request_status: "failed"` and its own cost; a stalled try killed by the user
  gives `request_status: "cancelled"` with cost. Errors before any response body (529, 400) emit no
  event (as before). Every try has its **own `request_id`**, so no cost is merged or lost. The
  broken try's `request_id` is never in the transcript, so `classifyOtelCall` labels it `hidden`
  (`otel_calls`) and `utilityCostsCte` counts it as utility cost (`otel_api_calls`).
- **`llm_request` span** sums all tries' tokens/cost but takes its own cost from `otel_calls` by the
  last try's `request_id` (`upsertOtelSpans`) — nothing is added twice.

### Facts about #216 (nightly scenarios, run of 2026-12-17)

- `main`: `@TOUR-01` fails 2 of 6 runs on the `auth.login.identify` screen — requests of the
  signed-in `#/main` page still in flight when «Edit email» logs out answer 401
  (`/repositories/<id>/sessions`, `/tool-monitoring/calls`), outside the row's `expectedNetwork`
  (only the deliberately held `/invitations` 401 is expected). One more run failed in preflight
  (Postgres service not reachable) — CI infrastructure, not code.
- `release` (`85a813f`, 2 commits behind `main`): `@S-COMPAT-01`, `@S-INGEST-03` and `@S-HOOK-04`
  fail every run; all three pass on `main`, which has hook 5.2.1 (PR #254). Fixed by the next
  `main → release` merge, no code change.

## Functional Requirements

- **FR-1 — Failed / cancelled tries count in their own thread.** `request_status` of an
  `api_request` is parsed and stored as a nullable column on `otel_calls` (absent = completed;
  older Claude Code needs nothing). A call with `request_status` `failed` / `cancelled` that is not
  in the transcript is classified by `classifyOtelCall` by its `query_source` like the
  no-request-id fallback: `agent:` → `subagent`, a transcript source (`repl_main_thread`, `sdk`) →
  `main`, anything else → `hidden` as today. `utilityCostsCte` (`otel_api_calls`) is deliberately
  unchanged: there the session total is transcript main cost + sub-agents + utility, and the broken
  try is in no transcript, so utility is the only place its money is counted.
- **FR-2 — `claude -p` in a fresh clone.** `hook/INSTALL_HOOK.md` and
  `docs/knowledgebase/hook-installation.md` § "A teammate who only cloned the repo" say that the
  plugin loads in the first *interactive* session of a trusted clone, and that `claude -p` / CI in a
  never-opened clone loads nothing until the installer (or the two `claude plugin …` commands) has
  run once.
- **FR-3 — Plugin / skill name hint.** The "not reported" legend hint
  (`OTEL_NOT_REPORTED_HINT`, `client/src/viewer/pages/repository/otel/otel-chart-data.ts`) also
  names the Claude Code 2.1.348 rule: real third-party plugin / skill names are sent only when the
  user is signed in to Claude, and `OTEL_LOG_TOOL_DETAILS=0` hides them.
- **FR-4 — TOUR-01 identify screen is deterministic.** Before «Edit email», the walk waits until the
  signed-in page has no API request in flight except the deliberately held one, so only that request
  answers 401 after the logout.
- **FR-5 — Dependency refresh.** Apply the in-range (non-major) fixes of the moderate `npm audit` /
  `bun audit` advisories the morning checks reported (`semver`, `terser`, jest / typescript-eslint
  transitive updates) without changing behaviour. The `glob` / `minimatch` advisories need major
  bumps (`archiver` 8, `@nestjs/cli` 12, `ts-jest` 27, `c8` 10) and stay out of this PR.
- **FR-6 — Housekeeping.** Archive `2026-12-15-ipv6-url-node-cve-span-cap` (merged in PR #254),
  which closes issue #253.

## Non-Functional Requirements

- Backward compatible: older Claude Code (no `request_status`), older hooks and installers, and rows
  stored before the migration classify exactly as before. Migrations add nullable columns only.
- No private-install data in the repo; the PoC records synthetic shapes only.

## Acceptance Criteria

- [ ] FR-1: algorithm rows (otel-facts classifier) show a `failed` /
      `cancelled` call outside the transcript with a transcript `query_source` → `main`, with an
      `agent:` source → `subagent`, with another source → `hidden`; rows without `request_status`
      keep their old result. A scenario step ingests a 2.1.349-shaped OTEL chunk with a failed try
      and sees its cost in the session's main cost, not in hidden / utility cost.
- [ ] FR-1: migration 0113 adds `otel_calls.request_status`; `db_state.sql` regenerated.
- [ ] FR-2: both docs carry the `claude -p` note.
- [ ] FR-3: the hint names the signed-in rule and `OTEL_LOG_TOOL_DETAILS=0`.
- [ ] FR-4: `@TOUR-01` passes in mode A repeatedly on the dev stand.
- [ ] FR-5: `npm audit` (root, server) and `bun audit` (client) no longer list `semver` / `terser`;
      build, typecheck, lint and tests are green.
- [ ] FR-6: the 2026-12-15 task is in `done/` and #253 is closed by the archive sync.
- [ ] After merge: `main → release` PR so the `release` nightly jobs go green (owner's action).

## Notes

<!-- Append timestamped notes here as work progresses -->

**2026-12-17:** Scope widened at the owner's request from the Claude Code 2.1.349 check to the whole
morning-check backlog of 2026-12-14..17 in one PR. Decision: failed / cancelled tries go to the
thread they belong to (owner's choice), not to a new structure.

**2026-12-17:** Done. FR-1..FR-6 merged in PR #256 (final health run 15/15 green, perf without
regressions). The first 1.6.11 release run hung in the `kit` step (esbuild service child kept the
step's stdio open until the job timeout); fixed in PR #258 (release-kit stops esbuild; the step
writes to a file, 5-minute step timeout) and released as 1.6.11 from `f78d7c1`. Left out on
purpose: the `glob` / `minimatch` advisories (need major bumps of archiver, @nestjs/cli, ts-jest,
c8); closing #216 waits for the first green nightly scenario run after the `main → release` sync.
