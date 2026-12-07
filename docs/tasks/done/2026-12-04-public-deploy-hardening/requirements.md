---
type: "Task"
title: "Security Hardening Before the Public AWS Deploy"
description: "Fix the blocking items of the 2026-12-04 pre-launch security audit (tenant isolation, Cognito identity binding, ingest DoS, upload path handling, hook-side config trust) and define the must-have AWS settings for the internet-facing instance"
---

# 2026-12-04: Security Hardening Before the Public AWS Deploy

**Status:** done
**Archived:** 2026-12-07
**Priority:** high
**Type:** feature
**Module(s):** server, client, hook, installer, deployment docs
**Owner:** denis.tsyplakov
**Created:** 2026-12-04
**Tracker:** GH-203 https://github.com/DataArt/artisyn-log-hub/issues/203

## Description

Log Hub is about to be deployed as **one shared, internet-facing instance for all DataArt
engagements**:

- CloudFront + WAF (`artisyn.dataart.com`)
- API Gateway HTTP API
- VPC Link and an internal ALB
- ECS Fargate
- RDS PostgreSQL

Users sign in with `AUTH_MODE=cognito-oauth` through the Artisyn Portal Cognito pool. Today the pool
holds DataArt staff only; selected client people will be added later. Developers install the hook
from this public server and upload from any network, off VPN.

A pre-launch security audit of release v1.5.5 (commit `8cf3e53`) was run on 2026-12-04. Its
verdict was **NO-GO as is**: 1 critical, 10 high and 34 medium findings, none refuted, and 7
reproduced live. The deploy waits for this task.

**The full report is deliberately kept out of git**, because this repo is public. Implementers read
it locally:

- `docs/security-audit/2026-12-04-public-deploy-audit.md`: findings `SEC-01`…`SEC-72` with file and
  line, scenario and suggested fix;
- `docs/security-audit/2026-12-04-infosec-summary.md`: the one-page summary for InfoSec.

The folder is gitignored. Ask the owner for a copy if you do not have it. This document names
findings only by their `SEC-NN` id and by the required behaviour. Do not copy exploit steps here,
into commits, PR descriptions or GitHub issues until the fixes are released.

The task has two parts:

- **A.** Code fixes for the blocking findings, plus the medium findings that the target topology
  makes mandatory.
- **B.** A must-have settings list for the AWS deployment, shipped as product documentation so
  the infra team can apply it and InfoSec can check it.

The main threat for the first deploy is **an attacker on the internet with no account**. The work
is ordered by that threat (see "Priority by attacker" below), not by the order of the FR numbers.

## Functional Requirements

### Priority by attacker

FR numbers are stable ids; FR-28 and above were added for the anonymous surface and are listed in
A0. Do the tiers in this order. All tiers, P2 included, ship in **one release**, and that release
gates the first deploy.

- **P0: anonymous requests to the server.**
  - FR-7 and FR-8 (SEC-04): no body is read before the key check.
  - FR-15 (SEC-14): no cached `/api` response can reach another caller.
  - FR-28…FR-33: the rest of the anonymous surface.
  - Part B edge items:
    - WAF rate rules and the `Content-Encoding` block;
    - origin reachable only through CloudFront;
    - HTTPS only;
    - `/health*` blocked at the edge;
    - a correct `TRUST_PROXY` (SEC-55).
- **P0: the gate between anonymous and signed in.** Nothing may let an outsider become a user:
  - FR-14 (SEC-17): an unset `AUTH_MODE` falls back to open password signup, and on an empty DB
    the first user becomes admin;
  - FR-11 (SEC-05) and FR-34 (SEC-49): Cognito identity binding and the allowed IdPs;
  - FR-29 (SEC-47): API keys that cannot be guessed;
  - the Cognito items of part B: self sign-up off, no client writes email, allowed IdPs only;
  - `ALLOWED_EMAIL_DOMAINS`.
- **P0: limit the damage if the gate fails.**
  - FR-9 (SEC-08), together with the non-root, read-only container (SEC-34).
  - The reason: a guessed or leaked key plus SEC-08 lets an outsider replace the installer the
    server hands out. That means code execution on every laptop that installs or upgrades from it.
- **P1: an outsider acting through a victim's browser, network or repository.**
  - SEC-12, tracked by `2026-10-20-csrf-origin-check`, and FR-35 (SEC-13): a hostile page on
    `*.dataart.com`.
  - FR-20, plus a FR-25 decision on SEC-32 and SEC-33: installer integrity and plain http.
  - FR-19…FR-22: a hostile repository on a developer laptop. The attacker needs no Log Hub
    account.
- **P2: signed-in insiders.** FR-1…FR-4, FR-6, FR-10, FR-12, FR-13, FR-16, FR-17, FR-23 (FR-5 and
  FR-18 were dropped on 2026-12-05).
  - Today only DataArt staff can sign in, but SEC-01 is critical, so these ship in the same
    release.

### A. Code fixes

#### A0. Anonymous internet surface (SEC-13, SEC-30, SEC-46, SEC-47, SEC-48, SEC-49, SEC-52, SEC-53, SEC-54)

- **FR-28** The `?v=` parameter of the installer download never changes what the server considers
  the latest hook version. The baseline comes from the bundled version, or from authenticated
  uploads stored in the DB, so all tasks agree. The installer route stops writing
  `latest-hook-version.json` into the served static dir, but still serves the tarball. Scenario
  `s-hook-09` and the `f14-repositories` contract row are updated.
- **FR-29** API keys and failed key attempts:
  - new keys carry at least 128 bits of secret;
  - failed attempts are throttled per source with 429 and `Retry-After`, and logged as a count per
    window rather than one line per attempt. The source is the client IP resolved through
    `TRUST_PROXY`. Only failed attempts are counted, and a request with a valid key is never
    throttled, so one stale key behind an office NAT cannot block colleagues;
  - a new key has the form `<slug>-<partA>-<partB>`:
    - `slug` is the existing 6-character lookup prefix, not a secret;
    - `partA` and `partB` each carry at least 128 bits of secret on their own, for example
      26 base36 characters generated without modulo bias;
    - `partA` is hashed with argon2id (BLAKE2b-based), and `partB` with salted SHA3-256 (Keccak
      sponge), in separate columns;
    - breaking one hash algorithm still leaves at least 128 bits behind the other;
    - a key is accepted only when both hashes match. The cheap SHA3 check of `partB` runs first,
      with a constant-time compare, and argon2id runs only when it matches. Anonymous guessing
      therefore never triggers argon2. Timing shows only whether all of the 128-bit `partB`
      matched, which does not help guessing;
  - `api_keys.format_version` tells formats apart: existing rows are `1` and new keys are `2`;
  - backward compatibility:
    - format-1 keys keep working unchanged until their owner deletes them. They have no forced
      expiry and are never revoked automatically. The UI only marks them "old format" (a badge and
      a banner); there is no rotate action — a user who wants a format-2 key generates a new one and
      deletes the old (decided 2026-12-05: Rotate was dropped as redundant with Generate). They
      phase out naturally as users re-issue keys;
    - old hooks work with format-2 keys, because hooks treat the key as an opaque string;
    - after a rollback to a release older than this one, format-1 keys keep working and format-2
      keys are rejected. The release notes say so;
  - user passwords get a separate hashing function with OWASP Argon2 parameters and a rehash on
    login. The API-key argon2id step keeps today's cheap parameters, so ingest cost does not grow.

  ![My API Keys: old-format key hint (FR-29; the wireframe's Rotate button and its hint were dropped on 2026-12-05)](wireframes/api-keys-legacy-rotate.svg)
- **FR-30** An anonymous `GET /api/v1/auth/cognito` writes no DB row: the state lives in a signed,
  short-lived cookie. A callback with unknown or expired state is refused without calling the
  Cognito token endpoint.
- **FR-31** The public health check does not open a DB connection per anonymous call; it uses a
  cached result or a liveness path. ~~Version, commit, branch and build time
  (`/health/version`, `/static/build-info.json`) are shown only to signed-in users. Before closing
  them, check the hook-api-versioning matrix: if a released hook or installer reads them
  anonymously, it keeps getting the version number and nothing more.~~ **Partly dropped on
  2026-12-05 by the product owner:** `/health/version` and `/static/build-info.json` stay public,
  exactly as before the task (it had been implemented as a 401 for anonymous callers and was
  reverted). The cached `/health` DB probe stays.
- **FR-32** Anonymous traffic cannot flood or forge the logs:
  - anonymous 401 and 404 answers are counted, not logged one per request;
  - logged URLs are truncated and their control characters escaped;
  - file logs rotate by size;
  - the Cognito callback `error` value is matched against an allow-list.
- **FR-33** The request-rate tracker, the failed-key counter (FR-29) and the anonymous 401/404
  counters (FR-32) use bounded memory whatever the traffic: a fixed-size structure per worker, IPv6
  grouped by /64, and windows that expire.
- **FR-34** Log Hub trusts Cognito, but only for sign-ins from the providers it names. Today
  `COGNITO_IDENTITY_PROVIDER` is only a hint in the authorize URL, so a caller can remove it and
  pick any IdP the app client allows.
  - The new `COGNITO_ALLOWED_PROVIDERS` is a comma-separated list of Cognito IdP names, for
    example `DataArt`.
  - When it is set, the verified ID token must carry an `identities[]` entry whose `providerName`
    is in the list. Otherwise the sign-in is refused with a clear message and a logged security event.
  - A token with no `identities` claim is a native pool user. It passes only when the list
    contains `COGNITO`.
  - Optional `COGNITO_PROVIDER_EMAIL_DOMAINS` binds email domains to providers (for example
    `DataArt:dataart.com`). An email in a bound domain is accepted only from its provider.
    The reason: the pool federates more than one external IdP, and an administrator of any of
    them can issue any email address. `ALLOWED_EMAIL_DOMAINS` alone does not stop that.
  - Without the variables, sign-in behaves as today. Under `REQUIRE_SECURE_CONFIG=true`,
    `COGNITO_ALLOWED_PROVIDERS` must be set, or startup is refused.
  - Remaining trust: Log Hub sees the provider name, not the upstream tenant. Whoever administers
    the pool can re-point the `DataArt` IdP elsewhere. Pinning the Entra tenant would need the pool
    to map `tid` into an attribute; that is a possible follow-up.
- **FR-35** With a Secure cookie, the session cookie name carries the `__Host-` prefix, so a
  sibling subdomain cannot shadow it. Switching the name signs users out once, and that is
  acceptable.
  - The prefixed name is used only when the cookie is actually Secure (under `secure: 'auto'`, the
    name is chosen per request or the cookie is made statically Secure).
  - `Path=/` and no `Domain`.
  - Every place that reads or clears the cookie by name uses one shared constant.
  - The switch also clears the old `connect.sid` cookie.

#### A1. Tenant isolation in team views (SEC-01, SEC-02, SEC-03, SEC-35, SEC-63, SEC-64)

- **FR-1** A team-context read (`?teamId=` on any repository, session, logs, parts, delta,
  analytics, reports, OTEL, tool-monitoring, hook-state, summary or export route) returns data only
  from repository rows owned by **current members** of that team. A `repoId` chosen by the caller is
  never trusted on its own. There is no fallback to the requested row when no member owns the URL.
- **FR-2** In a transparent team, a session's logs are visible only when the session owner is a
  current member of the team.
- **FR-3** Linking a repository URL to a team is allowed only when a current member already has
  uploaded data for that URL, or only through an explicitly approved path. Arbitrary URLs cannot be
  linked.
- **FR-4** Removing a team's repository link **unlinks only**. It never deletes repositories, logs,
  sessions, tags, budgets or part-cache folders of anyone, and it never touches users outside the
  team. Any data purge is a separate action, limited to the data owner or the site admin.
- **FR-5** *Dropped on 2026-12-05 by the product owner.* It asked for per-member consent before a
  team sees a member's sessions on a repository URL, with a session-time window (sessions started
  after both the join and the link time) and a disclosure listing the covered repositories. It was
  built and then removed completely; a team sees every current member's sessions on its linked URLs
  (FR-1, FR-2) under its access mode. The wireframe `wireframes/repo-share-consent.svg` and the
  "Shared by members" column of `wireframes/team-repositories-unlink.svg` belong to it and are not
  built.

  ![Team Repositories tab: unlink only, refused link (FR-3, FR-4; the "Shared by members" column was dropped with FR-5)](wireframes/team-repositories-unlink.svg)
- **FR-6** An unauthorized object access answers in a way that does not reveal whether the object
  exists. Use the same status for "no such id" and "not yours".

#### A2. Ingest robustness (SEC-04, SEC-08, SEC-22, SEC-24)

- **FR-7** On every log-ingest and hook API route, the API key is validated **before** any body
  sniffing, decompression or parsing. Anonymous requests are rejected without reading the body.
  This is backward compatible: every hook version sends the header.
- **FR-8** Decompression is bounded:
  - the size limit and the ratio cap apply to decompressed bytes;
  - the default inflated limit still accepts the largest body any released hook sends (10 MB chunks
    before 2.6.1, unchunked bodies before 1.8.0), and the code clamps it to a hard maximum. A lower,
    realistic value (tens of MB) applies only under `REQUIRE_SECURE_CONFIG=true` or an explicit env
    value;
  - the compression ratio is capped at a value measured on real NDJSON uploads, with headroom;
  - gzip is decoded as a stream, not with a synchronous whole-body inflate;
  - encodings the hook never sends (`br`, `zstd`) are refused on ingest routes.
- **FR-9** `uploadId` must be a UUID, and any other value gets a 400. This is backward compatible:
  every hook sends `crypto.randomUUID()`. On top of that, every staging read, write and unlink
  checks that the resolved path stays inside the staging directory.
- **FR-10** Ingest metadata is validated:
  - `sessionId` and `type` lengths and formats are checked;
  - `type` comes from an allow-list. The allow-list, the `sessionId` pattern and the maximum
    lengths are the union of what every released hook sends. They are recorded in
    `docs/knowledgebase/hook-api-versioning.md`, and a value a released hook sends is never removed;
  - a failed queue insert removes its staged file;
  - an upload row that keeps killing workers (repeated lease reclaim) is quarantined, not retried
    forever.

#### A3. Identity and accounts (SEC-05, SEC-09, SEC-16, SEC-17)

- **FR-11** For Cognito, the account is bound to the provider subject (`iss` + `sub`), stored on
  first sign-in under a unique index. A sign-in whose email maps to an account already bound to a
  different subject is refused. The fallback from `COGNITO_EMAIL_CLAIM` to `email` is opt-in. When
  the `email` claim is used, `email_verified` must be true. Email addresses must be ASCII.
- **FR-12** In OAuth modes, admin email rename either is disabled or cannot be used to change which
  person signs in to an account. Self-rename and rename to the acting admin's own identity are
  blocked. A rename revokes the renamed user's sessions and logs a security event (one masked app-log
  line; since 2026-12-05 security events are not stored in the DB).
- **FR-13** ~~Sessions have an absolute lifetime on top of the rolling idle timeout. It is
  configurable: off by default, and 12 h under `REQUIRE_SECURE_CONFIG=true`. Existing sessions count
  their age from the migration time, so nobody is signed out by the upgrade.~~ The absolute
  lifetime was dropped on 2026-12-05 by the product owner; sessions keep only the rolling idle
  timeout. The user disable below stays.

  A user can be disabled so that both cookie sessions and API keys stop working at once:
  - admin-only disable and enable actions in the admin users UI, with matching routes;
  - disabling revokes the user's sessions and rejects their API keys without deleting them. It
    also refuses Cognito sign-in and identify, keeps owned data and logs a security event;
  - the API-key effect reuses the existing key-cache invalidation (`apiKeyCache.deleteByUserId` and
    the cluster IPC), not a users query on every ingest request;
  - enabling the user again restores their keys;
  - the part B offboarding step points to this action.

  ![Admin Users tab: Disable / Enable and guarded email rename (FR-12, FR-13)](wireframes/admin-users-disable.svg)
- **FR-14** An opt-in strict startup check, `REQUIRE_SECURE_CONFIG=true`, refuses to start with:
  - an unset or `none` `AUTH_MODE`;
  - a non-Secure cookie;
  - a weak or known `SESSION_SECRET`;
  - a non-https `PUBLIC_BASE_URL`.
  Existing installs without the flag behave as today.

#### A4. Multi-task correctness that is also security (SEC-14, SEC-15, SEC-23, SEC-28)

- **FR-15** Every `/api/*` and `/health*` response carries `Cache-Control: no-store`.
- **FR-16** Revoking an API key takes effect on every ECS task within a bounded time (about 60 s),
  for example through a cache TTL with a DB re-check or Postgres `LISTEN/NOTIFY`. The re-check is a
  cheap row lookup (revoked, disabled, expiry), never a repeated hash compare.
- **FR-17** The public deployment runs as **a single ECS task**. Upload staging, export/import
  staging and the part cache stay on that task's local volume. The docs state that running more than
  one task needs shared storage first. That is out of scope for this task. The decision is recorded
  in the KB.
- **FR-18** *Dropped on 2026-12-05 by the product owner* (it had been implemented and was removed
  completely: `DB_STATEMENT_TIMEOUT_MS`, `DB_POOL_ACQUIRE_TIMEOUT_MS` with its 503, and
  `ANALYTICS_MAX_RANGE_DAYS` with its analytics/report 400s). Original text:
  ~~DB queries have a `statement_timeout` and a pool acquire timeout that answers 503. Analytics
  date ranges are capped. The `statement_timeout` applies only to request-path queries; startup
  migrations and background jobs are exempt. The timeout and the date-range cap are off by
  default and on under `REQUIRE_SECURE_CONFIG=true` or an explicit env value.~~

#### A5. Hook and laptop side (SEC-06, SEC-07, SEC-10, SEC-11)

- **FR-19** No hook setting is taken from the config of a git root other than the one the hook was
  installed for. ~~`serverUrl` and `apiKey` are never taken from a repo-tracked `log-hub.json`.~~
  **Partly dropped on 2026-12-05 by the product owner as breaking:** teammates who get the new
  hook through `git pull` with `serverUrl` only in the tracked file would silently stop uploading.
  The hook keeps reading `serverUrl` / `apiKey` from both files (local wins, as before); only a
  fresh `install` writes `serverUrl` to `log-hub.local.json`; `install` / `upgrade` never move or
  clear a tracked value; there is no "ignored" warning. `requireHttps` stays local-only. The
  struck-through sub-bullets below about moving and warning are dropped with it.
  - `telemetryDir` and the model keys stay readable from the tracked file of the installed git
    root, because that file is their documented team-shared home. They pass the FR-20 path check
    and the FR-22 allow-pattern first.
  - ~~`install` and `upgrade` move a `serverUrl` that an older installer wrote into the tracked file
    over to the gitignored `log-hub.local.json`, and print what they moved.~~ *(dropped 2026-12-05)*
  - ~~A tracked `serverUrl` the hook ignores produces one warning per session that names the fix
    (run `upgrade`).~~ *(dropped 2026-12-05)*
- **FR-20** UNC paths and absolute paths outside the repo are rejected for `telemetryDir`.
  - A non-loopback plain `http://` server URL gives a warning by default, so documented LAN
    installs keep uploading.
  - It is refused only when `requireHttps` is set in the local hook config. The installer writes
    that setting when it installs from an `https` server.
  - Both the installer and the hook check the URL, and the message names the fix.
- **FR-21** The hook never starts project-scope (`.mcp.json`) MCP servers that Claude Code has not
  approved. Probes run without a shell and with a minimal environment.
- **FR-22** Model names are validated against an allow-pattern before use, and no
  `spawn(…, {shell:true})` receives config-derived arguments.
- **FR-23** For user- and plugin-scope skills, commands, workflows, untracked rules and user-scope
  MCP servers, the hook uploads metadata only. The server also strips those bodies for viewers who
  are not the session owner, which covers old hooks.
- **FR-24** The hook keeps working with old servers, and the server keeps accepting old hooks
  (backward-compatibility rule in `CLAUDE.md`). Any server-side behaviour gated by hook version is
  listed in `docs/knowledgebase/hook-api-versioning.md`.

#### A6. Decisions on the remaining items

- **FR-25** For each of the other `SEC-12`…`SEC-72` findings, this task either fixes it, links it
  to a separate follow-up task, or records it in the report as accepted with a reason. (2026-12-05:
  by the owner's decision no follow-up task folders are created; deferred findings are collected in
  the backlog note `docs/potential-security-hardening.md`.) SEC-12 is
  already tracked by `2026-10-20-csrf-origin-check`. Nothing is left without a decision.

### B. Must-have AWS settings for the public instance

- **FR-26** Add a "Public deployment on AWS: must-have settings" section to
  `user-docs/security-hardening.md`. Shipped docs must be self-contained (offline-first rule). It
  covers at least the items below, each with the reason and the failure it prevents.

**Application configuration (ECS task definition, Secrets Manager)**

- `AUTH_MODE=cognito-oauth`, set explicitly and asserted by the deploy pipeline. An unset value
  falls back to open password signup.
- `REQUIRE_SECURE_CONFIG=true` (FR-14).
- `ALLOWED_EMAIL_DOMAINS` set explicitly, and reviewed whenever a client domain is added.
- "We trust Cognito, but only these providers" (FR-34):
  - `COGNITO_ALLOWED_PROVIDERS=DataArt`;
  - `COGNITO_PROVIDER_EMAIL_DOMAINS=DataArt:dataart.com`;
  - `COGNITO_IDENTITY_PROVIDER=DataArt`, so users skip the chooser page.
  A client's IdP is added to both lists together with its own email domain, and only after
  review.
- `SESSION_SECRET` of at least 32 random characters and DB credentials, both from Secrets Manager.
  No secrets in plain task-definition env.
- `COOKIE_SECURE` not set to `false`.
- `PUBLIC_BASE_URL=https://artisyn.dataart.com`.
- `NODE_ENV=production`.
- `TRUST_PROXY` set to the measured hop count or the trusted CIDRs of the CloudFront → API Gateway
  → ALB chain, never `true`. `X-Forwarded-Proto` must come from the ALB.
- `LOGS_MAX_BODY_MB` at a realistic value (public value 128 since 2026-12-05, was 64; keep it at 64 or more — the limit is per request). Hooks 2.6.1+ send about 900 KB compressed per
  request, which is several MB of NDJSON once inflated. Older hooks send up to 10 MB or unchunked
  bodies; a new public instance has no such hooks.
- Import limits lowered: `IMPORT_MAX_ENTRY_BYTES` about 32–64 MB and
  `IMPORT_MAX_UNCOMPRESSED_BYTES` about 1 GB.
- Session store: keep the Postgres `auth_sessions` store, which is shared by all tasks.
- Outbound fetches either allowed only to the needed hosts (Cognito, npm registry, Anthropic
  pricing, GitHub) or switched off with their `*_ENABLED=false` flags.

**Container and ECS**

- Runs as a non-root user, with `readonlyRootFilesystem=true`, all Linux capabilities dropped and no
  privileged mode.
- Writable volumes only for staging, export/import, logs and part cache, outside the served
  `dist/public`.
- The image comes from the CI release pipeline, is referenced **by digest**, and is checked with
  `gh attestation verify` before the service is updated.
- Exactly one task (`desiredCount=1`, FR-17). Cluster workers inside that task share key
  revocation through FR-16.
- Logs go to stdout and CloudWatch with a retention policy.
- Egress is restricted with security groups and a NAT/egress allow-list.

**CloudFront and WAF**

- `/api/*` and `/health*` use the CachingDisabled policy. The origin request policy forwards
  `Cookie` and `X-API-Key`. Only `/assets/*` is cached.
- HTTPS only, and plain HTTP gets 403 rather than a redirect, so keys are never sent in cleartext.
  The app already sends HSTS and CSP, so CloudFront must not override them. Only
  `Permissions-Policy` is added.
- Per-IP rate rules on `/api/v2/logs*`, `/api/v1/auth/cognito*`, `/static/*`, plus an overall
  rule.
- On `/api/v2/logs*`, a `Content-Encoding` header with a value other than `gzip` or `identity` is
  blocked. A request with no `Content-Encoding` header is allowed: the hook omits it when it does
  not gzip.
- AWS managed rule groups are on: CommonRuleSet including LFI, KnownBadInputs and the IP
  reputation list.
- `/health*` is blocked at the edge, and the ALB health check uses an internal path.
- The origin cannot be reached except through CloudFront: secret origin header, API Gateway origin
  check, ALB internal only.

**API Gateway HTTP API (documented limits)**

- The 10 MB body limit breaks zip import above 10 MB: document it, or route import around API
  Gateway.
- The 30 s timeout breaks long recomputes, long-range analytics and large exports, which keep
  running on the server after the 504. Document it (exports and imports already run as background
  jobs; FR-18, which would have cut long request-path queries off, was dropped on 2026-12-05).

**RDS**

- `sslmode=verify-full` and `rds.force_ssl=1`. (2026-12-07: the image ships no CA certificates of
  its own; the vendored RDS CA bundle was removed.)
- The app connects with a runtime role that is not the master user. Migrations use a separate role.
- Multi-AZ, automated backups and point-in-time recovery on, with an agreed retention.
- Encryption at rest with KMS.

**Cognito (Artisyn Portal pool and the Log Hub app client)**

- Log Hub gets its own app client and does not reuse the Portal's.
  - Code flow with PKCE.
  - `WriteAttributes` is empty.
  - Callback on the Log Hub host only.
  - Only the DataArt IdP, unless another IdP comes with an email-domain binding (FR-34).
- No app client may write `email` or `custom:user.mail`; `WriteAttributes` is set explicitly,
  because unset means all mutable attributes.
- "Keep original attribute value active until verified" is on.
- Self sign-up is off. Log Hub trusts only the sign-in pool, never a pool with self sign-up.
- Federated IdPs are reviewed: personal or trial tenants are removed, and users of deleted IdPs are
  cleaned up.
- Admins use MFA at their IdP.
- The set of Log Hub site admins is limited to named DataArt staff.

**Operations**

- An offboarding procedure: disable the user in Log Hub (FR-13) as well as removing them in
  Cognito, and revoke API keys.
- An incident contact.
- A re-test of the fixed findings, then an external penetration test before client users are
  onboarded.

- **FR-27** Add a short KB note in `docs/knowledgebase/deployment-auth-mode.md`, or a new article
  if it does not fit there, that points to the new section and records the topology decisions:
  number of tasks, shared storage and the `TRUST_PROXY` value.

## Non-Functional Requirements

- **Backward compatibility.** Old hooks and installers keep working against the new server. Every
  ingest change (FR-7, FR-8, FR-9, FR-10) must accept what any released hook sends. Check this
  against the hook-version × route matrix in `docs/knowledgebase/hook-api-versioning.md`.
- **What works today keeps working.** Without `REQUIRE_SECURE_CONFIG=true`, no new default rejects
  or hides anything a current install accepts or shows. "Public mode" means
  `REQUIRE_SECURE_CONFIG=true`.
  - Every new limit has an env var, a default for existing installs, a value recommended for the
    public instance and a hard clamp.
  - The plan lists them in one table, and part B (FR-26) uses the same names.
- **Gating of behaviour changes.**
  - Always on: FR-31 (the cached `/health` probe; ~~version hidden from anonymous callers only~~,
    dropped 2026-12-05), FR-35 (only with a Secure
    cookie) and FR-23 (teammates lose only the bodies of the owner's personal skills and MCP
    configs).
  - On only under the flag or an explicit env value: the stricter FR-8 limits and FR-34. (The
    FR-13 absolute lifetime and the FR-18 timeout and date-range cap were dropped on 2026-12-05.)
- **No silent caps.** New limits answer with a clear status and message that names the limit and
  the fix (413, 429 or 400). This follows the "Show, don't limit" rule: the limits are breakage
  guards, set far above honest use.
- **Data model.** The plan lists every new table, column, index and migration, with the initial
  value for existing rows:
  - the provider binding `iss` + `sub`, unique when not null; NULL binds on the next Cognito sign-in;
  - the disabled flag;
  - ~~the session creation time~~ (dropped with the FR-13 absolute lifetime on 2026-12-05);
  - ~~the security-event store~~ (dropped on 2026-12-05: security events are only logged; migration
    0102 drops the `security_events` table);
  - the reclaim counter and quarantined status on `upload_queue`;
  - `api_keys.format_version` (existing rows are `1`) plus the `partB` SHA3 hash and salt columns.
    The columns are null for format-1 rows.
  All migrations change metadata only, with no rework of session or log rows. They follow the
  `migrations-data-integrity` skill.
- **Existing database.** The existing DB is kept and upgraded in place. Migrations only add things:
  nothing is dropped, rewritten or deleted, and every existing user, key, team, session and log
  stays as it is. An existing account binds its Cognito subject on its owner's next sign-in (FR-11).
  The one exception is migration 0102, which drops tables the unreleased migration 0101 of this
  task created and that were removed from the task on 2026-12-05 (`team_repo_consents`,
  `security_events`); no released version holds them.
- **Performance.** Ingest throughput and p95 do not regress by more than the repo's 20 % perf
  threshold, including with more than 256 active keys.
- **Tests follow the repo test policy:**
  - a step in an existing scenario for each fixed behaviour, for example: a non-member's `repoId`
    with a transparent team's `teamId` returns the same answer as an unknown id; an anonymous
    compressed upload is refused before the body is read; a non-UUID `uploadId` gets 400; unlinking
    a team repository removes no data;
  - API contract registry rows for changed routes;
  - algorithm rows only where a documented algorithm changes.

## Acceptance Criteria

- [ ] FR-28: an anonymous installer download with any `?v=` leaves the reported latest hook version
      unchanged.
- [ ] FR-29: a new key has the form `<slug>-<partA>-<partB>`, with at least 128 bits in each part.
      A key whose `partA` is right but whose `partB` is wrong is refused, and so is the opposite
      case. Repeated failed key attempts from one source get 429. A key issued before the change
      still uploads, and an old hook uploads with a new-format key. The
      `tests/scenarios/auth/s-key-01.spec.ts` key-shape check accepts both formats.
- [ ] FR-30: a burst of anonymous `GET /api/v1/auth/cognito` adds no `auth_sessions` rows, and a
      callback with a forged state never reaches the token endpoint.
- [ ] FR-31: anonymous health calls open no DB connection each ~~, and anonymous callers get no
      commit, branch or build time~~ (dropped 2026-12-05: `/health/version` and
      `/static/build-info.json` stay public); released hooks and installers still work.
- [ ] FR-32: a flood of anonymous 404s writes a bounded amount of log, and a URL or callback
      `error` with control characters is logged escaped.
- [ ] FR-33: the tracker's memory stays flat under a sustained request rate.
- [ ] FR-34: with `COGNITO_ALLOWED_PROVIDERS=DataArt`, an ID token from another IdP is refused,
      even when the authorize URL was edited to pick it. A native pool user is refused unless
      `COGNITO` is listed. With `COGNITO_PROVIDER_EMAIL_DOMAINS=DataArt:dataart.com`, an
      `@dataart.com` email from another allowed IdP is refused. Without the variables, sign-in
      is unchanged.
- [ ] FR-35: with a Secure cookie the session cookie is `__Host-`-prefixed, and a cookie with the
      same name set for a parent domain does not take over the session.
- [ ] FR-1/FR-2: in a scenario, a user who links another user's repository URL to a team they own
      gets the same answer as for an unknown id on every team-context route listed in SEC-01, and
      no foreign session data in lists, logs, parts or export.
- [ ] FR-3: linking a URL for which no current member has data is refused, or needs the approved
      path.
- [ ] FR-4: unlinking a team repository leaves every `repositories`, `logs`, `sessions`, tag,
      budget and part-cache row of every user unchanged.
- FR-5: dropped on 2026-12-05 (no acceptance criterion).
- [ ] FR-6: no team-context or object route answers differently for "exists but not yours" and
      "does not exist".
- [ ] FR-7/FR-8: an anonymous request to an ingest route is refused without decompressing or
      parsing its body. A compressed body over the ratio or size cap gets 413 and does not crash a
      worker. `br` and `zstd` get 415 on ingest routes. With default settings, the largest body
      any released hook sends is still accepted.
- [ ] FR-9: a non-UUID `uploadId` gets 400, and no file is created outside the staging directory.
- [ ] FR-10: an oversized `sessionId` or `type`, or an unknown `type`, gets 400 and leaves no file
      on disk. Every `type` and `sessionId` shape that a released hook sends is still accepted. A
      poison upload row is quarantined after a bounded number of reclaims.
- [ ] FR-11: a Cognito sign-in with a known email but a different `sub` is refused. The
      `email`-claim path requires `email_verified=true`.
- [ ] FR-12: in cognito-oauth mode an admin cannot rename an account so that they sign in to it,
      and every rename logs a security event and revokes the renamed user's sessions.
- [ ] FR-13 (the absolute lifetime was dropped on 2026-12-05): an admin disables a user from the UI: on the next request, the user's open session and API key
      are rejected. Enabling the user again restores the key.
- [ ] FR-14: with `REQUIRE_SECURE_CONFIG=true` the server refuses to start on each listed unsafe
      setting. Without the flag, startup is unchanged.
- [ ] FR-15: every `/api/*` and `/health*` response has `Cache-Control: no-store`.
- [ ] FR-16: a revoked key is rejected by every worker and task within the documented bound.
- [ ] FR-17: the multi-task decision is recorded in the KB, and the chosen option works: shared
      storage, or a documented single-task setup.
- FR-18: dropped on 2026-12-05 (no acceptance criterion).
- [ ] FR-19/FR-20: a nested repo's tracked `log-hub.json` cannot change where the session uploads
      or where telemetry is written. A UNC `telemetryDir` is rejected with a clear message.
- [ ] FR-19/FR-20: a repo set up by the previous hook release still uploads after the hook upgrade.
      This covers a repo with `serverUrl` in the tracked `log-hub.json`, which is moved and
      reported. It also covers a repo with an `http://` LAN server URL, which warns. With
      `requireHttps` set, an `http://` non-loopback URL is refused with a message that names the
      fix.
- [ ] FR-21: a project `.mcp.json` server the user declined is never started by the hook.
- [ ] FR-22: a model name containing shell metacharacters is rejected and never reaches a shell.
- [ ] FR-23: a teammate viewing a session sees only metadata for the owner's user- and plugin-scope
      skills and user-scope MCP servers, including for sessions uploaded by old hooks.
- [ ] FR-24: the hook-api-versioning matrix is updated, and an old hook (the previous release)
      still uploads successfully in a scenario.
- [ ] FR-25: every `SEC-NN` in the local report has a recorded decision: fixed in this task, a
      follow-up task, or accepted with a reason.
- [ ] FR-26: `user-docs/security-hardening.md` contains the AWS must-have section, covering every
      bullet group in part B, and the in-app help is regenerated from it.
- [ ] FR-27: the KB records the topology decisions and links to the section.
- [ ] A re-test with the same audit method shows no remaining critical or high finding, and InfoSec
      receives the updated one-page summary.

## Open Questions

- **Product:**
  - should team creation and repository linking on the public instance be limited to admins
    (FR-3)?
- **Topology** (one ECS task is decided):
  - `CLUSTER_MODE` in the task;
  - task memory and heap size;
  - the measured `X-Forwarded-For` hop count;
  - whether CloudFront and API Gateway pass `Content-Encoding` and binary bodies through unchanged.
- **Domain:** `artisyn.dataart.com` is already the Artisyn Portal origin, and a sibling app runs on
  a subdomain of it, so SEC-12 and SEC-13 apply in full there. Which host should Log Hub get: its
  own subdomain, or its own registrable domain?

## Common sense considerations

Guiding rule for this review: what works today must keep working.

- Scope: one release covering P0–P2, before the first deploy; one ECS task; the existing DB is upgraded in place with additive migrations only.
- Hook distribution is not changed in this task: `npx` from the server stays; SEC-32 gets an FR-25 decision (follow-up or accepted).
- Focus is on what Log Hub fixes itself; Cognito pool changes are recommendations in part B for the Portal team.
- Cognito: the pool was checked read-only (details in the gitignored `docs/security-audit/`); SEC-05 is urgent because the pool federates non-DataArt IdPs, so FR-34 with the email-domain binding is required for the public instance.

- FR-19: config comes only from the installed git root; `serverUrl`/`apiKey` are still read from both files (local wins) — the local-only rule and the move on `install`/`upgrade` were dropped on 2026-12-05 as breaking; tracked `telemetryDir` and model keys stay, after validation.
- FR-20: plain `http://` warns by default; refusal only with `requireHttps`, which the installer writes for an https server.
- FR-5 (per-member consent per team repository) was dropped on 2026-12-05 by the product owner.
- New limits: without `REQUIRE_SECURE_CONFIG=true` no default rejects what a current install accepts; env names, defaults and clamps are tabled in the plan and reused in FR-26.
- Gating: "public mode" = `REQUIRE_SECURE_CONFIG=true`; FR-23/FR-31/FR-35 always on; stricter FR-8 and FR-34 only under the flag.
- FR-13: disable/enable is an admin action reusing the key-cache invalidation (the absolute lifetime was dropped on 2026-12-05).
- FR-10: `type` allow-list and `sessionId` format = union of released hooks, recorded in `hook-api-versioning.md`.
- FR-8: limits apply to decompressed bytes; the default accepts every released hook's largest body; WAF blocks only a non-`gzip`/`identity` `Content-Encoding` value.
- FR-35: `__Host-` only when the cookie is actually Secure; one shared name constant; the old `connect.sid` is cleared.
- FR-28: the installer route stops writing `latest-hook-version.json`; `s-hook-09` and the `f14-repositories` contract row are updated.
- Data model: the plan lists every table, column and backfill; migrations are metadata-only.
- FR-29: throttle source = client IP via `TRUST_PROXY`, failed attempts only, never a valid key; counters are per worker and bounded by FR-33.
- FR-29: a new key is `<slug>-<partA>-<partB>`, with partA hashed by argon2id and partB by salted SHA3-256, and at least 128 bits each, so one broken algorithm does not expose the key; SHA3 is checked first, and argon2 runs only on a SHA3 match.
- FR-29: format-1 keys work until deleted, with no forced expiry, and phase out naturally; old hooks accept format-2 keys; a server rollback rejects format-2 keys only, as the release notes state.
- FR-29/FR-16: OWASP Argon2 only for passwords, in a separate function; the API-key argon2id step stays cheap; the FR-16 re-check is a row lookup; ingest perf within the 20 % threshold.
- FR-18 (DB timeouts and the analytics date-range cap) was dropped on 2026-12-05 by the product owner.
- FR-33: the bound covers the FR-29 and FR-32 counters too.

## Notes

**2026-12-04:** Created from the pre-launch audit. Full findings are in the gitignored
`docs/security-audit/`. Do not mirror this task to a GitHub issue, and do not paste findings into
commits or PR text, until the fixes are released: the repo is public. Related open tasks:
`2026-10-20-csrf-origin-check` (SEC-12) and `2026-12-03-cognito-sso-auth` (the Cognito mode this
task hardens).

**2026-12-05:** The product owner dropped FR-5 (per-member consent for showing a member's sessions
on a repository to a team). It had been implemented and was removed completely: table
`team_repo_consents` (dropped by migration `0102_drop_team_repo_consents_and_security_events`, since
0101 was already applied), the consent routes, the consent time window, the consent UI and the
covered-repositories list in the disclosure. FR-1, FR-2, FR-3, FR-4 and FR-6 stay.

**2026-12-05 (later):** The product owner also dropped, and they were removed completely (code, env
vars, docs, tests):
- the `security_events` table and its DB writer: the six security events (user disabled / enabled,
  email renamed, Cognito provider refused, Cognito subject mismatch, identity binding cleared) are
  now one masked warn line each in the app log (`server/src/common/security-event-log.ts`);
  migration 0102 also drops `security_events`;
- the FR-13 absolute session lifetime (`SESSION_ABSOLUTE_LIFETIME_HOURS`); user disable stays;
- FR-18: `DB_STATEMENT_TIMEOUT_MS`, `DB_POOL_ACQUIRE_TIMEOUT_MS` (503) and
  `ANALYTICS_MAX_RANGE_DAYS` (analytics/report 400 for a long or reversed range).
FR-12's rename restrictions and session revoke stay; only "writes a persistent security event"
became "logs the event".

**2026-12-05 (later still):** The product owner dropped the FR-31 part that answered 401 to
anonymous `GET /health/version` and `GET /static/build-info.json`; both are public again, exactly
as before the task (`build-info.json` is a plain static file again). The cached `/health` DB probe
(FR-31) and FR-15 `Cache-Control: no-store` on `/api` and `/health*` stay.
