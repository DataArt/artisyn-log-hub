# @loghub/okf-access

Repo-local package with the path-producing stage of the OKF access extraction, shared by the Log
Hub server and the hook. It is never published; both sides consume its TypeScript sources directly.

| Module | Contents |
|---|---|
| `src/extract.ts` | `extractOkfAccessPaths(call, cwd, parsers)` — the absolute paths one tool call reads, searches, lists or writes (`{ absPath, op, offset?, limit?, pattern?, folder }[]`, before any root matching); `toolResultBytes` (UTF-8 bytes via `TextEncoder`); types `OkfAccessOp`, `OkfAccessPath`, `OkfToolCall` |
| `src/paths.ts` | Lexical path helpers: `toPosix`, `collapseDots`, `msysToWindows`, `collapseRepoRelative`, `toAbsolute`, `hasExtension`, `globStaticPrefix`, repo-root matching (`resolveRepoPath`, `stripRepoRootPreservingCase`, `usableRepoRoots`, `stripLongestRoot`, `cleanSegments`) and `normaliseExternalKey` (the key of an external KB root) |

The rules are pinned by `docs/knowledgebase/algorithms/okf-access-extraction.md` (accesses,
repo-root resolution) and `docs/knowledgebase/algorithms/okf-snapshot.md` (external KB key).

## How it is wired

- **Server** — a `file:../packages/okf-access` dependency in `server/package.json`, like
  `@loghub/pricing`. `server/src/logs/okf/okf-access-extractor.ts` builds its rows on
  `extractOkfAccessPaths`; `server/src/logs/change-surface/path-normalise.ts` re-exports the path
  helpers, so they have one definition.
- **Hook** — imported through the hook build's esbuild alias.
- **Client** — not used.

## Rules

- Pure TypeScript only: no Node or DOM APIs, no npm dependencies.
- It uses `@loghub/bash-view` (shell analysis) through a relative import of its sources
  (`../../bash-view/src/index.ts`), not a package dependency, so every consumer resolves it the
  same way. The shell parsers are passed in (structural `ShellParsers`); the package never loads
  tree-sitter itself.
- Erasable syntax only; relative imports end in `.ts`.
- Type errors surface through the server typecheck (`npm run typecheck` in `server/`); behaviour is
  covered by the server algorithm tests of `okf-access-extraction.md`.
