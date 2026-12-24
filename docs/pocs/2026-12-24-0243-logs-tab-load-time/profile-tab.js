#!/usr/bin/env node
'use strict';

/**
 * CPU profile of opening one session tab in Chromium, against a stand kept by
 * `scripts/load-test/large-transcript.js check --keep`.
 *   node profile-tab.js <base url> <repo id> <session id> <tab> <email> [linear] [skeleton]
 *
 * linear: the client of build-client.js instead of the one in the image. skeleton: the blocks of the
 * log are replaced with cut lines, prepared before the page opens.
 *
 * Prints main-thread self time by function and by kind, the heap and the DOM size.
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(__dirname, '../../../node_modules/@playwright/test'));

const { skeletonLine } = require('./transforms');

const LIMIT_MS = 300_000;

function summarise(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map();
  profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + profile.timeDeltas[i] / 1000));
  const name = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}:${n.callFrame.columnNumber}`;
  const own = new Map();
  const total = new Map();
  for (const [id, ms] of self) {
    const node = byId.get(id);
    own.set(name(node), (own.get(name(node)) ?? 0) + ms);
    const seen = new Set();
    for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
      const key = name(byId.get(cur));
      if (!seen.has(key)) total.set(key, (total.get(key) ?? 0) + ms);
      seen.add(key);
    }
  }
  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, ms]) => `${String(Math.round(ms)).padStart(8)} ms  ${k}`);
  return { self: top(own, 25), total: top(total, 45) };
}

async function main() {
  const [url, repoId, sessionId, tab, email, ...options] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(() => {
      sessionStorage.setItem('artisyn:newUserNudgeDone', '1');
      window.longTasks = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.longTasks.push([Math.round(e.startTime), Math.round(e.duration)]);
      }).observe({ type: 'longtask', buffered: true });
    });
    const page = await context.newPage();
    let received = 0;
    let lastBlockAt = 0;
    await context.request.post(`${url}/api/v1/auth/identify`, { data: { email } });
    if (options.includes('linear')) {
      const root = path.join(__dirname, 'dist/client');
      await page.route(url + '/**', (route) => {
        const name = new URL(route.request().url()).pathname;
        const file = path.join(root, name === '/' ? 'index.html' : name);
        return name.startsWith('/api') || !fs.existsSync(file) ? route.fallback() : route.fulfill({ path: file });
      });
    }
    if (options.includes('skeleton')) {
      const parts = `${url}/api/v1/repositories/${repoId}/sessions/${encodeURIComponent(sessionId)}/logs/parts`;
      const manifest = await (await context.request.get(parts)).json();
      const part = manifest.parts.find((x) => x.logType === 'claude');
      const bodies = [];
      for (const [i, block] of part.blocks.entries()) {
        const res = await context.request.get(`${parts}/${encodeURIComponent(part.sessionId)}/claude?block=${i}`);
        bodies.push({ etag: `"${block.rev}"`, body: JSON.stringify((await res.json()).map(skeletonLine)) });
      }
      await page.route(/\/claude\?.*block=\d+/, (route) => {
        const { etag, body } = bodies[Number(new URL(route.request().url()).searchParams.get('block'))];
        return route.fulfill({ body, headers: { ETag: etag, 'Content-Type': 'application/json' } });
      });
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    // Only the log counts: the page also polls the server all the time.
    const logRequests = new Set();
    cdp.on('Network.requestWillBeSent', (e) => {
      if (e.request.url.includes('/logs/parts')) logRequests.add(e.requestId);
    });
    cdp.on('Network.loadingFinished', (e) => {
      if (!logRequests.has(e.requestId)) return;
      received += e.encodedDataLength;
      lastBlockAt = Date.now();
    });
    await cdp.send('Performance.enable');
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 2000 });
    await cdp.send('Profiler.start');
    const started = Date.now();
    await page.goto(`${url}/#/repos/${repoId}?session=${encodeURIComponent(sessionId)}&tab=${tab}`);
    // Done: four polls in a row, a second apart, that the page answers at once, with no task over
    // 50 ms in the last 3 seconds and no response. An entry of a long task arrives after the task.
    let calm = 0;
    let doneAt = 0;
    while (calm < 4 && Date.now() - started < LIMIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const asked = Date.now();
      const sinceTask = await page.evaluate(() => {
        const last = window.longTasks.at(-1);
        return last === undefined ? performance.now() : performance.now() - last[0] - last[1];
      });
      const now = Date.now();
      doneAt = Math.max(now - sinceTask, lastBlockAt) - started;
      calm = now - asked < 200 && sinceTask > 3000 && now - lastBlockAt > 3000 ? calm + 1 : 0;
    }
    const { profile } = await cdp.send('Profiler.stop');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
    const tasks = await page.evaluate(() => window.longTasks);
    const facts = {
      tab,
      doneSec: +(doneAt / 1000).toFixed(1),
      lastResponseSec: +((lastBlockAt - started) / 1000).toFixed(1),
      receivedMB: Math.round(received / 1048576),
      heapMB: Math.round(metric.JSHeapUsedSize / 1048576),
      prompts: await page.locator('[data-turn-index]').count(),
      domNodes: metric.Nodes,
      scriptSec: +metric.ScriptDuration.toFixed(1),
      layoutSec: +metric.LayoutDuration.toFixed(1),
      styleSec: +metric.RecalcStyleDuration.toFixed(1),
      taskSec: +metric.TaskDuration.toFixed(1),
      longestTasksMs: tasks.map((t) => t[1]).sort((a, b) => b - a).slice(0, 12),
    };
    const { self, total } = summarise(profile);
    process.stdout.write(`${JSON.stringify(facts, null, 1)}\n--- self\n${self.join('\n')}\n--- total\n${total.join('\n')}\n`);
    fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, 'dist', `${tab}.cpuprofile`), JSON.stringify(profile));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});
