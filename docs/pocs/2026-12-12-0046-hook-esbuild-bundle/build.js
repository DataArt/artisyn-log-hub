'use strict';
/**
 * PoC build: bundles the hook entry points with esbuild into `dist/` (one CommonJS file each,
 * platform node, target node22) and copies the WASM files to `dist/wasm/` and `version.json`.
 *
 *   node build.js
 */
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const POC = __dirname;
const REPO = path.resolve(POC, '..', '..', '..');
const HOOK_DIR = path.join(REPO, 'hook', '.claude', 'telemetry_tool');
const DIST = path.join(POC, 'dist');

const ENTRIES = {
  // (b) real PostToolUse entry, built-ins only
  'lifecycle-hook': path.join(HOOK_DIR, 'lifecycle-hook.js'),
  // (b2) real upload entry, built-ins only
  'send-logs-hook': path.join(HOOK_DIR, 'send-logs-hook.js'),
  // (c) PostToolUse entry + OKF runtime (tree-sitter code bundled, WASM lazy)
  'lifecycle-hook-okf': path.join(POC, 'src', 'lifecycle-okf-entry.js'),
  // (c2) upload entry + OKF runtime
  'send-logs-hook-okf': path.join(POC, 'src', 'send-logs-okf-entry.js'),
  // (d) tree-sitter init + parse + extraction
  'okf-demo': path.join(POC, 'src', 'okf-demo.js'),
};

const WASM = [
  ['web-tree-sitter', 'web-tree-sitter.wasm'],
  ['tree-sitter-bash', 'tree-sitter-bash.wasm'],
  ['tree-sitter-powershell', 'tree-sitter-powershell.wasm'],
];

function main() {
  // Only the PoC's own output folder is cleared.
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, 'wasm'), { recursive: true });

  const result = esbuild.buildSync({
    entryPoints: ENTRIES,
    outdir: DIST,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    // Prefer the `require` export condition (web-tree-sitter.cjs) over the ESM build.
    mainFields: ['main', 'module'],
    conditions: ['require', 'node'],
    alias: { '@loghub/bash-view': path.join(REPO, 'packages', 'bash-view', 'src', 'index.ts') },
    // web-tree-sitter.cjs has `await import("fs/promises")`; keep node built-ins external (default).
    logLevel: 'warning',
    metafile: true,
    legalComments: 'none',
  });

  for (const [pkg, file] of WASM) {
    // Not require.resolve('<pkg>/package.json'): web-tree-sitter's `exports` does not expose it.
    const src = path.join(POC, 'node_modules', pkg, file);
    fs.copyFileSync(src, path.join(DIST, 'wasm', file));
  }
  fs.copyFileSync(path.join(HOOK_DIR, 'version.json'), path.join(DIST, 'version.json'));

  for (const [out, info] of Object.entries(result.metafile.outputs)) {
    const inputs = Object.keys(info.inputs);
    const tsInputs = inputs.filter((i) => i.endsWith('.ts')).length;
    process.stdout.write(`${path.basename(out)}  ${info.bytes} B  inputs=${inputs.length} (ts=${tsInputs})\n`);
  }
  process.exit(0);
}

try {
  main();
} catch (err) {
  process.stderr.write(`build error: ${err.message}\n`);
  process.exit(1);
}
