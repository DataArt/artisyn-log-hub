'use strict';
/** Loads the bundled client with tab-probe.js added to index.html, under the server's own CSP. */
const fs = require('fs');
const path = require('path');

module.exports = async function walk(base, playwright) {
  const { chromium } = require(playwright);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const refused = [];
    page.on('console', (m) => /Content Security Policy/i.test(m.text()) && refused.push(m.text()));
    await page.route(`${base}/`, async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace('<head>', '<head><script src="/profiling/tab-probe.js"></script>');
      const headers = { ...res.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      console.log('CSP:', headers['content-security-policy']?.slice(0, 80));
      await route.fulfill({ response: res, body, headers });
    });
    await page.route(`${base}/profiling/tab-probe.js`, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'tab-probe.js'), 'utf8') }));
    await context.request.post(`${base}/api/v1/auth/identify`, { data: { email: 'poc@example.com' } });
    await page.goto(`${base}/`);
    await page.waitForLoadState('networkidle');
    for (const hash of ['#/admin?tab=users', '#/admin?tab=error-logs']) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForLoadState('networkidle');
    }
    const tab = page.getByRole('tab').first();
    if (await tab.isVisible().catch(() => false)) await tab.click();
    await page.waitForLoadState('networkidle');
    console.log(JSON.stringify(await page.evaluate(() => window.__probeLog), null, 0));
    console.log('beacon queued:', await page.evaluate(() => navigator.sendBeacon('/api/v1/perf/tab-summary', new Blob(['{}'], { type: 'application/json' }))));
    console.log('CSP refusals:', refused.length);
  } finally {
    await browser.close();
  }
};
