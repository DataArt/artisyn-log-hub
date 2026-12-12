#!/usr/bin/env node
'use strict';
/**
 * PoC: build the hook as thin entries + one shared core.js (esbuild, CommonJS).
 *
 * Usage (from this folder, after `npm run build` in hook/ — wasm/, version.json and package.json
 * are copied from hook/build/):
 *   node build-core.js [--plain] [--trace]
 *     --plain  do not minify (default: minified)
 *     --cache  thin entries call module.enableCompileCache() before requiring core.js (out/<x>-cc)
 *     --trace  prepend a trace call to every module of core.js: with LH_TRACE_CORE=1 the process
 *              prints `[core] <module>` to stderr when a module is first evaluated (FR-4 check)
 *
 * Output: ./out/<min|plain|trace>/ (gitignored).
 *
 * Shape:
 *   - Pass 1 builds every entry with a plugin that turns each import made BY THE ENTRY SOURCE into
 *     a stub module `module.exports = require("./core.js").get("<id>")` (id = repo-relative path),
 *     so the entry file holds only its own code. The ids are collected.
 *   - Pass 2 builds core.js from a generated entry: a table `id -> () => require(<abs path>)` and
 *     `exports.get(id)`. esbuild keeps every module in its own lazy `__commonJS` / `__esm` wrapper,
 *     so a module is evaluated only when first required (FR-4).
 *   - user-state-bootstrap.js is both an entry and a library (lifecycle-hook / otel-register
 *     require it): its code goes into core.js; its thin entry is generated (in the real build it
 *     would call an exported main(); the PoC answers only --self-check for it).
 */
const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');

const REPO = path.resolve(__dirname, '..', '..', '..');
const hb = require(path.join(REPO, 'hook', 'scripts', 'build.js'));
const esbuild = require(path.join(hb.HOOK_ROOT, 'node_modules', 'esbuild'));

const args = process.argv.slice(2);
const MINIFY = !args.includes('--plain') && !args.includes('--trace');
const TRACE = args.includes('--trace');
const CACHE = args.includes('--cache');
const OUT = path.join(__dirname, 'out', (TRACE ? 'trace' : MINIFY ? 'min' : 'plain') + (CACHE ? '-cc' : ''));
const VERSION = JSON.parse(fs.readFileSync(path.join(hb.SOURCE_DIR, 'version.json'), 'utf8')).version;
const BUILTINS = new Set(builtinModules);
const LIB_ENTRIES = new Set(['user-state-bootstrap.js']);

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  mainFields: ['main', 'module'],
  conditions: ['require', 'node'],
  alias: hb.packageAliases(),
  nodePaths: [path.join(hb.HOOK_ROOT, 'node_modules')],
  sourcemap: 'linked',
  sourcesContent: false,
  legalComments: 'none',
  charset: 'utf8',
  logLevel: 'warning',
  minify: MINIFY,
  metafile: true,
};

const toId = (abs) => path.relative(REPO, abs).split(path.sep).join('/');
const entryAbs = new Set(hb.ENTRY_FILES.map((f) => path.join(hb.SOURCE_DIR, f)));

function freshOut() {
  if (!OUT.startsWith(path.join(__dirname, 'out') + path.sep)) throw new Error(`refusing ${OUT}`);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
}

/** Plugin for pass 1: every import of an entry source → a core.js stub. */
function coreStubPlugin(ids) {
  return {
    name: 'core-stub',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (a) => {
        if (a.pluginData && a.pluginData.inner) return undefined;
        if (a.namespace === 'core-stub') return { path: './core.js', external: true };
        if (a.kind === 'entry-point') return undefined;
        if (BUILTINS.has(a.path.replace(/^node:/, ''))) return undefined;
        if (!entryAbs.has(a.importer)) return undefined;
        const r = await build.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: { inner: true } });
        if (r.errors.length) return { errors: r.errors };
        if (r.external) return undefined;
        const id = toId(r.path);
        ids.set(id, r.path);
        return { path: id, namespace: 'core-stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'core-stub' }, (a) => ({
        contents: `module.exports = require("./core.js").get(${JSON.stringify(a.path)});`,
        loader: 'js',
      }));
    },
  };
}

/** Plugin for the --trace core build: prepends a trace call to every hook / package / npm module. */
function tracePlugin() {
  return {
    name: 'trace',
    setup(build) {
      build.onLoad({ filter: /\.(c?js|ts)$/ }, (a) => {
        const text = fs.readFileSync(a.path, 'utf8');
        const call = `globalThis.__lhCoreTrace && globalThis.__lhCoreTrace(${JSON.stringify(toId(a.path))});\n`;
        // keep a leading shebang / 'use strict' working: put the call after the first line when it is one
        const m = text.match(/^(#![^\n]*\n)/);
        const body = m ? m[1] + call + text.slice(m[1].length) : call + text;
        return { contents: body, loader: a.path.endsWith('.ts') ? 'ts' : 'js' };
      });
    },
  };
}

// --cache: the thin entry turns on Node's on-disk compile cache (default folder in os.tmpdir(),
// Node >= 22.1) before it loads core.js, so core.js is not re-parsed on every start.
const CACHE_CALL = CACHE ? `try{var __lhM=require("module");__lhM.enableCompileCache&&__lhM.enableCompileCache()}catch(e){}` : '';
const versionGuard = (name) => `${CACHE_CALL}var __lhCore;try{__lhCore=require("./core.js")}catch(e){process.exit(0)}`
  + `if(__lhCore.v!==${JSON.stringify(VERSION)}){process.exit(0)}/* ${name} */`;

async function main() {
  freshOut();
  const ids = new Map();
  const started = Date.now();

  // Pass 1 — the normal entries (not the library entry).
  const normal = hb.ENTRY_FILES.filter((f) => !LIB_ENTRIES.has(f));
  const r1 = await esbuild.build({
    ...common,
    entryPoints: normal.map((f) => path.join(hb.SOURCE_DIR, f)),
    outdir: OUT,
    plugins: [coreStubPlugin(ids)],
    banner: { js: versionGuard('entry') },
  });
  // The library entry: its module goes into core.js, the entry is a generated stub.
  for (const f of LIB_ENTRIES) {
    const abs = path.join(hb.SOURCE_DIR, f);
    ids.set(toId(abs), abs);
    const id = toId(abs);
    const stub = `#!/usr/bin/env node\n'use strict';\n${versionGuard(f)}\n`
      + `if (process.argv.includes('--self-check')) { process.stdout.write(JSON.stringify({ selfCheck: 'ok', script: ${JSON.stringify(f)}, node: process.version }) + '\\n'); process.exit(0); }\n`
      + `module.exports = __lhCore.get(${JSON.stringify(id)});\n`;
    fs.writeFileSync(path.join(OUT, f), stub, 'utf8');
  }

  // Pass 2 — core.js.
  const table = [...ids.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([id, abs]) => `  ${JSON.stringify(id)}: () => require(${JSON.stringify(abs)}),`).join('\n');
  const coreEntry = `'use strict';\n`
    + (TRACE ? `if (process.env.LH_TRACE_CORE === '1') globalThis.__lhCoreTrace = (m) => process.stderr.write('[core] ' + m + '\\n');\n` : '')
    + `const table = {\n${table}\n};\nexports.v = ${JSON.stringify(VERSION)};\n`
    + `exports.get = function get(id) { const f = table[id]; if (!f) throw new Error('core.js: unknown module ' + id); return f(); };\n`;
  const r2 = await esbuild.build({
    ...common,
    stdin: { contents: coreEntry, resolveDir: hb.SOURCE_DIR, sourcefile: 'core-entry.js', loader: 'js' },
    outfile: path.join(OUT, 'core.js'),
    plugins: TRACE ? [tracePlugin()] : [],
  });

  // wasm/, version.json, package.json from the real build.
  fs.cpSync(path.join(hb.DEFAULT_OUT_DIR, 'wasm'), path.join(OUT, 'wasm'), { recursive: true });
  for (const f of ['version.json', 'package.json']) fs.copyFileSync(path.join(hb.DEFAULT_OUT_DIR, f), path.join(OUT, f));
  for (const name of fs.readdirSync(OUT).filter((n) => n.endsWith('.js.map'))) {
    const file = path.join(OUT, name);
    fs.writeFileSync(file, JSON.stringify(hb.absolutiseMapSources(JSON.parse(fs.readFileSync(file, 'utf8')), OUT)), 'utf8');
  }

  // FR-3 check: only built-ins and ./core.js.
  const js = fs.readdirSync(OUT).filter((n) => n.endsWith('.js')).sort();
  const sizes = {};
  for (const n of js) {
    const text = fs.readFileSync(path.join(OUT, n), 'utf8');
    const foreign = hb.foreignRequires(text).filter((id) => id !== './core.js');
    if (foreign.length) throw new Error(`${n} requires ${foreign.join(', ')}`);
    sizes[n] = Buffer.byteLength(text, 'utf8');
  }
  // Inputs counted more than once across outputs (duplication check).
  const seen = new Map();
  for (const m of [r1.metafile, r2.metafile]) {
    for (const [out, o] of Object.entries(m.outputs)) {
      if (out.endsWith('.map')) continue;
      for (const inp of Object.keys(o.inputs)) {
        if (inp.startsWith('core-stub:') || inp === '<stdin>') continue;
        seen.set(inp, (seen.get(inp) || 0) + 1);
      }
    }
  }
  const dups = [...seen.entries()].filter(([, c]) => c > 1);
  const total = Object.values(sizes).reduce((s, b) => s + b, 0);
  const result = { variant: path.basename(OUT), version: VERSION, ms: Date.now() - started, coreModules: ids.size, sizes, totalJsBytes: total, duplicatedInputs: dups };
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => { console.error(err && err.stack ? err.stack : String(err)); process.exit(1); });
