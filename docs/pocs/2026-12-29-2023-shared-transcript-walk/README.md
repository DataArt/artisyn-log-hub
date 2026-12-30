---
type: "PoC"
title: "Profiling findings: cost of each walk over a transcript"
description: "Measures time and live heap of every walk that the extraction of a claude transcript makes, to decide whether the independent walks can share one pass without a higher memory peak."
---

# Cost of each transcript walk

Task: [Fix the Inefficient Operations Found by the Profiling Mode](../../tasks/todo/2026-12-29-profiling-findings-fix/requirements.md)

## Question

FR-3 combines the passes that do not need each other's result. Combined passes keep all their accumulators
in memory at once. Is that small enough, and what does a pass cost?

## How to run

Needs a built server (`npm run build` in the repository root). The transcript is generated into `out/`.

```sh
node --expose-gc walk-cost.cjs 100
```

## Result

Generated transcript of 100 MB, 8,829 lines. "Live heap" is taken at the end of the walk, while the
accumulators are still referenced.

| Walk | Lines parsed | Time | Live heap |
|---|---|---|---|
| Main statistics | 8,829 | 202 ms | 2.8 MB |
| Skill and rule usage | 8,825 | 173 to 185 ms | 1.3 MB |
| File statistics, per category list | 8,695 | 163 ms | 0.2 MB |
| Turn walk | 8,829 | 160 ms | 1.9 MB |
| Harness usage | 5,797 | 28 ms | 0.7 MB |
| List flags | 5,797 | 25 to 27 ms | 0.4 MB |
| Workflows | 5,797 | 24 to 27 ms | 0.0 MB |
| Background notifications | 130 | 1 ms | 0.0 MB |
| *Parsing all lines, no extractor* | 8,829 | 151 ms | 0.0 MB |

- Almost all the time of a full walk is parsing. One shared pass pays for it once.
- All accumulators together are about 7 MB per 100 MB of transcript, against 4.9 MB at the highest point
  today. Sharing one pass is acceptable for memory.
- The OKF walks were not measured: the second one needs the result of the first and stays separate.
- The transcript is synthetic and has no deferred tools, workflows or many sub-agent calls. The peak on
  large files is checked at the end with `scripts/load-test/large-transcript.js`.
