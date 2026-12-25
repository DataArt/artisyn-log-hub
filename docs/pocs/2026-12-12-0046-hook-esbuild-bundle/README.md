# PoC: bundled hook with tree-sitter and the server's OKF access extraction

Task: [OKF external KB bundles](../../tasks/done/2026-12-11-okf-external-kb-bundles/requirements.md)
(FR-1, FR-14..FR-19).

## Question

1. Can esbuild bundle a hook entry point into one self-contained CommonJS file (platform node,
   target node22) that pulls in `@loghub/bash-view` (TS, ESM, `.ts` imports), `web-tree-sitter`
   0.27.1 with the `tree-sitter-bash` 0.25.1 / `tree-sitter-powershell` 0.26.6 grammars, and the
   server's `server/src/logs/okf/okf-access-extractor.ts`? Is that extractor's import graph free of
   NestJS / Node / DB dependencies?
2. Does the bundle work from a folder with no `node_modules` (parse Bash / PowerShell, run the
   extraction on fake `tool_use` calls)?
3. Sizes: bundle, WASM, gzip tarball vs today's hook payload (`HOOK_JS_FILES`).
4. Start-up cost (FR-17): source vs bundled entry, bundle with tree-sitter code but lazy WASM,
   and the cost of a real WASM init.
5. Which Node versions it was tested on.

## Layout

| File | What |
|---|---|
| `src/okf-runtime.js` | Server extractor + `@loghub/bash-view` + lazy tree-sitter loader (`wasm/` next to the bundle) |
| `src/okf-demo.js` | Entry (d): init both grammars, parse 3 commands, run `extractOkfDetail` on a fake node |
| `src/lifecycle-okf-entry.js`, `src/send-logs-okf-entry.js` | Entries (c, c2): the real hook entry + the OKF runtime bundled in |
| `build.js` | esbuild → `dist/` (also bundles the real `lifecycle-hook.js` / `send-logs-hook.js` unchanged = b, b2), copies WASM and `version.json` |
| `run-check.js` | Copies `dist/` to `runtime-copy/dist/`, checks no bundle requires a non-built-in, runs the demo and every `--self-check` |
| `sizes.js` | Sizes + gzip tarballs; full-payload estimate (all 11 Node-run hook scripts bundled, plain and minified) |
| `bench.js` / `bench-docker.js` | Cold-start wall time, round-robin, 3 discarded warm-up rounds, median / p90 |

`.npmrc` sets `ignore-scripts=true`: the grammar packages carry a native `node-gyp-build` install
script; only their `.wasm` files are used.

## How to run (from this folder)

```sh
npm install
node build.js
node run-check.js
node sizes.js
node bench.js 20
# Node 22 / 24 on Linux, only dist/ mounted (no node_modules):
docker run --rm -v "<poc>/dist:/hook:ro" -w /hook node:22-alpine node okf-demo.js
docker run --rm -v "<repo>/hook/.claude/telemetry_tool:/src:ro" -v "<poc>/dist:/hook:ro" \
  -v "<poc>/bench-docker.js:/bench.js:ro" node:22-alpine node /bench.js 20
```

## Result

### 1. Bundling — yes

`esbuild.buildSync({ bundle, platform: 'node', format: 'cjs', target: 'node22',
alias: { '@loghub/bash-view': '<repo>/packages/bash-view/src/index.ts' } })` builds every entry with
no warnings; the server `.ts` files and the `.ts`-suffixed imports of bash-view need no config
(20 TS inputs). esbuild resolves `web-tree-sitter` through its `require` export condition
(`web-tree-sitter.cjs`), so there is no `import.meta.url` in the output. No bundle `require`s
anything but Node built-ins.

Import graph of `okf-access-extractor.ts` — no NestJS, no DB, no `node:` imports:

| Import | Status |
|---|---|
| `@loghub/bash-view` | pure package, never imports `web-tree-sitter` (parsers are handed in) |
| `../change-surface/path-normalise` | no imports, no Node APIs — but it lives in `server/`, so it must move into the package too |
| `./okf-constants` | constants only (also holds server-only backfill settings — split) |
| `./okf-pointers` | pure, but **imports `globStaticPrefix` back from `okf-access-extractor`** (import cycle) — must move together or the helper moves out |
| global `Buffer.byteLength` (`toolResultBytes`) | the only Node API; fine in the hook, replace with `TextEncoder` for a package the client may alias |

NestJS (`Logger`) appears only in the loaders `server-bash-parser.ts` / `server-powershell-parser.ts`,
not in the extractor.

Structural blocker: there is no path-producing stage to import. `accessesOfCall` (not exported)
turns every path into a repo-relative key right away (`toAbsolute` → `resolveRepoPath(abs, roots)`),
and `extractOkfDetail` returns nothing when `roots` is empty. The PoC therefore ran it with the
external KB root as `roots`; FR-14's "absolute paths with op / range" stage needs that function
split out (absolute path + op + range + pattern before `resolveRepoPath`).

### 2. It works from a folder with no `node_modules`

`run-check.js` (copy under `runtime-copy/`) and Docker (only `dist/` mounted) give the same output:

```text
Bash  cat /d/work/kb/x.md          (program (command name: (command_name (word)) argument: (word)))
                                    readAccess: /d/work/kb/x.md read
Bash  sed -n '1,20p' docs/kb/a.md  (program (command name: (command_name (word)) argument: (word) argument: (raw_string) argument: (word)))
                                    readAccess: docs/kb/a.md read, range 1..20
PS    Get-Content D:\work\kb\x.md  (program (statement_list (pipeline (pipeline_chain (command command_name: (command_name) command_elements: (command_elements (command_argument_sep) (generic_token)))))))
                                    readAccess: D:/work/kb/x.md read
```

`extractOkfDetail` over a fake node (cwd `D:\work\app`; Read `D:\work\kb\x.md`, Bash
`cat /d/work/kb/sub/y.md`, Bash `sed -n '1,20p' ../kb/a.md`, PowerShell `Get-Content D:\work\kb\z.md`,
Read `D:\work\app\README.md`):

- `roots = ['D:/work/kb']` → `kb_read x.md`, `kb_read sub/y.md`, `kb_read a.md (offset 1, limit 20)`, `kb_read z.md`
- `roots = ['D:/work/app']` → only `kb_read README.md` (external paths are filtered by `resolveRepoPath`)

The `/d/...` MSYS spelling and the relative `../kb` path resolve correctly.

### 3. Sizes

| Item | Bytes |
|---|---|
| `web-tree-sitter.wasm` | 210 415 (gzip 83 436) |
| `tree-sitter-bash.wasm` | 1 358 224 (gzip 184 676) |
| `tree-sitter-powershell.wasm` | 1 111 531 (gzip 100 852) |
| OKF runtime JS alone (`okf-demo.js` bundle) | 290 242 |
| `lifecycle-hook.js` bundled / + OKF runtime | 279 371 / 568 071 |
| `send-logs-hook.js` bundled / + OKF runtime | 497 622 / 790 997 |

| Payload | Raw | tar.gz |
|---|---|---|
| Today: 54 `HOOK_JS_FILES` + `version.json` | 1 339.1 KiB | **376.5 KiB** |
| 11 Node-run scripts bundled (send-logs with OKF) + WASM | 4 718.3 KiB (JS 2 100.9) | **834.3 KiB** |
| same, minified | 3 629.8 KiB (JS 1 012.4) | **699.8 KiB** |

Each entry carries its own copy of shared modules (no code splitting in CJS); the WASM files are
~369 KiB of the gzip.

### 4. Start-up (`--self-check`, 20 runs, median / p90)

Windows, Node v26.15.0 (native):

| Variant | Median | p90 | vs source |
|---|---|---|---|
| `node -e 0` | 28.7 | 33.2 | |
| a lifecycle-hook.js source | 43.6 | 52.6 | |
| b bundled | 37.3 | 39.4 | −14.5 % |
| c bundled + OKF runtime (WASM lazy) | 39.9 | 64.5 | −8.4 % |
| a2 send-logs-hook.js source | 52.4 | 62.4 | |
| b2 bundled | 41.5 | 65.5 | −20.8 % |
| c2 bundled + OKF runtime | 48.0 | 58.0 | −8.3 % |
| d init runtime + 2 grammars + 3 parses + extraction | 62.7 | 69.4 | |
| d0 same, V8 default WASM tiering | 296.0 | 323.3 | |

Linux container (Docker Desktop; the "source" rows read 54 small files through a bind mount, so
they are inflated — compare b vs c):

| Variant | Node 22.23.4 | Node 24.22.0 |
|---|---|---|
| `node -e 0` | 18.7 | 22.1 |
| b / c lifecycle | 38.5 / 47.3 | 42.6 / 50.6 |
| b2 / c2 send-logs | 50.8 / 58.1 | 54.5 / 61.7 |
| d WASM init + work | 84.7 | 93.1 |
| d0 V8 default tiering | 1 384.1 | 1 263.4 |

b and c stay within 20 % of a (both are faster than today's source on Windows). Bundling the OKF
runtime into an entry still costs +2.6 ms (Windows) / +8 ms (container) of JS evaluation even
with WASM lazy, so PostToolUse should not include it at all.

**WASM tier-up holds process exit.** With V8 defaults the JS work of (d) ends at ~45 ms but the
process exits at ~300 ms (Windows) / ~1.3 s (container): the background TurboFan compile of the
grammars must finish first. Setting, at runtime and before the first WASM compile,
`v8.setFlagsFromString('--no-wasm-tier-up')` and `v8.setFlagsFromString('--no-wasm-dynamic-tiering')`
brings it to 63 ms / 85 ms. `--liftoff-only` works only on the command line, not via
`setFlagsFromString`.

### 5. Node versions

Windows: v26.15.0. Linux (Docker `node:<v>-alpine`): v22.23.4 and v24.22.0 — demo output, both
`--self-check`s and the benchmark pass on all three.
