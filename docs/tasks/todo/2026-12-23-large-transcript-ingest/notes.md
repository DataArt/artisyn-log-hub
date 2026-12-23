---
type: "Task Notes"
title: "Notes: Bounded-Memory Ingest of Very Large Session Transcripts"
description: "Background moved out of requirements.md: how the upload queue treated a killed worker before 1.6.0."
---

# Notes: Bounded-Memory Ingest of Very Large Session Transcripts

## 2026-12-23: queue behaviour before 1.6.0

Before 1.6.0 a killed worker did not count as an attempt. The row went back to `pending` after the
3-minute lease and killed the next worker, endlessly. Since 1.6.0 a lost lease counts as an attempt
and the row is quarantined after 5, which ends the loop.
