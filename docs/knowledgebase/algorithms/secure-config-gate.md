---
type: "Algorithm"
title: "Secure config gate: public mode and its limits"
description: "Under REQUIRE_SECURE_CONFIG=true the server refuses to start on an unsafe public setup (no sign-in, non-Secure cookie, weak secret, non-https base URL, Cognito without an IdP allow-list), naming every failed rule at once; and every hardening limit resolves from one table: explicit value, else the public value under the flag, else the default, then clamp."
tags: [algorithm, security, config, startup]
generated: { by: "ai:claude", at: "2026-12-23T22:00:00+04:00" }
reviewed: no
reviewer: none
---

# Secure config gate: public mode and its limits

## Purpose

An internet-facing Log Hub sets `REQUIRE_SECURE_CONFIG=true` ("public mode"). The gate stops a
server that would be unsafe on the internet before it serves anything, and lists every problem in
one go, so the operator fixes them in one round. The same flag switches the hardening limits to
their public values, while an existing install without the flag keeps today's behaviour.

## Code

- Implementation:
  - gate: `server/src/auth/config/secure-config-gate.ts` (`checkSecureConfig`,
    `enforceSecureConfig`, `parseCognitoAllowedProviders`), called from `app.module.ts` before
    `validateAuthStartupConfig` (which would default an unset `AUTH_MODE` to `password`);
  - flag and limits: `server/src/common/secure-config.ts` (`parseSecureFlag`, `isSecureMode`,
    `LIMITS`, `resolveLimit`, `limitWarnings`), reading integers through `parseNonNegativeInt`
    in `server/src/common/env-int.ts`; known secrets from `server/src/common/known-secrets.ts`.
- Twins: none. Log Hub only: Work Hub's Rust twin runs the `auth-startup-config` rows, which is
  why these rules have their own doc and rows file.
- Test: `server/src/auth/config/secure-config-gate.algo.spec.ts`.

## Input and output

- Gate: an env record → a list of messages (empty = start). At startup a non-empty list becomes
  one thrown `Error`: `REQUIRE_SECURE_CONFIG refuses to start (<n> failed rule(s)):` followed by
  one `  - <message>` line per rule. Like the auth check, it is skipped when `NODE_ENV` is `test`.
- Limit: a limit name and an env record → a positive integer.

## Rules

Gate (rows `SG-*`). "Blank" means unset, `""` or only whitespace.

1. `REQUIRE_SECURE_CONFIG`, trimmed and lowercased: blank or `false` → flag off, return no
   messages (nothing else is checked); `true` → flag on, go on; anything else → return only
   `REQUIRE_SECURE_CONFIG must be true or false, got: <raw value>`.
2. `AUTH_MODE` trimmed is blank or `none` → `AUTH_MODE must be set to a mode with sign-in (unset
   falls back to open password sign-up, none has no sign-in), got: <unset|none>`. Whether the
   mode itself is valid is `auth-startup-config`'s job, which runs right after.
3. `COOKIE_SECURE` trimmed and lowercased is `false` → `COOKIE_SECURE=false sends the session
   cookie over plain http; unset it or set it to true`.
4. `SESSION_SECRET` not blank (blank means the server generates and stores a 48-byte random secret):
   - the raw value is in `KNOWN_INSECURE_SECRETS` → `SESSION_SECRET is a publicly known value; set
     a unique random value of at least 32 characters, or unset it to use a generated one`;
   - else its raw length < `MIN_SESSION_SECRET_LENGTH` (32) → `SESSION_SECRET must be at least 32
     characters, got: <length>`.
5. `PUBLIC_BASE_URL` trimmed must parse as a URL with protocol `https:` (no loopback exception),
   else `PUBLIC_BASE_URL must be an absolute https URL, got: <trimmed value or <unset>>`.
6. `AUTH_MODE` trimmed is `cognito-oauth` and `COGNITO_ALLOWED_PROVIDERS`, split on `,` with
   entries trimmed and empty entries dropped, has zero entries → `COGNITO_ALLOWED_PROVIDERS must
   list the Cognito identity providers allowed to sign in (e.g. MyIdP) for
   AUTH_MODE=cognito-oauth` (FR-34).

Rules 2-6 are all evaluated; the messages come in rule order.

Limits (rows `SL-*`). Each limit in `LIMITS` has `default`, `public`, `min`, `max`:

| Name | default | public | range |
|---|---|---|---|
| `LOGS_MAX_BODY_MB` | 2500 | 128 | 1…2500 |
| `LOGS_MAX_GZIP_RATIO` | 100 | 100 | 20…1032 |
| `LOGS_MAX_LINE_MB` | 16 | 16 | 1…200 |
| `API_KEY_FAIL_LIMIT` | 30 | 30 | 5…10000 |
| `API_KEY_CACHE_TTL_SECONDS` | 60 | 60 | 5…600 |
| `RATE_TRACKER_MAX_SOURCES` | 10000 | 10000 | 100…1000000 |
| `LOG_FILE_MAX_MB` | 50 | 50 | 1…1024 |
| `PAT_MAX_CONCURRENT_REQUESTS` | 1000 | 1000 | 1…100000 |

7. Explicit value: the env var of the same name, trimmed, counts only if it is plain decimal
   digits (no sign, fraction, exponent or hex) and not `0`. Anything else is treated as unset.
8. Value = the explicit value, else `public` when the flag is on (rule 1 gives exactly `true`),
   else `default`.
9. Clamp: `min(max, max(min, value))`.

At startup `limitWarnings` logs one `config:` warning per limit var that is set but ignored
(rule 7) or clamped (rule 9), and `main.ts` logs one line when public mode is on.

## Edge cases

- Flag off or `false` in any case: nothing checked: SG-01, SG-02, SG-03.
- Unrecognised flag value: SG-04 (gate), SL-12 (limits fall back to defaults).
- Flag with spaces and capitals: SG-06.
- `AUTH_MODE` padded `none`: SG-07; unset: SG-06, SG-21.
- `COOKIE_SECURE` padded / capitalised `false`: SG-08; `true` passes: SG-09.
- Known secret longer than 32: SG-10; length boundary 31 / 32: SG-11, SG-12; blank secret: SG-13.
- Base URL http, http loopback, not a URL: SG-14, SG-15, SG-16.
- Cognito list unset, only commas, set: SG-17, SG-18, SG-19; other mode needs none: SG-20.
- All failures reported in order: SG-21, SG-22.
- Explicit beats public: SL-03; clamp above / below: SL-04, SL-07, SL-08, SL-10, SL-11, SL-16,
  SL-18;
  the lowest value itself: SL-15; ignored
  values: SL-05 (`0`), SL-06 (`1e3`), SL-13 (`-5`); trimmed: SL-09; defaults and public values:
  SL-01, SL-02, SL-14, SL-17.

## Examples

Each row's `input.check` is `gate` (`input.env`, expected `{errors: [...]}`, compared exactly) or
`limit` (`input.name`, `input.env`, expected `{value}`).
Rows (40): [`docs/algorithm-examples/secure-config-gate.json`](../../algorithm-examples/secure-config-gate.json) — test data for the table test.

## Mutations

- Stop at the first failed rule instead of collecting all → SG-21.
- Check only the flag being set, not its value (`false` turns the gate on) → SG-03.
- Read `COOKIE_SECURE` case-sensitively → SG-08.
- Treat a blank `SESSION_SECRET` as weak → SG-13.
- Accept loopback `http://` as in the Cognito URL rule → SG-15.
- Accept an explicit `0` (clamped up to `min`) instead of ignoring it → SL-05.
- Let the public value win over an explicit value → SL-03.

## Where the result is visible

Startup: a refused start prints the thrown message (container logs, `docker compose logs app`).
Limits: wherever each limit is enforced (ingest 413, failed-key 429, key-cache TTL, log file
rotation), and the startup `config:` warnings in the app log.
