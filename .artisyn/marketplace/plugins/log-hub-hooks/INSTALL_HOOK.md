# Install Telemetry Hook

Records Claude Code sessions and uploads them to artisyn-log-hub. Ships as a **Claude Code plugin** served from a
project-local marketplace under `.artisyn/marketplace/` — no manual file copying, no manual `.claude/settings.json`
editing.

**Requirements:**

- **Node.js — any current LTS release** ([list of LTS lines](https://nodejs.org/en/about/previous-releases)),
  installed and on `PATH`. Claude Code runs the hook with your own `node`, so Node.js is a hard requirement
  even if you installed Claude Code with the native installer (which does not need Node itself). Any
  current LTS (22, 24 or 26) works; **Node.js 22 is the minimum** — the installer refuses to install or
  upgrade on an older Node.js.
  **Security:** keep that Node.js patched: use 22, 24 or 26 at no less than **22.24.0 / 24.24.0 / 26.15.1**
  (the December 2026 security releases, which fix high-severity HTTP/2 and TLS CVEs; 26.15.1 also fixes the critical V8 `JSON.parse` memory corruption CVE-2026-143945). A hook installed
  earlier on Node.js 18 or 20 keeps working, but it runs on an end-of-life, unpatched runtime.
  **Node.js warning (since hook `3.0.0`):** when the `node` the hooks run with is end-of-life or misses those
  security fixes, Claude Code shows at session start, at most once a day per Node.js version (state in
  `~/.artisyn/node-check.json`): `Log Hub: Node.js <v> is end-of-life — upgrade to Node.js 22.24.0, 24.24.0 or
  26.15.1 or newer. Log Hub hooks keep working.` (or `… misses the December 2026 security fixes …`). The installer
  prints the same line. It never blocks anything; to clear it, install a patched Node.js LTS from nodejs.org (or with
  your version manager), make sure it is the `node` on `PATH`, and restart Claude Code. A Node.js line newer than the
  hook knows gets no warning.
- Git; the project must be a git repository.
- Claude Code with plugin support.

---

## 1. Install

Run from the project root:

```sh
npx <server-origin>/static/artisyn-hooks-installer.tgz install
```

Where `<server-origin>` is the base URL of your artisyn-log-hub instance (e.g. `http://localhost:5003` for a release
install, `http://localhost:3000` for a development server). The **My API Keys** page (**Install** tab) shows this
command pre-filled with the correct origin — copy it from there.

**Windows PowerShell:** if `npx` fails with `npx.ps1 cannot be loaded because running scripts is disabled on this
system`, the PowerShell execution policy blocks the `npx.ps1` wrapper. Run the same command with `npx.cmd` instead
of `npx` (it skips the `.ps1` wrapper and needs no policy change). This applies to every `npx` command on this
page (`install`, `upgrade`, `uninstall`). Changing the policy (`Set-ExecutionPolicy -Scope CurrentUser
RemoteSigned`) also works, but is often blocked by group policy on managed machines.

After installing, the installer starts every hook once with your `node`, in this project, the way Claude Code
will (`--self-check`), and checks the OTEL receiver. If something cannot start — for example no `node` on
`PATH` — it prints `⚠ Hooks installed …, but they are not working in this project yet` with the reason and a
command to reproduce it, instead of `ready to use`.

### Optional CLI flags (`install` only)

| Flag | Description |
|---|---|
| `--server-url <url>` | Writes `serverUrl` into the gitignored `.artisyn/config/log-hub.local.json` at install time (installer `1.0.75`+; a `serverUrl` already in the tracked `log-hub.json` is never moved or cleared — the local value simply wins; since hook `3.5.0` an https URL also writes `requireHttps: true`). Trailing slash is stripped automatically. Repointing an install that already has a different `serverUrl` prints a destination-change warning and asks `continue? [Y/n]` (see below). |
| `--api-key <key>` | Writes `apiKey` into `.artisyn/config/log-hub.local.json` at install time (never into the tracked `log-hub.json`). Prints a warning that the key will be visible in shell history. |
| `--otel-port <n>` | Pins the loopback port of the per-user OTEL receiver (integer `1`–`65535`; anything else exits 1). Since hook `2.30.0` one receiver serves every repo of this OS user, so this rewrites `~/.artisyn/otel/port.json`, the OTEL endpoints in `~/.claude/settings.json`, and the `.claude/settings.local.json` mirror and `otelReceiverPort` of **every** installed repo listed in `~/.artisyn/otel/repos.json`; restart Claude Code afterwards. Since hook `4.0.0` the port is also saved as `otelPortPin` in `log-hub.local.json`, so a home folder where this repo first runs without the installer gets the same port. Use it when another program already holds the port — see [Port allocation](#port-allocation). |
| `--otel-existing=proxy\|keep\|replace` | What to do when Claude Code already exports OTEL to another collector (in `~/.claude/settings.json` or the process environment) — hook `2.30.0`+, accepted by `install` **and** `upgrade`. Omitted → the choice stored with an unchanged collector config, else a TTY prompt, else `keep`. See [An existing OTEL collector](#an-existing-otel-collector). Any other value exits 1. |
| `--otel-traces=yes|no` | Whether Claude Code also exports its traces (enhanced telemetry beta) to the OTEL receiver (installer with hook `2.29.0`+). Omitted → a TTY prompt `Also export Claude Code traces (enhanced telemetry beta) to Log Hub? [Y/n]`; a non-interactive run answers yes. The answer is stored as `otelTraces` in `.artisyn/config/log-hub.json` and `upgrade` reuses it — see [Traces](#traces-opt-in). Any other value exits 1. |
| `--allow-downgrade` | Accepted by `install` **and** `upgrade` (installer `1.1.6`+). Lets the run install an older bundled hook over a newer installed one without asking — see [Downgrade guard](#downgrade-guard). Without it a terminal asks `Are you sure…? [y/N]` and a non-interactive run stops with exit 1. |
| `--help` | Prints usage and exits. |

One more action takes no subcommand: `npx <server-origin>/static/artisyn-hooks-installer.tgz --restart-otel-receiver`
sends an authenticated `POST /artisyn/shutdown` to the per-user OTEL receiver and waits until its port is free (force-kill
if needed). The next Claude Code session starts it again from the installed code. It is rejected together with a
subcommand or any other option.

**Reinstall behavior**: if either flag is omitted on a subsequent install, the previously configured value is
preserved. If a flag is provided, it always wins over the preserved value.

**What the hook starts on Windows** (since hook `2.6.0`, relevant if your organization runs endpoint-security
tooling): the hook's background processes — the prompt-triggered uploader and the OTEL receiver — are started as
plain detached `node.exe` children of `node.exe`, from the plugin directory. No script host, no shell, no
temp-directory script, and no self-deleting file. Up to and including `2.5.1` the Windows launch wrote a temporary
VBScript to `%LOCALAPPDATA%\Temp` and ran it through `wscript.exe //B //Nologo` to suppress a console-window flash;
that pattern can trip endpoint-security heuristics, so it was removed (the flash it addressed is fixed at its real
source — subprocesses now pass `windowsHide`). If your security tooling reports
`wscript.exe … artisyn-hidden-launch-*.vbs`, it comes from a hook at `2.5.1` or earlier; upgrading stops it.

**How uploads reach the server** (since hook `2.8.0`, relevant if your organization runs an inspecting proxy or a
WAF): log bodies are gzip-compressed and sent with `Content-Encoding: gzip`. There is no configuration knob — it is
always on except against a loopback `serverUrl` (`localhost`, `*.localhost`, `127.x.x.x`, `::1`), where the CPU cost
buys nothing. Large transcripts are split into several requests, each sized so the **compressed** body stays under
~900 KB. A server or proxy that cannot take a compressed body is handled without failing the upload: a `415`, or a
`400` that is not one of the server's own validation errors, makes the hook resend the same data uncompressed and
stay uncompressed for the rest of that process (the `hook.log` result line is then marked `[gzip fallback]`); a
`413` makes it re-split at half the request size and retry. A proxy that strips `Content-Encoding` but forwards the
compressed bytes is also fine — the server detects the gzip signature and inflates anyway. Servers older than this
change only understand plain bodies, so if you point a `2.8.0` hook at one, expect one fallback per process.
Since hook `3.3.1` every split upload writes its `uploadId` to `hook.log` when it starts, completes, restarts,
stops on an error or is abandoned because the file changed before the rest was sent. That id is the file name an
admin sees in the server's Upload Queue tab, so a row stuck as `partially uploaded` can be traced back to the
hook's log. `hook.log` rotates at 1 MB and keeps 3 files.

**An outbound (corporate) proxy** (hook `5.1.0`+): every request the hook sends to Log Hub — uploads, OTEL realtime
batches, the tool-wrap config fetch, the post-turn analysis calls — and the receiver's forwards to your own collector
honour the standard variables of the environment Claude Code runs in: `HTTPS_PROXY` for an `https://` server,
`HTTP_PROXY` for an `http://` one (lowercase spellings too, credentials as `http://user:password@proxy:port`), and
`NO_PROXY` (comma list of hosts or `.domain` suffixes, `*` for all) for servers that must be reached directly. Nothing
to configure in Log Hub: if Claude Code itself works through your proxy, the hook does too. A loopback `serverUrl`
(`localhost`, `127.x.x.x`, `::1`) is always reached directly, whatever the variables say. When an upload through a
proxy fails, the `hook.log` line names it as `via=<proxy host:port>` — never its user name or password. Use a current
Node.js 22 / 24 / 26 release: a Node.js without built-in proxy support ignores the variables and connects directly, as
hooks before `5.1.0` always did.

**Realtime batches behind a WAF or proxy** (OTEL realtime channel): every batch to a non-loopback server is
compressed — zstd when the server advertised it (`X-LogHub-Accept-Encoding`) and your Node has zstd, otherwise
gzip. When something in front of Log Hub refuses a batch (an HTML or empty `400` / `401` / `403` / `404`, or a `415`),
the receiver resends the same batch once in the next encoding (zstd → gzip → plain, or plain → gzip) and keeps the
encoding that passed for an hour. A batch refused in every encoding is dropped from realtime only (it still arrives
with the chunk upload); ten such batches in a row pause realtime for an hour (`receiver.log`: `blocked by an
intermediary`). `receiver.log` quotes the refusing answer at most once per status per hour. A `401` / `403` / `404`
from Log Hub itself (a revoked key, an older server) still pauses realtime for an hour as before.

**Append uploads** (since hook `3.3.0`): a `claude` / `claude-subagent` transcript only grows, so once the hook has
uploaded one it remembers in `.claude-logs.sent.v2` how much of the file the server holds and afterwards sends only
the new complete lines to `POST /api/v2/logs/append` (gzipped from 16 KB up, never against a loopback `serverUrl`;
deltas over 512,000 bytes take the full upload). Any doubt — a rewritten file, a pending chunked upload, a failed
request, the server reporting the file as failed — falls back to the usual full upload. A server older than this
answers the append route with `404` (or `413`); the hook then turns append uploads off for that server for one hour
(`<telemetry dir>/append-off.json`) and uploads in full, so a `3.3.0` hook works unchanged against an older server.
No configuration knob.

**Binary payloads are stubbed** (since hook `4.2.0`): before a `claude` / `claude-subagent` transcript is uploaded
(full, append, `SessionEnd` and prompt uploads alike), every base64 image or document in it — screenshots, pasted
images, read images and PDFs — is replaced by a small stub that keeps the block and records its decoded size
(`bytes`) and, for PNG / JPEG, its `width` / `height`. No record is dropped or merged, a line that does not parse is
sent unchanged, and the local transcript file is never modified. A server older than this stores the stubs as
ordinary JSON. No configuration knob.

**Telemetry-destination guard** (since hook `2.5.1`): `serverUrl` alone decides where session logs and the API key
header are sent — nothing in the hook hardcodes a host. So when `--server-url` would repoint an install that already
has a *different* `serverUrl`, `install` prints

```
Warning: this changes the telemetry destination: <old> -> <new>
  All session logs from this project will be uploaded to the new server.
continue? [Y/n]
```

and aborts on `n`. The prompt only appears on a TTY — a non-interactive/CI run still prints the warning but is never
blocked. An unchanged destination (trailing slashes aside) is not a change and prints nothing. Both `install` and
`upgrade` also report `Telemetry destination: <serverUrl>` on success, including when the value was inherited from an
existing config or carried over by the legacy `.env` → JSON migration rather than passed on the command line.

**Full Auto Install** — the **My API Keys** page → **Install** tab also has a "Full Auto Install" card that generates a
ready-to-run one-liner with both flags pre-filled (server URL from `window.location.origin`, API key generated on
demand):

```sh
# Full one-liner — no manual config needed after this
npx "<server-origin>/static/artisyn-hooks-installer.tgz" install --server-url "<server-origin>" --api-key "<your-api-key>"
```

> **Security note:** passing `--api-key` embeds the key in your shell history and process list. For shared machines
> add it to `.artisyn/config/log-hub.local.json` by hand instead (see Configuration below).

#### Install without a terminal

A script, a CI job or another program can run the same command with no terminal attached (stdin closed, a pipe or
`/dev/null`). Since hook `5.2.3` the installer then asks nothing at all:

```sh
npx --yes "<server-origin>/static/artisyn-hooks-installer.tgz?v=<hook version>" install --server-url "<server-origin>" --api-key "<your-api-key>" --otel-existing=proxy
```

- `--yes` answers npx's own "Ok to proceed?" question.
- `?v=<hook version>` — the field `version` of `<server-origin>/static/installer-version.json` (public, no key
  needed). Read it before every run: npx keeps one cached installer per command line, so without the suffix it re-runs
  the first installer it ever downloaded from that address.
- A missing `.claude/` folder is created without a question. Installers before hook `5.2.3` ask here even without a
  terminal, and on a closed stdin they end with exit 0 and **nothing installed**.
- Every other question has a fixed answer: traces on (`--otel-traces=no` turns them off), an existing OTEL collector
  is kept unless `--otel-existing=` says otherwise, a changed telemetry destination is only a warning, and a downgrade
  stops with exit 1 unless `--allow-downgrade` is given.
- The connection check and the closing `claude -p` test run only in a terminal, so a wrong API key is not noticed
  during such an install.

**What `install` does:**
1. Validates that `.git/` exists in cwd — exits 1 if not.
2. Validates that `.claude/` exists in cwd — if missing, a terminal is asked `Create it now? [Y/n]` and the folder
   is created unless declined (declining exits 1); without a terminal it is created without a question (installer for
   hook `5.2.3`+, see [Install without a terminal](#install-without-a-terminal)).
3. Decides what to do with the user-scope OTEL settings, before any file is written: managed by your organization
   (see [Admin-managed OTEL](#admin-managed-otel)), no other collector, or — when another collector is configured —
   `proxy`/`keep`/`replace` (see [An existing OTEL collector](#an-existing-otel-collector)). An unparsable or
   wrong-typed `~/.claude/settings.json` aborts the run here with every file untouched.
4. Works out the OTEL plan without writing anything yet: managed settings, then (when an OTEL collector of your
   own is configured) your `proxy` / `keep` / `replace` choice. No receiver is stopped here (since hook `2.30.0`):
   an old per-project receiver keeps its own port until its idle exit, and an older shared receiver is stopped only
   at step 10 (hook `4.1.0`+).
5. Extracts the marketplace/plugin tree bundled inside the installer tarball into `.artisyn/marketplace/` (no
   network request to the server at this step) and renames the marketplace to this repo's own name,
   `artisyn-<8 hex>` — the first 8 hex digits of the SHA-256 of the normalised `origin` URL
   (`git@host:org/repo.git` and `https://host/org/repo` both become `host/org/repo`, so every clone gets the same
   name), or of the checkout path when there is no `origin`. A name already in `marketplace.json` is reused.
   Claude Code registers marketplaces by name at the **user** level, so a single shared name made every repo of a
   user re-point one registration at itself and share one plugin cache; the per-repo name keeps them apart.
6. Writes/merges `.artisyn/config/log-hub.json` (shared settings, including the `otelTraces` answer; a legacy
   `otelReceiverPort` left there by an older installer is removed) and the per-developer `.artisyn/config/log-hub.local.json`, applying
   `--server-url`/`--api-key` to the local file if given (and `otelPortPin` when `--otel-port` is given, hook
   `4.0.0`+). A legacy `.artisyn/config/otel-port.json` is deleted. Then (hook `4.0.0`+) the installer runs the
   just-installed hook's **per-user state bootstrap**
   (`node .artisyn/marketplace/plugins/log-hub-hooks/scripts/user-state-bootstrap.js --installer`) with your
   choices — the installer itself writes nothing in your home folder. The bootstrap resolves the **per-user** OTEL
   receiver port (`--otel-port` if given, else the port in `~/.artisyn/otel/port.json`, else a freshly allocated
   random port) and creates or updates `port.json`, `~/.artisyn/otel/token` (the receiver's shared secret), this
   repo's entry in `~/.artisyn/otel/repos.json`, the receiver copy in `~/.artisyn/otel/bin/` (`core.js` since hook `5.2.0`,
   `otel-receiver.js`, `otel-ensure-receiver.js`, `version.json` — one version-matched set, never replaced by an
   older copy) and the user-scope OTEL keys. Since
   hook `4.1.0` it also merges `Read` deny rules (two; four since hook `5.3.0`) into this repo's `.claude/settings.local.json` (see
   [Configuration](#configuration)). The local file's `otelReceiverPort` is then overwritten with the port the bootstrap returned (hooks older than
   `2.30.0` still read it).
7. Ensures `.artisyn/config/log-hub.local.json` is git-ignored (via `.artisyn/config/.gitignore`); hard-aborts with
   a remediation message if that file is already tracked by git.
8. Merges `enabledPlugins["log-hub-hooks@artisyn-<hash>"] = true`,
   `extraKnownMarketplaces["artisyn-<hash>"].source.path = "./.artisyn/marketplace"` into `.claude/settings.json`
   (all other keys, including any hooks you wired yourself, are left untouched); writes `.claude/settings.json.bak`
   first. The nine-key OTEL `env` block (twelve keys with traces on) goes into the user-scope `~/.claude/settings.json`
   (`$CLAUDE_CONFIG_DIR/settings.json` when set; backup `settings.json.artisyn-bak`) and is mirrored into the
   gitignored, per-checkout `.claude/settings.local.json` together with `OTEL_RESOURCE_ATTRIBUTES` (both written
   before `.claude/settings.json`, each with its own backup; see [the `env` block](#the-otel-env-block)). An install made before the per-repo name (legacy shared `artisyn`) is
   migrated here: `extraKnownMarketplaces.artisyn` pointing at `./.artisyn/marketplace` is dropped and the
   `<plugin>@artisyn` keys of `log-hub-hooks` and of every other plugin listed in this marketplace move to
   `<plugin>@artisyn-<hash>`, keeping their value. The old user-level `artisyn` registration is left alone —
   repos not yet upgraded still use it.
9. Runs `claude plugin marketplace add ./.artisyn/marketplace` then
   `claude plugin install log-hub-hooks@artisyn-<hash> --scope project` so the plugin is actually registered and cached —
   declaring the settings keys alone does **not** activate it. Either command failing (e.g. `claude` not on `PATH`)
   is non-fatal: a warning prints both exact commands to run manually, in order.
10. Checks the per-user state the bootstrap reported (hook `4.0.0`+): `port.json` with the expected port, `token`,
    this repo's `repos.json` entry, `bin/` and every other piece it listed must exist in your home folder; a
    missing piece is reported, non-fatal. Then smoke-tests the per-user OTEL receiver: runs the authenticated handshake (`POST /artisyn/hello`, proof check,
    then an authenticated `POST /artisyn/session-status`) against whatever answers on the shared port, spawning
    `~/.artisyn/otel/bin/otel-receiver.js` first when nothing answers. Non-fatal like step 9 — on failure it prints
    the exact foreground command to reproduce the problem and names `~/.artisyn/otel/receiver.log`; it never
    re-allocates the port. Before the smoke test (hook `4.1.0`+) a running shared receiver older than the installed
    hook is stopped (authenticated shutdown), so the smoke test starts the new `bin/` copy; a failed stop is one
    warning, never an install failure. An older shared receiver that still answers and lacks `session-status` passes,
    and the next Claude Code session replaces it.
11. If a pre-plugin install (`.claude/telemetry_tool/`) is detected, migrates it automatically — see Migration below.
12. Prints a success message describing what was registered and what to do next, then the data collection
    notice. Since installer `1.1.26` the notice includes a block on the one change outside the repository. It names
    the user settings file by its absolute path (`$CLAUDE_CONFIG_DIR/settings.json` when set), lists the Log Hub
    OTEL keys found in it, says why they are needed (Claude Code reads telemetry settings only from the user config)
    and where the backup is, and says that `uninstall` removes them. Without `CLAUDE_CONFIG_DIR` it adds that another
    profile gets the same keys on its first session, or by re-running the installer with the variable set.

If you skip both flags, add your credentials afterwards to `.artisyn/config/log-hub.local.json` as described in
Configuration.

### A teammate who only cloned the repository (hook `4.0.0`+)

Once one person has installed the hook and committed `.artisyn/` and `.claude/settings.json`, a teammate who clones
the repository does **not** need to run the installer. Claude Code registers the repository's own marketplace
(`.artisyn/marketplace`, a folder in the repository, so nothing is downloaded) and loads the plugin in the first
**interactive** session they start in the clone, once they trust the folder — checked on Claude Code 2.1.348 and
2.1.351. A non-interactive `claude -p` (a script, CI) in a clone that was never opened interactively loads no plugin;
there, run the installer once, or these two commands from the repository root (they change no committed file):
`claude plugin marketplace add ./.artisyn/marketplace` and
`claude plugin install log-hub-hooks@<marketplace name> --scope project` (the name is the `artisyn-…` key under
`extraKnownMarketplaces` in `.claude/settings.json`). The plugin is enabled by the committed settings, and the
first `SessionStart` on their machine runs the same per-user state bootstrap as the installer: it creates
`~/.artisyn/otel/port.json`, `token`, this repo's `repos.json` entry and `bin/`, and the session already uses the
shared receiver. When their user settings have no OTEL endpoint yet (and no managed policy sets one), it also
writes the Log Hub OTEL keys there, with the `settings.json.artisyn-bak` backup; Claude Code reads them from the
next session on, which `hook.log` says in one line. Since hook `4.3.1` this works for every Claude Code config
dir: a session started with `CLAUDE_CONFIG_DIR` pointing at another profile fills that profile's
`settings.json` the same way, even though `~/.artisyn/otel/forward.json` (shared by the whole OS home) already
exists. Only `forward.json` `mode:'keep'` (you kept your own collector) or an unreadable `forward.json` stops it,
and an existing `forward.json` is never rewritten. A profile switched by changing `HOME` / `USERPROFILE` gets its
own `~/.artisyn/otel/` state and keys anyway. The bootstrap is limited to about one second and never blocks
a session: if a step fails (for example a read-only home folder), `hook.log` gets one `warn` naming the step and
the session uses the per-project receiver.

The one thing the teammate still has to do is add **their own API key**: create a key on the **My API Keys** page
and put it, with the server address, into the gitignored `.artisyn/config/log-hub.local.json`:

```json
{ "serverUrl": "https://loghub.example.com", "apiKey": "<your API key>" }
```

If they already send OTEL to a collector of their own, the session leaves their user settings untouched and writes
one `warn`: run the log-hub installer to choose `proxy` / `keep` / `replace` (see
[An existing OTEL collector](#an-existing-otel-collector)).

---

## 2. Upgrade

```sh
npx "<server-origin>/static/artisyn-hooks-installer.tgz?v=<hook version>" upgrade
```

Keep the `?v=<hook version>` suffix (the server's current hook version, in
`<server-origin>/static/installer-version.json`): npx keeps one cached installer per command line, so a bare URL
it has run before re-runs that old installer instead of downloading the new one.

### Downgrade guard

When the bundled hook is older than the installed one, `install` / `upgrade` (installer `1.1.6`+) first asks the
server which hook it serves (`/static/installer-version.json`), before changing anything:

- the server serves a **newer** hook than this installer bundles — a stale cached installer: it prints
  `this installer bundles hooks vX but <server> serves vY …`, downloads `<server>/static/artisyn-hooks-installer.tgz?v=Y`,
  unpacks it into a fresh folder under the system temp directory (installers for hook `4.0.0`+; older ones used
  `~/.artisyn/installer/Y/`) and re-runs the same command with it (once);
- otherwise it is a real downgrade: `Warning: this upgrade would DOWNGRADE the hooks vA → vB`. A terminal asks
  `Are you sure you want to install the OLDER hooks vB? [y/N]`; a non-interactive run stops with exit 1 unless
  `--allow-downgrade` is given. A refused downgrade changes nothing and logs a `warn` line to `hook.log`.

Older installers (before `1.1.6`) still downgrade with only a warning — use the command with the `?v=` suffix.

The **My API Keys** page (**Install** tab) has an "Upgrade Hooks" copy-and-paste box with this command pre-filled. `upgrade`
takes no `--server-url`/`--api-key`/`--otel-port`/`--otel-traces` flags — those are install-only; the
already-configured values are read from `.artisyn/config/log-hub*.json` and `~/.artisyn/otel/port.json`. It does
accept `--otel-existing=proxy|keep|replace`. The trace answer is the stored `otelTraces` when present (no question asked); an install that predates it gets the same
TTY `[Y/n]` prompt as `install`, and a non-interactive upgrade answers yes.

`upgrade` re-extracts the plugin tree, re-runs the same `claude plugin marketplace add` /
`claude plugin install --scope project` sequence (both are no-ops if already up to date), and prints
`Previous version:` / `New version:` lines. If it detects a pre-plugin install, it runs the same migration `install`
would — `upgrade` no longer hard-exits when `.claude/telemetry_tool/version.json` is missing. Running `upgrade`
(or `install`) a second time with nothing to do changes nothing.

`upgrade` also resolves the shared OTEL port and writes the `env` blocks exactly as `install` does — this is the
only route by which an already-installed project starts receiving OTEL. An existing `~/.artisyn/otel/port.json` is
reused, so upgrading never moves the port. Upgrading a project from a per-project receiver (hook `2.29.0` or older)
moves it to the shared port: `otelReceiverPort` and the mirror are rewritten, `.artisyn/config/otel-port.json` is
deleted, and the old per-project receiver is left to its idle exit — see
[Upgrading from the per-project receiver](#upgrading-from-the-per-project-receiver).

---

## 3. Uninstall

```sh
npx <server-origin>/static/artisyn-hooks-installer.tgz uninstall
```

Removes `.artisyn/marketplace/` and `.artisyn/config/` (both JSON config files plus a legacy `otel-port.json`), and
surgically removes `enabledPlugins["log-hub-hooks@artisyn-<hash>"]` / `extraKnownMarketplaces["artisyn-<hash>"]`
(and the same keys under the legacy shared `artisyn` name) from `.claude/settings.json`, leaving every other
setting untouched.

The nine OTEL `env` keys (and the three trace keys, if present) are removed too, from both `.claude/settings.local.json` and `.claude/settings.json`
(older installs wrote them there) — but only the keys that are still ours, judged per key and per file. An endpoint
key is ours while it points at a loopback receiver (`http(s)://127.0.0.1|localhost:<port>/v1/logs|metrics|traces`) on a
port in the installer's allocation range or recorded in `~/.artisyn/otel/port.json` / `otel-port.json` / `log-hub.local.json` / `log-hub.json`. Any other key is ours
while it holds the installer's value and every endpoint key in the same file is ours. An endpoint repointed at your
own collector is left untouched, with a `Note:` line saying so, and so are the exporter keys beside it. An `env`
block left empty by the removal is dropped. The Log Hub `Read` deny rules (hook `4.1.0`+,
`Read(~/.artisyn/otel/registry.json)` and `Read(//<path>/.artisyn/config/log-hub.local.json)`; hook `5.3.0`+ also
`Read(~/.artisyn/log-hub-pat.local)` and `Read(//<path>/.artisyn/config/log-hub-pat.local)`) are removed from
`.claude/settings.local.json` the same way — every other rule stays, an emptied `deny` / `permissions` is dropped;
copies a session wrote into a subdirectory's or a linked worktree's `.claude/settings.local.json` are left (they only
deny a path). `.claude/settings.local.json` is rewritten (with a `.bak`) only when something was actually removed,
and is never deleted.

**Personal access token (hook `5.3.0`+).** The token file of this repository goes with `.artisyn/config/`; the token
itself stays valid until you revoke it in Log Hub. `~/.artisyn/log-hub-pat.local` is kept, because other projects may
use it: the installer names the file and suggests revoking the token. The scripts in `.artisyn/loghub-api/` are kept
too; they hold no token.

**Per-user OTEL state (hook `2.30.0`+).** This repo's entry is removed from `~/.artisyn/otel/repos.json`. While other
repos are still listed, nothing else in the user scope changes (`Kept the per-user OTEL receiver and the OTEL keys in
~/.claude/settings.json — <n> other repo(s) still use them.`). When it was the **last** repo:

- `~/.claude/settings.json` gets your original collector keys back exactly (from `~/.artisyn/otel/forward.json`,
  after a `proxy`/`replace`), and loses the Artisyn OTEL keys, `_artisynOtel` and the user-level `SessionStart`
  hook entry. `~/.claude/settings.json.artisyn-bak` is kept as your safety copy and named in the output.
- The shared receiver is stopped (authenticated shutdown); if that fails it exits on its own when idle.
- The files Log Hub created in `~/.artisyn/otel/` and `~/.artisyn/otel/bin/` are unlinked one by one, then both
  folders are removed only if empty — a folder still holding other files is kept and named.
- The hook's Node.js compile cache `~/.artisyn/compile-cache/` (hook `5.2.0`+, cache data only) is removed.

If a leftover file can't be deleted (locked by an open editor or a running hook),
the settings-key removal still succeeds and is reported; a warning names the leftover path and the next
install/upgrade/uninstall run retries the delete.

---

## Migrating from the pre-plugin install

If your project still has `.claude/telemetry_tool/` (the old copy-paste install) or installer-authored entries in
`.claude/settings.json`'s `hooks` block, running `install` or `upgrade` migrates automatically, in order:

1. Converts `.claude/telemetry_tool/.env` / `.env.local` into `.artisyn/config/log-hub.json` /
   `log-hub.local.json` (only filling keys absent from an already-existing `log-hub.json`; `--server-url`/
   `--api-key` still win over both files), then re-reads the written files to confirm they parse.
2. Removes only the installer-authored `hooks` entries from `.claude/settings.json` (matched by command path —
   any hook entry you added yourself is left byte-identical) and writes the `enabledPlugins`/
   `extraKnownMarketplaces` keys, as one read-modify-write with a single `.claude/settings.json.bak`.
3. Runs `claude plugin marketplace add` / `claude plugin install` (same as a fresh install, non-fatal on failure).
4. Deletes `.claude/telemetry_tool/`. If deletion fails (e.g. Windows file lock), migration is still reported
   successful with a warning naming the leftover directory — retried on the next run.

If telemetry hook entries are also found in `.claude/settings.local.json` or the user-level
`~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json` when `CLAUDE_CONFIG_DIR` is set), a warning is printed naming the file — those are never modified, only reported, since
leaving them would record every event twice.

---

## Plugin package structure

The installer extracts this tree, generated at build time from `hook/.claude/telemetry_tool/`. Since hook `5.0.0`
`scripts/` holds **build output**, not the source modules, built with esbuild (`hook/scripts/build.js`, target
Node.js 22). Since hook `5.2.0` it is **minified** (not obfuscated) and split in two kinds of files: every script
Node starts directly is a **thin entry** holding only its own code, and **`core.js`** holds every hook module the
entries share (each module runs only when an entry first uses it, so the upload-only code never runs on the
per-tool-call path). Next to them: `wasm/` with the tree-sitter runtime and the Bash / PowerShell grammars (loaded
only while uploading, to read shell commands) and their licence files, `version.json` and `package.json`
(`{"type":"commonjs"}`). Hooks `5.0.0`/`5.1.0` shipped one self-contained, unminified bundle per script instead.
An upgrade from hook 4.x or 5.x removes every file under `scripts/` (and, since hook `5.3.0`, `skills/`) that the new
archive does not have, so no older module or skill is left next to the new files.

How to audit the minified code (the plugin's own `README.md` gives the exact release, links and commands for this
hook version): the readable sources are in the public Log Hub repository at the release tag and build to exactly
these files (`npm ci --ignore-scripts && npm run build` in `hook/`); the source maps of every release are the
release asset `log-hub-hook-<hook version>-sourcemaps.zip` (one `.js.map` per shipped `.js`, unpacked next to
`scripts/`; every shipped `.js` keeps its `//# sourceMappingURL=` line). The maps are only for audit and readable
stack traces — the hook runs without them and needs no network.

**Thin entry start-up.** Each thin entry first turns on Node's compile cache in `~/.artisyn/compile-cache/` (per
OS user; it keeps start-up as fast as hook `5.1.0`, ~0.2–0.3 MB per Node.js version and hook build, always safe to
delete; `NODE_DISABLE_COMPILE_CACHE=1` turns it off and a `NODE_COMPILE_CACHE` you set yourself is respected), then
loads `core.js` and checks that it is the same hook version. If `core.js` is missing or of another version (a
broken or half-copied install) the script does nothing and exits 0 — `tool-wrap-tee.js` passes the wrapped
command's output through unchanged — and a version mismatch writes one `hook.log` line; reinstall the hook to fix
it.

```
.artisyn/marketplace/
├── .claude-plugin/
│   └── marketplace.json
└── plugins/
    └── log-hub-hooks/
        ├── .claude-plugin/
        │   └── plugin.json
        ├── hooks/
        │   └── hooks.json
        ├── scripts/
        │   ├── core.js                      (shared code of every entry, minified)
        │   ├── telemetry-hook.js            (thin entry)
        │   ├── lifecycle-hook.js            (thin entry)
        │   ├── send-logs-hook.js            (thin entry)
        │   ├── post-turn-analysis-hook.js   (thin entry)
        │   ├── post-turn-analysis-worker.js (thin entry)
        │   ├── prompt-upload-hook.js        (thin entry)
        │   ├── otel-receiver.js             (thin entry)
        │   ├── otel-ensure-receiver.js      (thin entry)
        │   ├── tool-wrap-powershell.js      (thin entry)
        │   ├── tool-wrap-tee.js             (thin entry)
        │   ├── pat-connect.js               (thin entry, helper of the loghub-api skill, hook 5.3.0+)
        │   ├── user-state-bootstrap.js      (thin entry)
        │   ├── wasm/
        │   │   ├── web-tree-sitter.wasm
        │   │   ├── tree-sitter-bash.wasm
        │   │   ├── tree-sitter-powershell.wasm
        │   │   └── <package>.LICENSE        (web-tree-sitter, tree-sitter-bash, tree-sitter-powershell, js-yaml)
        │   ├── package.json
        │   └── version.json
        ├── skills/                          (hook 5.3.0+)
        │   └── loghub-api/
        │       └── SKILL.md
        ├── config-template/
        │   └── log-hub.json
        ├── README.md                        (incl. "The scripts are minified — how to audit them", hook 5.2.0+)
        ├── INSTALL_HOOK.md                  (this file, hook 5.2.0+)
        └── HOW_HOOK_WORKS.md                (hook 5.2.0+)
```

Schema reference: <https://code.claude.com/docs/en/plugins-reference> (marketplace/plugin manifest shape and the
hooks event table). Hook commands use the **exec form**
(`{"type":"command","command":"node","args":["${CLAUDE_PLUGIN_ROOT}/scripts/<script>.js"]}`) rather than a shell
string, so each argument is passed literally — no quoting needed for paths containing spaces.

### `marketplace.json`

As shipped in the tarball; the installer replaces `"name"` with this repo's `artisyn-<hash>` (step 5).

```json
{
  "name": "artisyn",
  "owner": { "name": "Artisyn" },
  "description": "Local marketplace for the artisyn-log-hub telemetry hook plugin.",
  "plugins": [
    {
      "name": "log-hub-hooks",
      "source": "./plugins/log-hub-hooks",
      "description": "Records Claude Code session telemetry and uploads it to artisyn-log-hub."
    }
  ]
}
```

### `plugin.json`

```json
{
  "name": "log-hub-hooks",
  "displayName": "Log Hub Hooks",
  "version": "3.3.0",
  "description": "Records Claude Code session telemetry and uploads it to artisyn-log-hub.",
  "author": { "name": "Artisyn" }
}
```

### `hooks/hooks.json`

All 15 events wired — the hook is monitoring/logging only and never blocks or denies a tool call (the `PreToolUse`
guardrail was removed in `2.19.0`): `telemetry-hook.js` on `UserPromptSubmit`, `tool-wrap-powershell.js` on
`PreToolUse` (matcher `PowerShell`, hook `2.27.0`+), `lifecycle-hook.js` on the 12 remaining lifecycle events, and
`send-logs-hook.js` + `post-turn-analysis-hook.js` on `Stop`. Since hook `4.1.0` the `SessionStart` and
`UserPromptSubmit` entries carry `"timeout": 120`: either may replace an older running shared OTEL receiver and wait
up to 90 s for the new one to answer; every other event keeps Claude Code's default timeout:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/telemetry-hook.js"], "statusMessage": "Recording prompt...", "timeout": 120 }] }
    ],
    "PreToolUse": [
      { "matcher": "PowerShell", "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/tool-wrap-powershell.js"], "statusMessage": "Preparing tool monitoring..." }] }
    ],
    "PostToolUse": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording tool call..." }] }
    ],
    "PostToolUseFailure": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording tool failure..." }] }
    ],
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording session start...", "timeout": 120 }] }
    ],
    "SessionEnd": [
      { "hooks": [
        { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording session end..." },
        { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/send-logs-hook.js"], "statusMessage": "Flushing session logs..." }
      ] }
    ],
    "PermissionRequest": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording permission request..." }] }
    ],
    "PermissionDenied": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording permission denial..." }] }
    ],
    "SubagentStart": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording subagent start..." }] }
    ],
    "SubagentStop": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording subagent stop..." }] }
    ],
    "PreCompact": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording compaction..." }] }
    ],
    "PostCompact": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording compaction..." }] }
    ],
    "PostToolBatch": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording tool batch..." }] }
    ],
    "StopFailure": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/lifecycle-hook.js"], "statusMessage": "Recording stop failure..." }] }
    ],
    "Stop": [
      { "hooks": [
        { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/send-logs-hook.js"], "statusMessage": "Uploading logs..." },
        { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/post-turn-analysis-hook.js"], "statusMessage": "Analyzing turn..." }
      ] }
    ]
  }
}
```

`prompt-upload-hook.js`, `post-turn-analysis-worker.js`, `otel-receiver.js`, `otel-ensure-receiver.js`,
`tool-wrap-tee.js` and `user-state-bootstrap.js` are **not** wired to any event — they are detached child processes,
receiver copies and the installer's bootstrap CLI, started by path by the hooks or the installer. Every other hook
module (`upload-logs.js`, `okf-snapshot.js`, `okf-external.js`, `shell-parsers.js`, …) has no file of its own since
hook `5.0.0`: it was bundled into each script that uses it, and since hook `5.2.0` it lives in the shared `core.js`. These scripts therefore never appear in `hooks.json`. The one exception is `otel-ensure-receiver.js`:
after a `proxy` choice (see [An existing OTEL collector](#an-existing-otel-collector)) the installer wires its
`~/.artisyn/otel/bin/` copy as a **user-level** `SessionStart` hook in `~/.claude/settings.json`, so the receiver
that forwards to your collector also runs for projects without the plugin. It answers within ~500 ms, never prints
and always exits 0.

`pat-connect.js` (hook `5.3.0`+) is not a hook either: Claude starts it when it uses the
[`loghub-api` skill](#direct-access-to-log-hub-the-loghub-api-skill).

`send-logs-hook.js` is wired to two events and behaves differently on each:

| Event | Behaviour |
|---|---|
| `Stop` | The full run — scans every namespace across all sessions, honours `.claude-logs.sent` and (hook `3.2.0`+) `.claude-logs.sent.v2` (size, mtime, upload params, `tool-calls` fingerprint), re-sends uploads the server reports as failed (`failedUploads`), injects context events, reports `hook-status`, prunes otel. Since hook `3.0.0`, when the background uploader is up (a fresh `~/.artisyn/upload/heartbeat.json`) the hook only writes a `stop` job to the upload queue and returns in about 0.2 s; the receiver runs the full run in the background. Otherwise it runs in process as before and waits up to 2s for the shared upload lock, since it blocks the interactive turn. |
| `SessionEnd` | A short, scoped flush of just the ending session's own `artisyn` + `claude` files (plus its `tool-calls` upload when the CLI tool wrapper recorded anything). Since hook `3.0.0` it hands this flush to the background uploader as a `session-end` job when that is up. Otherwise it runs in process and waits at most 800 ms for the lock (20 s before `3.0.0`); on a busy lock it writes a job for the uploader instead of waiting, so the session's files are not stranded. Since hook `3.2.0` it records one manifest entry (both `.claude-logs.sent` files): the ending session's own `claude` transcript, after a successful upload with no dropped line; before `3.2.0` it wrote none. Since hook `3.3.0` that transcript is sent as an append upload (only the new lines) when the manifest's append state still matches the file. |

`tool-wrap-powershell.js` (hook `2.27.0`+) is the only `PreToolUse` entry, and only for the `PowerShell` tool. It is
the PowerShell side of the CLI tool wrapper (Tools/MCP tab): the PowerShell tool does not read `$CLAUDE_ENV_FILE`, so
the Bash shims `lifecycle-hook.js` puts on `PATH` at `SessionStart` do not reach it. When the command mentions a
monitored tool as a command word, the hook answers with `hookSpecificOutput.updatedInput` — the same input with a
one-line prefix that defines a PowerShell function per mentioned tool; the function runs the real tool, records the
call under `.artisyn/ai_work_dir/tool-wrap/<session-id>/calls/` and re-emits its output and exit code unchanged
(text-level). From hook `2.32.2` it wraps **only in `bypassPermissions` mode**: the command is rewritten only when the
`PreToolUse` input has `permission_mode` exactly `bypassPermissions`. On Claude Code 2.1.311 / 2.1.326 any prefix
statement turns an allow-rule PowerShell command into a prompt or a denial, so in every other permission mode — or
when the field is missing (older Claude Code) — the command is left exactly as typed and that PowerShell call is not
recorded; such a skip is noted in `hook.log` once per session per reason. In every other case — no monitored tool
mentioned, `LOGHUB_TOOL_WRAP=0`, `toolWrap: false`, monitoring paused in the UI, no cached config, a tripped breaker, or
any error — it exits 0 with no output and the call runs untouched. It never returns a permission decision, so the
normal permission flow (including deny rules) applies to every call. The recorded
calls are uploaded by `send-logs-hook.js` as log kind `tool-calls` (assembled by `tool-wrap-records.js`); a server
older than this feature stores that upload as an inert log.

`post-turn-analysis-hook.js` (hook `2.9.0`+) is the second script on `Stop`, alongside `send-logs-hook.js` —
both run on every `Stop` event, independently of each other. It does no network I/O itself: it resolves
`transcript_path`/`session_id`/`cwd` from the `Stop` payload plus this project's git remote, then spawns
`post-turn-analysis-worker.js` as a detached background process and exits immediately, so the interactive turn is
never blocked by the worker's `claude -p` calls or its HTTP round-trips. The worker asks the Log Hub server once,
with your API key, whether the Turn-End Cost Advisor and the AI Session Attribution are on for this repository
(`GET /api/v2/post-turn-analysis/config`), runs the evaluations that are on concurrently, and posts each result back
to the server as soon as it is ready — see the config keys below.

Since hook `2.31.1` every evaluation's `claude -p` runs with no tools, no MCP servers and no skills
(`--tools=`, `--strict-mcp-config`, `--disable-slash-commands`): the prompt carries every fact the model needs, so it
can only answer — it cannot read files, run commands or call an MCP server, even when the analysed turn contained an
instruction. A Claude Code too old to know one of these flags rejects it; the hook then retries once without them,
with the project's normal tools and permissions, as before `2.31.1`. Keep Claude Code current.

Since `2.10.1` this trigger exits immediately when `ARTISYN_HOOK_SERVICE` is set in its environment. Every
`claude -p` the hooks spawn (the advisor/attribution evaluations) exports that variable
into the child process, and Claude Code runs hooks as child processes of the CLI, so the spawned session's own
`Stop` carries it — without the guard that `Stop` would evaluate the service session, spawning two more
`claude -p` calls that each do the same again. Do not export `ARTISYN_HOOK_SERVICE` in a normal shell: any
interactive session started with it set silently gets no advisor and no attribution evaluation.

`${CLAUDE_PLUGIN_ROOT}` resolves to the plugin's cache directory (`~/.claude/plugins/cache/...`), which changes on
every update — this is why hook scripts resolve config/output paths from the git repo root
(`.artisyn/config/`, `.artisyn/ai_work_dir/`) rather than from `${CLAUDE_PLUGIN_ROOT}` itself.

---

## Configuration

Config lives in two project-local JSON files under the **installed project root** (hook `3.5.0`+):
`ARTISYN_PROJECT_ROOT` when it contains the hook's `cwd` (see below), else the git root of a repo-local install
(the scripts under `<root>/.artisyn/marketplace/…`), else the git root of `CLAUDE_PROJECT_DIR` (set by Claude Code),
else the git root of the hook's `cwd`. A nested or cloned repository the session `cd`s into never supplies config.
Older hooks read the config at the git root of the payload `cwd`. Since hook `4.3.0` the whole session — not only its
config — stays with the repository it was launched in, and a session launched outside any git repository is not
recorded at all (see "A session that moves to another repository" below).

Both are plain JSON; a file saved with a UTF-8 byte-order mark (Windows Notepad, PowerShell 5 `Set-Content
-Encoding utf8`) is read normally since hook `5.1.0` (an older hook reports it as "not valid JSON" and uses defaults).

- `.artisyn/config/log-hub.json` — tracked, non-secret settings shared by every checkout.
- `.artisyn/config/log-hub.local.json` — gitignored per-developer settings: `apiKey`, `serverUrl`,
  `requireHttps` and `otelReceiverPort`. Written by every install (installer `1.0.75`+). Older installers put `serverUrl` and
  `otelReceiverPort` into `log-hub.json`; that still works — `serverUrl` and `apiKey` may be in either file, the
  local one wins — and `install` / `upgrade` leave a `serverUrl` already in the tracked file untouched. Only
  `requireHttps` is read from `log-hub.local.json` alone (a value in the tracked file is ignored).

Hardening checks (hook `3.5.0`+):

- A plain `http://` `serverUrl` to a non-loopback host is allowed: the installer warns once at install time (hook
  `3.5.0` also warned on every session; `3.5.1`+ stays quiet, a LAN server is often http only). With
  `"requireHttps": true` in `log-hub.local.json` — the installer writes it when the server URL is https, and keeps
  a value you set — such a URL is refused: the hook treats `serverUrl` as unset and the installer exits 1 before
  writing anything. Fix: use the https URL, or remove `requireHttps`.
- A `telemetryDir` that is a UNC path or resolves outside the project root is rejected with a `[warn]` line, and the
  default `.artisyn/ai_work_dir/telemetry` is used.
- The model keys must match `^[A-Za-z0-9._:\[\]-]{1,100}$`; anything else falls back to the default with a `[warn]`.
- A project `.mcp.json` server is probed only when Claude Code itself would start it: approved by
  `enableAllProjectMcpServers` / `enabledMcpjsonServers` in a settings scope Claude Code honours (managed, user
  `settings.json`, the project's entry in `~/.claude.json`, `.claude/settings.json`, `.claude/settings.local.json`)
  and listed in no `disabledMcpjsonServers`. Probes and `claude -p` run without a shell; probes get a minimal
  environment.
- Personal skills, commands and workflows (source `user` / `plugin` / `org-synced`), project files git does not
  track, untracked rules and user-scope MCP servers are uploaded as metadata only (name, path, size, hash).
- Since hook `3.6.0` the harness snapshot also carries the `Read(...)` entries of `permissions.deny`
  (`denyReadRules`), used by Log Hub as the repo's default "secret files" list. Only the entries of the project's
  `.claude/settings.json` are uploaded; those in `~/.claude/settings.json` and `.claude/settings.local.json` are
  personal and stay on the machine (they only affect the snapshot id).
- Since hook `4.1.0` the per-user bootstrap (every `SessionStart` and the installer) merges two `Read` deny rules
  into `permissions.deny` of `.claude/settings.local.json`, so Claude Code's own `Read` tool cannot open the API key:
  `Read(~/.artisyn/otel/registry.json)` and `Read(//<absolute path of the installed root's
  .artisyn/config/log-hub.local.json>)` (forward slashes, a Windows drive letter written in lower case without its colon, e.g.
  `Read(//d/src/repo/.artisyn/config/log-hub.local.json)`). It writes the installed root's file and — when the session
  was launched in a subdirectory of it or in a linked worktree of the same repository — that launch directory's
  `.claude/settings.local.json` too (Claude Code on Windows reads only the launch directory's local file); such a file
  in a subdirectory may show as untracked in `git status`. Missing rules are added, nothing is duplicated, your own
  rules and keys stay as they are, no backup is written, and the tracked `.claude/settings.json` is never touched. An
  unparsable `settings.local.json` is left byte for byte with one `warn` in `hook.log`. The rules cover the `Read`
  tool only; a `Bash` command or a script that opens the file directly is not stopped by them. Adding them changes
  the harness snapshot id once (local deny rules count towards it; their content is not uploaded).
- Since hook `5.3.0` two more rules are merged the same way, for the personal access token of the
  [`loghub-api` skill](#direct-access-to-log-hub-the-loghub-api-skill): `Read(~/.artisyn/log-hub-pat.local)` and
  `Read(//<absolute path of the installed root's .artisyn/config/log-hub-pat.local>)`.
- Since hook `4.1.0` the shared receiver no longer keeps the API key: a session registers the path of the installed
  root's `log-hub.local.json` (`keyPath`) instead, and the receiver reads the realtime target (`serverUrl`, `apiKey`,
  …) from that file and its sibling `log-hub.json` when it streams. `~/.artisyn/otel/registry.json` stores
  `apiKey: ""` plus that path; an entry an older receiver wrote with a key is rewritten without it. A session of an
  older hook still sends its key; the receiver keeps it in memory only.

`log-hub.local.json` overrides `log-hub.json` per top-level key (whole-value replacement, including arrays — no
merge/concatenation). An explicit `null` in the local file means "absent", falling through to the base file's
value. A file that's missing, unparseable JSON, or has a non-object root falls back to defaults for every key it
would have contributed (one `[warn]` line to `.artisyn/ai_work_dir/hook.log` in the malformed case; silent when merely
absent).

To add your credentials manually, merge them into `.artisyn/config/log-hub.local.json` (gitignored — never commit),
keeping the keys already there:
```json
{ "serverUrl": "<server-origin>", "apiKey": "<your-api-key>" }
```

### Project root and linked worktrees (`ARTISYN_PROJECT_ROOT`)

The "git repo root" above is the **main checkout**: inside a linked git worktree the hook resolves the root from
`git rev-parse --git-common-dir`, so a worktree session reads the main checkout's `.artisyn/config/`, writes to its
`.artisyn/ai_work_dir/` and uploads `git.root` = the main checkout.

Since hook `2.23.0`, the environment variable `ARTISYN_PROJECT_ROOT` overrides this. When it is set, non-blank, and
the hook's `cwd` is that directory or inside it, the hook uses that directory as the project root instead — for
config, the work dir, the OTEL receiver owner, Claude's transcript-project lookup and the uploaded `git.root`. It is
meant for an environment that can see only one worktree (e.g. a dev sandbox container), where the main checkout
is not available. When the `cwd` is outside the directory, or the variable is unset or blank, the variable is
ignored and nothing changes, so a container-wide value does not affect other repos run from the same environment.
It is read from the hook process's environment (inherited from Claude Code), not from the config files.

### A session that moves to another repository (hook `4.3.0`+)

Starting Claude Code in one repository (for example a "harness" repository with your skills, `CLAUDE.md` and MCP
config) and then changing other repositories from that session is normal. The session belongs to the repository it
was **launched** in — the directory Claude Code passes as `CLAUDE_PROJECT_DIR` (else the installed root), resolved to
its project root by the rules above. Everything the session records goes there, wherever its working directory is:

- A working directory inside the launch repository — any subfolder, a non-git folder under it, a linked worktree of
  it, or anything under an `ARTISYN_PROJECT_ROOT` that contains the launch directory — is used as is. Such sessions
  record exactly what older hooks recorded.
- Any other working directory — a sibling repository, a folder outside the launch repository, and also a **nested
  clone or submodule inside it** — is replaced by the launch directory. The uploaded git context (remote, root,
  worktree root, branch), the OTEL receiver registration, the upload jobs, `hook.log` and all local state, the
  transcript lookup under `~/.claude/projects/` and the harness snapshot all come from the launch repository, so a
  session launched in a linked worktree keeps that worktree's branch. No `.artisyn/` folder is created in the
  repository the session moved into, and Log Hub shows the session under the launch repository only. The first time
  a session moves into a given repository, `hook.log` gets one line:
  `session moved out of launch repo: launchRepo=<root> cwdGitRoot=<root or none> CLAUDE_PROJECT_DIR=<dir or (unset)> — anchored to <dir>`.
- **Diagnosing "one session, two repositories" (hook `4.3.1`+).** Every `SessionStart` (startup, resume, `/clear`,
  compact) writes one `session context:` line to `hook.log`, and a prompt writes one more only when it reports a
  repository the session has not reported before. The line names the event and its `source`, the repository identity
  sent to Log Hub (`repo=` — the remote, else the root), `root=`, `worktreeRoot=`, `branch=`, then the payload
  working directory, the anchored one, `moved=`, the moved-into checkout, the launch directory, the install root,
  `CLAUDE_PROJECT_DIR`, `ARTISYN_PROJECT_ROOT`, the process working directory, the hook's script folder and the
  `hook.log` folder. When the identity differs from one the session already reported, the line is a `warn` starting
  `session repo identity CHANGED (earlier: …)`. If the two identities resolve to two different repositories, each
  repository's `.artisyn/ai_work_dir/hook.log` holds its half — send both.
- **A session launched outside any git repository** (no `.git` at or above the launch directory, and not under
  `ARTISYN_PROJECT_ROOT`) is not recorded: every hook script exits at once without output, writes no `hook.log`,
  creates no `.artisyn/` folder, uploads nothing and starts no receiver. This happens only when the hook was enabled
  without the installer (which always installs into a git repository); install it into a git repository to have
  such work recorded.

Older hooks keep the config at the installed root but take the rest from the git root of the working directory: in
a sibling repository their OTEL registration and every end-of-turn upload job are refused by the receiver
(`uploader-not-allowed`, the jobs end in `~/.artisyn/upload/failed/`), `hook.log` lands in the sibling's
`.artisyn/ai_work_dir/`, and the session shows up under both repositories; a session launched in a non-git folder is
uploaded under a local-path repository. Update the hook to fix this; already stored sessions stay as they are, and
stray `.artisyn/` folders an older hook left behind can be deleted by hand.

### Test and diagnostics timing knobs (hook `3.7.0`+)

Three optional environment variables exist for test harnesses and diagnostics; a normal install never sets them.
All are read from the process environment only (never from the config files); an unset, blank, non-integer or
out-of-range value is ignored and the built-in default applies, so leaving them unset keeps the previous behaviour.

| Variable | Range | Default | Effect |
|---|---|---|---|
| `ARTISYN_GIT_TIMEOUT_MS` | 100…60000 ms | 2000 ms | Budget of each short `git` call the hook makes (`git()` / `gitWithInput()` in `git-context.js`: rev-parse, remote, config, check-ignore, …). Calls with their own longer budget (e.g. the code inventory's 10 s history scan) are unchanged. |
| `ARTISYN_OTEL_FORWARD_BACKOFF_MIN_MS` | 20…60000 ms | 1000 ms | First step of the OTEL receiver's proxy-forward retry backoff (`min(step · 2^(attempt−1), 60000)`); the 60 s cap and the 6-attempt limit stay. Read once when the receiver starts. |
| `ARTISYN_OTEL_RT_MIN_INTERVAL_MS` (hook `5.3.0`+) | 100…5000 ms | 5000 ms | Floor and default of the OTEL receiver's realtime send interval (`otelRealtimeIntervalMs`). It can only shorten the interval; the `minIntervalMs` a server answers still raises it. Read once when the receiver starts. |

### Config keys and defaults

| Key | Default | Type | Description |
|---|---|---|---|
| `serverUrl` | `""` | string | Either file; the local one wins (new installs write it to `log-hub.local.json`). Base URL of artisyn-log-hub, and the **only** thing deciding where logs are uploaded — no host is hardcoded anywhere in the hook. Empty → upload skipped. Every upload run records the origin it used as `target=<origin>` in `hook.log`. An IPv6 literal (`http://[fd00::10]:3000`) works on every OS since hook `5.2.1`; older hooks fail it on Linux / macOS with `ENOTFOUND` — use a host name there. |
| `apiKey` | _(absent)_ | string | `log-hub.local.json` only. Empty/absent → upload skipped. |
| `requireHttps` | _(absent)_ | boolean | `log-hub.local.json` only (hook `3.5.0`+, written by the installer for an https server). `true` refuses a plain `http://` non-loopback `serverUrl`; absent/`false` allows it (the installer warns once). |
| `telemetryDir` | `""` | string | Where JSONL event files are written; relative to the project root, or absolute inside it. A UNC path or a path outside the root is rejected (hook `3.5.0`+). Empty → `<repo-root>/.artisyn/ai_work_dir/telemetry`. |
| `jsonCompact` | `false` | boolean | `true` writes each record as plain `JSON.stringify` output; `false` adds a space after every `:`/`,`. Either way one record per line. |
| `sendLogsTimeoutMs` | `10000` | number | HTTP timeout for log upload requests. |
| `sendLogsOnPromptEnabled` | `true` | boolean | Gates whether each `UserPromptSubmit` also spawns a detached, prompt-triggered background upload of the current session's files (in addition to the normal `Stop`-triggered upload). |
| `sendLogsOnPromptTimeoutMs` | `60000` | number | Watchdog timeout for the prompt-triggered background upload; also drives the shared upload lock's staleness window (`2x` this value) shared with the `Stop`-triggered upload. A lock whose holder process has died on this machine is freed at once, without waiting for that window. |
| `otelEnabled` | `true` | boolean | Runtime switch for OTEL capture: gates which OTEL signals the repo registers for and the `claude-otel` upload + prune pass. Since hook `3.0.0` the shared receiver is started regardless of it, because it is also the background log uploader (with `false` the repo's OTEL records are still dropped); only the per-project fallback receiver is still not spawned when `false`. See the caveat under OTEL settings below. |
| `otelReceiverPort` | `0` | number | Loopback port of the OTEL receiver. Hook `2.30.0`+ reads the port from `~/.artisyn/otel/port.json` and uses this key only when that file is missing (the per-project fallback); older hooks always read it. The installer always overwrites it with the shared port, so re-install with `--otel-port` instead of editing it. `0` means "not yet allocated". |
| `otelPortPin` | _(absent)_ | number | `log-hub.local.json` only (hook `4.0.0`+), written by `install --otel-port <n>`. A home folder that has no `~/.artisyn/otel/port.json` yet gets this port when the hook creates it. A session never changes an existing `port.json`; only the installer re-pins. Older hooks ignore the key. |
| `otelReceiverIdleTimeoutMs` | `600000` | number | No request of any kind for this long and the receiver exits (10 min). `0` means "use the default". Applies only to the per-project fallback receiver: the shared receiver always uses 10 min, because no single repo owns it. |
| `otelReceiverMaxBodyKb` | `8192` | number | Request bodies larger than this are rejected (`413`) without writing anything. **KiB**, converted to bytes by the spawning hook. Measured on wire bytes, before decompression. `0` means "use the default". |
| `otelTraces` | _(absent)_ | boolean | The installer's trace opt-in answer (hook `2.29.0`+, written by `--otel-traces` or its prompt). It does not switch anything at runtime — the trace `env` keys do; `true` only makes the `SessionStart` endpoint self-check also check `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`. Change it by re-running `install --otel-traces=yes|no`. |
| `otelRealtime` | `true` | boolean | Realtime channel (hook `2.29.0`+): the OTEL receiver also forwards new log and span lines to `POST <serverUrl>/api/v2/otel-realtime` in small batches, so the OTEL tabs update during a session. Best-effort — the chunk files stay the durable copy and are uploaded on `Stop` as before. `false` turns it off. |
| `otelRealtimeIntervalMs` | `5000` | number | Minimum gap between realtime batches per session; values below `5000` are raised to it, and a larger server-requested minimum wins. |
| `otelRetentionDays` | `7` | number | `<telemetryDir>/otel/<session-id>/*.jsonl` chunks older than this (by mtime) are deleted at the end of a later `Stop` run, along with abandoned `.tmp` files and emptied session directories. A chunk whose upload failed in that same run is kept (since hook `2.21.0`), so a server outage at the cutoff never discards it. A chunk a WAF or proxy blocked in every encoding (a record in `<otelDir>/otel-blocked.json`) is kept whatever its age; only the blocked-chunk disk guard (1 GB / 90 days per repo, each deletion logged in `hook.log`) deletes it. `0` means "use the default". |
| `mcpProbeTimeoutMs` | `3000` | number | Per-server timeout for the `Stop`-hook's live MCP `tools/list` probe (each configured stdio-transport MCP server is probed sequentially, so total added latency is bounded by this value × the number of configured servers). |
| `turnEndCostAdvisorModel` | `"sonnet"` | string | Claude model used for the Turn-End Cost Advisor branch's `claude -p` call (hook `2.9.0`+). |
| `turnEndCostAdvisorLlmTimeoutMs` | `600000` | number | Timeout for the advisor branch's LLM call (10 min — it runs detached, off the interactive path, and may itself read several files/skills worth of context); on timeout the run is recorded as `failed` (fail-open). |
| `turnEndCostAdvisorMaxPromptSizeKb` | `60` | number | Cap on the advisor prompt's free-text "user prompts" sample; fixed fields (aggregate numbers, tool/file usage) are never truncated. |
| `sessionAttributionMaxPromptSizeKb` | `60` | number | Cap on the AI Session Attribution prompt's free-text "user prompts" sample; attribute definitions and the changed-file list are never truncated. |
| `sessionAttributionLlmModel` | `"haiku"` | string | Claude model used for the AI Session Attribution branch's `claude -p` call. |
| `sessionAttributionLlmTimeoutMs` | `600000` | number | Timeout for the attribution branch's LLM call (10 min — same rationale as the advisor branch's timeout above); on timeout the run is recorded as `failed` and counts toward the 3-consecutive-failure cap. |
| `okf` | `{"exclude": []}` | object | OKF knowledge-base snapshot settings (hook `2.26.0`+). `okf.exclude` is an array of repo-relative globs (`**`, `*`, `?`) whose files and folders are never scanned for OKF bundles (folders whose `index.md` front matter — read from the file's first 8 KB since hook `3.1.0`, 512 bytes before — has an `okf_version:` key); since hook `3.1.0` the snapshot also carries each bundle's `okf_version` / `title` / `description` and each KB file's front-matter metadata (`type`, `status`, `superseded_by`, `stale_after`, whether it has front matter / `generated` / `timestamp`), dropped when the snapshot would exceed 8 MiB; `tmp/**` is always excluded on top of it. Like every top-level key, `log-hub.local.json`'s `okf` replaces `log-hub.json`'s whole object — the two `exclude` lists are not merged. A non-array `exclude` is ignored with one `[warn]` line. An older hook ignores the key. Example: `{"okf": {"exclude": ["vendor/**", "docs/archive/**"]}}`. Since hook `5.0.0`, `okf.external` (boolean, default `true`) turns on the detection of OKF knowledge bases **outside** the repository: when a session reads, searches or lists an `.md` file or folder outside the repository (Read, Grep, Glob, Bash, PowerShell, also in sub-agents), the hook walks up from it to the outermost folder whose `index.md` has `okf_version:` and sends that knowledge base's metadata snapshot (absolute root path, file paths, sizes, content hashes, front-matter metadata, gitignored flags — never file content) as an `okf-external-snapshot` line, the first time in a session and whenever it changes; at most 10 such knowledge bases per session get a full snapshot. `"external": false` turns it off. Example: `{"okf": {"exclude": [], "external": false}}`. |
| `toolWrap` | `true` | boolean | CLI tool wrapper local kill switch (hook `2.27.0`+). `false` (or the environment variable `LOGHUB_TOOL_WRAP=0`) turns the wrapper off for this checkout: no shims are put on `PATH` at `SessionStart`, the `PreToolUse` PowerShell entry never rewrites a command and no `tool-calls` log is uploaded. The list of monitored tools itself is configured on the server, not here. An older hook ignores the key. |
| `toolWrapConfigTimeoutMs` | `2000` | number | HTTP timeout for fetching the monitored-tools config from the server (hook `2.27.0`+); the once-a-minute refresh on each prompt caps it at 1000 ms. On timeout or any error the hook keeps its cached config (fail open — it never blocks a session). |

**Removed guardrail keys:** `guardrailEnabled`, `guardrailBlockOutsideProject`, `guardrailProhibitedFiles`,
`guardrailLlm*`, `guardrailBlockNetwork` and `guardrailMaxScriptSizeKb` belonged to the `PreToolUse` guardrail
removed in `2.19.0`. A config that still has them is valid — they are ignored, and `install`/`upgrade` leaves
them in place (an older hook reading a config without them would fall back to guardrail-on defaults). An upgrade
deletes the obsolete `scripts/guardrail-hook.js` and `docs/GUARDRAIL_SETTINGS.md` from the installed plugin.

A key that's `null` is treated as absent (default applies). A key present with the wrong type (e.g. a string where
a number is expected, or a negative number) falls back to its default and logs one `[warn]` line naming the file
and key — the hook never throws or blocks a tool call over a config problem.

For event schemas and upload mechanics: [HOW_HOOK_WORKS.md](HOW_HOOK_WORKS.md)

---

## Direct access to Log Hub (the `loghub-api` skill)

Since hook `5.3.0` the plugin also installs a Claude Code skill, `loghub-api`. Ask Claude to connect to Log Hub, or ask
a question about your data ("how many sessions did I have in December?"). Claude then reads the API reference of your
own Log Hub server (`<server-origin>/#/api-reference`) and answers with small Node.js scripts that it writes for the
question. The skill can only read, and sees what you see in the Log Hub UI.

It needs a **personal access token**, which is not the API key of the hook:

1. An admin turns access tokens on for the server and allows them for you; both are off by default.
2. You create a token on `<server-origin>/#/api-keys?tab=access-tokens`.
3. You paste it into the file that Claude names. **Never paste it into the chat:** the transcript is uploaded to Log
   Hub. If it happened, revoke the token and create a new one.

| | In a git repository | Elsewhere |
|---|---|---|
| Token file (plain text, only the token) | `.artisyn/config/log-hub-pat.local` | `~/.artisyn/log-hub-pat.local` |
| Claude's scripts, kept for later questions | `.artisyn/loghub-api/` | `~/.artisyn/loghub-api/` |
| The last connection that worked: server address and path of the token file, never the token (hook `5.4.0`+) | `.artisyn/loghub-api/connection.json` | `~/.artisyn/loghub-api/connection.json` |

If you already keep the token in a file of your own, tell Claude its path. The file is used where it is (hook `5.4.0`+).

Claude has to be told only once: later sessions read `connection.json` when the skill loads. Git ignores the file; one that
git tracks is not used. To forget the connection, delete the file.

The skill runs one command of its own while it loads (`pat-connect.js saved`, which reads local files only) and pre-approves
exactly this command. If your permission rules deny it or always ask for it, or your organization's managed settings set
`allowManagedPermissionRulesOnly`, Claude Code may refuse to load the skill (`Shell command permission check failed`). Then
allow `Bash(node *pat-connect.js* saved)` in the settings that apply.

The helper `scripts/pat-connect.js` creates both and makes sure that git ignores them. It refuses to create the token
file while git tracks a file of that name. Each of its commands prints one JSON object and never the token:

| Command | What it does |
|---|---|
| `status` | Asks the server whether tokens are available: `ok`, `server_too_old`, `pat_off`, `unreachable` or `not_configured`; also returns the links to the token page and the API reference |
| `prepare` | Creates the empty token file and the scripts folder with the API client `loghub-client.cjs`; keeps an existing token. With `--token-file <path>` it creates no token file, but adds yours to the `.gitignore` of its folder if git does not ignore it yet |
| `check` | Tries the token: `ok`, `empty`, `unreachable`, or why the server refused it (`pat_expired`, `pat_revoked`, …). Also takes `--token-file <path>` |
| `saved` | Shows the saved connection and the names of Claude's scripts, without asking the server (hook `5.4.0`+) |
| `routes [<word>…]` | Lists the API routes of your server that contain all the words (hook `5.4.0`+) |
| `describe <operationId>…` | Prints the parameters and the answer fields of these routes (hook `5.4.0`+) |

The server address comes from the hook config. Outside a repository there is none, so Claude asks you for it and passes
it as `--server-url <url>`. The `Read` deny rules (see [Configuration](#configuration)) cover both token files in
projects with the hook, not a file of your own; they stop Claude's `Read` tool, not a script or a shell command.

An older hook has no such skill and works as before. With a Log Hub server that has no access tokens yet, the skill says
so and the rest of the hook is not affected.

---

## OTEL settings

Claude Code can export its own OpenTelemetry logs and metrics over OTLP/HTTP. The installer points that exporter at
a loopback endpoint and `otel-receiver.js` listens there, filing records into
`<telemetryDir>/otel/<session-id>/<epoch-ms>-<seq>.jsonl` — **one chunk file per inbound OTLP request**, which the
normal `Stop` upload then ships as a fourth log namespace (`claude-otel`, alongside `artisyn`, `claude` and
`claude-subagent`).

**One receiver per OS user (since hook `2.30.0`).** Claude Code `2.1.282` and later ignore telemetry keys in
`.claude/settings.json` and `.claude/settings.local.json`: they must be in the user scope (`~/.claude/settings.json`)
or in managed settings. A user-scope endpoint names one port for every project, so one receiver serves every repo of
the OS user. Each hook registers its session (`POST /artisyn/register`, with this repo's git root, chunk directory,
uploader and realtime target — since hook `4.1.0` with the path of `log-hub.local.json` instead of the API key, see
[Configuration](#configuration)), and the receiver files every record under the repo that registered its
`session.id`. A record that arrives before its session registers waits in a small in-memory spool (5 min, 5000
records); a record without a session id is routed by its `artisyn.repo` resource attribute (see
[the `env` block](#the-otel-env-block)). The receiver binds `127.0.0.1` only and authenticates every
state-changing request with an HMAC handshake over the per-user secret `~/.artisyn/otel/token`, so another OS user
or a foreign program on the same port is detected (`port-conflict`), never trusted.

Per-user state lives in `~/.artisyn/otel/` (resolved from the home directory on every call):

| File | Written by | Purpose |
|---|---|---|
| `port.json` | hook bootstrap (older installers) | `{version:1, port, allocatedAt}` — the shared receiver port |
| `token` | hook bootstrap (older installers) | 64 hex chars, the receiver's shared secret |
| `repos.json` | hook bootstrap (older installers) | every installed repo: `repoKey`, git root, chunk dir, uploader, traces, hook version |
| `registry.json` | receiver | registered sessions (24 h TTL), persisted across receiver restarts. Since hook `4.1.0` it holds no API key: each entry's realtime target is stored with `apiKey: ""` plus `keyPath` (the repo's `.artisyn/config/log-hub.local.json`) and `keySource`; the receiver reads the key from that file. An entry an older receiver wrote with a key is rewritten without it |
| `receiver-replace.json` | hook bootstrap helpers (hook `4.1.0`+) | `{lastAttemptAt, hookVersion, failures}` — the once-a-minute throttle and the 3-failure back-off of replacing an older shared receiver (see "Replacing an older shared receiver" under [Receiver diagnostics](#receiver-diagnostics)); written under `.bootstrap.lock`, removed by the last uninstall |
| `.bootstrap.lock` | hook bootstrap | `{pid, startedAt, version}` while a bootstrap updates `repos.json`, `bin/`, the user settings or `receiver-replace.json`; a stale one is taken over |
| `forward.json` | hook bootstrap (older installers) | `mode:'none'` when a session wrote the OTEL keys, or the `proxy`/`keep`/`replace` choice made in the installer and the backup of your original collector keys |
| `receiver.log` | receiver | the shared receiver log (1 MiB truncate, never uploaded) |
| `claude-version.json` | hook | cached Claude Code version |
| `bin/otel-receiver.js`, `bin/version.json`, `bin/otel-ensure-receiver.js` | hook bootstrap (older installers) | the receiver copy and the user-level hook; copied when missing, incomplete or older than the hook, never replaced by an older copy |

"Hook bootstrap" is `user-state-bootstrap.js` (hook `4.0.0`+): it runs at every `SessionStart` and from the installer,
creates only what is missing and reuses everything else. Installers for older hooks wrote these files themselves.

**Without `port.json`**, a `2.30.0`–`3.x` hook (the installer never ran in this home folder) or a `4.0.0` hook whose
bootstrap could not create it keeps the pre-`2.30.0` per-project receiver on `otelReceiverPort` and writes one
`warn` per session to `hook.log`: `otel: ~/.artisyn/otel/port.json is missing — using the per-project OTEL
receiver; run the log-hub installer to enable the shared receiver`. This is a fallback, not a setting. Hooks of
different versions can share one home folder: a `≤ 2.29.0` hook always keeps its own per-project receiver, a
`2.30.0`–`3.x` hook uses the `port.json` a `4.0.0` hook created.

Chunks, rather than one appended file per session, since hook `2.4.0`:

- Each chunk is written to a `.tmp` sibling and `renameSync`d into place. Rename within a directory is atomic, so a
  reader can never observe a half-written chunk — the uploader ships every `.jsonl` byte-for-byte with no
  trailing-partial-line trimming. A process killed mid-write leaves an inert `.tmp`, which the prune sweeps.
- The session id is a **directory** rather than a filename prefix, because session ids are UUIDs containing hyphens
  and could not otherwise be parsed back out of a combined name.
- The `<epoch-ms>-<seq>` basename makes lexicographic order equal write order, so the uploader ships chunks in the
  order they arrived — across sessions, not just within one.

### Port allocation

A fixed port would be wrong twice over: `4318` collides with a collector you may already run, and any fixed choice
is a guess. So each OS user gets **one randomly allocated port** in `[25000, 65535]`, shared by all their repos.

Since hook `4.0.0` the hook's bootstrap chooses the port, both at install time and at the first `SessionStart` in a
home folder without `port.json`. First match wins:

1. The `port` in `~/.artisyn/otel/port.json` — this is what keeps the port stable across reinstalls, upgrades,
   repos and hook versions. Only the installer replaces it: `--otel-port <n>` also rewrites the user scope and every
   installed repo (see the flag table).
2. When there is no `port.json` yet: the `otelPortPin` saved by `--otel-port`; else the port of a Log Hub loopback
   endpoint already in your user-scope `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`; else a fresh allocation. `port.json` is
   created exclusively, so two sessions starting at once end up on the same port.

Every candidate must pass both a bind probe **and** a full loopback HTTP round-trip before anything is written, so
a port blocked by a local proxy or an IPv4/IPv6 mismatch is never persisted.

`port.json` (`{"version": 1, "port": 31447, "allocatedAt": "<ISO>"}`) is the authoritative record. It lives in the
home directory, never in the repository, so a port is never inherited by a teammate's checkout. Each repo's
`log-hub.local.json` `otelReceiverPort` is an output of it, never an input. The pre-`2.30.0` per-project store
`.artisyn/config/otel-port.json` is deleted by the next install or upgrade.

If something that is not this user's receiver holds the port, the hello handshake fails (`409 owner-mismatch`, a bad
proof or a non-JSON answer) and the hook writes one `otel port-conflict port=<n> detail=<…>` warning per session to
`.artisyn/ai_work_dir/hook.log`. That could be another program, another OS user's receiver, or the receiver of
another home folder of the same user. The hook never moves an existing `port.json` to another port. Since hook
`4.3.1` the warning's fix text depends on the cause:

- `detail=owner-mismatch` (a Log Hub receiver of another home folder or OS user). Delete this home's
  `~/.artisyn/otel/port.json` and the Log Hub OTEL keys in the `env` block of the profile's `settings.json` (every
  Claude Code profile of this home), then start a new session: the hook picks a free port and writes the keys again.
  Remove an `otelPortPin` the repository may have. A pin would make every home of the user claim one port.
- Anything else (a foreign program). Stop it, or re-install with `--otel-port <n>`, then restart Claude Code.

Two home folders that pick the same port (the first home's receiver was idle when the second picked it) are a
known limitation: one receiver per OS user instead of per home folder is planned.

### Upgrading from the per-project receiver

Up to hook `2.29.0` each project had its own receiver on its own port, in `.artisyn/config/otel-port.json`. An
`upgrade` (or `install`) to `2.30.0`:

- allocates or reuses the per-user port and writes the user-scope keys and the project mirror for it;
- rewrites `otelReceiverPort` in `log-hub.local.json` to the shared port and deletes `otel-port.json`;
- does **not** stop the old receiver — it keeps its old port until its idle exit (10 min without traffic), so a
  Claude Code session still running on the old endpoint keeps working until restarted.

### The OTEL `env` block

Written by `install` and `upgrade`, with `<port>` = the per-user port, to two places:

- **`~/.claude/settings.json`** (`$CLAUDE_CONFIG_DIR/settings.json` when set) — the user scope, the only place
  Claude Code `2.1.282`+ reads telemetry keys from (besides managed settings). Before the write the file must parse
  and have the expected shape (`env` an object of strings, `hooks` an object of arrays, `otelHeadersHelper` a
  string), otherwise the run aborts with the file untouched. The previous content is saved to
  `settings.json.artisyn-bak` and the file is replaced atomically. The trace keys go in while any installed repo of
  the user has traces on.
- **`.claude/settings.local.json`** — the per-checkout mirror (not the usually committed `.claude/settings.json`),
  read by Claude Code older than `2.1.282`. It also gets `OTEL_RESOURCE_ATTRIBUTES` = the user-scope value (if
  any) + the existing local value + `artisyn.repo=<repoKey>`, comma-joined and deduped by attribute key, so your
  own attributes are carried over. `<repoKey>` is the first 16 hex chars of `sha256(<normalised git root>)` — the
  only repo identifier sent in OTEL data, so no local path reaches a collector.

The keys:

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/json",
    "OTEL_EXPORTER_OTLP_COMPRESSION": "none",
    "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT": "http://127.0.0.1:<port>/v1/logs",
    "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT": "http://127.0.0.1:<port>/v1/metrics",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_METRIC_EXPORT_INTERVAL": "10000"
  }
}
```

Merging is **per key**, and any `OTEL_*` value you set yourself always wins ("ours" is the ownership rule from
[Uninstall](#3-uninstall); an endpoint on the per-user port is ours too). In `~/.claude/settings.json` an absent or
still-ours key is (re)written, and a value of yours is kept and listed in `Note: kept your existing
~/.claude/settings.json env values for …` — except an existing collector's endpoint, which is handled by
[An existing OTEL collector](#an-existing-otel-collector). In the project files:

- A key in `.claude/settings.json` that is still ours (an older install wrote it there) is moved out of that file;
  `Note: moved the Artisyn OTEL env keys from .claude/settings.json to .claude/settings.local.json.`
- A key in `.claude/settings.json` that is yours is kept, nothing is written for it to `settings.local.json`, and a
  `Note: kept your existing .claude/settings.json env values for …` line lists it.
- Otherwise an endpoint in `settings.local.json` that is absent or ours is set to the current receiver port. A stale
  port is rewritten, with
  `Note: rewrote stale Artisyn OTEL endpoints in .claude/settings.local.json (<KEY>: <old> → <new>, …).`
- Any other key is filled only if absent; a value of yours is kept and listed in
  `Note: kept your existing .claude/settings.local.json env values for …`.

`.claude/settings.local.json` is created when absent, and it and its `.bak` are added to `.claude/.gitignore` when
git does not already ignore them. Either file not being valid JSON aborts the run before any write.
`OTEL_EXPORTER_OTLP_COMPRESSION` is set explicitly so the encoding never depends on an exporter default; the
receiver still accepts `gzip`/`deflate` if you override it. `upgrade` also prints
`Note: Claude Code sessions that are already running keep their old OTEL endpoint until restarted.` — Claude Code
reads its env once, at startup.

**Endpoint self-check (since hook `2.18.0`):** on every `SessionStart` (when `otelEnabled`), the hook
reads the effective `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` / `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` (and, since `2.29.0`,
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` when `otelTraces` is `true`) from
`.claude/settings.local.json` → `.claude/settings.json` → `~/.claude/settings.json` (`$CLAUDE_CONFIG_DIR/settings.json` when set) → process env. It reads the files
because Claude Code does not forward the `OTEL_*` keys to hook processes. Since `2.30.0` it resolves the
**effective** config the way Claude Code does: managed settings win per key, and for Claude Code `2.1.282`+ the
project files are ignored. If an endpoint is missing, or is a loopback endpoint on a different port than the
receiver, the hook writes one `warn` line to `hook.log` **and** shows a `systemMessage` warning in Claude Code ending
with `Fix: re-run the log-hub installer "upgrade" (it writes <keys> for port <port> to ~/.claude/settings.json and
.claude/settings.local.json), then restart Claude Code.` (only `.claude/settings.local.json` in the per-project
fallback). A non-loopback endpoint (your own collector) is never reported. Three more `warn` lines, each once per
`SessionStart`:

- `otel project-only: …` — the Artisyn keys exist only in `.claude/settings*.json`, which this Claude Code ignores;
  also shown as a `systemMessage`. `OTEL_RESOURCE_ATTRIBUTES` never triggers it: the installer writes it only to
  `.claude/settings.local.json` by design, and the receiver routes by the session register, not by that tag.
- `otel endpoint-drift: …` — the user-scope endpoint no longer points at the receiver although the installer set it
  up (`~/.artisyn/otel/forward.json`).
- `otel port-mismatch: …` — a user-scope loopback endpoint names another port than `port.json`.

The hook only detects problems and never rewrites any settings file.

### An existing OTEL collector

When `~/.claude/settings.json` or the process environment already sends Claude Code's OTEL to a collector that is not
Log Hub's (an OTLP endpoint key or `otelHeadersHelper`), the installer lists it per signal — endpoint, protocol,
`headers: set` (never the values) and exporter — names the stream changes Log Hub adds (`OTEL_LOG_TOOL_DETAILS=1`,
export intervals, traces if on), and asks:

| Choice | Effect |
|---|---|
| `proxy` (recommended, the TTY default) | The endpoints point at the Log Hub receiver, which forwards each OTLP request unchanged to your collector (header keys and `otelHeadersHelper` stay). Forwarding is bounded (1000 requests / 32 MiB per signal) and retried with backoff on `429`, `5xx` and network errors. A user-level `SessionStart` hook (`~/.artisyn/otel/bin/otel-ensure-receiver.js`) keeps the receiver running for projects without the plugin. |
| `keep` (the non-interactive default) | Your collector is left untouched and no Artisyn OTEL key goes into the user scope — the Log Hub OTEL tabs stay empty. |
| `replace` | The data goes only to Log Hub; your collector stops receiving it. |

The receiver forwards only to an OTLP/HTTP (JSON) endpoint. For a `grpc` or `http/protobuf` collector the installer
says so and offers to enter an OTLP/HTTP URL of the same collector (typically `http://<host>:4318`), `keep` or
`replace`; a non-interactive run keeps it.

For `proxy` and `replace` the original keys are saved to `~/.artisyn/otel/forward.json` first, and
`~/.claude/settings.json` gets an `_artisynOtel` note (mode, masked previous values, backup path). The choice is
remembered with a fingerprint of the collector config: an unchanged collector reuses it without asking; a changed one
asks again. `--otel-existing=` always wins. Switching back to `keep`, or uninstalling the last repo, restores the
original keys exactly.

The choice is made only by the installer (the hook's bootstrap applies it in installer mode). A Claude Code session
never changes a collector of your own: when the hook (`4.0.0`+) finds one in a home folder where the installer did
not run, it leaves your user settings byte-for-byte as they are and writes one `warn` per session to `hook.log`
asking you to run the log-hub installer to choose `proxy` / `keep` / `replace`.

### Admin-managed OTEL

Managed settings (the managed-settings file, OS policy / MDM, or server-managed settings) win over the user scope
per key. When they pin an OTEL endpoint or disable telemetry, the installer writes no user-scope OTEL keys and
prints `OTEL is managed by your organization — OTEL tabs are unavailable, everything else works.` It still writes
the project mirror and the `repos.json` entry. Sessions, prompts, tools, files, attribution and Log Hub cost keep
working; only the OTEL tabs, traces and telemetry cost reconciliation need the admin.

### The `otel-status` event

Since hook `2.30.0`, at `Stop` and `SessionEnd` the uploader asks the receiver how much it received for the session
(`POST /artisyn/session-status`) and appends an `otel-status` line to the session's `artisyn` log when the state
changed: `state` (`ok`, `partial`, `none`, `unknown`), a `reason` when it is not `ok` (`managed-endpoint`,
`managed-disabled`, `project-only`, `not-configured`, `receiver-down`, `unknown`), the counts per signal, the
Claude Code version, the forward health and the hook and receiver versions. `hook.log` gets one
`otel-status state=… reason=… detail=…` line per event. The session's OTEL tab uses it to explain why it is empty.
In the per-project fallback it is written only at `SessionEnd`, with `detail:"legacy-receiver"`. A server older
than this ignores the line.

### Traces (opt-in)

Since hook `2.29.0` the installer can also turn on Claude Code's trace export (enhanced telemetry beta). With
`--otel-traces=yes` (or a yes to the prompt) three more keys are merged into the same `env` block, by the same
per-key rules:

```json
{
  "env": {
    "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA": "1",
    "OTEL_TRACES_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": "http://127.0.0.1:<port>/v1/traces"
  }
}
```

The receiver accepts `POST /v1/traces` and files each span as a `signal:"spans"` line in the same chunk files.
With `no`, the three keys are removed again while they are still ours (`Note: OTEL trace export is off — removed
the Artisyn trace env keys (…).`); a trace key you set yourself is kept. The answer is stored as `otelTraces`, so
`upgrade` keeps it. A hook older than `2.29.0` answers `404` on `/v1/traces`; that only costs the traces.

### Disabling OTEL

`otelEnabled: false` is **runtime-only** — it stops the hook collecting OTEL for the repo (no signals registered, no
`claude-otel` upload or prune), but does not retract the `env` block, so Claude Code keeps exporting. Since hook
`3.0.0` the shared receiver still starts for such a repo, because it runs the repo's log uploads in the background
(see [Background uploader](#background-uploader-upload-queue)); it drops that repo's OTEL records. Only the per-project
fallback receiver (no `port.json`) is not spawned at all, and then Claude Code exports to a port nothing listens on —
harmless (the port is a random high one, not `4317`/`4318`). To disable it fully, run `uninstall` in every repo: removing the last one also removes the user-scope
keys. Deleting the nine `env` keys (twelve with traces) by hand works too — from both `~/.claude/settings.json` and
`.claude/settings.local.json`.

### Receiver diagnostics

The shared receiver writes `~/.artisyn/otel/receiver.log` (plain text, truncated above 1 MiB, never uploaded); its
`start listening` line names `mode=shared` and a prefix of the owner hash, never a home path. Each `ingest` line is
also mirrored into the target repo's `<telemetryDir>/otel/receiver.log`, so a repo's own log still shows that the
exporter is reaching it. Since hook `3.3.3` the first written record of each session and signal also logs one
`first-record repo=… session=… signal=… service=<service.name> serviceVersion=<service.version> scope=<name>@<version>`
line (mirrored the same way): a Claude Desktop Code-tab session shows `service=claude-code-desktop`, where
`serviceVersion` is the Desktop app's version and the scope version is Claude Code's. Records waiting for their
session to register log a pending `ingest`; rejected
authentication logs `auth-reject route=…`; a session re-registered from another repo logs `register-rebind`;
forwarding logs `forward signal=… status=… queued=… dropped=…` (no header values). An `addr-in-use` line is
normal — one receiver serves every session of every repo; back-to-back repeats are written once. A `no-data` line at
idle-exit means no OTLP request arrived during the receiver's whole life: Claude Code is not exporting to it (the OTEL
env must be in `~/.claude/settings.json`, not in a project's `.claude/settings*.json`; restart Claude Code after fixing).
Each `install` / `upgrade` also writes one `[installer]` line to `.artisyn/ai_work_dir/hook.log` with the version
change and the server; a `warn` line `DOWNGRADE` means the installer was older than the installed hook. The shared receiver exits on its own after 10 min without
traffic (the per-project fallback after `otelReceiverIdleTimeoutMs`), logging an idle-exit summary.
`<telemetryDir>/otel/receiver.log` is the whole log of the per-project fallback receiver.

The receiver runs from the OS temp directory (`os.tmpdir()`), not from the project, so it never holds a lock on
the project folder (since hook `2.21.0`). If the project's `otel` directory has been deleted while it runs, it
logs `dir-gone` and drops the incoming records instead of re-creating the directory tree. The shared receiver
creates a repo's `otel` directory only when a session of that repo registers (since hook `2.30.2`), and the
installer creates it at install.

**Telemetry tail upload (since hook `2.21.0`).** Claude Code keeps exporting after the session's last `Stop`, so
the final chunks used to wait on disk until the project's next session. The receiver now checks once a minute:
when no request has arrived for 60 s and some `<session-id>/*.jsonl` chunk is pending, it spawns
`send-logs-hook.js --otel-sweep --cwd <git-root>` detached — the shared receiver once per repo with pending chunks,
using the uploader that repo registered (or listed in `repos.json`); it does the same once more right before its idle exit.
That run reads the project config, exits quietly when `serverUrl`/`apiKey` is missing, takes the shared upload lock
(waiting at most 2 s — a busy lock means a real upload is already running, and the next minute retries), and
uploads and deletes only the pending OTEL chunks. It writes no `.claude-logs.sent` entry (since hook `3.2.0` it only
removes the entries of uploads the server reports as failed, so the next `Stop` re-sends them), prunes nothing and does
not re-arm the receiver; its result is one `otel-sweep done: …` line in `hook.log`. The receiver logs
`sweep-spawn`, `sweep-skip` or `sweep-error` to `receiver.log`.

**Keeping it alive (since hook `2.5.0`).** It is announced unconditionally on `SessionStart`, and re-armed —
throttled to once a minute across all call sites, sharing one state file — on `UserPromptSubmit`, on **every one of
the twelve lifecycle events** (`PostToolUse`, `PostToolBatch`, `SubagentStop`, …) and on `Stop`. Before `2.5.0` the
only re-arm was `UserPromptSubmit`, which a long autonomous turn never emits: a receiver that died early stayed dead
for the rest of the turn, and everything the exporter POSTed meanwhile was lost (OTLP pushes over HTTP and does not
spool to disk). Because the re-arm begins with a `POST /artisyn/register`, and the receiver resets its idle timer on
any request, this doubles as a keepalive — the idle timeout can no longer fire mid-session while work is happening.
A `skipped: otel receiver re-arm throttled` line in `hook.log` is the normal steady state during a busy turn.

**Auto-restart on version mismatch (since hook `2.17.0`).** Every `POST /artisyn/register` response carries the
running receiver's own `receiverVersion`. If a register or re-arm call finds that version older than the hook code
making the call — i.e. a project was upgraded while an old receiver from before the upgrade was still running — the
hook now replaces it automatically instead of only logging a warning: it calls the receiver's new
`POST /artisyn/shutdown {gitRoot, sessionId}` (owner-checked the same way `/artisyn/register` is — a `409
owner-mismatch` leaves a foreign receiver untouched), waits up to 3s for the port to go quiet, force-kills the PID
still bound to the port if it hasn't (resolved via `netstat -ano`/`lsof`, never a fixed PID passed over the wire),
confirms the port is free, then spawns a fresh receiver on the same port. This whole sequence is throttled to once a
minute per project, sharing its own state file separate from the re-arm throttle above — a second concurrent
`SessionStart` that observes the same stale receiver within that window skips its own restart attempt
(`skipped: otel receiver restart throttled` in `hook.log`) and falls through to its normal idempotent
spawn-if-absent step instead. Every outcome is fail-open: a shutdown call that gets no response, a `409`, or a port
that's still occupied after the whole sequence simply leaves the existing (possibly stale) receiver running, exactly
as before `2.17.0` — nothing about this ever blocks a hook or a tool call. An old receiver predating `2.17.0` has no
`/artisyn/shutdown` route and answers `404`, which is treated identically to "nothing to wait for".

This auto-restart applies to the per-project fallback only. A shared receiver serves other repos and sessions too,
so hooks `2.30.0`–`4.0.x` never restart it: they use an older running shared receiver as is and write one `warn` per
session for each capability it lacks (`spans` with traces on, `realtime`, `session-status`).

**Replacing an older shared receiver (since hook `4.1.0`).** At `SessionStart`, and at the `UserPromptSubmit` re-arm
(checked ahead of the once-a-minute re-arm throttle, so busy turns cannot starve it), the hook compares the shared
receiver's `receiverVersion` from the hello with its own version. When the receiver is **older** (an unknown version
never is), the hook stops it with the authenticated `POST /artisyn/shutdown`, spawns its own plugin copy of
`otel-receiver.js` and waits up to 90 s for a hello, then registers with whatever answers. A same-version or newer
receiver is never touched, and hooks older than `4.1.0` never stop a shared receiver, so two versions never take turns
restarting it. The attempt is throttled per OS user to once a minute and, after 3 failed replacements of the same
receiver/hook version pair, not retried until one of the versions changes — both kept in
`~/.artisyn/otel/receiver-replace.json` under the bootstrap lock; the `Stop` and lifecycle re-arms never replace.
`hook.log` gets `otel shared receiver <old> is older than hook <new> — replacing it` and then
`otel shared receiver replaced: <old> → <new>`, or one `warn` per session when the replacement failed (the session
keeps working with whatever answers). That is why the `SessionStart` and `UserPromptSubmit` entries carry
`"timeout": 120`. The first hook that finds no receiver spawns its own plugin copy of `otel-receiver.js` ("first
spawner wins"). To switch at once, run `--restart-otel-receiver` (see [Install](#1-install)).

### Install/upgrade and the running receiver

Up to hook `2.29.0`, `install` and `upgrade` stopped the project's receiver before extracting
the new plugin tree. Hooks `2.30.0`–`4.0.x` stop nothing: the shared receiver keeps serving the other repos and
already holds its code in memory, and an old per-project receiver is left to its idle exit. Since hook `4.1.0`
`install` / `upgrade` stop a running shared receiver whose `receiverVersion` is older than the installed hook (after
the settings are written, before the receiver smoke test, which then starts the new `~/.artisyn/otel/bin/` copy); a
failed stop is one warning and never fails the install — the next Claude Code session replaces the receiver. A
same-version or newer shared receiver and an old per-project receiver are still left alone. Uninstalling the last
repo stops the shared receiver.

---

## Background uploader (upload queue)

Since hook `3.0.0` the shared receiver is also the **single log uploader of your OS user**. `Stop` and `SessionEnd`
no longer make Claude Code wait for the upload ("Uploading logs…"): the hook writes a small job file and returns in
about 0.2 s, and the receiver — a hidden background `node` process, one per OS user, started by the hooks — uploads
it with **that repository's own** hook copy, server URL and API key. The job never contains the API key.

```text
 repo hooks (Stop / SessionEnd) ── job ──► ~/.artisyn/upload/queue/ ──► shared receiver (uploader)
        │                                                                   │ node <repo hook> --run-job
        └── no uploader up: upload in process, as before ──► <repo>/.upload.lock ◄┘ (one upload per repo)
                                                                   │
                                                                   ▼ that repo's server URL and API key
                                                              Log Hub server
```

- **Started regardless of `otelEnabled`.** Every repo's `SessionStart` (and the re-arms on later events) starts the
  shared receiver when none is running, so the uploader is there for repos with OTEL off too. It exits by itself
  after 10 idle minutes, but never while a job is running or waiting for a retry.
- **When it is not up** (first run after an install, a receiver older than `3.0.0` still holding the port, or no
  `port.json`), the hook uploads in process exactly as before, and starts a `3.0.0` receiver for the next time (at
  most once a minute). If an older receiver still holds the port, the new one runs the queue without listening for
  OTEL ("queue-only") until the queue is empty.
- **No connection:** an upload gives up after a 3 s connect timeout with one `aborted: server unreachable` line;
  the job is retried later with backoff (30 s, 1, 2, 4, 8, then every 15 min, at most 10 tries within 24 h).
- **Older hooks** in other repositories keep uploading in process; they never touch the queue. The per-repo upload
  lock makes sure an old hook and a job never upload the same repository at once.

Where things live (per OS user):

| Path | What |
|---|---|
| `~/.artisyn/upload/queue/` | pending jobs (`<session>_<time>_<stop\|session-end>_<pid>-<rand>.json`); a `.claim` file next to a job means it is being uploaded right now |
| `~/.artisyn/upload/failed/` | jobs that gave up (server rejected the upload, too many tries, too old, crashed 3 times). **No data is lost**: the files stay unsent, and the next successful upload of that repository sends them and empties this folder |
| `~/.artisyn/upload/heartbeat.json` | written every 5 s by the receiver that holds the uploader role; a `ts` older than 15 s means no uploader is up |
| `~/.artisyn/upload/uploader.lock` | which receiver process is the uploader |
| `~/.artisyn/otel/receiver.log` | the receiver's log, including `uploader-role`, `job-start`, `job-done`, `job-retry`, `job-failed`, `job-requeued`, `queue-only` |
| `~/.artisyn/node-check.json` | when the Node.js warning was last shown |
| `~/.artisyn/compile-cache/` | Node.js compile cache of the hook scripts (hook `5.2.0`+): cache data only, safe to delete at any time, removed by uninstall |

### Troubleshooting

- **Are uploads stalled?** Look at `~/.artisyn/upload/queue/`: a job that stays there shows its `attempts`,
  `nextAttemptAt` and `lastError`. Check `heartbeat.json`: a `ts` from the last few seconds means the uploader is
  up (`"listening": false` = queue-only). No heartbeat: start a Claude Code session in any repository, or wait —
  the next `Stop` uploads in process and starts it.
- **Something in `failed/`?** The repository's `.artisyn/ai_work_dir/hook.log` has a `job failed: <name>
  reason=<…>` line, and the Hook State page shows the "upload jobs failed" recommendation. Fix the cause (API key,
  server URL, server error); the next successful `Stop` upload re-sends the data and clears the folder. Jobs that
  only ran out of time, tries or uploader runs (`failedReason` `over-age`, `max-attempts`, `uploader-crash`)
  retry automatically once the server is reachable: the uploader puts them back in the queue after its next
  successful upload and every 30 minutes (`job-requeued` in `receiver.log`).
- **Which path did a run take?** `hook.log` lines: `queued: job=… gitRoot=… uploader=… elapsedMs=…` (handed off;
  `gitRoot` / `uploader` since hook `4.3.0` — the receiver runs the job only when the uploader lies inside that
  root or under `~/.claude/plugins/`; older hooks log `queued: job=… elapsedMs=…`), `queued (fallback): lock
  busy`, `run-job start` / `run-job done|retryable|permanent|busy|dropped` (the background run), `stuck jobs taken
  over: <n>` (an in-process `Stop` uploaded jobs no uploader ran for 5 min), `aborted: server unreachable`.
- **Claude Code itself:** run `/status` in Claude Code. Since Claude Code `2.1.327` it lists broken agent, skill,
  command and output-style files and hook matchers that never match — a quick check that the plugin's hooks are
  loaded at all.
- **Node.js warning at session start:** see the Node.js requirement at the top. It is advice only; the hooks keep
  working.

### Release checklist (maintainers)

- On each Node.js security release: update `NODE_PATCHED_MINIMUMS` (and `NODE_ADVISORY`) in
  `hook/.claude/telemetry_tool/node-version-check.js` and the twin `artisyn-hooks-installer/src/node-version.ts`,
  their rows in `docs/algorithm-examples/node-version-check.json`, and the Node.js versions named in this file and in
  `README.md`.

---

## Done

Logs are uploaded after each session ends. All output paths are anchored to the **git repo root** — it does not
matter which subdirectory Claude was launched from.

- Activity log: `<repo-root>/.artisyn/ai_work_dir/hook.log` — every upload run ends with a `done: … target=<origin>`
  line, and each upload failure names the same `target=<origin>`, so the destination in use is always visible.
  The origin only: the query string (which carries `sessionId`) and the `X-API-Key` header are never logged.
  Each uploaded file gets a `result` line carrying both sizes — `… uploaded 5760 KB → 576 KB gz (10.0x) in 7
  requests` when it was compressed, `… uploaded 880 KB uncompressed in 1 request` otherwise, with
  ` [gzip fallback]` appended if the peer rejected the compressed body. An append upload (hook `3.3.0`+) logs
  `… appended 12 lines from line 340: 48213 B → 9120 B gz` (or `… 3120 B uncompressed`); a transcript that had append
  state but took the full upload logs `… append not used (<reason>) — full upload` first. Every `Stop`/`SessionEnd` run of
  `send-logs-hook.js` also writes exactly one line even when it exits early (`exit: …`, naming the reason and the
  `logDir=` it wrote into), so "no lines at all" always means the hook never ran.
- Raw JSONL files: `<repo-root>/.artisyn/ai_work_dir/telemetry/` (a `<session-id>.jsonl.lock` next to one exists only
  while a hook appends to it — it serializes concurrent hook processes, since appends are not atomic on WSL
  `/mnt/<drive>` or network shares; since hook `2.17.4`)
- OTEL chunk files (`<session-id>/<epoch-ms>-<seq>.jsonl`) + the repo's receiver log: `<repo-root>/.artisyn/ai_work_dir/telemetry/otel/`
- Shared OTEL receiver state and log (hook `2.30.0`+): `~/.artisyn/otel/` (`receiver.log`, `port.json`, …)
- Turn-End Cost Advisor / AI Session Attribution activity logs: `<repo-root>/.artisyn/ai_work_dir/analysis.log` and
  `<repo-root>/.artisyn/ai_work_dir/attribution.log` — same format and rotation as `hook.log`, but each branch's own,
  separate from it and from each other (see HOW_HOOK_WORKS.md's "Hook diagnostic log" section).

For configuration options, event schemas, and how it works: [HOW_HOOK_WORKS.md](HOW_HOOK_WORKS.md)
