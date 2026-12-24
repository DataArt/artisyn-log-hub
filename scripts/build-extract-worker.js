#!/usr/bin/env node
// Builds the entry of the server's extraction thread
// (server/src/logs/extraction/extract-worker.ts) into <target>/extract-worker.js, next to the ncc
// server bundle, which starts it from there. Run it after the server bundle: ncc always names its
// output index.js, so the entry is built in a temp folder and only that file is copied. The WASM
// files the thread loads are the server's own (scripts/copy-wasm.js). The Dockerfile's server-build
// stage does the same with `ncc` and `cp`.
//
// Usage: node scripts/build-extract-worker.js [targetDir] [--source-map]
// Exit codes: 0 built, 1 build failure.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DEFAULT_TARGET = path.join(ROOT, 'dist');
const ENTRY = 'server/src/logs/extraction/extract-worker.ts';
const OUT_NAME = 'extract-worker.js';

/** Builds the thread entry into `targetDir`; with `sourceMap` also its map (coverage). */
function buildExtractWorker(targetDir = DEFAULT_TARGET, { sourceMap = false } = {}) {
  const outDir = path.resolve(targetDir);
  fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
  const buildDir = fs.mkdtempSync(path.join(ROOT, 'tmp', 'extract-worker-'));
  try {
    const nccCli = path.join(ROOT, 'node_modules', '@vercel', 'ncc', 'dist', 'ncc', 'cli.js');
    // No type check here: the build of the server bundle checks every file of server/tsconfig.json.
    const args = [nccCli, 'build', ENTRY, '-o', buildDir, '--transpile-only', '--quiet'];
    if (sourceMap) args.push('--source-map');
    const res = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
    if (res.error) throw new Error(`ncc failed to run: ${res.error.message}`);
    if (res.status !== 0) throw new Error(`ncc exited with ${res.status ?? res.signal}`);

    const code = fs.readFileSync(path.join(buildDir, 'index.js'), 'utf8');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, OUT_NAME),
      code.replace(/\/\/# sourceMappingURL=index\.js\.map\s*$/, `//# sourceMappingURL=${OUT_NAME}.map`),
      'utf8',
    );
    if (sourceMap) {
      fs.copyFileSync(path.join(buildDir, 'index.js.map'), path.join(outDir, `${OUT_NAME}.map`));
      // The bundle requires it; the server bundle brings the same file.
      fs.copyFileSync(path.join(buildDir, 'sourcemap-register.js'), path.join(outDir, 'sourcemap-register.js'));
    }
  } finally {
    fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  try {
    buildExtractWorker(args.find((arg) => !arg.startsWith('--')), { sourceMap: args.includes('--source-map') });
    process.exit(0);
  } catch (err) {
    process.stderr.write(`build-extract-worker error: ${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { buildExtractWorker };
