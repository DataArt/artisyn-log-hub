---
type: "Task"
title: "Secret Leak Audit in Session Transcripts"
description: "Server-side scan of uploaded transcripts for reliably recognisable secrets, each finding attributed to its source (prompt, sent into a tool, tool output, file read), with a repo audit report and an 'it was me / OK' status."
---

# 2026-12-06: Secret Leak Audit in Session Transcripts

**Status:** done
**Archived:** 2026-12-08
**Priority:** medium
**Type:** feature
**Module(s):** server | client | hook (deny-rules field only)
**Owner:** denis.tsyplakov
**Created:** 2026-12-06
**Tracker:** GH-201 https://github.com/DataArt/artisyn-log-hub/issues/201

## Description

Raw idea (verbatim):

> Secret leak audit in session transcripts — catch only what can be caught reliably. Server-side
> background scan (house SKIP LOCKED + lease job after ingest, incremental on append, backfill via
> rebuild governor) of claude/claude-subagent transcripts with the secretlint library (MIT, pure JS,
> no binaries) + custom rules (AWS key ID with enableIDScanRule, JWT, Google API key, Jira/Confluence
> DC PAT validated by base64 decode, Azure DevOps PAT, YouTrack perm token, Atlassian ATATT token, Log
> Hub API key format 2). No live key verification (no network calls). Passwords in prose are out of
> scope (cannot be recognised). Each finding is classified by SOURCE in the transcript: user prompt
> (critical), secret sent INTO a tool (into:shell / into:mcp / into:file-write — separate marked
> category), tool output (out-of:shell/mcp/web), file read (informational only — reading
> .env/application.properties is not a finding), attachment/other. Store no secret values: rule,
> mask, HMAC fingerprint (server secret) to link the same secret across sources/sessions, location
> (session, line, tool, file path / command with value replaced). Separate cheap detector: key-named
> file (*.key, *.pem, pat.*, id_rsa …) staged/tracked in git, from the session git-status context.
> Repo setting: list of secret files, default from Claude Code permissions.deny Read(...) rules. UI:
> repo audit report (owner-only details; team aggregates only in transparent mode, current members),
> per-finding button "this was me / OK" (status, never hidden — Show don't limit) and a separate page
> listing what the user marked OK. Optional later: hook UserPromptSubmit check with a few precise
> regexes (opt-in in log-hub.json, warn or block before the prompt is sent; PoC: 19 us avg per
> prompt).

Why: Log Hub exists to show what data is exposed to the model and to tools
(`docs/product-kb/product-purpose-and-data-capture.md`). Existing transcript scanners (shhh,
scan-for-secrets, Claudoscope, ai-secret-scout, Bagel, tokenix) only say "a pattern matched in a
file". Log Hub can say **where the secret came from and where it went**: typed into a prompt, read
from a file, printed by a command, then sent into a Bash command or an MCP call — across sessions
and people. Listed as a deferred idea in `docs/product-kb/competitive-research/gap-closing-plan.md`
("Transcript secret/credential audit (ccboard)").

Capture stays full: this feature analyses stored data, it never redacts or drops anything on the
capture path.

## Functional Requirements

**Detection**

- FR-1: Scan engine is the secretlint library (`@secretlint/core` + `rule-preset-recommend`) used
  in-process on the server; no external binary.
- FR-2: Custom rules on top of the preset, all listed with their shapes in
  [secret-rules.md](secret-rules.md):
  - Group 0: AWS Access Key ID (`enableIDScanRule: true`), JWT, Google API key (`AIza…`), Jira /
    Confluence Data Center PAT (44-char base64 that decodes to `<numeric id>:…`), Azure DevOps PAT,
    YouTrack permanent token (`perm:` / `perm-`), Atlassian API token (`ATATT3…`), Log Hub API key
    format 2, private keys (FR-2a);
  - Group 1: precise formats the preset lacks (Anthropic admin / OAuth, other AI providers, GitLab
    non-PAT tokens, PyPI, Azure, Google OAuth, cloud / infra, SaaS webhooks and keys, Kubernetes,
    AWS session token, package-manager credential files) plus the GitHub CRC32 checksum check;
  - Group 2: context detectors (category `context`) — curl auth headers, secret-named shell
    assignments, DB passwords on a command line, git URLs with credentials, secret-named MCP
    arguments, output of token-printing CLIs, credentials written through a CLI, environment dumps,
    credential file reads (added to the FR-12 default list), PKCS#12 passwords;
  - Group 3: keyword detectors (category `keyword`, "low confidence" chip, one severity lower) for
    providers with no token prefix (Mistral, Cohere, DeepSeek, Datadog, JFrog, …).
  Shared filters drop placeholders and documentation examples; a value matched by several rules is
  one finding under the most specific rule. Shapes marked **verify** in the catalogue are checked
  against provider docs before the rule ships.
- FR-2a: Private keys are mandatory, beyond the preset's `privatekey` rule (which needs the whole PEM
  body): a `-----BEGIN [RSA |EC |DSA |OPENSSH |ENCRYPTED ]PRIVATE KEY-----` or
  `-----BEGIN PGP PRIVATE KEY BLOCK-----` header followed by at least one line of key body (base64,
  ≥ 40 chars) is a finding even when the block is cut off (`head`, a truncated tool output) or its
  line breaks are written as literal `\n` (a key pasted into JSON / code, e.g. a service-account
  `private_key`). A PuTTY `PuTTY-User-Key-File-` header with a `Private-Lines:` body counts too.
  `ENCRYPTED PRIVATE KEY` is a finding of one severity lower. A bare header with no body (a mention
  in code or docs) is not a finding. The mask is the header type plus the body length, no body
  characters.
- FR-2b: Team secret patterns. The team owner adds the team's own key formats as regular
  expressions (Team › Settings › Secret patterns); there are no server-wide custom patterns. Each
  pattern has a name, the regex, a severity, and example strings: at least one that must match and
  optionally ones that must not. The page shows ready examples to copy (prefix + fixed length,
  prefix + base64 range, a key inside an assignment). Saving runs the examples and shows the result
  with the mask; a pattern whose examples fail cannot be saved. Patterns apply to every repository
  of the team (team members' sessions in team repositories). Safety: the regex is rejected on save
  if it has nested quantifiers or backreferences, and runs with a per-transcript time limit; a
  pattern that hits the limit is disabled and shown as disabled with the reason. Adding or changing
  a pattern bumps the team's pattern version, which re-scans the team's sessions under the rebuild
  governor. Findings of a team pattern behave as any other (mask, HMAC, OK actions); members see the
  pattern list read-only.
- FR-2c: All detection — preset, Groups 0–3, private keys, placeholder filter and the team pattern
  engine — is one algorithm (`secret-detection`) with one algorithm doc and one rows file; every rule
  has match and non-match rows. Fixture values are generated fakes, never real keys.
- FR-3: No live verification of a found key — the scan never makes a network call.
- FR-4: Out of scope: values with no recognisable shape and no context (a password in prose, a
  Markdown table). Generic `password=` / high-entropy matches outside the Group 2 contexts are not
  part of the first version.

**Attribution**

- FR-5: Every transcript line is split into string fields, each labelled with its source:
  `prompt` (user-typed text, `!` commands, slash-command args), `into:<family>` (a `tool_use` input),
  `out-of:<family>` (a `tool_result`, resolved through `tool_use_id`), `file-read`, `model-text`,
  `injected-meta`, `attachment` / other. Families: `shell`, `mcp`, `file-write`, `file-read`, `web`,
  `subagent`. The local-only `toolUseResult` duplicate is not scanned.
- FR-6: Severity by source: `prompt` critical; `into:shell` / `into:mcp` / `into:file-write` high and
  shown as a separate "sent into a tool" category; `out-of:*` medium; a value found in a file read is
  "secret in a repo file"; reading a file with no secret in the transcript is not a finding.
- FR-7: A finding stores rule, message id, source, tool name, location (session, sub-agent, line,
  timestamp), file path or command with the found value replaced by a placeholder, a mask (e.g.
  `ghp_…5A (len 40)`) and an HMAC-SHA256 fingerprint keyed by a server secret. The secret value
  itself is never stored.
- FR-8: Findings with the same fingerprint are linked: first appearance (origin), every source it
  travelled to, sessions / people / repos it appears in.

**Git-staged key files**

- FR-9: A separate detector flags a key-named file (`*.key`, `*.pem`, `*.p12`, `*.pfx`, `*.jks`,
  `*.keystore`, `*.ppk`, `id_rsa` / `id_dsa` / `id_ecdsa` / `id_ed25519`, `pat.*`) shown as staged or
  tracked in the session's git-status context. Sources: the `gitStatus` section of the system prompt
  in Claude Code's `prompt_snapshot` attachment, and `git status` output in a shell `tool_result`.
  A session with neither yields no finding from this detector. Only files `git status` lists count
  (staged `A`, modified `M` / `AM`, renamed `R`); untracked and ignored files are not findings, and a
  key file committed earlier and unchanged since is invisible to this detector (stated in the UI).
  The tab shows how many sessions had no git status.

**Processing**

- FR-10: Scan runs as a background job after ingest (house `SKIP LOCKED` + lease pattern), only over
  the appended lines for an append upload, and backfills existing sessions paced by the rebuild
  governor. List / report endpoints read only the findings table, never transcripts.
- FR-11: A rule-set version is stored with each scanned session; a new version re-scans.

**Repo settings**

- FR-12: Per-repo setting "secret files": path patterns whose read is reported (informational).
  Default: Claude Code `permissions.deny` `Read(...)` rules from the latest session that reports
  them.
- FR-12a: The hook's harness snapshot additionally sends the `permissions.deny` `Read(...)` rules
  of the three settings files it already reads (user, project, local) as a new optional field: an
  older hook sends none and an older server ignores it (backward compatible both ways). With no
  rules reported, the default list is empty and the setting page says why.

**UI**

- FR-13: Repo audit report: findings grouped by severity / source / rule, per-secret travel
  (origin → tools), session links. Details (mask, location, session link, actions) are shown only for
  findings in the viewer's own sessions; when the same fingerprint also appears in other people's
  sessions, the report shows only how many people / sessions, never their details.
- FR-14: Team view, only in `transparent` team mode and only over current members: a member sees
  aggregates (rule, source, counts) with no masks, locations or session links; the team owner also
  sees these aggregates per person. `restricted` mode shows nothing per person; the admin role grants
  no access.
- FR-14a: Joining a `transparent` team (invitation accept) warns that the team owner will see
  per-person counts of secret findings in the team's repositories.
- FR-15: Two "it was me / OK" actions: "OK, this finding" (one occurrence) and "OK, this secret"
  (every occurrence of the fingerprint, including future ones in the same sources). An OK item
  leaves the open findings list, but its count is shown there with a link to the OK page (Show,
  don't limit: never silently dropped). A new source for an OK secret (e.g. it reaches a prompt)
  re-opens it.
- FR-16: A separate page lists everything the user marked OK, with scope, time and an undo.
- FR-17: Session view shows the session's findings at their transcript position.
- FR-17b: The session page gets a **Secrets** tab. Its place depends on the session's open findings
  (findings not marked OK):
  - one or more open findings: the tab is second, right after Summary (overview group), with a red
    dot on its label;
    it lists the session's findings (rule, source, mask, line link to Logs, both OK actions,
    "Delete session…");
  - no open findings: the tab is the last tab of the bar (end of the effects group), with no dot, and reads "No leaks found";
    if some findings are marked OK it adds "N marked OK" with a link to the OK page (Show, don't
    limit);
  - session not scanned yet (backfill pending): last tab, no dot, "Not scanned yet".
  The tab is shown only to the session owner (FR-13); other viewers of the session do not see it.
  The tab order is otherwise unchanged; the tab id stays `secrets` in both places, so a bookmarked
  URL keeps working when the position changes.
- FR-17c: An MCP tool call whose input carries a secret (`into:mcp`) is highlighted red wherever the
  call is shown to the session owner (the call card in Logs, its row in the session Secrets tab),
  with an explanation naming the MCP server and tool: the value left Claude Code and went to that
  server, which may log or store it; rotate the key unless the server is fully under your control.
  The highlight uses the mask only, never the value; its OK actions are the same as for any finding.
- FR-17a: Removing a found secret from the server copy is done only by deleting the whole session
  (existing session delete, with its confirmation), offered from a finding's occurrence row; there
  is no partial redaction of a transcript. Deleting a session deletes its findings.

**Wireframes**

![Repository › Secrets — audit report (owner)](wireframes/secret-audit-report.svg)

![Repository › Secrets › Key files in git](wireframes/secret-audit-key-files.svg)

![Repository › Secrets › Marked OK](wireframes/secret-audit-marked-ok.svg)

![Team view — member aggregates, team owner per person, no-access states](wireframes/secret-audit-team-view.svg)

![Accept team invitation — secret-findings warning](wireframes/secret-audit-team-join-warning.svg)

![Session › Secrets tab — second with a red dot when there are leaks, last when there are none](wireframes/secret-audit-session-tab.svg)

![Session › Logs — findings at their transcript line](wireframes/secret-audit-session-logs.svg)

![Session › Logs — MCP call that carried a secret, highlighted red with an explanation](wireframes/secret-audit-mcp-call.svg)

![Repository › Settings › Secret files](wireframes/secret-audit-settings.svg)

![Team › Settings › Secret patterns — team regex with examples](wireframes/secret-audit-team-patterns.svg)

## Non-Functional Requirements

- Performance: scanning must not slow ingest; PoC budget ≈ 245 MB/s for the lint step on one core.
- Security / privacy: no secret value in the DB, logs, API answers or exports; masks reveal at most
  4 leading + 2 trailing characters; fingerprint is HMAC (not plain SHA-256) so short values cannot
  be brute-forced from it.
- Offline first: no network calls from detection.
- Backward compatibility: the only hook change in the main phase is the optional deny-rules field
  (FR-12a); the scan works on transcripts from any hook version.

## Acceptance Criteria

- [ ] AC-1 (FR-1, FR-3): server scan uses secretlint in-process; no outbound network request is made
  during a scan.
- [ ] AC-2 (FR-2, FR-2c): the one `secret-detection` rows file has match and non-match rows for every
  rule of Groups 0–3, including a Jira DC PAT that decodes to `<id>:…` (match) and a random 44-char
  base64 (no match), a GitHub token with a broken checksum, a `curl -H "Authorization: Bearer $TOKEN"`
  (no match: placeholder) vs a literal token (match), a `DD_API_KEY=` keyword match, placeholders
  and AWS documentation examples (no match), and one value matched by two rules (one finding).
- [ ] AC-2b (FR-2b): the rows file has team-pattern rows (a pattern with its match / non-match
  examples); a pattern with nested quantifiers is rejected; a pattern whose example fails cannot be
  saved; adding a pattern re-scans the team's sessions and its findings appear in member sessions
  of team repositories only; a non-owner sees the list read-only.
- [ ] AC-2a (FR-2a): algorithm rows: a full RSA PEM, an OPENSSH key cut after 3 body lines, a key
  with literal `\n` inside a JSON string and a PuTTY key are findings; an `ENCRYPTED PRIVATE KEY` is a
  finding one severity lower; a bare `-----BEGIN PRIVATE KEY-----` with no body is not.
- [ ] AC-3 (FR-5, FR-6): a transcript with a key in a prompt, the same key in a Bash `tool_use`, a
  token in a `Read` result and the same token in an MCP `tool_use` yields findings with sources
  `prompt`, `into:shell`, `out-of:file-read`, `into:mcp` and the matching severities.
- [ ] AC-4 (FR-6): a session that reads `.env` / `application.properties` containing no recognisable
  secret produces no finding (at most an informational "secret file read" if the path is in the repo
  setting).
- [ ] AC-5 (FR-7): the findings table, API answers and server logs contain no secret value (checked
  with the fixture's values).
- [ ] AC-6 (FR-8): the same key in two sessions of two users links to one fingerprint with origin and
  travel shown.
- [ ] AC-7 (FR-9): git-status context showing `A pat.key` produces a "key file staged in git" finding.
- [ ] AC-8 (FR-10, FR-11): an append upload scans only new lines; bumping the rule-set version
  re-scans; backfill pauses under the rebuild governor.
- [ ] AC-9 (FR-12, FR-12a): a new hook sends the deny `Read(...)` rules and, with no explicit
  setting, the secret-file list equals them; a session from an older hook leaves the list empty and
  the setting page says why; an older server accepts the new snapshot unchanged.
- [ ] AC-10 (FR-13, FR-14): owner sees details; a team member in `transparent` mode sees aggregates
  only; the team owner sees them per person; in `restricted` mode and as admin nothing per person;
  non-members get 404.
- [ ] AC-10a (FR-14a): accepting an invitation to a `transparent` team shows the per-person
  secret-findings warning; a `restricted` team shows none.
- [ ] AC-11 (FR-15, FR-16): "OK, this finding" moves one occurrence and "OK, this secret" every
  occurrence of the fingerprint to the OK page; the findings list shows the OK count with a link;
  undo restores them; a new source for an OK secret re-opens it.
- [ ] AC-12 (FR-17): the session view marks findings at their transcript line.
- [ ] AC-12a (FR-17b): a session with an open finding shows the Secrets tab second, after Summary,
  with a red dot; after "OK, this secret" on all its findings the tab moves to the end, without the
  dot, reading "No leaks found · N marked OK"; a clean session shows it last with "No leaks found";
  a non-owner viewer sees no Secrets tab.
- [ ] AC-12b (FR-17c): in the AC-3 fixture the MCP call with the token is shown red in Logs and in
  the Secrets tab, with the server and tool named in the explanation and only the mask shown.
- [ ] AC-13 (FR-17a): deleting a session from a finding's occurrence row asks for confirmation,
  deletes the session and removes its findings from the report.

## Common sense considerations

- Out of scope: a hook-side prompt check before sending (the "optional later" part of the raw idea) — dropped by the owner.
- "Team admin" means the team owner (`teams.owner_id`); teams have no other admin role.
- Scope v1: `claude` and `claude-subagent` transcript namespaces only; Codex / Copilot / OTEL bodies are later.
- Fingerprint key: HMAC-SHA256 with a key derived from `SESSION_SECRET` plus a fixed domain label (as `lh_cognito_tx` does); rotating `SESSION_SECRET` breaks cross-session linking until a re-scan, which a rule-set-version-style key id triggers.
- A value shorter than 12 characters gets a mask of rule + length only, no leading / trailing characters.
- Findings are derived data: deleted with their session, not exported; an imported session is re-scanned because it has no rule-set version.
- Findings and "OK" marks follow the repo's existing visibility (owner-private, team mode rules); the API returns 404, not 403, to a caller with no access.
- The scan job reads transcripts from storage under the rebuild governor and never runs on the ingest request path.
- New tables only (findings, scan state, OK marks, repo setting); no migration transforms existing data.
- Accepted risk (owner decision): the session transcript Log Hub already stores (full capture) keeps the secret value, and the Logs tab shows the line text as today — no masking there. The feature adds no copy of the value and does not highlight it beyond the finding marker; removal is by deleting the session (FR-17a).
- In-app help gets a `user-docs/` page for the audit report (offline first).
- Tests:
  - Algorithm: **one** algorithm test for key detection (owner decision) — doc
    `docs/knowledgebase/algorithms/secret-detection.md` + rows file
    `docs/algorithm-examples/secret-detection.json`, covering every rule (preset, Groups 0–3,
    private keys, filters, team patterns) and source attribution / severity (AC-2, AC-2a, AC-2b,
    AC-3, AC-4).
  - API contract: registry rows for every new route.
  - Scenario: a **dedicated new scenario** for the secret audit (owner decision; a genuinely new
    feature no existing scenario covers). It uploads a fixture session through the real hook path
    holding fake values for every rule (custom rules, a full and a cut-off private key, a key with
    literal `\n`), in a prompt, a Bash call, a file read, an MCP call and a staged key file in git
    status, plus a clean session, and walks AC-5 – AC-13: no value in DB / API / logs, fingerprint
    link across two users, Secrets tab second with a red dot vs last with "No leaks found", red MCP
    call, a team secret pattern added by the owner and its re-scan, both OK actions and undo,
    team transparent / restricted / admin / non-member views, the
    join warning, deny-rules default, delete session. Fixture values are generated fakes, never
    real keys.

## Open Questions

None.

## Notes

**2026-12-06:** PoC `docs/pocs/2026-12-06-2022-transcript-secret-scan/` — speed, attribution and
rule gaps measured; see its README "Result" and "Consequences for the feature". Evidence trail
(PoC numbers, the real `pat.key` session): [notes.md](notes.md).

**2026-12-07:** PoC `docs/pocs/2026-12-07-0013-secretlint-esm-load/` — the ESM-only secretlint loads in
the CommonJS server at runtime and in the `ncc` bundle as is, and under jest once the secretlint tree
joins the `jose` transform exception; its `message` carries the secret (never stored); a team regex
is cut off in-process by `node:vm` `timeout` (catastrophic patterns stopped at ~62 ms with a 50 ms
limit, 0.34 ms per call overhead).
