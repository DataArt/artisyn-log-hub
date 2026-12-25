---
type: "Note"
title: "Hook Bundles: Minify and Share Common Code via core.js - notes"
description: "Decision log and evidence for the hook minify / core.js task."
---

# Notes

## 2026-12-12

Owner decisions on the scratch questions: (1) one `core.js` for everything, no hot/cold split — the
difference is small; (2) source maps are not shipped in the install; they go into every GitHub
Release as an asset, the docs link to the release, and the hook README gives one command per OS
(Windows, Linux/macOS) to download them from the release; (3) the OTEL receiver moves onto
`core.js` too.

## 2026-12-13 — final verification (chunk 6)

**Start-up (NFR), PoC `measure.js` re-run on the final build vs hook 5.1.0** (baseline: the
dogfooded 5.1.0 `scripts/` at the base commit; median ms, 20 measured runs, round-robin; raw JSON in
the PoC's gitignored `results/measure-*-final-vs-510*.json`):

| Entry | Win Node 26.15 (5.1.0 → new) | Linux Node 22.23 | Linux Node 24.24 |
|---|---|---|---|
| lifecycle-hook.js --self-check | 42.3 → 42.4 | 22.7 → 22.6 | 24.1 → 24.5 |
| otel-ensure-receiver.js --self-check | 38.8 → 40.9 | 18.1 → 19.8 | 20.1 → 21.7 |
| otel-receiver.js --self-check | 45.2 → 47.5 | 22.4 → 23.7 | 25.1 → 25.6 |
| post-turn-analysis-hook.js --self-check | 37.5 → 38.4 | 17.4 → 18.7 | 18.5 → 19.9 |
| post-turn-analysis-worker.js --self-check | 48.2 → 48.6 | 25.1 → 26.2 | 26.7 → 26.8 |
| prompt-upload-hook.js --self-check | 45.0 → 45.5 | 25.9 → 25.6 | 25.3 → 26.5 |
| send-logs-hook.js --self-check | 51.2 → 53.7 | 34.3 → 30.6 | 35.5 → 31.7 |
| telemetry-hook.js --self-check | 45.6 → 49.6 | 24.6 → 25.5 | 25.3 → 26.6 |
| tool-wrap-powershell.js --self-check | 44.3 → 43.8 | 23.2 → 24.5 | 24.2 → 26.2 |
| tool-wrap-tee.js --self-check | 37.3 → 39.7 | 17.3 → 19.2 | 18.4 → 20.1 |
| user-state-bootstrap.js --self-check | 42.7 → 42.0 | 21.2 → 22.2 | 23.0 → 24.0 |
| lifecycle-hook.js PostToolUse | 77.6 → 74.5 | 22.8 → 23.0 | 24.0 → 24.9 |

- Linux (container-local filesystem): every entry within −3.8…+2.0 ms — the band the plan accepted
  as "at the 5.1.0 level". Most `--self-check` runs are +1–2 ms (the prologue: compile cache +
  `require('./core.js')`); `send-logs-hook.js` is 3.7 ms faster; `PostToolUse` +0.2 / +0.9 ms.
- Windows: `telemetry-hook.js` read +4.0 ms here and +4.8 ms in a 40-run repeat (the PoC also saw
  +4.6), so it was re-measured in isolation (40 runs, round-robin): `--self-check` +1.0 ms, the real
  `PreToolUse` event +1.0 ms, `lifecycle-hook.js PostToolUse` −1.2 ms, `tool-wrap-powershell.js
  PreToolUse` −3.4 ms; with `NODE_DISABLE_COMPILE_CACHE=1` the same entry is +7.7 ms, so the cache
  is what holds it at the 5.1.0 level. The other Windows deltas move ±2–8 ms between repeats
  (`send-logs-hook.js` +2.5 then +8.2 ms) with p90 spread of 20–30 ms — machine noise. Verdict: no
  entry slower than 5.1.0 beyond noise; the TL;DR stop condition is not hit.
- Tarball (measure.js shape): JS 2 485 360 → 599 722 B, gzip 914 259 → 569 276 B (−38 %).

**FR-4 trace on the final build.** The PoC's `out/trace` is a PoC build, so the final build was
checked with V8 block coverage (`NODE_V8_COVERAGE`) of `core.js`, mapped through `core.js.map` to
the source modules whose code ran (top-level script range excluded, so an uncompiled lazy wrapper
does not count). Modules evaluated: `lifecycle-hook.js` `PostToolUse` / `PostToolUseFailure` /
`PermissionRequest` 20 each, `telemetry-hook.js` `PreToolUse` 19, `tool-wrap-powershell.js`
`PreToolUse(PowerShell)` 14 — each including the generated `core-entry` table, so 19 / 18 / 13
source modules, the PoC's numbers. None of `web-tree-sitter`, `tree-sitter-*`, `shell-parsers`,
`js-yaml`, `okf-*`, `skill-catalog`, `harness-snapshot` is evaluated on these events. Control:
`send-logs-hook.js --self-check-parsers` evaluates 98 modules including web-tree-sitter, js-yaml
and the OKF modules, so the method does see them.

**Scenario coverage of the hook (`coverage-compare.mjs`).** Hook scenarios (`@S-HOOK-*`,
`@S-COMPAT-01`, mode A, `--dev`) run with `NODE_V8_COVERAGE` (the hook children inherit it), `c8
report` over `hook/.claude/telemetry_tool/**`, once on the final build and once on a 5.1.0 build
of the base commit's hook sources (maps rebased onto the repo's sources). Result:
`hook/.claude/telemetry_tool` 99.87 % (52 files, 29 489 lines) → 100.00 % (54 files, 30 218
lines); no file fell. The final build still lists the hook source files (two more than 5.1.0:
`advisor-evidence.js`, `session-attribution-state.js`). Observation, not caused by this task: the
hook line figure is saturated for both builds — c8 / v8-to-istanbul marks a generated line
uncovered only when an unexecuted range spans the whole line, and the bundles (already in 5.1.0;
all the more so minified) pack many source lines into few generated lines. The hook number from
scenarios is therefore not a meaningful coverage measure; if it is ever needed, it needs a
non-minified coverage build or esbuild `lineLimit`.

**Fixes found by the scenario steps.**
- Thin-entry prologue: under `--self-check` / `--self-check-parsers` a missing or broken
  `core.js` now rethrows its load error (Node reports it with its own wording, e.g. "require is
  not defined in ES module scope", exit 1) and a mismatched one prints the mismatch and exits 1.
  Before, the fail-open swallowed it and the installer's post-install check showed a bare "exit 0"
  (S-INST-01 step 8d). Real hook events still fail open.
- Existing scenario steps adapted to the new layout: S-HOOK-01 15c and S-HOOK-04 6 allow Node's
  compile cache (`~/.artisyn/compile-cache/`, a cache, not hook state) as the only thing a no-op
  run leaves in the home; S-HOOK-09 looks for `windowsHide` in `core.js` (minified `!0`).
- README Linux / macOS command: `tar -xf maps.zip` fails with GNU tar (the default on most Linux
  distributions: "This does not look like a tar archive"); the command now runs
  `{ unzip -oq maps.zip || tar -xf maps.zip; }`.
