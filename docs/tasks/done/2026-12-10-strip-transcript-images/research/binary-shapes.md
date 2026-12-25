---
type: "Note"
title: "Strip Transcript Images — Binary Payload Shapes in Real Transcripts"
description: "Which base64 payload shapes Claude Code actually writes into transcripts, and how far into a JPEG the size header sits; the basis for the stub contract and the decoder cap."
tags: ["transcript", "images", "research"]
generated: { by: "claude-opus-5-5", at: "2026-12-10T23:00:00+04:00" }
---

# Binary payload shapes (2026-12-10)

Method: a Node script (not kept, structure-only output) walked the developer's own local Claude
Code transcripts (`~/.claude/projects/**/*.jsonl`), parsed every line containing `base64`, and
recorded the JSON path and key set of each payload. No payload data was kept.

## Shapes found

All `source` objects are `{type:"base64", media_type, data}` (key order varies: `type,data,media_type`
or `type,media_type,data`). Media types seen: `image/png`, `image/jpeg`, `application/pdf`.

| Line `type` | Path | Block `type` |
|---|---|---|
| `user` (main and `isSidechain`) | `message.content[].content[]` (inside `tool_result`) | `image`, `document` (PDF) |
| `user` | `message.content[]` (pasted by the person) | `image` |
| `user` | `toolUseResult[]` (MCP tool result, e.g. a browser screenshot) | `image` |
| `user` | `toolUseResult.file` (Read of an image) | — keys `base64`, `type:"image"`, `originalSize`, `dimensions{originalWidth,originalHeight,displayWidth,displayHeight}` |
| `user` | `toolUseResult.file` (Read of a PDF) | — keys `filePath`, `base64`, `originalSize` (no `type`, no media type) |
| `api-request-blob` | `message.content[].content[]` and `message.content[]` | `image`, `document` |
| `attachment` | `attachment.prompt[]` | `image` |

Not a payload: `api-request-blob.message.content[].signature` (thinking signature) is a long
base64-like string but has no `source.type` — it must stay untouched (a rows-file case).

## Consequences for the plan

- The "any object at any depth with `source.type:"base64"` + non-empty `source.data`" rule covers
  every shape above except `toolUseResult.file.base64`, which is the explicit second rule. No
  other location needs a special case.
- `toolUseResult.file` has no media type (and for PDF no `type`), so the dimension decoder must
  sniff the format from the decoded bytes (PNG signature / JPEG `FF D8`), not trust `media_type`.
- JPEG: the end of the first SOF segment sat between base64 char 223 and 962 of the payload
  (EXIF/JFIF segments before it), so the current 32-char PNG trick cannot work for JPEG. A scan
  cap of 65 536 base64 chars covers this with a wide margin and is cheap on every side.
- For every JPEG `toolUseResult.file` compared, the SOF width/height equalled the
  `dimensions` Claude Code recorded — the decoder reads the right header.
