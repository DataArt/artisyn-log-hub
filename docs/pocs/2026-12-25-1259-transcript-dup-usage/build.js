#!/usr/bin/env node
'use strict';

/** Bundles entry.ts with the hook's esbuild into dist/product.js. */

const path = require('path');

const REPO = path.resolve(__dirname, '../../..');
const { buildSync } = require(path.join(REPO, 'hook/node_modules/esbuild'));
const alias = Object.fromEntries(
  ['pricing', 'bash-view', 'binary-stub', 'tool-monitor', 'recommendations'].map((name) => [
    `@loghub/${name}`,
    path.join(REPO, 'packages', name, 'src/index.ts'),
  ]),
);

buildSync({
  entryPoints: [path.join(__dirname, 'entry.ts')],
  outfile: path.join(__dirname, 'dist/product.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  alias: { ...alias, '@': path.join(REPO, 'client/src/viewer') },
  nodePaths: [path.join(REPO, 'server/node_modules'), path.join(REPO, 'client/node_modules')],
  loader: { '.wasm': 'empty', '.css': 'empty', '.svg': 'empty', '.png': 'empty' },
  define: { 'import.meta.env': '{}', 'import.meta.url': '"file:///x"' },
  logLevel: 'error',
});
