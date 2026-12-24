'use strict';
// Runs in a Node container of the P5c phase, in <copy of the repo>/hook, after `npm ci`. Replaces
// the links node_modules/@loghub/<name> -> packages/<name> with CommonJS builds of the packages:
// they are TypeScript, which the engines floor (Node 22.0.0) cannot load. The bundle pass of the
// hook tests still builds from the sources in packages/.
const fs = require('fs');
const path = require('path');

const hookRoot = process.cwd();
const esbuild = require(path.join(hookRoot, 'node_modules', 'esbuild'));
const packagesDir = path.join(hookRoot, '..', 'packages');
const scopeDir = path.join(hookRoot, 'node_modules', '@loghub');

for (const name of fs.readdirSync(scopeDir)) {
  const target = path.join(scopeDir, name);
  if (!fs.lstatSync(target).isSymbolicLink()) throw new Error(`${target} is not a link to packages/${name}`);
  fs.unlinkSync(target);
  esbuild.buildSync({
    entryPoints: [path.join(packagesDir, name, 'src', 'index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: path.join(target, 'index.js'),
    logLevel: 'error',
  });
  fs.writeFileSync(path.join(target, 'package.json'), `${JSON.stringify({ name: `@loghub/${name}`, main: 'index.js' })}\n`);
}
