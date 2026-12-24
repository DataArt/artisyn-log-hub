#!/usr/bin/env node
'use strict';

/**
 * Can a browser tab hold a whole transcript loaded block by block?
 *   node browser.js <file.jsonl>     (needs the repository's Playwright and its Chromium)
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const readline = require('readline');
const { chromium } = require(path.join(__dirname, '../../../node_modules/@playwright/test'));

const BLOCK = 4 * 1024 * 1024;

async function main() {
  const file = process.argv[2];
  const blocks = [];
  let start = 0;
  let size = 0;
  for await (const line of readline.createInterface({ input: fs.createReadStream(file) })) {
    const n = Buffer.byteLength(line) + 1;
    if (size > 0 && size + n > BLOCK) {
      blocks.push([start, size]);
      start += size;
      size = 0;
    }
    size += n;
  }
  blocks.push([start, size]);
  const fd = fs.openSync(file, 'r');
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><title>poc</title>');
      return;
    }
    const [from, len] = blocks[Number(req.url.slice(1))];
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, from);
    res.end(`[${buf.toString('utf8').trim().replaceAll('\n', ',')}]`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
  const page = await browser.newPage();
  let crashed = false;
  page.on('crash', () => {
    crashed = true;
  });
  await page.goto(url);
  const step = Math.max(1, Math.round((100 * 1048576) / BLOCK));
  await page.evaluate(() => {
    window.lines = [];
  });
  const t = Date.now();
  let last = null;
  for (let i = 0; i < blocks.length && !crashed; i += step) {
    try {
      last = await page.evaluate(
        async ([a, b]) => {
          for (let k = a; k < b; k++) for (const l of await (await fetch(`/${k}`)).json()) window.lines.push(l);
          const m = performance.memory;
          return { lines: window.lines.length, heapMB: Math.round(m.usedJSHeapSize / 1048576), limitMB: Math.round(m.jsHeapSizeLimit / 1048576) };
        },
        [i, Math.min(blocks.length, i + step)],
      );
    } catch (err) {
      crashed = true;
      process.stdout.write(`${JSON.stringify({ failedAtBlock: i, of: blocks.length, error: err.message.split('\n')[0] })}\n`);
    }
  }
  process.stdout.write(`${JSON.stringify({ file: path.basename(file), blocks: blocks.length, crashed, ms: Date.now() - t, ...last })}\n`);
  await browser.close().catch(() => undefined);
  server.close();
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
