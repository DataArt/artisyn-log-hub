// Bundles the Log Hub VS Code extension with esbuild into out/:
//   out/extension.js            — the extension host entry (CommonJS, Node; `vscode` stays external)
//   out/webview/frame-host.js   — the script of the Live view and the Log Hub panel (browser IIFE)
// `--production` minifies and drops source maps (the .vsix build: `npm run package`).
// Not part of the root `npm run build` or dist/: the extension ships as its own .vsix.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const production = process.argv.includes('--production');
const outDir = join(root, 'out');

// out/ is this package's own build output (gitignored); only it is cleared.
rmSync(outDir, { recursive: true, force: true });

const common = {
  bundle: true,
  minify: production,
  sourcemap: production ? false : 'linked',
  logLevel: 'info',
  legalComments: 'none',
};

await build({
  ...common,
  entryPoints: [join(root, 'src', 'extension.ts')],
  outfile: join(outDir, 'extension.js'),
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
});

for (const page of ['frame-host']) {
  await build({
    ...common,
    entryPoints: [join(root, 'src', 'webview', `${page}.ts`)],
    outfile: join(outDir, 'webview', `${page}.js`),
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  });
}
