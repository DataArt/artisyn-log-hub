# Implementation plan — Work Hub workspace templates (GH-147)

## TL;DR

- **New embedded template tree** `work-hub/templates/<id>/{template.json, files/**, image/**}`: two templates, `claude-code` (default image, `logHubConnection: true`) and `opencode` (own image `artisyn-work-hub-opencode:<VERSION>`, built FROM the default image, OpenCode 2.3.0, sha256-pinned).
- **New server module** `server/src/templates.rs`: `TemplateRegistry::load()` (startup validation, a broken template stops the server) over the pure `templates::validate(entries, agent_ids)`. Also new: `server/src/workspaces/log_hub.rs` (`validate_log_hub`, `install_outcome`, `run_installer`) and `server/src/agent/opencode.rs` (the `opencode` adapter).
- **Agent trait**: two new methods, `login_export_command` / `login_import_command` (`Option`). OpenCode keeps its login in SQLite, so copying a login pipes `auth export` into `auth import` instead of copying login files.
- **Images**: `ensure_default_image` becomes a generic `ensure_image`. Startup builds the default image, then each template image in order. Readiness is kept per image. A new devcontainer sentinel `artisyn-work-hub-<template id>` maps to `ImageSource::Template(id)`, and template images are never undone or deleted with a workspace. Every container gets `host.docker.internal:host-gateway`.
- **Config**: new optional env `WORK_HUB_TEMPLATE_IMAGE_<ID>` overrides a template's image tag. Test stands use it; production leaves it unset.
- **DB**: one migration (next free number, `0005_workspace_template.sql` today) adds `workspaces.template text NOT NULL DEFAULT 'claude-code'`.
- **API**:
  - new `GET /api/v1/templates`;
  - `GET /api/v1/system/status` gains `templateImages`;
  - `POST /api/v1/workspaces` takes `{name, template?, logHub?}`;
  - new 400 errors `unknown_template` and `invalid_log_hub`;
  - `Workspace` gains `template` and `templateName`.
- **Log Hub hook install** (Claude Code + Log Hub fields): `npx <url>/static/artisyn-hooks-installer.tgz install …` runs in the workspace container before the initial commit. The API key goes in **through the exec's stdin**, never argv, DB, logs or files metadata. npm fetch retries and the npm debug log are turned off.
- **Web**:
  - a new `ui/radio-cards` primitive on the existing radix `RadioGroup` (no new dependency);
  - `TemplatePicker` and `LogHubFields` in the new-workspace dialog;
  - `validateLogHub`, the client twin of the server rule, with its own algorithm test;
  - a template badge on workspace cards;
  - a `templates.ts` API client, polled while an image builds.
- **Build and dev**: `work-hub/Dockerfile` copies `templates/`, and `scripts/image.mjs` also builds the template images. The configure prompt moves to `agent/mod.rs` so both adapters share it.
- **New algorithm docs and rows**: `workhub-templates` and `workhub-log-hub-install`. `workhub-devcontainer-subset` is extended. Test stands gain a fake `opencode` CLI and a fake Log Hub static server.

## Reference

- Requirements: [requirements.md](requirements.md)
- Research archive: [research/findings-1.md](research/findings-1.md)
- PoCs:
  - [hook installer, non-interactive](../../../pocs/2026-11-14-1426-workhub-hook-installer-noninteractive/README.md)
  - [OpenCode CLI](../../../pocs/2026-11-14-1425-workhub-opencode-cli/README.md) — its "Proposed adapter values (OpenCode 2.3.0, `--standalone`)" table is the adapter source of truth below.
- Alpha design decisions referenced as D4/D6/D7/D9/D13/D14/D16/D20: [alpha impl-plan](../2026-11-13-ai-work-hub-alpha/impl-plan.md).
- The alpha code is changing in parallel. Chunk items name functions and modules, not line numbers. Migration numbers are "the next free one".

## Design Decisions

1. **Template layout.** Each template is `work-hub/templates/<id>/` with exactly these parts:
   - `template.json` — the descriptor (plain JSON);
   - `files/**` — every file is written into `/workspace/repo` and committed, at its path relative to `files/`, mode 0644;
   - optional `image/**` — a Docker build context with `image/Dockerfile`.

   Anything else directly under `<id>/` is invalid. `files/` keeps repo files apart from the descriptor and the image context, so nothing has to be excluded when committing. Templates must not rely on executable bits: every file is written 0644.
2. **Descriptor schema** (serde `deny_unknown_fields`, camelCase):

   | Key | Type | Rule |
   |---|---|---|
   | `id` | string | equals the folder name; `^[a-z0-9]+(-[a-z0-9]+)*$`; at most 40 chars |
   | `name` | string | trimmed, 1–60 chars |
   | `description` | string | trimmed, 1–200 chars |
   | `agent` | string | a registered adapter id |
   | `order` | integer | unique across templates; the list is sorted ascending |
   | `logHubConnection` | bool | the dialog shows the Log Hub fields; the API accepts `logHub` |

3. **Shipped templates** (contents, verbatim):
   - `claude-code/template.json` — `{"id":"claude-code","name":"Claude Code","description":"Claude Code agent and tools. Can report sessions to Log Hub.","agent":"claude","order":1,"logHubConnection":true}`.
   - `claude-code/files/.devcontainer/devcontainer.json` — byte-identical to today's `DEFAULT_DEVCONTAINER` in `workspaces/mod.rs`.
   - `claude-code/files/.claude/settings.json` — `{}` plus a newline. It is required: without `.claude/`, the installer run without a TTY exits 0 and installs nothing (installer PoC, case A).
   - `opencode/template.json` — `{"id":"opencode","name":"OpenCode","description":"OpenCode agent. Bring your own model provider.","agent":"opencode","order":2,"logHubConnection":false}`.
   - `opencode/files/.devcontainer/devcontainer.json` — `{\n  "name": "OpenCode",\n  "image": "artisyn-work-hub-opencode"\n}\n`.
   - `opencode/image/Dockerfile` — per Design Decision 11.
4. **Startup validation** (algorithm `workhub-templates`, FR-1e).
   - The pure function is `templates::validate(entries: &[(String, Vec<u8>)], agent_ids: &[&str]) -> Result<Vec<Template>, String>`. `entries` are `/`-separated paths relative to `templates/`.
   - An error is `template "<folder>": <reason>`. Check, in this order:
     - missing or invalid `template.json`;
     - descriptor rule broken (Design Decision 2);
     - unknown agent;
     - a `.git` path segment anywhere;
     - a stray top-level entry;
     - missing `files/.devcontainer/devcontainer.json`;
     - devcontainer not parseable;
     - devcontainer uses `build`, names another template's sentinel, or names a plain image;
     - devcontainer uses its own sentinel without `image/Dockerfile`;
     - `image/` present but unused;
     - duplicate `order`;
     - no template has the id `DEFAULT_TEMPLATE`.
   - `Template` holds `id`, `name`, `description`, `agent`, `order`, `log_hub_connection`, `files: Vec<(String, Vec<u8>)>` (paths relative to `files/`) and `has_image: bool`.
   - `TemplateRegistry::load(agent_ids)` reads the `RustEmbed` (`#[folder = "../templates/"]`) and is called from `AppState::new`; an `Err` stops the server with that message. It exposes `list()` (by `order`), `get(id)`, `image_ids()` (ids with `has_image`) and `image_context(id) -> Vec<(String, Vec<u8>)>` (paths relative to `image/`).
   - Accessor signatures:
     - `list(&self) -> &[Template]`;
     - `get(&self, id: &str) -> Option<&Template>`;
     - `image_ids(&self) -> Vec<&str>` (in `order`);
     - `image_context(&self, id: &str) -> Vec<(String, Vec<u8>)>`.
   - Constants in `templates.rs`: `ID_MAX = 40`, `NAME_MAX = 60`, `DESCRIPTION_MAX = 200`, `DESCRIPTOR_FILE = "template.json"`, `FILES_DIR = "files"`, `IMAGE_DIR = "image"`.
   - The `workhub-templates` row "shipped templates are valid" copies the text of `work-hub/templates/**`. A change to a shipped template updates that row in the same change. On top of the rows, the `workhub_templates` test runs `TemplateRegistry::load(&["claude","opencode"])` on the real embed and asserts `Ok`, so the shipped tree itself is always checked.
5. **Default template id.** `pub const DEFAULT_TEMPLATE: &str = "claude-code";` lives in `server/src/agent/mod.rs`, next to `DEFAULT_AGENT`.
   - `scripts/agent-names-check.mjs` already allows `agent/mod.rs` and `agent/claude.rs` to name the agent, so the script is unchanged.
   - Everything the check scans stays free of the id: every other `server/src/**/*.rs` file and all of `web/src/**`, including the new `logHubInput.algo.test.ts`, whose rows contain no template id. The web preselects the first selectable template by `order` and never names an id.
   - The word itself (any case, also in comments and file names) must not appear in any new or changed scanned file: `templates.rs`, `workspaces/log_hub.rs`, `state.rs`, `lib.rs`, `agent/opencode.rs`, `api/*.rs`, and the web files. Write "the agent's config folder" instead of naming `.claude/`.
   - These are not scanned and may name it: `work-hub/templates/`, `migrations/`, `docs/algorithm-examples/`, `server/tests/` and `tests/scenarios/`.
6. **Template image sentinel** (algorithm `workhub-devcontainer-subset`, new rule):
   - New `devcontainer::parse_with_templates(jsonc, template_images: &[&str])`. The existing `parse(jsonc)` stays as `parse_with_templates(jsonc, &[])`, so callers compile unchanged until chunk 5 switches `read_definition` over. After trim, an `image` equal to `artisyn-work-hub-<id>`, with `id` in `template_images`, gives `ImageSource::Template(id)`.
   - `artisyn-work-hub-default` keeps giving `Default`. Any other value stays `Image(name)`, including a sentinel-shaped name for an unknown id.
   - `read_definition` calls `parse_with_templates` with `st.templates.image_ids()`; template validation (Design Decision 4) uses the registry's own image ids.
   - Rows: the input gains an optional `templateImages` array (default `[]`); the expected `source` gains `{ "kind": "template", "id": "<id>" }`.
7. **Template image tags and overrides.**
   - Tag: `artisyn-work-hub-<id>:<VERSION>`.
   - Override: env `WORK_HUB_TEMPLATE_IMAGE_<ID>` (prefix constant `TEMPLATE_IMAGE_ENV_PREFIX = "WORK_HUB_TEMPLATE_IMAGE_"` in `config.rs`), where `<ID>` is the id upper-cased with `-` → `_` (e.g. `WORK_HUB_TEMPLATE_IMAGE_OPENCODE`). It works like `WORK_HUB_DEFAULT_IMAGE`: the tag is used as is and built from the embedded context only when missing.
   - `Config.template_images: BTreeMap<String, String>` keeps only the overrides. `Config::template_image_tag(id)` returns the override or the default tag.
8. **Readiness per image.**
   - `AppState.template_images: Arc<BTreeMap<String, TemplateImage>>`, with `TemplateImage { tag: String, status: Arc<RwLock<ImageStatus>> }`, holds one entry per template with `has_image` (status `Building` at start).
   - `AppState::template_image_status(template) -> ImageStatus` returns the default image's status when the template has no own image. Otherwise: `Failed` when the default image failed, else the template image's own status.
   - Startup (`lib.rs`): one spawned task runs `ensure_image` for the default image, then for each image template in `order`. Each template image gets build arg `BASE_IMAGE = config.default_image`. When the default image failed, every template image is set to `Failed("the default image failed to build")` without a build.
9. **Generic image ensure.**
   - `docker::images::ensure_image(docker, tag, label: &str, context: Vec<(String, Vec<u8>)>, build_args: HashMap<String, String>, status)` replaces `ensure_default_image` and keeps its exists / retry-while-unreachable / build / status behaviour. `label` is used in log lines, e.g. "default image", "template image opencode".
   - `build_from_tar` gains a `build_args: HashMap<String, String>` parameter; existing callers pass an empty map.
   - The tar builder becomes `context_tar(files: &[(String, Vec<u8>)]) -> DockerResult<Vec<u8>>`. A new `pub fn default_image_context() -> Vec<(String, Vec<u8>)>` in `images.rs` turns the existing `DefaultImageContext` embed into that list. Template contexts come from `TemplateRegistry::image_context(id)`.
10. **Shared images are never undone or deleted.** `AppState::is_shared_image(tag)` is true for `config.default_image` and every template image tag. `create_steps` pushes `UndoStep::Image(image)` only when `!is_shared_image(&image)`. `delete` already removes only workspace-labelled images and `wh-img-<uuid>:1`, so it is unchanged.
11. **OpenCode image** (`templates/opencode/image/Dockerfile`):
    - `ARG BASE_IMAGE=artisyn-work-hub-default:0.1.0-alpha.1`, then a fetch stage on `ubuntu:24.04` with `ARG OPENCODE_VERSION=2.3.0` and `ARG OPENCODE_SHA256=fc0f81522aceeabac47693d88389efa2bc517ce74c2c38fd6967819fcc6e4d3b`.
    - The fetch stage downloads `https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-linux-x64.tar.gz`, checks it with `sha256sum -c` and extracts `opencode`.
    - Final stage: `FROM ${BASE_IMAGE}`, as root `COPY` the binary to `/usr/local/bin/opencode` (0755), run `opencode --version`, back to `USER workhub`, `CMD ["sleep","infinity"]`.
    - x64 only, like the default image. Model on the OpenCode PoC `Dockerfile`.
12. **OpenCode adapter** (`agent/opencode.rs`, `OpenCodeAdapter`). Values are exactly the OpenCode PoC table "Proposed adapter values (OpenCode 2.3.0, `--standalone`)":
    - `id` `opencode`; `display_name` `OpenCode`; `login_files` `&[]`;
    - `login_command` `opencode auth login`;
    - `status_command` `opencode auth list --standalone --format json`; `parse_status`: exit 0, the stdout is a JSON array, and some item has a non-empty `connections` array;
    - `start_command(id)` = `resume_command(id)` = `["opencode","--standalone","-s","ses_<id without '-'>"]`;
    - `configure_command`: the `sh -c … OPENCODE_CONFIG_CONTENT … exec opencode --standalone` line from the table, with the shared configure prompt text;
    - `profile_file` `.config/opencode/cli.json`; `profile_patch` `{"theme":{"mode":"light"},"highlights":false,"tabs":{"mode":"off"}}`; `copy_extra_keys` `&[]`;
    - `logout_command`: the `sh -c` export | `node -e` | `while read` loop from the table;
    - `container_env` `[("OPENCODE_DISABLE_AUTOUPDATE","1")]`;
    - `disposable_home_paths` `.cache/opencode`, `.local/share/opencode/log`, `.local/share/opencode/repos`, `.local/share/opentui`;
    - `busy_markers` `["esc interrupt","esc again to interrupt"]`;
    - `transcript_file` / `turn_running` / `token_env` / `token_from_login_output` all `None`;
    - `login_export_command` `Some(["opencode","auth","export","--standalone"])`; `login_import_command` `Some(["opencode","auth","import","--standalone"])`.

    The configure prompt text is moved from `claude::CONFIGURE_PROMPT` to `agent::CONFIGURE_PROMPT` in `mod.rs` so both adapters share it.
13. **Trait additions** (`AgentAdapter`):
    - `fn login_export_command(&self) -> Option<Vec<String>>` — prints the login on stdout.
    - `fn login_import_command(&self) -> Option<Vec<String>>` — reads it from stdin.

    Claude returns `None` for both. When the adapter has both, `login::copy_login`:
    - runs export in the source workspace container (as its container user, `check()`);
    - runs import in the target container with the bytes as stdin;
    - skips `login_files` and `copy_extra_keys`, then does its usual status refresh.

    The exported bytes are credentials: never log them or put them in an error. On a failure, report only the exit code.
14. **Create request and validation order.**
    - `workspaces::create(st, user, input: CreateInput)` with `CreateInput { name: String, template: Option<String>, log_hub: Option<LogHubInput> }` and `LogHubInput { server_url: Option<String>, api_key: Option<String> }`.
    - Order:
      1. name format (`invalid_name`);
      2. template (`None` → `DEFAULT_TEMPLATE`; unknown → 400 `unknown_template` "That template doesn't exist.");
      3. `validate_log_hub` (400 `invalid_log_hub`, plus detail `field` when the rule names one);
      4. duplicate name;
      5. `require_image` for the default image, then for the template image when it has one (`image_not_ready` / `create_failed`, as `require_default_image` does today);
      6. insert the row with `agent = template.agent` and `template = template.id`.
    - Nothing is created before step 6.
    - `create_steps(st, id, owner, template: &Template, agent: &dyn AgentAdapter, log_hub: Option<&LogHub>, files_dir, undo) -> Result<(), StepError>`. `agent` is the adapter of `template.agent`.
15. **Log Hub input rules** (algorithm `workhub-log-hub-install`, function `validate`, twin in the web).
    - Trim both values. A missing value is `""`. Both empty → no Log Hub.
    - Otherwise check, in this order:
      - the template has `logHubConnection: false` → field none, "This template has no Log Hub connection.";
      - empty URL → field `serverUrl`, "Enter the Log Hub server URL, or leave both fields empty.";
      - empty key → field `apiKey`, "Enter the API key, or leave both fields empty.";
      - the URL does not parse, or its scheme is not `http`/`https`, or it has no host → field `serverUrl`, "The Log Hub server URL must start with http:// or https://.";
      - the key contains `\r`, `\n` or `\0` → field `apiKey`, "The API key can't contain line breaks."
    - Output: `{ ok: true, logHub: {serverUrl, apiKey} | null }` or `{ ok: false, field: "serverUrl"|"apiKey"|null, message }`.
    - Rust types, in `workspaces/log_hub.rs`:
      - `pub struct LogHubInput { pub server_url: Option<String>, pub api_key: Option<String> }`;
      - `pub struct LogHub { pub server_url: String, pub api_key: String }` (trimmed values);
      - `pub enum LogHubField { ServerUrl, ApiKey }`, with `as_api_str()` giving `"serverUrl"`/`"apiKey"`;
      - `pub struct LogHubError { pub field: Option<LogHubField>, pub message: &'static str }`;
      - `pub fn validate_log_hub(template_has_log_hub: bool, input: Option<&LogHubInput>) -> Result<Option<LogHub>, LogHubError>`.

      `LogHubInput` and `LogHub` implement `Debug` by hand, with the key shown as `[redacted]`.
    - TS twin, in `web/src/pages/workspaces/logHubInput.ts`:
      - `validateLogHub(templateHasLogHub: boolean, input: { serverUrl: string; apiKey: string }): LogHubResult`;
      - `type LogHubResult = { ok: true; logHub: { serverUrl: string; apiKey: string } | null } | { ok: false; field: "serverUrl" | "apiKey" | null; message: string }`.

      The URL check uses `new URL()` and must give the same result as the Rust `url` crate for every row.
    - Row input: `{ fn: "validate", templateHasLogHub, logHub: {serverUrl?, apiKey?} | null }`.
16. **Installer run.** In `create_steps`, after the template files are written and before `git add -A`, run `log_hub::run_installer(st: &AppState, container: &str, user: &str, log_hub: &LogHub) -> Result<(), StepError>` when Log Hub is set. `StepError` becomes `pub(crate)` in `workspaces/mod.rs` so `log_hub.rs` can return it.
    - It is one `exec::exec_capture` as the container user, timeout `LOG_HUB_INSTALL_TIMEOUT = Duration::from_secs(300)`, with `stdin = api_key + "\n"`.
    - Constants in `log_hub.rs`:
      - `INSTALLER_PATH = "/static/artisyn-hooks-installer.tgz"`;
      - `INSTALL_SCRIPT` (the SCRIPT below, which contains the npm env settings `npm_config_fetch_retries=0 npm_config_logs_max=0 npm_config_update_notifier=false`);
      - `TAIL_LINES = 5`;
      - `REDACTED = "[redacted]"`.
    - argv `["sh","-c",INSTALL_SCRIPT,server_url,download_url]`, where `download_url` is `server_url` with trailing `/` removed plus `INSTALLER_PATH`, and SCRIPT is:
      `IFS= read -r LH_KEY; export npm_config_fetch_retries=0 npm_config_logs_max=0 npm_config_update_notifier=false; cd /workspace/repo && exec npx --yes "$1" install --server-url "$0" --api-key "$LH_KEY"`
    - The exec is in the workspace container, which still runs the default image (Node and npx are present).
    - A `DockerError::Timeout` becomes `timedOut: true`; any other Docker error goes up as before. The result goes to `install_outcome`. A failure is `StepError::Definition(message)`, so `create_error` gives `create_failed` "The workspace couldn't be created: <message> Nothing was kept." and the undo runs.
17. **Install outcome** (algorithm `workhub-log-hub-install`, function `outcome`). Input `{exitCode, stdout, stderr, timedOut, serverUrl, apiKey}`.
    - Rust: `pub fn install_outcome(exit_code: i64, stdout: &str, stderr: &str, timed_out: bool, log_hub: &LogHub) -> Result<(), String>`.
    - `timedOut` → "The Log Hub hook install failed: it didn't finish within 5 minutes.". The minutes are formatted from `LOG_HUB_INSTALL_TIMEOUT` (300 s → 5).
    - Exit 0 → ok.
    - A stderr line, trimmed, matching `^npm (error|ERR!) code (ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|E[45][0-9][0-9])$` → "Log Hub at <serverUrl> couldn't be reached."
    - Else → "The Log Hub hook install failed: <tail>". The tail is the last 5 non-empty stderr lines (stdout when stderr has none), dropping lines that start with `npm notice` or contain `API key was passed on the command line`, joined with `\n`, with every occurrence of a non-empty `apiKey` replaced by `[redacted]`. An empty tail is `exit code <n>.`.
18. **Key never stored** (FR-5e):
    - the key has no DB column; `workspace.json` (`files::write_workspace_meta`) is unchanged, so neither the key nor the template is in it;
    - it never goes into argv, so it is not in `describe(argv)`, logs or Docker exec configs;
    - it is redacted from every message;
    - `CreateInput`/`LogHubInput` implement `Debug` by hand with the key printed as `[redacted]`.
19. **host.docker.internal on every engine.** `containers::base_host_config` sets `extra_hosts: ["host.docker.internal:host-gateway"]`, so the dialog's hint holds on Linux engines too. Existing containers keep their config until they are recreated (backward compatible).
20. **API shapes.** See API changes. `Workspace.templateName` comes from the registry; for an id no longer shipped it falls back to the id. `GET /api/v1/templates` needs the session (like the other workspace routes). `system/status` stays public and additive.
21. **Web.**
    - `type ImageStatus = "ok" | "building" | "failed"` is owned by `web/src/api/templates.ts`. `web/src/api/workspaces.ts` imports it for `SystemStatus.templateImages?: Record<string, ImageStatus>`.
    - The dialog loads templates with react-query (key `["templates"]`), polling every 5 s while any template is `building`.
    - It preselects the first template by `order` whose `imageStatus` is `ok`, else the first one.
    - A template with `imageStatus` other than `ok` is a disabled card with the hint "Preparing its container image…" (`building`) or "Its container image failed to build. See the Work Hub log." (`failed`).
    - The Log Hub section is shown only when the selected template has `logHubConnection`, and it is cleared when hidden.
    - `logHub` is sent only when a field is non-empty. Client-side `validateLogHub` (the twin) runs on submit; its `field` gets `aria-invalid` and the message.
    - An `invalid_log_hub` from the server highlights `err.details.field`, or both fields when there is none.
    - The workspace card shows a template badge with `templateName`.
    - No control adds, edits or deletes templates.
    - Constants live in `TemplatePicker.tsx`:
      - `TEMPLATES_POLL_MS = 5000`;
      - `HINT_BUILDING = "Preparing its container image…"`;
      - `HINT_FAILED = "Its container image failed to build. See the Work Hub log."`.
    - Component props:
      - `RadioCards` (`ui/radio-cards.tsx`): `{ value: string; onValueChange: (v: string) => void; items: { value: string; title: string; description?: string; hint?: string; disabled?: boolean; testId?: string }[]; "aria-label": string }`.
      - `TemplatePicker`: `{ templates: Template[]; value: string; onChange: (id: string) => void }`. It maps templates to `RadioCards` items, with the hint per `imageStatus` and `disabled` when not `ok`. It also exports `pickDefaultTemplate(templates: Template[]): string | undefined` (the preselection rule).
      - `LogHubFields`: `{ serverUrl: string; apiKey: string; onChange: (next: { serverUrl: string; apiKey: string }) => void; error: { field: "serverUrl" | "apiKey" | null; message: string } | null }`. A `null` field marks both inputs invalid.
22. **Test stands.**
    - The fake-agent image also gets `tests/fake-agent/opencode.mjs` as `/usr/local/bin/opencode`. Stands run `docker tag artisyn-work-hub-fake-agent:test artisyn-work-hub-fake-opencode:test` and set `WORK_HUB_TEMPLATE_IMAGE_OPENCODE=artisyn-work-hub-fake-opencode:test`, so no real OpenCode build runs.
    - The scenario stand starts a fake Log Hub: a Node static server on a free port, bound to `0.0.0.0`, serving `GET /static/<file>` from `<repo>/server/src/public/static/` and 404 for everything else.
    - Containers reach it at `http://host.docker.internal:<port>`. When `artisyn-hooks-installer.tgz` is missing there, the stand runs `npm run build:hooks-installer` from the repo root first.
    - Playwright gets env `WH_FAKE_LOG_HUB_URL` and `WH_STAND_LOG_FILE`.
    - The contract harness forces every template image status to `Ok` at app start. It also exposes `pub async fn set_template_image_status(app: &App, id: &str, status: ImageStatus)`, which writes `app.state.template_images[id].status`. The AC-8 case uses it to set `opencode` to `Building` and back to `Ok`.
    - New contract cases for templates and `system/status` go into a new `server/tests/contract/templates.rs` with `pub fn cases()`, registered in `contract/main.rs` (`mod templates;` and `cases.extend(templates::cases())`).
23. **Fake `opencode` CLI** (`tests/fake-agent/opencode.mjs`, Node built-ins only, modelled on `claude.mjs`):
    - `--version`;
    - The credential file `~/.local/share/opencode/fake-auth.json` holds a JSON array in the real export shape. After a login it is `[{"id":"cred_fake","integrationID":"fake","label":"Fake","active":true,"value":"ok"}]`; a missing file means `[]`.
    - `auth list --standalone --format json` → `[{"id":"fake","name":"Fake","connections":[{"type":"credential","id":"cred_fake"}]}]` when the array is non-empty, else `[{"id":"fake","name":"Fake","connections":[]}]`;
    - `auth login` → prompt `API key:`, `good-code` writes the array above and prints `Login successful.`;
    - `auth export --standalone` → prints the array; `auth import --standalone` → reads a JSON array from stdin and writes it to the file;
    - `auth logout --standalone <integrationID> <id>` → removes that element (so the real `logout_command` loop works);
    - `--standalone [-s <ses_…>]` → a chat: `> ` prompt, echo, `busy <s>` shows `esc interrupt` for s seconds, `Not logged in` without a login, and a log in `~/.local/share/opencode/fake/<session>.log`.
24. **Unchanged on purpose:**
    - workstreams keep using the workspace's stored `base_image` (same as the default image today);
    - the recreate path resolves sentinels again through `read_definition`/`resolve_image`, so after an upgrade the workspace container moves to the new template image tag.
25. **`resolve_image` for `ImageSource::Template(id)`.**
    - An `id` with no entry in `st.template_images` (a template dropped by an upgrade) → `StepError::Definition("the image artisyn-work-hub-<id> named in .devcontainer/devcontainer.json is not shipped with this Work Hub version.")`. In practice `parse_with_templates` already turns such a sentinel into `Image(name)`, so this is a guard.
    - Otherwise use `st.template_image_status(id)`:
      - `Ok` → the entry's `tag`;
      - `Building` → `images::exists(tag)` true → `tag`, else `StepError::Definition("the <template name> image is still being prepared. Try again in a few minutes.")`;
      - `Failed` → `StepError::Definition("the <template name> image failed to build.")`.
    - `<template name>` comes from `st.templates.get(id)`, falling back to the id.

## Files to create/modify

| Path | Purpose | Note |
|---|---|---|
| `docs/knowledgebase/algorithms/workhub-devcontainer-subset.md` | sentinel rule for template images | Design Decision 6 |
| `docs/algorithm-examples/workhub-devcontainer-subset.json` | rows DC-27+ | template sentinel cases |
| `docs/knowledgebase/algorithms/workhub-templates.md` | new algorithm doc | Design Decisions 1, 2, 4 |
| `docs/algorithm-examples/workhub-templates.json` | new rows | `entries` given as `{path: text}` |
| `docs/knowledgebase/algorithms/workhub-log-hub-install.md` | new algorithm doc | Design Decisions 15, 17 |
| `docs/algorithm-examples/workhub-log-hub-install.json` | new rows | `fn: "validate"` / `"outcome"` |
| `docs/knowledgebase/algorithms/README.md`, `docs/knowledgebase/index.md` | list the two new docs | |
| `work-hub/templates/claude-code/**`, `work-hub/templates/opencode/**` | the two templates | Design Decisions 3, 11 |
| `work-hub/Dockerfile` | `COPY templates/ ./templates/` next to `image/` | rust-embed needs it |
| `work-hub/scripts/image.mjs` | also builds the template images after the default one | `--build-arg BASE_IMAGE=…` |
| `work-hub/server/migrations/<next>_workspace_template.sql` | `workspaces.template` | Database changes |
| `work-hub/server/src/config.rs` | `template_images` overrides, `template_image_tag` | Design Decision 7 |
| `work-hub/server/src/devcontainer.rs` | `ImageSource::Template`, `parse(.., template_images)` | Design Decision 6 |
| `work-hub/server/src/templates.rs` + `lib.rs` `pub mod templates` | registry and validation | Design Decision 4 |
| `work-hub/server/src/agent/mod.rs` | `DEFAULT_TEMPLATE`, `CONFIGURE_PROMPT`, trait additions, register OpenCode | Design Decisions 5, 12, 13 |
| `work-hub/server/src/agent/claude.rs` | `None` for the new methods, shared prompt | |
| `work-hub/server/src/agent/opencode.rs` | OpenCode adapter | Design Decision 12 |
| `work-hub/server/src/state.rs` | `templates`, `template_images`, `template_image_status`, `is_shared_image` | Design Decisions 8, 10 |
| `work-hub/server/src/docker/images.rs` | `ensure_image`, build args, generic tar | Design Decision 9 |
| `work-hub/server/src/lib.rs` | startup image chain | Design Decision 8 |
| `work-hub/server/src/docker/containers.rs` | `extra_hosts` | Design Decision 19 |
| `work-hub/server/src/workspaces/repo.rs` | `template` in `WorkspaceRow`, `COLUMNS`, `insert_creating` | |
| `work-hub/server/src/workspaces/log_hub.rs` | validate, outcome, installer run | Design Decisions 15–17 |
| `work-hub/server/src/workspaces/mod.rs` | create flow, template files, undo, `resolve_image`, `require_image` | Design Decisions 10, 14, 16 |
| `work-hub/server/src/workspaces/login.rs` | copy via export/import | Design Decision 13 |
| `work-hub/server/src/error.rs` | `unknown_template`, `invalid_log_hub` | |
| `work-hub/server/src/api/templates.rs`, `api/mod.rs` | new route | API changes |
| `work-hub/server/src/api/system.rs` | `templateImages` | |
| `work-hub/server/src/api/workspaces.rs` | create body, `template`/`templateName` | |
| `work-hub/server/tests/algo.rs` | table tests for the three algorithms | |
| `work-hub/web/src/api/templates.ts` | `Template`, `templateKeys`, `fetchTemplates` | |
| `work-hub/web/src/api/workspaces.ts` | `Workspace.template/templateName`, `SystemStatus.templateImages?`, `createWorkspace(input)` | |
| `work-hub/web/src/ui/radio-cards.tsx` + `.module.css` | radio-card group on radix `RadioGroup` | |
| `work-hub/web/src/pages/workspaces/logHubInput.ts` + `logHubInput.algo.test.ts` | web twin of `validate` | rows `fn:"validate"` |
| `work-hub/web/src/pages/workspaces/TemplatePicker.tsx`, `LogHubFields.tsx` (+ `.module.css`) | dialog parts | keeps the dialog small |
| `work-hub/web/src/pages/workspaces/NewWorkspaceDialog.tsx` (+ css) | template + Log Hub | Visual/UX notes |
| `work-hub/web/src/pages/workspaces/WorkspacesPage.tsx` (+ css) | template badge | |
| `work-hub/tests/fake-agent/opencode.mjs`, `tests/fake-agent/Dockerfile` | fake OpenCode | Design Decision 23 |
| `work-hub/scripts/scenarios.mjs`, `work-hub/scripts/contract.mjs` | fake OpenCode tag + override env; fake Log Hub (scenarios) | Design Decision 22 |
| `work-hub/tests/scenarios/fake-log-hub.mjs` | the fake Log Hub server the stand starts | |
| `work-hub/server/tests/contract/harness.rs` | `Config.template_images`, statuses, `WORKSPACE_KEYS`, `TEMPLATE_KEYS` | |
| `work-hub/server/tests/contract/registry.rs`, `workspaces.rs` | contract row and create cases | Test coverage plan |
| `work-hub/server/tests/contract/templates.rs` (new) + `contract/main.rs` | templates list and `system/status` cases | Design Decision 22 |
| `work-hub/tests/scenarios/s-wh-workspace.spec.ts`, `s-wh-workstream.spec.ts`, `fixtures.ts` | scenario steps | Test coverage plan |
| `work-hub/README.md`, `work-hub/.env.example`, `docs/knowledgebase/work-hub.md` | docs | |

## API changes

All error bodies are D4 `{error, message}`; `details` keys are merged into the body as `ApiError::with_detail` does.

- **`GET /api/v1/templates`** (session required, not owner-scoped) → 200 `Template[]`, sorted by `order`:
  ```ts
  type ImageStatus = "ok" | "building" | "failed";
  interface Template { id: string; name: string; description: string; agentName: string;
                       logHubConnection: boolean; imageStatus: ImageStatus }
  ```
  `agentName` is the adapter's `display_name`. `imageStatus` is `template_image_status` (Design Decision 8).
- **`GET /api/v1/system/status`** (public) → `{docker, defaultImage, templateImages: Record<templateId, ImageStatus>}`. Every template is listed, and `defaultImage` is unchanged.
- **`POST /api/v1/workspaces`** body `{ name: string; template?: string | null; logHub?: { serverUrl?: string; apiKey?: string } | null }` → 201 `Workspace`. Errors:
  - existing: `invalid_body`, `invalid_name`, `duplicate_name`, `image_not_ready` 503, `docker_unavailable` 503, `create_failed` 500 (now also with the Log Hub messages of Design Decision 17);
  - new: 400 `unknown_template`, and 400 `invalid_log_hub` (message per Design Decision 15, optional `field`).
- **`Workspace`** (all routes returning it) gains `template: string` and `templateName: string`. This is additive; older clients ignore them.

## Database changes

- New migration `work-hub/server/migrations/<next free number>_workspace_template.sql` (`0005` at the time of writing; `0004_secret_key.sql` is the latest):
  ```sql
  ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS template text NOT NULL DEFAULT 'claude-code';
  COMMENT ON COLUMN workspaces.template IS 'Id of the embedded template the workspace was created from (work-hub/templates/<id>/); fixed at creation. Rows from before templates are claude-code.';
  ```
- The column is embedded by the existing `sqlx::migrate!("./migrations")`. No data is removed; existing rows get `claude-code` (FR-6c). `workspaces.agent` is unchanged and is set from the template's `agent`.

## Test coverage plan

Work Hub test policy: algorithm rows, contract rows, scenario steps; nothing else.

- **Algorithm** (each changed or new doc gets rows; the table tests live in the existing `server/tests/algo.rs`, the web twin in a new `*.algo.test.ts` next to the new `logHubInput.ts`):
  - `workhub-devcontainer-subset` — new rows DC-27+:
    - the sentinel for a known id (with and without spaces);
    - the sentinel for an unknown id stays `image`;
    - `artisyn-work-hub-default` with `templateImages` set is still default.

    The existing `workhub_devcontainer_subset` test maps `ImageSource::Template`.
  - `workhub-templates` (new doc and rows), new test `workhub_templates`. Rows: both shipped templates are valid, plus one row per error rule in Design Decision 4. `agent_ids` come from the row input (default `["claude","opencode"]`).
  - `workhub-log-hub-install` (new doc and rows), new test `workhub_log_hub_install` dispatching on `fn`. `validate` rows also run in the web test.
    - `validate` rows: no Log Hub, both empty, URL only, key only, bad scheme, no host, trimming, key with a newline, Log Hub for a template without it.
    - `outcome` rows: ok, ECONNREFUSED, ENOTFOUND, E404, a generic failure with the key in its stderr (redacted), npm notice lines dropped, empty stderr, timeout.
- **API contract** (`server/tests/contract/`: the templates-list and `system/status` cases go in the new `templates.rs`, the create cases in `workspaces.rs`):
  - registry row `GET /api/v1/templates` (session, not owner-scoped);
  - cases:
    - templates list shape, order and `imageStatus`;
    - `system/status` has `templateImages` for both ids;
    - a create without `template` gives `template:"claude-code"` and `templateName:"Claude Code"`;
    - a create with `template:"opencode"` gives `agent:"opencode"` and `template:"opencode"`;
    - `unknown_template`;
    - `invalid_log_hub` for each Design Decision 15 rule, with no row created;
    - with the opencode image status set to `Building`, a create from it is 503 `image_not_ready` while `claude-code` still creates (AC-8 API part);
    - `WORKSPACE_KEYS` gains `template` and `templateName`.
- **Scenario** (extend existing):
  - `@S-WH-02` (`s-wh-workspace.spec.ts`) — new steps:
    - the dialog lists exactly Claude Code (preselected) and OpenCode; the Log Hub fields show and hide; no template add/edit/delete control (AC-2, AC-3, AC-4 UI part);
    - a half-filled pair and a bad URL are blocked client-side (AC-6 UI part);
    - with `/api/v1/templates` routed to mark OpenCode `building`, its card is disabled with the hint (AC-8 UI part);
    - a Claude Code + Log Hub create against the fake Log Hub (AC-4):
      - the installer's files are committed and `git status` is clean;
      - the key is absent from `git log -p`, from the workspace API responses and from the stand server log;
      - the badge shows "Claude Code";
    - an unreachable URL (`http://host.docker.internal:1`) (AC-7):
      - gives `create_failed` with "couldn't be reached";
      - leaves no instance objects for it;
      - the key is absent from the message and the server log;
    - an OpenCode create (AC-2):
      - the container image is the fake OpenCode tag;
      - the commit holds the OpenCode devcontainer;
      - the badge shows "OpenCode";
      - the fake login works.
  - `@S-WH-04` (`s-wh-workstream.spec.ts`) — new steps (AC-2, AC-4):
    - an OpenCode workspace opens a workstream and its chat answers through the fake `opencode`;
    - a workstream of the Log Hub workspace has the hook's committed files in `/workspace/worktree`, and `/workspace/repo/.artisyn/config/log-hub.local.json` exists in its container.

## Visual/UX notes

Per the wireframes `wireframes/new-workspace-claude-code.svg`, `new-workspace-opencode.svg` and `workspace-list-template.svg`.

- **Dialog subtitle:** "The template sets the workspace's container, tools and starting files."
- **Name field** stays first.
- **"Template"** is a vertical radio-card group. Each card shows the name (bold), the description (muted) and, when disabled, the hint. The selected card has the accent border; a disabled card has 0.5 opacity and `cursor: not-allowed`. Testids: `new-workspace-template-<id>`.
- **"Log Hub connection (optional)"** — a section label, then the helper "Fill both fields to send this workspace's agent sessions to Log Hub, or leave both empty." Fields:
  - **Server URL** (testid `new-workspace-loghub-url`, placeholder `http://host.docker.internal:3000`), hint "Must be reachable from the container: host.docker.internal, not localhost.";
  - **API key** (`type="password"`, `autoComplete="off"`, testid `new-workspace-loghub-key`), hint "Not stored by Work Hub. The Log Hub installer keeps it in a gitignored file of the workspace repo." This replaces the wireframe annotation's file name, because the installer is a black box (FR-5c).
  - Field errors use the existing `errorText` style and `aria-invalid`.
- **Card badge** (`WorkspaceCard`): a small pill with `templateName` under the workspace name, above "main · N open workstreams". Muted background token and 12 px text; testid `workspace-card-template`.
- **Styling:** plain CSS modules and `src/app.css` tokens (D16/D22). No new dependency: `RadioGroup` comes from the existing `radix-ui` package.

## Wireframes

No wireframe changes. The only deviation is the API-key hint text (see Visual/UX notes).

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Algorithm docs and rows | 6 | docs only; defines contracts for chunks 3, 4, 7, 9 |
| 2 | Template content and image build plumbing | 4 | data files; the embed folder must exist before chunk 3 compiles |
| 3 | Server: schema, config, devcontainer, template registry | 7 | uses the chunk 1 rows, the chunk 2 files; the registry is not wired into `AppState` yet |
| 4 | Server: OpenCode adapter and login copy | 5 | must land before chunk 5: the shipped `opencode` template needs the `opencode` adapter registered, or `TemplateRegistry::load` fails at startup |
| 5 | Server: images, state, startup, containers | 6 | uses `TemplateRegistry`, `Config::template_image_tag` (chunk 3) and the registered adapters (chunk 4) |
| 6 | Server: workspace create with template and Log Hub | 8 | uses state from chunk 5, the adapter from chunk 4 |
| 7 | Server: API routes and errors | 6 | uses the chunk 6 `CreateInput` |
| 8 | Web: API client, UI pieces, dialog, card | 8 | against the API changes section |
| 9 | Test infrastructure: fake OpenCode, stands, harness | 6 | after the server compiles with the new config |
| 10 | Docs: README, env example, KB | 4 | |
| 11 | Tests: contract and scenarios, verification | 6 | last |

### Chunk 1 — Algorithm docs and rows
- [ ] Extend `docs/knowledgebase/algorithms/workhub-devcontainer-subset.md` with the template-sentinel rule and the `templateImages` input per Design Decision 6; extend its Mutations section.
- [ ] Add rows DC-27+ to `docs/algorithm-examples/workhub-devcontainer-subset.json` as listed in Test coverage plan (expected `source` `{kind:"template", id}`).
- [ ] Create `docs/knowledgebase/algorithms/workhub-templates.md` (OKF front matter like the other `workhub-*` docs) stating Design Decisions 1, 2 and 4 as numbered rules, with the error message format.
- [ ] Create `docs/algorithm-examples/workhub-templates.json`: input `{entries: {"<path>": "<text>"}, agentIds?: string[]}`, expected `{ok:true, templates:[{id,name,agent,order,logHubConnection,hasImage,files:[paths]}]}` or `{ok:false, errorContains}`; rows per Test coverage plan.
- [ ] Create `docs/knowledgebase/algorithms/workhub-log-hub-install.md` (rules of Design Decisions 15 and 17, the install argv of Design Decision 16) and `docs/algorithm-examples/workhub-log-hub-install.json` with `fn:"validate"`/`fn:"outcome"` rows per Test coverage plan.
- [ ] List both new docs in `docs/knowledgebase/algorithms/README.md` and `docs/knowledgebase/index.md`.

### Chunk 2 — Template content and image build plumbing
- [ ] Create `work-hub/templates/claude-code/` with `template.json`, `files/.devcontainer/devcontainer.json`, `files/.claude/settings.json`, contents per Design Decision 3.
- [ ] Create `work-hub/templates/opencode/` with `template.json` and `files/.devcontainer/devcontainer.json` per Design Decision 3, and `image/Dockerfile` per Design Decision 11.
- [ ] In `work-hub/Dockerfile` add `COPY templates/ ./templates/` next to `COPY image/ ./image/` in the server stage.
- [ ] Extend `work-hub/scripts/image.mjs` to build, after the default image, each `templates/*/image/` as `artisyn-work-hub-<id>:<crate version>` with `--build-arg BASE_IMAGE=artisyn-work-hub-default:<crate version>`; update its header comment.

### Chunk 3 — Server: schema, config, devcontainer, template registry
- [ ] Add migration `work-hub/server/migrations/<next>_workspace_template.sql` exactly per Database changes.
- [ ] In `config.rs` add `Config.template_images: BTreeMap<String, String>` read from `WORK_HUB_TEMPLATE_IMAGE_*` env vars and `Config::template_image_tag(id)` per Design Decision 7; add `template_images: BTreeMap::new()` to the `Config { … }` literal in `server/tests/contract/harness.rs` so `clippy --all-targets` still compiles.
- [ ] In `devcontainer.rs` add `ImageSource::Template(String)` and `parse_with_templates(jsonc, template_images)`; keep `parse(jsonc)` as `parse_with_templates(jsonc, &[])` per Design Decision 6. Add a `Template` arm wherever `ImageSource` is matched (`resolve_image` returns `StepError::Definition("…not supported yet")` until chunk 6).
- [ ] In `agent/mod.rs` add `pub const DEFAULT_TEMPLATE: &str = "claude-code";` with a doc comment (Design Decision 5).
- [ ] Create `server/src/templates.rs` (`pub mod templates` in `lib.rs`): the `RustEmbed` over `../templates/`, `Template`, pure `validate`, `TemplateRegistry::load` and its accessors per Design Decision 4.
- [ ] In `server/tests/algo.rs` add `workhub_templates` over `workhub-templates.json` (calling `validate` with the row's `agentIds`), plus the real-embed `TemplateRegistry::load` assertion per Design Decision 4; extend `workhub_devcontainer_subset` for `templateImages` and the `template` kind.
- [ ] Run `npm run lint`, `npm run typecheck`, `npm run test:algo` from `work-hub/` and fix failures.

### Chunk 4 — Server: OpenCode adapter and login copy
- [ ] In `agent/mod.rs` add `login_export_command` / `login_import_command` to `AgentAdapter` (Design Decision 13) and move the configure prompt to `pub const CONFIGURE_PROMPT` there; `claude.rs` uses it and returns `None` for both new methods.
- [ ] Create `agent/opencode.rs` with `OpenCodeAdapter` implementing every trait method per Design Decision 12 (status JSON parsing tolerant of text around the array, like Claude's `status_json`).
- [ ] Register `OpenCodeAdapter` in `AgentRegistry::new` (`pub mod opencode;`).
- [ ] In `workspaces/login.rs` `copy_login`: when the adapter has both export and import commands, copy through export stdout → import stdin per Design Decision 13 instead of `login_files`/`copy_extra_keys`; never log the bytes.
- [ ] Run `npm run lint` from `work-hub/` (incl. `agent-names-check`) and fix failures.

### Chunk 5 — Server: images, state, startup, containers
- [ ] In `docker/images.rs` replace `ensure_default_image` with `ensure_image` and add `build_args` to `build_from_tar` per Design Decision 9; update existing callers with an empty map.
- [ ] In `state.rs` add `AppState.templates: Arc<TemplateRegistry>` (loaded in `AppState::new` with `AgentRegistry::ids()`; an `Err` is returned by `AppState::new`), `template_images`, `template_image_status`, `is_shared_image` per Design Decisions 8 and 10; keep `image_status` as is (the contract harness writes it).
- [ ] In `lib.rs` replace the default-image spawn with the sequential chain of Design Decision 8 (default first, then image templates by `order`, `BASE_IMAGE` build arg, failed-default propagation).
- [ ] In `containers.rs` `base_host_config` add `extra_hosts: Some(vec!["host.docker.internal:host-gateway".into()])` (Design Decision 19).
- [ ] In `workspaces/mod.rs` `read_definition` call `devcontainer::parse_with_templates(.., &st.templates.image_ids())` (Design Decision 6).
- [ ] Run `npm run lint` and `npm run test:algo` from `work-hub/` and fix failures.

### Chunk 6 — Server: workspace create with template and Log Hub
- [ ] In `workspaces/repo.rs` add `template: String` to `WorkspaceRow`, `w.template` to `COLUMNS`, and a `template` parameter to `insert_creating`.
- [ ] Create `workspaces/log_hub.rs` (`pub mod log_hub;` in `workspaces/mod.rs`) with the types, constants, `validate_log_hub` and `install_outcome` exactly per Design Decisions 15, 16 (constants), 17 and 18.
- [ ] In `log_hub.rs` add `run_installer` with the signature and behaviour of Design Decision 16; make `StepError` `pub(crate)`; map `DockerError::Timeout` to `timed_out = true` for `install_outcome`.
- [ ] Change `workspaces::create` to take `CreateInput` and follow the validation order of Design Decision 14; generalise `require_default_image` into `require_image(st, tag, status)`, used for both images.
- [ ] In `create_steps` write `.gitignore` + `DEFAULT_DEVCONTAINER` overlaid by the template's `files` (same path → template wins) in one `put_files`, then run `run_installer` when Log Hub is set, before `git add -A`.
- [ ] In `create_steps` push `UndoStep::Image` only when `!st.is_shared_image(&image)` (Design Decision 10); pass the template's agent everywhere `agent` was the default.
- [ ] Replace the chunk 3 stub in `resolve_image` for `ImageSource::Template(id)` with the rule of Design Decision 25.
- [ ] In `server/tests/algo.rs` add `workhub_log_hub_install` over `workhub-log-hub-install.json` (dispatch on `fn`); run `npm run lint` and `npm run test:algo`.

### Chunk 7 — Server: API routes and errors
- [ ] In `error.rs` add `ApiError::unknown_template()` (400, "That template doesn't exist.") and `ApiError::invalid_log_hub(message, field: Option<&str>)` (400, `with_detail("field", …)` when `Some`).
- [ ] Create `api/templates.rs` with `list` returning `Template[]` per API changes (`agentName` from the registry's adapter, `imageStatus` from `template_image_status`).
- [ ] Register `GET "/api/v1/templates" => templates::list` in the `routes!` block of `api/mod.rs` (session required like the workspace routes).
- [ ] In `api/system.rs` add `templateImages` per API changes and update the doc comment.
- [ ] In `api/workspaces.rs` replace `NameBody` for create with `CreateBody {name, template, log_hub (rename "logHub")}` mapped to `CreateInput`; add `template` and `template_name` to `Workspace` and the `workspace()` mapping (name from the registry, fallback to the id).
- [ ] Run `npm run lint` from `work-hub/` and fix failures.

### Chunk 8 — Web: API client, UI pieces, dialog, card
- [ ] Create `web/src/api/templates.ts` (`Template`, `ImageStatus`, `templateKeys = { all: ["templates"] }`, `fetchTemplates()`) per API changes.
- [ ] In `web/src/api/workspaces.ts` add `template`/`templateName` to `Workspace`, optional `templateImages` to `SystemStatus`, and change `createWorkspace` to take `{name, template, logHub?}`.
- [ ] Create `web/src/ui/radio-cards.tsx` + `radio-cards.module.css`: a radio-card group on `RadioGroup` from `radix-ui` (items with title, description, hint, disabled) per Visual/UX notes.
- [ ] Create `web/src/pages/workspaces/logHubInput.ts` (`validateLogHub`, the twin of Design Decision 15) and `logHubInput.algo.test.ts` running the `fn:"validate"` rows of `workhub-log-hub-install.json` (pattern: `web/src/terminal/replay.algo.test.ts`).
- [ ] Create `TemplatePicker.tsx` (with `pickDefaultTemplate` and the constants) and `LogHubFields.tsx` (+ css modules) in `web/src/pages/workspaces/` with the props of Design Decision 21 and the Visual/UX notes.
- [ ] Update `NewWorkspaceDialog.tsx`: subtitle, templates query with 5 s polling while building, preselection, Log Hub state, client validation, `invalid_log_hub` → field errors, `unknown_template`/other errors → failed phase.
- [ ] In `WorkspacesPage.tsx` `WorkspaceCard` add the template badge (testid `workspace-card-template`) per Visual/UX notes.
- [ ] Run `npm run lint`, `npm run typecheck`, `npm run test:algo` from `work-hub/` and fix failures.

### Chunk 9 — Test infrastructure: fake OpenCode, stands, harness
- [ ] Create `work-hub/tests/fake-agent/opencode.mjs` per Design Decision 23 (header comment listing the commands, like `claude.mjs`).
- [ ] In `tests/fake-agent/Dockerfile` install `opencode.mjs` as `/usr/local/bin/opencode` (same CRLF guard, symlink, `opencode --version` check).
- [ ] Create `work-hub/tests/scenarios/fake-log-hub.mjs` (static `/static/<file>` server, args `<dir> <port>`, prints a ready line) per Design Decision 22.
- [ ] In `scripts/scenarios.mjs`:
  - tag the fake OpenCode image and set `WORK_HUB_TEMPLATE_IMAGE_OPENCODE`;
  - build the installer when its tarball is missing;
  - start and stop `fake-log-hub.mjs` on a free port;
  - pass `WH_FAKE_LOG_HUB_URL` and `WH_STAND_LOG_FILE` to Playwright.
- [ ] In `scripts/contract.mjs` tag the fake OpenCode image; in `server/tests/contract/harness.rs` set `Config.template_images` to it, force every template image status `Ok`, add `set_template_image_status` (Design Decision 22), `template`/`templateName` in `WORKSPACE_KEYS` and a `TEMPLATE_KEYS` constant.
- [ ] In `tests/scenarios/fixtures.ts` let `createWorkspace(api, name, opts?)` pass `template`/`logHub`.

### Chunk 10 — Docs: README, env example, KB
- [ ] `work-hub/README.md`:
  - a "Workspace templates" section: the Claude Code and OpenCode templates, the Log Hub fields (URL reachable from the container, key not stored by Work Hub), how to re-run the installer by hand;
  - a note that the OpenCode binary (MIT) ships in the OpenCode image.
- [ ] `work-hub/.env.example`: document `WORK_HUB_TEMPLATE_IMAGE_<ID>` per Design Decision 7.
- [ ] `docs/knowledgebase/work-hub.md`:
  - Layout row for `templates/`;
  - Container model "Image choice" (template images, sentinels, readiness, shared images never deleted, `host-gateway`);
  - Configuration row for `WORK_HUB_TEMPLATE_IMAGE_<ID>`;
  - Tests: the fake `opencode` and the fake Log Hub.
- [ ] `docs/knowledgebase/work-hub.md` Concepts: templates, the OpenCode agent and login copy via export/import (Design Decision 13).

### Chunk 11 — Tests: contract and scenarios, verification
- [ ] Add `row("GET", "/api/v1/templates", S, false)` to `server/tests/contract/registry.rs`.
- [ ] Create `server/tests/contract/templates.rs` (registered in `contract/main.rs`) with the templates-list and `system/status` cases; add the create cases to `workspaces.rs`, incl. the AC-8 case via `set_template_image_status` — all per Test coverage plan → API contract.
- [ ] Add the `@S-WH-02` steps listed in Test coverage plan → Scenario to `tests/scenarios/s-wh-workspace.spec.ts`.
- [ ] Add the `@S-WH-04` steps listed in Test coverage plan → Scenario to `tests/scenarios/s-wh-workstream.spec.ts`.
- [ ] Run `npm run test:contract` and `npm run test:scenarios -- --mode a --grep "@S-WH-02|@S-WH-04"` from `work-hub/` and fix failures.
- [ ] Run the full Work Hub set from `work-hub/` (`npm run lint`, `npm run typecheck`, `npm run test:algo`, `npm run build`, `npm run test:contract`, then `npm run test:scenarios -- --mode a`, `-- --mode b`, `-- --mode c`) and fix failures.
