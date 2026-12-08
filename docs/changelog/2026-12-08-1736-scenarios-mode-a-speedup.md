# Faster Scenario Test Suite

- All auth modes now run at the same time, and modes A and C run their tests on 6 parallel workers with the `@serial` tests on a stand of their own: a full scenario run takes about 4 minutes instead of about 17.
- Duplicate scenario steps and needless second-mode runs were removed; the marketing-site check moved out of the scenarios into its own `npm run test:site`, run in CI.
- Hook 3.7.0 adds two optional environment knobs for tests and diagnostics: `ARTISYN_GIT_TIMEOUT_MS` and `ARTISYN_OTEL_FORWARD_BACKOFF_MIN_MS`. Unset, the hook behaves as before.
- The scenario suite now also runs every night in CI on Linux (amd64 and arm64, `main` and `release`, three times each); red nights are collected in one GitHub issue.
- Fixed a race where a single-chunk upload could get a false "could not process upload" warning: the queue worker could pick it up while it was still being assembled.
