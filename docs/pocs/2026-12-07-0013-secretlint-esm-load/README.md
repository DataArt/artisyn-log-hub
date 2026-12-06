# PoC: secretlint (ESM-only) inside the CommonJS server, and a time limit for team regexes

Task: [Secret Leak Audit in Session Transcripts](../../tasks/todo/2026-12-06-transcript-secret-audit/requirements.md)
(planning, step "analysis and PoCs").

## Questions

1. `@secretlint/core` is ESM-only (`"type": "module"`). The server compiles to CommonJS
   (`module: nodenext`), is bundled with `ncc`, and its algorithm tests run under jest 30 + ts-jest
   (CommonJS). Can the server import secretlint statically, the way it already imports `jose`, in
   all three places — runtime, the `ncc` bundle and jest?
2. Does a secretlint `message` carry the secret value (so it must never be logged or stored)?
3. Team secret patterns are user regexes. Can a catastrophic regex be cut off at a time limit
   in-process with `node:vm` `timeout`, without a worker thread or a native RE2 binary? What does a
   fresh context cost per call?

## How to run (from this folder)

```bash
npm install
# Q1/Q2, jest variant A: the server's current transformIgnorePatterns (only jose transformed)
node ../../../server/node_modules/jest/bin/jest.js -c jest.config.cjs
# Q1/Q2, jest variant B: also transform the secretlint ESM dependency tree
POC_TRANSFORM=all-esm node ../../../server/node_modules/jest/bin/jest.js -c jest.config.cjs
# Q1, ncc bundle (same ncc as `npm run build:server`), run with node_modules moved away
node ../../../node_modules/@vercel/ncc/dist/ncc/cli.js build src/main.ts -o dist
node dist/index.js
# Q3
node regex-timeout.cjs
```

Uses the server's own jest / ts-jest and the root `ncc`; nothing is installed into `server/`.

## Result

Node 26.13.1, `@secretlint/core` 14.1.0, `@secretlint/secretlint-rule-preset-recommend` 13.1.0,
jest 30, ncc 0.38.4.

1. **Yes, with one jest config change.**
   - Runtime: a static `import { lintSource } from '@secretlint/core'` compiled to CommonJS works
     through `require(esm)`, the same as `jose` today.
   - `ncc`: bundles it into one 438 kB file that runs with `node_modules` removed.
   - jest: with the server's current `transformIgnorePatterns: ['/node_modules/(?!jose/)']` it
     fails (`SyntaxError: Cannot use import statement outside a module`). Adding the secretlint tree
     to the exception (`@secretlint`, `@textlint`, `structured-source`, `boundary`) and letting
     ts-jest transform `.js` makes the test pass. So the server's jest config extends the same
     `jose` exception; no loader shim and no dynamic `import()` are needed.
   - `@secretlint/secretlint-rule-preset-recommend` 13.1.0 is the last published version and is
     marked deprecated ("built into secretlint v14"). The built-in copy lives in the full
     `secretlint` CLI package (with node/formatter/config-loader dependencies). The separate 13.1.0
     package works with core 14.1.0 and has no dependencies, so pinning both exact versions is the
     lighter choice.
2. **Yes.** For the AWS key id hit, `message` contains the matched value
   (`messageHasValue: true`). Only `ruleId`, `messageId` and `range` may leave the scanner;
   `message` and `data` are dropped right after the lint call.
3. **Yes.** With `timeout: 50`:

   | Case | Result |
   |---|---|
   | benign `acme_[a-z]{32}` over 2 MB | ok, 1 hit, 0.9 ms |
   | `(a+)+$` over 41 chars | `ERR_SCRIPT_EXECUTION_TIMEOUT` after 63.9 ms |
   | `(a\|aa)*b` over 41 chars | `ERR_SCRIPT_EXECUTION_TIMEOUT` after 61.9 ms |

   A fresh context plus one run costs 0.343 ms per call. V8 interrupts a backtracking regex inside
   `vm.runInContext`, so the per-transcript limit is enforced in-process; the nested-quantifier /
   backreference check on save stays as the first guard.
