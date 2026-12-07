---
type: "Algorithm"
title: "Cognito claims: which email and name a sign-in gets"
description: "Picks the account email and the display name from a verified Cognito ID token. A wrong email signs a person into someone else's account, so an unverified or malformed address is refused."
tags: [algorithm]
generated: { by: "ai:claude-opus-5-5", at: "2026-12-07T18:00:00+04:00" }
reviewed: 2026-12-07
reviewer: ai
---

# Cognito claims: which email and name a sign-in gets

## Purpose

In `AUTH_MODE=cognito-oauth` the account is keyed on the email taken from the verified ID token.
A wrong email signs a person into someone else's account, so an unverified or malformed address is
refused (`oauthError=email`). The display name is cosmetic: when the token has none, the stored
name is kept.

## Code

- Implementation: `server/src/auth/cognito/cognito-claims.ts` (`extractCognitoEmail`,
  `extractCognitoDisplayName`); the settings come from `cognito-config.ts`
  (`COGNITO_EMAIL_CLAIM`, default `email`; `COGNITO_EMAIL_FALLBACK`, default off;
  `COGNITO_NAME_CLAIMS`, default `given_name,family_name`, parsed by `parseNameClaims`).
- Test: `server/src/auth/cognito/cognito-claims.algo.spec.ts`.

## Rules

A claim value counts only when it is a string; it is trimmed. `email_verified` is true when it is
the boolean `true` or the string `"true"`.

1. When the configured claim is `email` and the token has a non-empty `email` that is not verified,
   the sign-in is refused.
2. The candidate is the configured claim's value.
3. When it is empty: with the fallback off, refused. With the fallback on, refused unless
   `email_verified`; otherwise the candidate is the `email` claim.
4. The candidate is lower-cased. It must be printable ASCII only (no spaces, no homoglyphs) and
   have the shape `local@domain` (one `@`, no whitespace); otherwise refused.
5. Display name: the claims listed in `COGNITO_NAME_CLAIMS` (comma-separated, entries trimmed;
   unset, blank or only commas = `given_name,family_name`), in that order, empty values dropped,
   joined with ' '; else `name`; else empty (the caller keeps the stored name). Configured claims
   replace the standard parts, never add to them. `cognito:username` is never used for either.

## Edge cases

- Default claim, verified / unverified / string `"true"` / missing: CC-01..CC-04.
- Custom claim wins over `email`, even an unverified one: CC-05, CC-06.
- Fallback off / on / on but unverified: CC-07..CC-09.
- Case and spaces, non-ASCII, bad shape, non-string: CC-10..CC-13.
- Display name: both parts, one part, `name` only, none, blank parts: CC-20..CC-24.
- `COGNITO_NAME_CLAIMS`: custom claims, missing ones, blank setting, order: CC-25..CC-28.

## Examples

`input.claims` is the ID token payload; `input.emailClaim` and `input.fallback` are the settings
(`emailClaim` `"email"` = the default). `expected.email` is the account email, or
`expected.refused` is `true`. Display-name rows (`kind: "name"`) take `input.nameClaims`, the raw
`COGNITO_NAME_CLAIMS` (absent = unset), and give `expected.name`.

Rows (22): [`docs/algorithm-examples/cognito-claims.json`](../../algorithm-examples/cognito-claims.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Default claim without the `email_verified` check -> CC-02.
- `email_verified` compared only as a boolean -> CC-03.
- Custom claim ignored in favour of `email` -> CC-05, CC-06.
- Fallback taken when off, or without `email_verified` -> CC-07, CC-09.
- No lower-casing / no trim -> CC-10.
- Name order swapped, or `name` preferred over the parts -> CC-20, CC-28.
- Configured name claims added to the standard ones instead of replacing them -> CC-25, CC-26.
