#!/usr/bin/env node
'use strict';

/** Builds the client with the linear parser into dist/client; the sources stay as they are. */

const path = require('path');
const { pathToFileURL } = require('url');
const { linearParser } = require('./transforms');

const CLIENT = path.resolve(__dirname, '../../../client');

async function main() {
  const { build } = await import(pathToFileURL(path.join(CLIENT, 'node_modules/vite/dist/node/index.js')).href);
  process.chdir(CLIENT);
  await build({
    root: CLIENT,
    logLevel: 'error',
    build: { outDir: path.join(__dirname, 'dist/client'), emptyOutDir: true },
    plugins: [
      {
        name: 'linear-parser',
        enforce: 'pre',
        transform: (code, id) => (/session-log\/log-parser\.ts$/.test(id) ? linearParser(code) : null),
      },
    ],
  });
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
