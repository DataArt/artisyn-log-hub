# @loghub/binary-stub

Repo-local package with the transcript binary-payload rule shared by the Log Hub server and
client: base64 images and PDFs in Claude Code transcripts are replaced by a small stub that keeps
their decoded size and, for PNG/JPEG, their pixel size. It is never published; both sides consume
its TypeScript sources directly.

| Export | Contents |
|---|---|
| `stripBinaryPayloads(record)` | `{ record, stripped }`. Stubs (a) every `source` object `{type:"base64", data:<non-empty string>}` at any depth and (b) a `toolUseResult.file` with a non-empty string `base64`: `data` / `base64` becomes `""`, other keys keep their order, `bytes` and (when decodable) `width` / `height` are appended. Returns the input reference when nothing was stripped; never mutates |
| `imageDimensions(base64)` | `{ width, height }` for a PNG or JPEG sniffed from the decoded bytes (not from `media_type`), else `null`. Decodes base64 itself (no `atob` / `Buffer`) and looks at most at the first `JPEG_SCAN_MAX_B64_CHARS` characters |
| `readBinaryInfo(holder)` | `BinaryInfo` (`{ bytes, width?, height? }`) of a `source` or `toolUseResult.file` object: stub fields first, base64 fallback for rows stored before the change; `null` when neither is there |
| `JPEG_SCAN_MAX_B64_CHARS` | 65536 — the decoder cap, part of the rule so every side gets the same answer |
| `BinaryInfo`, `BinaryHolder` | Types |

The rules, edge cases and rows: `docs/knowledgebase/algorithms/transcript-binary-stub.md`.

## The hook copy

The hook (`hook/`) does not use this package: it is plain CommonJS installed into user repos, so
it keeps its own copy, `hook/.claude/telemetry_tool/binary-stub.js` (same names and semantics,
plus `stripNdjsonBinary` for a whole NDJSON body). **Change both together.** Both are checked
against the same rows file, `docs/algorithm-examples/transcript-binary-stub.json` (server
`transcript-binary-stub.algo.spec.ts` runs this package, hook `transcript-binary-stub.algo.test.js`
runs the copy).

## How it is wired

The same as `@loghub/pricing` (see `packages/pricing/README.md` and
`docs/knowledgebase/repo-local-packages.md`):

- **Server** — a `file:../packages/binary-stub` dependency in `server/package.json`.
- **Client** — an alias in `client/vite.config.ts` and `client/tsconfig.json` (`paths`, `include`).
- **Docker** — nothing extra: both build stages copy the whole `packages/` folder.

## Rules

Pure TypeScript, no dependencies, no Node or DOM APIs, erasable syntax only, relative imports end
in `.ts`.
