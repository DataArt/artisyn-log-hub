---
type: "PoC"
title: "M2M token generator as one bundled file"
description: "Can the token generator ship as a single file that needs no npm install, and does its env value pass .env and Docker Compose unchanged? Yes: 54 KB with a pure-JavaScript argon2, accepted by the server's native argon2."
tags:
  - m2m
  - security
  - build
  - docker
generated: { by: "claude-code", at: "2026-12-23T14:00:00+04:00" }
---

# PoC: M2M token generator as one bundled file

**Task:** [2026-12-23-m2m-platform-token](../../tasks/done/2026-12-23-m2m-platform-token/requirements.md)
(FR-1, FR-2, FR-4 and the offline rule).

**Question:** can the generator ship without a native module and without `npm install`, does the
server's `argon2` accept its hash, and does the env value survive `.env` and Docker Compose?

## How to run

Needs `npm install` done in `server/` and `hook/`, and Docker. From this folder:

```
node poc.js
```

`POC_NODE_IMAGE` selects another image that contains Node.js, for example the Log Hub image.

## Result

**Yes.** All checks pass:

- `@noble/hashes` 1.8.0 (argon2id in plain JavaScript) bundled by esbuild gives one file of
  53,617 bytes that needs only the built-in `crypto`.
- The server's `argon2` accepts the hash; a change in either secret part is refused.
- The env value `v1.<id>.<salt>.<sha3-256>.<base64url of the argon2 hash>` is 236 characters of
  `[A-Za-z0-9._-]`. Two comma-separated values pass `.env` and Compose unchanged; a raw argon2 hash
  in the same file arrives damaged, because Compose interpolates `$`.
- The file runs in a container without a network, also in the Log Hub image, so an operator does not
  need Node.js on the host.
- One argon2 check with the API-key parameters takes 0.10 ms on the server, so it needs no cache.
