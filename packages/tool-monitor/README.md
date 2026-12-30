# @loghub/tool-monitor

Repo-local package with the CLI tool monitoring rules shared by the Log Hub server, client and hook:
which tool names may be monitored (wrapped by the hook) and the capture limits, plus the reader of
the files a shell command changed. It is never
published; the server and the client consume its TypeScript sources directly, the hook through
its bundle.

| Export | Contents |
|---|---|
| `TOOL_DENYLIST` | Names that can never be monitored, each with its role (`shell`, `wrapper`, `agent`, `process`, `builtin`) — the role drives the validation message |
| `validateToolName` | `{ ok: true }` or `{ ok: false, code: 'empty' \| 'too_long' \| 'bad_chars' \| 'denylisted', message }`. Name rule `^[A-Za-z0-9._-]{1,64}$`, not `.` / `..`. The message is shown as is in the Monitored tools dialog and in the config PUT's 400 |
| `normalizeToolName` | The comparison key: trimmed, lower case, trailing `.exe` / `.cmd` / `.bat` / `.ps1` removed (denylist matching, case-insensitive uniqueness) |
| `denylistRole` | The denylist role of a name, or `null` |
| `readShellChanges`, `parseShellChanges` | The files and lines a shell call changed, from Claude Code's `bashEditDiff`, and the check of the same value sent by the hook. Rules: `docs/knowledgebase/algorithms/shell-file-changes.md` |
| `TOOL_NAME_MAX`, `CAPTURE_LIMIT_BYTES`, `STDIN_CAPTURE_LIMIT_BYTES`, `MAX_MONITORED_TOOLS` | 64, 102400, 102400, 100 |

## The hook

The hook (`hook/`) uses this package too (hook 5.0.0+): `hook/.claude/telemetry_tool/tool-wrap-names.js`
re-exports it next to the hook-only tool-wrap constants and `toolMentionRegex()`, so hook modules
keep requiring `./tool-wrap-names`. Both sides run the same examples table,
`docs/knowledgebase/algorithms/tool-monitor-name-validation.md` (server `*.algo.spec.ts`, hook
`tool-wrap-names.algo.test.js`).

## How it is wired

The same as `@loghub/pricing` (see `packages/pricing/README.md` and
`docs/knowledgebase/repo-local-packages.md`):

- **Server** — a `file:../packages/tool-monitor` dependency in `server/package.json`.
- **Client** — an alias in `client/vite.config.ts` and `client/tsconfig.json` (`paths`, `include`).
- **Hook** — a `file:../packages/tool-monitor` dev dependency in `hook/package.json` (npm links it
  into `hook/node_modules`, so the hook sources and their `node --test` algorithm tests resolve it;
  Node strips the types). What ships is the bundle: `hook/scripts/build.js` aliases
  `@loghub/tool-monitor` to `src/index.ts` and esbuild compiles it into each hook entry point, so an
  installed hook needs neither the package nor type stripping.

## Rules

- Pure TypeScript only: no dependencies, no Node or DOM APIs.
- Erasable syntax only (no `enum`, `namespace` or parameter properties).
- Relative imports end in `.ts`.
