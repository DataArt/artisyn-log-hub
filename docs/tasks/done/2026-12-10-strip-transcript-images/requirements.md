---
type: "Task"
title: "Strip Base64 Binary Payloads From Session Transcripts"
description: "Transcripts carry base64 screenshots, PDFs and other binaries nobody uses (each one three times); the hook replaces them with a small stub carrying media type, size and (for images) dimensions before upload, and the server never stores binary bytes, so a screenshot-heavy session loads in about a second instead of ~10 s."
---

# 2026-12-10: Strip Base64 Binary Payloads From Session Transcripts

**Status:** done
**Archived:** 2026-12-25
**Priority:** medium
**Type:** bug
**Module(s):** hook, server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-232 https://github.com/DataArt/artisyn-log-hub/issues/232

## Description

The session log parts response carries base64 image payloads the client never displays (found on a
deployed install; synthetic shape below). Images are not needed on the server at all: the hook cuts
them out before upload and replaces each with a small metadata stub (byte size, media type,
width/height for PNG and JPEG), so the client keeps all current metadata. The change is
cross-cutting (hook → server ingest → stored data → client) and must stay backward compatible: old
hooks keep uploading full images for a long time, and already stored sessions carry them too.

Observed shape (synthetic numbers, same proportions):

- Opening a session in the Logs tab: every API call answers in < 0.4 s, except
  `GET …/sessions/:sessionId/logs/parts/:partSessionId/claude`, which answers its first byte fast
  and then downloads for ~10 s on a ~300 KB/s link.
- That part is ~6 MB of JSON, but gzip only gets it to ~3.5 MB (ratio ~1.7 instead of the usual
  5–10× for JSON) — because **~80 % of it is base64 JPEG screenshots** (~150 KB each) the agent
  read with the Read tool.
- Every image is stored **three times** in the transcript:
  1. `user.message.content[].content[].source.data` — the `tool_result` image block;
  2. `user.toolUseResult.file.base64` — the same string again;
  3. `api-request-blob.message.content[].content[].source.data` — the request copy Claude Code
     itself writes as a top-level transcript line (2.1.312+, `log-schema/attachment-types.md`).
- JSON parse in the browser is ~10 ms, so the cost is purely transfer.

What the client actually uses (`client/src/viewer/pages/repository/session-log/log-parser.ts`,
`extractImagesInTurn` / `parsePngDimensions`): only `source.data.length` (→ bytes),
`source.media_type`, and the first 32 base64 chars (→ PNG width/height → estimated image input
tokens). The result feeds `ImageRow` / the images summary in `PromptTurnItem.tsx`, the call tree
(`useCallTreeNodes.ts`), the context-usage chart (`context-data.ts`) and session info
(`session-info-derive.ts`). No component renders the image. `toolUseResult.file.base64` and the
`api-request-blob` copy are not read by the client at all.

Related KB: `session-log-view.md` (the `/logs` payload contract), `session-part-cache.md` (parts
served byte-for-byte from `logs.body_gz` / the disk cache, ETag = part revision),
`algorithms/ingest-append.md` (append ingest of transcript deltas), `hook-api-versioning.md`,
`log-schema/attachment-types.md` (`api-request-blob`), `algorithms/ingest-hash-skip.md`,
`algorithms/hook-upload-skip.md`, `server-conventions.md`.

## Functional Requirements

- **FR-1 Hook strips every binary payload before upload.** Log Hub uses no binary content, so the
  hook replaces every base64 binary payload in what it uploads with a stub: image blocks, base64
  `document` blocks (PDF) and any other block with `source.type: "base64"`, plus the
  `toolUseResult.file.base64` copy — in the transcript (main and sub-agent), the
  `api-request-blob` request copy and anywhere else of the same shape (e.g. `attachment`). In
  normal operation binary bytes never leave the user's machine.
- **FR-2 Stub keeps the metadata.** The stub keeps the block's shape recognisable (`type`,
  `source.type`, `source.media_type`) and adds the original byte size; for images it also adds
  width and height when decodable from the header — PNG **and** JPEG (today the client gets
  dimensions for PNG only). Hook and server produce the identical stub for the same input.
- **FR-3 Server never stores binary bytes.** Transcripts from old hooks (any version that still
  uploads full payloads) are stripped by the server at ingest with the same algorithm, so
  everything ingested after the change holds no binary payload in `logs.body` / `logs.body_gz`,
  regardless of hook version. Every write path of `logs.body` strips: full upsert, append delta
  (`ingest-append`) and repository import (`LogsService.importSession`).
- **FR-3a Server image stats read the stub.** `claude-extractor.ts` (`session_stats.image_count` /
  `image_total_bytes`) and the raw-JSONB fallback image query in `repositories.controller.ts`
  count stubbed images and take `bytes` from the stub, falling back to the base64 length, so the
  Vision analytics chart and the executive summary keep the same numbers.
- **FR-4 Client reads the stub.** `extractImagesInTurn` takes bytes / width / height from the stub
  when present and falls back to the current base64-based computation when the block still carries
  data, so the Images row, call tree, context chart and session info show the same (or, for JPEG,
  better) numbers as before.

  ![Logs tab Images section before/after wireframe](wireframes/logs-turn-images-section.svg)
- **FR-5 Backward compatible hook API.** Old hooks keep working unchanged; a new hook talking to an
  old server still works (the stub is ordinary transcript JSON to an old server).
- **FR-6 Already stored sessions stay as they are.** Rows stored before the change are not
  rewritten, migrated or re-gzipped: they keep their payloads and are served and shown exactly as
  today (FR-4 fallback). They leave with normal retention.

## Non-Functional Requirements

- A screenshot-heavy session part stored after the change is smaller by roughly the share of its
  binary bytes (the observed shape: ~6 MB → ~1.2 MB raw, ~3.5 MB → ~0.2 MB gzip); upload traffic
  from the hook and the size of new rows shrink the same way.
- No new per-request CPU peak on the parts route.
- Offline first: nothing in the change depends on network access.

## Acceptance Criteria

- [ ] A session recorded with the new hook uploads no base64 payload in any of the three
      locations; each image is a stub with media type, original byte size and, for PNG and JPEG,
      width and height matching the original (FR-1, FR-2).
- [ ] A session where the agent read a PDF uploads a stub with media type and original byte size
      in place of each base64 `document` payload (FR-1, FR-2).
- [ ] A session uploaded by the previous hook release is accepted and stored and served with no
      base64 payload (FR-3, FR-5).
- [ ] The Logs tab shows the same image count, bytes and estimated tokens for a PNG session as
      before the change, and now shows dimensions / estimated tokens for JPEG images (FR-4).
- [ ] A session stored before the change is untouched in the DB and opens with the same image
      count, bytes and estimated tokens as before (FR-6).
- [ ] For the same session, `session_stats` image count / bytes, the Vision analytics chart and the
      executive summary are the same whether it was uploaded by the new hook or by the previous
      hook release (FR-3a).
- [ ] Importing a repository archive exported before the change stores no base64 payload (FR-3).
- [ ] The parts route still answers with the stored gzip body, its ETag and a 304 on
      revalidation; no per-request JSON re-parse.

## Common sense considerations

- The stub's `bytes` is the decoded size the client computes today (`floor(base64.length * 3 / 4)`),
  so PNG numbers stay identical; exact stub field names are fixed in the plan.
- `toolUseResult.file.base64` loses its string and gets the same `bytes` (and dimensions); other
  `file` fields stay.
- The stripper and the JPEG/PNG dimension decoder are an algorithm with a doc in
  `docs/knowledgebase/algorithms/` and a rows file in `docs/algorithm-examples/` (test policy); the
  hook keeps its own plain-JS copy, checked against the same rows.
- A payload to strip is any object at any depth with `source.type: "base64"` and a non-empty
  string `source.data` (whatever its `type`), plus `toolUseResult.file.base64`; the transform is
  idempotent (a stub passes through) and leaves other blocks untouched — these cases, including a
  PDF `document` block, are rows in the rows file.
- The stub keeps `source.type: "base64"` and sets `data` to `""`, so old servers and cached old
  SPAs still count the image (with 0 bytes); other field names are fixed in the plan.
- `api-request-blob.hash` stays unchanged; nothing recomputes it after its `message` is stubbed.
- In the hook, stripping runs per record on the outgoing payload, after the append state
  (`sha256`, `bytes`, `startLine`) is computed over the raw local file; records are never dropped
  or merged, and `contentSha256` / resume sha and size cover the stripped payload actually sent.
- If the hook cannot strip a line (malformed JSON, unexpected structure), it uploads the line
  unchanged and the server strips it at ingest (FR-3).
- On the server, stripping runs after the declared `content_sha256` check and after the raw-body
  `body_sha256` is computed, so the ingest hash-skip keeps working.
- No backfill, migration or gzip rebuild of rows stored before the change; they keep their payloads
  and leave with retention (FR-6).
- Dropping binary bytes of new uploads is intended and irreversible; after a rollback to an older
  release, stubbed images show without bytes / token estimate in the old UI, which is accepted.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

- Decision history (direction change, owner decisions): `notes.md`.
