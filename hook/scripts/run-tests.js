#!/usr/bin/env node
'use strict';

/**
 * Runs every hook test file under .claude/telemetry_tool/__tests__/*.test.js
 * with Node's built-in test runner.
 *
 * The file list is collected here instead of being hardcoded in package.json,
 * so a new test file is picked up without editing the `test` script. A glob
 * passed straight to `node --test` would also do on Node >= 22; the directory is read
 * explicitly so the file list stays in one place. `npm test` runs scripts/build.js first (the
 * bundles in build/ must build and pass --self-check before the tests count).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const hookRoot = path.resolve(__dirname, '..');
const testsDir = path.join(hookRoot, '.claude', 'telemetry_tool', '__tests__');

const files = fs
  .readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join(testsDir, name));

if (files.length === 0) {
  console.error(`No *.test.js files found in ${testsDir}`);
  process.exit(1);
}

/**
 * Second pass: the algorithm tests of the modules that consume the `@loghub/*` packages run
 * again, unchanged, against esbuild bundles of those modules (built with the hook build's own
 * options by `buildModuleBundles`), so the rows check the shipped code — packages inlined through
 * the build aliases — and not only the sources resolved through the `file:` dev link.
 * test file → the source modules it requires that are swapped for their bundles.
 */
const BUNDLE_PASS = Object.freeze({
  'transcript-binary-stub.algo.test.js': ['binary-stub.js'],
  'tool-wrap-names.algo.test.js': ['tool-wrap-names.js'],
  'cost-formula.algo.test.js': ['post-turn-analysis-worker.js'],
  'advisor-evidence.algo.test.js': ['advisor-evidence.js', 'post-turn-analysis-worker.js'],
});
const BUNDLE_DIR = path.join(hookRoot, 'node_modules', '.cache', 'hook-test-bundles');

function runTests(testFiles, env) {
  const res = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: hookRoot,
    stdio: 'inherit',
    env,
  });
  if (res.error) {
    console.error(res.error);
    return 1;
  }
  return res.status === null ? 1 : res.status;
}

function bundlePass() {
  const build = require('./build.js');
  const tests = Object.keys(BUNDLE_PASS);
  for (const t of tests) {
    if (!fs.existsSync(path.join(testsDir, t))) {
      console.error(`Bundle pass: ${t} is listed in BUNDLE_PASS but missing in ${testsDir}`);
      return 1;
    }
  }
  const modules = [...new Set(Object.values(BUNDLE_PASS).flat())];
  let bundles;
  try {
    bundles = build.buildModuleBundles(modules, { outDir: BUNDLE_DIR });
  } catch (err) {
    console.error(`Bundle pass: ${err && err.message ? err.message : String(err)}`);
    return 1;
  }
  const map = {};
  for (const [name, file] of Object.entries(bundles)) map[path.join(build.SOURCE_DIR, name)] = file;
  const preload = path.join(__dirname, 'bundle-resolve.js');
  const nodeOptions = [process.env.NODE_OPTIONS, `--require=${JSON.stringify(preload)}`].filter(Boolean).join(' ');
  console.log(`\nBundle pass: ${tests.length} algorithm test files against esbuild bundles of ${modules.join(', ')}`);
  return runTests(
    tests.map((t) => path.join(testsDir, t)),
    { ...process.env, NODE_OPTIONS: nodeOptions, HOOK_TEST_BUNDLES: JSON.stringify(map) },
  );
}

const status = runTests(files, process.env);
process.exit(status !== 0 ? status : bundlePass());
