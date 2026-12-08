// Playwright config of the published-site check (S-SITE-01, tests/site/): `npm run test:site`.
// A build check of the GitHub Pages site and the "Why Log Hub" deck, not a product test, so it is
// not part of the scenario suite (scenario audit 2026-12-08). It needs no stand and no dev app:
// the spec builds the site itself (scripts/site/build-site.mjs) and serves it from a local static
// server. The deck loads reveal.js from cdn.jsdelivr.net, so it needs internet access.
// Runs in CI as the `site` job of .github/workflows/checks.yml (pull requests).
import { defineConfig, devices } from '@playwright/test';
import * as path from 'path';
import { scaled } from './tests/timeout-scale';

const ROOT = __dirname;
const SITE_TMP = path.join(ROOT, 'tmp', 'site-test');

export default defineConfig({
  testDir: path.join(ROOT, 'tests', 'site'),
  outputDir: path.join(SITE_TMP, 'test-results'),
  // ×LOG_HUB_TEST_TIMEOUT_SCALE (5 in a Claude sandbox, 1 on the host); the spec scales its own
  // test.setTimeout() call.
  timeout: scaled(60_000),
  expect: { timeout: scaled(10_000) },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(SITE_TMP, 'report'), open: 'never' }],
  ],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
