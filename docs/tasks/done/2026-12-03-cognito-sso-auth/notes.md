---
type: "Note"
title: "Cognito SSO auth — investigation notes"
description: "Evidence trail for the Cognito sign-in task: PoC environment constraints and PoC findings."
---

# Cognito SSO auth — notes

## 2026-12-03

**PoC environment constraints.** The developer's AWS account cannot create EC2
instances, so Log Hub is not hosted in AWS for the PoC: it runs on the developer machine and the
Cognito app client registers `http://localhost:<port>/api/auth/callback` (Cognito accepts `http`
only for localhost). Only Cognito itself lives in AWS. Local emulators: the official AWS Emulator
(announced 2026-11-11, local HTTPS endpoint, Docker image built by the user on Windows) covers
SigV4 API calls only; its docs do not mention Cognito hosted UI / `/oauth2/*` / `/logout` / JWKS,
so it is not assumed usable for a browser authorization-code login. Third-party Cognito emulators
that do serve the OAuth2 endpoints (e.g. Magnito, cognito-local forks) or a generic mock OIDC
server were the candidates for the offline scenario stand (the requirements settle on a small Node
mock under `tests/scenarios/helpers/`).

**PoC done:** [docs/pocs/2026-12-03-1359-cognito-oidc/](../../../pocs/2026-12-03-1359-cognito-oidc/README.md)
(throwaway pool, deleted afterwards). Authorization code + PKCE + nonce with a confidential client
works with Node built-ins only; RS256 ID token verifies against the pool JWKS and `iss`/`aud`/
`nonce`/tampering checks behave as FR4 expects; `/logout` round trip clears the Cognito session;
`http://localhost` callbacks work, unregistered callback paths get `redirect_mismatch`. Findings
for the design: new pools refuse dots in custom attribute names (the Portal pools have
`custom:user.mail` from before), so the email claim name should be configurable (default
`custom:user.mail`, then `email`); claim values keep their case (lower-case before matching);
userInfo returns `email_verified` as a string, so identity is read from the ID token. Not covered:
the `DataArt` federation itself (AC9, on the Portal lower pool).
