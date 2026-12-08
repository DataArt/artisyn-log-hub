# Faster Scenario Test Suite

- All auth modes now run at the same time, and modes A and C run their tests on 6 parallel workers with the `@serial` tests on a stand of their own: a full scenario run takes about 5 minutes instead of about 17.
- Scenario waits now watch the stand's state instead of sleeping, and the test Postgres runs without disk syncs.
