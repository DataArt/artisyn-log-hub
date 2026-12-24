// Playwright config of the scenario suite (impl-plan DD C6/C7). Driven by
// scripts/scenarios/run.mjs (`npm run test:scenarios`), which starts an isolated stand per mode
// and passes STAND_URL / STAND_MODE / STAND_SCHEMA. There is no webServer: the stand is the
// runner's job, and the dev server is never touched.
//
// Modes are declared by tags in the test title (`@mode-a` … `@mode-e`); each
// `mode-*` project greps its tag. The `corpus` project always runs on the mode-A stand.
// `mode-a` and `corpus` leave out `@serial` tests; `mode-a-serial` / `corpus-serial` run only them
// (so `--project mode-a` by hand no longer runs the serial tests — add `--project mode-a-serial`
// and `--project mode-a-serial-hook`, which has the @serial hook tests).
// The worker count comes from run.mjs (`--workers`); the default here stays 1.
import { defineConfig, devices } from '@playwright/test';
import * as path from 'path';
import type { StandMode } from './tests/scenarios/modes';
import { scaled } from './tests/timeout-scale';

const ROOT = __dirname;
const SCENARIOS_TMP = path.join(ROOT, 'tmp', 'scenarios');

/** run.mjs names each invocation (`a`, `a-serial`, `a-serial-hook`, `corpus`, `corpus-serial`, `b-main`, `b-backoff`, `c`, `d`, `e`) so they do not overwrite each other's report. */
const reportLabel = process.env.STAND_REPORT_LABEL || 'local';

const modeProject = (mode: StandMode) => ({
  name: `mode-${mode}`,
  grep: new RegExp(`@mode-${mode}\\b`),
  testIgnore: 'corpus/**',
});

/**
 * Title tag of a test that must not run next to other tests (it writes admin / instance / global
 * pricing settings, reads data across all users, or uses a host-level resource that is not unique
 * per test). Mode A and the corpus run in two invocations on one stand (scripts/scenarios/run.mjs):
 * `mode-a` + `corpus` with several workers, then `mode-a-serial` + `corpus-serial` with one.
 */
const SERIAL_TAG = /@serial\b/;
/** The hook scenarios: mode A runs its @serial ones on a stand of their own (run.mjs `modePasses`). */
const HOOK_TITLE = /@S-HOOK-/;
const CORPUS_DIR = path.join(ROOT, 'tests', 'scenarios', 'corpus');

export default defineConfig({
  testDir: path.join(ROOT, 'tests', 'scenarios'),
  outputDir: path.join(SCENARIOS_TMP, 'test-results', reportLabel),
  // ×LOG_HUB_TEST_TIMEOUT_SCALE (5 in a Claude sandbox, 1 on the host); per-test
  // test.setTimeout() calls are scaled by the auto fixture in tests/scenarios/fixtures.
  timeout: scaled(60_000),
  expect: { timeout: scaled(10_000) },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(SCENARIOS_TMP, 'report', reportLabel), open: 'never' }],
  ],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.STAND_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { ...modeProject('a'), grepInvert: SERIAL_TAG },
    // The two halves of mode A's @serial tests: HOOK_TITLE decides, so no test can miss both.
    { ...modeProject('a'), name: 'mode-a-serial', grep: /(?=.*@mode-a\b)(?=.*@serial\b)/, grepInvert: HOOK_TITLE },
    { ...modeProject('a'), name: 'mode-a-serial-hook', grep: /(?=.*@mode-a\b)(?=.*@serial\b)(?=.*@S-HOOK-)/ },
    modeProject('b'),
    // Mode C runs like mode A: a parallel project without @serial and a 1-worker serial one.
    { ...modeProject('c'), grepInvert: SERIAL_TAG },
    { ...modeProject('c'), name: 'mode-c-serial', grep: /(?=.*@mode-c\b)(?=.*@serial\b)/ },
    modeProject('d'),
    modeProject('e'),
    { name: 'corpus', testDir: CORPUS_DIR, grepInvert: SERIAL_TAG },
    { name: 'corpus-serial', testDir: CORPUS_DIR, grep: SERIAL_TAG },
  ],
});
