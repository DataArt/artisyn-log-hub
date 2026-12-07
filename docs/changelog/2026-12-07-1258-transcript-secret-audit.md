# Secret leak audit in session transcripts

- Log Hub now scans uploaded Claude Code transcripts in the background for keys, tokens,
  passwords and private keys, and shows where each one came from and where it went (prompt,
  shell, MCP call, file read). Only a mask and a fingerprint are stored, never the value.
- New Secrets tab for the repository (findings, "marked OK", key files staged in git) and for each
  session (owner only, placed right after Summary with a red dot while a leak is open); findings
  are marked at their line in Logs, and a secret sent to an MCP server shows as a red card.
- Per-repository list of secret files (defaults to the project's `permissions.deny` `Read(...)`
  rules), team secret patterns with a test-on-save check, and per-team aggregates for
  transparent teams.
- Hook 3.6.0 reports the project's `Read(...)` deny rules; user and local settings are never
  uploaded.
