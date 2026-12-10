---
type: "Note"
title: "Strip Transcript Images — Research Findings 1"
description: "Verbatim research-subagent report used to plan the strip-transcript-images task (audit archive)."
---

Findings for the strip-transcript-images plan. I changed no files. I refreshed the `ce` index, ran a few `ce` queries, and ran two read-only queries on the local dev database (it holds no base64 payloads at all).

## Requirements summary
The hook should replace every base64 binary payload in the transcripts it uploads with a small stub before upload. A payload is any object at any depth with `source.type:"base64"` and a non-empty `source.data` string, plus `toolUseResult.file.base64`. This covers the main and sub-agent transcripts, `api-request-blob` lines and attachments. The stub keeps `type`, `source.type:"base64"` and `media_type`, sets `data:""`, and adds the original byte size `floor(len*3/4)`. For PNG and JPEG it also adds width and height.

The server runs the same algorithm at every write of `logs.body` (full upsert, append delta, zip import), so old hooks are stripped too. Rows stored before the change are never rewritten. Server image stats (`claude-extractor.ts`, the raw-JSONB SQL fallback in `repositories.controller.ts`) and the client's `extractImagesInTurn` read bytes and dimensions from the stub and fall back to the base64 length. The parts route stays byte-for-byte gzip with ETag and 304. The stripper and dimension decoder must be an algorithm doc with a rows file, and the hook keeps a plain-JS twin run against the same rows.

## Wireframes
`wireframes/logs-turn-images-section.svg`: no layout change. JPEG rows gain `W×H` and `~N tok`, and the tooltip rows (`buildImageTooltipRows`) fill in for JPEG.

**The wireframe's token numbers do not match the code's formula.** `estimateImageInputTokens` is `round(w*h/750 + 1024)`; the wireframe leaves out the +1024 base:

| Image | Wireframe | Formula |
|---|---|---|
| 1280×720 | ~1.2K | 2253 |
| 1568×784 | ~1.6K, tooltip "~1,639" | 2663 |
| 1280×1024 | ~1.8K | 2772 |
| Header total | ~4.6K | 7688 |

The values are synthetic, but the plan should not copy them into scenario expectations.

## Knowledgebase
- `hook-system-overview.md`
  - Line 200 says the `claude` namespace is uploaded "as is — never augmented", and line 471 says "Never augment Claude Code's transcripts". `.claude/rules/hook.md` repeats it ("Neve augment claude logs, always upload them as is").
  - This task breaks that rule on purpose (owner decision in `notes.md`), so the plan must update all three places plus the "Out of scope … uploaded as is" sentence near line 490.
  - Upload pipeline section: append path, the three call sites, fallback reasons.
- `docs/product-kb/product-purpose-and-data-capture.md`: says no field-dropping on the capture path without an owner decision. Record this exception there (binary bytes are unused, not a privacy redaction).
- `hook-api-versioning.md`:
  - add a compatibility-matrix row for the new hook version (hook is 4.1.1 now, so 4.2.0);
  - stubbed lines are ordinary JSON to an old server;
  - the `contentSha256` section says the hash is of the body actually sent.
- `algorithms/ingest-hash-skip.md` and `server/src/logs/ingest-version.ts`:
  - `INGEST_VERSION = 1`, and its comment says to bump it on "any change to the NDJSON parser … `extractClaudeStats`";
  - `body_sha256` is the raw staged body hash, computed before parsing (`upload-queue-scheduler.service.ts:567`).
- `algorithms/ingest-append.md`: the append delta is concatenated to the stored lines in `LogsService.upsert` Step 1a; the line count (`jsonb_array_length`) is unaffected by stubbing.
- `algorithms/hook-upload-skip.md`:
  - `planAppend` and `stateAfterFull` hash the **raw** file (`appendSha256`, `appendBytes`, `appendLines`);
  - the pending-chunked resume uses `sha256` and `totalSize` of the body passed to `uploadFileChunked`. Stripping that body first makes the resume cover the stripped payload automatically.
- `algorithms/ndjson-tolerance.md`: the closest precedent — a hook `ndjson-sanitize.js` and server `ndjson-parser.ts` pair with one rows file, each test filtering by `side`. For true twins, use the cost-formula / work-time pattern: same rows, `only: server|hook` pairs for differences, "Twins:" field.
- `algorithms/README.md`: one doc plus `docs/algorithm-examples/<name>.json`, loaded via `scripts/algo-docs/load-examples.cjs` (jest `*.algo.spec.ts`, vitest `*.algo.test.ts`, node `__tests__/*.algo.test.js`). Add a row to the Docs table.
- `twins-and-cross-cutting-rules.md`: register the new twin. A twin change means changing every copy in the same task, plus a hook version bump and `npm run build:hooks-installer`.
- `llm-call-math.md` §4: documents the vision formula and says "PNG only, non-PNG falls back to bytes / BYTES_PER_TOKEN". Update it for JPEG.
- `session-log-view.md` (Images section, `ImageRow`, `SessionInfoVisionSection`) and `session-part-cache.md` (parts are served from `body_gz`, built by `log-body-gz.service.ts` from `body::text`): nothing changes on the read path if stripping happens before the write.
- `repo-local-packages.md`: how to add a shared server and client package under `packages/` (server `file:` link, client Vite/tsconfig alias, Dockerfile `COPY packages/`).
- `server-conventions.md`: never read transcripts in list or analytics endpoints. The vision CTE in `repositories.controller.ts` is an existing raw-JSONB fallback and must be kept consistent with the stub.
- `log-schema/attachment-types.md` lines 478–486: `api-request-blob` (`hash`, `message`). The KB documents no image, `document` or `toolUseResult.file` shapes.

## Existing patterns
**Hook**
- `hook/.claude/telemetry_tool/ndjson-sanitize.js` (`sanitizeNdjson`): a per-line pass that keeps healthy lines byte-identical and returns the same Buffer when nothing changed. It is the natural model and hook point for a per-record strip that re-emits only changed lines and keeps the record count.
- Hook transcript upload call sites (all `claude` / `claude-subagent`):
  1. `send-logs-hook.js` `processFile`, about lines 2508–2690. It keeps `rawBuf` (used for append state) separate from `body` (sanitized, then uploaded). The strip goes after `sanitizeNdjson`, before `uploadFileChunked` / `uploadFileMaybeCompressed`.
  2. `runSessionEndFlush`, about lines 1626–1720. It currently sends the raw body; `sanitizeNdjson` there only detects drops.
  3. `prompt-upload-hook.js`, about lines 200–271.
- `append-upload.js` `planAppend`: the delta is `sanitizeNdjson(buf.subarray(...)).body`, and `contentSha256 = bodyContentSha256(delta)` is in `uploadWithAppend`. Strip the delta before hashing; state stays over raw bytes.
- `upload-logs.js` `bodyContentSha256()` hashes the body as the server does.

**Server**
- `server/src/logs/upload-queue-scheduler.service.ts` `processRow`: order is sha → `content_sha256` check → tombstone → `checkUnchanged` → `parseNdjsonLinesTolerant` → `logsService.upsert(lines)`. Strip the parsed `lines` right before `upsert`; it is the only `upsert` caller (per `ce`).
- `server/src/logs/logs.service.ts`:
  - `upsert` Step 1a (append): `lines = [...previous, ...inputLines]`, where `previous` is the stored body;
  - `writeImportedLog` (about line 1345): the import insert or keep-longer update, fed by `parseJsonlToArray` → `parseNdjsonLines` (`export-import-zip.ts:138`).
- `server/src/logs/claude-extractor.ts:1264–1278`:
  - it counts an image only when `source.type==='base64'` and `data` is a string;
  - `""` is still a string, so a stub counts as an image with 0 bytes unless it reads the stub's bytes field;
  - it scans nested `tool_result` content only.
- `server/src/logs/repositories.controller.ts:2859–2888`: the `vision_stats_cte` uses `length(img->'source'->>'data') * 3 / 4`. Needs `COALESCE(<stub bytes>, …)`.

**Client**
- `client/src/viewer/pages/repository/session-log/log-parser.ts`, `parsePngDimensions`, `estimateImageInputTokens` and `extractImagesInTurn` (lines 648–744). It defaults `media_type` to `image/png`. Its consumers (`useCallTreeNodes.ts`, `context-data.ts:88`, `prompt-turn-helpers.tsx`, `session-info-derive.ts`, `SessionInfoVisionSection.tsx`) all read `ImageAccess`, so they need no change.
- `client/.../session-log/tool-calls.ts` `resultContent` (lines 154–181): prints `[binary data, N bytes]` from `it.data`. That field is undefined for image blocks (the data is at `source.data`), so it already shows 0 bytes today. Optionally read the stub bytes there.

**Shared code**
- `packages/` (`@loghub/pricing`, etc.): the server and client could share the stub-reading / dimension decoder; the hook keeps its plain-JS copy, as it does for pricing.

**Release mechanics**
- Hook version bump in `hook/.claude/telemetry_tool/version.json` (4.1.1 now).
- Then `npm run build:hooks-installer`.
- Refresh the dogfooded `.artisyn/marketplace/plugins/log-hub-hooks/`.
- Run the `update-install-instructions` skill.

**Tests (no image coverage exists anywhere today; no golden fixture contains an image block)**
- Algorithm: a new doc and rows file, plus three table tests (hook node, server jest, client vitest if the client gets the decoder or stub reader).
- Scenario steps in existing files:
  - `tests/scenarios/hook/s-hook-01.spec.ts`: a fake hub records every body; covers FR-1 / FR-2 on the full, SessionEnd and append paths, including a PDF `document`.
  - `tests/scenarios/hook/s-compat-01.spec.ts`: the frozen `tests/fixtures/legacy-hooks/4.0.0/` (the "previous hook release") against the new server; covers FR-3 / FR-5.
  - `tests/scenarios/ingest/s-ingest-02.spec.ts`: hash skip steps 12–16 and append steps 17–23; covers server strip on full and append, and a pre-change row left untouched (FR-6).
  - `tests/scenarios/repos/s-repo-09.spec.ts` or `s-repo-11.spec.ts`: import of an archive with images.
  - `tests/scenarios/view/s-sess-03.spec.ts`: Logs tab, parts ETag/304 and cache; covers the Images row with PNG and JPEG and the parts route unchanged.
  - Vision analytics and executive summary (FR-3a): `view/s-anlt-01.spec.ts` / `view/s-rept-01.spec.ts`, or a direct `session_stats` check in s-ingest-02.
- No API contract change: routes and params are unchanged.

## Open gaps
1. **Append onto a pre-change row.** Step 1a rewrites the whole body as `previous + delta`. Should `previous` (old lines carrying images) be stripped then? That rewrites old content, against the letter of FR-6, but it is free since the body is rewritten anyway. Or should only the delta be stripped? The plan must decide.
2. **`INGEST_VERSION` bump.** The extractor change (reading stub bytes) technically calls for one. A bump makes an old hook's identical re-upload re-processed, and therefore stripped, so the stored row changes. Without a bump, old-hook re-uploads stay hash-skipped and keep their images. Decide explicitly.
3. **Stub field names.** Not fixed yet (requirements defer to the plan), e.g. `source.bytes`, `source.width`, `source.height`, and a marker such as `source.stripped`. Also decide where `toolUseResult.file` gets `bytes` and the dimensions.
4. **JPEG decoder.**
   - A JPEG SOF marker can sit after EXIF or ICC segments far past the first 32 base64 characters. The hook and server have the full data; the client fallback for old JPEG rows would need a full-string scan or no JPEG fallback.
   - Undecided: whether the client fallback gets JPEG at all (FR-4 says "the same (or, for JPEG, better)").
   - GIF and WebP: bytes only.
5. **Shape gap.** The local dev DB has no base64 payload, and the KB documents no `toolUseResult.file` image shape, no `document` (PDF) block and no user-pasted `image` block. Real samples are needed to write the rows.
   - User-pasted images sit directly in `user.message.content[]`, not in a `tool_result`; the client and extractor do not count them today. The "any depth" rule strips them; decide whether the counts should include them.
   - `toolUseResult.file` may carry its own dimensions fields — unverified.
6. **Scope of namespaces.** The rule targets `claude` / `claude-subagent`. Undecided whether `artisyn`, `claude-otel` and `tool-calls` are walked. `tool-calls` stdout uses `encoding:'base64'`, which is not `source.type`, so it is outside the rule.
7. **Where shared code lives.** Options: a new `packages/` package for server and client, or a server-only module with a client copy. This decides how many runners the rows file needs.
8. **Hook performance.** Today `sanitizeNdjson` parses every line but never re-serialises. Stripping must re-stringify only the changed lines, ideally after a cheap substring pre-filter (`"base64"`). A changed line's bytes will differ from the original (key order is kept; escapes may differ), which is acceptable.
9. **Documentation of the exception.** The plan must change `.claude/rules/hook.md` and the hook-system-overview "never augment" lines. Otherwise the change violates a stated project rule.
