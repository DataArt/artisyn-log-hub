#!/usr/bin/env node
'use strict';

/**
 * What the client computes from a complete log when a session is opened, in Node, and what a
 * "skeleton" of the same log weighs.
 *   node --max-old-space-size=12000 parse-bench.js 50,200,500
 *
 * `linear` is the same parser with one change made in memory: inside the loop over the prompts it
 * walks the lines of that prompt instead of all lines. Its result must equal the current one.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const REPO = path.resolve(__dirname, '../../..');
const CLIENT = path.join(REPO, 'client');
const LOG_VIEW = path.join(CLIENT, 'src/viewer/pages/repository/session-log');
const esbuild = require(path.join(CLIENT, 'node_modules/esbuild'));
const { linearParser, skeletonLine } = require('./transforms');
const { MB, transcriptLines } = require(path.join(REPO, 'scripts/load-test/transcript-gen'));

function bundle(name, linear) {
  const outfile = path.join(__dirname, 'dist', `${name}.cjs`);
  const plugin = {
    name: 'linear',
    setup(build) {
      build.onLoad({ filter: /log-parser\.ts$/ }, (args) => ({
        contents: linearParser(fs.readFileSync(args.path, 'utf8')),
        loader: 'ts',
      }));
    },
  };
  return esbuild
    .build({
      entryPoints: [path.join(__dirname, 'entry.ts')],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      jsx: 'automatic',
      tsconfig: path.join(CLIENT, 'tsconfig.json'),
      nodePaths: [path.join(CLIENT, 'node_modules')],
      loader: { '.wasm': 'empty' },
      logLevel: 'error',
      plugins: linear ? [plugin] : [],
    })
    .then(() => require(outfile));
}

function timed(work) {
  const started = performance.now();
  const value = work();
  return { ms: Math.round(performance.now() - started), value };
}

const digest = (value) =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify(value.turns.map(({ userEvent, ...t }) => [userEvent.uuid, t])))
    .digest('hex');

async function main() {
  const sizes = (process.argv[2] ?? '50').split(',').map(Number);
  const current = await bundle('current', false);
  const linear = await bundle('linear', true);
  for (const size of sizes) {
    const lines = [...transcriptLines({ sessionId: 's', bytes: size * MB, bigLineBytes: 5 * MB, start: Date.UTC(2026, 0, 1), lastPrompt: 'last' })];
    const nowParse = timed(() => current.parseSessionLogs(lines));
    const linearParse = timed(() => linear.parseSessionLogs(lines));
    const usage = timed(() => current.deriveSessionUsage(lines));
    const shell = timed(() => current.collectBashCalls(lines, new Map()));
    let equal = 'not compared';
    if (size <= 200) equal = digest(nowParse.value) === digest(linearParse.value);
    const skeleton = timed(() => lines.map(skeletonLine));
    const text = JSON.stringify(skeleton.value);
    const gz = zlib.gzipSync(text, { level: 6 });
    const reread = timed(() => JSON.parse(text));
    const skeletonParse = timed(() => linear.parseSessionLogs(reread.value.map((l) => l)));
    process.stdout.write(
      `${JSON.stringify({
        size,
        lines: lines.length,
        prompts: nowParse.value.turns.length,
        parseMs: nowParse.ms,
        linearParseMs: linearParse.ms,
        equal,
        headerUsageMs: usage.ms,
        shellCountMs: shell.ms,
        skeletonMs: skeleton.ms,
        skeletonMB: +(Buffer.byteLength(text) / MB).toFixed(1),
        skeletonGzMB: +(gz.length / MB).toFixed(1),
        skeletonJsonParseMs: reread.ms,
        skeletonLinearParseMs: skeletonParse.ms,
      })}\n`,
    );
  }
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
