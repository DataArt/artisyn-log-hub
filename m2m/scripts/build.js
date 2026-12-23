#!/usr/bin/env node
'use strict';

// Bundles src/generate-token.mjs with its dependency into build/generate-token.js: one file that
// needs only Node.js, so an operator without internet access can run it. The release kit ships it
// (scripts/release-kit.js calls buildGenerator). Needs `npm ci` in m2m/ once.

const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');

const M2M_ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(M2M_ROOT, 'build', 'generate-token.js');

/** The licence of the bundled package has to travel with its code. */
function licenceBanner() {
  const licence = fs.readFileSync(
    path.join(M2M_ROOT, 'node_modules', '@noble', 'hashes', 'LICENSE'),
    'utf8',
  );
  // ASCII only, so that a shell which re-encodes text cannot damage the file.
  const text = licence.replace(/\r\n/g, '\n').replace(/[\u201C\u201D]/g, '"').trim();
  return `/*!\nThis file contains @noble/hashes:\n\n${text}\n*/`;
}

/** Writes the bundle and returns its path. */
function buildGenerator() {
  // Loaded here: scripts/release-kit.js requires this file without m2m/node_modules in its tests.
  const esbuild = require('esbuild');
  const { metafile } = esbuild.buildSync({
    absWorkingDir: M2M_ROOT,
    entryPoints: ['src/generate-token.mjs'],
    outfile: OUT_FILE,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    legalComments: 'none',
    banner: { js: licenceBanner() },
    metafile: true,
    logLevel: 'warning',
  });
  const foreign = Object.values(metafile.outputs)
    .flatMap((output) => output.imports)
    .map((entry) => entry.path.replace(/^node:/, ''))
    .filter((name) => !builtinModules.includes(name));
  if (foreign.length > 0) {
    throw new Error(`generate-token.js would need installed packages: ${foreign.join(', ')}`);
  }
  return OUT_FILE;
}

module.exports = { buildGenerator };

if (require.main === module) {
  process.stdout.write(`${path.relative(process.cwd(), buildGenerator())}\n`);
}
