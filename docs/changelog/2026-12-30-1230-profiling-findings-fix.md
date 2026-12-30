# Less repeated work on the server

- Uploads of session transcripts are processed faster, large ones by about a quarter: the server reads a transcript fewer times and repeats fewer database queries.
- The live status, telemetry processing and background jobs no longer repeat the same queries for every team or session, and an idle server does less work.
- Opening a page asks for the lists of repositories and teams once instead of several times.
