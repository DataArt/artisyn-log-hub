// PoC: with X-Frame-Options: DENY *and* CSP frame-ancestors that allows the parent, does Chromium
// render the frame (CSP wins) or block it (XFO wins)? Run from this folder: node xfo.mjs
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve(process.cwd(), '../../../package.json'));
const { chromium } = require('playwright');

const listen = (srv, host) =>
  new Promise((r) => srv.listen(0, host, () => r(srv.address().port)));

let outerPort = 0;
const innerSrv = http.createServer((req, res) => {
  const variant = new URL(req.url, 'http://x').searchParams.get('v');
  res.setHeader('X-Frame-Options', 'DENY');
  if (variant === 'allow') {
    res.setHeader('Content-Security-Policy', `frame-ancestors 'self' http://127.0.0.1:${outerPort}`);
  } else {
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  }
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>loaded</title><p>inner</p>');
});
const innerPort = await listen(innerSrv, 'localhost');
const outerSrv = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(
    `<iframe name="allow" src="http://localhost:${innerPort}/?v=allow"></iframe>` +
      `<iframe name="none" src="http://localhost:${innerPort}/?v=none"></iframe>`,
  );
});
outerPort = await listen(outerSrv, '127.0.0.1');

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${outerPort}/`);
await page.waitForTimeout(1500);
for (const name of ['allow', 'none']) {
  const f = page.frame({ name });
  let text = '';
  try {
    text = await f.evaluate(() => document.body?.innerText ?? '');
  } catch (e) {
    text = `<error: ${e.message.split('\n')[0]}>`;
  }
  console.log(`${name}: ${JSON.stringify(text)}`);
}
await browser.close();
innerSrv.close();
outerSrv.close();
