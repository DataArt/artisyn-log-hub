---
type: "PoC"
title: "Hook compile cache (Node module.enableCompileCache)"
description: "Does Node's on-disk compile cache make the bundled hook start faster? No — and the real start-up cost of the per-tool-call hook is six repeated git spawns."
tags:
  - hook
  - performance
generated: { by: "claude-code", at: "2026-12-12T20:31:00+04:00" }
---

# PoC: compile cache for the bundled hook

Task: none yet — an ad-hoc question after the hook moved to esbuild bundles with a Node.js ≥ 22
floor (hook `5.0.0`, see [hook-system-overview.md](../../knowledgebase/hook-system-overview.md)
"Build"). The bundles are large (`send-logs-hook.js` ~780 KB, `lifecycle-hook.js` ~280 KB) and
Node parses them on every hook start; `lifecycle-hook.js` starts after **every tool call**
(`PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `PostToolBatch`, …).

## Question

1. Does Node's on-disk V8 compile cache (`module.enableCompileCache()`, Node ≥ 22.1, or the
   `NODE_COMPILE_CACHE` env var) make the hook entries start measurably faster?
2. Where does the start-up time of the per-tool-call hook actually go?

## How to run

From this folder, after `npm run build` in `hook/`:

```sh
node bench.js 30            # all variants × all entries, writes results/bench-<os>-node<v>.json
node trace-run.js PostToolUse          # one lifecycle-hook event, every child process + caller
POC_MEMO_GIT=1 node trace-run.js PostToolUse   # same, with repeated git rev-parse memoised
# Node 22 on Linux (no git in the image → only the --self-check cases):
docker run --rm -v "<repo>/hook/build:/build:ro" -v "<this folder>:/poc" -w /poc node:22-slim node bench.js 20 /build
```

| File | Role |
|---|---|
| `bench.js` | Copies `hook/build/` to `work/`, builds a launcher variant, times `--self-check` of every entry and a real `lifecycle-hook.js` `PostToolUse` (throw-away git repo, isolated HOME, no server config — nothing leaves the machine). Round-robin, 3 discarded warm-up rounds, median / p90 |
| `trace-spawns.js` | `-r` preload: logs every `child_process` call with its duration and source frames; `POC_MEMO_GIT=1` memoises `git rev-parse --git-common-dir` per cwd |
| `trace-run.js` | Installs `hook/build/` in the user layout (`<repo>/.artisyn/marketplace/plugins/log-hub-hooks/scripts/`) inside the throw-away repo and runs one event with the tracer |

Variants in `bench.js`: `plain` (today), `env-warm` (`NODE_COMPILE_CACHE`, warm — upper bound,
not shippable: Claude Code's hook command cannot set a per-hook env var, and a settings `env` entry
would leak the cache into every `node` the user's session starts), `launcher-warm` (each entry is
a 3-line launcher that calls `enableCompileCache(<home>/.artisyn/compile-cache)` and requires the
unchanged bundle — the shippable shape; the cache cannot be enabled from inside the bundle itself,
because the bundle is already compiled by then), `launcher-cold` (empty cache every run — first
start after an upgrade).

## Result

### 1. Compile cache: no gain — rejected

Median / p90 ms, `--self-check`:

| Entry | Win, Node 26.15 plain | env-warm | launcher-warm | launcher-cold | Linux (Docker), Node 22.23 plain | launcher-warm |
|---|---|---|---|---|---|---|
| `lifecycle-hook.js` | 71.5 / 78.3 | 69.7 / 74.5 | 71.2 / 83.1 | 80.6 / 87.1 | 36.3 / 59.0 | 43.6 / 119.3 |
| `send-logs-hook.js` | 53.0 / 58.0 | 48.7 / 53.9 | 57.4 / 84.4 | 64.6 / 73.2 | 54.0 / 66.5 | 57.9 / 82.4 |
| `telemetry-hook.js` | 47.3 / 51.8 | 46.3 / 51.1 | 45.3 / 48.7 | 48.0 / 55.5 | 38.5 / 73.5 | 50.4 / 69.9 |
| `tool-wrap-tee.js` | 40.8 / 48.0 | 40.8 / 44.8 | 40.6 / 43.9 | 42.7 / 69.9 | 29.2 / 43.1 | 44.0 / 119.5 |

(all 11 entries: `results/` after a run — the pattern is the same for every entry.)

- On Windows / Node 26 the best case (`env-warm`) saves 0–4 ms on a ~40–70 ms start, inside the
  noise; the shippable launcher saves nothing and the first run after an upgrade costs +2–10 ms.
- On Linux / Node 22 every cached variant is **slower** (reading the cache costs more than it saves).
- Why: V8 compiles functions lazily, so a cold start compiles little more than the top-level code;
  the whole 11-entry cache is only ~220–230 KiB. Node's own start (`node -e 0` ≈ 40 ms on this
  machine) dominates, not parsing the bundles.

**Verdict: do not adopt.** It adds a launcher per entry, a cache folder in the user's home and a
cold-start penalty after every upgrade for no measurable gain.

### 2. The real cost: six identical `git` spawns on every tool call

`trace-run.js`, installed layout, `lifecycle-hook.js` with each per-tool-call event: about 210–250 ms
of wall time, of which ~150–170 ms is **six identical `git rev-parse --git-common-dir`** calls
(~25 ms each on Windows, the first ~35 ms) in the same process, for the same cwd:

```text
PostToolUse: exit 0, 210 ms wall
[spawn] +8ms   execFileSync git ["rev-parse","--git-common-dir"] took 34ms   git-context.js:116 ← :127 getGitRoot ← :186 getWorkDirPath
[spawn] +43ms  execFileSync git ["rev-parse","--git-common-dir"] took 26ms   … ← hook-guards.js:85 resolveInstalledRoot
… four more, same command, same cwd …
```

Callers: `resolveRootFromCommonDir()` (`git-context.js`) through `getGitRoot()` from
`getWorkDirPath()` (hook log, telemetry dir, work dir) and `resolveInstalledRoot()`
(`hook-guards.js`). Nothing memoises it per process (`scriptInstallRoot` memoises only its own
result).

Memoising that one call per cwd (simulated with `POC_MEMO_GIT=1`, one spawn left):

| `PostToolUse`, 5 alternating runs | median wall |
|---|---|
| today | ~250 ms |
| memoised | ~88 ms |

**≈ 160 ms less per tool call on Windows** (−65 %), with no new dependency and no install change.
A session with 500 tool calls spends ~80 s of hook time on this today. A fix is a small
per-process memo in `git-context.js` keyed by cwd (and by the `ARTISYN_PROJECT_ROOT` override);
the long-running `otel-receiver.js` would need either no memo or a short TTL, since a repo can be
moved or `git init`-ed while it runs — to be decided in the implementing task.

**Adopted in hook 5.1.0** (`git-context.js`, 10 s per-process memo, a failed lookup not memoised):
`trace-run.js PostToolUse` against that build shows one `git` spawn and ~90–115 ms wall.

Tested on: Windows 11, Node v26.15.0 (native); Linux Docker `node:22-slim`, Node v22.23.4
(`--self-check` only).
