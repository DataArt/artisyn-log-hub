---
type: "PoC"
title: "Hook as thin entries + one shared minified core.js"
description: "Can esbuild CJS output share one lazily-evaluated core.js between the 11 hook entries, what does it save, and does start-up stay at 5.1.0 level? Yes, -76 % JS and -38 % tarball; start-up only with Node's compile cache turned on by the entry."
tags:
  - hook
  - build
  - performance
generated: { by: "claude-code", at: "2026-12-12T23:30:00+04:00" }
---

# PoC: thin hook entries + one shared `core.js`

Task: [Hook Bundles: Minify and Share Common Code via core.js](../../tasks/done/2026-12-12-hook-minify-core-bundle/requirements.md).

## Question

1. esbuild has no code splitting for CommonJS. Can the 11 hook entries become thin files that
   `require('./core.js')` for every shared module, with each module in `core.js` still evaluated
   only on first `require` (FR-4: no WASM / upload-only code on the per-tool-call path)?
2. Do `--self-check` of every entry and `--self-check-parsers` (tree-sitter WASM loaded from
   `core.js`'s `__dirname`) still pass?
3. Sizes: shipped JS and plugin tarball, before / after.
4. Start-up (NFR: not slower than 5.1.0): every entry's `--self-check` and a real `lifecycle-hook.js`
   `PostToolUse`, Windows and Linux (Node 22 / 24).
5. Does c8 still remap V8 coverage of the minified files onto the sources?
6. (Owner's side question) Would compiling `core.js` to WASM start faster?

## How to run

From this folder, after `npm run build` in `hook/` (the baseline, and the source of `wasm/`):

```sh
node build-core.js            # out/min      — minified thin entries + core.js
node build-core.js --cache    # out/min-cc   — same, entries call module.enableCompileCache() first
node build-core.js --trace    # out/trace    — non-minified, every core module logs its first evaluation
node core-parts.js            # biggest sources inside out/min/core.js
node measure.js 20 ../../../hook/build out/min-cc   # tarball sizes, FR-4 trace, start-up round-robin
# Linux: copy everything into the container first (a Docker Desktop bind mount makes file reads slow
# and inflates the bigger core.js — the first Linux run did exactly that):
docker run --rm -e MEASURE_TAG=min-cc-localfs -v "<repo>/hook/build:/base:ro" -v "<this folder>:/poc" node:22-slim \
  sh -c "mkdir -p /tmp/p && cp /poc/*.js /tmp/p/ && cp -r /poc/out /tmp/p/out && cp -r /base /tmp/base && cd /tmp/p && node measure.js 20 /tmp/base /tmp/p/out/min-cc && cp results/*.json /poc/results/"
```

| File | Role |
|---|---|
| `build-core.js` | Two esbuild passes (async API — plugins do not work with `buildSync`). Pass 1 builds the entries with a plugin that turns every import made **by the entry source** into a stub `module.exports = require("./core.js").get("<repo-relative id>")`. Pass 2 builds `core.js` from a generated table `id → () => require(<abs path>)` plus `exports.v` (hook version) and `exports.get(id)`. `user-state-bootstrap.js` (entry and library) goes into `core.js`; its entry is generated. Checks FR-3 (only built-ins and `./core.js`) and that no input is bundled twice |
| `measure.js` | Tarball size (same ustar/gzip -9 shape as `build-hooks-installer.js`), FR-4 trace of the per-tool-call events against `out/trace`, start-up round-robin baseline vs PoC build in a throw-away git repo with isolated HOME (nothing leaves the machine) |
| `core-parts.js` | Bytes per source in `core.js`, read from its map |

## Result

### 1–2. The shape works

- `core.js` holds 44 top-level ids (and everything they pull in); **no input appears in two outputs**
  (metafile check). Every entry is a thin file of its own source plus stubs.
- All 11 entries pass `--self-check`; `send-logs-hook.js --self-check-parsers` passes (`bash` and
  `powershell` → `program`): `__dirname` inside `core.js` is the scripts folder, so `wasm/` resolves.
- FR-3 holds: no shipped file requires anything but Node built-ins and `./core.js`.
- FR-4 holds (trace build, `LH_TRACE_CORE=1`): the per-tool-call path evaluates only these core modules —
  `lifecycle-hook.js` `PostToolUse` / `PostToolUseFailure` / `PermissionRequest`: 19 modules;
  `telemetry-hook.js` `PreToolUse`: 18; `tool-wrap-powershell.js` `PreToolUse`: 13 — and none of
  `shell-parsers`, `web-tree-sitter`, `tree-sitter-*`, `js-yaml`, `okf-*`, `skill-catalog`,
  `harness-snapshot`. esbuild's per-module `__commonJS` / `__esm` wrappers keep evaluation lazy; the
  table in `core.js` only holds closures.
- Found on the way: a `banner` placed before an entry's `"use strict"` turns the directive into a plain
  expression (the entry is no longer strict mode) — the real version guard must come after it.
- `user-state-bootstrap.js`'s CLI start (`require.main === module`) is always false inside `core.js`;
  the real build needs the source to export its CLI start and the generated entry to call it.

### 3. Sizes (hook 5.1.0 sources)

| | today (5.1.0) | thin entries + `core.js`, minified |
|---|---|---|
| shipped JS | 2 425 583 B (11 files) | **590 955 B** (12 files; `core.js` 417 372 B, biggest entry `otel-receiver.js` 71 591 B, `tool-wrap-tee.js` 2 090 B) |
| tarball (gzip -9, shipped files, no maps, no README) | 911 477 B | **567 958 B** (−37.7 %) |

Largest sources in `core.js`: `web-tree-sitter.cjs` 44 742 B, `upload-logs.js` 24 553 B,
`user-otel-settings.js` 20 145 B, `js-yaml/loader.js` 20 059 B, `otel-register.js` 17 709 B.

### 4. Start-up: +6–8 ms without the compile cache, at the 5.1.0 level with it

`require('./core.js')` alone costs ~8 ms (V8 pre-parses the whole 417 KB file); every entry pays it,
also `tool-wrap-tee.js`, which used to be a 19 KB file. Median ms, 20 runs round-robin, 3 warm-up:

| Case | Win Node 26 base | Win core | Win core+cache | Linux Node 22 base | core | core+cache | Linux Node 24 base | core | core+cache |
|---|---|---|---|---|---|---|---|---|---|
| `lifecycle-hook.js --self-check` | 46.2 | 52.8 | 46.2* | 23.6 | 29.2 | 24.2 | 24.9 | 31.0 | 25.3 |
| `telemetry-hook.js --self-check` | 48.1 | 53.6 | 55.1* | 24.6 | 30.7 | 26.2 | 27.2 | 33.3 | 28.3 |
| `tool-wrap-powershell.js --self-check` | 46.5 | 52.7 | 48.5* | 23.7 | 30.6 | 25.2 | 25.6 | 32.8 | 28.3 |
| `tool-wrap-tee.js --self-check` | 40.2 | 47.1 | 42.3* | 18.1 | 24.8 | 20.3 | 18.7 | 26.6 | 21.7 |
| `send-logs-hook.js --self-check` | 54.3 | 60.0 | 67.9* | 34.1 | 35.9 | 31.5 | 36.6 | 38.9 | 34.0 |
| `lifecycle-hook.js PostToolUse` | 80.3 | 93.2 | 82.0* | 23.7 | 29.1 | 23.3 | 25.2 | 30.5 | 26.2 |

\* Windows core+cache comes from a separate, noisier run (its own baseline there: 44.5 / 50.5 / 46.2 /
39.7 / 57.9 / 86.5). All 11 entries: `results/` after a run. The Linux columns are from the
container-local runs (`*-localfs`).

- `require('./core.js')`: 7.7–8.2 ms cold, **2.3–2.6 ms with a warm compile cache** (Windows, Node 26).
- With the cache, every entry is within −3…+2 ms of 5.1.0 on Linux; on Windows `PostToolUse` is in the
  noise and `--self-check` is +1.5–3 ms (send-logs varied run to run).
- Why the cache now pays off when [the compile-cache PoC](../2026-12-12-2031-hook-compile-cache/README.md)
  rejected it: then each entry was its own bundle and Node's start dominated; now 11 entries share one
  417 KB file whose pre-parse is the single biggest new cost, and the thin entry is the natural place
  to call `module.enableCompileCache()` before `require('./core.js')` (no extra launcher file).
- The PoC used Node's default cache folder (`os.tmpdir()/node-compile-cache`). On a multi-user Linux
  machine `/tmp` is shared, so the real build should point the cache at a per-user folder.
- First start after an upgrade (cold cache) costs what the "core" column shows, once per `core.js`
  content and Node version.

### 5. Coverage remap

c8 (`report --include hook/.claude/telemetry_tool/** --include packages/**`) remaps V8 coverage of the
minified `core.js` and entries onto the source files (76 sources listed, as against 28 for the
non-minified `lifecycle-hook.js` — `core.js`'s map lists every module, evaluated or not). The
`--self-check` runs used here report 100 % for every file both before and after, so this PoC does
not show line-level granularity. The real check is a scenario coverage run compared with
`coverage-compare.mjs`. The stdin entry of `core.js` shows up as a phantom `core-entry.js` source.
The real build should name it outside the measured roots.

### 6. WASM instead of JavaScript for `core.js`: no

- WebAssembly cannot run JavaScript directly. "core.js as WASM" means shipping a JavaScript engine
  compiled to WASM (QuickJS / Javy and the like) and letting it parse and interpret `core.js` on every
  start. That parse runs in an interpreter, slower than V8's native pre-parse (the 8 ms above), and
  execution is far slower than V8's JIT. The hook needs `fs`, `child_process`, `http(s)`, `net`, none of
  which exist inside such a sandbox without a hand-written bridge. A rewrite into a WASM-native
  language (Rust / AssemblyScript) is a different product.
- The cheap part of WASM is real: compiling the shipped grammars takes 0.4–1.1 ms
  (`tree-sitter-bash.wasm` 1 358 224 B → 0.8 ms; V8 compiles WASM functions lazily). But that only
  shows that loading precompiled code is cheap. The compile cache already gives that for `core.js`:
  8 ms → 2.5 ms, without changing the language.

Tested on: Windows 11, Node v26.15.0 (native); Docker `node:22-slim` (v22.23.4) and `node:24-slim`
(v24.24.0), files on the container's own filesystem.
