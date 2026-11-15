# PoC: OpenCode CLI facts for a Work Hub `opencode` agent adapter

Task: [Work Hub workspace templates](../../tasks/todo/2026-11-14-workhub-workspace-templates/requirements.md)
(FR-2a — the `opencode` agent adapter and the OpenCode template image).

## Question

Every value the `AgentAdapter` trait (`work-hub/server/src/agent/mod.rs`) needs for OpenCode, verified by
running the real binary in the Work Hub default image: release, download URL and sha256, login files
and commands, a session id chosen by Work Hub, config / first-run, busy marker, disposable home paths,
an "append system prompt" equivalent, and anything else the adapter must know.

## How to run

From this folder. Needs Docker and the image `artisyn-work-hub-default:0.1.0-alpha.1`
(`npm run image` in `work-hub/`).

```sh
docker build -t workhub-opencode-poc:2 .                     # OpenCode 2.3.0 (default args)
docker build -t workhub-opencode-poc:1 --build-arg OPENCODE_VERSION=1.19.5 \
  --build-arg OPENCODE_SHA256=588310a336fa3b9df36b3f0225b26f679d453efaad0cf3d66c3651ef3ec1647a .
docker run -d --name oc-poc2 workhub-opencode-poc:2
docker cp fake-llm.mjs oc-poc2:/tmp/fake-llm.mjs
docker cp poc-provider-v2.json oc-poc2:/tmp/poc-provider-v2.json
docker exec oc-poc2 bash -c 'sudo mkdir -p /workspace/repo && sudo chown -R workhub /workspace \
  && cd /workspace/repo && git init -q && git -c user.email=a@b -c user.name=a commit -q --allow-empty -m init'
# fake model: an OpenAI-compatible server that logs request bodies and streams for N seconds
docker exec oc-poc2 tmux new-session -d -s llm 'node /tmp/fake-llm.mjs 4010 /tmp/llm.log 10'
docker exec oc-poc2 bash -c 'cp /tmp/poc-provider-v2.json ~/.config/opencode/opencode.json'
# a chat with a Work Hub-chosen id, driven in tmux
docker exec oc-poc2 bash -c 'cd /workspace/repo && tmux new-session -d -s chat -x 160 -y 40 \
  "opencode --standalone -s ses_6f1c2a3b4d5e4f608a9b0c1d2e3f4a5b"'
docker exec oc-poc2 tmux send-keys -t chat 'hello' Enter
docker exec oc-poc2 tmux capture-pane -p -t chat          # "esc interrupt" while streaming
docker exec oc-poc2 opencode session list --standalone    # the chosen id is listed
docker rm -f oc-poc2
```

`poc-provider.json` is the same fake provider in OpenCode 1 config shape (pass it with
`OPENCODE_CONFIG=/tmp/poc-provider.json`). The individual checks are listed with their commands in
**Result**. Downloads (`dl/`) and the upstream source clones used for reading (`src-ref/` = tag
v1.19.5, `src-ref-v2/` = tag v2.3.0, `git clone --depth 1 --branch <tag>
https://github.com/anomalyco/opencode`) are ignored.

## Result

### Release line — the main finding

The repo moved from `sst/opencode` to **`anomalyco/opencode`** (MIT; `gh api repos/anomalyco/opencode`
→ `license.spdx_id = MIT`). There are two live major lines:

| | OpenCode 1 | OpenCode 2 |
|---|---|---|
| Newest release | **v1.19.5** (2026-10-28), still GitHub "latest" and npm `opencode-ai@latest` | **v2.3.0** (2026-11-13; 2.2.0 was 2026-10-27), npm package `@opencode/cli` |
| Status | last 1.x; its TUI shows "/update to upgrade to OpenCode 2.0" | the developed line, `opencode upgrade --major` moves 1 → 2 |
| Credentials | file `~/.local/share/opencode/auth.json` | rows in `~/.local/share/opencode/opencode.db` (SQLite, same DB as sessions); `auth.json` only imported once by a migration |
| Chat with a chosen id | not possible directly; works via `opencode import` (below) | `-s/--session`: "Session ID to continue, or **to create if it does not exist**" |
| Process model | TUI runs its server in-process | CLI and TUI talk to a background `opencode serve --service` daemon unless `--standalone` |

Recommendation: **OpenCode 2.3.0**, every command with `--standalone`. Its one gap is the login:
it is not a file, so `login_files` cannot express it (see Proposed adapter values).

### 1. Release, URL, sha256, layout, licence

- v2.3.0 x64: `https://github.com/anomalyco/opencode/releases/download/v2.3.0/opencode-linux-x64.tar.gz`
  sha256 **`fc0f81522aceeabac47693d88389efa2bc517ce74c2c38fd6967819fcc6e4d3b`** (computed with
  `sha256sum`; equals the release `SHA256SUMS` line and the API `digest`; in 2.x the x64 asset is
  byte-identical to `x64-baseline`).
  arm64: `…/v2.3.0/opencode-linux-arm64.tar.gz` sha256 `3207fb5cdec448d479242c0f1a14f4f7bdfcad3a79209b5eb8f9003725e93711`.
- v1.19.5 x64: `…/v1.19.5/opencode-linux-x64.tar.gz` sha256
  `588310a336fa3b9df36b3f0225b26f679d453efaad0cf3d66c3651ef3ec1647a`; arm64 `fae5be262d693b7c5e562856cc473e59e741772936db0c0600ac0d5ed5bd088b`.
- Layout: the tarball holds one file, `opencode` (a Bun single-file executable, ~250 MB for 2.3.0,
  ~214 MB for 1.19.5) at the archive root → `tar -xzf` then `/usr/local/bin/opencode`.
- Work Hub's default image is x64 only (`work-hub/image/Dockerfile` has no `TARGETARCH`; it fetches
  `linux-x64` Node and Claude), so the arm64 pins are for reference.
- Licence: MIT (`LICENSE` in the repo, `npm view opencode-ai license` → MIT).

### 2. Runs on the default image

glibc build, needs only libc/libpthread/libdl/libm (`ldd /usr/local/bin/opencode`), no extra apt
packages. `opencode --version` → `opencode v2.3.0` (v1: `1.19.5`). The musl assets are not needed.

### 3. Login

- **v2**: credentials live in the SQLite DB `.local/share/opencode/opencode.db` (table `credential`;
  `packages/core/src/credential/sql.ts`), together with sessions. `auth.json` is read once by migration
  `20260805200742_import_legacy_credentials`.
  - Interactive login: `opencode auth login` (provider picker; tested `opencode auth login anthropic`
    in tmux → "Connected to Anthropic"). Without a TTY it fails: "API key input requires an
    interactive terminal".
  - Status: `opencode auth list --standalone --format json` → exit 0 always; stdout a JSON array
    `[{ "id": "anthropic", "name": "Anthropic", "connections": [{ "type": "credential", "id": "cred_…",
    "label": "Anthropic", "method": "key" }] }]`; empty account → `[]`. A provider key in the env is
    listed as `{ "type": "env", "name": "ANTHROPIC_API_KEY" }` (seen only with `--standalone`, which
    runs with the caller's env — the background daemon has its own env). Logged in = exit 0 and any
    element with a non-empty `connections` array.
  - Logout: `opencode auth logout` without a TTY needs both arguments ("Pass an integration ID or
    name…", then "Pass a credential ID or label…"); `opencode auth logout <integration> <cred id>`
    works non-interactively. Logout of everything (verified, 2 credentials → `[]`):
    `sh -c 'opencode auth export --standalone </dev/null | node -e '"'"'…print integrationID+" "+id per item…'"'"' | while read -r i c; do opencode auth logout --standalone "$i" "$c" </dev/null >/dev/null; done'`
    (full body in Proposed adapter values).
  - Copy between workspaces: `opencode auth export --standalone` (JSON with secrets, `[{id,
    integrationID, label, active, value}]`) → `opencode auth import --standalone [file|stdin]`
    ("Imported 2 credentials"), verified.
- **v1**: file **`.local/share/opencode/auth.json`** (mode 0600; `packages/opencode/src/auth/index.ts:10`).
  Login `opencode auth login` (alias of `providers login`), status `opencode auth list` → exit 0 always,
  stdout (ANSI colours) ends with `└  N credentials` and, when provider env vars are set, a second block
  ending `└  M environment variable(s)`; logged in = N > 0 or M > 0. `opencode auth logout` without a
  provider opens a picker (hangs without TTY); `opencode auth logout <provider>` removes one; logout of
  everything = `rm -f ~/.local/share/opencode/auth.json` (OpenCode then reports 0 credentials).
  `OPENCODE_AUTH_CONTENT` (env, whole auth JSON) replaces the file — v1 only.
- Both versions chat **without any login** using OpenCode's free models ("Big Pickle"); when the free
  quota runs out the chat shows "Free usage exceeded, subscribe to Go" and (v2) a Go upsell dialog.
  v2 has `OPENCODE_DISABLE_FREE_MODELS=1` (`packages/core/src/model.ts:100`) to hide them.

### 4. Session id chosen by Work Hub

- Format: `ses_` + 12 hex (time) + 14 base62, e.g. `ses_0123456789abAbCdEfGhIjKlMn`; the schema only
  checks the `ses` prefix (`packages/schema/src/session-id.ts` in v2, `Identifier` in v1). A UUID is
  rejected (v2: `Error: Expected a string starting with "ses"`; v1: `Invalid session ID`).
  Mapping used: `ses_<uuid without dashes>` (36 chars, e.g. `ses_6f1c2a3b4d5e4f608a9b0c1d2e3f4a5b`).
- **v2**: `opencode --standalone -s ses_<hex>` with an unknown id opens an empty chat; the first prompt
  creates the session with exactly that id (`opencode session list` → `ses_2222…2222  <title>`).
  Reopening with the same command shows the old messages. So start = resume = one command, no fallback.
- **v1**: `opencode -s <unknown>` exits 1 with `Error: Session not found: ses_…`; `-c/--continue` with no
  session opens an empty home screen (no session until the first prompt). Working scheme (verified,
  incl. resume and auto-title): `opencode import <file>` upserts a session row with the id from the
  JSON (`packages/opencode/src/cli/cmd/import.ts`: insert … `onConflictDoUpdate` of
  project/directory/path only, messages untouched), then `exec opencode -s <id>`:
  ```sh
  id="ses_$(printf %s "$1" | tr -d '-')"; now=$(date -u +%s)
  title="New session - $(date -u +%Y-%m-%dT%H:%M:%S.000Z)"   # default-title pattern → OpenCode still auto-titles
  f=$(mktemp)
  printf '{"info":{"id":"%s","slug":"workhub","projectID":"workhub","directory":"%s","title":"%s","version":"0","time":{"created":%s000,"updated":%s000}},"messages":[]}' "$id" "$PWD" "$title" "$now" "$now" > "$f"
  opencode import "$f" >/dev/null; rm -f "$f"; exec opencode -s "$id"
  ```
  A re-import after a real turn kept the 2 messages and the generated title.
- Tested in `/workspace/repo` and in a git worktree `/workspace/worktree` (both are one OpenCode
  project — the list shows both directories' sessions).

### 5. Config / first run

- No trust or onboarding dialog in either version: the TUI opens straight on the prompt. Only a
  dismissible "Getting started" sidebar card and (v2) a release-highlights dialog after updates.
- **v2**: server config `~/.config/opencode/opencode.json(c)`; terminal-client config is one global
  file **`~/.config/opencode/cli.json`** (docs `cli/config.mdx`). Verified patch:
  `{"theme":{"mode":"light"},"highlights":false,"tabs":{"mode":"off"}}` — background switches from
  `48;2;10;10;10` to `48;2;255;255;255`, the tab strip disappears (tabs would let a user open other
  sessions inside one workstream chat). Optional: `"mouse": false` (mouse capture). Inline variant:
  env `OPENCODE_CLI_CONFIG_CONTENT`. Updates: `"update": "disable"|"notify"|"auto"` in opencode.json
  (default `notify`), or env `OPENCODE_DISABLE_AUTOUPDATE=1` (`packages/cli/src/services/updater.ts:608`).
  Permissions: no per-directory trust; v2 allows `external_directory` by default.
- **v1**: config `~/.config/opencode/opencode.json` (auto-creates `opencode.jsonc` with only
  `$schema` when no config file exists; load order config.json → opencode.json → opencode.jsonc,
  `config/config.ts:272-274`); `"autoupdate": false`. Theme name lives in `tui.json`; light/dark mode
  is detected from the terminal (dark when it does not answer within 1 s) and pinned only by
  `~/.local/state/opencode/kv.json` `{"theme_mode_lock":"light"}` (verified bg colour 232 → 15).
  Env `OPENCODE_DISABLE_AUTOUPDATE=1` removed the "/update to upgrade to OpenCode 2.0" line (verified).
- Telemetry: none besides OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Network at start:
  models.dev catalog (`OPENCODE_DISABLE_MODELS_FETCH`), update check, and (v1 only) an npm install of
  `@opencode-ai/plugin` into every config dir — 64 MB `~/.config/opencode/node_modules`.

### 6. Busy marker

While a turn runs the prompt footer shows `esc interrupt`; after one Esc it shows
`esc again to interrupt`; when idle neither text is on screen (verified on both versions with the
fake model, sampled every 2 s: present for the 10–12 s of streaming, gone after). Source: v2
`packages/tui/src/component/prompt/index.tsx:142` `{props.armed ? "again to interrupt" : "interrupt"}`
after "esc"; v1 same file l.1587-1590. Caveat: during a provider retry the status line is long and
the marker can be truncated off a narrow pane (seen at 160 columns with a long error).

### 7. Home paths

- Keep: `.local/share/opencode/opencode.db*` (sessions; v2 also credentials), v1
  `.local/share/opencode/auth.json`, `.config/opencode/` config files, `.local/state/opencode/`
  (kv/cli state, prompt history), `.local/share/opencode/snapshot` (undo/revert snapshots of the
  worktree — a git object store, grows with the repo; safe to drop only if undo of old turns may break).
- Disposable: `.cache/opencode` (models.json catalog ~6 MB, LSP downloads in `bin/`),
  `.local/share/opencode/log`, `.local/share/opencode/repos`, `.local/share/opentui` (tree-sitter
  parsers), v1 also `.config/opencode/node_modules`, `.config/opencode/package.json`,
  `.config/opencode/package-lock.json`, `.config/opencode/bun.lock`. `/tmp/opencode` is outside home.
- v2 also writes `.config/opencode/service.json` and `.local/state/opencode/service.json` (daemon
  password/pid) when the daemon is used — not with `--standalone`.

### 8. "Append system prompt"

`--prompt` is the first user message, and an agent's `prompt`/`system` replaces OpenCode's own
system prompt. The append equivalent is config `instructions` (paths or URLs whose contents are added
as `Instructions from: <path>\n<text>` to the system prompt), passed per process via
`OPENCODE_CONFIG_CONTENT`. Verified on both versions with the fake model (the marker text appears in
the request's system content):

```sh
sh -c 'f=$(mktemp); printf %s "$1" > "$f"; OPENCODE_CONFIG_CONTENT="{\"instructions\":[\"$f\"]}" exec opencode --standalone' _ "<CONFIGURE_PROMPT>"
```

(v1: same without `--standalone`.) The file is read on every turn, so it must stay while the chat runs.

### 9. Other facts

- v2 without `--standalone` starts `opencode serve --service` as a daemon that outlives the TUI and
  every CLI call; a running turn keeps going in it when the tmux session dies, and in a container whose
  PID 1 is `sleep infinity` its exited children stay as zombies (`opencode service stop` then failed
  with "Server process 211 is still running"). `--standalone` gives each TUI/CLI call a private
  `opencode serve --stdio` child that ends with it; status/list calls take ~0.5–0.8 s.
- Neither version wrote anything into the project dir (`git status --porcelain --ignored` empty);
  v1 would write `.opencode/node_modules` + `.gitignore` into a project that has a `.opencode/` folder.
- OpenCode reads `CLAUDE.md`/`AGENTS.md` and `.claude/skills` by default (off: `OPENCODE_DISABLE_CLAUDE_CODE=1`).
- LSP is off unless configured (`lsp` key); downloads go to `.cache/opencode/bin`.
- TUI uses truecolor and the alternate screen; it works under the image's `tmux-256color`.
- The chat model is stored per session: a session first used with one model keeps it on resume.
- No transcript file: everything is in SQLite → `transcript_file` = `None`, `turn_running` = `None`.

### Proposed adapter values (OpenCode 2.3.0, `--standalone`)

| Method | Value |
|---|---|
| `id` / `display_name` | `"opencode"` / `"OpenCode"` |
| `login_files` | none express the login (it is in `opencode.db`). Either `&[]` plus a trait addition for copy (`opencode auth export --standalone` → `opencode auth import --standalone`), or v1 |
| `login_command` | `["opencode","auth","login"]` |
| `status_command` | `["opencode","auth","list","--standalone","--format","json"]` |
| `parse_status` | exit 0 and stdout parses as a JSON array with any item whose `connections` is non-empty |
| `start_command(id)` = `resume_command(id)` | `["opencode","--standalone","-s","ses_<id without '-'>"]` |
| `configure_command` | `["sh","-c","f=$(mktemp); printf %s \"$1\" > \"$f\"; OPENCODE_CONFIG_CONTENT=\"{\\\"instructions\\\":[\\\"$f\\\"]}\" exec opencode --standalone","_",CONFIGURE_PROMPT]` |
| `profile_file` | `.config/opencode/cli.json` |
| `profile_patch(_)` | `{"theme":{"mode":"light"},"highlights":false,"tabs":{"mode":"off"}}` (no per-workdir keys needed) |
| `copy_extra_keys` | `&[]` |
| `logout_command` | `["sh","-c","opencode auth export --standalone </dev/null \| node -e 'let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{for(const c of JSON.parse(s\|\|\"[]\"))console.log(c.integrationID+\" \"+c.id)})' \| while read -r i c; do opencode auth logout --standalone \"$i\" \"$c\" </dev/null >/dev/null; done"]` |
| `container_env` | `OPENCODE_DISABLE_AUTOUPDATE=1`; optional `OPENCODE_DISABLE_MODELS_FETCH=1` (offline), `OPENCODE_DISABLE_FREE_MODELS=1` (product decision) |
| `disposable_home_paths` | `.cache/opencode`, `.local/share/opencode/log`, `.local/share/opencode/repos`, `.local/share/opentui` |
| `busy_markers` | `["esc interrupt","esc again to interrupt"]` |
| `transcript_file` / `turn_running` | `None` / `None` |
| `token_env` / `token_from_login_output` | `None` / `None` |
| Image | `ARG OPENCODE_VERSION=2.3.0`, `ARG OPENCODE_SHA256=fc0f8152…6e4d3b`, `opencode-linux-x64.tar.gz` → `/usr/local/bin/opencode` (this folder's `Dockerfile`) |

v1.19.5 alternative (fits the trait unchanged): `login_files` `[".local/share/opencode/auth.json"]`,
status `["opencode","auth","list"]` parsed as above, logout `["rm","-f",".local/share/opencode/auth.json"]`
(relative to home — or `sh -c 'rm -f "$HOME/…"'`), start = resume = the import script in §4, profile
`.local/state/opencode/kv.json` + `{"theme_mode_lock":"light"}`, configure without `--standalone`,
disposable additionally `.config/opencode/node_modules`, `package.json`, `package-lock.json`, `bun.lock`.

### Risks / unverifiable

- v2 is three weeks old and released 9 times since; pin exactly and re-check `-s` create semantics,
  `auth list --format json` shape and the footer text on each bump.
- Real provider OAuth logins (OpenAI ChatGPT, Copilot) were not run; only API-key credentials and
  imported OAuth-shaped rows.
- The light/dark detection through Work Hub's browser terminal (OSC 11 via tmux) was not tested; the
  pinned light mode makes it irrelevant.
- Free-model behaviour (no login needed, quota upsell dialog) depends on OpenCode's service.
