# @loghub/pricing

Repo-local package with the LLM pricing math shared by the Log Hub server, client and hook.
It is never published; the server and the client consume its TypeScript sources directly, the
hook through its bundle.

| Module | Contents |
|---|---|
| `src/cost.ts` | `computeCostBreakdown` — the cost formula (aggregate, and per call with prompt-length tiers), `computeCostSplit` (the same total split per call group, e.g. effort level; `CostSplit*` types), `pickCallRates`, `promptTokens`, `FAST_MODE_MULTIPLIER`, the `CallTokens` / `CostTokens` / `CostRates` / `CostTerms` / `CostBreakdown` types |
| `src/mismatch.ts` | `costMismatch` and its tolerance `COST_MISMATCH_TOLERANCE_USD` / `COST_MISMATCH_TOLERANCE_RATIO` — the server's `costBreakdown.mismatch` and the client's OTEL-coverage verdict; pinned by the `otel-cost-selection.md` rows |
| `src/effort.ts` | Effort-level rules: `EFFORT_LEVELS`, `MODEL_DEFAULT_EFFORT` (Claude Code default per model), `isKnownEffort`, `compareEffort`, `modelDefaultEffort`, `isAboveDefault`, `dominantEffort`; pinned by `docs/knowledgebase/algorithms/effort-level.md` (which also pins `computeCostSplit` in `src/cost.ts`) |
| `src/tiers.ts` | `PricingTier`, `validatePricingTiers` (its texts are shown as is in the admin dialog and in the API's 400), `normalizeTiers`, `tiersEqual`, `crossedTiers` (the tiers a call steps into when the prompt grows from the previous call's), `isValidRate`, `round6`, `MAX_RATE`, `MAX_PRICING_TIERS`, `MAX_TIER_THRESHOLD` |

The hook (`hook/`) uses this package too (hook 5.0.0+): its local session cost
(`computeLocalSessionCost` in `post-turn-analysis-worker.js`) is `computeCostBreakdown(...).total`,
and the Turn-End Cost Advisor's per-call pricer takes `pickCallRates` and `FAST_MODE_MULTIPLIER`
from here. The hook's `cost-formula.algo.test.js` runs the same examples table
(`docs/knowledgebase/algorithms/cost-formula.md`).

## How it is wired

- **Server** — a `file:../packages/pricing` dependency in `server/package.json` (npm links it into
  `server/node_modules`).
  - tsc and nest treat it as an external library: it is not emitted into `server/dist`.
  - At runtime, Node 24 loads the `.ts` sources itself (type stripping). That is why the package is
    `"type": "module"` and its relative imports carry the `.ts` extension.
  - `server/tsconfig.json` sets `rewriteRelativeImportExtensions` so tsc accepts those imports.
  - jest transpiles the package to CommonJS with `server/jest-ts-cjs-transform.cjs`.
  - ncc bundles it into `dist/index.js`.
- **Client** — an alias in `client/vite.config.ts` and `client/tsconfig.json` (`paths`). It is not
  a bun dependency: bun cannot link a `file:` dependency on Windows. `server.fs.allow` lets the
  Vite dev server serve the files. Vitest uses the same alias.
- **Hook** — a `file:../packages/pricing` dev dependency in `hook/package.json` (npm links it
  into `hook/node_modules`, so the hook sources and their `node --test` algorithm tests resolve it;
  Node strips the types). What ships is the bundle: `hook/scripts/build.js` aliases
  `@loghub/pricing` to `src/index.ts` and esbuild compiles it into each hook entry point, so an
  installed hook needs neither the package nor type stripping.
- **Docker** — the client and server build stages `COPY packages/` next to their own folder.

## Rules

- Pure TypeScript only: no dependencies, no Node or DOM APIs. Both a browser bundle and the
  server load it.
- Erasable syntax only (no `enum`, `namespace` or parameter properties). Node's type stripping
  rejects anything else at runtime.
- Relative imports end in `.ts`.
- Its type errors surface through `bun run typecheck` (client, which includes `src/`) and
  `npm run typecheck` (server). Its behaviour is covered by the server and client algorithm tests
  of `cost-formula.md`, which run through it.
