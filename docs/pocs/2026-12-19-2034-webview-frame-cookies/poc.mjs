// PoC: does a cookie set by http://localhost:<B> stick when that origin is shown in an iframe of
// a page from another site (stand-in for a VS Code webview, whose top document is
// vscode-webview://<uuid>)? Checks SameSite=Lax (Log Hub today) and SameSite=None; Secure.
// Also checks that a request header set by the framed page's own fetch reaches the server
// (the "identity hint header" fallback needs no cookie at all).
// Run from this folder: node poc.mjs   (uses the repo's root playwright install)
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve(process.cwd(), '../../../package.json'));
const { chromium } = require('playwright');

const seen = [];
function inner(req, res) {
  const url = new URL(req.url, 'http://x');
  const mode = url.searchParams.get('mode') ?? 'lax';
  if (url.pathname === '/set') {
    const attrs = mode === 'none' ? 'SameSite=None; Secure' : 'SameSite=Lax';
    res.setHeader('Set-Cookie', `sid_${mode}=1; Path=/; HttpOnly; ${attrs}`);
    res.end('ok');
    return;
  }
  if (url.pathname === '/check') {
    seen.push({ mode, cookie: req.headers.cookie ?? '', hint: req.headers['x-hint'] ?? '' });
    res.end('ok');
    return;
  }
  // Framed page: set the cookie with fetch, then check it is sent back, with a custom header.
  res.setHeader('Content-Type', 'text/html');
  res.end(`<script>
    (async () => {
      for (const m of ['lax','none']) {
        await fetch('/set?mode=' + m, { credentials: 'include' });
        await fetch('/check?mode=' + m, { credentials: 'include', headers: { 'X-Hint': 'a@b.c' } });
      }
      document.title = 'done';
    })();
  </script>`);
}
function outer(innerPort) {
  return (_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<iframe src="http://localhost:${innerPort}/page"></iframe>`);
  };
}

const innerSrv = http.createServer(inner).listen(0, 'localhost');
await new Promise((r) => innerSrv.once('listening', r));
const innerPort = innerSrv.address().port;
const outerSrv = http.createServer(outer(innerPort)).listen(0, '127.0.0.1');
await new Promise((r) => outerSrv.once('listening', r));
const outerPort = outerSrv.address().port;

const browser = await chromium.launch();
const page = await browser.newPage();
// Top level on 127.0.0.1 = a different site from localhost, so the iframe is cross-site.
await page.goto(`http://127.0.0.1:${outerPort}/`);
const frame = page.frames().find((f) => f.url().includes(`localhost:${innerPort}`));
await frame.waitForFunction(() => document.title === 'done', null, { timeout: 10_000 });
console.log(`chromium ${browser.version()}`);
for (const s of seen) console.log(JSON.stringify(s));
await browser.close();
innerSrv.close();
outerSrv.close();
