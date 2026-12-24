#!/usr/bin/env node
'use strict';

/**
 * Builds the hook plugin payload (hook 5.2.0+): one minified thin CommonJS file per script Node
 * starts directly, one minified shared `core.js`, plus `wasm/`, `version.json` and `package.json`,
 * into `hook/build/`.
 *
 *   node scripts/build.js [--out <dir>] [--modules <node_modules dir>] [--no-check]
 *
 * - Sources stay in `hook/.claude/telemetry_tool/` (the source of truth); `@loghub/*` imports
 *   resolve through esbuild aliases to `packages/<name>/src/index.ts`, as the client aliases them.
 * - Two esbuild passes (async API: plugins do not run under `buildSync`):
 *   1. every entry (`ENTRY_FILES`) is built with a plugin that turns each import the ENTRY SOURCE
 *      makes into a stub `module.exports = require("./core.js").get("<repo-relative id>")`, so an
 *      entry file holds only its own code;
 *   2. `core.js` is built from a generated table `id → () => require(<source>)` plus `exports.v`
 *      (the hook version) and `exports.get(id)`. esbuild keeps every module in its own lazy
 *      wrapper, so a module is evaluated only when first required.
 *   The build fails when any input lands in two outputs.
 * - Library entries — an entry source that another module requires (today `user-state-bootstrap.js`)
 *   — live in `core.js`; their thin entry is generated and calls the source's exported `main()`.
 *   The build fails when a library entry has no `main` export.
 * - Every entry starts, right after its `"use strict"` directive, with a prologue
 *   (`entryPrologue`): Node's compile cache in `~/.artisyn/compile-cache`, `require('./core.js')`
 *   and a check that `core.js` reports this entry's hook version. A missing or mismatched `core.js`
 *   makes the entry fail open: exit 0 with no output, or — `tool-wrap-tee.js`, which sits inside
 *   the user's pipe — copy stdin to stdout unchanged and exit 0.
 * - `target: node22`, `platform: node`, `format: cjs`, minified; `web-tree-sitter` resolves through
 *   its `require` export condition. Every shipped file may `require` Node built-ins and `./core.js`
 *   only (checked).
 * - Linked source maps (`<file>.js.map`, not shipped) whose `sources` are absolute paths of the
 *   sources, so V8 coverage of a copy of the build anywhere still maps onto
 *   `hook/.claude/telemetry_tool/`. The generated sources (core table, library entry starts) map
 *   into the build folder, outside the measured coverage roots.
 * - After the build every entry runs `--self-check`, and `send-logs-hook.js` also
 *   `--self-check-parsers` (loads both grammars from `wasm/`), unless `--no-check`.
 * - `--modules` points the build at another `node_modules` (esbuild, grammar packages); the
 *   legacy-hook freezer uses it to build a hook extracted from an older commit.
 *
 * The output folder is cleared only when it does not exist, is empty or holds the `.hook-build`
 * marker this script writes — never any other folder.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { builtinModules } = require('module');

const HOOK_ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(HOOK_ROOT, '.claude', 'telemetry_tool');
const DEFAULT_OUT_DIR = path.join(HOOK_ROOT, 'build');
const DEFAULT_MODULES_DIR = path.join(HOOK_ROOT, 'node_modules');
const PACKAGES_DIR = path.join(HOOK_ROOT, '..', 'packages');
const MARKER = '.hook-build';

/**
 * Every script Node starts directly — and nothing else: the `hooks.json` commands, the scripts the
 * hooks spawn by path (`prompt-upload-hook.js`, `post-turn-analysis-worker.js`, `otel-receiver.js`,
 * `tool-wrap-tee.js`), the receiver files copied to `~/.artisyn/otel/bin/`, the installer's
 * bootstrap CLI and the skill's helper (`pat-connect.js`). Each source starts with `#!/usr/bin/env node`; the build fails when the two sets
 * differ. Names and folder depth stay as before bundling, so `hooks.json` is unchanged.
 */
const ENTRY_FILES = Object.freeze([
  'lifecycle-hook.js',
  'otel-ensure-receiver.js',
  'otel-receiver.js',
  'pat-connect.js',
  'post-turn-analysis-hook.js',
  'post-turn-analysis-worker.js',
  'prompt-upload-hook.js',
  'send-logs-hook.js',
  'telemetry-hook.js',
  'tool-wrap-powershell.js',
  'tool-wrap-tee.js',
  'user-state-bootstrap.js',
]);

/** The shared module file every entry requires; shipped next to the entries, never started itself. */
const CORE_FILE = 'core.js';

/** What a shipped file may `require` besides Node built-ins. */
const SHIPPED_REQUIRE_ALLOWLIST = Object.freeze([`./${CORE_FILE}`]);

/** Entries that sit inside the user's pipe: failing open means stdin → stdout unchanged, not just exit 0. */
const PASS_THROUGH_ENTRIES = Object.freeze(['tool-wrap-tee.js']);

/** Node's compile-cache folder below the user's home (per user, never the shared os.tmpdir()). */
const COMPILE_CACHE_DIR = Object.freeze(['.artisyn', 'compile-cache']);

/** The hook-log module (repo-relative core id) the prologue logs a version mismatch through. */
const HOOK_LOG_SOURCE = 'hook-log.js';

/** Generated sources: named into the build folder so they never count as hook sources in coverage. */
const CORE_ENTRY_SOURCE = 'core-entry.generated.js';
const LIB_ENTRY_SOURCE_SUFFIX = '.entry.generated.js';

/** Namespace of the pass-1 stubs. */
const STUB_NAMESPACE = 'core-stub';

/** `[npm package, file]` of the WASM files copied to `wasm/` (keep in sync with shell-parsers.js). */
const WASM_FILES = Object.freeze([
  ['web-tree-sitter', 'web-tree-sitter.wasm'],
  ['tree-sitter-bash', 'tree-sitter-bash.wasm'],
  ['tree-sitter-powershell', 'tree-sitter-powershell.wasm'],
]);

/**
 * Third-party npm packages whose JavaScript is bundled into `core.js` (no WASM of their own).
 * Every one is listed with its licence in user-docs/third-party-components.md.
 */
const BUNDLED_JS_PACKAGES = Object.freeze(['js-yaml']);

/**
 * `[npm package, file in wasm/]` of the licence texts of every bundled third-party package (the
 * WASM ones and BUNDLED_JS_PACKAGES), shipped in `wasm/`: esbuild drops legal comments
 * (`legalComments: 'none'`), so the MIT notices of the bundled third-party code travel as these
 * files instead.
 */
const LICENSE_FILES = Object.freeze(
  [...WASM_FILES.map(([pkg]) => pkg), ...BUNDLED_JS_PACKAGES].map((pkg) => [pkg, `${pkg}.LICENSE`]),
);

/** `package.json` next to the bundles: a host repo's `"type": "module"` must not turn them into ESM. */
const SCRIPTS_PACKAGE_JSON = Object.freeze({ type: 'commonjs' });

const SELF_CHECK_TIMEOUT_MS = 30_000;

function parseArgs(argv) {
  const out = { outDir: DEFAULT_OUT_DIR, modulesDir: DEFAULT_MODULES_DIR, check: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-check') {
      out.check = false;
    } else if (arg === '--out' || arg === '--modules') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a directory`);
      out[arg === '--out' ? 'outDir' : 'modulesDir'] = path.resolve(value);
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return out;
}

/** Source files that start with a `#!` line — the entry points by convention. */
function shebangSources(sourceDir = SOURCE_DIR) {
  return fs.readdirSync(sourceDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js'))
    .filter((e) => fs.readFileSync(path.join(sourceDir, e.name), 'utf8').startsWith('#!'))
    .map((e) => e.name)
    .sort();
}

/** `{ missing, extra }` between ENTRY_FILES and the `#!` sources, or null when they agree. */
function findEntryDrift(onDisk, entries = ENTRY_FILES) {
  const missing = onDisk.filter((n) => !entries.includes(n));
  const extra = entries.filter((n) => !onDisk.includes(n));
  return missing.length || extra.length ? { missing, extra } : null;
}

/** `@loghub/<name>` → `packages/<name>/src/index.ts` for every repo-local package. */
function packageAliases(packagesDir = PACKAGES_DIR) {
  const aliases = {};
  if (!fs.existsSync(packagesDir)) return aliases;
  for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(packagesDir, entry.name);
    const index = path.join(dir, 'src', 'index.ts');
    let name = null;
    try {
      name = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name;
    } catch {
      continue;
    }
    if (typeof name === 'string' && name.startsWith('@loghub/') && fs.existsSync(index)) aliases[name] = index;
  }
  return aliases;
}

/**
 * Module ids a file `require`s / `import()`s that are neither Node built-ins nor in `allow`
 * (default: `./core.js`, the one non-built-in a shipped file may load — FR-3).
 * @param {string} text
 * @param {readonly string[]} [allow]
 */
function foreignRequires(text, allow = SHIPPED_REQUIRE_ALLOWLIST) {
  const builtins = new Set(builtinModules);
  const allowed = new Set(allow);
  const ids = [...text.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)|\bimport\(\s*["']([^"']+)["']\s*\)/g)]
    .map((m) => m[1] || m[2]);
  return [...new Set(ids)].filter((id) => !builtins.has(id.replace(/^node:/, '')) && !allowed.has(id));
}

/** Clears `dir` when it is safe (see the header), else throws. */
function prepareOutDir(dir) {
  if (fs.existsSync(dir)) {
    const entries = fs.readdirSync(dir);
    if (entries.length > 0 && !entries.includes(MARKER)) {
      throw new Error(`${dir} is not empty and was not created by this build (no ${MARKER}) — refusing to clear it`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(dir, 'wasm'), { recursive: true });
  fs.writeFileSync(path.join(dir, MARKER), 'Written by hook/scripts/build.js; the folder is rebuilt from scratch.\n', 'utf8');
}

/** Rewrites a map's `sources` to absolute POSIX paths (resolved against the map's folder). */
function absolutiseMapSources(map, mapDir) {
  return {
    ...map,
    sourceRoot: '',
    sources: (map.sources || []).map((s) => path.resolve(mapDir, s).split(path.sep).join('/')),
  };
}

function loadEsbuild(modulesDir) {
  return require(path.join(modulesDir, 'esbuild'));
}

/** The repo root of a hook source folder (`<repo>/hook/.claude/telemetry_tool`). */
function repoRootOf(sourceDir) {
  return path.resolve(sourceDir, '..', '..', '..');
}

/** Core id of an absolute source path: its repo-relative POSIX path. */
function coreId(absPath, repoRoot) {
  return path.relative(repoRoot, absPath).split(path.sep).join('/');
}

/**
 * The esbuild options every hook bundle is built with — the shipped build and the test bundles of
 * `buildModuleBundles` alike.
 * @param {{ modulesDir: string, packagesDir: string, repoRoot: string }} dirs
 */
function esbuildOptions({ modulesDir, packagesDir, repoRoot }) {
  return {
    absWorkingDir: repoRoot,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    // Prefer the `require` export condition (web-tree-sitter.cjs: no import.meta.url) over ESM.
    mainFields: ['main', 'module'],
    conditions: ['require', 'node'],
    alias: packageAliases(packagesDir),
    nodePaths: [modulesDir],
    sourcemap: 'linked',
    sourcesContent: false,
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'warning',
    minify: true,
    metafile: true,
  };
}

/**
 * The prologue every thin entry runs first (esbuild `banner`, after the hashbang). It carries its
 * own `"use strict"` directive — a banner before the entry's directive would otherwise turn that
 * into a plain expression and drop strict mode. Everything runs inside an IIFE, so no name clashes
 * with the minified entry code.
 * 1. Node's compile cache in `<home>/.artisyn/compile-cache` (a user-set NODE_COMPILE_CACHE /
 *    NODE_DISABLE_COMPILE_CACHE keeps Node's own meaning; any failure leaves the cache off).
 * 2. `require('./core.js')` and its version against `version`.
 * 3. Missing / broken `core.js`: fail open silently (the logger lives in `core.js`). Mismatched
 *    `core.js`: one best-effort `hook.log` line, then fail open. Failing open is `exit 0` with no
 *    output — or, for a pass-through entry, stdin copied to stdout unchanged, then `exit 0`.
 * 4. Exception: under `--self-check` / `--self-check-parsers` (the build's and the installer's
 *    diagnostics) a missing or broken `core.js` rethrows its load error (Node reports it as an
 *    uncaught error, `exit 1`, with its own wording, e.g. "require is not defined in ES module
 *    scope") and a mismatched one is reported on stderr with `exit 1`, so the installer names the
 *    failing script and its error instead of a silent `exit 0`.
 * @param {{ name: string, version: string, hookLogId: string, passThrough: boolean }} opts
 */
function entryPrologue({ name, version, hookLogId, passThrough }) {
  const v = JSON.stringify(version);
  // Synchronous copy, so nothing of the entry runs after it; EAGAIN (a non-blocking fd) waits 5 ms.
  const copyStdin = passThrough
    ? 'var fs=require("fs"),b=Buffer.alloc(65536),w=new Int32Array(new SharedArrayBuffer(4)),n,o;'
      + 'for(;;){try{n=fs.readSync(0,b,0,b.length,null)}catch(e){if(e&&e.code==="EAGAIN"){Atomics.wait(w,0,0,5);continue}break}'
      + 'if(!n)break;for(o=0;o<n;){try{o+=fs.writeSync(1,b,o,n-o)}catch(e){if(e&&e.code==="EAGAIN"){Atomics.wait(w,0,0,5);continue}process.exit(0)}}}'
    : '';
  return '"use strict";(function(){'
    + 'try{var m=require("module"),env=process.env;'
    + 'if(!env.NODE_DISABLE_COMPILE_CACHE&&typeof m.enableCompileCache==="function"){'
    + `if(env.NODE_COMPILE_CACHE)m.enableCompileCache();else m.enableCompileCache(require("path").join(require("os").homedir(),${COMPILE_CACHE_DIR.map((p) => JSON.stringify(p)).join(',')}))}}catch(e){}`
    + `var core=null,err=null;try{core=require("./${CORE_FILE}")}catch(e){err=e}`
    + `if(core&&core.v===${v})return;`
    + 'if(process.argv.some(function(a){return /^--self-check/.test(a)})){'
    + `if(!core)throw err;process.stderr.write("${CORE_FILE} reports hook v"+core.v+" but this entry is hook v"+${v}+"\\n");process.exit(1)}`
    + `if(core){try{core.get(${JSON.stringify(hookLogId)}).hookLog(${JSON.stringify(name)},null,"error",`
    + `"${CORE_FILE} reports hook v"+core.v+" but this entry is hook v"+${v}+": mismatched install, the hook does nothing (reinstall the hook)",process.cwd())}catch(e){}}`
    + copyStdin
    + 'process.exit(0)})();';
}

/**
 * esbuild plugin of pass 1: each import the entry SOURCE makes (not built-ins) becomes a stub that
 * loads the module from `core.js`. Collects `id → absolute path` into `ids`.
 */
function coreStubPlugin({ entryAbs, ids, repoRoot }) {
  const builtins = new Set(builtinModules);
  return {
    name: 'core-stub',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (a) => {
        if (a.pluginData && a.pluginData.inner) return undefined;
        if (a.namespace === STUB_NAMESPACE) return { path: `./${CORE_FILE}`, external: true };
        if (a.kind === 'entry-point') return undefined;
        if (builtins.has(a.path.replace(/^node:/, ''))) return undefined;
        if (!entryAbs.has(path.resolve(a.importer))) return undefined;
        const r = await build.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: { inner: true } });
        if (r.errors.length) return { errors: r.errors };
        if (r.external) return undefined;
        const id = coreId(r.path, repoRoot);
        ids.set(id, r.path);
        return { path: id, namespace: STUB_NAMESPACE };
      });
      build.onLoad({ filter: /.*/, namespace: STUB_NAMESPACE }, (a) => ({
        contents: `module.exports = require("./${CORE_FILE}").get(${JSON.stringify(a.path)});`,
        loader: 'js',
      }));
    },
  };
}

/** The generated source of `core.js`: the id → lazy `require` table, the version and `get`. */
function coreEntrySource(ids, version) {
  const table = [...ids.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, abs]) => `  ${JSON.stringify(id)}: () => require(${JSON.stringify(abs)}),`)
    .join('\n');
  return `'use strict';\nconst table = {\n${table}\n};\nexports.v = ${JSON.stringify(version)};\n`
    + 'exports.get = function get(id) {\n'
    + '  const f = Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null;\n'
    + "  if (!f) throw new Error('core.js: unknown module ' + id);\n"
    + '  return f();\n'
    + '};\n';
}

/**
 * Inputs (metafile keys) that appear in more than one output. Stubs, generated sources and the
 * outputs in `skipOutputs` (pass-1 builds of library entries, replaced afterwards) do not count.
 */
function findDuplicatedInputs(metafiles, skipOutputs = new Set()) {
  const seen = new Map();
  for (const meta of metafiles) {
    for (const [out, o] of Object.entries(meta.outputs)) {
      if (out.endsWith('.map') || skipOutputs.has(path.basename(out))) continue;
      for (const inp of Object.keys(o.inputs)) {
        if (inp.startsWith(`${STUB_NAMESPACE}:`) || inp === '<stdin>' || inp.endsWith('.generated.js')) continue;
        seen.set(inp, (seen.get(inp) || 0) + 1);
      }
    }
  }
  return [...seen.entries()].filter(([, c]) => c > 1).map(([inp]) => inp).sort();
}

/** Problems (empty = ok) of the library entries: each must export `main()` from `core.js`. */
function findLibraryEntryProblems(outDir, libIds) {
  if (!libIds.length) return [];
  const script = 'const c=require(process.argv[1]);const bad=[];'
    + 'for(const id of JSON.parse(process.argv[2])){let t;try{t=typeof c.get(id).main}catch(e){t="error: "+e.message}'
    + 'if(t!=="function")bad.push(id+" ("+t+")")}process.stdout.write(JSON.stringify(bad))';
  const res = spawnSync(process.execPath, ['-e', script, path.join(outDir, CORE_FILE), JSON.stringify(libIds)], {
    cwd: outDir,
    encoding: 'utf8',
    windowsHide: true,
    timeout: SELF_CHECK_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.error || res.status !== 0) {
    return [`could not load ${CORE_FILE} to check the library entries: ${res.error ? res.error.message : (res.stderr || '').trim()}`];
  }
  return JSON.parse(res.stdout || '[]').map((b) => `library entry ${b} has no exported main()`);
}

/**
 * Builds the bundles into `outDir`. Resolves to `{ outDir, files: [{ name, bytes }], libraryEntries }`.
 * @param {{ outDir?: string, modulesDir?: string, sourceDir?: string, packagesDir?: string }} [opts]
 */
async function buildHook(opts = {}) {
  const outDir = path.resolve(opts.outDir || DEFAULT_OUT_DIR);
  const modulesDir = path.resolve(opts.modulesDir || DEFAULT_MODULES_DIR);
  const sourceDir = path.resolve(opts.sourceDir || SOURCE_DIR);
  const packagesDir = path.resolve(opts.packagesDir || PACKAGES_DIR);
  const repoRoot = repoRootOf(sourceDir);

  const drift = findEntryDrift(shebangSources(sourceDir));
  if (drift) {
    throw new Error(
      'ENTRY_FILES has drifted from the #! sources of hook/.claude/telemetry_tool/: '
      + `not listed: [${drift.missing.join(', ')}], listed without #!/missing: [${drift.extra.join(', ')}]`,
    );
  }

  const version = JSON.parse(fs.readFileSync(path.join(sourceDir, 'version.json'), 'utf8')).version;
  if (typeof version !== 'string' || !version) throw new Error(`${path.join(sourceDir, 'version.json')} has no version`);
  const hookLogAbs = path.join(sourceDir, HOOK_LOG_SOURCE);
  const hookLogId = coreId(hookLogAbs, repoRoot);
  const prologue = (name) => entryPrologue({ name, version, hookLogId, passThrough: PASS_THROUGH_ENTRIES.includes(name) });

  const esbuild = loadEsbuild(modulesDir);
  const common = esbuildOptions({ modulesDir, packagesDir, repoRoot });
  prepareOutDir(outDir);

  // Pass 1 — the entries; each import of an entry source becomes a core.js stub. One esbuild call
  // per entry, since each gets its own prologue (banner).
  const entryAbs = new Set(ENTRY_FILES.map((f) => path.resolve(sourceDir, f)));
  const ids = new Map([[hookLogId, hookLogAbs]]);
  const pass1 = await Promise.all(ENTRY_FILES.map((name) => esbuild.build({
    ...common,
    entryPoints: [path.join(sourceDir, name)],
    outdir: outDir,
    banner: { js: prologue(name) },
    plugins: [coreStubPlugin({ entryAbs, ids, repoRoot })],
  })));

  // Pass 2 — core.js from the generated table.
  const core = await esbuild.build({
    ...common,
    stdin: { contents: coreEntrySource(ids, version), resolveDir: outDir, sourcefile: CORE_ENTRY_SOURCE, loader: 'js' },
    outfile: path.join(outDir, CORE_FILE),
  });

  // Library entries: entry sources core.js carries (another module requires them). Their pass-1
  // output is replaced by a generated thin entry that starts the exported main().
  const coreInputs = new Set(Object.values(core.metafile.outputs).flatMap((o) => Object.keys(o.inputs))
    .map((inp) => path.resolve(repoRoot, inp)));
  const libraryEntries = ENTRY_FILES.filter((name) => coreInputs.has(path.resolve(sourceDir, name)));
  const libIds = libraryEntries.map((name) => coreId(path.join(sourceDir, name), repoRoot));
  for (const [i, name] of libraryEntries.entries()) {
    await esbuild.build({
      ...common,
      stdin: {
        contents: `#!/usr/bin/env node\n'use strict';\nrequire('./${CORE_FILE}').get(${JSON.stringify(libIds[i])}).main();\n`,
        resolveDir: outDir,
        sourcefile: name.replace(/\.js$/, LIB_ENTRY_SOURCE_SUFFIX),
        loader: 'js',
      },
      outfile: path.join(outDir, name),
      external: [`./${CORE_FILE}`],
      banner: { js: prologue(name) },
    });
  }

  const dups = findDuplicatedInputs([...pass1.map((r) => r.metafile), core.metafile], new Set(libraryEntries));
  if (dups.length) throw new Error(`inputs bundled into more than one output: ${dups.join(', ')}`);

  for (const name of fs.readdirSync(outDir).filter((n) => n.endsWith('.js.map'))) {
    const file = path.join(outDir, name);
    const map = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Stub modules (`core-stub:<id>`) map to `<build>/core-stub/<id>`: a plain path (no `:`), and
    // outside the measured coverage roots — the module itself is mapped through core.js's map.
    const stubPrefix = `${STUB_NAMESPACE}:`;
    map.sources = (map.sources || []).map((s) => (s.startsWith(stubPrefix) ? `${STUB_NAMESPACE}/${s.slice(stubPrefix.length)}` : s));
    fs.writeFileSync(file, JSON.stringify(absolutiseMapSources(map, outDir)), 'utf8');
  }
  for (const [pkg, file] of WASM_FILES) {
    // A direct node_modules path: web-tree-sitter's `exports` does not expose its package.json.
    fs.copyFileSync(path.join(modulesDir, pkg, file), path.join(outDir, 'wasm', file));
  }
  for (const [pkg, file] of LICENSE_FILES) {
    fs.copyFileSync(path.join(modulesDir, pkg, 'LICENSE'), path.join(outDir, 'wasm', file));
  }
  fs.copyFileSync(path.join(sourceDir, 'version.json'), path.join(outDir, 'version.json'));
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(SCRIPTS_PACKAGE_JSON, null, 2) + '\n', 'utf8');

  const libProblems = findLibraryEntryProblems(outDir, libIds);
  if (libProblems.length) throw new Error(libProblems.join('; '));

  const files = [];
  for (const name of [CORE_FILE, ...ENTRY_FILES]) {
    const text = fs.readFileSync(path.join(outDir, name), 'utf8');
    const foreign = foreignRequires(text);
    if (foreign.length) throw new Error(`${name} requires modules other than Node built-ins and ./${CORE_FILE}: ${foreign.join(', ')}`);
    files.push({ name, bytes: Buffer.byteLength(text, 'utf8') });
  }
  for (const [, file] of [...WASM_FILES, ...LICENSE_FILES]) {
    files.push({ name: `wasm/${file}`, bytes: fs.statSync(path.join(outDir, 'wasm', file)).size });
  }
  return { outDir, files, libraryEntries };
}

/**
 * Bundles single source MODULES (not entry points) of the hook with exactly the build's esbuild
 * options (minified, like the shipped files) into `outDir`, one self-contained CJS file per module
 * under its own name, `wasm/` next to them. `npm test` runs the algorithm tests of the modules that
 * consume the `@loghub/*` packages a second time against these bundles (scripts/run-tests.js), so
 * the code the build really ships — the packages inlined through the aliases, not the `file:` dev
 * link — is what the rows check. Returns the bundle paths by module name.
 * @param {string[]} modules file names in the source folder, e.g. `['binary-stub.js']`
 * @param {{ outDir: string, modulesDir?: string, sourceDir?: string, packagesDir?: string }} opts
 */
function buildModuleBundles(modules, opts) {
  const outDir = path.resolve(opts.outDir);
  const modulesDir = path.resolve(opts.modulesDir || DEFAULT_MODULES_DIR);
  const sourceDir = path.resolve(opts.sourceDir || SOURCE_DIR);
  const packagesDir = path.resolve(opts.packagesDir || PACKAGES_DIR);
  const esbuild = loadEsbuild(modulesDir);
  prepareOutDir(outDir);
  const result = esbuild.buildSync({
    ...esbuildOptions({ modulesDir, packagesDir, repoRoot: repoRootOf(sourceDir) }),
    entryPoints: modules.map((f) => path.join(sourceDir, f)),
    outdir: outDir,
  });
  if (result.errors.length) throw new Error(`esbuild failed with ${result.errors.length} error(s)`);
  for (const [pkg, file] of WASM_FILES) {
    fs.copyFileSync(path.join(modulesDir, pkg, file), path.join(outDir, 'wasm', file));
  }
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(SCRIPTS_PACKAGE_JSON, null, 2) + '\n', 'utf8');
  const bundles = {};
  for (const name of modules) {
    const file = path.join(outDir, name);
    const foreign = foreignRequires(fs.readFileSync(file, 'utf8'), []);
    if (foreign.length) throw new Error(`${name} bundle requires non-built-in modules: ${foreign.join(', ')}`);
    bundles[name] = file;
  }
  return bundles;
}

/**
 * Copies a finished build (bundles, maps, `wasm/`, `version.json`, `package.json`, marker) into
 * `dest`, which is cleared first under the same rule as the build folder. The scenario stand keeps
 * its own copy this way, so a later rebuild of `hook/build/` never changes a running suite.
 */
function copyBuild(dest, from = DEFAULT_OUT_DIR) {
  if (!fs.existsSync(path.join(from, MARKER))) throw new Error(`${from} is not a hook build — run node hook/scripts/build.js`);
  prepareOutDir(dest);
  fs.cpSync(from, dest, { recursive: true });
  return dest;
}

/** Runs every entry with `--self-check` and send-logs-hook.js with `--self-check-parsers`. */
function checkBuild(outDir = DEFAULT_OUT_DIR) {
  const problems = [];
  const run = (name, flag, okRe) => {
    const res = spawnSync(process.execPath, [path.join(outDir, name), flag], {
      cwd: outDir,
      encoding: 'utf8',
      windowsHide: true,
      timeout: SELF_CHECK_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (res.error || res.status !== 0 || !okRe.test(res.stdout || '')) {
      const why = res.error ? res.error.message : `exit ${res.status}`;
      problems.push(`${name} ${flag}: ${why} ${(res.stderr || '').trim().split(/\r?\n/)[0] || ''}`.trim());
    }
  };
  for (const name of ENTRY_FILES) run(name, '--self-check', /"selfCheck":"ok"/);
  run('send-logs-hook.js', '--self-check-parsers', /"selfCheckParsers":"ok"/);
  return problems;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const { outDir, files } = await buildHook(args);
  const total = files.reduce((s, f) => s + f.bytes, 0);
  for (const f of files) console.log(`  ${f.name.padEnd(36)} ${(f.bytes / 1024).toFixed(1).padStart(8)} KiB`);
  console.log(`Hook build: ${files.length} files, ${(total / 1024).toFixed(1)} KiB → ${outDir} (${Date.now() - started} ms)`);
  if (args.check) {
    const problems = checkBuild(outDir);
    if (problems.length) {
      console.error('Hook build self-check failed:');
      for (const p of problems) console.error(`  ${p}`);
      process.exit(1);
    }
    console.log(`Hook build self-check: ${ENTRY_FILES.length} entries + parsers ok`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`hook build: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  });
}

module.exports = {
  ENTRY_FILES,
  CORE_FILE,
  SHIPPED_REQUIRE_ALLOWLIST,
  PASS_THROUGH_ENTRIES,
  COMPILE_CACHE_DIR,
  WASM_FILES,
  LICENSE_FILES,
  SCRIPTS_PACKAGE_JSON,
  HOOK_ROOT,
  SOURCE_DIR,
  DEFAULT_OUT_DIR,
  MARKER,
  buildHook,
  buildModuleBundles,
  checkBuild,
  copyBuild,
  findEntryDrift,
  shebangSources,
  packageAliases,
  foreignRequires,
  absolutiseMapSources,
  entryPrologue,
  findDuplicatedInputs,
  parseArgs,
};
