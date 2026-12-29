---
type: "Implementation Plan"
title: "Implementation Plan: Team Repository Link Limited to Sessions by Tag"
description: "Architecture decisions, external surface and chunks for allow / deny session rules on a team-repository link."
---

# Implementation Plan: Team Repository Link Limited to Sessions by Tag

## TL;DR

- **New repo-local package `@loghub/session-rules`** (`packages/session-rules`): parse, print and
  evaluate the tag expression, used by the server and the constructor UI. No new third-party
  dependency. Rejected: a parser library (the grammar is three operators) and an SQL translation of
  expressions (a second evaluator to keep in step).
- **DB, one additive migration:** a policy column on `team_repositories` and three tables: the rules, the
  matched sessions, the recalculation queue. No backfill: existing links are "allow all" without rules.
- **One shared read filter.** The common team-row fragment takes over the rules check and *requires* the
  root-session and repository columns, so a team read that forgets them does not compile. Unfiltered
  teams keep today's SQL. Rejected: a separate opt-in predicate, easy to miss in about 25 read sites.
- **Writes evaluate in the same transaction** as the new tag or the new repository link; a rule change is
  applied by a **new background queue** built like `team_repo_recompute_queue`. Rejected: reusing that
  queue, because it backs `recomputePending`, has no progress cursor and gives up after 3 attempts.
- **Strict isolation:** while a link is being recalculated, only sessions up to the stored cursor are
  visible, so the team's view starts empty and fills up.
- **Budgets need no recalculation job:** spend is computed at read time, so filtering that read is enough.
- **Fail closed on URL merges:** when startup normalisation brings two differently filtered links of one team
  together, the surviving link becomes "deny all" without rules until a manager edits it. Rejected:
  keeping the survivor's rules, which could show sessions the other link hid.
- **External surface, all additive:** 3 new v1 team routes, 1 new v1 session route, 2 new M2M routes, one
  new field in the team's repository list, two optional fields in error answers, a wider "No team" group in
  Live. No hook change and no new config key or environment variable.

## Reference

- Requirements: [requirements.md](requirements.md)
- Every team read that needs the filter, and those that do not:
  [research/read-sites.md](research/read-sites.md)

## Architecture decisions

**Filter**

- A link is *filtered* when its policy is `deny` or it has at least one rule; everything below applies to
  filtered links only.
- `TeamScope` gains the required `filteredLinkIds: number[]` (empty in the personal view), loaded by
  `resolveTeamScope`; an empty list emits no rules SQL.
- A link hides a root when the root is above the queue cursor of that link, or when
  `match exists` equals `policy = 'allow'`. The policy, the cursor and the match are read live in SQL.
- `teamLogsFilterSql`, `scopedUserFilterSql` and `teamLogsCondition` become one fragment,
  `teamSessionFilterSql(scope, { logsAlias, rootId: SQL, repoId: SQL })`; the hand-written
  `visibleUserIds` predicates move to it.
- `linkHidesRootSql(linkId: SQL, rootId: SQL): SQL` is the per-link building block, for reads that have
  no `TeamScope`: budgets, Live, secret audit, the repository list count.
- Reads that pick one repository per session (team budget, team OTEL) apply the filter before the pick.
- With a team selected, the rules check on a direct link comes before the "own session" shortcut.

**Evaluation**

- Rules are evaluated in Node by the package, never in SQL; the preview uses the same evaluator.
- `evaluateRootSessionRules(tx, rootId)` loads the filtered links of the root's repository URLs (any
  uploader, member or not) and the root's `source = 'otel'` tags, and replaces the root's match rows.
- It runs after `upsertOtelTags` inserted at least one row (this replaces the hash idea of FR-10) and as
  the last step of an upload or import that inserted a `log_repositories` row.
- Locks, always in this order and after all locks the caller already takes: advisory transaction lock
  `session-rules:<rootId>`, then the root's `team_repositories` rows `FOR SHARE` in id order, filtered or
  not. Each writer evaluates after its own insert, so whichever of two writers comes second sees both.
- A rule save and a recalculation batch take the link row `FOR UPDATE`, so no verdict is written from old
  rules or behind the cursor's back.
- The session tag limit (500 pairs) still applies: a tag dropped by it cannot match a rule.

**Recalculation**

- `TeamSessionRulesQueueService` follows `TeamRepoRecomputeService` (enqueue, kick after commit, interval
  sweep, `SKIP LOCKED` claim, stale reclaim), plus a cursor: batches of 500 root ids ascending, each batch
  one transaction, each admitted by `RebuildGovernor`.
- After 3 quick failures the row shows `failed` and is retried every 5 minutes until it succeeds, from
  its cursor.
- A save that changes nothing enqueues nothing. A save that leaves the link unfiltered, or "deny all"
  without rules, needs no recalculation and removes the queue row.
- A newer save resets the cursor to 0. Every batch reads the cursor and the rules from the database after
  taking the link lock and never carries them over in memory, so a save or a cancel cannot be overrun.
- Startup URL merges and rewrites enqueue every filtered link of the affected URLs in the same
  transaction.
- When such a rewrite moves sessions from one link of a team to another link of the same team (the old link
  is dropped as a duplicate, or stays behind because the team already links the new URL), the receiving link
  never gets wider: it keeps its rules if the old link is unfiltered or equal, takes over the old link's if
  it is itself unfiltered, and otherwise becomes "deny all" without rules, with a log warning.
- The queue shares the settings of the existing one: `TEAM_REPO_RECOMPUTE_INTERVAL_MS` for the sweep and
  `TEAM_REPO_RECOMPUTE_INLINE` for the contract stand.

**Package contract** (`@loghub/session-rules`)

```ts
type TagExpr =
  | { op: 'tag'; key: string; value: string | null } // null = any value (key=*)
  | { op: 'not'; expr: TagExpr }
  | { op: 'and' | 'or'; items: TagExpr[] };
type TagSet = ReadonlyMap<string, ReadonlySet<string>>;
parseTagExpression(text): { ok: true; expr: TagExpr } | { ok: false; message: string; position: number };
printTagExpression(expr): string;                       // minimal parentheses, quotes where needed
matchTagExpression(expr, tags: TagSet): boolean;
testedTags(expr, tags: TagSet): { key: string; value: string }[]; // empty when only `not` made it match
firstMatch(exprs: TagExpr[], tags: TagSet): { index: number; tags: { key: string; value: string }[] } | null;
```

- `position` is a 0-based character offset. Breakage guards: 10,000 characters and 100 nesting levels
  per expression, 200 rules per link; exceeding one is a validation error that names the limit.

**Server services shared between chunks**

- `TeamSessionRulesService` (in the logs module, used by the teams and M2M controllers):
  `read(linkId)`, `save(linkId, body): { value: SessionRules; changed: boolean }`,
  `preview(linkId, body)`, `tagValues(linkId)`, `visibilityReasons(callerId, rootId)`.
- `TeamSessionRulesQueueService`: `enqueue(tx, linkId)` (sets the cursor to 0, bumps the version, kicks after
  commit) and `cancel(tx, linkId)` (removes the row when no recalculation is needed).
- The preview's M is the session list's own root predicate for the current members, last 30 days by start
  time, without the link's rules. The list's `sessionCount` keeps its wider meaning (also sessions
  without a prompt) and only gains the filter.

## External surface

All items are additive and backward compatible unless noted. Older clients ignore the new fields.

### API

Shared shape: `SessionRules = { defaultPolicy: 'allow' | 'deny', rules: { id: number, expression: string }[],
status: 'applied' | 'applying' | 'failed' }`; request body
`{ defaultPolicy: 'allow' | 'deny', rules: { expression: string }[] }`.

| Method and path | Auth | Request | Answer |
|---|---|---|---|
| `GET /api/v1/teams/:teamId/repositories` (changed) | member, as today | none | each item gains `sessionRules: SessionRules`; `sessionCount` counts only sessions visible to the team; `recomputePending` unchanged |
| `PUT /api/v1/teams/:teamId/repositories/:linkId/session-rules` (new) | owner / manager; plain member 403, others 404 | body above, replaces everything | 200 `SessionRules`; 400 `{ message, ruleIndex, position }` |
| `POST /api/v1/teams/:teamId/repositories/:linkId/session-rules/preview` (new) | same | body above, not saved | 200 `{ total, visible, visibleUntagged }`; same 400 |
| `GET /api/v1/teams/:teamId/repositories/:linkId/session-rules/tag-values` (new) | same | none | 200 `{ tags: Record<key, { value, sessionCount }[]>, ignoredKeyPrefixes: string[], maxKeyLength: number, maxValueLength: number }`: `otel` tags of all current members' sessions, rules ignored; the prefixes are those of keys Log Hub never stores (`OTEL_TAG_DENY_PREFIXES`), and a longer key or value (64 / 256 characters) is not stored either |
| `GET /api/v1/repositories/:repoId/sessions/:sessionId/team-visibility?teamId=` (new) | same access as the session's other routes: 404 when the caller cannot open it | optional `teamId`, the team view the session is opened in; it decides access only and does not narrow the entries | 200 `{ teamId, teamName, repoUrl, visible, reason: 'rule' \| 'default-policy' \| 'not-checked-yet', expression: string \| null, matchedTags: { key, value }[], defaultPolicy, rules: { expression, matched }[], sessionTags: { key, value }[] }[]`: one entry per filtered link the caller owns or manages, else `[]` |
| `GET /api/m2m/v1/teams/:teamId/repositories/:id/session-rules` (new) | M2M caller, action `session-rules.read` | none | 200 `SessionRules`; 404 `team_not_found` / `repository_not_found` |
| `PUT /api/m2m/v1/teams/:teamId/repositories/:id/session-rules` (new) | M2M caller, action `session-rules.update` | body above | 200 `SessionRules`; 400 `validation_failed` with `ruleIndex`, `position`; same 404 |

- Every team-scoped read now leaves out hidden sessions, and a hidden session opened with the team
  selected answers 404. Teams without filtered links get the same answers as before.
- `repoUrl` is in the team-visibility entry because a session in two
  repositories of one team (AC-20) gives two entries that may differ.
- A session hidden from a team answers 404 when opened with that team selected, for its owner too, so
  `visible: false` is seen only in the personal view or in another team's view.
- `GET /api/v1/otel/live` (behaviour, same shape): "No team" now holds the caller's sessions that no link of
  their teams allows, so it can show a repository that is linked to a team. Older clients render it as is.
- `GET /api/v1/admin/m2m` (same shape): its `actions` list gains the two new action ids.
- Error answers (v1 and M2M) gain the optional numbers `ruleIndex` and `position`, present only for an
  invalid expression.
- The new v1 routes are for the web client only (no personal-access-token access); the changed list route
  keeps its token access and its OpenAPI entry gains the field.
- An older client on a newer server shows fewer sessions without the reason; nothing breaks. A newer client
  treats a missing `sessionRules` as "allow all, no rules, applied".

### DB (one migration, additive, no backfill)

- `team_repositories.session_policy varchar(8) NOT NULL DEFAULT 'allow'`, check `allow | deny`.
- `team_repository_session_rules`: `id serial PK`, `team_repository_id int NOT NULL` FK cascade,
  `position int NOT NULL`, `expression text NOT NULL`; unique (`team_repository_id`, `position`).
- `team_repository_session_matches`: `team_repository_id int NOT NULL` FK cascade, `session_id int NOT NULL`
  FK `sessions` cascade, `rule_id int NOT NULL` FK rules cascade, `matched_tags jsonb NOT NULL DEFAULT '[]'`,
  `created_at timestamptz NOT NULL DEFAULT now()`; PK (`team_repository_id`, `session_id`); indexes on
  `session_id` and `rule_id`. Soft delete and the retention purge remove the rows explicitly.
- `team_session_rules_queue`: `team_repository_id int PK` FK cascade, `status varchar(16) NOT NULL DEFAULT
  'pending'`, `rules_version int NOT NULL DEFAULT 1`, `cursor_session_id int NOT NULL DEFAULT 0`,
  `attempts int NOT NULL DEFAULT 0`, `last_error text`, `next_attempt_at`, `enqueued_at`, `updated_at`
  `timestamptz NOT NULL DEFAULT now()`. No row means the rules are applied.
- An older server on the upgraded schema still runs, but does not apply the rules; rollout is
  forward only.

### Other

- Expression text format, stored and exchanged as in FR-3: `key=value`, `key=*`, `and` / `or` / `not` in any
  letter case, parentheses, double quotes with backslash escapes. New format, nothing to migrate.
- Environment variables: none new. `TEAM_REPO_RECOMPUTE_INTERVAL_MS` and `TEAM_REPO_RECOMPUTE_INLINE` now
  also govern the rules queue; their defaults and values are unchanged.
- Hook protocol, OTEL ingest, configuration keys, CLI and the ZIP export format: unchanged. An export made with a team selected holds only the sessions the team sees.

## Test coverage plan

- **Algorithm:** new doc `docs/knowledgebase/algorithms/session-tag-rules.md` with rows in
  `docs/algorithm-examples/session-tag-rules.json` (parse, precedence, errors with position, print round
  trip, several values per key, first match with its tags), run by one server table test (AC-4, AC-5).
- **API contract:** rows for the new and changed routes in the existing registry files: `f12-team-repos`
  (list, incl. an untouched link as "allow all" without rules for AC-1; PUT, preview, tag values), `f17-sessions` (team visibility), `f28-m2m-settings` (M2M pair).
- **Scenario, new file `tests/scenarios/auth/s-team-05.spec.ts`:** a genuinely new feature no scenario
  covers. The list before any rule (AC-1), the dev / stand split of one repository, both policies, agreement of all team views, the editor,
  the banner, a tag not seen yet, a session with two repositories.
- **Scenario, steps in existing files:** `s-otel-01` (a new tag changes the match; a non-OTEL tag does not),
  `s-budg-01` (spend after a rule change), `s-m2m-01` (read and replace rules), `s-slife-07` (match rows go
  with the session).
- Tags in these scenarios arrive through OTEL chunks, because the direct DB seed skips the evaluation.

## Visual/UX notes

- **Repositories tab** (`team-repositories-filtered-links.svg`): policy sentence and expression chips for
  every member; "Edit rules" for owner and managers; "Applying rules…" and "Applying rules failed, retrying"
  use the tab's existing polling.
- **Session rules dialog** (`session-rules-editor*.svg`): opened from "Edit rules". Term rows with `not`, key,
  value, `and` / `or` joiners and groups; the text line is `printTagExpression` of the built tree, and a saved
  rule is parsed back into rows. Saved rules collapse to text.
- Suggestions are a filtered list in the existing popover and input; an unknown entry is offered as
  `Use "…"` with "not seen yet" and does not block Save. A key with an ignored prefix, or a key or
  value over the stored length, gets an amber hint instead, saying that Log Hub never stores it and the rule cannot match; Save is still possible.
- The count reloads after a pause in typing and is replaced by the hint while a rule is incomplete. With no
  OTEL tags a hint says so and typing still works.
- **Summary tile** (changed after the first try, see FR-12): a "Team rule" stat tile with the expression,
  from the entries of the team-visibility route for the current team; nothing for an empty list.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Expression package | 4 | No dependencies |
| 2 | Schema and evaluation on write | 5 | Needs 1 |
| 3 | Recalculation queue and URL merges | 4 | Needs 2 |
| 4 | Rules service, v1 and M2M API | 6 | Needs 2 and 3 |
| 5 | Read filter: sessions, analytics, reports | 6 | Needs 2 |
| 6 | Read filter: budgets, OTEL, Live, tools, secrets | 4 | Needs the shared fragment of 5 |
| 7 | Client: Repositories tab and Summary banner | 4 | Needs 4 |
| 8 | Client: rules dialog | 5 | Needs 1, 4 and 7 |
| 9 | Contract rows and scenarios | 5 | Needs 1 to 8 |
| 10 | Knowledgebase and user docs | 4 | Last; describes the final behaviour |

### Chunk 1 — Expression package
The tag-expression language exists once and works on the server and in the client.
Where: `packages/session-rules`, its wiring in server and client, the algorithm doc and rows
- [ ] `@loghub/session-rules` exports the functions of the package contract and follows the repo-local package rules
- [ ] Precedence, quoting, letter case, `key=*` and several values per key behave as in FR-3 and the Common sense section
- [ ] An invalid expression, or one over a guard, yields a message and a position instead of throwing
- [ ] The algorithm doc, its rows file, the index row and the server table test exist, and the test passes

### Chunk 2 — Schema and evaluation on write
Match rows are correct after every new tag, new repository link and deletion.
Where: `server/src/database`, a new session-rules folder in `server/src/logs`, the OTEL facts writer, upload / import, session purge
- [ ] The migration creates the column and tables per External surface, and existing links come out as "allow all" without rules
- [ ] `evaluateRootSessionRules` and `linkHidesRootSql` exist per Architecture decisions, with the stated lock order
- [ ] A new `otel` tag and the root's new match state commit in one transaction; a batch without new tags does no rule work
- [ ] An upload or import that links a session to a repository evaluates it in the same transaction, whoever the uploader is
- [ ] Soft delete, retention purge and unlinking remove the match rows

### Chunk 3 — Recalculation queue and URL merges
A rule change or a URL rewrite reaches every existing session without ever showing an unchecked one.
Where: the session-rules folder, the repo backfill service
- [ ] The queue service recalculates a link in batches from its cursor and resumes after a server restart
- [ ] A newer enqueue restarts a running recalculation, and no batch writes a match from the old rules
- [ ] A failing link is reported as `failed` and still retried until it succeeds
- [ ] URL merges and rewrites leave affected filtered links hidden until recalculated and never widen a link, per Architecture decisions

### Chunk 4 — Rules service, v1 and M2M API
Owners, managers and M2M callers can read, preview, replace and explain a link's rules.
Where: the session-rules service, the teams and repositories controllers, the M2M module, the HTTP exception filter
- [ ] `PUT`, preview and tag values answer per External surface, with the owner / manager guard and the 403 / 404 split of the other team routes
- [ ] Preview and tag values ignore the link's saved policy and rules, and count `otel` tags only
- [ ] The team's repository list carries `sessionRules` with the right `status`, and `sessionCount` leaves out hidden sessions
- [ ] The M2M pair works with its two action ids, is recorded like the other settings writes, and an equal body changes nothing
- [ ] `ruleIndex` and `position` reach the caller in v1 and M2M 400 answers
- [ ] The team-visibility route answers per External surface: all three reasons, a sub-agent resolved to its root, `[]` for a plain member, 404 for a session the caller cannot open

### Chunk 5 — Read filter: sessions, analytics, reports
Team views of a repository's sessions leave out hidden sessions, everywhere outside chunk 6.
Where: `TeamScope`, the shared team-row fragment, the repositories controller and service, analytics, reports, raw-log access, export
- [ ] `teamSessionFilterSql` replaces the three older fragments, and leaving out the root or repository column is a type error
- [ ] Every session, analytics, report and single-session read of `research/read-sites.md` outside chunk 6 uses it, incl. tag, branch and attribute value lists
- [ ] A hidden session or its sub-agent opened by direct link with the team selected answers 404, raw logs included, also for its owner
- [ ] Export statistics and the ZIP contain only the sessions the team sees
- [ ] Personal views are unchanged, and a team without filtered links runs the same SQL conditions as before
- [ ] During a recalculation no session above the cursor appears, under either policy

### Chunk 6 — Read filter: budgets, OTEL, Live, tools, secrets
The remaining team views agree with the session list.
Where: budgets spend read, OTEL facts and Live readers, tool monitoring, secret audit
- [ ] Budget spend of a link and of a team counts only visible sessions, and a session with two repositories is attributed to an allowing one and counted once
- [ ] Repository and team OTEL views and tool monitoring, incl. the detail of one call, use the filter
- [ ] In Live, a hidden session leaves the team, and the owner's own session goes to "No team" when none of their teams' links allows it; only the placement SQL changes, not the tree builder
- [ ] The team secret audit leaves out hidden sessions, and the "others" counts include a teammate's session only when a shared team sees it

### Chunk 7 — Client: Repositories tab and Summary banner
Everyone sees how a link is filtered; owner and managers see why a session is visible or hidden.
Where: the team Repositories tab, the session Summary tab, their API clients and models
- [ ] The Repositories tab shows policy, expressions and the applying / failed states as in the wireframe, and refreshes until the rules are applied
- [ ] A missing `sessionRules` is shown as unfiltered
- [ ] The Summary tab shows one banner line per entry, in the team view and in the personal view, and names the repository when a team has two entries
- [ ] An empty list or a failed route leaves the Summary tab without the banner and otherwise unchanged

### Chunk 8 — Client: rules dialog
Owner and managers edit a link's policy and rules.
Where: a new dialog next to the team Repositories tab
- [ ] The dialog builds, groups, negates, edits and removes rules, and shows the expression as text; a saved rule opens as the same tree
- [ ] Keys and values are suggested from the tag-values route; an unseen one can be typed, is marked "not seen yet" and can be saved
- [ ] A key or value that Log Hub never stores (ignored prefix or too long) shows the warning of the Visual/UX notes
- [ ] "N of M sessions will be visible, K of them untagged" reflects the unsaved policy and rules
- [ ] An incomplete or invalid rule blocks Save and shows which rule is wrong, for client checks and for a server 400

### Chunk 9 — Contract rows and scenarios
The acceptance criteria are covered by the allowed kinds of tests.
Where: `server/test/contract/registry`, `tests/scenarios`
- [ ] Registry rows cover every new and changed route, incl. role refusals and the invalid-expression answer
- [ ] `s-team-05` covers AC-1 to AC-3, AC-6 to AC-9, AC-12, AC-16 and AC-19 to AC-21
- [ ] A step proves AC-15: sessions above the cursor of an unfinished recalculation are in no team view
- [ ] Steps in `s-otel-01` cover AC-10, AC-11, AC-13 and AC-14
- [ ] Steps in `s-budg-01`, `s-m2m-01` and `s-slife-07` cover AC-18, AC-17 and the removal of match rows

### Chunk 10 — Knowledgebase and user docs
Developers and users can find how the rules work.
Where: `docs/knowledgebase`, `user-docs`
- [ ] A new KB article `team-session-rules.md`, listed in the index, covers the filter, the evaluation, the lock order and the queue, and says how a new team read must filter
- [ ] The KB articles on tables, endpoints, budgets, OTEL tabs, the Live tree, repository identity and the DB state match the change
- [ ] User docs explain the rules in the team, tagging, budget and M2M pages, incl. that untagged sessions follow the default policy, that a tag over the 500-tag limit cannot match, and that the view fills up while rules are applied
- [ ] The in-app help and the OpenAPI document are regenerated
