# @loghub/session-rules

Repo-local package with the tag expressions of team-repository session rules
(`env=stand and not variant=v2`), shared by the Log Hub server and client. It is never published;
both sides consume its TypeScript sources directly.

| Export | Contents |
|---|---|
| `parseTagExpression(text)` | `{ ok: true, expr }` or `{ ok: false, message, position }`; never throws on an invalid text |
| `printTagExpression(expr)` | The canonical text: parentheses and quotes only where needed |
| `matchTagExpression(expr, tags)` | Whether a session's tags satisfy the expression |
| `testedTags(expr, tags)` | The session's tags that made it match; empty when only `not` did |
| `firstMatch(exprs, tags)` | Index and tags of the first matching rule, or `null` |
| `TagExpr`, `TagSet`, `TagPair`, `ParseResult` | The expression tree, a session's tags (key to its set of values), one tag, the parse result |
| `MAX_EXPRESSION_LENGTH`, `MAX_NESTING_LEVELS`, `MAX_RULES_PER_LINK` | 10000, 100, 200. The parser enforces the first two; whoever saves a link's rules enforces the third |

The language and the evaluation rules are pinned by
`docs/knowledgebase/algorithms/session-tag-rules.md` (server `*.algo.spec.ts`).

## How it is wired

The same as `@loghub/pricing` (see `packages/pricing/README.md` and
`docs/knowledgebase/repo-local-packages.md`):

- **Server** — a `file:../packages/session-rules` dependency in `server/package.json`.
- **Client** — an alias in `client/vite.config.ts` and `client/tsconfig.json` (`paths`, `include`).
- **Hook** — not used.

## Rules

- Pure TypeScript only: no dependencies, no Node or DOM APIs.
- Erasable syntax only (no `enum`, `namespace` or parameter properties).
- Relative imports end in `.ts`.
