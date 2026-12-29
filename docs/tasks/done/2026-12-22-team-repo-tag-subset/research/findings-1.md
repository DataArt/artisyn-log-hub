---
type: "Research Notes"
title: "Research findings 1: Team Repository Link Limited to Sessions by Tag"
description: "Codebase research report used to write impl-plan.md (audit archive)."
---

Context for `2026-12-22-team-repo-tag-subset`. No files were written.

How this was gathered:
- `ce status` showed an effectively empty index (1 node, 0 projects). I did not rescan, because that writes files, so all structure below comes from grep and reading. Run `ce` again after a refresh if you need an exhaustive caller list.
- I read the wireframes' SVG text, not rendered images. Layout and colour are not checked.
- KB articles marked "(excerpts)" were grepped, not read in full.
- Paths are relative to `d:/_work/Artisyn-LogHub/_repo/`. `S` = `server/src`, `C` = `client/src/viewer`.

## Requirements summary

Each `team_repositories` link gets a default policy (`allow` or `deny`) and a list of rules.
- **Rules.** Each rule is a boolean expression over the root session's OTEL tags: `key=value`, `key=*`, `and/or/not`, parentheses. They are deny rules under allow-all and allow rules under deny-all. The expression text is the stored original.
- **Stored assignment.** One row per matched (root session, link), with the first matching rule and the matched tags. It is re-evaluated in the same transaction that stores a new OTEL tag. It is also evaluated on first link to a repository, and by a resumable background recalculation after a policy or rule save.
- **Strict isolation.** While a recalculation runs, sessions not yet checked are hidden under both policies.
- **Scope.** The filter covers every team read: lists, analytics, reports, spend and budgets, OTEL and Live, tools, secrets, export, direct links and counts. Personal views are unchanged.
- **UI.** Rule constructor dialog with a 30-day preview, policy and expression in the Repositories tab, and a reason banner on the session Summary tab for owners and managers only.
- **API.** v1 GET/PUT/preview/tag-values, `sessionRules` on the repository list, a session "reason" route, and M2M GET/PUT.
- Links with allow-all and no rules store nothing and read as today.

`open_questions_ru.md` says there are no open questions. FR-8 to FR-14 are owner decisions dated 2026-12-25.

## Wireframes (all in the task's `wireframes/`)

- **`session-rules-editor.svg`**: modal "Session rules" with the repo URL.
  - Policy choice with one-line explanations; the section title flips between "Allow rules" and "Deny rules".
  - Rule cards with term rows (`not` toggle, key, `=`, value), `and`/`or` joiners, "+ Term", "+ Group", "Ungroup", and an "Expression" text line.
  - "+ Add rule", the hint "Keys and values are suggested from the OTEL tags…", "57 of 214 sessions will be visible, 12 of them untagged", "Last 30 days, with the unsaved policy and rules above", Cancel / Save.
- **`…-invalid.svg`**: saved rules are collapsed to text with Edit / Remove. The value dropdown lists `v1`, `v2`, `*` (any value). Error text: `Rule 2 is not complete: pick a value for "variant".` The count is replaced by "Fix rule 2 to see how many sessions will be visible".
- **`…-new-value.svg`**: the dropdown entry `Use "value1"` is marked "not seen yet". Hint: "tag1=value1 is not seen yet. Sessions will be hidden as soon as they get this tag." Save is not blocked.
- **`session-summary-visibility-banner.svg`**: above the Summary cards, one line per link. Examples: "Visible to Stand team — Allow rule `env=stand` matched. Session tags: `env=stand`" and "Hidden from Dev team — Default policy is "Deny all" and no allow rule matched." It shows both the team view and the personal view.
- **`team-repositories-filtered-links.svg`**: columns URL / Visible sessions / Sessions / Actions.
  - Cell text is "Deny all except sessions that match" plus expression chips, or "All sessions" when unfiltered.
  - States are "Applying rules…" and "Applying rules failed, retrying". "Sessions" counts only sessions already checked.
  - Every member sees the policy; only owner and managers see "Edit rules" and "Unlink".

The dialog opens from the team page's Repositories tab, not from the repository Settings tab.

## Knowledgebase (`docs/knowledgebase/`)

- **`server-endpoint-map.md`** (excerpts)
  - Guards: `TeamAccessGuard` for member reads; `TeamManagerGuard` for owner/manager writes (non-member 404, plain member 403).
  - "Not yours" is the same 404 as unknown. There is no admin bypass.
  - Literal route segments are declared before `:id` ones. M2M rules are here too.
- **`authorization-and-authentificaiton.md`** (index entry only): manager = co-owner; team reads cover current members' rows only.
- **`db-tables.md`** (excerpts)
  - `session_tags` live on the root only.
  - Team configs belong to the link and cascade with it.
  - Soft delete keeps the `sessions` row, so a new session-keyed table must be deleted in `SessionsService.purgeSessionChildData`. A cascade alone is not enough.
- **`db-schema-code.md`**
  - Edit the schema, hand-write the SQL migration (next is `0119_…`), add the journal entry, then `npm run migrations:lock` and `npm run migrate`.
  - Add `COMMENT ON`, then run `npm run db:state`. Never `drizzle-kit generate`, never `CREATE INDEX CONCURRENTLY`.
  - `runInTransaction` / `afterCommit` provide the ambient transaction.
- **`budgets.md`**: spend is computed at read time from `resolveScopeRows` + `loadPeriodTrees`. No spent amount is stored, so FR-14 follows from filtering those reads. The threshold job runs every 5 min. Notices are history.
- **`otel-tabs.md`** (excerpts) and **`algorithms/otel-live-tree.md`**: Live placement and "No team" semantics. "No team" now means "no team of the caller links the URL"; AC-13 changes that, so update both.
- **`repo-identity.md`**: startup URL rewrite and merge re-points `log_repositories` and rewrites `team_repositories.repo_url`.
- **`twins-and-cross-cutting-rules.md`** (excerpt): a new background job uses a `SKIP LOCKED` queue, a lease and retry. A rule shared by server and client goes into one package, not twins.
- **`algorithms/rebuild-load-governor.md`**: background batches call `RebuildGovernor.admit()` before each unit of work.
- **`algorithms/README.md`**: new algorithm = KB doc + `docs/algorithm-examples/<name>.json` + an `*.algo.spec.ts` table test + an index row.
- **`ui-principles.md`**: light only, English only; amber = warning, red = failure, emerald = healthy.
- **`repo-local-packages.md`**, `packages/pricing/README.md`: pure erasable TypeScript, `.ts` relative imports, server `file:` dependency, client Vite/tsconfig alias.

Not opened, but the plan should have them read: `server-conventions.md` (Drizzle array binding: use `'{…}'::int[]` literals), `client-routing-and-layout.md`, `public-api.md`, `test/contract-tests.md`, `test/scenarios.md`.

User docs to update: `user-docs/otel-tab.md` ("Tagging sessions"), `m2m-api.md`, `team-roles.md`, `budgets.md`.

## Existing patterns

**Team visibility: there is no single choke point**
- `S/logs/team-member-repos.sql.ts`: `teamMemberRepoRowsSelect` already returns `team_repository_id` next to `repo_id`. `teamLogsCondition` / `teamLogsFilterSql` filter by user only.
- `S/logs/analytics/scoped-sessions.sql.ts`: `scopedUserFilterSql(scope, 'l')` is the shared fragment. Used by `loadScopedRootSessions`, four report services, `scopedTreeCtes` (OTEL and tools) and the team OTEL route.
- `S/logs/repositories.service.ts`: `resolveTeamScope`, `resolveRepoIds` (returns plain repo ids and drops the link id), `buildSessionListConditions`, `assertSessionVisible` / `isSessionSharedInTeam`, `isSessionInView`.
- `S/logs/team-scope.ts`: `TeamScope` carries `teamId`, `isTeamOwner`, `isManager`. It has no link or rules information.
- `S/logs/session-logs-access.ts`: `resolveSessionLogsAccess` gates raw logs, delta and parts.

**Places that hand-write their own visibility SQL and need the filter separately**
- `S/logs/repositories.controller.ts`: branches (~1586), attribution values (~1824), tag values / contexts (~2002, ~2048), effort (~2302), summary (~2422), timeline (~3227–3311), change-surface analytics (~4060), work-time (~4260–4321).
- `S/logs/change-surface/change-surface.service.ts` (~135), `S/logs/okf/okf-usage.service.ts` (~188), `S/logs/session-effort.service.ts` (~312).
- Export: `S/logs/repositories.service.ts` (~1453) and `S/logs/repository-export-import.service.ts` (~1266).
- `S/logs/tool-monitoring/tool-monitoring.controller.ts` (~477–495) and `tool-usage-read.sql.ts` (147, 270).
- Budgets: `S/logs/budgets/spend-read.sql.ts`, `resolveScopeRows` + `loadPeriodTrees`. The latter does `DISTINCT ON (s.id) … ORDER BY s.id, lr.repo_id`, so a denied link must be excluded before that pick (AC-20).
- Team OTEL: `S/logs/otel/otel-facts-read.sql.ts`, `teamRepoIdsCte` / `otelTeamRootsCtes`. `root_primary_repo` takes the lowest repo, same concern.
- Live: `S/logs/otel/otel-live-read.sql.ts`, `loadOtelLivePlacements`. `team_placed` needs the filter. `noteam_placed` uses `NOT EXISTS (team links URL)` and must become "no team of mine allows it".
- Secrets: `teamTreeCte` in `S/secrets/secret-audit.sql.ts` (used by `secret-team.service.ts`) and `othersByFingerprint` in `secret-audit.service.ts` (~268), which counts teammates' sessions through shared teams.
- `S/teams/teams.service.ts` `getTeamRepositories`: `sessionCount` counts `log_id`s.

**Tags**
- `S/logs/otel/otel-facts-writer.ts`: `upsertOtelTags` is the only runtime writer of `source='otel'` tags I found, and it returns the number of rows inserted. "Inserted > 0" is a ready-made "tags changed" test for FR-10.
- It is called from `applyOtelLines` (realtime and projection) and `applyOtelTagsOnly`, always inside a transaction holding `lockOtelState` (`FOR UPDATE` on `otel_session_state`). Hooking there gives "tag + re-evaluation commit together".
- `S/logs/session-tags.reader.ts`: `loadSessionTagValues` (values with counts, noisy keys) is the base for `tag-values`. It mixes `otel` and `config` sources, so FR-8 needs an `otel`-only variant. `scopedRootIdsSql` is the list's root predicate, useful for the preview.
- `S/logs/tag-filter.sql.ts`: `EXISTS` predicate style; exact, case-sensitive; ignores source.
- Limits in `S/logs/otel/otel-facts.constants.ts`: key 64, value 256, 500 pairs per session, plus `OTEL_TAG_DENY_PREFIXES`.

**Session-to-link writes (first evaluation)**
- `S/logs/logs.service.ts` ~861 (ingest) and ~1575 (zip import) both insert `log_repositories` with `.returning()` and already run follow-up work when a link is new (`markTreeStale`, `markTreeScanPending`).
- `S/logs/repo-backfill.service.ts`: `mergeRepoInto`, `migrateLocalRepoIdentities`, `backfillTeamRepoUrls` change URLs and links without ingest.

**Background job**
- `S/teams/team-repo-recompute.service.ts` + `team_repo_recompute_queue`: enqueue as upsert on the link, `afterCommit` kick, interval sweep, `SKIP LOCKED` claim, 10-min stale reclaim, `TEAM_REPO_RECOMPUTE_INLINE=true` for the contract stand.
- Differences from what the task needs: it stops at `failed` after 3 attempts, has no progress cursor, does not call the governor, and backs `recomputePending`, whose meaning must stay.

**API**
- `S/teams/teams.controller.ts`: `:teamId/repositories` routes; DTOs in `S/teams/dto/`; PAT-readable GETs use `@PatReadable`; examples in `teams.api-examples.ts`.
- `S/m2m/m2m-team-repository-settings.controller.ts` is the template for the M2M pair: `levels.teamRepository(teamId, id)` (locks the team row on writes), `writes.run(req, actionId, fn)` returning `{result, target, changed}`, then `enqueue`.
- `S/m2m/m2m-actions.ts`: add `session-rules.read` and `session-rules.update`. Ids are never renamed.
- `S/m2m/m2m-errors.ts`: a 400 needs a code from `BAD_REQUEST_CODES`, else it becomes `validation_failed`.

**Client**
- `C/pages/teams/tabs/TeamRepositoriesTab.tsx`: table, `canManage`, polling every 3 s while `recomputePending`, `ConfirmDialog`. The type is in `client/src/models/teams.ts`; new fields should be optional, as `recomputePending` is.
- `C/pages/repository/session-list/TagFilterSection.tsx`, `TagFilterControl.tsx`, `C/lib/session-tags.ts`: tag picker and wording.
- `C/ui/`: `dialog.tsx`, `popover.tsx`, `input.tsx`, `toggle-group.tsx`. There is no combobox.
- `C/pages/repository/session-log/summary/SessionSummaryTab.tsx`: banner host. Data is fetched in `SessionDetailPane` and passed down as optional props.

**Tests (the three allowed kinds)**
- Algorithm: new doc + rows file for parse / precedence / evaluate / first-match reason. If "No team" rules change in the tree builder, extend `otel-live-tree`.
- Contract (`server/test/contract/registry/`): `f12-team-repos.ts` (v1 routes and list), `f28-m2m-settings.ts` (M2M), `f14-repositories.ts` or `f17-sessions.ts` (reason route), `f26-budgets.ts` if the spend SQL changes. `setup/global-setup.ts` sets the inline-recompute env vars.
- Scenarios to extend: `auth/s-team-02` (roles and team visibility, already seeds a tag), `view/s-otel-01` (tags from chunks), `view/s-budg-01`, `platform/s-m2m-01` step 12, `sessions/s-slife-07` (tag purge on delete). `helpers/db-seed.ts` ~122 seeds `session_tags` directly, which bypasses the writer hook, so assignments would not be evaluated.

## Open gaps (the plan must decide)

1. **Expression language.** I found no boolean-expression parser to reuse (keyword grep only). Decide the AST, error `position`, quoting, and depth / length / rule-count guards.
2. **Where the parser lives.** The client needs parse and print for the constructor, the server parse and evaluate. A new `packages/` module fits the "no twins" rule.
3. **Read predicate shape.** The verdict is per (root, link), but most reads only have `repoIds` + `TeamScope`. Choose between extending `TeamScope` / the shared fragments and a new shared predicate joined on `lr.repo_id`, and keep today's SQL for unfiltered links.
4. **"Not yet checked" representation.** Only matched sessions get rows, so progress must be stored per link (e.g. a session-id cursor plus a rules version). Decide how sessions linked, or tagged, during a run are treated, including low-id sessions linked after the cursor has passed.
5. **Concurrency.** Order the locks between a rule save, the recalculation batch and tag ingest (which holds `otel_session_state`; a root without OTEL data has no such row), so a batch cannot write a verdict from old tags or old rules.
6. **URL merge / rewrite.** The two backfill paths need "hidden until evaluated" plus an enqueue. Also decide what happens to the rules of a duplicate link that `backfillTeamRepoUrls` deletes.
7. **Tags before link, and re-rooting.** Realtime OTEL can store tags before the artisyn log creates the repository link, so link time must evaluate too. `logs.service.ts` can also update `parent_session_id` (lines 440, 1349); check whether a tagged root can become a sub-agent.
8. **Tag limits vs rules.** The 500-pair cap drops later tags, so a deny rule may never match a noisy session. Keys that are too long or use a denied prefix can never match. Decide whether the editor warns ("show, don't limit").
9. **Retry policy.** "Failed, retrying" in the wireframe conflicts with the existing queue's stop after 3 attempts.
10. **Reason route.** Path, response type name, contract family and PAT readability are not specified. Hidden sessions of other members must still be 404.
11. **`ruleIndex` / `position` in M2M errors.** The requirement asks for the same validation. How the extra fields pass through the M2M error format is unchecked.
12. **`sessionCount`.** It counts all linked logs of current members, including sessions without a prompt. The preview's M needs an explicit definition so the two numbers do not look contradictory.
13. **Derived team stats.** `session_file_stats`, `session_cause_stats` and similar are stored per team for every same-URL session. My reading is that they can stay if every reader goes through filtered roots; confirm per reader.
