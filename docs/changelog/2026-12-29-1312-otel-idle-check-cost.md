# Less background database load from OpenTelemetry processing

The regular check for finished sessions whose OpenTelemetry data still waits for confirmation is now much cheaper for the database on installations with thousands of such sessions. Which sessions are confirmed, and when, does not change.
