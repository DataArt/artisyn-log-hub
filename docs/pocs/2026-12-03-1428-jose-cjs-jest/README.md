---
type: "PoC"
title: "jose 6 in Log Hub's CommonJS server toolchain"
description: "Does the ESM-only jose@6 load from the server's CommonJS TypeScript setup under ts-jest (contract suite loads AppModule) and in the ncc bundle?"
tags: ["poc", "jose", "jest", "ncc", "esm", "cognito"]
generated:
  by: "claude-opus-5-5"
  at: "2026-12-03T10:40:00Z"
---

# jose 6 in Log Hub's CommonJS server toolchain

Task: [2026-12-03-cognito-sso-auth](../../tasks/todo/2026-12-03-cognito-sso-auth/requirements.md)

## Question

The Cognito mode verifies ID tokens with `jose`. The latest major, `jose@6`, ships ESM only. The
server is CommonJS TypeScript (`module: nodenext`, no `"type": "module"`), bundled by ncc for
production and run by ts-jest in the algorithm and contract suites — and the contract suite imports
the whole `AppModule`, so any static `import 'jose'` in an auth service is loaded there too. Does
`jose@6` work in both, and if not, what is the smallest fix?

The PoC mirrors the server's toolchain versions (jest 30.4.2, ts-jest 29.4.11, TypeScript 5.9.3,
ncc 0.38.4, the server's `nodenext` compiler options) and does an RS256 sign + `jwtVerify` round
trip against a local JWKS with `issuer`, `audience`, `algorithms: ['RS256']`, `clockTolerance: 60`.

## How to run

```
npm install
npm test                      # plain jest config, like server/package.json today
npm run test:transform-jose   # same, with jose let through the transform
npx jest src/aws-verify.spec.ts  # aws-jwt-verify alternative, plain config
npm run build && npm start    # ncc bundle (both libraries), then run it
```

To compare with jose 5: `npm i jose@5.10.0 --save-exact`, then the same commands.

## Result (2026-12-03, Node 26.13.1)

| jose | `tsc --noEmit` | jest, server's current config | jest + `transformIgnorePatterns: ["/node_modules/(?!jose/)"]` | ncc bundle run |
|---|---|---|---|---|
| 6.2.19 | ok | **fails** — `SyntaxError: Cannot use import statement outside a module` in `jose/dist/webapi/index.js` | passes | ok (`117kB`, round trip ok) |
| 5.10.0 | ok | passes | — | ok |

### Alternative: `aws-jwt-verify` 5.2.1 (AWS, Apache-2.0, zero dependencies, dual CJS/ESM)

`src/aws-verify.ts` uses its generic `JwtRsaVerifier` (`issuer`, `audience`, `jwksUri`,
`graceSeconds: 60`, `customJwtCheck` for `token_use` and `nonce`) against a JWKS served by a local
plain-`http` server, with tokens signed by `node:crypto`. Its default JWKS fetcher uses `node:https`
only, so the PoC passes `new SimpleJwksCache({ fetcher })` with a Node-`fetch` fetcher — which is
also what lets the scenario mock on `http://127.0.0.1` work. (`CognitoJwtVerifier` derives the
issuer from the pool id as `https://cognito-idp.<region>.amazonaws.com/<id>`, so it cannot point at a
mock.)

| Case | Under plain ts-jest (no config change) | In the ncc bundle |
|---|---|---|
| valid token | ok | ok |
| `exp` 30 s ago (inside grace) | ok | ok |
| tampered payload | `JwtInvalidSignatureError` | same |
| wrong `aud` | `JwtInvalidAudienceError` | same |
| wrong `iss` | `JwtInvalidIssuerError` | same |
| `exp` 120 s ago | `JwtExpiredError` | same |
| wrong `nonce`, `token_use: access` | refused by `customJwtCheck` | same |

`npx jest src/aws-verify.spec.ts` passes with the server's current jest config; the ncc bundle grows
from 117 kB (jose only) to 196 kB (both).

Conclusion for `jose`: if it is chosen, use the current major `jose@6` and add
`"transformIgnorePatterns": ["/node_modules/(?!jose/)"]` to the server's base `jest` block in
`server/package.json` (the contract config spreads that block, so it inherits it). The existing
`^.+\.(t|j)s$ → ts-jest` transform then compiles jose's ESM to CommonJS, with no warnings. Production
needs nothing: ncc bundles the ESM package into the CommonJS output. Pinning the old `jose@5` line
would also work but means starting on a superseded major.
