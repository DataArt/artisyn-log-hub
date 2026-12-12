'use strict';
/**
 * PoC check: copies `dist/` to `runtime-copy/dist/` (a folder with no node_modules anywhere above
 * it inside the PoC) and runs the bundles from there: the OKF demo and every `--self-check`.
 *
 *   node run-check.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const POC = __dirname;
const SRC = path.join(POC, 'dist');
const COPY_ROOT = path.join(POC, 'runtime-copy');
const COPY = path.join(COPY_ROOT, 'dist');

function run(args) {
  const r = spawnSync(process.execPath, args, { cwd: COPY, encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw new Error(`node ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}

try {
  if (!fs.existsSync(SRC)) throw new Error('dist/ missing — run node build.js first');
  // Only the PoC's own runtime-copy folder is cleared.
  fs.rmSync(COPY_ROOT, { recursive: true, force: true });
  fs.cpSync(SRC, COPY, { recursive: true });
  // runtime-copy/ sits under the PoC, whose node_modules/ is an ancestor; so also prove that no
  // bundle requires anything but a Node built-in (the Docker run in README mounts dist/ alone).
  const builtins = new Set(require('module').builtinModules);
  for (const f of fs.readdirSync(COPY).filter((n) => n.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(COPY, f), 'utf8');
    const ids = [...text.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)|\bimport\(\s*["']([^"']+)["']\s*\)/g)]
      .map((m) => m[1] || m[2]);
    const foreign = [...new Set(ids)].filter((id) => !builtins.has(id.replace(/^node:/, '')));
    process.stdout.write(`${f}: non-builtin requires = ${foreign.length ? foreign.join(', ') : 'none'}\n`);
  }
  process.stdout.write(run(['okf-demo.js']));
  for (const name of ['lifecycle-hook.js', 'lifecycle-hook-okf.js', 'send-logs-hook.js', 'send-logs-hook-okf.js']) {
    process.stdout.write(`${name}: ${run([name, '--self-check'])}`);
  }
  process.exit(0);
} catch (err) {
  process.stderr.write(`run-check error: ${err.message}\n`);
  process.exit(1);
}
