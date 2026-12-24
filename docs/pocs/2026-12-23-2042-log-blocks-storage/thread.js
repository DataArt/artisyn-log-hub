#!/usr/bin/env node
'use strict';

/** Start time, memory and round trip of the ncc-built worker thread: node thread.js */

const path = require('path');
const { Worker } = require('worker_threads');

const file = path.join(__dirname, 'dist', 'worker', 'index.js');
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
const now = () => Number(process.hrtime.bigint()) / 1e6;
const next = (w) => new Promise((resolve, reject) => {
  w.once('message', resolve);
  w.once('error', reject);
});

async function main() {
  const before = rss();
  for (let i = 0; i < 3; i++) {
    const t = now();
    const w = new Worker(file, { resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const { ready } = await next(w);
    const startMs = Math.round(now() - t);
    const trips = [];
    for (let k = 0; k < 5; k++) {
      const s = now();
      w.postMessage([{ type: 'user', message: { content: 'hello' } }]);
      await next(w);
      trips.push(+(now() - s).toFixed(1));
    }
    process.stdout.write(`${JSON.stringify({ ready, startMs, rssBefore: before, rssWith: rss(), roundTripsMs: trips })}\n`);
    await w.terminate();
  }
}
main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
