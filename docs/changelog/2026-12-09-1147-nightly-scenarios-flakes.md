# Nightly Scenarios: Two Flakes Fixed

- The offline-laptop hook scenario now retries pulling its Docker image when the registry answers with a rate limit, instead of failing when many nightly jobs pull at once.
- The live OTEL session scenario now waits for the session's pending reclassification before sending realtime data, so a late reclassification no longer marks a fresh call as confirmed.
