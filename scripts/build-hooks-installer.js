#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const INSTALLER_DIR = path.join(ROOT, 'artisyn-hooks-installer');
const HOOK_TOOL_DIR = path.join(ROOT, 'hook', '.claude', 'telemetry_tool');
const INSTALL_MD = path.join(ROOT, 'hook', 'INSTALL_HOOK.md');
// Hook 5.0.0+: the plugin ships the esbuild bundles of hook/scripts/build.js, not the sources.
const hookBuild = require(path.join(ROOT, 'hook', 'scripts', 'build.js'));
const HOOK_BUILD_DIR = hookBuild.DEFAULT_OUT_DIR;
// Shared with scripts/release-kit.js (source-maps asset name); dependency-free, copied into the
// Dockerfile hooks-build stage next to this script.
const releaseNames = require('./hook-release-names.js');
const DEFAULT_STATIC_DIR = path.join(ROOT, 'server', 'src', 'public', 'static');

// Output directory for the tarballs and installer-version.json. `npm run build` uses the default;
// the isolated scenario stand (scripts/scenarios/build-stand.mjs) passes `--static-dir <dir>` so
// it never rewrites the dev server's server/src/public/static.
let STATIC_DIR = DEFAULT_STATIC_DIR;
let CLI_TARBALL = path.join(STATIC_DIR, 'artisyn-hooks-installer.tgz');
let HOOKS_TARBALL = path.join(STATIC_DIR, 'hooks.tar.gz');

function setStaticDir(dir) {
  STATIC_DIR = path.resolve(dir);
  CLI_TARBALL = path.join(STATIC_DIR, 'artisyn-hooks-installer.tgz');
  HOOKS_TARBALL = path.join(STATIC_DIR, 'hooks.tar.gz');
}

/**
 * Reads `--static-dir <dir>` (or `--static-dir=<dir>`) from argv. Returns the default
 * server/src/public/static when the flag is absent; throws when it is given without a value.
 */
function parseStaticDirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--static-dir') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error('--static-dir requires a directory argument');
      return path.resolve(value);
    }
    if (arg.startsWith('--static-dir=')) {
      const value = arg.slice('--static-dir='.length);
      if (!value) throw new Error('--static-dir requires a directory argument');
      return path.resolve(value);
    }
  }
  return DEFAULT_STATIC_DIR;
}

// Names are fixed (see requirements.md "Names (decided)"): marketplace `artisyn`, plugin `log-hub-hooks`.
// The archive ships `artisyn`; the installer renames it per repo to `artisyn-<8 hex>` on install.
const MARKETPLACE_NAME = 'artisyn';
const PLUGIN_NAME = 'log-hub-hooks';
const MARKETPLACE_ROOT = '.artisyn/marketplace';
const PLUGIN_ROOT = `${MARKETPLACE_ROOT}/plugins/${PLUGIN_NAME}`;

// Hook version is the source of truth for what gets embedded and served.
// Falls back to the installer package.json version if not present.
function readHookVersion() {
  const versionFile = path.join(HOOK_TOOL_DIR, 'version.json');
  if (fs.existsSync(versionFile)) {
    return JSON.parse(fs.readFileSync(versionFile, 'utf8')).version;
  }
  return JSON.parse(fs.readFileSync(path.join(INSTALLER_DIR, 'package.json'), 'utf8')).version;
}

// `npx <url>` resolves its local exec cache by the *downloaded package's own* name+version, not
// by the request URL — so if a user re-runs an old copy-pasted install/upgrade command (stale
// `?v=` cache-buster and all), npx can silently keep re-executing whatever it last cached for
// that exact name+version, ignoring the freshly-downloaded bytes entirely. `.claude/rules/
// installer.md`'s manual "bump on every artisyn-hooks-installer/ change" rule doesn't cover a
// hook-only content bump (hook/ lives outside that directory), which is exactly how this repo's
// installer version drifted from the hook version for weeks at a time (see git history). Tying
// the installer package's own version to the bundled hook version here closes that gap
// automatically — every hook version bump now also changes the npm-package identity npx keys its
// cache on, so a stale cached extraction can never be served again.
function ensureInstallerVersionTracksHook(
  pkgPath = path.join(INSTALLER_DIR, 'package.json'),
  hookVersion = readHookVersion(),
) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (pkg.bundledHookVersion === hookVersion) {
    return pkg.version; // already tracking this hook version — nothing to bump
  }
  const parts = pkg.version.split('.').map(Number);
  parts[2] = (parts[2] || 0) + 1;
  pkg.version = parts.join('.');
  pkg.bundledHookVersion = hookVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  console.log(`  Bumped artisyn-hooks-installer to v${pkg.version} (tracking bundled hook v${hookVersion})`);
  return pkg.version;
}

// Every script Node starts directly, each shipped as one self-contained esbuild bundle (hook 5.0.0+,
// hook/scripts/build.js → hook/build/). Modules that are only `require`d live inside the bundles and
// are not shipped as files. The name stays HOOK_JS_FILES: together with core.js (hook 5.2.0, the shared
// module table every thin entry requires) these are exactly the `.js` files of the plugin's scripts/
// folder. `assertHookEntriesComplete()` fails the build when a script that is
// started by path is not an entry — it would be missing from every install.
const HOOK_JS_FILES = hookBuild.ENTRY_FILES;

/** `.js` names of the plugin scripts the `hooks.json` commands run. */
function hooksJsonScripts(hooksJson = HOOKS_JSON) {
  const names = new Set();
  for (const groups of Object.values(hooksJson.hooks)) {
    for (const group of groups) {
      for (const hook of group.hooks || []) {
        const m = /\/scripts\/([^/]+\.js)$/.exec(String((hook.args || [])[0] || ''));
        if (m) names.add(m[1]);
      }
    }
  }
  return [...names].sort();
}

/**
 * `.js` names a hook source starts by path: `path.join(__dirname, '<x>.js')`, the
 * `*_SCRIPT = '<x>.js'` constants (receiver, uploader) and the `BIN_FILES` copied to
 * `~/.artisyn/otel/bin/`. Pure over `{ name: text }`.
 */
function scriptsStartedByPath(sources) {
  const names = new Set();
  for (const text of Object.values(sources)) {
    for (const m of text.matchAll(/__dirname,\s*'([a-z0-9-]+\.js)'/g)) names.add(m[1]);
    for (const m of text.matchAll(/_SCRIPT\s*=\s*'([a-z0-9-]+\.js)'/g)) names.add(m[1]);
    const bin = /const BIN_FILES\s*=\s*\[([^\]]*)\]/.exec(text);
    if (bin) for (const m of bin[1].matchAll(/'([a-z0-9-]+\.js)'/g)) names.add(m[1]);
  }
  return [...names].sort();
}

/**
 * Entry-point check: every script that `hooks.json` runs or a hook starts by path must be a bundled
 * entry, and every entry must exist as a source. `shippedNonEntries` (default: `core.js`, hook
 * 5.2.0+) are built files that ship next to the entries without being entries themselves — a
 * source may name them (e.g. in `BIN_FILES`) without a problem. Returns the problems (empty = ok). Pure.
 */
function findHookEntryProblems(entries, sourceNames, hooksScripts, startedByPath, shippedNonEntries = [hookBuild.CORE_FILE]) {
  const problems = [];
  const listed = new Set(entries);
  const shipped = new Set(shippedNonEntries);
  for (const name of hooksScripts) {
    if (!listed.has(name)) problems.push(`hooks.json runs ${name}, which is not a bundled entry`);
  }
  for (const name of startedByPath) {
    if (!listed.has(name) && !shipped.has(name)) problems.push(`a hook starts ${name} by path, but it is not a bundled entry`);
  }
  for (const name of entries) {
    if (!sourceNames.includes(name)) problems.push(`entry ${name} does not exist in hook/.claude/telemetry_tool/`);
  }
  return problems;
}

/**
 * Fail the build when a script started by path is not bundled as an entry (see HOOK_JS_FILES).
 * Without it the omission stays invisible until an end user installs: the hook that starts it then
 * spawns a file that does not exist. `__tests__/` is skipped.
 */
function assertHookEntriesComplete() {
  const sourceNames = fs.readdirSync(HOOK_TOOL_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js'))
    .map((e) => e.name)
    .sort();
  const sources = Object.fromEntries(sourceNames.map((n) => [n, fs.readFileSync(path.join(HOOK_TOOL_DIR, n), 'utf8')]));
  const problems = findHookEntryProblems(HOOK_JS_FILES, sourceNames, hooksJsonScripts(), scriptsStartedByPath(sources));
  if (problems.length) {
    console.error('Hook entry points are incomplete:');
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
}

/** Builds the hook bundles into hook/build/ and runs their self-checks; exits 1 on failure. */
async function buildHookBundles() {
  try {
    const { files } = await hookBuild.buildHook();
    const total = files.reduce((s, f) => s + f.bytes, 0);
    console.log(`  ${files.length} files, ${(total / 1024).toFixed(1)} KiB → ${HOOK_BUILD_DIR}`);
  } catch (err) {
    console.error(`Hook build failed: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
  const problems = hookBuild.checkBuild(HOOK_BUILD_DIR);
  if (problems.length) {
    console.error('Hook build self-check failed:');
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
}

/**
 * `[archive path below scripts/, absolute file]` of every shipped build file: the shared `core.js`
 * (hook 5.2.0+), the thin entries, `wasm/*.wasm` and the licence texts of the bundled third-party
 * packages (`wasm/<pkg>.LICENSE`). Source maps and the build marker stay out; `version.json` /
 * `package.json` are written by packMarketplaceTarball itself. The `.js` files ship byte for byte
 * as built, including their trailing `//# sourceMappingURL=<name>.js.map` line: the maps are not
 * in the plugin but in the release's source-maps asset, which unpacks next to `scripts/`.
 */
function shippedBuildFiles(buildDir = HOOK_BUILD_DIR) {
  const files = [hookBuild.CORE_FILE, ...HOOK_JS_FILES].map((name) => [name, path.join(buildDir, name)]);
  for (const [, file] of [...hookBuild.WASM_FILES, ...hookBuild.LICENSE_FILES]) {
    files.push([`wasm/${file}`, path.join(buildDir, 'wasm', file)]);
  }
  return files;
}

// Claude Code finds a plugin's skills in its `skills/` folder.
const HOOK_SKILLS_DIR = path.join(ROOT, 'hook', 'skills');

/** `[path below skills/, absolute file]` of every file of the shipped skills, sorted. */
function shippedSkillFiles(skillsDir = HOOK_SKILLS_DIR) {
  if (!fs.existsSync(skillsDir)) return [];
  return fs.readdirSync(skillsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => [path.relative(skillsDir, file).split(path.sep).join('/'), file])
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

// The docs shipped at the plugin root next to README.md (hook 5.2.0+), so the README's relative
// links work offline in every install.
const PLUGIN_DOC_FILES = Object.freeze(['INSTALL_HOOK.md', 'HOW_HOOK_WORKS.md']);
const HOOK_README = path.join(ROOT, 'hook', 'README.md');

/**
 * Fills the `{{…}}` tokens of hook/README.md's audit section for one hook version. With a real
 * Log Hub release version (`LOGHUB_RELEASE_VERSION`, strict `X.Y.Z`) it names that release's tag;
 * otherwise (empty, `unknown`, a local build) it uses the fallback wording that points at the
 * releases page. Throws when a token is left unfilled. Pure.
 */
function fillHookReadme(text, { hookVersion, releaseVersion }) {
  const tag = releaseNames.releaseTagFor(releaseVersion);
  const zip = releaseNames.sourceMapsZipName(hookVersion);
  const repo = releaseNames.REPO_URL;
  const values = tag
    ? {
      HOOK_VERSION: hookVersion,
      SOURCE_REF: `tag [\`${tag}\`](${repo}/tree/${tag})`,
      RELEASE_REF: `the Log Hub release [\`${tag}\`](${repo}/releases/tag/${tag})`,
      SOURCEMAPS_ZIP: zip,
      SOURCEMAPS_URL: `${repo}/releases/download/${tag}/${zip}`,
      URL_NOTE: '',
    }
    : {
      HOOK_VERSION: hookVersion,
      SOURCE_REF: `the tag of the Log Hub release that ships hook \`${hookVersion}\` ([repository](${repo}))`,
      RELEASE_REF: `the Log Hub release that ships hook \`${hookVersion}\` ([releases page](${repo}/releases))`,
      SOURCEMAPS_ZIP: zip,
      SOURCEMAPS_URL: `${repo}/releases/download/<tag>/${zip}`,
      URL_NOTE: ` Replace \`<tag>\` with the tag of that release (this copy was built outside a release).`,
    };
  const filled = Object.keys(values).reduce((acc, key) => acc.split(`{{${key}}}`).join(values[key]), text);
  const left = filled.match(/\{\{[A-Z_]+\}\}/g);
  if (left) throw new Error(`hook/README.md has unfilled placeholder(s): ${[...new Set(left)].join(', ')}`);
  return filled;
}

function compileCli() {
  const tsconfig = path.join(INSTALLER_DIR, 'tsconfig.json');
  // On Windows .cmd files require shell:true; use spawnSync to handle cross-platform
  const result = spawnSync('tsc', ['--project', tsconfig], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, PATH: path.join(ROOT, 'node_modules', '.bin') + path.delimiter + process.env.PATH },
  });
  if (result.status !== 0) {
    process.stderr.write('tsc compilation failed\n');
    process.exit(1);
  }
}

function addShebang() {
  const entryFile = path.join(INSTALLER_DIR, 'dist', 'index.js');
  const content = fs.readFileSync(entryFile, 'utf8');
  if (!content.startsWith('#!')) {
    fs.writeFileSync(entryFile, '#!/usr/bin/env node\n' + content, 'utf8');
  }
}

// --- Minimal tar writer ---

function octal(n, width) {
  return n.toString(8).padStart(width - 1, '0') + '\0';
}

function tarHeader(name, size) {
  const buf = Buffer.alloc(512, 0);

  const nameBytes = Buffer.from(name, 'utf8');
  nameBytes.copy(buf, 0, 0, Math.min(nameBytes.length, 100));

  // mode: 0644
  Buffer.from(octal(0o644, 8)).copy(buf, 100);
  // uid, gid: 0
  Buffer.from(octal(0, 8)).copy(buf, 108);
  Buffer.from(octal(0, 8)).copy(buf, 116);
  // size
  Buffer.from(octal(size, 12)).copy(buf, 124);
  // mtime = 0 for reproducibility
  Buffer.from(octal(0, 12)).copy(buf, 136);
  // typeflag: '0' = regular file
  buf[156] = 0x30;
  // ustar magic
  Buffer.from('ustar\0').copy(buf, 257);
  Buffer.from('00').copy(buf, 263);

  // Checksum: sum of all bytes with checksum field treated as spaces
  buf.fill(0x20, 148, 156);
  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += buf[i];
  Buffer.from(octal(checksum, 7) + '\0').copy(buf, 148);

  return buf;
}

function tarEntry(archivePath, data) {
  const dataBuffer = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  const header = tarHeader(archivePath, dataBuffer.length);
  const padding = 512 - (dataBuffer.length % 512);
  const pad = padding < 512 ? Buffer.alloc(padding, 0) : Buffer.alloc(0);
  return Buffer.concat([header, dataBuffer, pad]);
}

// Writes only when the bytes differ, so an unchanged artifact keeps its mtime. The static dir is
// rewritten by every `npm run start:dev` (server/package.json), and the scenario runner's DD C14
// guard fails when files there change mid-run — a dev-server start in a parallel session must not
// look like a change when the hook sources did not change. Returns true when it wrote.
function writeFileIfChanged(file, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  try {
    if (fs.readFileSync(file).equals(buf)) return false;
  } catch {
    // missing or unreadable — write it
  }
  fs.writeFileSync(file, buf);
  return true;
}

function buildTarGz(entries) {
  const parts = entries.map(([archivePath, data]) => tarEntry(archivePath, data));
  // Two 512-byte zero blocks = end of archive
  parts.push(Buffer.alloc(1024, 0));
  const tar = Buffer.concat(parts);
  return zlib.gzipSync(tar, { level: 9 });
}

// ustar name field is 100 bytes; anything at/above that gets silently truncated on extraction.
function findOverlongTarNames(entries) {
  return entries
    .map(([name]) => name)
    .filter(name => Buffer.byteLength(name, 'utf8') >= 100);
}

function packCliTarball() {
  const distDir = path.join(INSTALLER_DIR, 'dist');
  const distFiles = fs.readdirSync(distDir).filter(f => f.endsWith('.js'));
  const pkgJson = fs.readFileSync(path.join(INSTALLER_DIR, 'package.json'));

  // npm tarball format requires 'package/' prefix on all entries
  const entries = distFiles.map(f => [
    `package/dist/${f}`,
    fs.readFileSync(path.join(distDir, f)),
  ]);
  // Embed hooks archive so the installer is self-contained (no --registry needed)
  entries.push(['package/dist/hooks.tar.gz', fs.readFileSync(HOOKS_TARBALL)]);
  entries.push(['package/package.json', pkgJson]);

  const gz = buildTarGz(entries);
  const wrote = writeFileIfChanged(CLI_TARBALL, gz);
  console.log(`  ${wrote ? 'Written' : 'Unchanged'}: ${CLI_TARBALL}`);
}

// Blanked `.artisyn/config/log-hub.json` template shipped in the plugin tree. Every other config
// key is intentionally omitted here so the hook-side default table (env-context.js) applies.
function buildConfigTemplate() {
  return JSON.stringify({ serverUrl: '', telemetryDir: '' }, null, 2) + '\n';
}

// --- hooks.json (plugin hook wiring) ---
//
// Mirrors the exec form documented in hook/INSTALL_HOOK.md and verified against the plugins
// reference docs: { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/<script>.js"] }.
function mkPluginCmd(scriptFile) {
  return { type: 'command', command: 'node', args: [`\${CLAUDE_PLUGIN_ROOT}/scripts/${scriptFile}`] };
}

function singleHook(scriptFile, statusMessage, extra) {
  return [{ hooks: [{ ...mkPluginCmd(scriptFile), statusMessage, ...(extra || {}) }] }];
}

// Hook 4.1.0: `SessionStart` and the `UserPromptSubmit` re-arm may replace an older shared OTEL
// receiver (stop it, spawn the hook's own copy and wait up to 90 s for its hello), so their entries
// carry a 120 s `timeout` instead of Claude Code's default. Every other event keeps the default.
const RECEIVER_REPLACE_HOOK_TIMEOUT = { timeout: 120 };

// 15 events (lifecycle-hook.js, except UserPromptSubmit/Stop, the second SessionEnd script and
// PreToolUse) — matching hook/INSTALL_HOOK.md's documented event set exactly (see the drift check
// below) and preserving every statusMessage documented there.
const HOOKS_JSON = {
  hooks: {
    UserPromptSubmit: singleHook('telemetry-hook.js', 'Recording prompt...', RECEIVER_REPLACE_HOOK_TIMEOUT),
    // CLI tool wrapper for the PowerShell tool (DD-14 of the Tools/MCP tab plan): only PowerShell
    // calls, and it rewrites the command (`updatedInput`) only when it mentions a monitored tool;
    // otherwise it exits 0 silently. It never returns a permission decision.
    PreToolUse: [{ matcher: 'PowerShell', hooks: [{ ...mkPluginCmd('tool-wrap-powershell.js'), statusMessage: 'Preparing tool monitoring...' }] }],
    PostToolUse: singleHook('lifecycle-hook.js', 'Recording tool call...'),
    PostToolUseFailure: singleHook('lifecycle-hook.js', 'Recording tool failure...'),
    SessionStart: singleHook('lifecycle-hook.js', 'Recording session start...', RECEIVER_REPLACE_HOOK_TIMEOUT),
    // Two scripts on SessionEnd: lifecycle-hook.js writes the SessionEnd telemetry event, and
    // send-logs-hook.js then flushes this session's own artisyn/claude files. Without that flush
    // a session whose final `Stop` lost the upload lock never ships its own transcript, and a
    // session whose artisyn log carries no `prompt_start` is filtered out of the server's session
    // list entirely (NULL `first_prompt`) — i.e. it silently never appears in the UI.
    SessionEnd: [
      {
        hooks: [
          { ...mkPluginCmd('lifecycle-hook.js'), statusMessage: 'Recording session end...' },
          { ...mkPluginCmd('send-logs-hook.js'), statusMessage: 'Flushing session logs...' },
        ],
      },
    ],
    PermissionRequest: singleHook('lifecycle-hook.js', 'Recording permission request...'),
    PermissionDenied: singleHook('lifecycle-hook.js', 'Recording permission denial...'),
    SubagentStart: singleHook('lifecycle-hook.js', 'Recording subagent start...'),
    SubagentStop: singleHook('lifecycle-hook.js', 'Recording subagent stop...'),
    PreCompact: singleHook('lifecycle-hook.js', 'Recording compaction...'),
    PostCompact: singleHook('lifecycle-hook.js', 'Recording compaction...'),
    PostToolBatch: singleHook('lifecycle-hook.js', 'Recording tool batch...'),
    StopFailure: singleHook('lifecycle-hook.js', 'Recording stop failure...'),
    // Two scripts on Stop: send-logs-hook.js does its existing full multi-session upload scan,
    // and post-turn-analysis-hook.js separately resolves this turn's context and
    // spawns the detached post-turn-analysis-worker.js (Turn-End Cost Advisor + AI Session
    // Attribution) — no network I/O in the trigger itself, so the turn is never
    // blocked by either script's own work.
    Stop: [
      {
        hooks: [
          { ...mkPluginCmd('send-logs-hook.js'), statusMessage: 'Uploading logs...' },
          { ...mkPluginCmd('post-turn-analysis-hook.js'), statusMessage: 'Analyzing turn...' },
        ],
      },
    ],
  },
};

// Pulls the event names out of every ```json fenced block in hook/INSTALL_HOOK.md that has a
// top-level "hooks" key. The union across blocks is what is compared against HOOKS_JSON's event set.
function parseEventNamesFromInstallMd(text) {
  const blockRe = /```json\r?\n([\s\S]*?)```/g;
  const names = new Set();
  let match;
  while ((match = blockRe.exec(text)) !== null) {
    let parsed;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      continue; // not a strict standalone JSON block — skip
    }
    if (parsed && typeof parsed === 'object' && parsed.hooks && typeof parsed.hooks === 'object') {
      for (const key of Object.keys(parsed.hooks)) names.add(key);
    }
  }
  return names;
}

// Returns null when HOOKS_JSON's event set matches hook/INSTALL_HOOK.md's documented set exactly,
// otherwise an object describing the drift.
function findHooksEventDrift(installMdText, hooksJson) {
  const docEvents = parseEventNamesFromInstallMd(installMdText);
  const jsonEvents = new Set(Object.keys(hooksJson.hooks));
  const missingFromJson = [...docEvents].filter(e => !jsonEvents.has(e));
  const missingFromDoc = [...jsonEvents].filter(e => !docEvents.has(e));
  if (missingFromJson.length || missingFromDoc.length) {
    return { missingFromJson, missingFromDoc };
  }
  return null;
}

// Returns null when every version source agrees, otherwise the disagreeing map.
function findVersionMismatch(versions) {
  const unique = new Set(Object.values(versions));
  return unique.size <= 1 ? null : versions;
}

function buildMarketplaceJson() {
  return {
    name: MARKETPLACE_NAME,
    owner: { name: 'Artisyn' },
    description: 'Local marketplace for the artisyn-log-hub telemetry hook plugin.',
    plugins: [
      {
        name: PLUGIN_NAME,
        source: `./plugins/${PLUGIN_NAME}`,
        description: 'Records Claude Code session telemetry and uploads it to artisyn-log-hub.',
      },
    ],
  };
}

// `scripts/package.json` in the shipped plugin. The plugin runs from inside the user's repo
// (`.artisyn/marketplace/plugins/log-hub-hooks/`), and Node resolves a `.js` file's module type
// from the nearest package.json — without this one, a repo whose root package.json says
// `"type": "module"` turns every CommonJS hook script into an ES module and every hook dies with
// "require is not defined in ES module scope". The `type` field is honoured by every Node release
// since 12, so this holds on every supported LTS (docs/knowledgebase/hook-system-overview.md).
const SCRIPTS_PACKAGE_JSON = Object.freeze({ type: 'commonjs' });

function buildPluginJson(version) {
  return {
    name: PLUGIN_NAME,
    displayName: 'Log Hub Hooks',
    version,
    description: 'Records Claude Code session telemetry and uploads it to artisyn-log-hub.',
    author: { name: 'Artisyn' },
  };
}

function packMarketplaceTarball() {
  const version = readHookVersion();
  const entries = [];

  entries.push([
    `${MARKETPLACE_ROOT}/.claude-plugin/marketplace.json`,
    JSON.stringify(buildMarketplaceJson(), null, 2) + '\n',
  ]);

  const pluginJson = buildPluginJson(version);
  entries.push([`${PLUGIN_ROOT}/.claude-plugin/plugin.json`, JSON.stringify(pluginJson, null, 2) + '\n']);

  entries.push([`${PLUGIN_ROOT}/hooks/hooks.json`, JSON.stringify(HOOKS_JSON, null, 2) + '\n']);

  for (const [rel, file] of shippedBuildFiles()) {
    entries.push([`${PLUGIN_ROOT}/scripts/${rel}`, fs.readFileSync(file)]);
  }

  for (const [rel, file] of shippedSkillFiles()) {
    entries.push([`${PLUGIN_ROOT}/skills/${rel}`, fs.readFileSync(file)]);
  }

  const releaseVersion = process.env.LOGHUB_RELEASE_VERSION || '';
  const readme = fillHookReadme(fs.readFileSync(HOOK_README, 'utf8'), { hookVersion: version, releaseVersion });
  entries.push([`${PLUGIN_ROOT}/README.md`, readme]);
  for (const doc of PLUGIN_DOC_FILES) {
    entries.push([`${PLUGIN_ROOT}/${doc}`, fs.readFileSync(path.join(ROOT, 'hook', doc))]);
  }
  const tag = releaseNames.releaseTagFor(releaseVersion);
  console.log(`  README audit section: hook ${version}, ${tag ? `release ${tag}` : 'no release version (fallback wording)'}`);

  const scriptsVersionJson = Buffer.from(JSON.stringify({ version }) + '\n', 'utf8');
  entries.push([`${PLUGIN_ROOT}/scripts/version.json`, scriptsVersionJson]);
  entries.push([`${PLUGIN_ROOT}/scripts/package.json`, JSON.stringify(SCRIPTS_PACKAGE_JSON, null, 2) + '\n']);

  entries.push([`${PLUGIN_ROOT}/config-template/log-hub.json`, buildConfigTemplate()]);

  const overlong = findOverlongTarNames(entries);
  if (overlong.length) {
    console.error('Tar entry name(s) exceed the 100-byte ustar name limit:');
    for (const name of overlong) console.error(`  ${name} (${Buffer.byteLength(name, 'utf8')} bytes)`);
    process.exit(1);
  }

  const gz = buildTarGz(entries);
  const wrote = writeFileIfChanged(HOOKS_TARBALL, gz);
  const rawBytes = entries.reduce((sum, [, data]) => sum + (Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data, 'utf8')), 0);
  console.log(`  ${wrote ? 'Written' : 'Unchanged'}: ${HOOKS_TARBALL}`);
  console.log(`  Plugin tarball: ${gz.length} B = ${(gz.length / 1024).toFixed(1)} KiB gzip (${entries.length} files, ${(rawBytes / 1024).toFixed(1)} KiB raw)`);

  return { version, pluginJson, scriptsVersionJson };
}

function writeVersionManifest() {
  const version = readHookVersion();
  writeFileIfChanged(path.join(STATIC_DIR, 'installer-version.json'), JSON.stringify({ version }) + '\n');
  console.log(`  Version: ${version}`);
}

async function main() {
  try {
    setStaticDir(parseStaticDirArg(process.argv.slice(2)));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  fs.mkdirSync(STATIC_DIR, { recursive: true });
  if (STATIC_DIR !== DEFAULT_STATIC_DIR) console.log(`Static output dir: ${STATIC_DIR}`);

  console.log('Syncing installer package version to bundled hook version...');
  ensureInstallerVersionTracksHook();

  console.log('Checking hooks.json against INSTALL_HOOK.md...');
  const installMdText = fs.readFileSync(INSTALL_MD, 'utf8');
  const drift = findHooksEventDrift(installMdText, HOOKS_JSON);
  if (drift) {
    console.error('HOOKS_JSON event names have drifted from hook/INSTALL_HOOK.md:');
    if (drift.missingFromJson.length) {
      console.error(`  In INSTALL_HOOK.md but missing from HOOKS_JSON: ${drift.missingFromJson.join(', ')}`);
    }
    if (drift.missingFromDoc.length) {
      console.error(`  In HOOKS_JSON but missing from INSTALL_HOOK.md: ${drift.missingFromDoc.join(', ')}`);
    }
    process.exit(1);
  }

  console.log('Checking every directly started hook script is a bundled entry...');
  assertHookEntriesComplete();

  console.log('Building the hook bundles (hook/scripts/build.js)...');
  await buildHookBundles();

  console.log('Compiling CLI...');
  compileCli();

  console.log('Adding shebang...');
  addShebang();

  console.log('Packing marketplace/plugin tarball...');
  const { pluginJson, scriptsVersionJson } = packMarketplaceTarball();

  console.log('Packing CLI tarball...');
  packCliTarball();

  console.log('Writing version manifest...');
  writeVersionManifest();

  console.log('Checking version agreement...');
  const versions = {
    hookVersionFile: readHookVersion(),
    bundledScriptsVersion: JSON.parse(scriptsVersionJson.toString('utf8')).version,
    pluginJsonVersion: pluginJson.version,
    installerVersionFile: JSON.parse(fs.readFileSync(path.join(STATIC_DIR, 'installer-version.json'), 'utf8')).version,
  };
  const mismatch = findVersionMismatch(versions);
  if (mismatch) {
    console.error(`Version mismatch across plugin artifacts: ${JSON.stringify(mismatch)}`);
    process.exit(1);
  }

  console.log('Done.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
}

module.exports = {
  findHooksEventDrift,
  parseEventNamesFromInstallMd,
  findVersionMismatch,
  findOverlongTarNames,
  buildConfigTemplate,
  buildMarketplaceJson,
  buildPluginJson,
  SCRIPTS_PACKAGE_JSON,
  readHookVersion,
  ensureInstallerVersionTracksHook,
  parseStaticDirArg,
  DEFAULT_STATIC_DIR,
  HOOKS_JSON,
  HOOK_JS_FILES,
  HOOK_BUILD_DIR,
  hooksJsonScripts,
  scriptsStartedByPath,
  findHookEntryProblems,
  shippedBuildFiles,
  shippedSkillFiles,
  fillHookReadme,
  PLUGIN_DOC_FILES,
  MARKETPLACE_NAME,
  PLUGIN_NAME,
  MARKETPLACE_ROOT,
  PLUGIN_ROOT,
};
