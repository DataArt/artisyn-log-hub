// Mirrors the server jest config (server/package.json "jest") with ts-jest taken from the server's
// node_modules. Variant A (default): the server's current transformIgnorePatterns (only jose is
// transformed). Variant B (POC_TRANSFORM=all-esm): transform the ESM-only secretlint dependency tree.
const path = require('node:path');
const serverModules = path.resolve(__dirname, '../../../server/node_modules');
const tsJest = require.resolve('ts-jest', { paths: [serverModules] });

const transformIgnorePatterns =
  process.env.POC_TRANSFORM === 'all-esm'
    ? ['/node_modules/(?!(jose|@secretlint|@textlint|structured-source|boundary|@azu|binaryextensions|istextorbinary|textextensions|editions|version-range)/)']
    : ['/node_modules/(?!jose/)'];

module.exports = {
  rootDir: __dirname,
  moduleFileExtensions: ['js', 'mjs', 'json', 'ts'],
  testRegex: '.*\\.spec\\.ts$',
  testEnvironment: 'node',
  transform: { '^.+\\.(t|j|mj)s$': [tsJest, { tsconfig: path.join(__dirname, 'tsconfig.json') }] },
  transformIgnorePatterns,
  modulePaths: [serverModules],
};
