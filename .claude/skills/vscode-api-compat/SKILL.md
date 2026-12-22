---
name: vscode-api-compat
description: "ALWAYS when a change touches what the VS Code extension and Log Hub use from each other — a server route the extension calls, /health/version capabilities, a client route or embed parameter it frames (embed=vscode, as=, auth=bearer, panes=0, #/embed/*, #/vscode/authorize), a frame message, or the extension's own requests — and before a release that ships the extension: checks both sides still work together, old and new"
---

The extension and the server are versioned and upgraded separately. Users update the extension
almost always and the server much later, so the main case is a new extension against an older
server (VS Code API version 0 up to the current one, `vscodeApi` in `/health/version`); an old
extension against a new server is rarer and is covered by the server never removing anything. The
contract between them is
`docs/knowledgebase/vscode-extension-api-contract.md` (read it first, whole: rules, tables).

## Steps

1. **Run the check** from the repo root:
   ```sh
   node scripts/check-vscode-api.js
   ```
   It compares the article's tables with the code: the extension's `/api/v1/…` / `/health/…`
   calls, contract registry rows, `*_CAPABILITY` constants vs `SERVER_CAPABILITIES`, client routes
   in `client/src/app-routes.ts`, frame message types on both sides. Exit 0 = no problem.
2. **Fix by the rules, not by editing the table to fit:**
   - The extension calls a new route → a row in the article (with its "Without it"), a contract
     registry row, and the extension's fallback for a server without it (404 / missing capability
     → notice or "unknown", never an error dialog).
   - A row is no longer used by the extension → keep the server side (old extensions still call
     it); only drop the row's `extension` caller if nothing calls it any more.
   - A capability, route, client route, parameter or message would be removed or change meaning on
     the server → don't. Add a new name next to it (`vscode-<feature>-2`, a new route / message)
     and keep the old one.
   - The extension needs a new client page or behaviour → announce it with a capability (new
     `vscode-<feature>-1` in `SERVER_CAPABILITIES`, the contract row `F01-health-version` and the
     `@S-PLAT-01` list), and frame it only when the server has it. That is also the next **VS Code
     API version**: a row in the article's "API versions" table, `VSCODE_API_VERSION` (server) and
     `EXTENSION_API_VERSION` (extension) +1, an `API_LEVELS` entry, `vscodeApi` in
     `F01-health-version` and `@S-PLAT-01`, a `serverApiVersion` row if the rule changes.
   - Never drop the extension's handling of an older API version, down to 0: users update the
     extension almost always, the server much later (a team server may lag for months).
3. **Walk the matrix** for the change and write the answer in the task notes (or the PR):

   | | old server | new server |
   |---|---|---|
   | **old extension** | unchanged | still works: nothing it uses was removed or changed |
   | **new extension** | falls back (notice, Open in browser, unknown) | the new feature |

   "Old" means the last release the user may still run — not only the previous build. The row
   that matters most is **new extension × old server**, at every API version from 0 up to the
   current one: the extension is updated almost always, the server is not.
4. **Versions:** the extension's own semver (`vscode-extension/package.json`) is bumped for every
   extension change that ships; it is independent of the Log Hub version.
5. **Behaviour:** run the touched scenarios in one batch on the warm dev stand —
   `@S-VSC-01` (real VS Code + packaged `.vsix`, incl. an older server without `vscode-embed-1`),
   `@S-AUTH-07`, `@S-OTEL-02`, `@TOUR-03`, `@S-PLAT-01`; add `,contract` to `--only` for a route:
   ```sh
   npm run test:scenarios -- --dev --mode a --only scenarios,contract --grep "@S-VSC-01|@S-PLAT-01|F01-health-version"
   ```
6. Keep the article in step: a new row, a changed "Without it", `generated.at` updated.
