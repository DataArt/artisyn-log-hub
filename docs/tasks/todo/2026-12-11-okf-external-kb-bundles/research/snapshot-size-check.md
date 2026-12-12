---
type: "Research"
title: "OKF snapshot line size — measured"
description: "What an okf-snapshot line carries per file and how big it really is; which size-driven protocol machinery of the requirements is justified (2026-12-12)."
---

## What a file entry carries

Metadata only, never article text: `{path, ignored, size, hash, meta}` (`okf-snapshot.js`). `meta` is
three booleans plus at most `type`, `status`, `superseded_by`, `stale_after`, each cut to 200
characters. `title` / `description` are kept once per bundle (root `index.md`). The file is read in
full only to hash it and to parse its 8 KB head.

## Measured with the hook's own `buildOkfSnapshot`

| KB | Files | Text on disk | Snapshot JSON | Bytes / file |
|---|---|---|---|---|
| This repo's KBs (4 bundles) | 225 | 3.37 MB | 57,041 B | 253.5 |
| Generated KB | 1,002 | 102.4 MB | 255,802 B | 255.3 |
| Generated KB at the file cap | 20,000 | 13.5 MB | 5,160,237 B | 258.0 |

Contrived worst case (260-char paths, all four meta strings at 200 chars): 1,305 B / file → the
existing 8 MB metadata guard drops meta at 20,000 files. The 10 MiB server line cap is reachable
only at the file cap with pathological paths.

## Conclusions

- A 1,000-file / 100 MB external KB costs ~0.25 MB of body; its real cost is the local first read
  and hash of 100 MB, which the mtime hash cache makes `stat`-only afterwards.
- Ten external bundles of realistic size are ~3 MB per request against a 64 MB public-mode limit.
- Not needed: a per-upload byte budget with ref deferral, a `max-bytes` stub reason, throttled
  re-sends, a per-session byte cap, stripping lines from `logs.body`, an old-server state machine,
  LRU accounting across hash-cache sections.
- Kept: the existing per-line 10 MiB cap and the per-bundle file cap (applied per external bundle),
  full/ref lines, a `max-files` stub and a count for over-limit bundles, the hash cache, the opt-out,
  server validation.
- Found on the way: the in-repo file cap is checked **before** `git check-ignore`, so a large
  ignored folder already drops the whole in-repo snapshot today.
