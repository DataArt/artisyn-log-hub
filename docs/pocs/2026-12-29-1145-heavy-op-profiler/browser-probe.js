'use strict';
/**
 * Measures every session tab of the unchanged production client (`dist/public`): requests, repeated
 * requests, JSON parse time, long tasks and the scripts behind them.
 * Usage: node browser-probe.js <work dir>, with DATABASE_URL of the server; uses database poc_ovh_off.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../../..');
const server = path.join(root, 'server');
const { chromium } = require(path.join(root, 'node_modules/@playwright/test'));
const { Client } = require(path.join(server, 'node_modules/pg'));
const workDir = path.resolve(process.argv[2]);
const PORT = 3404;
const BASE = `http://localhost:${PORT}`;
const QUIET_MS = 500;
const TAB_LIMIT_MS = 6000;
const TABS = ['summary', 'info', 'usage', 'session-map', 'logs', 'bash', 'raw-logs', 'dashboard', 'context-growth', 'context-usage', 'agent-tree', 'timeline', 'tool-heatmap', 'call-tree', 'sysctx', 'harness-usage', 'otel', 'change-surface', 'tools', 'okf', 'secrets'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs in the page before the client starts; the same code could live in the client. */
function installProbe() {
  const probe = { requests: [], parseMs: 0, parsedKb: 0, lastAt: 0, open: 0, frames: [] };
  window.probe = probe;
  window.resetProbe = () => {
    Object.assign(probe, { requests: [], parseMs: 0, parsedKb: 0, lastAt: performance.now(), openedAt: performance.now() });
  };
  const fetchOriginal = window.fetch;
  window.fetch = async (...args) => {
    const url = String(args[0]?.url ?? args[0]);
    probe.requests.push(url.replace(location.origin, ''));
    probe.open++;
    try {
      return await fetchOriginal(...args);
    } finally {
      probe.open--;
      probe.lastAt = performance.now();
    }
  };
  Response.prototype.json = async function () {
    const text = await this.text();
    const t0 = performance.now();
    const value = JSON.parse(text);
    probe.parseMs += performance.now() - t0;
    probe.parsedKb += text.length / 1024;
    return value;
  };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      probe.lastAt = performance.now();
      const scripts = (e.scripts ?? []).map((s) => [`${s.sourceFunctionName || s.invoker} ${s.sourceURL.split('/').pop()}`, s.duration]);
      probe.frames.push({ start: e.startTime, ms: e.duration, scripts });
    }
  }).observe({ type: 'long-animation-frame', buffered: true });
}

async function measure(page, open) {
  await page.evaluate(() => window.resetProbe?.());
  const t0 = Date.now();
  await open();
  for (;;) {
    await sleep(100);
    const quiet = await page.evaluate(() => (window.probe.open === 0 ? performance.now() - window.probe.lastAt : 0));
    if (quiet > QUIET_MS || Date.now() - t0 > TAB_LIMIT_MS) break;
  }
  const p = await page.evaluate(() => ({ ...window.probe, dom: document.querySelectorAll('*').length }));
  const counts = {};
  for (const url of p.requests) counts[url] = (counts[url] ?? 0) + 1;
  const routes = {};
  for (const url of Object.keys(counts)) {
    const route = url.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':uuid').replace(/\/\d+(?=\/|$)/g, '/:n');
    routes[route] = (routes[route] ?? 0) + 1;
  }
  return {
    doneMs: Math.round(Math.max(0, Date.now() - t0 - QUIET_MS)),
    requests: p.requests.length,
    repeated: Object.values(counts).filter((n) => n > 1).length,
    maxPerRoute: Math.max(0, ...Object.values(routes)),
    parsedKb: Math.round(p.parsedKb),
    parseMs: Math.round(p.parseMs),
    blockedMs: 0,
    longestMs: 0,
    dom: p.dom,
    openedAt: p.openedAt ?? 0,
    details: {
      repeated: Object.entries(counts).filter(([, n]) => n > 1),
      scripts: [],
    },
  };
}

async function main() {
  const dbUrl = process.env.DATABASE_URL.replace(/\/[^/]+$/, '/poc_ovh_off');
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const { rows } = await db.query('SELECT session_id FROM sessions WHERE parent_session_id IS NULL ORDER BY id DESC LIMIT 1');
  const repo = (await db.query('SELECT id FROM repositories ORDER BY id DESC LIMIT 1')).rows[0].id;
  await db.end();
  const log = fs.openSync(path.join(workDir, 'browser-server.log'), 'w');
  const app = spawn(process.execPath, ['dist/main.js'], {
    cwd: server,
    stdio: ['ignore', log, log],
    env: { ...process.env, DATABASE_URL: dbUrl, SKIP_ENV_LOCAL: '1', AUTH_MODE: 'none', PORT: String(PORT), UPLOAD_QUEUE_DIR: path.join(workDir, 'queue-off') },
  });
  let browser;
  try {
    for (let i = 0; !(await fetch(`${BASE}/health`).then((r) => r.ok, () => false)); i++) {
      if (i > 40) throw new Error('the server did not start');
      await sleep(500);
    }
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await context.addInitScript(installProbe);
    await context.addInitScript(() => sessionStorage.setItem('artisyn:newUserNudgeDone', '1'));
    const page = await context.newPage();
    const dist = path.join(root, 'dist/public');
    await page.route(`${BASE}/**`, (route) => {
      const name = new URL(route.request().url()).pathname;
      const file = path.join(dist, name === '/' ? 'index.html' : name);
      return name.startsWith('/api') || !fs.existsSync(file) ? route.fallback() : route.fulfill({ path: file });
    });
    await context.request.post(`${BASE}/api/v1/auth/identify`, { data: { email: 'poc@example.com' } });
    const url = (tab) => `${BASE}/#/repos/${repo}?session=${rows[0].session_id}&tab=${tab}`;
    await page.goto(url('info'));
    await sleep(1500);
    const consent = page.getByRole('button', { name: /agree|accept|consent|continue/i }).first();
    if (await consent.isVisible().catch(() => false)) await consent.click();
    await sleep(500);
    const results = [];
    const cold = await measure(page, () => page.reload());
    results.push({ tab: '(cold page load, info)', ...cold });
    for (const tab of TABS) results.push({ tab, ...(await measure(page, () => page.evaluate((u) => { location.href = u; }, url(tab)))) });
    // The browser reports a long frame late, so frames are matched to tabs by their start time.
    await sleep(1500);
    const frames = await page.evaluate(() => window.probe.frames);
    results.forEach((r, i) => {
      const until = results[i + 1]?.openedAt ?? Infinity;
      const own = frames.filter((f) => f.start + f.ms > r.openedAt && f.start + f.ms <= until);
      r.blockedMs = Math.round(own.reduce((sum, f) => sum + f.ms, 0));
      r.longestMs = Math.round(Math.max(0, ...own.map((f) => f.ms)));
      r.details.scripts = own.flatMap((f) => f.scripts).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, ms]) => `${Math.round(ms)} ms ${k}`);
    });
    await page.screenshot({ path: path.join(workDir, 'browser.png') });
    console.table(results.map(({ details, openedAt, ...row }) => row));
    for (const r of results) {
      if (r.details.repeated.length > 0 || r.longestMs > 100) console.log(r.tab, JSON.stringify(r.details).slice(0, 600));
    }
  } finally {
    await browser?.close();
    app.kill();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`browser-probe error: ${err.stack}\n`);
    process.exit(1);
  },
);
