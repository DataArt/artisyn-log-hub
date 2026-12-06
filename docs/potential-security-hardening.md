---
type: "Note"
title: "Potential Security Hardening"
description: "Security hardening ideas that were deliberately left out of 1.6.0: remaining findings of the 2026-12-04 pre-launch review and features built for 1.6.0 and then dropped. Nothing here is planned yet; pick an item and open a task for it."
tags: [security, backlog, hardening]
generated: { by: "claude-opus-5-5", at: "2026-12-05T04:00:00+04:00" }
---

# Potential Security Hardening

Ideas only — none of this is scheduled. When an item is picked up, open a task for it with
`/adlc-lh:scratch` and move the text there.

The `SEC-NN` ids refer to the 2026-12-04 pre-launch review. The findings, with locations and
suggested fixes, are in the gitignored report `docs/security-audit/2026-12-04-public-deploy-audit.md`
(decisions per finding: `docs/security-audit/2026-12-04-sec-decisions.md`); ask the owner for a copy.
This repository is public: do not copy exploit details into this file, commits, PR descriptions or
GitHub issues.

Every item must keep the project rules: backward compatible with older hooks and servers (CLAUDE.md
"Hook API" / "Compatibility"), and any new limit has a default that changes nothing for existing
installs and a stricter value only under `REQUIRE_SECURE_CONFIG=true`.

## 1. Secret redaction in uploaded session data (high)

Findings `SEC-36`, `SEC-37`, `SEC-38`, `SEC-61`. Session data can contain credentials that a
developer's tools printed or read; Log Hub should neither store nor show them. Should ship before
client users are onboarded to a public instance.

- The hook redacts well-known secret shapes (tokens, keys, passwords in common config and CLI forms)
  in every upload kind before it leaves the laptop, replacing each with a marker that names the kind.
- The hook's own configured API key is always redacted, by exact match.
- MCP server configs in the harness snapshot carry no credentials in arguments, headers, environment
  values or URLs.
- Hook-status and code-inventory events carry no local log lines or absolute paths beyond what the
  views need.
- The server applies the same redaction as a fallback for older hooks and marks a session where it
  redacted something, so the owner is told (show, don't hide).
- Tests: redaction rules as algorithm rows run by both hook and server table tests; a scenario
  uploading sample secrets through a current and a frozen old hook.

## 2. Team membership and roles (medium)

Findings `SEC-18`, `SEC-19`, `SEC-39`, `SEC-40`, `SEC-44`, `SEC-45`, `SEC-62`. These paths only
matter between signed-in users; today all users are staff. Settle them before outside users join
shared teams.

- Invitations: decide which domains a force-invite may create users for; invite answers do not
  reveal which emails are registered; the acknowledgement gate applies in transparent teams too.
- Decide who may create teams, and what a team owner who is not an admin may see instance-wide.
- Ownership transfer and manager / trainer grants that widen access over a member's history notify
  the member.
- Joining a transparent team does not expose earlier members' full history without their knowledge;
  existing members are told about new members.
- Deleting an account does not remove other users' team links or teams beyond what the user owned.
- Team tool-monitoring capture: credential CLIs are metadata-only on the laptop, fuller capture needs
  the member's local consent, team views mask tool output for roles without prompt access.

## 3. Hook laptop-side hardening, round 2 (medium)

Findings `SEC-31`, `SEC-41`, `SEC-42`, `SEC-71`. Hook 3.5.0 closed the high-severity laptop paths;
these are the remaining medium ones.

- The post-turn `claude -p` call keeps its isolation on every supported Claude Code version, or does
  not run; server-provided prompt text cannot change what the call may do.
- On Windows the hook resolves `claude` to an absolute path, never from the repository's working
  directory.
- The per-user OTEL receiver accepts data only from Claude Code processes carrying a per-install
  token, and warns when that check fails.
- A repository-shipped plugin cannot replace the shared per-user receiver of other projects.

## 4. Server load guards, round 2 (medium)

Findings `SEC-22` (per-user quota part), `SEC-26`, `SEC-27`, `SEC-29`, `SEC-59`. 1.6.0 bounded the
anonymous surface (key before body, bounded inflate, bounded counters); these items need a valid
account or key.

- Per-user upload-queue quota and fair claiming, so one key holder cannot starve other users' ingest;
  a refused upload names the limit.
- User-supplied patterns evaluated on the server (file categories and similar) run with a time or
  complexity bound.
- Import jobs: a concurrency limit, and the archive is streamed instead of held in memory.
- Repository-wide recomputes are single-flight and do not load every session body at once.
- Outbound fetches (pricing, npm, GitHub, OpenRouter) cap the response size.
- `LoginBackoffService` and `AuthRateLimitService` move onto `common/bounded-counter.ts`.

## 5. Supply chain and CI (medium)

Findings `SEC-32`, `SEC-43`, `SEC-57`, `SEC-68`, `SEC-72`.

- The hook installer a laptop runs is checked (hash or signature) before it runs; the downgrade guard
  asks before it downloads and runs another installer version.
- CODEOWNERS covers build, release, server, client and lockfile paths; the branch ruleset requires
  code-owner approval with no bypass; releases use an environment with required reviewers.
- The image build installs dependencies without install scripts, pins base images by digest and
  installs build tools from lockfiles only.
- Known, unreachable Snyk findings are recorded in `.snyk` with a reason and an expiry.
- CI jobs that hold scan tokens never run pull-request code with those tokens.

## 6. Ingest ownership checks and fail-closed mode guard (medium)

Findings `SEC-21`, `SEC-65`.

- An upload that names a parent session is linked to it only when the parent belongs to the
  uploading user; otherwise it is handled like an upload into another user's session (see
  `docs/knowledgebase/hook-api-versioning.md` § "Uploads into another user's session"), without
  confirming that the parent exists.
- `AuthModeGuard` refuses a route without `@AllowedAuthModes` metadata (fail closed). No route
  triggers this today.

## 7. Built for 1.6.0, then dropped (2026-12-05)

These were implemented in the 1.6.0 hardening task and removed by the product owner before release,
either as not worth their complexity or because they break existing installs. Listed so the idea is
not lost; reopen only with a clear need.

- **API-key Rotate.** A "Rotate…" action issuing a format-2 key with the same name and expiry. Dropped
  as redundant with Generate (it also had to rename the old key). Format-1 keys stay marked
  "old format".
- **Per-member consent for team repositories (old FR-5).** Each member opted in per repository URL,
  with a join/link time window. Teams now see current members' data on linked URLs (FR-1…FR-4).
- **`security_events` table.** Persistent rows for user disable/enable, email rename, Cognito refusals
  and binding clears, with no screen. The events stay as masked log lines.
- **Absolute session lifetime (`SESSION_ABSOLUTE_LIFETIME_HOURS`)**, **DB statement timeout and pool
  acquire timeout (`DB_STATEMENT_TIMEOUT_MS`)** and **analytics date-range cap
  (`ANALYTICS_MAX_RANGE_DAYS`)** — opt-in limits nobody needed yet.
- **Non-root container by default.** The image ran as `node` (uid 1000) with a read-only code tree and
  a compose step that chowned the data folders. Dropped because existing root-owned data folders broke
  on upgrade outside the shipped compose file. Operators can still run it non-root via `user:` /
  `read_only:` (see `user-docs/security-hardening.md`). A safe way back would be an entrypoint that
  fixes ownership as root and then drops to `node`.
- **Hook reads `serverUrl` / `apiKey` only from `log-hub.local.json`.** Dropped because teammates who
  get a new hook through `git pull` with `serverUrl` only in the tracked `log-hub.json` would silently
  stop uploading. New installs write `serverUrl` to the local file; existing tracked values keep
  working. A safe way back would be a one-time automatic move of the tracked value into the local
  file by the hook itself.
