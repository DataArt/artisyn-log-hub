# Live OTEL Calls No Longer Confirmed Too Early

- A transcript upload now confirms only the OTEL calls that had arrived when it was processed: realtime calls of the next turn that arrive before the background reclassification runs stay marked as unconfirmed instead of being taken as seen by that transcript.
- Nightly scenarios: the offline-laptop hook scenario retries pulling its Docker image when the registry answers with a rate limit.
