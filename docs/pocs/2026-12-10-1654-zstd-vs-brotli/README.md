---
type: "PoC"
title: "zstd vs brotli for hook request bodies"
description: "Benchmark of gzip, brotli and zstd on the repo's NDJSON transcript fixtures at the body sizes the hook sends, to pick the encoding tried before gzip."
---

# zstd vs brotli for hook request bodies

**Task:** [2026-12-10-otel-loss-waf-heal](../../tasks/todo/2026-12-10-otel-loss-waf-heal/requirements.md)

## Question

Which encoding should the hook try before gzip: zstd or brotli? The goal is a body encoding that a
request-inspecting WAF is less likely to decode than gzip. The encoding must also not make the hook
slower or the traffic bigger.

## How to run

```
node bench.mjs
```

Run it from this folder. It needs Node with `zlib.zstdCompressSync`, which means Node ≥ 22.15 or ≥ 23.8.
It reads only repo fixtures: two `tests/golden/*/session.jsonl` and three `tests/corpus/sets/2026-10_cc-2.1.280/*/session.jsonl.gz`, 1.37 MB of NDJSON when decompressed.

## Result

Measured on Node 26.13.1. The table shows wire size as a percentage of gzip level 6, followed by compress time in ms.

| Body (bytes in) | gzip-6 | br-4 | br-6 | br-11 | zstd-3 | zstd-9 |
|---|---|---|---|---|---|---|
| 2 212 (small realtime batch) | 610 B, 0.019 | 95.2 %, 0.027 | 91.0 %, 0.365 | 85.4 %, 2.07 | 102.5 %, 0.015 | 98.2 %, 0.020 |
| 8 475 | 793 B, 0.032 | 88.0 %, 0.035 | 84.9 %, 0.403 | 78.9 %, 7.63 | 93.6 %, 0.015 | 91.2 %, 0.030 |
| 65 732 | 2 966 B, 0.192 | 69.4 %, 0.171 | 62.8 %, 0.770 | 58.2 %, 72.4 | 73.3 %, 0.030 | 67.1 %, 0.395 |
| 806 873 (≈ max realtime batch) | 45 381 B, 3.08 | 77.5 %, 1.83 | 71.1 %, 4.54 | 62.5 %, 974 | 79.3 %, 0.763 | 70.9 %, 5.03 |
| 1 370 908 (whole file) | 185 130 B, 10.6 | 37.4 %, 4.25 | 33.9 %, 8.81 | 30.5 %, 1 091 | 37.8 %, 1.21 | 34.5 %, 6.41 |

Decompression costs about the same for all three (≤ 1.5 ms per 1.37 MB). Every round trip was byte-exact.

### Findings

- **Size.** At comparable speed, brotli-4 and zstd-3 give the same size. Both send 20–30 % less than gzip for bodies of 64 KB or more. On a whole file they send about 62 % less, because gzip's 32 KB window misses repetition further back in a transcript. On bodies under 8 KB all three are within ±10 %.
- **Speed.** zstd-3 is the fastest compressor at every size: 4–9× faster than gzip and 2–3× faster than brotli-4 from 64 KB up. That matters because Claude Code hooks must not get slower.
- **Availability.**
  - Brotli is in `zlib` on every Node version.
  - zstd is available from Node 22.15 / 23.8. Every Node major the hook supports has it (22 ≥ 22.24, 24, 26). An older, unsupported Node is detected by `typeof zlib.zstdCompressSync` and stays on gzip.
  - The server image runs Node 26, so it has both.
- **WAF decoding.** No WAF was found to decode either encoding; the probed WAF does not even decode gzip. Request-body decoders in WAF and proxy stacks follow what HTTP stacks implement: gzip and deflate first, brotli next, because it is common in HTTP responses. zstd is the newest. This is a judgement, not a measurement.

### Decision

Use **zstd, level 3** as the first encoding, then gzip, then plain. It is the fastest, its size equals brotli's, and it is the least likely of the three to be decoded by a WAF. Brotli is not added as well: a second extra codec adds negotiation and test cases for no measurable gain.

On the server, the zstd decoder must cap its window (`ZSTD_d_windowLogMax`) so that a hostile frame cannot request a huge window. Level 3 frames use a window of at most 2^21 bytes.
