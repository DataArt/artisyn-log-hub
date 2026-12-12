#!/usr/bin/env node
'use strict';

/**
 * Builds the hook plugin payload (hook 5.0.0+): one self-contained CommonJS bundle per script Node
 * starts directly, plus `wasm/`, `version.json` and `package.json`, into `hook/build/`.
 *
 *   node scripts/build.js [--out <dir>] [--modules <node_modules dir>] [--no-check]
 *
 * - Sources stay in `hook/.claude/telemetry_tool/` (the source of truth); `@loghub/*` imports
 *   resolve through esbuild aliases to `packages/<name>/src/index.ts`, as the client aliases them.
 * - `target: node22`, `platform: node`, `format: cjs`; `web-tree-sitter` resolves through its
 *   `require` export condition. Every bundle may `require` Node built-ins only (checked).
 * - Linked source maps (`<entry>.js.map`, not shipped) whose `sources` are absolute paths of the
 *   sources, so V8 coverage of a copy of the build anywhere still maps onto
 *   `hook/.claude/telemetry_tool/`.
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
 * `tool-wrap-tee.js`), the receiver files copied to `~/.artisyn/otel/bin/` and the installer's
 * bootstrap CLI. Each source starts with `#!/usr/bin/env node`; the build fails when the two sets
 * differ. Names and folder depth stay as before bundling, so `hooks.json` is unchanged.
 */
const ENTRY_FILES = Object.freeze([
  'lifecycle-hook.js',
  'otel-ensure-receiver.js',
  'otel-receiver.js',
  'post-turn-analysis-hook.js',
  'post-turn-analysis-worker.js',
  'prompt-upload-hook.js',
  'send-logs-hook.js',
  'telemetry-hook.js',
  'tool-wrap-powershell.js',
  'tool-wrap-tee.js',
  'user-state-bootstrap.js',
]);

/** `[npm package, file]` of the WASM files copied to `wasm/` (keep in sync with shell-parsers.js). */
const WASM_FILES = Object.freeze([
  ['web-tree-sitter', 'web-tree-sitter.wasm'],
  ['tree-sitter-bash', 'tree-sitter-bash.wasm'],
  ['tree-sitter-powershell', 'tree-sitter-powershell.wasm'],
]);

/**
 * Third-party npm packages whose JavaScript is bundled into the entries (no WASM of their own).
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

/** Module ids a bundle `require`s / `import()`s that are not Node built-ins. */
function foreignRequires(text) {
  const builtins = new Set(builtinModules);
  const ids = [...text.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)|\bimport\(\s*["']([^"']+)["']\s*\)/g)]
    .map((m) => m[1] || m[2]);
  return [...new Set(ids)].filter((id) => !builtins.has(id.replace(/^node:/, '')));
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

/**
 * Builds the bundles into `outDir`. Returns `{ outDir, files: [{ name, bytes }] }`.
 * @param {{ outDir?: string, modulesDir?: string, sourceDir?: string, packagesDir?: string }} [opts]
 */
function buildHook(opts = {}) {
  const outDir = path.resolve(opts.outDir || DEFAULT_OUT_DIR);
  const modulesDir = path.resolve(opts.modulesDir || DEFAULT_MODULES_DIR);
  const sourceDir = path.resolve(opts.sourceDir || SOURCE_DIR);
  const packagesDir = path.resolve(opts.packagesDir || PACKAGES_DIR);

  const drift = findEntryDrift(shebangSources(sourceDir));
  if (drift) {
    throw new Error(
      'ENTRY_FILES has drifted from the #! sources of hook/.claude/telemetry_tool/: '
      + `not listed: [${drift.missing.join(', ')}], listed without #!/missing: [${drift.extra.join(', ')}]`,
    );
  }

  const esbuild = loadEsbuild(modulesDir);
  prepareOutDir(outDir);
  const result = esbuild.buildSync({
    entryPoints: ENTRY_FILES.map((f) => path.join(sourceDir, f)),
    outdir: outDir,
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
    metafile: true,
  });
  if (result.errors.length) throw new Error(`esbuild failed with ${result.errors.length} error(s)`);

  for (const name of fs.readdirSync(outDir).filter((n) => n.endsWith('.js.map'))) {
    const file = path.join(outDir, name);
    const map = JSON.parse(fs.readFileSync(file, 'utf8'));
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

  const files = [];
  for (const name of ENTRY_FILES) {
    const text = fs.readFileSync(path.join(outDir, name), 'utf8');
    const foreign = foreignRequires(text);
    if (foreign.length) throw new Error(`${name} requires non-built-in modules: ${foreign.join(', ')}`);
    files.push({ name, bytes: Buffer.byteLength(text, 'utf8') });
  }
  for (const [, file] of [...WASM_FILES, ...LICENSE_FILES]) {
    files.push({ name: `wasm/${file}`, bytes: fs.statSync(path.join(outDir, 'wasm', file)).size });
  }
  return { outDir, files };
}

/**
 * Bundles single source MODULES (not entry points) of the hook with exactly the build's esbuild
 * options into `outDir`, one self-contained CJS file per module under its own name, `wasm/` next
 * to them. `npm test` runs the algorithm tests of the modules that consume the `@loghub/*`
 * packages a second time against these bundles (scripts/run-tests.js), so the code the build
 * really ships — the packages inlined through the aliases, not the `file:` dev link — is what
 * the rows check. Returns the bundle paths by module name.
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
    entryPoints: modules.map((f) => path.join(sourceDir, f)),
    outdir: outDir,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    mainFields: ['main', 'module'],
    conditions: ['require', 'node'],
    alias: packageAliases(packagesDir),
    nodePaths: [modulesDir],
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'warning',
  });
  if (result.errors.length) throw new Error(`esbuild failed with ${result.errors.length} error(s)`);
  for (const [pkg, file] of WASM_FILES) {
    fs.copyFileSync(path.join(modulesDir, pkg, file), path.join(outDir, 'wasm', file));
  }
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(SCRIPTS_PACKAGE_JSON, null, 2) + '\n', 'utf8');
  const bundles = {};
  for (const name of modules) {
    const file = path.join(outDir, name);
    const foreign = foreignRequires(fs.readFileSync(file, 'utf8'));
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

function main() {
  const args = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const { outDir, files } = buildHook(args);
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
  try {
    main();
  } catch (err) {
    console.error(`hook build: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
}

module.exports = {
  ENTRY_FILES,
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
  parseArgs,
};
