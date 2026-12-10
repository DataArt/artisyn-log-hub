# Implementation Plan — Strip Base64 Binary Payloads From Session Transcripts

## TL;DR

- **One algorithm, two copies:** a new repo-local package `@loghub/binary-stub` (server + client, wired like `@loghub/pricing`) holds the stripper, the PNG/JPEG dimension decoder and the stub reader; the hook gets a plain-JS twin `binary-stub.js`. Both run against one rows file. Rejected: a server module plus a hand-kept client copy — `packages/` exists exactly to avoid such twins.
- **Hook 4.2.0** strips every payload at the three transcript upload points and in the append delta, after the append state is computed over the raw file; a line it cannot parse goes out unchanged.
- **Server** strips inside `LogsService` where lines enter `logs.body`: `upsert` input lines (full and append delta) and `writeImportedLog`. Only incoming lines are stripped — the stored `previous` part of an append is not rewritten (FR-6).
- **No `INGEST_VERSION` bump:** for any body stored before the change the extractor's output is unchanged (no stubs there), so re-deriving gains nothing and would rewrite pre-change rows on re-upload.
- **Stats readers** (`claude-extractor.ts`, the vision SQL CTE, the client `extractImagesInTurn`) take `bytes`/dimensions from the stub and fall back to the base64 data; the client now gets JPEG dimensions too. Count scope (images inside `tool_result`) stays as today.
- **Documented rule change:** "never augment Claude Code's transcripts" gets one owner-approved exception (binary payloads → stub) in `.claude/rules/hook.md`, the hook KB and the product data-capture KB.
- **External surface:** the transcript content format gains a stub shape (backward compatible: still ordinary JSON, `source.type:"base64"` kept); hook version 4.2.0; no API, DB or config change.

## Reference

Requirements: [requirements.md](requirements.md). Research: `research/findings-1.md`, `research/binary-shapes.md`.

## Architecture decisions

- Payload rule (from `research/binary-shapes.md`): (a) any object at any depth whose `source` is `{type:"base64", data:<non-empty string>}`, whatever its `type` — covers `tool_result` content, pasted images, `toolUseResult[]`, `attachment.prompt[]`, `api-request-blob` copies, `document` (PDF); (b) any object under a `toolUseResult` key named `file` with a non-empty string `base64`. Nothing else is touched (e.g. thinking `signature`, `tool-calls` stdout `encoding:"base64"`).
- `bytes = Math.floor(len * 3 / 4)` of the base64 string — the formula the client and server use today, so PNG numbers stay identical.
- The dimension decoder sniffs the format from the decoded bytes, never trusts `media_type` (`toolUseResult.file` has none): PNG — 8-byte signature + IHDR width/height; JPEG — `FF D8`, then walk segments to the first SOFn (C0–CF except C4/C8/CC) within the first `JPEG_SCAN_MAX_B64_CHARS = 65536` base64 chars. Anything else (GIF, WebP, PDF, undecodable) → no dimensions. The cap is part of the algorithm, so hook, server and client get identical results.
- Strip is idempotent: a stub (`data:""`) is not a payload; other keys and key order are kept, new keys are appended.
- `api-request-blob.hash` is not recomputed.
- Server strips every namespace's lines (the rule is shape-gated, so non-transcript namespaces are no-ops); the hook strips only its transcript uploads (`claude`, `claude-subagent`).
- Hook upload-skip manifest (DD-26 scoped recording): the "uploaded the file's exact bytes" condition becomes "no line dropped" — stripping does not count as a change, and the manifest size/mtime stay those of the raw read; otherwise every session with an image would be re-uploaded on each `Stop`.
- `imageDimensions` decodes base64 itself (no `atob`/`Buffer`, per the package rules in `repo-local-packages.md`), so hook, server and client decode byte-identically.
- Hook pre-filter: a line without the substring `base64` is passed byte-identical; only lines that actually change are re-serialised; record count never changes. Modelled on `ndjson-sanitize.js`.
- On the server, `body_sha256` and the `content_sha256` check keep running over the raw staged body before parsing (unchanged), so the hash-skip keeps working for both old and new hooks.
- Images still count only inside `tool_result` content (as today); pasted images are stubbed but not added to counts — out of scope.
- Twin registration follows `twins-and-cross-cutting-rules.md`; the algorithm follows `algorithms/README.md` (doc + rows file + table runners).

Internal contract — `@loghub/binary-stub` (and the hook twin with the same names/semantics, CommonJS):

```ts
export const JPEG_SCAN_MAX_B64_CHARS = 65536;
export interface BinaryInfo { bytes: number; width?: number; height?: number }
/** Returns the input reference when nothing was stripped, otherwise a new value; never mutates. */
export function stripBinaryPayloads<T>(record: T): { record: T; stripped: number };
export function imageDimensions(base64: string): { width: number; height: number } | null;
/** Reads a `source` object or a `toolUseResult.file` object: stub fields first, base64 fallback. */
export function readBinaryInfo(holder: { data?: unknown; base64?: unknown; bytes?: unknown; width?: unknown; height?: unknown }): BinaryInfo | null;
```

Hook twin additionally exports `stripNdjsonBinary(buf: Buffer): { body: Buffer; stripped: number }` (same Buffer returned when nothing changed).

## External surface

- **API:** None. Routes, params and responses are unchanged; the parts route keeps serving stored `body_gz` with ETag/304.
- **DB:** None. No table/column change, no migration, no backfill; rows stored before the change keep their payloads (FR-6). New rows simply hold stubs inside `logs.body` / `logs.body_gz`.
- **Other — transcript content format (stored and uploaded NDJSON):**
  - Payload `source` becomes `{ type:"base64", media_type:<kept>, data:"", bytes:<int>, width?:<int>, height?:<int> }` (width/height only when decodable); the block's `type` and other keys are kept.
  - `toolUseResult.file` becomes `{ ...other fields kept, base64:"", bytes:<int>, width?:<int>, height?:<int> }`.
  - Backward compatible: still valid JSON of the same shape; an old server or a cached old SPA still sees `source.type:"base64"` and counts the image, with 0 bytes and no PNG token estimate (accepted per requirements). A rollback shows new rows the same way.
- **Other — hook package:** hook version `4.2.0` (from 4.1.1) with a new module `binary-stub.js`; installer and dogfooded plugin re-synced. Hook upload protocol unchanged: `contentSha256` and chunked-resume sha/size cover the stripped body actually sent; append state (`appendSha256`/`appendBytes`/`appendLines`) still covers the raw local file. Old hooks keep working (server strips their uploads); new hook against an old server works (opaque JSON).
- **Other — shared package:** new `packages/binary-stub` (`@loghub/binary-stub`), server `file:` dependency, client Vite/tsconfig alias, included in the Docker build per `repo-local-packages.md`. No external dependency.
- **Config / env / CLI:** None.

## Test coverage plan

- Algorithm: new doc `docs/knowledgebase/algorithms/transcript-binary-stub.md` and rows `docs/algorithm-examples/transcript-binary-stub.json`, run by a new server jest `*.algo.spec.ts` (package code) and a new hook `__tests__/transcript-binary-stub.algo.test.js` (twin). Rows cover every shape in `research/binary-shapes.md`, PNG and JPEG (SOF past char 32) dimensions, GIF/PDF bytes only, idempotent stub, empty/non-string data untouched, `signature` untouched, decoder cap, and `readBinaryInfo` stub vs fallback; hook-only rows (`only: hook`) for an unparsable line and a line without `base64` passing byte-identical.
- Scenario `tests/scenarios/hook/s-hook-01.spec.ts`: a step where the fake hub sees no payload on the full, SessionEnd and append paths for a transcript with PNG, JPEG and PDF, and the stubs carry bytes/dimensions.
- Scenario `tests/scenarios/hook/s-compat-01.spec.ts`: the frozen previous-release hook uploads a transcript with images; the stored body has stubs only and `session_stats` image count/bytes equal those of the new-hook upload.
- Scenario `tests/scenarios/ingest/s-ingest-02.spec.ts`: full and append uploads are stripped; an append onto a row seeded before the change (inserted directly, bypassing ingest) leaves the seeded lines byte-equal.
- Scenario `tests/scenarios/repos/s-repo-09.spec.ts` (export → import): an archive with payloads imports as stubs.
- Scenario `tests/scenarios/view/s-sess-03.spec.ts`: the Logs tab Images row shows the same bytes/dims/tokens for a stubbed PNG as for the unstripped seeded one, JPEG gains dims/tokens (expected values from `estimateImageInputTokens`, not from the wireframe), and the parts route still answers 304 on revalidation.
- No contract registry change (no route change).

## Visual/UX notes

No layout change (wireframe `wireframes/logs-turn-images-section.svg`): JPEG rows and their tooltip now show `W×H` and `~N tok`. The wireframe's token numbers omit the formula's +1024 base; tests use the formula.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Shared package and algorithm | 5 | First: everything else consumes the package contract |
| 2 | Hook strip and release | 6 | Uses the rows file from chunk 1 |
| 3 | Server ingest strip and stats | 4 | Needs the package from chunk 1 |
| 4 | Client stub reading | 3 | Needs the package from chunk 1 |
| 5 | Scenarios and docs | 5 | Last: exercises hook, server and client together |

### Chunk 1 — Shared package and algorithm
`@loghub/binary-stub` exists, is wired into server and client, and is pinned by its algorithm doc and rows.
Where: `packages/binary-stub`, server/client package wiring, Dockerfile, `docs/knowledgebase/algorithms/`, `docs/algorithm-examples/`, a server `*.algo.spec.ts`
- [ ] `packages/binary-stub` exports the contract in Architecture decisions, follows the package rules (pure TS, erasable syntax, `.ts` relative imports) and has a README.
- [ ] The server resolves it as a `file:` dependency, the client via the Vite/tsconfig alias, and the Docker image builds with it (per `repo-local-packages.md`).
- [ ] Algorithm doc `transcript-binary-stub.md` (with a `Twins:` field naming the package and the hook copy) and rows file `transcript-binary-stub.json` exist and cover the cases in the Test coverage plan; `algorithms/README.md` Docs table and `docs/knowledgebase/index.md` list it.
- [ ] A server jest `*.algo.spec.ts` runs every non-hook-only row against the package and passes.
- [ ] Server and client typechecks pass.

### Chunk 2 — Hook strip and release
Hook 4.2.0 never uploads a binary payload in a transcript.
Where: `hook/.claude/telemetry_tool/` (new `binary-stub.js`, `send-logs-hook.js`, `prompt-upload-hook.js`, `append-upload.js`, `version.json`, `__tests__/`), installer and dogfooded plugin
- [ ] `binary-stub.js` implements the hook-side contract (Architecture decisions); `__tests__/transcript-binary-stub.algo.test.js` runs every non-server-only row, and hook `npm test` passes.
- [ ] Full upload (`processFile`), SessionEnd flush and prompt upload send stripped bodies; append deltas are stripped before `contentSha256` is computed, while append state stays over the raw file.
- [ ] Chunked-resume sha/size and `contentSha256` match the stripped body actually sent; records are never dropped or merged; an unparsable line goes out unchanged.
- [ ] The upload-skip manifest is still recorded for a session whose upload was only stripped (per Architecture decisions).
- [ ] `binary-stub.js` is in the installer's module list (`scripts/build-hooks-installer.js`) and ships in the dogfooded plugin; `version.json` is 4.2.0; `npm run build:hooks-installer` and the dogfood refresh (per `.claude/rules/hook.md`) are done; the `update-install-instructions` skill has been run.
- [ ] `.claude/rules/hook.md` and `hook-system-overview.md` state the binary-payload exception instead of an unconditional "never augment"; `hook-api-versioning.md` has the 4.2.0 compatibility row; the twin is registered in `twins-and-cross-cutting-rules.md`.

### Chunk 3 — Server ingest strip and stats
Nothing ingested after the change stores a binary payload, and stats read stubs.
Where: `server/src/logs/` (`logs.service.ts`, `claude-extractor.ts`, `repositories.controller.ts`)
- [ ] `LogsService.upsert` strips its input lines (full and append delta) and `writeImportedLog` strips imported lines before they are written; the stored `previous` lines of an append are not modified.
- [ ] `body_sha256`, the `content_sha256` check and `INGEST_VERSION` are unchanged (per TL;DR); the `ingest-version.ts` comment says why reading stub fields needs no bump.
- [ ] `claude-extractor.ts` image count/bytes use `readBinaryInfo` (stub `bytes`, base64 fallback) and still count only `tool_result` images; the vision CTE takes `(source->>'bytes')` when present, else the current length formula.
- [ ] Server lint, typecheck and algorithm tests pass.

### Chunk 4 — Client stub reading
The Logs tab shows the same image numbers for stubbed and unstripped images, plus JPEG dimensions.
Where: `client/src/viewer/pages/repository/session-log/log-parser.ts`
- [ ] `extractImagesInTurn` takes bytes/width/height from `readBinaryInfo` + `imageDimensions` of the package; the local `parsePngDimensions` is removed.
- [ ] JPEG images (stubbed or unstripped) get dimensions and `estInputTokens`; PNG values are unchanged; consumers of `ImageAccess` are untouched.
- [ ] Client lint, typecheck and algorithm tests pass.

### Chunk 5 — Scenarios and docs
The behaviour is covered end to end and the KB describes it.
Where: `tests/scenarios/` (the scenario files in Test coverage plan) and their fixtures, `docs/knowledgebase/`, `docs/product-kb/`
- [ ] The scenario steps listed in the Test coverage plan exist and pass on their declared modes; fixture transcripts carry small synthetic PNG, JPEG (with an EXIF segment before SOF) and PDF payloads in the shapes of `research/binary-shapes.md`.
- [ ] `llm-call-math.md` §4 states JPEG dimensions are now decoded; `log-schema/attachment-types.md` (or the transcript schema article) documents the stub shape per External surface.
- [ ] `session-log-view.md` notes images come from stubs with base64 fallback; `ingest-append.md` notes only the delta is stripped.
- [ ] `docs/product-kb/product-purpose-and-data-capture.md` records the owner-approved exception (binary bytes are unused, not a privacy redaction).
- [ ] Fast health set passes.
