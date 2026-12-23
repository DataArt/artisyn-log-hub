// Preload (`node --require`) that lets a plain Node thread of the contract suite load the server's
// and the repo-local packages' TypeScript sources as CommonJS, with the transform Jest uses for
// those packages. ts-node cannot do it: it refuses the packages' `"type": "module"` sources.
const fs = require('fs');
const Module = require('module');
const { process: transform } = require('./jest-ts-cjs-transform.cjs');

Module._extensions['.ts'] = (module, filename) => {
  const { code } = transform(fs.readFileSync(filename, 'utf8'), filename);
  module._compile(code, filename, 'commonjs');
};
