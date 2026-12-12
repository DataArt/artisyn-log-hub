---
type: "Research"
title: "Core.js bundle shape, sizes and start-up — PoC conclusions"
description: "What the planning PoC established for the thin-entry + core.js hook build and which plan decisions rest on it."
---

# Core.js bundle — PoC conclusions (2026-12-12)

PoC: [docs/pocs/2026-12-12-2218-hook-core-bundle/](../../../../pocs/2026-12-12-2218-hook-core-bundle/README.md)
(numbers, method and scripts there).

- **Shape works.** Two esbuild passes (async API with a plugin; `buildSync` takes no plugins). The
  entries are built with a plugin that turns each import of the entry source into a stub
  `require("./core.js").get("<repo-relative id>")`. `core.js` is built from a generated id → lazy
  `require` table. 44 ids, nothing bundled twice. All 11 `--self-check` and `--self-check-parsers`
  pass. FR-3 holds.
- **FR-4 holds.** The per-tool-call events evaluate 13–19 core modules, with no tree-sitter, js-yaml,
  OKF, skill-catalog or harness-snapshot code among them.
- **Sizes.** Shipped JS goes from 2 425 583 B to 590 955 B (`core.js` 417 372 B). The tarball, measured
  without the README, goes from 911 477 B to 567 958 B (−37.7 %).
- **Start-up.** Without help, every start is +6–8 ms (Linux Node 22/24 and Windows), because
  `require('./core.js')` pre-parses 417 KB (~8 ms). With `module.enableCompileCache()` called by the
  thin entry before it loads `core.js`, that require drops to ~2.5 ms. Every entry then lands within
  −3…+2 ms of 5.1.0 on Linux, and `PostToolUse` is within noise on both OSes. So the NFR needs the
  compile cache; it is the reason for the plan's compile-cache decision.
- **Pitfalls for implementation:**
  - A banner before `"use strict"` drops strict mode.
  - `require.main === module` is always false inside `core.js`, so `user-state-bootstrap.js` needs an
    exported CLI start that the generated entry calls.
  - The `core.js` stdin entry shows up as a phantom source in coverage.
  - Docker Desktop bind mounts distort timings (measure on the container's filesystem).
- **Coverage.** c8 remaps the minified files onto the sources. Line-level granularity has to be
  confirmed with a scenario coverage run (`coverage-compare.mjs`).
- **WASM `core.js`** (owner's question): rejected. It would need a JavaScript engine compiled to WASM
  that interprets `core.js`, which starts and runs slower and has no Node APIs. The compile cache gives
  the "precompiled" gain without that.
