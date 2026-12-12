# @loghub/binary-stub

Repo-local package with the transcript binary-payload rule shared by the Log Hub server,
client and hook: base64 images and PDFs in Claude Code transcripts are replaced by a small stub that keeps
their decoded size and, for PNG/JPEG, their pixel size. It is never published; the server and the
client consume its TypeScript sources directly, the hook through its bundle.

| Export | Contents |
|---|---|
| `stripBinaryPayloads(record)` | `{ record, stripped }`. Stubs (a) every `source` object `{type:"base64", data:<non-empty string>}` at any depth and (b) a `toolUseResult.file` with a non-empty string `base64`: `data` / `base64` becomes `""`, other keys keep their order, `bytes` and (when decodable) `width` / `height` are appended. Returns the input reference when nothing was stripped; never mutates |
| `imageDimensions(base64)` | `{ width, height }` for a PNG or JPEG sniffed from the decoded bytes (not from `media_type`), else `null`. Decodes base64 itself (no `atob` / `Buffer`) and looks at most at the first `JPEG_SCAN_MAX_B64_CHARS` characters |
| `readBinaryInfo(holder)` | `BinaryInfo` (`{ bytes, width?, height? }`) of a `source` or `toolUseResult.file` object: stub fields first, base64 fallback for rows stored before the change; `null` when neither is there |
| `JPEG_SCAN_MAX_B64_CHARS` | 65536 — the decoder cap, part of the rule so every side gets the same answer |
| `BinaryInfo`, `BinaryHolder` | Types |

The rules, edge cases and rows: `docs/knowledgebase/algorithms/transcript-binary-stub.md`.

## The hook

The hook (`hook/`) uses this package too (hook 5.0.0+). `hook/.claude/telemetry_tool/binary-stub.js`
re-exports it and adds only the hook-only part: `stripNdjsonBinary` (a whole NDJSON upload body)
and `stripUploadBody` (transcript namespaces only). Both sides run the same rows file,
`docs/algorithm-examples/transcript-binary-stub.json` (server `transcript-binary-stub.algo.spec.ts`,
hook `transcript-binary-stub.algo.test.js`).

## How it is wired

The same as `@loghub/pricing` (see `packages/pricing/README.md` and
`docs/knowledgebase/repo-local-packages.md`):

- **Server** — a `file:../packages/binary-stub` dependency in `server/package.json`.
- **Client** — an alias in `client/vite.config.ts` and `client/tsconfig.json` (`paths`, `include`).
- **Hook** — a `file:../packages/binary-stub` dev dependency in `hook/package.json` (npm links it
  into `hook/node_modules`, so the hook sources and their `node --test` algorithm tests resolve it;
  Node strips the types). What ships is the bundle: `hook/scripts/build.js` aliases
  `@loghub/binary-stub` to `src/index.ts` and esbuild compiles it into each hook entry point, so an
  installed hook needs neither the package nor type stripping.
- **Docker** — nothing extra: both build stages copy the whole `packages/` folder.

## Rules

Pure TypeScript, no dependencies, no Node or DOM APIs, erasable syntax only, relative imports end
in `.ts`.
