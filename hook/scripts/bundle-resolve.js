'use strict';

/**
 * Preload (`--require`) of the second test pass of scripts/run-tests.js: a `require` of a hook
 * source module listed in HOOK_TEST_BUNDLES (JSON: source path → bundle path) loads the esbuild
 * bundle of that module instead, so the unchanged algorithm tests run against the code the build
 * ships. Every other module resolves as usual.
 */

const Module = require('module');
const path = require('path');

const raw = process.env.HOOK_TEST_BUNDLES;
if (raw) {
  const key = (p) => path.resolve(p).toLowerCase();
  const map = new Map(Object.entries(JSON.parse(raw)).map(([src, bundle]) => [key(src), bundle]));
  const original = Module._resolveFilename;
  Module._resolveFilename = function resolveToBundle(request, parent, isMain, options) {
    const resolved = original.call(this, request, parent, isMain, options);
    const bundle = map.get(key(resolved));
    return bundle === undefined ? resolved : bundle;
  };
}
