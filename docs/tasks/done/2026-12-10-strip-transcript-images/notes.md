---
type: "Note"
title: "Strip Transcript Images — Notes"
description: "Decision history and evidence trail for the strip-transcript-images task."
---

# Notes

## 2026-12-10

- Raw idea: stop sending base64 image bytes to the browser by replacing them with a small stub
  (byte size, media type, width/height for PNG and JPEG) in the session log parts response.
- Direction changed (owner) from "strip only in the derived `body_gz` copy, keep originals in
  `logs.body`" to "strip in the hook, never store image bytes on the server".
- Owner: sessions already on the server stay untouched, stored and shown the old way.
